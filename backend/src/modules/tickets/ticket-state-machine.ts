import { TicketStatus as S } from '../../database/entities';

export interface TransitionActor { isRequester: boolean; isAssignee: boolean; isManager: boolean }

export interface TransitionRule {
  from: S; to: S;
  allowed: (a: TransitionActor) => boolean;
  reasonRequired: boolean;
  label: string;
}

const staff = (a: TransitionActor) => a.isAssignee || a.isManager;

/**
 * Explicit transition matrix. Statuses ASSIGNED, PENDING_APPROVAL and REJECTED
 * are only reachable through the assignment and approval services, never
 * through the generic transitions endpoint.
 */
export const TRANSITIONS: TransitionRule[] = [
  { from: S.ASSIGNED, to: S.IN_PROGRESS, allowed: staff, reasonRequired: false, label: 'Start work' },
  { from: S.IN_PROGRESS, to: S.WAITING_FOR_REQUESTER, allowed: staff, reasonRequired: false, label: 'Wait for requester' },
  { from: S.WAITING_FOR_REQUESTER, to: S.IN_PROGRESS, allowed: (a) => staff(a) || a.isRequester, reasonRequired: false, label: 'Resume' },
  { from: S.IN_PROGRESS, to: S.RESOLVED, allowed: staff, reasonRequired: true, label: 'Resolve' },
  { from: S.RESOLVED, to: S.CLOSED, allowed: (a) => a.isRequester || a.isManager, reasonRequired: false, label: 'Confirm and close' },
  { from: S.RESOLVED, to: S.IN_PROGRESS, allowed: (a) => a.isRequester || staff(a), reasonRequired: true, label: 'Reopen' },
  { from: S.OPEN, to: S.CANCELLED, allowed: (a) => a.isRequester || a.isManager, reasonRequired: true, label: 'Cancel' },
  { from: S.PENDING_APPROVAL, to: S.CANCELLED, allowed: (a) => a.isRequester || a.isManager, reasonRequired: true, label: 'Cancel' },
];

export const REOPEN_WINDOW_MS = 7 * 24 * 3600 * 1000;

export type TransitionCheck = { ok: true; rule: TransitionRule } | { ok: false; code: 'INVALID_TRANSITION' | 'FORBIDDEN' | 'REASON_REQUIRED' | 'REOPEN_WINDOW_EXPIRED'; message: string };

export function checkTransition(from: S, to: S, actor: TransitionActor, opts: { reason?: string; lastResolvedAt?: Date | null; now?: Date } = {}): TransitionCheck {
  const rule = TRANSITIONS.find((r) => r.from === from && r.to === to);
  if (!rule) return { ok: false, code: 'INVALID_TRANSITION', message: `Cannot move a ticket from ${from} to ${to}` };
  if (!rule.allowed(actor)) return { ok: false, code: 'FORBIDDEN', message: 'You are not allowed to perform this transition' };
  if (rule.reasonRequired && !(opts.reason && opts.reason.trim().length >= 3)) return { ok: false, code: 'REASON_REQUIRED', message: `${rule.label} requires a reason` };
  if (from === S.RESOLVED && to === S.IN_PROGRESS) {
    const now = opts.now ?? new Date();
    if (!opts.lastResolvedAt || now.getTime() - opts.lastResolvedAt.getTime() > REOPEN_WINDOW_MS) {
      return { ok: false, code: 'REOPEN_WINDOW_EXPIRED', message: 'Tickets can only be reopened within 7 days of resolution' };
    }
  }
  return { ok: true, rule };
}

export function allowedTransitions(from: S, actor: TransitionActor): { to: S; label: string; reasonRequired: boolean }[] {
  return TRANSITIONS.filter((r) => r.from === from && r.allowed(actor)).map((r) => ({ to: r.to, label: r.label, reasonRequired: r.reasonRequired }));
}
