import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { PRIORITIES, STATUSES, type Category, type Department, type Page, type TicketListItem } from '../../api/types'
import { Button, EmptyState, ErrorState, Input, LoadingSkeleton, Pagination, PriorityBadge, Select, StatusBadge, cx } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDateTime, humanize, relative } from '../../lib/format'
import { isStaffRole } from '../auth/AuthContext'

const SORTS = [['createdAt', 'Created'], ['updatedAt', 'Updated'], ['priority', 'Priority'], ['resolutionDueAt', 'Resolution due'], ['reference', 'Reference']] as const

export function TicketListPage() {
  const { base, orgId, role, path } = useOrg()
  const [sp, setSp] = useSearchParams()
  const get = (k: string, d = '') => sp.get(k) ?? d
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k) }
    if (!('page' in patch)) next.delete('page')
    setSp(next, { replace: true })
  }
  const [q, setQ] = useState(get('q'))
  useEffect(() => { const t = setTimeout(() => { if (q !== get('q')) set({ q }) }, 350); return () => clearTimeout(t) }) // debounced search

  const params = { q: get('q'), status: get('status'), priority: get('priority'), departmentId: get('departmentId'), categoryId: get('categoryId'), type: get('type'), view: get('view'), sortBy: get('sortBy', 'createdAt'), sortOrder: get('sortOrder', 'DESC'), page: Number(get('page', '1')), limit: 20 }
  const list = useQuery({ queryKey: [orgId, 'tickets', params], queryFn: () => api.get<Page<TicketListItem>>(`${base}/tickets`, params), placeholderData: keepPreviousData })
  const staff = isStaffRole(role)
  const depts = useQuery({ queryKey: [orgId, 'departments'], queryFn: () => api.get<Department[]>(`${base}/departments`), enabled: staff })
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })

  const views = staff
    ? [['', 'All visible'], ['assigned', 'Assigned to me'], ['queue', 'Unassigned queue'], ['overdue', 'Overdue'], ['mine', 'Submitted by me']]
    : [['', 'My tickets']]

  return (
    <>
      <PageHeader title="Tickets" subtitle={staff ? 'Tickets you are allowed to see in this organization' : 'Track the requests you have submitted'} actions={<Link to={path('/tickets/new')}><Button>+ New ticket</Button></Link>} />
      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Views">
        {views.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={get('view') === v} onClick={() => set({ view: v })}
            className={cx('rounded-full px-3 py-1 text-sm', get('view') === v ? 'bg-brand-700 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50')}>{label}</button>
        ))}
      </div>
      <div className="mb-4 grid gap-2 rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200 sm:grid-cols-2 lg:grid-cols-6">
        <div className="lg:col-span-2"><label className="sr-only" htmlFor="search">Search</label><Input id="search" placeholder="Search reference, subject or text…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select aria-label="Status" value={get('status')} onChange={(e) => set({ status: e.target.value })}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
        <Select aria-label="Priority" value={get('priority')} onChange={(e) => set({ priority: e.target.value })}><option value="">All priorities</option>{PRIORITIES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}</Select>
        {staff ? <Select aria-label="Department" value={get('departmentId')} onChange={(e) => set({ departmentId: e.target.value })}><option value="">All departments</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          : <Select aria-label="Type" value={get('type')} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option><option value="COMPLAINT">Complaint</option><option value="SERVICE_REQUEST">Service request</option></Select>}
        <div className="flex gap-2">
          <Select aria-label="Sort by" value={params.sortBy} onChange={(e) => set({ sortBy: e.target.value })}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Button variant="secondary" aria-label={`Sort ${params.sortOrder === 'ASC' ? 'descending' : 'ascending'}`} onClick={() => set({ sortOrder: params.sortOrder === 'ASC' ? 'DESC' : 'ASC' })}>{params.sortOrder === 'ASC' ? '↑' : '↓'}</Button>
        </div>
        {staff && <Select aria-label="Category" value={get('categoryId')} onChange={(e) => set({ categoryId: e.target.value })} className="lg:col-span-2"><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        {staff && <Select aria-label="Type" value={get('type')} onChange={(e) => set({ type: e.target.value })}><option value="">All types</option><option value="COMPLAINT">Complaint</option><option value="SERVICE_REQUEST">Service request</option></Select>}
      </div>

      {list.isLoading ? <LoadingSkeleton rows={8} /> : list.isError ? <ErrorState error={list.error} retry={() => list.refetch()} /> : list.data!.items.length === 0 ? (
        <EmptyState title="No tickets match" body="Try clearing filters, or submit a new ticket." action={<Link to={path('/tickets/new')}><Button>New ticket</Button></Link>} />
      ) : (
        <>
          {/* Table on desktop, cards on mobile */}
          <div className="hidden overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200 md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-2.5">Ticket</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Priority</th><th className="px-3 py-2.5">Department</th><th className="px-3 py-2.5">Assignee</th><th className="px-3 py-2.5">Resolution SLA</th><th className="px-3 py-2.5">Created</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data!.items.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="max-w-sm px-4 py-2.5">
                      <Link to={path(`/tickets/${t.id}`)} className="block font-medium text-slate-900 hover:text-brand-700">
                        <span className="mr-2 font-mono text-xs text-slate-500">{t.reference}</span>{t.subject}
                      </Link>
                      <span className="text-xs text-slate-500">{humanize(t.type)}{t.category ? ` · ${t.category.name}` : ''}{staff ? ` · ${t.requester.name}` : ''}</span>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge status={t.status} /></td>
                    <td className="px-3 py-2.5"><PriorityBadge priority={t.priority} /></td>
                    <td className="px-3 py-2.5 text-slate-700">{t.department?.name ?? <span className="text-slate-400">Unrouted</span>}</td>
                    <td className="px-3 py-2.5 text-slate-700">{t.assignee?.name ?? <span className="text-slate-400">—</span>}</td>
                    <td className="px-3 py-2.5"><SlaCell t={t} /></td>
                    <td className="px-3 py-2.5 text-slate-500" title={fmtDateTime(t.createdAt)}>{relative(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden">
            {list.data!.items.map((t) => (
              <li key={t.id}><Link to={path(`/tickets/${t.id}`)} className="block rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                <div className="flex items-center justify-between gap-2"><span className="font-mono text-xs text-slate-500">{t.reference}</span><StatusBadge status={t.status} /></div>
                <div className="mt-1 font-medium text-slate-900">{t.subject}</div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500"><PriorityBadge priority={t.priority} />{t.department?.name}<SlaCell t={t} /></div>
              </Link></li>
            ))}
          </ul>
          <Pagination page={list.data!.meta.page} totalPages={list.data!.meta.totalPages} total={list.data!.meta.total} onPage={(p) => set({ page: String(p) })} />
        </>
      )}
    </>
  )
}

function SlaCell({ t }: { t: TicketListItem }) {
  const s = t.sla.resolution
  if (s === 'OVERDUE') return <span className="text-xs font-semibold text-rose-700">⚠ Overdue {relative(t.resolutionDueAt)}</span>
  if (s === 'BREACHED') return <span className="text-xs text-rose-700">✕ Breached</span>
  if (s === 'MET') return <span className="text-xs text-emerald-700">✓ Met</span>
  if (s === 'N/A') return <span className="text-xs text-slate-400">—</span>
  return <span className="text-xs text-slate-600">Due {relative(t.resolutionDueAt)}</span>
}
