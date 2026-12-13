import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AuditLog } from '../../database/entities';
import { Clock } from '../../common/clock';

const SENSITIVE = /pass|token|secret|hash|description|body/i;

export interface AuditEntry {
  organizationId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  changes?: Record<string, unknown>;
  correlationId?: string | null;
}

/** Append-only audit trail. Sensitive keys and long free text are stripped before storage. */
@Injectable()
export class AuditService {
  constructor(private readonly clock: Clock) {}

  static sanitize(changes: Record<string, unknown> = {}): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(changes)) {
      if (SENSITIVE.test(k)) { out[k] = '[redacted]'; continue; }
      if (typeof v === 'string' && v.length > 200) out[k] = v.slice(0, 200) + '…';
      else out[k] = v;
    }
    return out;
  }

  async record(em: EntityManager, e: AuditEntry): Promise<void> {
    await em.getRepository(AuditLog).insert({
      organizationId: e.organizationId, actorUserId: e.actorUserId, action: e.action, entityType: e.entityType,
      entityId: e.entityId ?? null, safeChanges: AuditService.sanitize(e.changes) as any, correlationId: e.correlationId ?? null, createdAt: this.clock.now(),
    });
  }
}
