import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MembershipRole } from '../../database/entities';
import { PLATFORM_ADMIN, ROLES } from '../decorators';
import { forbidden } from '../errors';
import { AppRequest } from '../request-context';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AppRequest>();
    const needsPlatform = this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN, [context.getHandler(), context.getClass()]);
    if (needsPlatform && !req.user?.isPlatformAdmin) throw forbidden('Platform administrator only');
    const roles = this.reflector.getAllAndOverride<MembershipRole[]>(ROLES, [context.getHandler(), context.getClass()]);
    if (!roles || roles.length === 0) return true;
    if (!req.tenant || !roles.includes(req.tenant.role)) throw forbidden();
    return true;
  }
}
