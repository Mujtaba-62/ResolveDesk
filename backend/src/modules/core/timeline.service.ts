import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TicketEvent, Visibility } from '../../database/entities';
import { Clock } from '../../common/clock';

/** Ticket timeline events (requester-visible PUBLIC or staff-only INTERNAL). */
@Injectable()
export class TimelineService {
  constructor(private readonly clock: Clock) {}
  async add(em: EntityManager, e: { organizationId: string; ticketId: string; actorMembershipId: string | null; type: string; visibility?: Visibility; data?: Record<string, unknown>; at?: Date }) {
    await em.getRepository(TicketEvent).insert({
      organizationId: e.organizationId, ticketId: e.ticketId, actorMembershipId: e.actorMembershipId, type: e.type,
      visibility: e.visibility ?? Visibility.PUBLIC, data: (e.data ?? {}) as any, createdAt: e.at ?? this.clock.now(),
    });
  }
}
