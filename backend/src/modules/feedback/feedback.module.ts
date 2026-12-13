import { Body, Controller, Injectable, Module, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { DataSource } from 'typeorm';
import { CorrelationId, Tenant } from '../../common/decorators';
import { conflict, forbidden } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { Feedback, TicketStatus } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TimelineService } from '../core/timeline.service';
import { TicketAccessService } from '../tickets/ticket-access.service';
import { TicketsModule } from '../tickets/tickets.module';

export class CreateFeedbackDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

@Injectable()
export class FeedbackService {
  constructor(private readonly ds: DataSource, private readonly access: TicketAccessService, private readonly audit: AuditService, private readonly timeline: TimelineService, private readonly notifications: NotificationsService) {}

  async create(t: TenantContext, ticketId: string, dto: CreateFeedbackDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const { ticket, perms } = await this.access.load(t, ticketId, { em, lock: true });
      if (!perms.isRequester) throw forbidden('Only the requester can rate this ticket');
      if (![TicketStatus.RESOLVED, TicketStatus.CLOSED].includes(ticket.status)) throw conflict('NOT_RESOLVED', 'Feedback is allowed after resolution');
      if (await em.getRepository(Feedback).exist({ where: { ticketId: ticket.id } })) throw conflict('FEEDBACK_EXISTS', 'Feedback has already been submitted');
      const f = await em.getRepository(Feedback).save(em.getRepository(Feedback).create({ organizationId: t.organizationId, ticketId: ticket.id, requesterMembershipId: t.membership.id, rating: dto.rating, comment: dto.comment?.trim() || null }));
      await this.timeline.add(em, { organizationId: t.organizationId, ticketId: ticket.id, actorMembershipId: t.membership.id, type: 'FEEDBACK', data: { rating: dto.rating } });
      await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'feedback.create', entityType: 'ticket', entityId: ticket.id, changes: { rating: dto.rating }, correlationId: cid });
      if (ticket.assigneeMembershipId) await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: [ticket.assigneeMembershipId], ticketId: ticket.id, type: 'FEEDBACK', message: `${ticket.reference} was rated ${dto.rating}/5`, dedupeKey: `feedback:${f.id}`, email: false });
      return { rating: f.rating, comment: f.comment, createdAt: f.createdAt };
    });
  }
}

@ApiTags('feedback') @ApiBearerAuth()
@Controller('organizations/:orgId/tickets/:ticketId/feedback')
export class FeedbackController {
  constructor(private readonly svc: FeedbackService) {}
  @Post() create(@Tenant() t: TenantContext, @Param('ticketId') id: string, @Body() dto: CreateFeedbackDto, @CorrelationId() cid: string) { return this.svc.create(t, id, dto, cid); }
}

@Module({ imports: [TicketsModule], controllers: [FeedbackController], providers: [FeedbackService] })
export class FeedbackModule {}
