import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Clock } from '../../common/clock';
import { badRequest, conflict, forbidden, notFound, staleVersion } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import {
  ApprovalState, Category, Department, MembershipRole, Ticket, TicketApproval, TicketStatus, Workflow, WorkflowStep, WorkflowVersion,
} from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';
import { currentApproval, isDesignatedApprover } from './approval-policy';
import { ApprovalDecisionDto, CreateWorkflowDto, UpdateDraftDto, WorkflowStepDto } from './dto/workflow.dto';
import { RoutingService } from './routing.service';

@Injectable()
export class WorkflowsService {
  constructor(
    private readonly ds: DataSource,
    private readonly clock: Clock,
    private readonly routing: RoutingService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly timeline: TimelineService,
  ) {}

  private async validateSteps(em: EntityManager, orgId: string, steps: WorkflowStepDto[]) {
    for (const s of steps) {
      if (s.approverRole === MembershipRole.DEPT_MANAGER && !s.approverDepartmentId) throw badRequest('STEP_NEEDS_DEPARTMENT', `Step "${s.name}" needs an approver department`);
      if (s.approverDepartmentId && !(await em.getRepository(Department).exist({ where: { id: s.approverDepartmentId, organizationId: orgId } }))) throw notFound('Department');
    }
  }

  async list(t: TenantContext) {
    const workflows = await this.ds.getRepository(Workflow).find({ where: { organizationId: t.organizationId }, order: { name: 'ASC' } });
    const versions = await this.ds.query(`
      SELECT v.id, v.workflow_id AS "workflowId", v.version, v.published_at AS "publishedAt", v.category_id AS "categoryId", v.ticket_type AS "ticketType",
        COALESCE(json_agg(json_build_object('position', s.position, 'name', s.name, 'approverRole', s.approver_role, 'approverDepartmentId', s.approver_department_id, 'approverDepartmentName', d.name) ORDER BY s.position) FILTER (WHERE s.id IS NOT NULL), '[]') AS steps
      FROM workflow_versions v LEFT JOIN workflow_steps s ON s.workflow_version_id = v.id LEFT JOIN departments d ON d.id = s.approver_department_id
      WHERE v.organization_id = $1 GROUP BY v.id ORDER BY v.version DESC`, [t.organizationId]);
    const cats = await this.ds.getRepository(Category).find({ where: { organizationId: t.organizationId } });
    return workflows.map((w) => ({
      ...w, categoryName: cats.find((c) => c.id === w.categoryId)?.name ?? null,
      versions: versions.filter((v: any) => v.workflowId === w.id),
    }));
  }

