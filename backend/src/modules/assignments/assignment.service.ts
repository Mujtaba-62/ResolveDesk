import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Clock } from '../../common/clock';
import { ACTIVE_ASSIGNED_STATUSES, Department, MembershipRole, Ticket, TicketStatus, Visibility } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';
import { AgentCandidate, chooseAgent } from './assignment-policy';

@Injectable()
export class AssignmentService {
  constructor(private readonly clock: Clock, private readonly audit: AuditService, private readonly notifications: NotificationsService, private readonly timeline: TimelineService) {}

  /** Locks the department row so concurrent assignments see a consistent workload. */
  async lockDepartment(em: EntityManager, organizationId: string, departmentId: string) {
    await em.query(`SELECT id FROM departments WHERE id = $1 AND organization_id = $2 FOR UPDATE`, [departmentId, organizationId]);
  }

  /** Active agents of the department with their workload (one aggregate query, no per-agent loop). */
  async candidates(em: EntityManager, organizationId: string, departmentId: string): Promise<AgentCandidate[]> {
    const rows: { id: string; active_count: number; last_assigned_at: Date | null }[] = await em.query(`
      SELECT m.id,
             COUNT(t.id) FILTER (WHERE t.status = ANY($3))::int AS active_count,
             MAX(t.assigned_at) AS last_assigned_at
      FROM department_members dm
      JOIN memberships m ON m.id = dm.membership_id AND m.organization_id = dm.organization_id
      JOIN users u ON u.id = m.user_id
      JOIN departments d ON d.id = dm.department_id AND d.organization_id = dm.organization_id
      LEFT JOIN tickets t ON t.organization_id = m.organization_id AND t.assignee_membership_id = m.id
      WHERE dm.organization_id = $1 AND dm.department_id = $2 AND d.active
        AND m.role = 'AGENT' AND m.active AND u.is_active
      GROUP BY m.id`, [organizationId, departmentId, ACTIVE_ASSIGNED_STATUSES]);
    return rows.map((r) => ({ membershipId: r.id, activeCount: Number(r.active_count), lastAssignedAt: r.last_assigned_at ? new Date(r.last_assigned_at) : null }));
  }

  async isEligibleAssignee(em: EntityManager, organizationId: string, departmentId: string, membershipId: string): Promise<boolean> {
    const c = await this.candidates(em, organizationId, departmentId);
    return c.some((x) => x.membershipId === membershipId);
  }

  /**
   * Auto-assign within the caller's transaction. Ticket must be locked by the caller.
   * Returns the chosen membership id, or null if the department has no eligible agent
   * (ticket stays OPEN and managers are notified).
   */
  async autoAssign(em: EntityManager, ticket: Ticket, actorUserId: string | null, correlationId?: string): Promise<string | null> {
    if (!ticket.departmentId) return null;
    await this.lockDepartment(em, ticket.organizationId, ticket.departmentId);
    const chosen = chooseAgent(await this.candidates(em, ticket.organizationId, ticket.departmentId));
    const now = this.clock.now();
    if (!chosen) {
      if (ticket.status !== TicketStatus.OPEN) {
        await em.getRepository(Ticket).createQueryBuilder().update().set({ status: TicketStatus.OPEN }).where('id = :id', { id: ticket.id }).execute();
        ticket.status = TicketStatus.OPEN;
      }
      await this.timeline.add(em, { organizationId: ticket.organizationId, ticketId: ticket.id, actorMembershipId: null, type: 'ASSIGNMENT_PENDING', visibility: Visibility.INTERNAL, data: { reason: 'No eligible agent in department' } });
      const recipients = await this.notifications.managersOrAdmins(em, ticket.organizationId, ticket.departmentId);
      await this.notifications.notify(em, { organizationId: ticket.organizationId, recipientMembershipIds: recipients, ticketId: ticket.id, type: 'NO_ELIGIBLE_AGENT', message: `${ticket.reference} is waiting in the queue: no eligible agent is available`, dedupeKey: `no-agent:${ticket.id}:${ticket.version}` });
      return null;
    }
    await em.getRepository(Ticket).createQueryBuilder().update()
      .set({ assigneeMembershipId: chosen.membershipId, status: TicketStatus.ASSIGNED, assignedAt: now })
      .where('id = :id', { id: ticket.id }).execute();
    ticket.assigneeMembershipId = chosen.membershipId; ticket.status = TicketStatus.ASSIGNED; ticket.assignedAt = now;
    await this.timeline.add(em, { organizationId: ticket.organizationId, ticketId: ticket.id, actorMembershipId: null, type: 'ASSIGNED', data: { assigneeMembershipId: chosen.membershipId, automatic: true, workload: chosen.activeCount } });
    await this.audit.record(em, { organizationId: ticket.organizationId, actorUserId, action: 'ticket.auto_assign', entityType: 'ticket', entityId: ticket.id, changes: { assigneeMembershipId: chosen.membershipId, workloadAtAssignment: chosen.activeCount }, correlationId });
    await this.notifications.notify(em, { organizationId: ticket.organizationId, recipientMembershipIds: [chosen.membershipId], ticketId: ticket.id, type: 'ASSIGNED', message: `${ticket.reference} has been assigned to you`, dedupeKey: `assigned:${ticket.id}:${now.getTime()}` });
    await this.notifications.notify(em, { organizationId: ticket.organizationId, recipientMembershipIds: [ticket.requesterMembershipId], ticketId: ticket.id, type: 'STATUS_CHANGED', message: `${ticket.reference} has been assigned to an agent`, dedupeKey: `assigned-req:${ticket.id}:${now.getTime()}`, email: false });
    return chosen.membershipId;
  }
}

export { MembershipRole };
