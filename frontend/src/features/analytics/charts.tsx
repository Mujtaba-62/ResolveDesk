import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Overview, TrendPoint } from '../../api/types'
import { Card } from '../../components/ui'
import { humanize } from '../../lib/format'

const STATUS_COLORS: Record<string, string> = { OPEN: '#0284c7', PENDING_APPROVAL: '#7c3aed', ASSIGNED: '#4f46e5', IN_PROGRESS: '#d97706', WAITING_FOR_REQUESTER: '#ea580c', RESOLVED: '#059669', CLOSED: '#64748b', REJECTED: '#e11d48', CANCELLED: '#94a3b8' }
const axis = { fontSize: 12, fill: '#64748b' }

export function ChartPanel({ title, children, empty, description }: { title: string; children: React.ReactNode; empty?: boolean; description?: string }) {
  return (
    <Card title={title}>
      {description && <p className="-mt-1 mb-2 text-xs text-slate-500">{description}</p>}
      <div className="h-64" role="img" aria-label={title}>
        {empty ? <div className="flex h-full items-center justify-center text-sm text-slate-400">No data for this range</div> : children}
      </div>
    </Card>
  )
}

export function VolumeChart({ data }: { data: TrendPoint[] }) {
  return (
    <ChartPanel title="Ticket volume by day" empty={!data.some((d) => d.created || d.resolved)} description="Created (by creation date) and resolved (by first resolution date), UTC days.">
      <ResponsiveContainer><BarChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }} barGap={1}>
        <CartesianGrid stroke="#e2e8f0" vertical={false} /><XAxis dataKey="date" tick={axis} tickFormatter={(d: string) => d.slice(5)} minTickGap={20} /><YAxis allowDecimals={false} tick={axis} />
        <Tooltip cursor={{ fill: '#f1f5f9' }} /><Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="created" name="Created" fill="#0f766e" radius={[2, 2, 0, 0]} />
        <Bar dataKey="resolved" name="Resolved" fill="#818cf8" radius={[2, 2, 0, 0]} />
      </BarChart></ResponsiveContainer>
    </ChartPanel>
  )
}

export function StatusChart({ data }: { data: Overview['statusDistribution'] }) {
  const rows = [...data].sort((a, b) => b.count - a.count).map((d) => ({ ...d, label: humanize(d.status) }))
  return (
    <ChartPanel title="Status distribution" empty={rows.length === 0} description="Tickets created in range, by current status.">
      <ResponsiveContainer><BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#e2e8f0" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={axis} /><YAxis type="category" dataKey="label" width={150} tick={axis} /><Tooltip cursor={{ fill: '#f1f5f9' }} />
        <Bar dataKey="count" name="Tickets" radius={[0, 4, 4, 0]}>{rows.map((r) => <Cell key={r.status} fill={STATUS_COLORS[r.status]} />)}</Bar>
      </BarChart></ResponsiveContainer>
    </ChartPanel>
  )
}

export function SlaChart({ data }: { data: Overview['sla'] }) {
  return (
    <ChartPanel title="SLA met vs breached" empty={!data.some((d) => d.met || d.breached)} description="Completed or already-overdue obligations; pending ones are excluded.">
      <ResponsiveContainer><BarChart data={data} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
        <CartesianGrid stroke="#e2e8f0" vertical={false} /><XAxis dataKey="obligation" tick={axis} /><YAxis allowDecimals={false} tick={axis} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="met" name="Met" stackId="a" fill="#059669" /><Bar dataKey="breached" name="Breached" stackId="a" fill="#e11d48" />
      </BarChart></ResponsiveContainer>
    </ChartPanel>
  )
}

export function WorkloadChart({ data }: { data: { name: string; value: number }[]; }) {
  return (
    <ChartPanel title="Active workload by agent" empty={data.length === 0} description="Tickets currently Assigned, In progress or Waiting.">
      <ResponsiveContainer><BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#e2e8f0" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={axis} /><YAxis type="category" dataKey="name" width={130} tick={axis} /><Tooltip />
        <Bar dataKey="value" name="Active tickets" fill="#0f766e" radius={[0, 4, 4, 0]} />
      </BarChart></ResponsiveContainer>
    </ChartPanel>
  )
}

export function RatingChart({ data, avg, n }: { data: Overview['ratingDistribution']; avg: number | null; n: number }) {
  return (
    <ChartPanel title={`Satisfaction ratings${avg != null ? ` · avg ${avg.toFixed(2)} (${n})` : ''}`} empty={n === 0} description="Unrated tickets are not counted.">
      <ResponsiveContainer><BarChart data={data.map((d) => ({ ...d, label: `${d.rating}★` }))} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
        <CartesianGrid stroke="#e2e8f0" vertical={false} /><XAxis dataKey="label" tick={axis} /><YAxis allowDecimals={false} tick={axis} /><Tooltip />
        <Bar dataKey="count" name="Responses" fill="#f59e0b" radius={[4, 4, 0, 0]} />
      </BarChart></ResponsiveContainer>
    </ChartPanel>
  )
}
