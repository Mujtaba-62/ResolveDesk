import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import { DataSource } from 'typeorm';
import { Roles, Tenant } from '../../common/decorators';
import { PageQueryDto, sortDir, toPage } from '../../common/pagination';
import { TenantContext } from '../../common/request-context';
import { MembershipRole } from '../../database/entities';

export class AuditQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) entityType?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

@Injectable()
export class AuditQueryService {
  constructor(private readonly ds: DataSource) {}

  /** Org admins see all org audit records; managers see records about tickets in their departments. */
  async list(t: TenantContext, q: AuditQueryDto) {
    const params: unknown[] = [t.organizationId];
    const where = ['a.organization_id = $1'];
    if (t.role === MembershipRole.DEPT_MANAGER) {
      params.push(t.departmentIds);
      where.push(`a.entity_type = 'ticket' AND EXISTS (SELECT 1 FROM tickets tk WHERE tk.id = a.entity_id AND tk.department_id = ANY($${params.length}))`);
    }
    if (q.action) { params.push(`${q.action}%`); where.push(`a.action LIKE $${params.length}`); }
    if (q.entityType) { params.push(q.entityType); where.push(`a.entity_type = $${params.length}`); }
    if (q.from) { params.push(new Date(q.from)); where.push(`a.created_at >= $${params.length}`); }
    if (q.to) { params.push(new Date(q.to)); where.push(`a.created_at < $${params.length}`); }
    const w = where.join(' AND ');
    const [{ count }] = await this.ds.query(`SELECT COUNT(*)::int AS count FROM audit_logs a WHERE ${w}`, params);
    const items = await this.ds.query(`SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.safe_changes AS changes, a.correlation_id AS "correlationId",
        a.created_at AS "createdAt", u.name AS "actorName", u.email AS "actorEmail"
      FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id WHERE ${w}
      ORDER BY a.created_at ${sortDir(q.sortOrder)}, a.id LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, params);
    return toPage(items, count, q.page, q.limit);
  }
}

@ApiTags('audit') @ApiBearerAuth()
@Controller('organizations/:orgId/audit-logs')
export class AuditController {
  constructor(private readonly svc: AuditQueryService) {}
  @Get() @Roles(MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER)
  list(@Tenant() t: TenantContext, @Query() q: AuditQueryDto) { return this.svc.list(t, q); }
}

@Module({ controllers: [AuditController], providers: [AuditQueryService] })
export class AuditModule {}
