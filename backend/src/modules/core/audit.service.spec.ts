import { AuditService } from './audit.service';
import { backoffMs } from '../jobs/outbox.worker';

describe('audit sanitisation', () => {
  it('redacts secrets and confidential free text', () => {
    const s = AuditService.sanitize({ password: 'x', refreshToken: 'y', description: 'secret complaint', reason: 'a'.repeat(300), role: 'AGENT' });
    expect(s.password).toBe('[redacted]');
    expect(s.refreshToken).toBe('[redacted]');
    expect(s.description).toBe('[redacted]');
    expect((s.reason as string).length).toBeLessThanOrEqual(201);
    expect(s.role).toBe('AGENT');
  });
});

describe('outbox backoff', () => {
  it('is exponential and capped', () => {
    expect(backoffMs(1)).toBe(30_000);
    expect(backoffMs(2)).toBe(60_000);
    expect(backoffMs(20)).toBe(30 * 60_000);
  });
});
