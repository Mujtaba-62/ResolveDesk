import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxEvent, OutboxStatus } from '../../database/entities';
import { Clock } from '../../common/clock';

export const OUTBOX_EMAIL = 'EMAIL';
export const OUTBOX_TRIAGE = 'TRIAGE_REQUESTED';

@Injectable()
export class OutboxService {
  constructor(private readonly clock: Clock) {}
  /** Enqueue inside the caller's transaction. Duplicate dedupe keys are ignored. */
  async enqueue(em: EntityManager, organizationId: string | null, eventType: string, payload: Record<string, unknown>, dedupeKey: string) {
    await em.createQueryBuilder().insert().into(OutboxEvent)
      .values({ organizationId, eventType, payload: payload as any, dedupeKey, status: OutboxStatus.PENDING, attempts: 0, nextAttemptAt: this.clock.now(), createdAt: this.clock.now() })
      .orIgnore()
      .execute();
  }
}
