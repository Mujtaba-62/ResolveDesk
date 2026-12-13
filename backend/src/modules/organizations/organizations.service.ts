import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import {
  ACTIVE_ASSIGNED_STATUSES, BACKLOG_STATUSES, Category, Department, DepartmentMember, Membership, MembershipRole, Organization, SlaPolicy, Ticket, TicketPriority, User,
} from '../../database/entities';
import { AuditService } from '../core/audit.service';
import {
  AddMembershipDto, CreateCategoryDto, CreateDepartmentDto, CreateOrganizationDto, PlatformUpdateOrganizationDto, UpdateCategoryDto, UpdateDepartmentDto, UpdateMembershipDto, UpdateOrganizationDto,
} from './dto/org.dto';

export const DEFAULT_SLA: Record<TicketPriority, [number, number]> = {
  LOW: [24 * 60, 72 * 60], MEDIUM: [8 * 60, 48 * 60], HIGH: [2 * 60, 24 * 60], URGENT: [30, 4 * 60],
};

interface Actor { userId: string; correlationId?: string }

@Injectable()
export class OrganizationsService {
  constructor(private readonly ds: DataSource, private readonly audit: AuditService) {}

  // ---------- organizations ----------
  async create(dto: CreateOrganizationDto, actor: Actor) {
    return this.ds.transaction(async (em) => {
      if (await em.getRepository(Organization).exist({ where: { slug: dto.slug } })) throw conflict('SLUG_TAKEN', 'Slug already in use');
      const org = await em.getRepository(Organization).save(em.getRepository(Organization).create({ name: dto.name, slug: dto.slug, isActive: true }));
      // Every organization starts with the proposed default SLA policies.
      for (const p of Object.values(TicketPriority)) {
        await em.getRepository(SlaPolicy).insert({ organizationId: org.id, priority: p, responseMinutes: DEFAULT_SLA[p][0], resolutionMinutes: DEFAULT_SLA[p][1], version: 1, active: true, createdBy: actor.userId });
      }
      if (dto.adminEmail) {
        const user = await em.getRepository(User).findOne({ where: { email: dto.adminEmail } });
        if (!user) throw badRequest('USER_NOT_FOUND', 'No registered user with that email');
        await em.getRepository(Membership).insert({ organizationId: org.id, userId: user.id, role: MembershipRole.ORG_ADMIN, active: true });
      }
      await this.audit.record(em, { organizationId: org.id, actorUserId: actor.userId, action: 'organization.create', entityType: 'organization', entityId: org.id, changes: { name: org.name, slug: org.slug, adminEmail: dto.adminEmail ?? null }, correlationId: actor.correlationId });
      return org;
    });
  }

  /** Platform admins see metadata for all orgs (no complaint content); others see their memberships. */
  async list(user: { id: string; isPlatformAdmin: boolean }) {
    if (user.isPlatformAdmin) {
      return this.ds.query(`
        SELECT o.id, o.name, o.slug, o.is_active AS "isActive", o.created_at AS "createdAt",
               (SELECT COUNT(*)::int FROM memberships m WHERE m.organization_id = o.id AND m.active) AS "memberCount",
               (SELECT COUNT(*)::int FROM departments d WHERE d.organization_id = o.id AND d.active) AS "departmentCount"
        FROM organizations o ORDER BY o.name`);
    }
    return this.ds.getRepository(Organization).createQueryBuilder('o')
      .innerJoin(Membership, 'm', 'm.organization_id = o.id AND m.user_id = :u AND m.active = true', { u: user.id })
      .where('o.is_active = true').orderBy('o.name').getMany();
  }

  /**
   * Platform admin edit of organization metadata. Deactivation is the only way to
   * retire an organization: tickets and the append-only audit trail reference it,
   * so it is never hard-deleted. Inactive orgs are hidden from members and every
   * tenant route returns 404 (TenantGuard), while all data is preserved.
   */
  async platformUpdate(orgId: string, dto: PlatformUpdateOrganizationDto, actor: Actor) {
    return this.ds.transaction(async (em) => {
      const repo = em.getRepository(Organization);
      const org = await repo.findOne({ where: { id: orgId }, lock: { mode: 'pessimistic_write' } });
      if (!org) throw notFound('Organization');
      if (dto.slug && dto.slug !== org.slug && await repo.exist({ where: { slug: dto.slug } })) throw conflict('SLUG_TAKEN', 'Slug already in use');
      const changes: Record<string, unknown> = {};
      for (const k of ['name', 'slug', 'isActive'] as const) {
        if (dto[k] !== undefined && dto[k] !== org[k]) changes[k] = { from: org[k], to: dto[k] };
      }
      if (Object.keys(changes).length) {
        await repo.update({ id: orgId }, { ...(dto.name !== undefined && { name: dto.name }), ...(dto.slug !== undefined && { slug: dto.slug }), ...(dto.isActive !== undefined && { isActive: dto.isActive }) });
        const action = 'isActive' in changes ? (dto.isActive ? 'organization.reactivate' : 'organization.deactivate') : 'organization.update';
        await this.audit.record(em, { organizationId: orgId, actorUserId: actor.userId, action, entityType: 'organization', entityId: orgId, changes, correlationId: actor.correlationId });
      }
      const [row] = await em.query(`
        SELECT o.id, o.name, o.slug, o.is_active AS "isActive", o.created_at AS "createdAt",
               (SELECT COUNT(*)::int FROM memberships m WHERE m.organization_id = o.id AND m.active) AS "memberCount",
               (SELECT COUNT(*)::int FROM departments d WHERE d.organization_id = o.id AND d.active) AS "departmentCount"
        FROM organizations o WHERE o.id = $1`, [orgId]);
      return row;
    });
  }

