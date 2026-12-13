import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CorrelationId, Roles, Tenant } from '../../common/decorators';
import { PageQueryDto } from '../../common/pagination';
import { TenantContext } from '../../common/request-context';
import { MembershipRole } from '../../database/entities';
import { CreateSlaPolicyDto } from './dto/sla.dto';
import { SlaService } from './sla.service';

@ApiTags('sla') @ApiBearerAuth()
@Controller('organizations/:orgId')
export class SlaController {
  constructor(private readonly svc: SlaService) {}

  @Get('sla-policies') @Roles(MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER)
  list(@Tenant() t: TenantContext) { return this.svc.list(t); }

  @Post('sla-policies') @Roles(MembershipRole.ORG_ADMIN)
  create(@Tenant() t: TenantContext, @Body() dto: CreateSlaPolicyDto, @CorrelationId() cid: string) { return this.svc.createVersion(t, dto, cid); }

  @Get('escalations') @Roles(MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER, MembershipRole.AGENT)
  escalations(@Tenant() t: TenantContext, @Query() q: PageQueryDto) { return this.svc.escalations(t, q); }
}
