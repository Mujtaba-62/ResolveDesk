import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { ApprovalState, Membership, MembershipRole, Ticket, TicketApproval, TicketStatus, WorkflowStep, WorkflowVersion } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';
import { AssignmentService } from '../assignments/assignment.service';

/**
 * Orchestrates what happens once a ticket has a department:
 * matching workflow -> sequential approvals -> least-loaded assignment.
 */
@Injectable()
export class RoutingService {
  constructor(
    private readonly assignment: AssignmentService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly timeline: TimelineService,
  ) {}

  /** Exact category match wins over the type-wide fallback (category NULL). */
  async matchWorkflow(em: EntityManager, organizationId: string, type: string, categoryId: string | null): Promise<WorkflowVersion | null> {
    const rows = await em.query(`
      SELECT wv.id FROM workflows w
      JOIN LATERAL (SELECT v.id FROM workflow_versions v WHERE v.workflow_id = w.id ORDER BY v.version DESC LIMIT 1) wv ON true
      WHERE w.organization_id = $1 AND w.active AND w.ticket_type = $2 AND (w.category_id = $3 OR w.category_id IS NULL)
      ORDER BY (w.category_id IS NULL) ASC LIMIT 1`, [organizationId, type, categoryId]);
    if (rows.length === 0) return null;
    return em.getRepository(WorkflowVersion).findOneByOrFail({ id: rows[0].id });
  }

  async eligibleApprovers(em: EntityManager, organizationId: string, step: { approverRole: MembershipRole; approverDepartmentId: string | null }, excludeMembershipId?: string): Promise<string[]> {
    const params: unknown[] = [organizationId, step.approverRole];
    let deptJoin = '';
    if (step.approverDepartmentId) { params.push(step.approverDepartmentId); deptJoin = `JOIN department_members dm ON dm.membership_id = m.id AND dm.organization_id = m.organization_id AND dm.department_id = $3`; }
    const rows: { id: string }[] = await em.query(`SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id ${deptJoin}
      WHERE m.organization_id = $1 AND m.role = $2 AND m.active AND u.is_active`, params);
    return rows.map((r) => r.id).filter((id) => id !== excludeMembershipId);
  }

  async notifyCurrentApprovers(em: EntityManager, ticket: Ticket, step: WorkflowStep) {
    const approvers = await this.eligibleApprovers(em, ticket.organizationId, step, ticket.requesterMembershipId);
    if (approvers.length === 0) {
      // Later unavailability is flagged to org admins.
      const admins = await this.notifications.orgAdmins(em, ticket.organizationId);
      await this.notifications.notify(em, { organizationId: ticket.organizationId, recipientMembershipIds: admins, ticketId: ticket.id, type: 'APPROVER_UNAVAILABLE', message: `${ticket.reference}: no eligible approver for step "${step.name}"`, dedupeKey: `no-approver:${ticket.id}:${step.id}` });
      return;
    }
    await this.notifications.notify(em, { organizationId: ticket.organizationId, recipientMembershipIds: approvers, ticketId: ticket.id, type: 'APPROVAL_REQUESTED', message: `${ticket.reference} needs your approval (${step.name})`, dedupeKey: `approval-req:${ticket.id}:${step.id}` });
  }

  /** Must be called inside a transaction with the ticket row locked. */
  async route(em: EntityManager, ticket: Ticket, actorUserId: string | null, correlationId?: string): Promise<void> {
    if (ticket.status !== TicketStatus.OPEN || !ticket.departmentId) return;
    const existing = await em.getRepository(TicketApproval).find({ where: { ticketId: ticket.id } });
    if (existing.length === 0 && !ticket.workflowVersionId) {
      const wv = await this.matchWorkflow(em, ticket.organizationId, ticket.type, ticket.categoryId);
      if (wv) {
        const steps = await em.getRepository(WorkflowStep).find({ where: { workflowVersionId: wv.id }, order: { position: 'ASC' } });
        if (steps.length > 0) {
          for (const s of steps) {
            await em.getRepository(TicketApproval).insert({ organizationId: ticket.organizationId, ticketId: ticket.id, workflowStepId: s.id, position: s.position, state: ApprovalState.PENDING });
          }
          await em.getRepository(Ticket).createQueryBuilder().update().set({ workflowVersionId: wv.id, status: TicketStatus.PENDING_APPROVAL }).where('id = :id', { id: ticket.id }).execute();
          ticket.workflowVersionId = wv.id; ticket.status = TicketStatus.PENDING_APPROVAL;
          await this.timeline.add(em, { organizationId: ticket.organizationId, ticketId: ticket.id, actorMembershipId: null, type: 'APPROVAL_STARTED', data: { workflowVersionId: wv.id, steps: steps.map((s) => s.name) } });
          await this.audit.record(em, { organizationId: ticket.organizationId, actorUserId, action: 'ticket.workflow_started', entityType: 'ticket', entityId: ticket.id, changes: { workflowVersionId: wv.id, version: wv.version }, correlationId });
          await this.notifyCurrentApprovers(em, ticket, steps[0]);
          return;
        }
      }
    }
    if (existing.some((a) => a.state === ApprovalState.PENDING || a.state === ApprovalState.REJECTED)) return;
    await this.assignment.autoAssign(em, ticket, actorUserId, correlationId);
  }

  async membershipName(em: EntityManager, id: string | null) {
    if (!id) return null;
    const m = await em.getRepository(Membership).findOne({ where: { id }, relations: { user: true } });
    return m?.user?.name ?? null;
  }
}
