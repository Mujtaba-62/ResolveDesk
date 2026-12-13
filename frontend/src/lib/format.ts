import type { Priority, Role, TicketStatus } from '../api/types'

export const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
export const roleLabel: Record<Role, string> = { ORG_ADMIN: 'Org admin', DEPT_MANAGER: 'Department manager', AGENT: 'Agent', REQUESTER: 'Requester' }

const dtf = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const df = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
export const fmtDateTime = (iso?: string | null) => (iso ? dtf.format(new Date(iso)) : '—')
export const fmtDate = (iso?: string | null) => (iso ? df.format(new Date(iso)) : '—')

export function fmtDuration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return '—'
  const m = Math.round(Math.abs(minutes))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60), r = m % 60
  if (h < 48) return r ? `${h}h ${r}m` : `${h}h`
  const d = Math.floor(h / 24), hr = h % 24
  return hr ? `${d}d ${hr}h` : `${d}d`
}

export function relative(iso: string, now = Date.now()): string {
  const diff = (new Date(iso).getTime() - now) / 60000
  const s = fmtDuration(diff)
  return diff >= 0 ? `in ${s}` : `${s} ago`
}

export const pct = (v: number | null | undefined) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
export const fileSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`)

export const statusTone: Record<TicketStatus, string> = {
  OPEN: 'bg-sky-50 text-sky-800 ring-sky-200', PENDING_APPROVAL: 'bg-violet-50 text-violet-800 ring-violet-200', ASSIGNED: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
  IN_PROGRESS: 'bg-amber-50 text-amber-800 ring-amber-200', WAITING_FOR_REQUESTER: 'bg-orange-50 text-orange-800 ring-orange-200', RESOLVED: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  CLOSED: 'bg-slate-100 text-slate-700 ring-slate-200', REJECTED: 'bg-rose-50 text-rose-800 ring-rose-200', CANCELLED: 'bg-slate-100 text-slate-500 ring-slate-200',
}
export const statusIcon: Record<TicketStatus, string> = { OPEN: '○', PENDING_APPROVAL: '◔', ASSIGNED: '◑', IN_PROGRESS: '◕', WAITING_FOR_REQUESTER: '⏸', RESOLVED: '✓', CLOSED: '■', REJECTED: '✕', CANCELLED: '–' }
export const priorityTone: Record<Priority, string> = { LOW: 'bg-slate-100 text-slate-700 ring-slate-200', MEDIUM: 'bg-blue-50 text-blue-800 ring-blue-200', HIGH: 'bg-orange-50 text-orange-800 ring-orange-200', URGENT: 'bg-red-600 text-white ring-red-700' }
export const priorityBars: Record<Priority, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 }
