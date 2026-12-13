import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { MembershipRole } from '../../database/entities';
import { AppRequest } from '../request-context';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const ROLES = 'roles';
export const Roles = (...roles: MembershipRole[]) => SetMetadata(ROLES, roles);
export const PLATFORM_ADMIN = 'platformAdmin';
export const PlatformAdmin = () => SetMetadata(PLATFORM_ADMIN, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().user);
export const Tenant = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().tenant);
export const CorrelationId = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().correlationId);
