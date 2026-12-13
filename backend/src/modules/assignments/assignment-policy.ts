export interface AgentCandidate { membershipId: string; activeCount: number; lastAssignedAt: Date | null }

/**
 * Least-loaded selection: smallest active workload, then the agent whose most
 * recent assignment is oldest (never-assigned first), then stable id order.
 */
export function chooseAgent(candidates: AgentCandidate[]): AgentCandidate | null {
  if (candidates.length === 0) return null;
  return [...candidates].sort((a, b) => {
    if (a.activeCount !== b.activeCount) return a.activeCount - b.activeCount;
    const at = a.lastAssignedAt?.getTime() ?? -Infinity;
    const bt = b.lastAssignedAt?.getTime() ?? -Infinity;
    if (at !== bt) return at - bt;
    return a.membershipId < b.membershipId ? -1 : a.membershipId > b.membershipId ? 1 : 0;
  })[0];
}
