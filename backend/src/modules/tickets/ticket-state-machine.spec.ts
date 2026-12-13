import { TicketStatus as S } from '../../database/entities';
import { allowedTransitions, checkTransition, TRANSITIONS } from './ticket-state-machine';

const requester = { isRequester: true, isAssignee: false, isManager: false };
const agent = { isRequester: false, isAssignee: true, isManager: false };
const manager = { isRequester: false, isAssignee: false, isManager: true };
const outsider = { isRequester: false, isAssignee: false, isManager: false };

describe('ticket state machine', () => {
  it('only exposes the documented transitions', () => {
    const pairs = TRANSITIONS.map((t) => `${t.from}->${t.to}`).sort();
    expect(pairs).toEqual([
      'ASSIGNED->IN_PROGRESS', 'IN_PROGRESS->RESOLVED', 'IN_PROGRESS->WAITING_FOR_REQUESTER', 'OPEN->CANCELLED',
      'PENDING_APPROVAL->CANCELLED', 'RESOLVED->CLOSED', 'RESOLVED->IN_PROGRESS', 'WAITING_FOR_REQUESTER->IN_PROGRESS',
    ]);
  });

  it.each(Object.values(S).flatMap((from) => Object.values(S).map((to) => [from, to] as const)))('%s -> %s is rejected unless in the matrix', (from, to) => {
    const inMatrix = TRANSITIONS.some((t) => t.from === from && t.to === to);
    const r = checkTransition(from, to, { isRequester: true, isAssignee: true, isManager: true }, { reason: 'valid reason', lastResolvedAt: new Date(), now: new Date() });
    expect(r.ok).toBe(inMatrix);
  });

  it('never allows ASSIGNED, PENDING_APPROVAL or REJECTED as generic targets', () => {
    for (const to of [S.ASSIGNED, S.PENDING_APPROVAL, S.REJECTED]) expect(TRANSITIONS.some((t) => t.to === to)).toBe(false);
  });

  it('requires a resolution note to resolve', () => {
    expect(checkTransition(S.IN_PROGRESS, S.RESOLVED, agent, {})).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(checkTransition(S.IN_PROGRESS, S.RESOLVED, agent, { reason: 'Router replaced' }).ok).toBe(true);
  });

  it('blocks requesters from resolving and outsiders from anything', () => {
    expect(checkTransition(S.IN_PROGRESS, S.RESOLVED, requester, { reason: 'done' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(checkTransition(S.ASSIGNED, S.IN_PROGRESS, outsider)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('allows reopen only within 7 days', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    expect(checkTransition(S.RESOLVED, S.IN_PROGRESS, requester, { reason: 'still broken', lastResolvedAt: new Date('2026-12-04T00:00:00Z'), now }).ok).toBe(true);
    expect(checkTransition(S.RESOLVED, S.IN_PROGRESS, requester, { reason: 'still broken', lastResolvedAt: new Date('2026-12-01T00:00:00Z'), now })).toMatchObject({ ok: false, code: 'REOPEN_WINDOW_EXPIRED' });
  });

  it('cancel requires reason and requester or manager', () => {
    expect(checkTransition(S.OPEN, S.CANCELLED, requester, {})).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });
    expect(checkTransition(S.OPEN, S.CANCELLED, agent, { reason: 'dup' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(checkTransition(S.PENDING_APPROVAL, S.CANCELLED, manager, { reason: 'duplicate' }).ok).toBe(true);
  });

  it('lists allowed actions per actor', () => {
    expect(allowedTransitions(S.RESOLVED, requester).map((t) => t.to).sort()).toEqual([S.CLOSED, S.IN_PROGRESS]);
    expect(allowedTransitions(S.IN_PROGRESS, requester)).toEqual([]);
  });
});
