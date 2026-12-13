import { Request } from 'express';
import { Membership, MembershipRole } from '../database/entities';

export interface AuthUser { id: string; email: string; name: string; isPlatformAdmin: boolean }

/** Resolved tenant context attached by TenantGuard. */
export interface TenantContext {
  organizationId: string;
  membership: Membership;
  role: MembershipRole;
  userId: string;
  /** Departments the member belongs to (for managers and agents). */
  departmentIds: string[];
}

export interface AppRequest extends Request {
  user?: AuthUser;
  tenant?: TenantContext;
  correlationId?: string;
}
