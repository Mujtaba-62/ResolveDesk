import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CorrelationId, Tenant } from '../../common/decorators';
import { TenantContext } from '../../common/request-context';
import { AssignDto, CreateTicketDto, ListTicketsQueryDto, TransitionDto, TriageDto } from './dto/ticket.dto';
import { TicketsService } from './tickets.service';

@ApiTags('tickets') @ApiBearerAuth()
@Controller('organizations/:orgId/tickets')
export class TicketsController {
  constructor(private readonly svc: TicketsService) {}

  @Get() list(@Tenant() t: TenantContext, @Query() q: ListTicketsQueryDto) { return this.svc.list(t, q); }
  @Post() create(@Tenant() t: TenantContext, @Body() dto: CreateTicketDto, @CorrelationId() cid: string) { return this.svc.create(t, dto, cid); }
  @Get(':id') detail(@Tenant() t: TenantContext, @Param('id') id: string) { return this.svc.detail(t, id); }
  @Get(':id/history') history(@Tenant() t: TenantContext, @Param('id') id: string) { return this.svc.history(t, id); }
  @Post(':id/triage') @HttpCode(200) triage(@Tenant() t: TenantContext, @Param('id') id: string, @Body() dto: TriageDto, @CorrelationId() cid: string) { return this.svc.triage(t, id, dto, cid); }
  @Post(':id/assign') @HttpCode(200) assign(@Tenant() t: TenantContext, @Param('id') id: string, @Body() dto: AssignDto, @CorrelationId() cid: string) { return this.svc.assign(t, id, dto, cid); }
  @Post(':id/transitions') @HttpCode(200) transition(@Tenant() t: TenantContext, @Param('id') id: string, @Body() dto: TransitionDto, @CorrelationId() cid: string) { return this.svc.transition(t, id, dto, cid); }
}
