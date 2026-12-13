import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { Clock } from '../../common/clock';
import { AppError, badRequest, conflict, forbidden, notFound, staleVersion } from '../../common/errors';
import { sortDir, toPage } from '../../common/pagination';
import { TenantContext } from '../../common/request-context';
import {
  AiPrediction, ApprovalState, Category, Feedback, MembershipRole, PRIORITY_RANK, Ticket, TicketApproval, TicketPriority, TicketStatus, TriageStatus, Visibility,
} from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { OUTBOX_TRIAGE, OutboxService } from '../core/outbox.service';
import { TimelineService } from '../core/timeline.service';
import { AssignmentService } from '../assignments/assignment.service';
import { computeDeadlines, obligationState } from '../sla/sla-calculator';
import { SlaService } from '../sla/sla.service';
import { RoutingService } from '../workflows/routing.service';
import { allowedTransitions, checkTransition } from './ticket-state-machine';
import { TicketAccessService, TicketPermissions } from './ticket-access.service';
import { AssignDto, CreateTicketDto, ListTicketsQueryDto, TICKET_SORT_FIELDS, TransitionDto, TriageDto } from './dto/ticket.dto';
import { currentApproval, isDesignatedApprover } from '../workflows/approval-policy';

@Injectable()
export class TicketsService {
  constructor(
    private readonly ds: DataSource,
    private readonly clock: Clock,
    private readonly access: TicketAccessService,
    private readonly sla: SlaService,
    private readonly routing: RoutingService,
    private readonly assignment: AssignmentService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly outbox: OutboxService,
    private readonly timeline: TimelineService,
  ) {}

