import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { badRequest } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { MembershipRole, SlaPolicy, TicketPriority } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { CreateSlaPolicyDto } from './dto/sla.dto';
import { PageQueryDto, toPage } from '../../common/pagination';

@Injectable()
export class SlaService {
  constructor(private readonly ds: DataSource, private readonly audit: AuditService) {}

  async activePolicy(em: EntityManager, organizationId: string, priority: TicketPriority): Promise<SlaPolicy> {
    const p = await em.getRepository(SlaPolicy).findOne({ where: { organizationId, priority, active: true } });
    if (!p) throw badRequest('SLA_POLICY_MISSING', `No active SLA policy for ${priority}`);
    return p;
  }

  list(t: TenantContext) {
    return this.ds.getRepository(SlaPolicy).find({ where: { organizationId: t.organizationId }, order: { priority: 'ASC', version: 'DESC' } });
  }

  /** Policy edits create a new version; existing tickets keep their snapshot. */
  async createVersion(t: TenantContext, dto: CreateSlaPolicyDto, cid?: string) {
    if (dto.resolutionMinutes < dto.responseMinutes) throw badRequest('INVALID_SLA', 'Resolution target must be at least the response target');
    return this.ds.transaction(async (em) => {
      const repo = em.getRepository(SlaPolicy);
      const current = await repo.createQueryBuilder('p').setLock('pessimistic_write')
        .where('p.organization_id = :o AND p.priority = :p AND p.active = true', { o: t.organizationId, p: dto.priority }).getOne();
      const max = await repo.createQueryBuilder('p').select('COALESCE(MAX(p.version),0)', 'v').where('p.organization_id = :o AND p.priority = :p', { o: t.organizationId, p: dto.priority }).getRawOne<{ v: number }>();
      if (current) await repo.update({ id: current.id }, { active: false });
      const created = await repo.save(repo.create({ organizationId: t.organizationId, priority: dto.priority, responseMinutes: dto.responseMinutes, resolutionMinutes: dto.resolutionMinutes, version: Number(max?.v ?? 0) + 1, active: true, createdBy: t.userId }));
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'sla.policy_version', entityType: 'sla_policy', entityId: created.id, changes: { priority: dto.priority, before: current ? { responseMinutes: current.responseMinutes, resolutionMinutes: current.resolutionMinutes, version: current.version } : null, after: { responseMinutes: dto.responseMinutes, resolutionMinutes: dto.resolutionMinutes, version: created.version } }, correlationId: cid });
      return created;
    });
  }

  async escalations(t: TenantContext, q: PageQueryDto) {
    const params: unknown[] = [t.organizationId];
    let scope = '';
    if (t.role === MembershipRole.DEPT_MANAGER) { params.push(t.departmentIds); scope = `AND tk.department_id = ANY($${params.length})`; }
    else if (t.role !== MembershipRole.ORG_ADMIN) { params.push(t.membership.id); scope = `AND tk.assignee_membership_id = $${params.length}`; }
    const base = `FROM escalations e JOIN tickets tk ON tk.id = e.ticket_id AND tk.organization_id = e.organization_id
      LEFT JOIN departments d ON d.id = tk.department_id WHERE e.organization_id = $1 ${scope}`;
    const [{ count }] = await this.ds.query(`SELECT COUNT(*)::int AS count ${base}`, params);
    const items = await this.ds.query(`SELECT e.id, e.breach_type AS "breachType", e.due_at AS "dueAt", e.level, e.detected_at AS "detectedAt",
        tk.id AS "ticketId", tk.reference, tk.subject, tk.priority, tk.status, d.name AS "departmentName"
      ${base} ORDER BY e.detected_at DESC, e.id DESC LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}`, params);
    return toPage(items, count, q.page, q.limit);
  }
}
