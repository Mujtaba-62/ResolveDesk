import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CorrelationId, Roles, Tenant } from '../../common/decorators';
import { TenantContext } from '../../common/request-context';
import { MembershipRole } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { DataSource } from 'typeorm';
import { EscalationJob } from './escalation.job';

@ApiTags('sla') @ApiBearerAuth()
@Controller('organizations/:orgId/escalations')
export class JobsController {
  constructor(private readonly job: EscalationJob, private readonly audit: AuditService, private readonly ds: DataSource) {}

  /** Runs the (idempotent) SLA scan immediately, e.g. for demos. It also runs every minute. */
  @Post('scan') @HttpCode(200) @Roles(MembershipRole.ORG_ADMIN)
  async scan(@Tenant() t: TenantContext, @CorrelationId() cid: string) {
    const result = await this.job.run();
    await this.audit.record(this.ds.manager, { organizationId: t.organizationId, actorUserId: t.userId, action: 'sla.manual_scan', entityType: 'organization', entityId: t.organizationId, changes: result, correlationId: cid });
    return result;
  }
}
