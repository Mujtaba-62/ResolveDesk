import { Module } from '@nestjs/common';
import { SlaModule } from '../sla/sla.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { TicketAccessService } from './ticket-access.service';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';

@Module({ imports: [SlaModule, WorkflowsModule], controllers: [TicketsController], providers: [TicketsService, TicketAccessService], exports: [TicketAccessService, TicketsService, WorkflowsModule, SlaModule] })
export class TicketsModule {}
