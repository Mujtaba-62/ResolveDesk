import { Inject, Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { AiPrediction, Category, PRIORITY_RANK, Ticket, TicketPriority, TicketStatus, TriageStatus, Visibility } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';
import { computeDeadlines } from '../sla/sla-calculator';
import { SlaService } from '../sla/sla.service';
import { RoutingService } from '../workflows/routing.service';
import { ClassifierOutput, TicketClassifier } from './classifier.adapter';

const PRIORITIES = Object.values(TicketPriority) as string[];

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

/** Validates raw provider output against the allowlists. Returns an error string when invalid. */
export function validatePrediction(out: ClassifierOutput, allowedLabels: string[]): string | null {
  if (!out || typeof out !== 'object') return 'INVALID_OUTPUT';
  if (out.label !== null && !allowedLabels.includes(out.label)) return 'UNKNOWN_CATEGORY';
  if (!PRIORITIES.includes(out.priority)) return 'UNKNOWN_PRIORITY';
  for (const c of [out.labelConfidence, out.priorityConfidence]) if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 1) return 'INVALID_CONFIDENCE';
  return null;
}

/**
 * Processes TRIAGE_REQUESTED events. The AI never assigns staff, approves,
 * or downgrades a human-set priority; it suggests, and only auto-routes when
 * the ticket has no category and confidence passes the tuned threshold.
 */
