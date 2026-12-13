import { ApprovalState, MembershipRole } from '../../database/entities';

export interface ApproverIdentity { membershipId: string; role: MembershipRole; departmentIds: string[] }
export interface StepRequirement { approverRole: MembershipRole; approverDepartmentId: string | null }

/** A member is a designated approver for a step when role (and department, if set) match. */
export function isDesignatedApprover(who: ApproverIdentity, step: StepRequirement): boolean {
  if (who.role !== step.approverRole) return false;
  if (step.approverDepartmentId && !who.departmentIds.includes(step.approverDepartmentId)) return false;
  return true;
}

/** The current step is the lowest-positioned PENDING approval, provided none was rejected. */
export function currentApproval<T extends { position: number; state: ApprovalState }>(approvals: T[]): T | null {
  if (approvals.some((a) => a.state === ApprovalState.REJECTED || a.state === ApprovalState.CANCELLED)) return null;
  return [...approvals].filter((a) => a.state === ApprovalState.PENDING).sort((a, b) => a.position - b.position)[0] ?? null;
}
