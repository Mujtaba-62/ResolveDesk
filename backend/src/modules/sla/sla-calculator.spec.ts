import { computeDeadlines, obligationState } from './sla-calculator';

describe('SLA calculator (calendar hours)', () => {
  const created = new Date('2026-12-13T08:00:00Z');
  it('adds response and resolution minutes to creation time', () => {
    const d = computeDeadlines(created, 30, 240);
    expect(d.firstResponseDueAt.toISOString()).toBe('2026-12-13T08:30:00.000Z');
    expect(d.resolutionDueAt.toISOString()).toBe('2026-12-13T12:00:00.000Z');
  });
  it('runs continuously over weekends and nights', () => {
    const fri = new Date('2026-12-11T22:00:00Z');
    expect(computeDeadlines(fri, 8 * 60, 48 * 60).resolutionDueAt.toISOString()).toBe('2026-12-13T22:00:00.000Z');
  });
  it('classifies obligation states', () => {
    const due = new Date('2026-12-13T10:00:00Z');
    expect(obligationState(due, new Date('2026-12-13T09:59:00Z'), new Date())).toBe('MET');
    expect(obligationState(due, new Date('2026-12-13T10:01:00Z'), new Date())).toBe('BREACHED');
    expect(obligationState(due, null, new Date('2026-12-13T09:00:00Z'))).toBe('PENDING');
    expect(obligationState(due, null, new Date('2026-12-13T11:00:00Z'))).toBe('OVERDUE');
  });
});
