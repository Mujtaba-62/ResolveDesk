import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { EscalationRow, Page, Priority, SlaPolicy } from '../../api/types'
import { PRIORITIES } from '../../api/types'
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingSkeleton, Modal, Pagination, PriorityBadge, StatusBadge, useToast } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDateTime, fmtDuration, humanize } from '../../lib/format'

export function SlaPage() {
  const { base, orgId, role, path } = useOrg()
  const isAdmin = role === 'ORG_ADMIN'
  const qc = useQueryClient()
  const toast = useToast()
  const [page, setPage] = useState(1)
  const policies = useQuery({ queryKey: [orgId, 'sla-policies'], queryFn: () => api.get<SlaPolicy[]>(`${base}/sla-policies`) })
  const esc = useQuery({ queryKey: [orgId, 'escalations', page], queryFn: () => api.get<Page<EscalationRow>>(`${base}/escalations`, { page, limit: 15 }), placeholderData: keepPreviousData })
  const [edit, setEdit] = useState<{ priority: Priority; responseMinutes: number; resolutionMinutes: number } | null>(null)
  const create = useMutation({ mutationFn: () => api.post(`${base}/sla-policies`, edit), onSuccess: () => { toast('success', 'New policy version is active for new tickets'); setEdit(null); qc.invalidateQueries({ queryKey: [orgId, 'sla-policies'] }) }, onError: (e: Error) => toast('error', e.message) })
  const scan = useMutation({
    mutationFn: () => api.post<{ level1: number; level2: number; skipped?: boolean } | null>(`${base}/escalations/scan`),
    onSuccess: (r) => { toast('success', r ? (r.skipped ? 'Another scan is running; try again shortly.' : `Scan complete: ${r.level1} new level 1 and ${r.level2} new level 2 escalations.`) : 'Background jobs are disabled on this server.'); qc.invalidateQueries({ queryKey: [orgId, 'escalations'] }) },
    onError: (e: Error) => toast('error', e.message),
  })

  const active = (p: Priority) => policies.data?.find((x) => x.priority === p && x.active)
  return (
    <>
      <PageHeader title="SLA & escalations" subtitle="Calendar-hour targets (24×7). Each ticket keeps the policy version it was created with." actions={isAdmin && <Button variant="secondary" loading={scan.isPending} onClick={() => scan.mutate()}>Run SLA scan now</Button>} />
      {policies.isLoading ? <LoadingSkeleton /> : policies.isError ? <ErrorState error={policies.error} retry={policies.refetch} /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {PRIORITIES.map((p) => {
            const a = active(p)
            const history = policies.data!.filter((x) => x.priority === p)
            return (
              <Card key={p} title={<PriorityBadge priority={p} />} actions={isAdmin && a && <Button size="sm" variant="ghost" onClick={() => setEdit({ priority: p, responseMinutes: a.responseMinutes, resolutionMinutes: a.resolutionMinutes })}>New version</Button>}>
                {a ? <dl className="space-y-1 text-sm">
                  <div className="flex justify-between"><dt className="text-slate-500">First response</dt><dd className="font-medium">{fmtDuration(a.responseMinutes)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Resolution</dt><dd className="font-medium">{fmtDuration(a.resolutionMinutes)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-500">Version</dt><dd>v{a.version}</dd></div>
                </dl> : <p className="text-sm text-slate-500">No active policy.</p>}
                {history.length > 1 && <details className="mt-3 text-xs text-slate-500"><summary className="cursor-pointer">History ({history.length} versions)</summary>
                  <ul className="mt-1 space-y-0.5">{history.map((h) => <li key={h.id}>v{h.version}: {fmtDuration(h.responseMinutes)} / {fmtDuration(h.resolutionMinutes)} · {fmtDateTime(h.createdAt)}{h.active && ' (active)'}</li>)}</ul></details>}
              </Card>
            )
          })}
        </div>
      )}
      <h2 className="mb-3 mt-8 text-lg font-semibold text-slate-900">Escalations</h2>
      {esc.isLoading ? <LoadingSkeleton /> : esc.isError ? <ErrorState error={esc.error} /> : esc.data!.items.length === 0 ? <EmptyState title="No SLA breaches recorded" body="The scan runs every minute." /> : (
        <>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Ticket</th><th className="px-4 py-2">Breach</th><th className="px-4 py-2">Level</th><th className="px-4 py-2">Due</th><th className="px-4 py-2">Detected</th><th className="px-4 py-2">Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {esc.data!.items.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-2"><Link className="font-medium text-brand-700 hover:underline" to={path(`/tickets/${e.ticketId}`)}>{e.reference}</Link><div className="max-w-xs truncate text-xs text-slate-500">{e.subject}</div></td>
                    <td className="px-4 py-2">{humanize(e.breachType)}<div className="mt-0.5"><PriorityBadge priority={e.priority} /></div></td>
                    <td className="px-4 py-2"><Badge className={e.level >= 2 ? 'bg-red-600 text-white ring-red-700' : 'bg-amber-50 text-amber-800 ring-amber-200'}>L{e.level}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">{fmtDateTime(e.dueAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-slate-600">{fmtDateTime(e.detectedAt)}</td>
                    <td className="px-4 py-2"><StatusBadge status={e.status} /><div className="text-xs text-slate-500">{e.departmentName ?? 'Unrouted'}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={esc.data!.meta.totalPages} total={esc.data!.meta.total} onPage={setPage} />
        </>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`New ${edit ? humanize(edit.priority).toLowerCase() : ''} policy version`}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={create.isPending} disabled={!edit || edit.responseMinutes < 1 || edit.resolutionMinutes < edit.responseMinutes} onClick={() => create.mutate()}>Create version</Button></>}>
        {edit && <div className="space-y-3">
          <Field id="s-resp" label="First response target (minutes)"><Input id="s-resp" type="number" min={1} value={edit.responseMinutes} onChange={(e) => setEdit({ ...edit, responseMinutes: Number(e.target.value) })} /></Field>
          <Field id="s-res" label="Resolution target (minutes)" hint="Must be at least the response target."><Input id="s-res" type="number" min={1} value={edit.resolutionMinutes} onChange={(e) => setEdit({ ...edit, resolutionMinutes: Number(e.target.value) })} /></Field>
          <p className="text-xs text-slate-500">Existing tickets keep their current deadlines. Only new tickets (and priority changes) use this version.</p>
        </div>}
      </Modal>
    </>
  )
}