  async get(orgId: string) { return this.ds.getRepository(Organization).findOneByOrFail({ id: orgId }); }

  async update(t: TenantContext, dto: UpdateOrganizationDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      await em.getRepository(Organization).update({ id: t.organizationId }, dto);
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'organization.update', entityType: 'organization', entityId: t.organizationId, changes: { ...dto }, correlationId: cid });
      return em.getRepository(Organization).findOneByOrFail({ id: t.organizationId });
    });
  }

  // ---------- memberships ----------
  async listMemberships(t: TenantContext) {
    const rows = await this.ds.query(`
      SELECT m.id, m.role, m.active, m.created_at AS "createdAt", u.id AS "userId", u.email, u.name, u.is_active AS "userActive",
             COALESCE(json_agg(json_build_object('id', d.id, 'name', d.name)) FILTER (WHERE d.id IS NOT NULL), '[]') AS departments,
             (SELECT COUNT(*)::int FROM tickets t WHERE t.organization_id = m.organization_id AND t.assignee_membership_id = m.id AND t.status = ANY($2)) AS "activeTickets"
      FROM memberships m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN department_members dm ON dm.membership_id = m.id AND dm.organization_id = m.organization_id
      LEFT JOIN departments d ON d.id = dm.department_id AND d.organization_id = dm.organization_id
      WHERE m.organization_id = $1
      GROUP BY m.id, u.id
      ORDER BY u.name, m.id`, [t.organizationId, ACTIVE_ASSIGNED_STATUSES]);
    if (t.role === MembershipRole.ORG_ADMIN) return rows;
    if (t.role === MembershipRole.DEPT_MANAGER) {
      // Managers view staff in their own departments only.
      return rows.filter((r: any) => r.departments.some((d: any) => t.departmentIds.includes(d.id)));
    }
    throw forbidden();
  }

  async addMembership(t: TenantContext, dto: AddMembershipDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const user = await em.getRepository(User).findOne({ where: { email: dto.email } });
      if (!user) throw badRequest('USER_NOT_FOUND', 'No registered user with that email. Ask them to register first.');
      const existing = await em.getRepository(Membership).findOne({ where: { organizationId: t.organizationId, userId: user.id } });
      if (existing) throw conflict('ALREADY_MEMBER', 'User is already a member of this organization');
      const m = await em.getRepository(Membership).save(em.getRepository(Membership).create({ organizationId: t.organizationId, userId: user.id, role: dto.role, active: true }));
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'membership.add', entityType: 'membership', entityId: m.id, changes: { email: dto.email, role: dto.role }, correlationId: cid });
      return m;
    });
  }

  async updateMembership(t: TenantContext, id: string, dto: UpdateMembershipDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const m = await em.getRepository(Membership).findOne({ where: { id, organizationId: t.organizationId } });
      if (!m) throw notFound('Membership');
      if (m.id === t.membership.id && (dto.role && dto.role !== MembershipRole.ORG_ADMIN || dto.active === false)) {
        throw badRequest('SELF_DEMOTION', 'You cannot demote or deactivate your own admin membership');
      }
      if (m.role === MembershipRole.ORG_ADMIN && (dto.active === false || (dto.role && dto.role !== MembershipRole.ORG_ADMIN))) {
        const admins = await em.getRepository(Membership).count({ where: { organizationId: t.organizationId, role: MembershipRole.ORG_ADMIN, active: true } });
        if (admins <= 1) throw badRequest('LAST_ADMIN', 'Organization must keep at least one active admin');
      }
      const before = { role: m.role, active: m.active };
      await em.getRepository(Membership).update({ id }, dto);
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'membership.update', entityType: 'membership', entityId: id, changes: { before, after: dto }, correlationId: cid });
      return em.getRepository(Membership).findOneByOrFail({ id });
    });
  }

  // ---------- departments ----------
  async listDepartments(t: TenantContext) {
    return this.ds.query(`
      SELECT d.id, d.name, d.description, d.active,
        (SELECT COUNT(*)::int FROM tickets x WHERE x.organization_id = d.organization_id AND x.department_id = d.id AND x.status = ANY($2)) AS "openTickets",
        COALESCE((SELECT json_agg(json_build_object('membershipId', m.id, 'name', u.name, 'email', u.email, 'role', m.role, 'active', m.active,
            'activeTickets', (SELECT COUNT(*)::int FROM tickets x WHERE x.organization_id = m.organization_id AND x.assignee_membership_id = m.id AND x.status = ANY($3)))
            ORDER BY m.role, u.name)
          FROM department_members dm JOIN memberships m ON m.id = dm.membership_id AND m.organization_id = dm.organization_id JOIN users u ON u.id = m.user_id
          WHERE dm.department_id = d.id), '[]') AS members
      FROM departments d WHERE d.organization_id = $1 ORDER BY d.name`, [t.organizationId, BACKLOG_STATUSES, ACTIVE_ASSIGNED_STATUSES]);
  }

  async createDepartment(t: TenantContext, dto: CreateDepartmentDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const d = await em.getRepository(Department).save(em.getRepository(Department).create({ organizationId: t.organizationId, name: dto.name, description: dto.description ?? null, active: true }));
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'department.create', entityType: 'department', entityId: d.id, changes: { name: d.name }, correlationId: cid });
      return d;
    });
  }

  async updateDepartment(t: TenantContext, id: string, dto: UpdateDepartmentDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const d = await em.getRepository(Department).findOne({ where: { id, organizationId: t.organizationId } });
      if (!d) throw notFound('Department');
      if (dto.active === false && d.active) {
        const open = await em.getRepository(Ticket).count({ where: { organizationId: t.organizationId, departmentId: id, status: In(BACKLOG_STATUSES) } });
        if (open > 0) throw conflict('DEPARTMENT_HAS_OPEN_TICKETS', `Reassign ${open} unresolved ticket(s) before deactivating this department`);
      }
      await em.getRepository(Department).update({ id }, dto);
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'department.update', entityType: 'department', entityId: id, changes: { ...dto }, correlationId: cid });
      return em.getRepository(Department).findOneByOrFail({ id });
    });
  }

  private async mustGetDept(em: EntityManager, orgId: string, id: string) {
    const d = await em.getRepository(Department).findOne({ where: { id, organizationId: orgId } });
    if (!d) throw notFound('Department');
    return d;
  }

  async addDepartmentMember(t: TenantContext, departmentId: string, membershipId: string, cid?: string) {
    return this.ds.transaction(async (em) => {
      await this.mustGetDept(em, t.organizationId, departmentId);
      const m = await em.getRepository(Membership).findOne({ where: { id: membershipId, organizationId: t.organizationId } });
      if (!m) throw notFound('Membership');
      if (![MembershipRole.AGENT, MembershipRole.DEPT_MANAGER].includes(m.role)) throw badRequest('NOT_STAFF', 'Only agents and department managers can join departments');
      await em.createQueryBuilder().insert().into(DepartmentMember).values({ organizationId: t.organizationId, departmentId, membershipId }).orIgnore().execute();
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'department.member_add', entityType: 'department', entityId: departmentId, changes: { membershipId, role: m.role }, correlationId: cid });
      return { departmentId, membershipId };
    });
  }

  async removeDepartmentMember(t: TenantContext, departmentId: string, membershipId: string, cid?: string) {
    return this.ds.transaction(async (em) => {
      await this.mustGetDept(em, t.organizationId, departmentId);
      const res = await em.getRepository(DepartmentMember).delete({ organizationId: t.organizationId, departmentId, membershipId });
      if (!res.affected) throw notFound('Department member');
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'department.member_remove', entityType: 'department', entityId: departmentId, changes: { membershipId }, correlationId: cid });
    });
  }

  // ---------- categories ----------
  async listCategories(t: TenantContext, includeInactive = false) {
    const qb = this.ds.getRepository(Category).createQueryBuilder('c')
      .leftJoin(Department, 'd', 'd.id = c.department_id AND d.organization_id = c.organization_id')
      .addSelect('d.name', 'departmentName')
      .where('c.organization_id = :o', { o: t.organizationId });
    if (!includeInactive) qb.andWhere('c.active = true');
    const { entities, raw } = await qb.orderBy('c.name').getRawAndEntities();
    return entities.map((c, i) => ({ ...c, departmentName: raw[i].departmentName }));
  }

  async createCategory(t: TenantContext, dto: CreateCategoryDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const d = await this.mustGetDept(em, t.organizationId, dto.departmentId);
      if (!d.active) throw badRequest('DEPARTMENT_INACTIVE', 'Department is inactive');
      const c = await em.getRepository(Category).save(em.getRepository(Category).create({ organizationId: t.organizationId, departmentId: dto.departmentId, name: dto.name, aiLabel: dto.aiLabel ?? null, active: true }));
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'category.create', entityType: 'category', entityId: c.id, changes: { name: c.name, departmentId: c.departmentId, aiLabel: c.aiLabel }, correlationId: cid });
      return c;
    });
  }

  async updateCategory(t: TenantContext, id: string, dto: UpdateCategoryDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const c = await em.getRepository(Category).findOne({ where: { id, organizationId: t.organizationId } });
      if (!c) throw notFound('Category');
      if (dto.departmentId) await this.mustGetDept(em, t.organizationId, dto.departmentId);
      await em.getRepository(Category).update({ id }, dto);
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'category.update', entityType: 'category', entityId: id, changes: { ...dto }, correlationId: cid });
      return em.getRepository(Category).findOneByOrFail({ id });
    });
  }
}
