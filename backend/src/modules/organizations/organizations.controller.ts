import { Body, Controller, Delete, Get, HttpCode, Param, ParseBoolPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CorrelationId, CurrentUser, PlatformAdmin, Roles, Tenant } from '../../common/decorators';
import { AuthUser, TenantContext } from '../../common/request-context';
import { MembershipRole } from '../../database/entities';
import {
  AddMembershipDto, CreateCategoryDto, CreateDepartmentDto, CreateOrganizationDto, PlatformUpdateOrganizationDto, UpdateCategoryDto, UpdateDepartmentDto, UpdateMembershipDto, UpdateOrganizationDto,
} from './dto/org.dto';
import { OrganizationsService } from './organizations.service';

const { ORG_ADMIN, DEPT_MANAGER } = MembershipRole;

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly svc: OrganizationsService) {}

  @Post() @PlatformAdmin()
  create(@Body() dto: CreateOrganizationDto, @CurrentUser() u: AuthUser, @CorrelationId() cid: string) { return this.svc.create(dto, { userId: u.id, correlationId: cid }); }

  @Get()
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }

  @Get(':orgId')
  get(@Tenant() t: TenantContext) { return this.svc.get(t.organizationId); }

  @Patch(':orgId') @Roles(ORG_ADMIN)
  update(@Tenant() t: TenantContext, @Body() dto: UpdateOrganizationDto, @CorrelationId() cid: string) { return this.svc.update(t, dto, cid); }

  @Get(':orgId/memberships') @Roles(ORG_ADMIN, DEPT_MANAGER)
  memberships(@Tenant() t: TenantContext) { return this.svc.listMemberships(t); }

  @Post(':orgId/memberships') @Roles(ORG_ADMIN)
  addMembership(@Tenant() t: TenantContext, @Body() dto: AddMembershipDto, @CorrelationId() cid: string) { return this.svc.addMembership(t, dto, cid); }

  @Patch(':orgId/memberships/:id') @Roles(ORG_ADMIN)
  updateMembership(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMembershipDto, @CorrelationId() cid: string) { return this.svc.updateMembership(t, id, dto, cid); }

  @Get(':orgId/departments')
  departments(@Tenant() t: TenantContext) { return this.svc.listDepartments(t); }

  @Post(':orgId/departments') @Roles(ORG_ADMIN)
  createDepartment(@Tenant() t: TenantContext, @Body() dto: CreateDepartmentDto, @CorrelationId() cid: string) { return this.svc.createDepartment(t, dto, cid); }

  @Patch(':orgId/departments/:id') @Roles(ORG_ADMIN)
  updateDepartment(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDepartmentDto, @CorrelationId() cid: string) { return this.svc.updateDepartment(t, id, dto, cid); }

  @Post(':orgId/departments/:id/members/:membershipId') @Roles(ORG_ADMIN)
  addMember(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Param('membershipId', ParseUUIDPipe) mid: string, @CorrelationId() cid: string) { return this.svc.addDepartmentMember(t, id, mid, cid); }

  @Delete(':orgId/departments/:id/members/:membershipId') @Roles(ORG_ADMIN) @HttpCode(204)
  removeMember(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Param('membershipId', ParseUUIDPipe) mid: string, @CorrelationId() cid: string) { return this.svc.removeDepartmentMember(t, id, mid, cid); }

  @Get(':orgId/categories')
  categories(@Tenant() t: TenantContext, @Query('includeInactive', new ParseBoolPipe({ optional: true })) inc?: boolean) { return this.svc.listCategories(t, !!inc && t.role === ORG_ADMIN); }

  @Post(':orgId/categories') @Roles(ORG_ADMIN)
  createCategory(@Tenant() t: TenantContext, @Body() dto: CreateCategoryDto, @CorrelationId() cid: string) { return this.svc.createCategory(t, dto, cid); }

  @Patch(':orgId/categories/:id') @Roles(ORG_ADMIN)
  updateCategory(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto, @CorrelationId() cid: string) { return this.svc.updateCategory(t, id, dto, cid); }
}

/** Platform administration: organization metadata only, never tenant content. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/organizations')
export class PlatformOrganizationsController {
  constructor(private readonly svc: OrganizationsService) {}

  @Patch(':id') @PlatformAdmin()
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PlatformUpdateOrganizationDto, @CurrentUser() u: AuthUser, @CorrelationId() cid: string) {
    return this.svc.platformUpdate(id, dto, { userId: u.id, correlationId: cid });
  }
}
