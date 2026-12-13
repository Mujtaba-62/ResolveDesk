import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { OutboxEvent, OutboxStatus } from '../../database/entities';
import { OUTBOX_EMAIL, OUTBOX_TRIAGE } from '../core/outbox.service';
import { AiTriageService } from '../ai/ai-triage.service';
import { Mailer } from './mailer.service';

export const MAX_ATTEMPTS = 6;
/** Capped exponential backoff: 30s, 60s, 120s ... max 30 min. */
export function backoffMs(attempt: number) { return Math.min(30_000 * 2 ** (attempt - 1), 30 * 60_000); }

/**
 * Leases due outbox rows with FOR UPDATE SKIP LOCKED so several workers never
 * process the same event. Email delivery is at-least-once.
 */
@Injectable()
export class OutboxWorker {
  private readonly logger = new Logger('Outbox');
  private running = false;
  constructor(private readonly ds: DataSource, private readonly clock: Clock, private readonly mailer: Mailer, private readonly triage: AiTriageService, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  @Interval('outbox', 3000)
  async tick() {
    if (!this.cfg.jobs.enabled || this.running) return;
    this.running = true;
    try { await this.processBatch(); } catch (e) { this.logger.error(`Outbox tick failed: ${(e as Error).message}`); } finally { this.running = false; }
  }

  async processBatch(limit = 20): Promise<number> {
    const now = this.clock.now();
    const leased: OutboxEvent[] = await this.ds.transaction(async (em) => {
      const rows: OutboxEvent[] = await em.getRepository(OutboxEvent).createQueryBuilder('o')
        .setLock('pessimistic_write').setOnLocked('skip_locked')
        .where(`(o.status = 'PENDING' AND o.next_attempt_at <= :now) OR (o.status = 'PROCESSING' AND o.lease_until < :now)`, { now })
        .orderBy('o.next_attempt_at', 'ASC').limit(limit).getMany();
      if (rows.length) await em.getRepository(OutboxEvent).createQueryBuilder().update().set({ status: OutboxStatus.PROCESSING, leaseUntil: new Date(now.getTime() + 60_000) }).whereInIds(rows.map((r) => r.id)).execute();
      return rows;
    });
    for (const ev of leased) await this.handle(ev);
    return leased.length;
  }

  private async handle(ev: OutboxEvent) {
    const repo = this.ds.getRepository(OutboxEvent);
    try {
      if (ev.eventType === OUTBOX_EMAIL) {
        const link = ev.payload.ticketId ? `${this.cfg.appUrl}/app/${ev.payload.organizationId}/tickets/${ev.payload.ticketId}` : `${this.cfg.appUrl}`;
        // No complaint text in email; just the short event message and an authenticated link.
        await this.mailer.send({ to: ev.payload.to, subject: ev.payload.subject, text: `${ev.payload.message}\n\nOpen ResolveDesk to view details (sign-in required):\n${link}\n` });
      } else if (ev.eventType === OUTBOX_TRIAGE) {
        await this.triage.process(ev.payload.ticketId, ev.payload.organizationId);
      } else {
        throw new Error(`Unknown event type ${ev.eventType}`);
      }
      await repo.update({ id: ev.id }, { status: OutboxStatus.DONE, processedAt: this.clock.now(), leaseUntil: null, attempts: ev.attempts + 1, lastError: null });
    } catch (e) {
      const attempts = ev.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      await repo.update({ id: ev.id }, {
        status: failed ? OutboxStatus.FAILED : OutboxStatus.PENDING, attempts, leaseUntil: null, lastError: String((e as Error).message).slice(0, 500),
        nextAttemptAt: new Date(this.clock.now().getTime() + backoffMs(attempts)),
      });
      this.logger.warn(`Outbox ${ev.eventType} ${ev.id} attempt ${attempts} failed: ${(e as Error).message}`);
    }
  }
}