@Injectable()
export class AiTriageService {
  private readonly logger = new Logger('AiTriage');
  constructor(
    private readonly ds: DataSource,
    private readonly classifier: TicketClassifier,
    private readonly routing: RoutingService,
    private readonly sla: SlaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly timeline: TimelineService,
    private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  private thresholds() {
    const t = (this.classifier as any).thresholds as { routing: number; priority: number } | undefined;
    return { routing: process.env.AI_ROUTING_THRESHOLD ? this.cfg.ai.routingThreshold : t?.routing ?? this.cfg.ai.routingThreshold, priority: this.cfg.ai.priorityThreshold };
  }

  async process(ticketId: string, organizationId: string): Promise<AiPrediction | null> {
    const snapshot = await this.ds.getRepository(Ticket).findOne({ where: { id: ticketId, organizationId } });
    if (!snapshot) return null;
    const categories = await this.ds.getRepository(Category).find({ where: { organizationId, active: true }, order: { name: 'ASC' } });
    const allowedLabels = [...new Set(categories.map((c) => c.aiLabel).filter((l): l is string => !!l))];
    const started = Date.now();
    let out: ClassifierOutput | null = null;
    let error: string | null = null;
    for (let attempt = 1; attempt <= 2 && !out; attempt++) { // bounded retries
      try {
        const res = await withTimeout(this.classifier.classify({ subject: snapshot.subject, description: snapshot.description, allowedLabels }), this.cfg.ai.timeoutMs);
        error = validatePrediction(res, allowedLabels);
        if (!error) out = res;
      } catch (e) { error = (e as Error).message?.slice(0, 100) || 'AI_ERROR'; }
    }
    const latencyMs = Date.now() - started;
    const thr = this.thresholds();

    return this.ds.transaction(async (em) => {
      const ticket = await em.getRepository(Ticket).createQueryBuilder('t').setLock('pessimistic_write').where('t.id = :id', { id: ticketId }).getOne();
      if (!ticket) return null;
      const repo = em.getRepository(AiPrediction);
      const base = { organizationId, ticketId, modelVersion: this.classifier.modelVersion, latencyMs, ticketVersion: snapshot.version };

      if (!out) {
        const p = await repo.save(repo.create({ ...base, status: 'FAILED', error }));
        if (ticket.triageStatus === TriageStatus.PENDING) {
          await em.getRepository(Ticket).createQueryBuilder().update().set({ triageStatus: ticket.categoryId ? TriageStatus.CONFIRMED : TriageStatus.FAILED }).where('id = :id', { id: ticket.id }).execute();
        }
        if (!ticket.categoryId) {
          const admins = await this.notifications.orgAdmins(em, organizationId);
          await this.notifications.notify(em, { organizationId, recipientMembershipIds: admins, ticketId, type: 'MANUAL_TRIAGE', message: `${ticket.reference} needs manual triage (AI unavailable)`, dedupeKey: `manual-triage:${ticketId}` });
        }
        await this.timeline.add(em, { organizationId, ticketId, actorMembershipId: null, type: 'AI_TRIAGE_FAILED', visibility: Visibility.INTERNAL, data: { error } });
        this.logger.warn(`Triage failed for ${ticket.reference}: ${error}`);
        return p;
      }

      const category = out.label ? categories.find((c) => c.aiLabel === out!.label) ?? null : null;
      const record = {
        ...base, predictedLabel: out.label, predictedCategoryId: category?.id ?? null, predictedPriority: out.priority as TicketPriority,
        categoryConfidence: Number(out.labelConfidence.toFixed(4)), priorityConfidence: Number(out.priorityConfidence.toFixed(4)), rationale: out.rationale.slice(0, 500),
      };
      // Stale check: if someone changed the ticket since we read it, keep the prediction advisory only.
      if (ticket.version !== snapshot.version) {
        const p = await repo.save(repo.create({ ...record, status: 'STALE' }));
        await this.timeline.add(em, { organizationId, ticketId, actorMembershipId: null, type: 'AI_SUGGESTION', visibility: Visibility.INTERNAL, data: { stale: true, label: out.label, priority: out.priority } });
        return p;
      }

      const updates: Partial<Ticket> = {};
      let status: AiPrediction['status'] = 'SUGGESTED';
      let applied = false;
      // Priority: apply only when confident and the current priority was not set by a human.
      if (ticket.prioritySource !== 'HUMAN' && out.priorityConfidence >= thr.priority && out.priority !== ticket.priority) {
        const policy = await this.sla.activePolicy(em, organizationId, out.priority as TicketPriority);
        const d = computeDeadlines(ticket.createdAt, policy.responseMinutes, policy.resolutionMinutes);
        Object.assign(updates, { priority: out.priority, prioritySource: 'AI', slaPolicyId: policy.id, firstResponseDueAt: d.firstResponseDueAt, resolutionDueAt: d.resolutionDueAt });
        applied = true;
      }
      if (ticket.categoryId) {
        // Requester (or a human) already chose: AI only advises.
        status = applied ? 'APPLIED' : 'ADVISORY';
        updates.triageStatus = ticket.triageStatus === TriageStatus.PENDING ? TriageStatus.CONFIRMED : ticket.triageStatus;
      } else if (category && out.labelConfidence >= thr.routing && ticket.status === TicketStatus.OPEN) {
        Object.assign(updates, { categoryId: category.id, departmentId: category.departmentId, triageStatus: TriageStatus.AUTO_ROUTED });
        status = 'APPLIED';
      } else {
        // Low confidence or out of domain: suggest the department for manager review.
        Object.assign(updates, { triageStatus: TriageStatus.NEEDS_REVIEW, ...(category ? { departmentId: category.departmentId } : {}) });
        status = applied ? 'APPLIED' : 'SUGGESTED';
      }
      await em.getRepository(Ticket).createQueryBuilder().update().set(updates).where('id = :id', { id: ticket.id }).execute();
      const p = await repo.save(repo.create({ ...record, status }));
      await this.timeline.add(em, { organizationId, ticketId, actorMembershipId: null, type: 'AI_SUGGESTION', visibility: Visibility.INTERNAL, data: { label: out.label, category: category?.name ?? null, priority: out.priority, categoryConfidence: record.categoryConfidence, priorityConfidence: record.priorityConfidence, action: updates.triageStatus } });
      await this.audit.record(em, { organizationId, actorUserId: null, action: 'ai.triage', entityType: 'ticket', entityId: ticket.id, changes: { modelVersion: base.modelVersion, label: out.label, priority: out.priority, categoryConfidence: record.categoryConfidence, applied: { ...updates } }, correlationId: null });

      const fresh = await em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
      if (updates.triageStatus === TriageStatus.AUTO_ROUTED) await this.routing.route(em, fresh, null);
      if (updates.triageStatus === TriageStatus.NEEDS_REVIEW) {
        const recipients = await this.notifications.managersOrAdmins(em, organizationId, fresh.departmentId);
        await this.notifications.notify(em, { organizationId, recipientMembershipIds: recipients, ticketId, type: 'TRIAGE_REVIEW', message: `${ticket.reference} needs triage review${category ? ` (AI suggests ${category.name})` : ''}`, dedupeKey: `triage-review:${ticketId}` });
      }
      if (out.priority === TicketPriority.URGENT && PRIORITY_RANK[ticket.priority] < PRIORITY_RANK.URGENT) {
        const recipients = await this.notifications.managersOrAdmins(em, organizationId, fresh.departmentId);
        await this.notifications.notify(em, { organizationId, recipientMembershipIds: recipients, ticketId, type: 'URGENT_SUGGESTED', message: `AI flagged ${ticket.reference} as possibly URGENT; please review`, dedupeKey: `urgent-ai:${ticketId}` });
      }
      return p;
    });
  }
}
