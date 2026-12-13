import { chooseAgent } from './assignment-policy';

describe('least-loaded assignment', () => {
  it('returns null for an empty department', () => expect(chooseAgent([])).toBeNull());

  it('picks the smallest active workload', () => {
    expect(chooseAgent([
      { membershipId: 'b', activeCount: 3, lastAssignedAt: null },
      { membershipId: 'a', activeCount: 1, lastAssignedAt: new Date() },
    ])!.membershipId).toBe('a');
  });

  it('ties break on oldest last assignment, never-assigned first', () => {
    const r = chooseAgent([
      { membershipId: 'x', activeCount: 1, lastAssignedAt: new Date('2026-12-02') },
      { membershipId: 'y', activeCount: 1, lastAssignedAt: new Date('2026-12-01') },
      { membershipId: 'z', activeCount: 1, lastAssignedAt: null },
    ]);
    expect(r!.membershipId).toBe('z');
    expect(chooseAgent([
      { membershipId: 'x', activeCount: 1, lastAssignedAt: new Date('2026-12-02') },
      { membershipId: 'y', activeCount: 1, lastAssignedAt: new Date('2026-12-01') },
    ])!.membershipId).toBe('y');
  });

  it('final tie-break is stable id order', () => {
    const d = new Date('2026-12-01');
    expect(chooseAgent([{ membershipId: 'b', activeCount: 0, lastAssignedAt: d }, { membershipId: 'a', activeCount: 0, lastAssignedAt: d }])!.membershipId).toBe('a');
  });
});
