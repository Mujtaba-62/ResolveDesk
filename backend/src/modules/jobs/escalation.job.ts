import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { BreachType, Escalation, Visibility } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';

const LOCK_KEY = 4206001; // pg advisory lock id for the SLA scan

interface Breach { ticket_id: string; organization_id: string; reference: string; department_id: string | null; breach_type: BreachType; due_at: Date }

/**
 * SLA scan, every minute. Idempotent: escalations are inserted with
 * ON CONFLICT DO NOTHING on (ticket, breach_type, due_at, level), and
 * notifications carry a dedupe key, so reruns never duplicate anything.
 */
@Injectable()
export class EscalationJob {
  private readonly logger = new Logger('SlaScan');
  constructor(
    private readonly ds: DataSource, private readonly clock: Clock, private readonly notifications: NotificationsService,
    private readonly audit: AuditService, private readonly timeline: TimelineService, @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'sla-scan' })
  async scheduled() {
    if (!this.cfg.jobs.enabled) return;
    try { await this.run(); } catch (e) { this.logger.error(`SLA scan failed: ${(e as Error).message}`); }
  }

  async run(): Promise<{ level1: number; level2: number; skipped?: boolean }> {
    return this.ds.transaction(async (em) => {
      const [{ locked }] = await em.query(`SELECT pg_try_advisory_xact_lock($1) AS locked`, [LOCK_KEY]);
      if (!locked) return { level1: 0, level2: 0, skipped: true };
      const now = this.clock.now();
      // Includes late-completed obligations so breaches between scans are still recorded.
      const breaches: Breach[] = await em.query(`
        SELECT t.id AS ticket_id, t.organization_id, t.reference, t.department_id, 'FIRST_RESPONSE'::breach_type AS breach_type, t.first_response_due_at AS due_at
        FROM tickets t
        WHERE t.first_response_due_at < $1 AND (t.first_response_at IS NULL OR t.first_response_at > t.first_response_due_at)
          AND t.status NOT IN ('REJECTED','CANCELLED')
          AND NOT (t.first_response_at IS NULL AND t.resolved_at IS NOT NULL AND t.resolved_at <= t.first_response_due_at)
        UNION ALL
        SELECT t.id, t.organization_id, t.reference, t.department_id, 'RESOLUTION'::breach_type, t.resolution_due_at
        FROM tickets t
        WHERE t.resolution_due_at < $1 AND (t.resolved_at IS NULL OR t.resolved_at > t.resolution_due_at)
          AND t.status NOT IN ('REJECTED','CANCELLED')`, [now]);
      let level1 = 0;
      for (const b of breaches) if (await this.escalate(em, b, 1, now)) level1++;

      // Level 2: still-unmet obligations whose level-1 escalation is older than the configured delay.
      const l2Cutoff = new Date(now.getTime() - this.cfg.jobs.escalationLevel2Minutes * 60_000);
      const l2: Breach[] = await em.query(`
        SELECT e.ticket_id, e.organization_id, t.reference, t.department_id, e.breach_type, e.due_at
        FROM escalations e JOIN tickets t ON t.id = e.ticket_id
        WHERE e.level = 1 AND e.detected_at <= $1 AND t.status NOT IN ('REJECTED','CANCELLED','RESOLVED','CLOSED')
          AND ((e.breach_type = 'FIRST_RESPONSE' AND t.first_response_at IS NULL) OR (e.breach_type = 'RESOLUTION' AND t.resolved_at IS NULL))
          AND e.due_at = CASE WHEN e.breach_type = 'FIRST_RESPONSE' THEN t.first_response_due_at ELSE t.resolution_due_at END`, [l2Cutoff]);
      let level2 = 0;
      for (const b of l2) if (await this.escalate(em, b, 2, now)) level2++;
      if (level1 || level2) this.logger.log(`Recorded ${level1} level-1 and ${level2} level-2 escalations`);
      return { level1, level2 };
    });
  }

  private async escalate(em: EntityManager, b: Breach, level: 1 | 2, now: Date): Promise<boolean> {
    const res = await em.createQueryBuilder().insert().into(Escalation)
      .values({ organizationId: b.organization_id, ticketId: b.ticket_id, breachType: b.breach_type, dueAt: b.due_at, level, detectedAt: now, notifiedMembershipIds: [] })
      .orIgnore().returning(['id']).execute();
    if (!res.raw?.length) return false; // already recorded
    const escalationId = res.raw[0].id as string;
    const recipients = level === 1
      ? await this.notifications.managersOrAdmins(em, b.organization_id, b.department_id)
      : await this.notifications.orgAdmins(em, b.organization_id);
    const what = b.breach_type === BreachType.FIRST_RESPONSE ? 'first response' : 'resolution';
    const notified = await this.notifications.notify(em, {
      organizationId: b.organization_id, recipientMembershipIds: recipients, ticketId: b.ticket_id, type: 'SLA_BREACHED',
      message: `SLA ${what} target missed on ${b.reference}${level === 2 ? ' (second escalation)' : ''}`, dedupeKey: `escalation:${escalationId}`,
    });
    await em.query(`UPDATE escalations SET notified_membership_ids = $2 WHERE id = $1`, [escalationId, notified]);
    await em.query(`UPDATE tickets SET escalation_level = GREATEST(escalation_level, $2) WHERE id = $1`, [b.ticket_id, level]);
    await this.timeline.add(em, { organizationId: b.organization_id, ticketId: b.ticket_id, actorMembershipId: null, type: 'SLA_BREACHED', visibility: Visibility.INTERNAL, data: { breachType: b.breach_type, dueAt: new Date(b.due_at).toISOString(), level } });
    await this.audit.record(em, { organizationId: b.organization_id, actorUserId: null, action: 'sla.escalation', entityType: 'ticket', entityId: b.ticket_id, changes: { breachType: b.breach_type, dueAt: new Date(b.due_at).toISOString(), level, detectedAt: now.toISOString(), notified: notified.length } });
    return true;
  }
}
