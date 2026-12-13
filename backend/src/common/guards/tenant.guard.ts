import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { DepartmentMember, Membership } from '../../database/entities';
import { IS_PUBLIC } from '../decorators';
import { notFound } from '../errors';
import { AppRequest } from '../request-context';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs after JWT auth on every route containing :orgId. Verifies an active
 * membership in an active organization and attaches the tenant context.
 * Non-members get 404 so organization ids are not confirmable.
 */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly ds: DataSource, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest<AppRequest>();
    const orgId = req.params?.orgId;
    if (!orgId) return true;
    if (!req.user) return false;
    if (!UUID_RE.test(String(orgId))) throw notFound('Organization');
    const membership = await this.ds.getRepository(Membership)
      .createQueryBuilder('m')
      .innerJoin('m.organization', 'o')
      .where('m.organization_id = :orgId AND m.user_id = :userId', { orgId, userId: req.user.id })
      .andWhere('m.active = true AND o.is_active = true')
      .getOne();
    if (!membership) throw notFound('Organization');
    const dms = await this.ds.getRepository(DepartmentMember).find({ where: { membershipId: membership.id, organizationId: String(orgId) } });
    req.tenant = { organizationId: String(orgId), membership, role: membership.role, userId: req.user.id, departmentIds: dms.map((d) => d.departmentId) };
    return true;
  }
}
