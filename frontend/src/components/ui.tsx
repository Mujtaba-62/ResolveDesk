import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import type { Priority, SlaState, TicketStatus } from '../api/types'
import { fmtDateTime, humanize, priorityBars, priorityTone, relative, statusIcon, statusTone } from '../lib/format'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-brand-700/50',
  secondary: 'bg-white text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:text-slate-400',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-600/50',
  ghost: 'text-slate-700 hover:bg-slate-100',
}
export function Button({ variant = 'primary', size = 'md', loading, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || loading}
      className={cx('inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed', size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm', variants[variant], className)}>
      {loading && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  )
}

export function Field({ label, error, hint, children, id }: { label: string; error?: string; hint?: string; children: ReactNode; id: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && <p className="text-xs text-rose-700" role="alert">{error}</p>}
    </div>
  )
}
const inputCls = 'block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-600 aria-[invalid=true]:ring-rose-500'
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, className)} />
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'min-h-24', className)} />
export const Select = ({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, 'pr-8', className)}>{children}</select>

export const Card = ({ className, children, title, actions }: { className?: string; children: ReactNode; title?: ReactNode; actions?: ReactNode }) => (
  <section className={cx('rounded-xl bg-white shadow-sm ring-1 ring-slate-200', className)}>
    {(title || actions) && <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{actions}</header>}
    <div className="p-4">{children}</div>
  </section>
)

export const Badge = ({ className, children, title }: { className?: string; children: ReactNode; title?: string }) => (
  <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', className)}>{children}</span>
)
export const StatusBadge = ({ status }: { status: TicketStatus }) => <Badge className={statusTone[status]}><span aria-hidden>{statusIcon[status]}</span>{humanize(status)}</Badge>
export const PriorityBadge = ({ priority }: { priority: Priority }) => (
  <Badge className={priorityTone[priority]} title={`Priority: ${priority}`}>
    <span aria-hidden className="flex items-end gap-px">{[1, 2, 3, 4].map((i) => <span key={i} className={cx('w-0.5 rounded-sm', i <= priorityBars[priority] ? 'bg-current' : 'bg-current/25')} style={{ height: 3 + i * 2 }} />)}</span>
    {humanize(priority)}
  </Badge>
)

const slaTone: Record<SlaState, string> = { MET: 'text-emerald-700', BREACHED: 'text-rose-700', OVERDUE: 'text-rose-700 font-semibold', PENDING: 'text-slate-700', 'N/A': 'text-slate-400' }
const slaWord: Record<SlaState, string> = { MET: 'Met', BREACHED: 'Breached', OVERDUE: 'Overdue', PENDING: 'Due', 'N/A': 'Not applicable' }
export function SlaCountdown({ label, dueAt, state, doneAt }: { label: string; dueAt: string; state: SlaState; doneAt?: string | null }) {
  const [, tick] = useState(0)
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(i) }, [])
  return (
    <div className="text-sm">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cx(slaTone[state])}>
        {state === 'OVERDUE' && <span aria-hidden>⚠ </span>}
        {slaWord[state]}{state === 'PENDING' || state === 'OVERDUE' ? ` ${relative(dueAt)}` : ''}
      </div>
      <div className="text-xs text-slate-500" title={fmtDateTime(dueAt)}>{doneAt ? `Done ${fmtDateTime(doneAt)}` : `Target ${fmtDateTime(dueAt)}`}</div>
    </div>
  )
}

export const EmptyState = ({ title, body, action }: { title: string; body?: string; action?: ReactNode }) => (
  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
    <div className="text-3xl" aria-hidden>🗂️</div>
    <p className="font-medium text-slate-900">{title}</p>
    {body && <p className="max-w-md text-sm text-slate-500">{body}</p>}
    {action}
  </div>
)
export const ErrorState = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800 ring-1 ring-rose-200">
    <p className="font-medium">Something went wrong</p>
    <p>{error instanceof Error ? error.message : 'Unexpected error'}</p>
    {retry && <Button variant="secondary" size="sm" className="mt-2" onClick={retry}>Try again</Button>}
  </div>
)
export const LoadingSkeleton = ({ rows = 4 }: { rows?: number }) => (
  <div className="space-y-2" aria-busy="true" aria-live="polite"><span className="sr-only">Loading…</span>
    {Array.from({ length: rows }).map((_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-200/70" />)}
  </div>
)

export function Pagination({ page, totalPages, total, onPage }: { page: number; totalPages: number; total: number; onPage: (p: number) => void }) {
  return (
    <nav className="flex items-center justify-between gap-2 pt-3 text-sm" aria-label="Pagination">
      <span className="text-slate-500">{total} result{total === 1 ? '' : 's'}</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <span className="text-slate-600">Page {page} of {Math.max(totalPages, 1)}</span>
        <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </nav>
  )
}

/** Accessible modal: focus is moved in, trapped by Escape/close, and restored on close. */
export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  // Callers pass a new onClose function on every render. Keep it in a ref so the
  // focus effect below runs only when the dialog opens, not on every keystroke
  // (re-running it moved focus back to the first field while typing).
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('input,select,textarea,button:not([data-close])')
    first?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCloseRef.current() }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); prev?.focus() }
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className="w-full max-w-lg rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 id={id} className="font-semibold text-slate-900">{title}</h2>
          <button data-close onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close dialog">✕</button>
        </div>
        <div className="space-y-4 px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function ConfirmDialog({ open, title, body, confirmLabel = 'Confirm', danger, onConfirm, onClose, loading }: { open: boolean; title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void; loading?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button></>}>
      <div className="text-sm text-slate-700">{body}</div>
    </Modal>
  )
}

export function KpiCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  )
}

// ---------- toasts ----------
interface Toast { id: number; kind: 'success' | 'error'; text: string }
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {})
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={cx('rounded-lg px-4 py-3 text-sm shadow-lg ring-1', t.kind === 'success' ? 'bg-emerald-50 text-emerald-900 ring-emerald-200' : 'bg-rose-50 text-rose-900 ring-rose-200')}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)
