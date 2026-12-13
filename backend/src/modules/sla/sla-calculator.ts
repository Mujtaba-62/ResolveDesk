/** Elapsed calendar-time SLA (24x7). Business-hours calendars are out of initial scope. */
export function computeDeadlines(createdAt: Date, responseMinutes: number, resolutionMinutes: number) {
  return {
    firstResponseDueAt: new Date(createdAt.getTime() + responseMinutes * 60_000),
    resolutionDueAt: new Date(createdAt.getTime() + resolutionMinutes * 60_000),
  };
}

export type SlaState = 'MET' | 'BREACHED' | 'PENDING' | 'OVERDUE';

/** Status of one obligation at time `now`. */
export function obligationState(dueAt: Date, completedAt: Date | null, now: Date): SlaState {
  if (completedAt) return completedAt <= dueAt ? 'MET' : 'BREACHED';
  return now > dueAt ? 'OVERDUE' : 'PENDING';
}
