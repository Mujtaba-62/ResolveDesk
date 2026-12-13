import { Controller, Get, Injectable, Module, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Tenant } from '../../common/decorators';
import { notFound } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { AiPrediction } from '../../database/entities';
import { TicketAccessService } from '../tickets/ticket-access.service';
import { TicketsModule } from '../tickets/tickets.module';
import { AiTriageService } from './ai-triage.service';
import { LocalTfidfClassifier, TicketClassifier } from './classifier.adapter';

@Injectable()
export class AiPredictionsService {
  constructor(private readonly ds: DataSource, private readonly access: TicketAccessService) {}
  async list(t: TenantContext, ticketId: string) {
    const { ticket, perms } = await this.access.load(t, ticketId);
    if (!perms.isStaff) throw notFound('Ticket'); // predictions are staff-only
    return this.ds.getRepository(AiPrediction).find({ where: { ticketId: ticket.id, organizationId: t.organizationId }, order: { createdAt: 'DESC' } });
  }
}

@ApiTags('ai') @ApiBearerAuth()
@Controller('organizations/:orgId/tickets/:ticketId/ai-predictions')
export class AiController {
  constructor(private readonly svc: AiPredictionsService) {}
  @Get() list(@Tenant() t: TenantContext, @Param('ticketId') id: string) { return this.svc.list(t, id); }
}

@Module({
  imports: [TicketsModule],
  controllers: [AiController],
  providers: [AiPredictionsService, AiTriageService, { provide: TicketClassifier, useClass: LocalTfidfClassifier }],
  exports: [AiTriageService, TicketClassifier],
})
export class AiModule {}
