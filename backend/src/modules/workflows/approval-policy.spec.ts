import { ApprovalState, MembershipRole } from '../../database/entities';
import { currentApproval, isDesignatedApprover } from './approval-policy';

describe('approval policy', () => {
  const step = { approverRole: MembershipRole.DEPT_MANAGER, approverDepartmentId: 'it' };
  it('matches role and department', () => {
    expect(isDesignatedApprover({ membershipId: 'm', role: MembershipRole.DEPT_MANAGER, departmentIds: ['it'] }, step)).toBe(true);
    expect(isDesignatedApprover({ membershipId: 'm', role: MembershipRole.DEPT_MANAGER, departmentIds: ['finance'] }, step)).toBe(false);
    expect(isDesignatedApprover({ membershipId: 'm', role: MembershipRole.AGENT, departmentIds: ['it'] }, step)).toBe(false);
    expect(isDesignatedApprover({ membershipId: 'm', role: MembershipRole.ORG_ADMIN, departmentIds: [] }, { approverRole: MembershipRole.ORG_ADMIN, approverDepartmentId: null })).toBe(true);
  });
  it('current step is the lowest pending position', () => {
    const a = [{ id: '2', position: 2, state: ApprovalState.PENDING }, { id: '1', position: 1, state: ApprovalState.APPROVED }, { id: '3', position: 3, state: ApprovalState.PENDING }];
    expect(currentApproval(a)!.id).toBe('2');
  });
  it('no current step after rejection or when all approved', () => {
    expect(currentApproval([{ id: '1', position: 1, state: ApprovalState.REJECTED }, { id: '2', position: 2, state: ApprovalState.CANCELLED }])).toBeNull();
    expect(currentApproval([{ id: '1', position: 1, state: ApprovalState.APPROVED }])).toBeNull();
  });
});
