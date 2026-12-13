import { Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { DataSource, IsNull } from 'typeorm';
import { Clock } from '../../common/clock';
import { Tenant } from '../../common/decorators';
import { notFound } from '../../common/errors';
import { PageQueryDto, toPage } from '../../common/pagination';
import { TenantContext } from '../../common/request-context';
import { Notification } from '../../database/entities';

export class NotificationQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => value === 'true' || value === true) @IsBoolean() unreadOnly?: boolean;
}

@Injectable()
export class InboxService {
  constructor(private readonly ds: DataSource, private readonly clock: Clock) {}

  async list(t: TenantContext, q: NotificationQueryDto) {
    const where = { recipientMembershipId: t.membership.id, organizationId: t.organizationId, ...(q.unreadOnly ? { readAt: IsNull() } : {}) };
    const [items, total] = await this.ds.getRepository(Notification).findAndCount({ where, order: { createdAt: 'DESC', id: 'ASC' }, skip: (q.page - 1) * q.limit, take: q.limit });
    const unread = await this.ds.getRepository(Notification).count({ where: { recipientMembershipId: t.membership.id, organizationId: t.organizationId, readAt: IsNull() } });
    return { ...toPage(items, total, q.page, q.limit), unread };
  }

  async unreadCount(t: TenantContext) {
    return { unread: await this.ds.getRepository(Notification).count({ where: { recipientMembershipId: t.membership.id, organizationId: t.organizationId, readAt: IsNull() } }) };
  }

  async markRead(t: TenantContext, id: string) {
    const n = await this.ds.getRepository(Notification).findOne({ where: { id, recipientMembershipId: t.membership.id, organizationId: t.organizationId } });
    if (!n) throw notFound('Notification');
    if (!n.readAt) await this.ds.getRepository(Notification).update({ id }, { readAt: this.clock.now() });
    return { ...n, readAt: n.readAt ?? this.clock.now() };
  }

  async markAllRead(t: TenantContext) {
    await this.ds.getRepository(Notification).update({ recipientMembershipId: t.membership.id, organizationId: t.organizationId, readAt: IsNull() }, { readAt: this.clock.now() });
  }
}

@ApiTags('notifications') @ApiBearerAuth()
@Controller('organizations/:orgId/notifications')
export class NotificationsController {
  constructor(private readonly svc: InboxService) {}
  @Get() list(@Tenant() t: TenantContext, @Query() q: NotificationQueryDto) { return this.svc.list(t, q); }
  @Get('unread-count') unread(@Tenant() t: TenantContext) { return this.svc.unreadCount(t); }
  @Patch(':id/read') read(@Tenant() t: TenantContext, @Param('id', ParseUUIDPipe) id: string) { return this.svc.markRead(t, id); }
  @Post('read-all') @HttpCode(204) readAll(@Tenant() t: TenantContext) { return this.svc.markAllRead(t); }
}

@Module({ controllers: [NotificationsController], providers: [InboxService] })
export class NotificationsModule {}
