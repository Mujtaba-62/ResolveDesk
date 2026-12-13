import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CorrelationId, Roles, Tenant } from '../../common/decorators';
import { TenantContext } from '../../common/request-context';
import { MembershipRole } from '../../database/entities';
import { ApprovalDecisionDto, CreateWorkflowDto, SetWorkflowActiveDto, UpdateDraftDto } from './dto/workflow.dto';
import { WorkflowsService } from './workflows.service';

@ApiTags('workflows') @ApiBearerAuth()
@Controller('organizations/:orgId')
export class WorkflowsController {
  constructor(private readonly svc: WorkflowsService) {}

  @Get('workflows') @Roles(MembershipRole.ORG_ADMIN, MembershipRole.DEPT_MANAGER)
  list(@Tenant() t: TenantContext) { return this.svc.list(t); }

  @Post('workflows') @Roles(MembershipRole.ORG_ADMIN)
  create(@Tenant() t: TenantContext, @Body() dto: CreateWorkflowDto, @CorrelationId() cid: string) { return this.svc.create(t, dto, cid); }

  @Put('workflows/:id/draft') @Roles(MembershipRole.ORG_ADMIN)
  draft(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDraftDto, @CorrelationId() cid: string) { return this.svc.updateDraft(t, id, dto, cid); }

  @Patch('workflows/:id') @Roles(MembershipRole.ORG_ADMIN)
  setActive(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetWorkflowActiveDto, @CorrelationId() cid: string) { return this.svc.setActive(t, id, dto.active, cid); }

  @Post('workflows/:id/publish') @Roles(MembershipRole.ORG_ADMIN)
  publish(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string, @CorrelationId() cid: string) { return this.svc.publish(t, id, cid); }

  @Get('approvals')
  approvals(@Tenant() t: TenantContext) { return this.svc.myApprovals(t); }

  @Post('tickets/:ticketId/approvals/:approvalId/decision')
  decide(@Tenant() t: TenantContext, @Param('ticketId', ParseUUIDPipe) ticketId: string, @Param('approvalId', ParseUUIDPipe) approvalId: string, @Body() dto: ApprovalDecisionDto, @CorrelationId() cid: string) {
    return this.svc.decide(t, ticketId, approvalId, dto, cid);
  }
}