  // ---------------- create ----------------
  async create(t: TenantContext, dto: CreateTicketDto, cid?: string) {
    const ticketId = await this.ds.transaction(async (em) => {
      let category: Category | null = null;
      if (dto.categoryId) {
        category = await em.getRepository(Category).findOne({ where: { id: dto.categoryId, organizationId: t.organizationId, active: true } });
        if (!category) throw badRequest('INVALID_CATEGORY', 'Category does not exist in this organization');
      }
      const now = this.clock.now();
      const policy = await this.sla.activePolicy(em, t.organizationId, TicketPriority.MEDIUM);
      const deadlines = computeDeadlines(now, policy.responseMinutes, policy.resolutionMinutes);
      const [{ ref }] = await em.query(`SELECT 'RD-' || nextval('ticket_reference_seq') AS ref`);
      const ticket = await em.getRepository(Ticket).save(em.getRepository(Ticket).create({
        organizationId: t.organizationId, reference: ref, requesterMembershipId: t.membership.id, type: dto.type, subject: dto.subject, description: dto.description,
        categoryId: category?.id ?? null, departmentId: category?.departmentId ?? null, priority: TicketPriority.MEDIUM, prioritySource: 'DEFAULT',
        status: TicketStatus.OPEN, triageStatus: TriageStatus.PENDING, slaPolicyId: policy.id, ...deadlines, escalationLevel: 0, reopenCount: 0, createdAt: now,
      }));
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: 'CREATED', data: { type: dto.type, categoryId: category?.id ?? null }, at: now });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'ticket.create', entityType: 'ticket', entityId: ticket.id, changes: { reference: ref, type: dto.type, categoryId: category?.id ?? null, slaPolicyId: policy.id, slaVersion: policy.version }, correlationId: cid });
      await this.outbox.enqueue(em, t.organizationId, OUTBOX_TRIAGE, { ticketId: ticket.id, organizationId: t.organizationId }, `triage:${ticket.id}`);
      await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: [t.membership.id], ticketId: ticket.id, type: 'SUBMITTED', message: `${ref} was submitted`, dedupeKey: `submitted:${ticket.id}` });
      // Requester-chosen category routes immediately; AI only suggests later.
      if (category) await this.routing.route(em, ticket, t.userId, cid);
      return ticket.id;
    });
    const fresh = await this.ds.getRepository(Ticket).findOneByOrFail({ id: ticketId });
    return {
      id: fresh.id, reference: fresh.reference, status: fresh.status, priority: fresh.priority, triageStatus: fresh.triageStatus, version: fresh.version,
      firstResponseDueAt: fresh.firstResponseDueAt, resolutionDueAt: fresh.resolutionDueAt,
    };
  }

  // ---------------- list ----------------
  async list(t: TenantContext, q: ListTicketsQueryDto) {
    const qb = this.ds.getRepository(Ticket).createQueryBuilder('t')
      .leftJoin('t.department', 'd').leftJoin('t.category', 'c')
      .leftJoin('t.requester', 'rm').leftJoin('rm.user', 'ru')
      .leftJoin('t.assignee', 'am').leftJoin('am.user', 'au')
      .select(['t.id', 't.reference', 't.type', 't.subject', 't.priority', 't.status', 't.triageStatus', 't.createdAt', 't.updatedAt', 't.firstResponseDueAt', 't.resolutionDueAt',
        't.firstResponseAt', 't.resolvedAt', 't.escalationLevel', 't.departmentId', 't.categoryId', 't.assigneeMembershipId', 't.requesterMembershipId', 't.version'])
      .addSelect(['d.id', 'd.name', 'c.id', 'c.name', 'rm.id', 'ru.id', 'ru.name', 'am.id', 'au.id', 'au.name'])
      .where('t.organization_id = :org', { org: t.organizationId });

    // Role scope is applied before any user filter.
    const me = t.membership.id;
    if (t.role === MembershipRole.DEPT_MANAGER) {
      qb.andWhere(`(t.department_id = ANY(:depts) OR t.requester_membership_id = :me OR t.assignee_membership_id = :me OR EXISTS (
        SELECT 1 FROM ticket_approvals a JOIN workflow_steps s ON s.id = a.workflow_step_id WHERE a.ticket_id = t.id AND s.approver_role = 'DEPT_MANAGER' AND s.approver_department_id = ANY(:depts)))`, { depts: t.departmentIds, me });
    } else if (t.role === MembershipRole.AGENT) {
      qb.andWhere('(t.assignee_membership_id = :me OR t.requester_membership_id = :me)', { me });
    } else if (t.role === MembershipRole.REQUESTER) {
      qb.andWhere('t.requester_membership_id = :me', { me });
    }

    if (q.view === 'mine') qb.andWhere('t.requester_membership_id = :me', { me });
    if (q.view === 'assigned') qb.andWhere('t.assignee_membership_id = :me', { me });
    if (q.view === 'queue') qb.andWhere(`t.status = 'OPEN' AND t.assignee_membership_id IS NULL`);
    if (q.view === 'overdue') qb.andWhere(`((t.first_response_at IS NULL AND t.first_response_due_at < :now) OR (t.resolved_at IS NULL AND t.resolution_due_at < :now)) AND t.status NOT IN ('REJECTED','CANCELLED','CLOSED','RESOLVED')`, { now: this.clock.now() });
    if (q.q) {
      const term = q.q.trim();
      qb.andWhere(`(t.reference ILIKE :like OR t.subject ILIKE :like OR to_tsvector('simple', t.subject || ' ' || t.description) @@ plainto_tsquery('simple', :term))`, { like: `%${term.replace(/[%_\\]/g, (m) => '\\' + m)}%`, term });
    }
    if (q.status?.length) qb.andWhere('t.status IN (:...statuses)', { statuses: q.status });
    if (q.priority?.length) qb.andWhere('t.priority IN (:...priorities)', { priorities: q.priority });
    if (q.departmentId) qb.andWhere('t.department_id = :dept', { dept: q.departmentId });
    if (q.categoryId) qb.andWhere('t.category_id = :cat', { cat: q.categoryId });
    if (q.assigneeId === 'unassigned') qb.andWhere('t.assignee_membership_id IS NULL');
    else if (q.assigneeId) qb.andWhere('t.assignee_membership_id = :aid', { aid: q.assigneeId });
    if (q.type) qb.andWhere('t.type = :type', { type: q.type });
    if (q.from) qb.andWhere('t.created_at >= :from', { from: new Date(q.from) });
    if (q.to) qb.andWhere('t.created_at < :to', { to: new Date(q.to) });

    const sortCol = TICKET_SORT_FIELDS[q.sortBy ?? 'createdAt'];
    qb.orderBy(sortCol, sortDir(q.sortOrder)).addOrderBy('t.id', 'ASC').skip((q.page - 1) * q.limit).take(q.limit);
    const [rows, total] = await qb.getManyAndCount();
    const now = this.clock.now();
    const items = rows.map((r) => ({
      id: r.id, reference: r.reference, type: r.type, subject: r.subject, priority: r.priority, status: r.status, triageStatus: r.triageStatus, version: r.version,
      createdAt: r.createdAt, updatedAt: r.updatedAt, firstResponseDueAt: r.firstResponseDueAt, resolutionDueAt: r.resolutionDueAt, escalationLevel: r.escalationLevel,
      department: r.department ? { id: r.department.id, name: r.department.name } : null,
      category: r.category ? { id: r.category.id, name: r.category.name } : null,
      requester: { id: r.requesterMembershipId, name: r.requester?.user?.name ?? null },
      assignee: r.assigneeMembershipId ? { id: r.assigneeMembershipId, name: r.assignee?.user?.name ?? null } : null,
      sla: this.slaSummary(r, now),
    }));
    return toPage(items, total, q.page, q.limit);
  }

  private slaSummary(t: Pick<Ticket, 'firstResponseDueAt' | 'firstResponseAt' | 'resolutionDueAt' | 'resolvedAt' | 'status'>, now: Date) {
    const inactive = [TicketStatus.REJECTED, TicketStatus.CANCELLED].includes(t.status);
    return {
      firstResponse: inactive && !t.firstResponseAt ? 'N/A' : obligationState(t.firstResponseDueAt, t.firstResponseAt, now),
      resolution: inactive && !t.resolvedAt ? 'N/A' : obligationState(t.resolutionDueAt, t.resolvedAt, now),
    };
  }

  // ---------------- detail ----------------
  async detail(t: TenantContext, id: string) {
    const { ticket, perms } = await this.access.load(t, id);
    return this.toDetail(this.ds.manager, t, ticket, perms);
  }

  private async toDetail(em: EntityManager, t: TenantContext, ticket: Ticket, perms: TicketPermissions) {
    const [names] = await em.query(`SELECT d.name AS "departmentName", c.name AS "categoryName", ru.name AS "requesterName", au.name AS "assigneeName",
        sp.version AS "slaVersion", sp.response_minutes AS "responseMinutes", sp.resolution_minutes AS "resolutionMinutes"
      FROM tickets t LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN categories c ON c.id = t.category_id
      JOIN memberships rm ON rm.id = t.requester_membership_id JOIN users ru ON ru.id = rm.user_id
      LEFT JOIN memberships am ON am.id = t.assignee_membership_id LEFT JOIN users au ON au.id = am.user_id
      JOIN sla_policies sp ON sp.id = t.sla_policy_id WHERE t.id = $1`, [ticket.id]);
    const approvals = await em.query(`SELECT a.id, a.position, a.state, a.reason, a.decided_at AS "decidedAt", s.name AS "stepName", s.approver_role AS "approverRole",
        s.approver_department_id AS "approverDepartmentId", d.name AS "approverDepartmentName", du.name AS "decidedByName"
      FROM ticket_approvals a JOIN workflow_steps s ON s.id = a.workflow_step_id LEFT JOIN departments d ON d.id = s.approver_department_id
      LEFT JOIN memberships dm ON dm.id = a.decided_by LEFT JOIN users du ON du.id = dm.user_id
      WHERE a.ticket_id = $1 ORDER BY a.position`, [ticket.id]);
    const current = currentApproval(approvals as { id: string; position: number; state: ApprovalState; approverRole: MembershipRole; approverDepartmentId: string | null }[]);
    const canDecideApprovalId = current && ticket.status === TicketStatus.PENDING_APPROVAL && !perms.isRequester
      && isDesignatedApprover({ membershipId: t.membership.id, role: t.role, departmentIds: t.departmentIds }, current as any) ? current.id : null;
    const feedback = await em.getRepository(Feedback).findOne({ where: { ticketId: ticket.id } });
    const prediction = perms.isStaff ? await em.getRepository(AiPrediction).findOne({ where: { ticketId: ticket.id }, order: { createdAt: 'DESC' } }) : null;
    const actor = { isRequester: perms.isRequester, isAssignee: perms.isAssignee, isManager: perms.canManage };
    const transitions = allowedTransitions(ticket.status, actor).filter((tr) => !(tr.to === TicketStatus.IN_PROGRESS && ticket.status === TicketStatus.RESOLVED && (!ticket.lastResolvedAt || this.clock.now().getTime() - ticket.lastResolvedAt.getTime() > 7 * 86400_000)));
    return {
      id: ticket.id, reference: ticket.reference, type: ticket.type, subject: ticket.subject, description: ticket.description, priority: ticket.priority, prioritySource: ticket.prioritySource,
      status: ticket.status, triageStatus: ticket.triageStatus, version: ticket.version, createdAt: ticket.createdAt, updatedAt: ticket.updatedAt,
      department: ticket.departmentId ? { id: ticket.departmentId, name: names.departmentName } : null,
      category: ticket.categoryId ? { id: ticket.categoryId, name: names.categoryName } : null,
      requester: { id: ticket.requesterMembershipId, name: names.requesterName },
      assignee: ticket.assigneeMembershipId ? { id: ticket.assigneeMembershipId, name: names.assigneeName } : null,
      sla: {
        policyVersion: names.slaVersion, responseMinutes: names.responseMinutes, resolutionMinutes: names.resolutionMinutes,
        firstResponseDueAt: ticket.firstResponseDueAt, resolutionDueAt: ticket.resolutionDueAt, firstResponseAt: ticket.firstResponseAt, resolvedAt: ticket.resolvedAt,
        ...this.slaSummary(ticket, this.clock.now()), escalationLevel: ticket.escalationLevel,
      },
      resolutionNote: ticket.resolutionNote, assignedAt: ticket.assignedAt, lastResolvedAt: ticket.lastResolvedAt, closedAt: ticket.closedAt, reopenCount: ticket.reopenCount,
      approvals, feedback: feedback ? { rating: feedback.rating, comment: feedback.comment, createdAt: feedback.createdAt } : null,
      aiPrediction: prediction,
      permissions: {
        ...perms, transitions, canDecideApprovalId,
        canTriage: perms.canManage && ![TicketStatus.RESOLVED, TicketStatus.CLOSED, TicketStatus.REJECTED, TicketStatus.CANCELLED].includes(ticket.status),
        canAssign: perms.canManage && !!ticket.departmentId && [TicketStatus.OPEN, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, TicketStatus.WAITING_FOR_REQUESTER].includes(ticket.status),
        canComment: perms.isStaff || perms.isRequester,
        canAddInternalNote: perms.isStaff,
        canGiveFeedback: perms.isRequester && !feedback && [TicketStatus.RESOLVED, TicketStatus.CLOSED].includes(ticket.status),
      },
    };
  }

  // ---------------- history ----------------
  async history(t: TenantContext, id: string) {
    const { ticket, perms } = await this.access.load(t, id);
    const visibility = perms.isStaff ? ['PUBLIC', 'INTERNAL'] : ['PUBLIC'];
    const events = await this.ds.query(`SELECT 'event' AS kind, e.id, e.type, e.visibility, e.data, e.created_at AS "createdAt", u.name AS "actorName"
      FROM ticket_events e LEFT JOIN memberships m ON m.id = e.actor_membership_id LEFT JOIN users u ON u.id = m.user_id
      WHERE e.ticket_id = $1 AND e.organization_id = $2 AND e.visibility = ANY($3::visibility[])`, [ticket.id, t.organizationId, visibility]);
    const comments = await this.ds.query(`SELECT 'comment' AS kind, c.id, c.body, c.visibility, c.created_at AS "createdAt", u.name AS "actorName", m.role AS "actorRole",
        (m.id = $4) AS "isMine", (m.id = (SELECT requester_membership_id FROM tickets WHERE id = $1)) AS "byRequester",
        COALESCE((SELECT json_agg(json_build_object('id', a.id, 'originalName', a.original_name, 'sizeBytes', a.size_bytes, 'mimeType', a.mime_type)) FROM attachments a WHERE a.comment_id = c.id), '[]') AS attachments
      FROM comments c JOIN memberships m ON m.id = c.author_membership_id JOIN users u ON u.id = m.user_id
      WHERE c.ticket_id = $1 AND c.organization_id = $2 AND c.visibility = ANY($3::visibility[])`, [ticket.id, t.organizationId, visibility, t.membership.id]);
    return [...events, ...comments].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  // ---------------- triage ----------------
  async triage(t: TenantContext, id: string, dto: TriageDto, cid?: string) {
    if (!dto.categoryId && !dto.priority) throw badRequest('NOTHING_TO_CHANGE', 'Provide a category and/or priority');
    return this.ds.transaction(async (em) => {
      const { ticket, perms } = await this.access.load(t, id, { em, lock: true });
      if (!perms.canManage) {
        // Org admins can triage anything; department managers may triage tickets in their departments.
        throw forbidden('Only managers of this department can triage');
      }
      if (ticket.version !== dto.version) throw staleVersion();
      if ([TicketStatus.RESOLVED, TicketStatus.CLOSED, TicketStatus.REJECTED, TicketStatus.CANCELLED].includes(ticket.status)) throw conflict('TICKET_FINISHED', 'Ticket is no longer active');
      const changes: Record<string, unknown> = {};
      const prediction = await em.getRepository(AiPrediction).findOne({ where: { ticketId: ticket.id }, order: { createdAt: 'DESC' } });
      let overridesAi = false;

      if (dto.categoryId && dto.categoryId !== ticket.categoryId) {
        if (ticket.status !== TicketStatus.OPEN || ticket.workflowVersionId) throw conflict('ALREADY_ROUTED', 'Category can only change before routing; use reassignment instead');
        const cat = await em.getRepository(Category).findOne({ where: { id: dto.categoryId, organizationId: t.organizationId, active: true } });
        if (!cat) throw badRequest('INVALID_CATEGORY', 'Category does not exist in this organization');
        changes.category = { from: ticket.categoryId, to: cat.id };
        changes.department = { from: ticket.departmentId, to: cat.departmentId };
        ticket.categoryId = cat.id; ticket.departmentId = cat.departmentId;
        if (prediction?.predictedCategoryId && prediction.predictedCategoryId !== cat.id) overridesAi = true;
      }
      if (dto.priority && dto.priority !== ticket.priority) {
        const policy = await this.sla.activePolicy(em, t.organizationId, dto.priority);
        // Recompute from original creation time; prior breaches are never erased.
        const d = computeDeadlines(ticket.createdAt, policy.responseMinutes, policy.resolutionMinutes);
        changes.priority = { from: ticket.priority, to: dto.priority, slaPolicyVersion: policy.version };
        ticket.priority = dto.priority; ticket.slaPolicyId = policy.id; ticket.firstResponseDueAt = d.firstResponseDueAt; ticket.resolutionDueAt = d.resolutionDueAt;
        if (prediction?.predictedPriority && prediction.predictedPriority !== dto.priority) overridesAi = true;
      }
      if (overridesAi && !(dto.reason && dto.reason.trim().length >= 3)) throw badRequest('REASON_REQUIRED', 'A reason is required when overriding the AI suggestion');
      await em.getRepository(Ticket).createQueryBuilder().update().set({
        categoryId: ticket.categoryId, departmentId: ticket.departmentId, priority: ticket.priority, prioritySource: dto.priority ? 'HUMAN' : ticket.prioritySource,
        slaPolicyId: ticket.slaPolicyId, firstResponseDueAt: ticket.firstResponseDueAt, resolutionDueAt: ticket.resolutionDueAt, triageStatus: TriageStatus.CONFIRMED,
      }).where('id = :id', { id: ticket.id }).execute();
      if (prediction && ['SUGGESTED', 'APPLIED', 'ADVISORY'].includes(prediction.status)) {
        await em.getRepository(AiPrediction).update({ id: prediction.id }, overridesAi
          ? { status: 'OVERRIDDEN', overrideBy: t.membership.id, overrideReason: dto.reason?.trim() ?? null }
          : { status: 'ACCEPTED', overrideBy: t.membership.id });
      }
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: 'TRIAGED', visibility: Visibility.PUBLIC, data: { priority: ticket.priority, categoryChanged: !!changes.category } });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: overridesAi ? 'ticket.triage_override' : 'ticket.triage', entityType: 'ticket', entityId: ticket.id, changes: { ...changes, reason: dto.reason ?? null }, correlationId: cid });
      const fresh = await em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
      await this.routing.route(em, fresh, t.userId, cid);
      const after = await em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
      return this.toDetail(em, t, after, await this.access.permissions(em, t, after));
    });
  }

  // ---------------- manual assign ----------------
  async assign(t: TenantContext, id: string, dto: AssignDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const { ticket, perms } = await this.access.load(t, id, { em, lock: true });
      if (!perms.canManage) throw forbidden('Only managers can assign tickets');
      if (ticket.version !== dto.version) throw staleVersion();
      if (!ticket.departmentId) throw badRequest('NO_DEPARTMENT', 'Triage the ticket to a department first');
      const allowed = [TicketStatus.OPEN, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS, TicketStatus.WAITING_FOR_REQUESTER];
      if (!allowed.includes(ticket.status)) throw conflict('INVALID_STATE', `Cannot assign a ticket in ${ticket.status}`);
      if (ticket.status === TicketStatus.OPEN) {
        const pending = await em.getRepository(TicketApproval).count({ where: { ticketId: ticket.id, state: ApprovalState.PENDING } });
        if (pending > 0) throw conflict('APPROVAL_PENDING', 'Approvals must complete before assignment');
      }
      await this.assignment.lockDepartment(em, t.organizationId, ticket.departmentId);
      if (!(await this.assignment.isEligibleAssignee(em, t.organizationId, ticket.departmentId, dto.assigneeMembershipId))) {
        throw badRequest('INELIGIBLE_ASSIGNEE', 'Assignee must be an active agent of the ticket department');
      }
      if (dto.assigneeMembershipId === ticket.assigneeMembershipId) throw conflict('ALREADY_ASSIGNED', 'Ticket is already assigned to this agent');
      const now = this.clock.now();
      const prev = ticket.assigneeMembershipId;
      // Reassignment keeps processing state and SLA.
      await em.getRepository(Ticket).createQueryBuilder().update().set({
        assigneeMembershipId: dto.assigneeMembershipId, assignedAt: now, status: ticket.status === TicketStatus.OPEN ? TicketStatus.ASSIGNED : ticket.status,
      }).where('id = :id', { id: ticket.id }).execute();
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: prev ? 'REASSIGNED' : 'ASSIGNED', data: { assigneeMembershipId: dto.assigneeMembershipId, automatic: false } });
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: 'ASSIGNMENT_REASON', visibility: Visibility.INTERNAL, data: { reason: dto.reason } });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: prev ? 'ticket.reassign' : 'ticket.assign', entityType: 'ticket', entityId: ticket.id, changes: { from: prev, to: dto.assigneeMembershipId, reason: dto.reason }, correlationId: cid });
      await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: [dto.assigneeMembershipId], ticketId: ticket.id, type: 'ASSIGNED', message: `${ticket.reference} has been assigned to you`, dedupeKey: `assigned:${ticket.id}:${now.getTime()}` });
      const after = await em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
      return this.toDetail(em, t, after, await this.access.permissions(em, t, after));
    });
  }

  // ---------------- transitions ----------------
  async transition(t: TenantContext, id: string, dto: TransitionDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const { ticket, perms } = await this.access.load(t, id, { em, lock: true });
      const now = this.clock.now();
      const check = checkTransition(ticket.status, dto.targetStatus, { isRequester: perms.isRequester, isAssignee: perms.isAssignee, isManager: perms.canManage }, { reason: dto.reason, lastResolvedAt: ticket.lastResolvedAt, now });
      if (!check.ok) {
        if (check.code === 'FORBIDDEN') throw forbidden(check.message);
        if (check.code === 'INVALID_TRANSITION') throw conflict(check.code, check.message);
        throw badRequest(check.code, check.message);
      }
      if (ticket.version !== dto.version) throw staleVersion();
      const from = ticket.status;
      const to = dto.targetStatus;
      const set: Partial<Ticket> = { status: to };
      const reason = dto.reason?.trim() || null;
      if (to === TicketStatus.RESOLVED) {
        set.resolvedAt = ticket.resolvedAt ?? now; // first valid resolution is kept for SLA
        set.lastResolvedAt = now;
        set.resolutionNote = reason;
      }
      if (to === TicketStatus.CLOSED) set.closedAt = now;
      if (from === TicketStatus.RESOLVED && to === TicketStatus.IN_PROGRESS) set.reopenCount = ticket.reopenCount + 1;
      if (to === TicketStatus.CANCELLED) {
        await em.getRepository(TicketApproval).createQueryBuilder().update().set({ state: ApprovalState.CANCELLED }).where('ticket_id = :id AND state = :p', { id: ticket.id, p: ApprovalState.PENDING }).execute();
      }
      const res = await em.getRepository(Ticket).createQueryBuilder().update().set(set).where('id = :id AND version = :v', { id: ticket.id, v: dto.version }).execute();
      if (!res.affected) throw staleVersion();
      const type = from === TicketStatus.RESOLVED && to === TicketStatus.IN_PROGRESS ? 'REOPENED' : 'STATUS_CHANGED';
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type, data: { from, to, reason } });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'ticket.transition', entityType: 'ticket', entityId: ticket.id, changes: { from, to, reason }, correlationId: cid });
      // Notify the other party.
      const recipients = perms.isRequester
        ? [ticket.assigneeMembershipId ?? '', ...(ticket.assigneeMembershipId ? [] : await this.notifications.managersOrAdmins(em, t.organizationId, ticket.departmentId))]
        : [ticket.requesterMembershipId];
      const msgType = to === TicketStatus.RESOLVED ? 'RESOLVED' : 'STATUS_CHANGED';
      await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: recipients.filter((r) => r && r !== t.membership.id), ticketId: ticket.id, type: msgType, message: `${ticket.reference} is now ${to.replace(/_/g, ' ').toLowerCase()}`, dedupeKey: `status:${ticket.id}:${to}:${now.getTime()}`, email: to === TicketStatus.RESOLVED || to === TicketStatus.REJECTED });
      const after = await em.getRepository(Ticket).findOneByOrFail({ id: ticket.id });
      return this.toDetail(em, t, after, await this.access.permissions(em, t, after));
    });
  }
}

export { AppError, PRIORITY_RANK, notFound };
