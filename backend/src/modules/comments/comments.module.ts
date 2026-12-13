import { Body, Controller, Get, Injectable, Module, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsString, MaxLength, MinLength } from 'class-validator';
import { DataSource } from 'typeorm';
import { Clock } from '../../common/clock';
import { CorrelationId, Tenant } from '../../common/decorators';
import { forbidden } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { Comment, Ticket, Visibility } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { NotificationsService } from '../core/notifications.service';
import { TicketAccessService } from '../tickets/ticket-access.service';
import { TicketsModule } from '../tickets/tickets.module';

export class CreateCommentDto {
  @ApiProperty({ example: 'We are replacing the access point now.' }) @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MinLength(1) @MaxLength(5000) body: string;
  @ApiProperty({ enum: Visibility }) @IsEnum(Visibility) visibility: Visibility;
}

@Injectable()
export class CommentsService {
  constructor(private readonly ds: DataSource, private readonly access: TicketAccessService, private readonly clock: Clock, private readonly notifications: NotificationsService, private readonly audit: AuditService) {}

  async list(t: TenantContext, ticketId: string) {
    const { ticket, perms } = await this.access.load(t, ticketId);
    const vis = perms.isStaff ? [Visibility.PUBLIC, Visibility.INTERNAL] : [Visibility.PUBLIC];
    return this.ds.query(`SELECT c.id, c.body, c.visibility, c.created_at AS "createdAt", u.name AS "authorName", m.role AS "authorRole"
      FROM comments c JOIN memberships m ON m.id = c.author_membership_id JOIN users u ON u.id = m.user_id
      WHERE c.ticket_id = $1 AND c.organization_id = $2 AND c.visibility = ANY($3::visibility[]) ORDER BY c.created_at, c.id`, [ticket.id, t.organizationId, vis]);
  }

  async create(t: TenantContext, ticketId: string, dto: CreateCommentDto, cid?: string) {
    return this.ds.transaction(async (em) => {
      const { ticket, perms } = await this.access.load(t, ticketId, { em, lock: true });
      if (dto.visibility === Visibility.INTERNAL && !perms.isStaff) throw forbidden('Only staff can add internal notes');
      if (!perms.isStaff && !perms.isRequester) throw forbidden('You cannot reply on this ticket');
      const now = this.clock.now();
      const comment = await em.getRepository(Comment).save(em.getRepository(Comment).create({ organizationId: t.organizationId, ticketId: ticket.id, authorMembershipId: t.membership.id, body: dto.body, visibility: dto.visibility, createdAt: now }));
      const isStaffPublicReply = dto.visibility === Visibility.PUBLIC && perms.isStaff && !perms.isRequester;
      // First response = first human public staff reply (automated messages never go through here).
      if (isStaffPublicReply && !ticket.firstResponseAt) {
        await em.getRepository(Ticket).createQueryBuilder().update().set({ firstResponseAt: now }).where('id = :id AND first_response_at IS NULL', { id: ticket.id }).execute();
        await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'ticket.first_response', entityType: 'ticket', entityId: ticket.id, changes: { at: now.toISOString(), dueAt: ticket.firstResponseDueAt.toISOString(), met: now <= ticket.firstResponseDueAt }, correlationId: cid });
      }
      if (dto.visibility === Visibility.PUBLIC) {
        const recipients = perms.isRequester
          ? (ticket.assigneeMembershipId ? [ticket.assigneeMembershipId] : await this.notifications.managersOrAdmins(em, t.organizationId, ticket.departmentId))
          : [ticket.requesterMembershipId];
        await this.notifications.notify(em, { organizationId: t.organizationId, recipientMembershipIds: recipients.filter((r) => r !== t.membership.id), ticketId: ticket.id, type: 'PUBLIC_REPLY', message: `New reply on ${ticket.reference}`, dedupeKey: `reply:${comment.id}` });
      }
      return { id: comment.id, body: comment.body, visibility: comment.visibility, createdAt: comment.createdAt };
    });
  }
}

@ApiTags('comments') @ApiBearerAuth()
@Controller('organizations/:orgId/tickets/:ticketId/comments')
export class CommentsController {
  constructor(private readonly svc: CommentsService) {}
  @Get() list(@Tenant() t: TenantContext, @Param('ticketId') id: string) { return this.svc.list(t, id); }
  @Post() create(@Tenant() t: TenantContext, @Param('ticketId') id: string, @Body() dto: CreateCommentDto, @CorrelationId() cid: string) { return this.svc.create(t, id, dto, cid); }
}

@Module({ imports: [TicketsModule], controllers: [CommentsController], providers: [CommentsService] })
export class CommentsModule {}
