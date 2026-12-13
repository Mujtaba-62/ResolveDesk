import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import type { AuditRow, Page } from '../../api/types'
import { EmptyState, ErrorState, Field, Input, LoadingSkeleton, Pagination, Select } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDateTime, humanize } from '../../lib/format'

const label = (k: string) => humanize(k.replace(/([a-z])([A-Z])/g, '$1_$2'))
const isUuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v)
function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (isUuid(v)) return `#${(v as string).slice(0, 8)}`
  if (typeof v === 'string') return /^[A-Z_]+$/.test(v) ? humanize(v) : v
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(show).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('from' in o || 'to' in o) return `${show(o.from)} → ${show(o.to)}`
    return Object.entries(o).map(([k, x]) => `${label(k)}: ${show(x)}`).join('; ')
  }
  return String(v)
}

/** Readable summary of what changed (never raw JSON). */
function Changes({ changes }: { changes: Record<string, unknown> | null }) {
  const entries = Object.entries(changes ?? {})
  if (!entries.length) return <span className="text-slate-400">—</span>
  return (
    <dl className="max-h-28 space-y-0.5 overflow-auto text-xs">
      {entries.map(([k, v]) => <div key={k} className="flex gap-1.5"><dt className="shrink-0 text-slate-500">{label(k)}:</dt><dd className="break-words text-slate-800">{show(v)}</dd></div>)}
    </dl>
  )
}

const ENTITY_TYPES = ['ticket', 'workflow', 'membership', 'department', 'category', 'sla_policy', 'organization', 'user']

export function AuditPage() {
  const { base, orgId } = useOrg()
  const [page, setPage] = useState(1)
  const [f, setF] = useState({ action: '', entityType: '', from: '', to: '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setPage(1) }
  const params = { page, limit: 25, action: f.action.trim() || undefined, entityType: f.entityType || undefined, from: f.from ? new Date(f.from).toISOString() : undefined, to: f.to ? new Date(new Date(f.to).getTime() + 86_400_000).toISOString() : undefined }
  const q = useQuery({ queryKey: [orgId, 'audit', params], queryFn: () => api.get<Page<AuditRow>>(`${base}/audit-logs`, params), placeholderData: keepPreviousData })
  return (
    <>
      <PageHeader title="Audit log" subtitle="Append-only record of sensitive actions. Secrets and tokens are never stored." />
      <div className="mb-4 grid gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:grid-cols-4">
        <Field id="a-action" label="Action starts with"><Input id="a-action" placeholder="ticket." value={f.action} onChange={set('action')} /></Field>
        <Field id="a-entity" label="Entity"><Select id="a-entity" value={f.entityType} onChange={set('entityType')}><option value="">All</option>{ENTITY_TYPES.map((e) => <option key={e}>{e}</option>)}</Select></Field>
        <Field id="a-from" label="From"><Input id="a-from" type="date" value={f.from} onChange={set('from')} /></Field>
        <Field id="a-to" label="To"><Input id="a-to" type="date" value={f.to} onChange={set('to')} /></Field>
      </div>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : q.data!.items.length === 0 ? <EmptyState title="No audit entries match" /> : (
        <>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Actor</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Entity</th><th className="px-4 py-2">Changes</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {q.data!.items.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">{fmtDateTime(r.createdAt)}</td>
                    <td className="px-4 py-2">{r.actorName ?? <span className="text-slate-400">System</span>}<div className="text-xs text-slate-500">{r.actorEmail}</div></td>
                    <td className="px-4 py-2 text-xs"><span className="font-medium text-slate-800">{humanize(r.action.split('.').pop() ?? r.action)}</span><div className="font-mono text-[10px] text-slate-400">{r.action}</div></td>
                    <td className="px-4 py-2 text-xs text-slate-600">{r.entityType}<div className="font-mono text-[10px] text-slate-400">{r.entityId?.slice(0, 8)}</div></td>
                    <td className="max-w-md px-4 py-2"><Changes changes={r.changes} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={q.data!.meta.totalPages} total={q.data!.meta.total} onPage={setPage} />
        </>
      )}
    </>
  )
}
