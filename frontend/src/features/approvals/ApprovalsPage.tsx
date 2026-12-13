import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { PendingApproval } from '../../api/types'
import { Button, EmptyState, ErrorState, LoadingSkeleton, PriorityBadge } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { humanize, relative } from '../../lib/format'
import { ApprovalDialog } from '../tickets/TicketDetailPage'

export function ApprovalsPage() {
  const { base, orgId, path } = useOrg()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: [orgId, 'approvals'], queryFn: () => api.get<PendingApproval[]>(`${base}/approvals`) })
  const [active, setActive] = useState<{ a: PendingApproval; d: 'APPROVED' | 'REJECTED' } | null>(null)
  return (
    <>
      <PageHeader title="Approvals" subtitle="Requests waiting for your decision at their current step" />
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} retry={() => q.refetch()} /> : q.data!.length === 0 ? <EmptyState title="Nothing to approve" body="You are all caught up." /> : (
        <ul className="space-y-2">
          {q.data!.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <div className="min-w-0 flex-1">
                <Link to={path(`/tickets/${a.ticketId}`)} className="font-medium text-slate-900 hover:text-brand-700"><span className="mr-2 font-mono text-xs text-slate-500">{a.reference}</span>{a.subject}</Link>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500"><PriorityBadge priority={a.priority} />{humanize(a.type)} · {a.categoryName} · by {a.requesterName} · {relative(a.createdAt)} · <b className="text-slate-700">Step {a.position} of {a.totalSteps}: {a.stepName}</b></div>
              </div>
              <div className="flex gap-2"><Button variant="danger" size="sm" onClick={() => setActive({ a, d: 'REJECTED' })}>Reject</Button><Button size="sm" onClick={() => setActive({ a, d: 'APPROVED' })}>Approve</Button></div>
            </li>
          ))}
        </ul>
      )}
      {active && <ApprovalDialog ticketId={active.a.ticketId} approvalId={active.a.id} version={active.a.version} decision={active.d} onClose={() => setActive(null)} onDone={() => { qc.invalidateQueries({ queryKey: [orgId] }) }} />}
    </>
  )
}
