import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { Clock } from '../../common/clock';
import { Tenant } from '../../common/decorators';
import { badRequest } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { ACTIVE_ASSIGNED_STATUSES, BACKLOG_STATUSES, MembershipRole, TicketPriority, TicketStatus } from '../../database/entities';

export class AnalyticsQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: TicketPriority }) @IsOptional() @IsEnum(TicketPriority) priority?: TicketPriority;
  @ApiPropertyOptional({ enum: TicketStatus }) @IsOptional() @IsEnum(TicketStatus) status?: TicketStatus;
}

const MAX_RANGE_DAYS = 366;

/**
 * All metrics are aggregate SQL over the ticket creation cohort [from, to) in UTC,
 * with the caller's role scope applied before aggregation.
 */
@Injectable()
export class AnalyticsService {
  constructor(private readonly ds: DataSource, private readonly clock: Clock) {}

  private scope(t: TenantContext, q: AnalyticsQueryDto) {
    const now = this.clock.now();
    const to = q.to ? new Date(q.to) : new Date(now.getTime() + 60_000);
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000);
    if (from >= to) throw badRequest('INVALID_RANGE', '"from" must be before "to"');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86400_000) throw badRequest('RANGE_TOO_LARGE', `Maximum reporting range is ${MAX_RANGE_DAYS} days`);
    const params: unknown[] = [t.organizationId, from, to];
    const where = ['t.organization_id = $1', 't.created_at >= $2', 't.created_at < $3'];
    if (t.role === MembershipRole.DEPT_MANAGER) { params.push(t.departmentIds); where.push(`t.department_id = ANY($${params.length})`); }
    else if (t.role === MembershipRole.AGENT) { params.push(t.membership.id); where.push(`t.assignee_membership_id = $${params.length}`); }
    else if (t.role === MembershipRole.REQUESTER) { params.push(t.membership.id); where.push(`t.requester_membership_id = $${params.length}`); }
    if (q.departmentId) { params.push(q.departmentId); where.push(`t.department_id = $${params.length}`); }
    if (q.categoryId) { params.push(q.categoryId); where.push(`t.category_id = $${params.length}`); }
    if (q.priority) { params.push(q.priority); where.push(`t.priority = $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`t.status = $${params.length}`); }
    return { where: where.join(' AND '), params, from, to, now };
  }

  async overview(t: TenantContext, q: AnalyticsQueryDto) {
    const s = this.scope(t, q);
    const p = [...s.params, BACKLOG_STATUSES, s.now];
    const b = s.params.length + 1; const n = s.params.length + 2;
    const [k] = await this.ds.query(`
      SELECT COUNT(*)::int AS "totalTickets",
        COUNT(*) FILTER (WHERE t.status = ANY($${b}))::int AS "openBacklog",
        COUNT(*) FILTER (WHERE t.status IN ('RESOLVED','CLOSED'))::int AS "resolvedCount",
        COUNT(*) FILTER (WHERE t.status NOT IN ('CANCELLED','REJECTED'))::int AS "eligibleCount",
        AVG(EXTRACT(EPOCH FROM (t.first_response_at - t.created_at)) / 60) FILTER (WHERE t.first_response_at IS NOT NULL) AS "avgFirstResponseMinutes",
        AVG(EXTRACT(EPOCH FROM (t.resolved_at - t.created_at)) / 60) FILTER (WHERE t.resolved_at IS NOT NULL) AS "avgResolutionMinutes",
        COUNT(*) FILTER (WHERE t.first_response_at IS NOT NULL AND t.first_response_at <= t.first_response_due_at)::int AS "responseMet",
        COUNT(*) FILTER (WHERE (t.first_response_at > t.first_response_due_at) OR (t.first_response_at IS NULL AND t.first_response_due_at < $${n} AND t.status NOT IN ('CANCELLED','REJECTED')))::int AS "responseBreached",
        COUNT(*) FILTER (WHERE t.resolved_at IS NOT NULL AND t.resolved_at <= t.resolution_due_at)::int AS "resolutionMet",
        COUNT(*) FILTER (WHERE (t.resolved_at > t.resolution_due_at) OR (t.resolved_at IS NULL AND t.resolution_due_at < $${n} AND t.status NOT IN ('CANCELLED','REJECTED')))::int AS "resolutionBreached"
      FROM tickets t WHERE ${s.where}`, p);
    const [fb] = await this.ds.query(`SELECT AVG(f.rating)::float AS "avgRating", COUNT(f.id)::int AS "responses" FROM tickets t JOIN feedback f ON f.ticket_id = t.id WHERE ${s.where}`, s.params);
    const ratingDistribution = await this.ds.query(`SELECT r.rating, COUNT(f.id)::int AS count FROM generate_series(1,5) AS r(rating)
      LEFT JOIN (SELECT f.* FROM tickets t JOIN feedback f ON f.ticket_id = t.id WHERE ${s.where}) f ON f.rating = r.rating GROUP BY r.rating ORDER BY r.rating`, s.params);
    const statusDistribution = await this.ds.query(`SELECT t.status, COUNT(*)::int AS count FROM tickets t WHERE ${s.where} GROUP BY t.status ORDER BY count DESC`, s.params);
    const priorityDistribution = await this.ds.query(`SELECT t.priority, COUNT(*)::int AS count FROM tickets t WHERE ${s.where} GROUP BY t.priority ORDER BY t.priority`, s.params);
    // Agent workload is current state (not cohort-filtered): active assigned tickets per agent, scoped by role.
    const wp: unknown[] = [t.organizationId, ACTIVE_ASSIGNED_STATUSES];
    let wscope = '';
    if (t.role === MembershipRole.DEPT_MANAGER) { wp.push(t.departmentIds); wscope = `AND EXISTS (SELECT 1 FROM department_members dm WHERE dm.membership_id = m.id AND dm.department_id = ANY($3))`; }
    else if (t.role !== MembershipRole.ORG_ADMIN) { wp.push(t.membership.id); wscope = `AND m.id = $3`; }
    const agentWorkload = await this.ds.query(`SELECT m.id AS "membershipId", u.name, COUNT(tk.id)::int AS "activeTickets"
      FROM memberships m JOIN users u ON u.id = m.user_id
      LEFT JOIN tickets tk ON tk.assignee_membership_id = m.id AND tk.organization_id = m.organization_id AND tk.status = ANY($2)
      WHERE m.organization_id = $1 AND m.role = 'AGENT' AND m.active ${wscope} GROUP BY m.id, u.name ORDER BY "activeTickets" DESC, u.name`, wp);
    const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
    const num = (v: unknown) => (v == null ? null : Number(v));
    return {
      range: { from: s.from, to: s.to },
      kpis: {
        totalTickets: k.totalTickets, openBacklog: k.openBacklog,
        resolutionRate: ratio(k.resolvedCount, k.eligibleCount),
        avgFirstResponseMinutes: num(k.avgFirstResponseMinutes), avgResolutionMinutes: num(k.avgResolutionMinutes),
        slaResponseCompliance: ratio(k.responseMet, k.responseMet + k.responseBreached),
        slaResolutionCompliance: ratio(k.resolutionMet, k.resolutionMet + k.resolutionBreached),
        csat: fb.responses > 0 ? Number(fb.avgRating) : null, csatResponses: fb.responses,
      },
      sla: [
        { obligation: 'First response', met: k.responseMet, breached: k.responseBreached },
        { obligation: 'Resolution', met: k.resolutionMet, breached: k.resolutionBreached },
      ],
      statusDistribution, priorityDistribution, ratingDistribution, agentWorkload,
    };
  }

  async trends(t: TenantContext, q: AnalyticsQueryDto) {
    const s = this.scope(t, q);
    // Created uses the creation cohort; resolved uses event date (first resolution) within the same window and scope.
    const resolvedWhere = s.where.replace('t.created_at >= $2', 't.resolved_at >= $2').replace('t.created_at < $3', 't.resolved_at < $3');
    return this.ds.query(`
      WITH days AS (SELECT generate_series(date_trunc('day', $2::timestamptz AT TIME ZONE 'UTC'), date_trunc('day', ($3::timestamptz - interval '1 second') AT TIME ZONE 'UTC'), interval '1 day') AS day),
      created AS (SELECT date_trunc('day', t.created_at AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS n FROM tickets t WHERE ${s.where} GROUP BY 1),
      resolved AS (SELECT date_trunc('day', t.resolved_at AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS n FROM tickets t WHERE ${resolvedWhere} GROUP BY 1)
      SELECT to_char(d.day, 'YYYY-MM-DD') AS date, COALESCE(c.n, 0) AS created, COALESCE(r.n, 0) AS resolved
      FROM days d LEFT JOIN created c ON c.day = d.day LEFT JOIN resolved r ON r.day = d.day ORDER BY d.day`, s.params);
  }

  async departments(t: TenantContext, q: AnalyticsQueryDto) {
    const s = this.scope(t, q);
    const p = [...s.params, BACKLOG_STATUSES];
    const deptScope = t.role === MembershipRole.DEPT_MANAGER ? `AND d.id = ANY($4)` : '';
    return this.ds.query(`
      SELECT d.id, d.name,
        COUNT(t.id)::int AS total,
        COUNT(t.id) FILTER (WHERE t.status IN ('RESOLVED','CLOSED'))::int AS resolved,
        COUNT(t.id) FILTER (WHERE t.status = ANY($${p.length}))::int AS open,
        ROUND(AVG(EXTRACT(EPOCH FROM (t.first_response_at - t.created_at)) / 60) FILTER (WHERE t.first_response_at IS NOT NULL))::int AS "avgResponseMinutes",
        ROUND(AVG(EXTRACT(EPOCH FROM (t.resolved_at - t.created_at)) / 60) FILTER (WHERE t.resolved_at IS NOT NULL))::int AS "avgResolutionMinutes",
        COUNT(t.id) FILTER (WHERE t.resolved_at IS NOT NULL AND t.resolved_at <= t.resolution_due_at)::int AS "resolutionMet",
        COUNT(t.id) FILTER (WHERE t.resolved_at > t.resolution_due_at OR (t.resolved_at IS NULL AND t.resolution_due_at < now() AND t.status NOT IN ('CANCELLED','REJECTED')))::int AS "resolutionBreached",
        ROUND(AVG(f.rating)::numeric, 2)::float AS "avgRating", COUNT(f.id)::int AS ratings
      FROM departments d
      LEFT JOIN tickets t ON t.department_id = d.id AND t.organization_id = d.organization_id AND ${s.where.replace('t.organization_id = $1', 'true')}
      LEFT JOIN feedback f ON f.ticket_id = t.id
      WHERE d.organization_id = $1 ${deptScope}
      GROUP BY d.id, d.name ORDER BY total DESC, d.name`, p);
  }
}

@ApiTags('analytics') @ApiBearerAuth()
@Controller('organizations/:orgId/analytics')
export class AnalyticsController {
  constructor(private readonly svc: AnalyticsService) {}
  @Get('overview') overview(@Tenant() t: TenantContext, @Query() q: AnalyticsQueryDto) { return this.svc.overview(t, q); }
  @Get('trends') trends(@Tenant() t: TenantContext, @Query() q: AnalyticsQueryDto) { return this.svc.trends(t, q); }
  @Get('departments') departments(@Tenant() t: TenantContext, @Query() q: AnalyticsQueryDto) { return this.svc.departments(t, q); }
}

@Module({ controllers: [AnalyticsController], providers: [AnalyticsService], exports: [AnalyticsService] })
export class AnalyticsModule {}
