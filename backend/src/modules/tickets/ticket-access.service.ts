import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { notFound } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { MembershipRole, Ticket } from '../../database/entities';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TicketPermissions {
  canView: boolean;
  /** Org admin or manager of the ticket's department. */
  canManage: boolean;
  /** Can see internal notes and act as staff (manager or assignee). */
  isStaff: boolean;
  isRequester: boolean;
  isAssignee: boolean;
  isApprover: boolean;
}

/** Resource-level authorization for tickets and every child resource (IDOR protection). */
@Injectable()
export class TicketAccessService {
  constructor(private readonly ds: DataSource) {}

  async isApproverFor(em: EntityManager, t: TenantContext, ticketId: string): Promise<boolean> {
    if (![MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER].includes(t.role)) return false;
    const rows = await em.query(`SELECT 1 FROM ticket_approvals a JOIN workflow_steps s ON s.id = a.workflow_step_id
      WHERE a.ticket_id = $1 AND a.organization_id = $2 AND s.approver_role = $3 AND (s.approver_department_id IS NULL OR s.approver_department_id = ANY($4)) LIMIT 1`,
      [ticketId, t.organizationId, t.role, t.departmentIds]);
    return rows.length > 0;
  }

  async permissions(em: EntityManager, t: TenantContext, ticket: Ticket): Promise<TicketPermissions> {
    const isAdmin = t.role === MembershipRole.ORG_ADMIN;
    const isDeptManager = t.role === MembershipRole.DEPT_MANAGER && !!ticket.departmentId && t.departmentIds.includes(ticket.departmentId);
    const isAssignee = !!ticket.assigneeMembershipId && ticket.assigneeMembershipId === t.membership.id;
    const isRequester = ticket.requesterMembershipId === t.membership.id;
    const canManage = isAdmin || isDeptManager;
    const isStaff = canManage || isAssignee;
    const isApprover = !isStaff ? await this.isApproverFor(em, t, ticket.id) : false;
    return { canView: isStaff || isRequester || isApprover, canManage, isStaff, isRequester, isAssignee, isApprover };
  }

  /** Loads a ticket in the tenant and enforces view access; returns 404 for both missing and forbidden. */
  async load(t: TenantContext, ticketId: string, opts: { em?: EntityManager; lock?: boolean } = {}): Promise<{ ticket: Ticket; perms: TicketPermissions }> {
    if (!UUID_RE.test(ticketId)) throw notFound('Ticket');
    const em = opts.em ?? this.ds.manager;
    const qb = em.getRepository(Ticket).createQueryBuilder('t').where('t.id = :id AND t.organization_id = :o', { id: ticketId, o: t.organizationId });
    if (opts.lock) qb.setLock('pessimistic_write');
    const ticket = await qb.getOne();
    if (!ticket) throw notFound('Ticket');
    const perms = await this.permissions(em, t, ticket);
    if (!perms.canView) throw notFound('Ticket');
    return { ticket, perms };
  }
}