  async create(t: TenantContext, dto: CreateWorkflowDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      if (dto.categoryId && !(await em.getRepository(Category).exist({ where: { id: dto.categoryId, organizationId: t.organizationId } }))) throw notFound('Category');
      await this.validateSteps(em, t.organizationId, dto.steps);
      const w = await em.getRepository(Workflow).save(em.getRepository(Workflow).create({
        organizationId: t.organizationId, name: dto.name, ticketType: dto.ticketType, categoryId: dto.categoryId ?? null, active: true,
        draftSteps: dto.steps.map((s) => ({ name: s.name, approverRole: s.approverRole, approverDepartmentId: s.approverDepartmentId ?? null })),
      }));
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'workflow.create', entityType: 'workflow', entityId: w.id, changes: { name: w.name, ticketType: w.ticketType, categoryId: w.categoryId, steps: w.draftSteps.length }, correlationId: cid });
      return w;
    });
  }

  async updateDraft(t: TenantContext, id: string, dto: UpdateDraftDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const w = await em.getRepository(Workflow).findOne({ where: { id, organizationId: t.organizationId } });
      if (!w) throw notFound('Workflow');
      await this.validateSteps(em, t.organizationId, dto.steps);
      await em.getRepository(Workflow).update({ id }, { ...(dto.name ? { name: dto.name } : {}), draftSteps: dto.steps.map((s) => ({ name: s.name, approverRole: s.approverRole, approverDepartmentId: s.approverDepartmentId ?? null })) as any });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'workflow.draft_update', entityType: 'workflow', entityId: id, changes: { steps: dto.steps.length }, correlationId: cid });
      return em.getRepository(Workflow).findOneByOrFail({ id });
    });
  }

  async setActive(t: TenantContext, id: string, active: boolean, cid?: string) {
    return this.ds.transaction(async (em) => {
      const w = await em.getRepository(Workflow).findOne({ where: { id, organizationId: t.organizationId } });
      if (!w) throw notFound('Workflow');
      await em.getRepository(Workflow).update({ id }, { active });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: active ? 'workflow.activate' : 'workflow.deactivate', entityType: 'workflow', entityId: id, correlationId: cid });
      return em.getRepository(Workflow).findOneByOrFail({ id });
    });
  }

  /** Publishing snapshots the draft as an immutable version; existing tickets keep their version. */
  async publish(t: TenantContext, id: string, cid?: string) {
    return this.ds.transaction(async (em) => {
      const w = await em.getRepository(Workflow).createQueryBuilder('w').setLock('pessimistic_write').where('w.id = :id AND w.organization_id = :o', { id, o: t.organizationId }).getOne();
      if (!w) throw notFound('Workflow');
      if (w.draftSteps.length === 0) throw badRequest('NO_STEPS', 'Add at least one approval step before publishing');
      for (const s of w.draftSteps) {
        const approvers = await this.routing.eligibleApprovers(em, t.organizationId, s);
        if (approvers.length === 0) throw badRequest('NO_ELIGIBLE_APPROVER', `Step "${s.name}" has no eligible approver`);
      }
      const max = await em.getRepository(WorkflowVersion).createQueryBuilder('v').select('COALESCE(MAX(v.version),0)', 'v').where('v.workflow_id = :id', { id }).getRawOne<{ v: number }>();
      const version = await em.getRepository(WorkflowVersion).save(em.getRepository(WorkflowVersion).create({
        organizationId: t.organizationId, workflowId: id, version: Number(max?.v ?? 0) + 1, ticketType: w.ticketType, categoryId: w.categoryId, publishedAt: this.clock.now(), publishedBy: t.userId,
      }));
      let pos = 1;
      for (const s of w.draftSteps) {
        await em.getRepository(WorkflowStep).insert({ organizationId: t.organizationId, workflowVersionId: version.id, position: pos++, name: s.name, approverRole: s.approverRole, approverDepartmentId: s.approverDepartmentId });
      }
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'workflow.publish', entityType: 'workflow', entityId: id, changes: { version: version.version, steps: w.draftSteps.map((s) => s.name) }, correlationId: cid });
      return version;
    });
  }

  /** Pending approvals where the caller is a designated approver of the current step. */
  async myApprovals(t: TenantContext) {
    const rows = await this.ds.query(`
      SELECT a.id, a.ticket_id AS "ticketId", a.position, s.name AS "stepName", s.approver_role AS "approverRole", s.approver_department_id AS "approverDepartmentId",
             tk.reference, tk.subject, tk.type, tk.priority, tk.version, tk.created_at AS "createdAt", tk.requester_membership_id AS "requesterMembershipId",
             ru.name AS "requesterName", c.name AS "categoryName", (SELECT COUNT(*)::int FROM ticket_approvals x WHERE x.ticket_id = a.ticket_id) AS "totalSteps"
      FROM ticket_approvals a
      JOIN workflow_steps s ON s.id = a.workflow_step_id
      JOIN tickets tk ON tk.id = a.ticket_id AND tk.organization_id = a.organization_id
      JOIN memberships rm ON rm.id = tk.requester_membership_id JOIN users ru ON ru.id = rm.user_id
      LEFT JOIN categories c ON c.id = tk.category_id
      WHERE a.organization_id = $1 AND a.state = 'PENDING' AND tk.status = 'PENDING_APPROVAL'
        AND a.position = (SELECT MIN(p.position) FROM ticket_approvals p WHERE p.ticket_id = a.ticket_id AND p.state = 'PENDING')
        AND s.approver_role = $2 AND (s.approver_department_id IS NULL OR s.approver_department_id = ANY($3))
        AND tk.requester_membership_id <> $4
      ORDER BY tk.created_at ASC, a.id`, [t.organizationId, t.role, t.departmentIds, t.membership.id]);
    return rows;
  }

  async decide(t: TenantContext, ticketId: string, approvalId: string, dto: ApprovalDecisionDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const ticket = await em.getRepository(Ticket).createQueryBuilder('t').setLock('pessimistic_write')
        .where('t.id = :id AND t.organization_id = :o', { id: ticketId, o: t.organizationId }).getOne();
      if (!ticket) throw notFound('Ticket');
      const approvals = await em.getRepository(TicketApproval).find({ where: { ticketId: ticket.id }, order: { position: 'ASC' } });
      const approval = approvals.find((a) => a.id === approvalId);
      if (!approval) throw notFound('Approval');
      const step = await em.getRepository(WorkflowStep).findOneByOrFail({ id: approval.workflowStepId });
      if (!isDesignatedApprover({ membershipId: t.membership.id, role: t.role, departmentIds: t.departmentIds }, step)) throw forbidden('You are not a designated approver for this step');
      if (ticket.requesterMembershipId === t.membership.id) throw forbidden('Requesters cannot approve their own tickets');
      if (ticket.version !== dto.version) throw staleVersion();
      if (ticket.status !== TicketStatus.PENDING_APPROVAL || approval.state !== ApprovalState.PENDING) throw conflict('APPROVAL_NOT_PENDING', 'This approval has already been decided');
      const current = currentApproval(approvals);
      if (!current || current.id !== approval.id) throw conflict('NOT_CURRENT_STEP', 'Earlier approval steps must be decided first');
      if (dto.decision === 'REJECTED' && !(dto.reason && dto.reason.trim().length >= 3)) throw badRequest('REASON_REQUIRED', 'Rejection requires a reason');

      const now = this.clock.now();
      // Conditional update guards against a concurrent decision on the same step.
      const res = await em.getRepository(TicketApproval).createQueryBuilder().update()
        .set({ state: dto.decision === 'APPROVED' ? ApprovalState.APPROVED : ApprovalState.REJECTED, decidedBy: t.membership.id, decidedAt: now, reason: dto.reason?.trim() || null })
        .where('id = :id AND state = :pending', { id: approval.id, pending: ApprovalState.PENDING }).execute();
      if (!res.affected) throw conflict('APPROVAL_NOT_PENDING', 'This approval has already been decided');
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: dto.decision === 'APPROVED' ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED', data: { step: step.name, position: step.position, reason: dto.reason ?? null } });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: `approval.${dto.decision.toLowerCase()}`, entityType: 'ticket', entityId: ticket.id, changes: { approvalId, step: step.name, position: step.position, reason: dto.reason ?? null }, correlationId: cid });

      if (dto.decision === 'REJECTED') {
        await em.getRepository(TicketApproval).createQueryBuilder().update().set({ state: ApprovalState.CANCELLED }).where('ticket_id = :id AND state = :p', { id: ticket.id, p: ApprovalState.PENDING }).execute();
        await em.getRepository(Ticket).createQueryBuilder().update().set({ status: TicketStatus.REJECTED }).where('id = :id', { id: ticket.id }).execute();
        await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: [ticket.requesterMembershipId], ticketId: ticket.id, type: 'APPROVAL_DECIDED', message: `${ticket.reference} was rejected at "${step.name}"`, dedupeKey: `approval-decided:${approval.id}` });
      } else {
        await em.getRepository(Ticket).createQueryBuilder().update().set({ escalationLevel: () => 'escalation_level' }).where('id = :id', { id: ticket.id }).execute(); // bumps version
        const remaining = approvals.filter((a) => a.id !== approval.id && a.state === ApprovalState.PENDING).sort((a, b) => a.position - b.position);
        await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: [ticket.requesterMembershipId], ticketId: ticket.id, type: 'APPROVAL_DECIDED', message: `${ticket.reference}: "${step.name}" approved`, dedupeKey: `approval-decided:${approval.id}`, email: remaining.length === 0 });
        if (remaining.length > 0) {
          const next = await em.getRepository(WorkflowStep).findOneByOrFail({ id: remaining[0].workflowStepId });
          await this.routing.notifyCurrentApprovers(em, ticket, next);
        } else {
          // Final approval: move to OPEN and run assignment (ASSIGNED, or stays OPEN in the queue).
          await em.getRepository(Ticket).createQueryBuilder().update().set({ status: TicketStatus.OPEN }).where('id = :id', { id: ticket.id }).execute();
          ticket.status = TicketStatus.OPEN;
          await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: null, type: 'APPROVAL_COMPLETED', data: {} });
          await this.routing.route(em, ticket, t.userId, cid);
        }
      }
      return em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
    });
  }
}
