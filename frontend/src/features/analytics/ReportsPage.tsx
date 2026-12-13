import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import { PRIORITIES, STATUSES, type Category, type Department, type DepartmentPerf, type Overview, type TrendPoint } from '../../api/types'
import { Card, ErrorState, Field, Input, KpiCard, LoadingSkeleton, Select } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDuration, humanize, pct } from '../../lib/format'
import { RatingChart, SlaChart, StatusChart, VolumeChart, WorkloadChart } from './charts'

const iso = (d: Date) => d.toISOString().slice(0, 10)

export function ReportsPage() {
  const { base, orgId, role } = useOrg()
  const [f, setF] = useState(() => ({ from: iso(new Date(Date.now() - 30 * 86400_000)), to: iso(new Date(Date.now() + 86400_000)), departmentId: '', categoryId: '', priority: '', status: '' }))
  const params = { ...f, from: `${f.from}T00:00:00.000Z`, to: `${f.to}T00:00:00.000Z` }
  const ov = useQuery({ queryKey: [orgId, 'analytics', 'overview', params], queryFn: () => api.get<Overview>(`${base}/analytics/overview`, params) })
  const tr = useQuery({ queryKey: [orgId, 'analytics', 'trends', params], queryFn: () => api.get<TrendPoint[]>(`${base}/analytics/trends`, params) })
  const dp = useQuery({ queryKey: [orgId, 'analytics', 'departments', params], queryFn: () => api.get<DepartmentPerf[]>(`${base}/analytics/departments`, params) })
  const depts = useQuery({ queryKey: [orgId, 'departments'], queryFn: () => api.get<Department[]>(`${base}/departments`) })
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })
  const k = ov.data?.kpis
  return (
    <>
      <PageHeader title="Reports" subtitle="Ticket creation cohort in the selected UTC date range, limited to what your role can see" />
      <Card className="mb-4">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field id="from" label="From"><Input id="from" type="date" value={f.from} max={f.to} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field id="to" label="To (exclusive)"><Input id="to" type="date" value={f.to} min={f.from} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field id="dep" label="Department"><Select id="dep" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">All</option>{depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field id="cat" label="Category"><Select id="cat" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">All</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field id="pri" label="Priority"><Select id="pri" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="">All</option>{PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</Select></Field>
          <Field id="st" label="Status"><Select id="st" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All</option>{STATUSES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}</Select></Field>
        </div>
      </Card>
      {ov.isError ? <ErrorState error={ov.error} /> : !k ? <LoadingSkeleton rows={3} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard label="Tickets" value={k.totalTickets} /><KpiCard label="Open backlog" value={k.openBacklog} /><KpiCard label="Resolution rate" value={pct(k.resolutionRate)} />
            <KpiCard label="Response SLA" value={pct(k.slaResponseCompliance)} /><KpiCard label="Resolution SLA" value={pct(k.slaResolutionCompliance)} />
            <KpiCard label="Avg. first response" value={fmtDuration(k.avgFirstResponseMinutes)} /><KpiCard label="Avg. resolution" value={fmtDuration(k.avgResolutionMinutes)} />
            <KpiCard label="CSAT" value={k.csat != null ? k.csat.toFixed(2) : '—'} hint={`${k.csatResponses} responses`} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {tr.data && <VolumeChart data={tr.data} />}
            <StatusChart data={ov.data!.statusDistribution} />
            <SlaChart data={ov.data!.sla} />
            <RatingChart data={ov.data!.ratingDistribution} avg={k.csat} n={k.csatResponses} />
            {role !== 'AGENT' && <WorkloadChart data={(dp.data ?? []).map((d) => ({ name: d.name, value: d.open }))} />}
          </div>
          <Card className="mt-4" title="Department performance">
            {dp.isLoading ? <LoadingSkeleton /> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2 pr-3">Department</th><th className="px-3 text-right">Total</th><th className="px-3 text-right">Resolved</th><th className="px-3 text-right">Open</th><th className="px-3 text-right">Avg. response</th><th className="px-3 text-right">Avg. resolution</th><th className="px-3 text-right">Resolution SLA</th><th className="px-3 text-right">Avg. rating</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {dp.data?.map((d) => (
                      <tr key={d.id}><td className="py-2 pr-3 font-medium">{d.name}</td><td className="px-3 text-right tabular-nums">{d.total}</td><td className="px-3 text-right tabular-nums">{d.resolved}</td><td className="px-3 text-right tabular-nums">{d.open}</td>
                        <td className="px-3 text-right tabular-nums">{fmtDuration(d.avgResponseMinutes)}</td><td className="px-3 text-right tabular-nums">{fmtDuration(d.avgResolutionMinutes)}</td>
                        <td className="px-3 text-right tabular-nums">{d.resolutionMet + d.resolutionBreached ? pct(d.resolutionMet / (d.resolutionMet + d.resolutionBreached)) : '—'}</td>
                        <td className="px-3 text-right tabular-nums">{d.avgRating != null ? `${d.avgRating.toFixed(2)} (${d.ratings})` : '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  )
}
