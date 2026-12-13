import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { Overview, Page, TicketListItem, TrendPoint } from '../../api/types'
import { Button, Card, ErrorState, KpiCard, LoadingSkeleton, PriorityBadge, StatusBadge } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDuration, pct, relative } from '../../lib/format'
import { isManagerRole, isStaffRole, useAuth } from '../auth/AuthContext'
import { RatingChart, SlaChart, StatusChart, VolumeChart, WorkloadChart } from './charts'

export function DashboardPage() {
  const { base, orgId, role, path, membership } = useOrg()
  const { user } = useAuth()
  const overview = useQuery({ queryKey: [orgId, 'analytics', 'overview'], queryFn: () => api.get<Overview>(`${base}/analytics/overview`) })
  const trends = useQuery({ queryKey: [orgId, 'analytics', 'trends'], queryFn: () => api.get<TrendPoint[]>(`${base}/analytics/trends`) })
  const recent = useQuery({ queryKey: [orgId, 'tickets', 'recent', role], queryFn: () => api.get<Page<TicketListItem>>(`${base}/tickets`, { limit: 6, sortBy: 'updatedAt', view: role === 'AGENT' ? 'assigned' : undefined }) })
  const k = overview.data?.kpis
  const scope = role === 'ORG_ADMIN' ? 'whole organization' : role === 'DEPT_MANAGER' ? 'your departments' : role === 'AGENT' ? 'tickets assigned to you' : 'your requests'
  return (
    <>
      <PageHeader title={`Welcome, ${user?.name.split(' ')[0]}`} subtitle={`${membership?.organization.name} · last 30 days · ${scope}`} actions={<Link to={path('/tickets/new')}><Button>+ New ticket</Button></Link>} />
      {overview.isError ? <ErrorState error={overview.error} retry={() => overview.refetch()} /> : !k ? <LoadingSkeleton rows={2} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Tickets" value={k.totalTickets} hint="Created in range" />
          <KpiCard label="Open backlog" value={k.openBacklog} hint="Not yet resolved" />
          <KpiCard label="Resolution rate" value={pct(k.resolutionRate)} hint="Excludes cancelled/rejected" />
          {isStaffRole(role) ? <KpiCard label="Resolution SLA" value={pct(k.slaResolutionCompliance)} hint={`Response SLA ${pct(k.slaResponseCompliance)}`} /> : <KpiCard label="Avg. resolution" value={fmtDuration(k.avgResolutionMinutes)} />}
          <KpiCard label="Avg. first response" value={fmtDuration(k.avgFirstResponseMinutes)} hint="Responded tickets only" />
          <KpiCard label="Avg. resolution" value={fmtDuration(k.avgResolutionMinutes)} hint="First resolution" />
          <KpiCard label="CSAT" value={k.csat != null ? `${k.csat.toFixed(2)} / 5` : '—'} hint={`${k.csatResponses} rating${k.csatResponses === 1 ? '' : 's'}`} />
          <KpiCard label="Breached obligations" value={(overview.data!.sla[0].breached + overview.data!.sla[1].breached)} hint="Response + resolution" />
        </div>
      )}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {trends.data && <VolumeChart data={trends.data} />}
        {overview.data && <StatusChart data={overview.data.statusDistribution} />}
        {overview.data && isStaffRole(role) && <SlaChart data={overview.data.sla} />}
        {overview.data && isManagerRole(role) && <WorkloadChart data={overview.data.agentWorkload.map((a) => ({ name: a.name, value: a.activeTickets }))} />}
        {overview.data && isStaffRole(role) && <RatingChart data={overview.data.ratingDistribution} avg={overview.data.kpis.csat} n={overview.data.kpis.csatResponses} />}
        <Card title={role === 'AGENT' ? 'Recently updated: assigned to me' : 'Recently updated'} actions={<Link className="text-xs text-brand-700 hover:underline" to={path('/tickets')}>View all</Link>}>
          {recent.isLoading ? <LoadingSkeleton rows={3} /> : recent.data?.items.length ? (
            <ul className="divide-y divide-slate-100">
              {recent.data.items.map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-2 text-sm">
                  <Link to={path(`/tickets/${t.id}`)} className="min-w-0 flex-1 truncate hover:text-brand-700"><span className="mr-1.5 font-mono text-xs text-slate-500">{t.reference}</span>{t.subject}</Link>
                  <PriorityBadge priority={t.priority} /><StatusBadge status={t.status} /><span className="hidden w-20 text-right text-xs text-slate-500 sm:block">{relative(t.updatedAt)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-500">No tickets yet.</p>}
        </Card>
      </div>
    </>
  )
}
