import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError } from '../../api/client'
import { PRIORITIES, type Attachment, type Category, type Department, type HistoryItem, type Priority, type TicketDetail, type TicketStatus } from '../../api/types'
import { Badge, Button, Card, ErrorState, Field, LoadingSkeleton, Modal, PriorityBadge, Select, SlaCountdown, StatusBadge, Textarea, cx, useToast } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { fileSize, fmtDateTime, humanize, pct, roleLabel } from '../../lib/format'
import { validateFiles } from './schemas'

export function TicketDetailPage() {
  const { id = '' } = useParams()
  const { base, orgId, path } = useOrg()
  const qc = useQueryClient()
  const detail = useQuery({
    queryKey: [orgId, 'ticket', id], queryFn: () => api.get<TicketDetail>(`${base}/tickets/${id}`),
    refetchInterval: (q) => (q.state.data?.triageStatus === 'PENDING' ? 4000 : false), // AI triage runs asynchronously
  })
  const history = useQuery({ queryKey: [orgId, 'ticket', id, 'history'], queryFn: () => api.get<HistoryItem[]>(`${base}/tickets/${id}/history`), enabled: detail.isSuccess })
  const attachments = useQuery({ queryKey: [orgId, 'ticket', id, 'attachments'], queryFn: () => api.get<Attachment[]>(`${base}/tickets/${id}/attachments`), enabled: detail.isSuccess })
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: [orgId, 'ticket', id] })
    qc.invalidateQueries({ queryKey: [orgId, 'tickets'] })
    qc.invalidateQueries({ queryKey: [orgId, 'approvals'] })
    qc.invalidateQueries({ queryKey: [orgId, 'analytics'] })
    qc.invalidateQueries({ queryKey: [orgId, 'notifications'] })
  }

  if (detail.isLoading) return <LoadingSkeleton rows={6} />
  if (detail.isError) return (detail.error as ApiError).status === 404
    ? <Card><p className="text-slate-700">This ticket does not exist or you do not have access to it.</p><Link className="text-brand-700 hover:underline" to={path('/tickets')}>Back to tickets</Link></Card>
    : <ErrorState error={detail.error} retry={() => detail.refetch()} />
  const t = detail.data!
  const p = t.permissions

  return (
    <div className="space-y-4">
      <div>
        <Link to={path('/tickets')} className="text-sm text-slate-500 hover:text-brand-700">← Tickets</Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500"><span className="font-mono">{t.reference}</span>·<span>{humanize(t.type)}</span>{t.sla.escalationLevel > 0 && <Badge className="bg-rose-50 text-rose-800 ring-rose-200">⚠ Escalated (level {t.sla.escalationLevel})</Badge>}</div>
            <h1 className="mt-0.5 break-words text-xl font-semibold text-slate-900">{t.subject}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2"><StatusBadge status={t.status} /><PriorityBadge priority={t.priority} />{t.prioritySource === 'AI' && <Badge className="bg-purple-50 text-purple-800 ring-purple-200" title="Priority set by the triage assistant">AI priority</Badge>}</div>
          </div>
          <Actions t={t} onDone={invalidate} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Description"><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{t.description}</p>
            {t.resolutionNote && <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 ring-1 ring-emerald-200"><span className="font-medium">Resolution: </span>{t.resolutionNote}</div>}
          </Card>
          {t.approvals.length > 0 && <ApprovalsPanel t={t} onDone={invalidate} />}
          <Card title="Activity">
            {history.isLoading ? <LoadingSkeleton rows={3} /> : history.isError ? <ErrorState error={history.error} /> : <Timeline items={history.data!} ticketId={t.id} />}
            {p.canComment && !['CLOSED', 'CANCELLED', 'REJECTED'].includes(t.status) && <Composer t={t} onDone={invalidate} />}
          </Card>
          {p.canGiveFeedback && <RatingForm ticketId={t.id} onDone={invalidate} />}
          {t.feedback && <Card title="Requester feedback"><div className="text-lg text-amber-500" aria-label={`${t.feedback.rating} out of 5 stars`}>{'★'.repeat(t.feedback.rating)}<span className="text-slate-300">{'★'.repeat(5 - t.feedback.rating)}</span></div>{t.feedback.comment && <p className="mt-1 text-sm text-slate-700">“{t.feedback.comment}”</p>}</Card>}
        </div>
        <div className="space-y-4">
          <Card title="Details">
            <dl className="grid grid-cols-3 gap-x-2 gap-y-2 text-sm">
              <dt className="text-slate-500">Requester</dt><dd className="col-span-2">{t.requester.name}</dd>
              <dt className="text-slate-500">Department</dt><dd className="col-span-2">{t.department?.name ?? <span className="text-slate-400">Not routed yet</span>}</dd>
              <dt className="text-slate-500">Category</dt><dd className="col-span-2">{t.category?.name ?? '—'}</dd>
              <dt className="text-slate-500">Assignee</dt><dd className="col-span-2">{t.assignee?.name ?? '—'}</dd>
              <dt className="text-slate-500">Triage</dt><dd className="col-span-2">{humanize(t.triageStatus)}</dd>
              <dt className="text-slate-500">Created</dt><dd className="col-span-2">{fmtDateTime(t.createdAt)}</dd>
              {t.reopenCount > 0 && <><dt className="text-slate-500">Reopened</dt><dd className="col-span-2">{t.reopenCount}×</dd></>}
            </dl>
          </Card>
          <Card title="Service level" actions={<span className="text-xs text-slate-500">Policy v{t.sla.policyVersion} · 24×7 calendar time</span>}>
            <div className="grid grid-cols-2 gap-3">
              <SlaCountdown label="First response" dueAt={t.sla.firstResponseDueAt} state={t.sla.firstResponse} doneAt={t.sla.firstResponseAt} />
              <SlaCountdown label="Resolution" dueAt={t.sla.resolutionDueAt} state={t.sla.resolution} doneAt={t.sla.resolvedAt} />
            </div>
          </Card>
          {p.isStaff && <AiSuggestionPanel t={t} onDone={invalidate} />}
          <AttachmentList ticketId={t.id} items={attachments.data ?? []} />
        </div>
      </div>
    </div>
  )
}

function useAction<T>(fn: (v: T) => Promise<unknown>, onDone: () => void, success: string) {
  const toast = useToast()
  return useMutation({ mutationFn: fn, onSuccess: () => { onDone(); toast('success', success) }, onError: (e) => toast('error', e instanceof ApiError && e.code === 'STALE_VERSION' ? 'This ticket changed while you were working. It has been reloaded; please retry.' : (e as Error).message) })
}

function Actions({ t, onDone }: { t: TicketDetail; onDone: () => void }) {
  const { base } = useOrg()
  const [pending, setPending] = useState<{ to: TicketStatus; label: string; reasonRequired: boolean } | null>(null)
  const [reason, setReason] = useState('')
  const [assignOpen, setAssignOpen] = useState(false)
  const [triageOpen, setTriageOpen] = useState(false)
  const tr = useAction((v: { to: TicketStatus; reason?: string }) => api.post(`${base}/tickets/${t.id}/transitions`, { targetStatus: v.to, reason: v.reason || undefined, version: t.version }), () => { setPending(null); setReason(''); onDone() }, 'Ticket updated')
  const p = t.permissions
  return (
    <div className="flex flex-wrap gap-2">
      {p.canTriage && <Button variant="secondary" onClick={() => setTriageOpen(true)}>Triage</Button>}
      {p.canAssign && <Button variant="secondary" onClick={() => setAssignOpen(true)}>{t.assignee ? 'Reassign' : 'Assign'}</Button>}
      {p.transitions.map((x) => (
        <Button key={x.to} variant={x.to === 'CANCELLED' ? 'danger' : x.to === 'RESOLVED' || x.to === 'CLOSED' ? 'primary' : 'secondary'}
          onClick={() => (x.reasonRequired || x.to === 'WAITING_FOR_REQUESTER' ? setPending(x) : tr.mutate({ to: x.to }))} loading={tr.isPending && tr.variables?.to === x.to}>{x.label}</Button>
      ))}
      <Modal open={!!pending} onClose={() => setPending(null)} title={pending?.label ?? ''}
        footer={<><Button variant="secondary" onClick={() => setPending(null)}>Cancel</Button><Button loading={tr.isPending} disabled={!!pending?.reasonRequired && reason.trim().length < 3} onClick={() => pending && tr.mutate({ to: pending.to, reason })}>{pending?.label}</Button></>}>
        <Field id="reason" label={pending?.to === 'RESOLVED' ? 'Resolution note' : pending?.reasonRequired ? 'Reason' : 'Note (optional)'} hint={pending?.reasonRequired ? 'Required, at least 3 characters.' : undefined}>
          <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Modal>
      {assignOpen && <AssignmentDialog t={t} onClose={() => setAssignOpen(false)} onDone={onDone} />}
      {triageOpen && <TriageDialog t={t} onClose={() => setTriageOpen(false)} onDone={onDone} />}
    </div>
  )
}

function AssignmentDialog({ t, onClose, onDone }: { t: TicketDetail; onClose: () => void; onDone: () => void }) {
  const { base, orgId } = useOrg()
  const depts = useQuery({ queryKey: [orgId, 'departments'], queryFn: () => api.get<Department[]>(`${base}/departments`) })
  const agents = (depts.data?.find((d) => d.id === t.department?.id)?.members ?? []).filter((m) => m.role === 'AGENT' && m.active)
  const [who, setWho] = useState('')
  const [reason, setReason] = useState('')
  const m = useAction(() => api.post(`${base}/tickets/${t.id}/assign`, { assigneeMembershipId: who, reason, version: t.version }), () => { onClose(); onDone() }, 'Ticket assigned')
  return (
    <Modal open onClose={onClose} title={`Assign ${t.reference}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!who || reason.trim().length < 3} onClick={() => m.mutate(undefined)}>Assign</Button></>}>
      <Field id="agent" label={`Agent in ${t.department?.name}`} hint="Current active workload shown in brackets.">
        <Select id="agent" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Choose an agent…</option>
          {agents.sort((a, b) => a.activeTickets - b.activeTickets).map((a) => <option key={a.membershipId} value={a.membershipId} disabled={a.membershipId === t.assignee?.id}>{a.name} ({a.activeTickets} active){a.membershipId === t.assignee?.id ? ' — current' : ''}</option>)}
        </Select>
      </Field>
      {depts.isSuccess && agents.length === 0 && <p className="text-sm text-amber-700">This department has no active agents.</p>}
      <Field id="assign-reason" label="Reason"><Textarea id="assign-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Workload balancing" /></Field>
    </Modal>
  )
}

function TriageDialog({ t, onClose, onDone }: { t: TicketDetail; onClose: () => void; onDone: () => void }) {
  const { base, orgId } = useOrg()
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })
  const ai = t.aiPrediction
  const [cat, setCat] = useState(t.category?.id ?? ai?.predictedCategoryId ?? '')
  const [prio, setPrio] = useState<Priority>(t.priority)
  const [reason, setReason] = useState('')
  const canChangeCategory = t.status === 'OPEN' && t.approvals.length === 0
  const overriding = !!ai && !!((cat && ai.predictedCategoryId && cat !== ai.predictedCategoryId && cat !== t.category?.id) || (ai.predictedPriority && prio !== ai.predictedPriority && prio !== t.priority))
  const m = useAction(() => api.post(`${base}/tickets/${t.id}/triage`, { categoryId: canChangeCategory && cat && cat !== t.category?.id ? cat : undefined, priority: prio !== t.priority ? prio : undefined, reason: reason || undefined, version: t.version }), () => { onClose(); onDone() }, 'Triage saved')
  const nothing = (!canChangeCategory || !cat || cat === t.category?.id) && prio === t.priority
  return (
    <Modal open onClose={onClose} title="Triage ticket" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button>
      {nothing && t.triageStatus === 'NEEDS_REVIEW' && t.category && <Button loading={m.isPending} onClick={() => m.mutate(undefined)}>Confirm</Button>}
      <Button loading={m.isPending} disabled={nothing || (overriding && reason.trim().length < 3)} onClick={() => m.mutate(undefined)}>Save</Button></>}>
      {ai && ai.status !== 'FAILED' && <p className="rounded-lg bg-purple-50 p-2 text-xs text-purple-900">AI suggests <b>{cats.data?.find((c) => c.id === ai.predictedCategoryId)?.name ?? ai.predictedLabel ?? 'no category'}</b> ({pct(ai.categoryConfidence)}) and <b>{ai.predictedPriority}</b> priority ({pct(ai.priorityConfidence)}).</p>}
      <Field id="tri-cat" label="Category" hint={canChangeCategory ? 'Changing the category routes the ticket to that department.' : 'Category is fixed once routed; use reassignment instead.'}>
        <Select id="tri-cat" value={cat} disabled={!canChangeCategory} onChange={(e) => setCat(e.target.value)}><option value="">—</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.departmentName})</option>)}</Select>
      </Field>
      <Field id="tri-prio" label="Priority" hint="Deadlines are recalculated from the original creation time."><Select id="tri-prio" value={prio} onChange={(e) => setPrio(e.target.value as Priority)}>{PRIORITIES.map((x) => <option key={x}>{x}</option>)}</Select></Field>
      <Field id="tri-reason" label={overriding ? 'Reason for overriding the AI suggestion (required)' : 'Reason (optional)'}><Textarea id="tri-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  )
}

function ApprovalsPanel({ t, onDone }: { t: TicketDetail; onDone: () => void }) {
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED' | null>(null)
  return (
    <Card title="Approvals" actions={t.permissions.canDecideApprovalId && <div className="flex gap-2"><Button size="sm" variant="danger" onClick={() => setDecision('REJECTED')}>Reject</Button><Button size="sm" onClick={() => setDecision('APPROVED')}>Approve</Button></div>}>
      <ol className="space-y-3">
        {t.approvals.map((a) => (
          <li key={a.id} className="flex items-start gap-3">
            <span className={cx('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold', a.state === 'APPROVED' ? 'bg-emerald-600 text-white' : a.state === 'REJECTED' ? 'bg-rose-600 text-white' : a.state === 'CANCELLED' ? 'bg-slate-200 text-slate-500' : 'bg-violet-100 text-violet-800')} aria-hidden>{a.state === 'APPROVED' ? '✓' : a.state === 'REJECTED' ? '✕' : a.position}</span>
            <div className="text-sm">
              <div className="font-medium text-slate-900">{a.stepName} <span className="font-normal text-slate-500">· {roleLabel[a.approverRole]}{a.approverDepartmentName ? `, ${a.approverDepartmentName}` : ''}</span></div>
              <div className="text-slate-600">{humanize(a.state)}{a.decidedByName ? ` by ${a.decidedByName}` : ''}{a.decidedAt ? ` · ${fmtDateTime(a.decidedAt)}` : ''}</div>
              {a.reason && <div className="text-slate-500">“{a.reason}”</div>}
            </div>
          </li>
        ))}
      </ol>
      {decision && t.permissions.canDecideApprovalId && <ApprovalDialog ticketId={t.id} approvalId={t.permissions.canDecideApprovalId} version={t.version} decision={decision} onClose={() => setDecision(null)} onDone={onDone} />}
    </Card>
  )
}

export function ApprovalDialog({ ticketId, approvalId, version, decision, onClose, onDone }: { ticketId: string; approvalId: string; version: number; decision: 'APPROVED' | 'REJECTED'; onClose: () => void; onDone: () => void }) {
  const { base } = useOrg()
  const [reason, setReason] = useState('')
  // No optimistic update: success is shown only after the server confirms.
  const m = useAction(() => api.post(`${base}/tickets/${ticketId}/approvals/${approvalId}/decision`, { decision, reason: reason || undefined, version }), () => { onClose(); onDone() }, decision === 'APPROVED' ? 'Approved' : 'Rejected')
  return (
    <Modal open onClose={onClose} title={decision === 'APPROVED' ? 'Approve request' : 'Reject request'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={decision === 'REJECTED' ? 'danger' : 'primary'} loading={m.isPending} disabled={decision === 'REJECTED' && reason.trim().length < 3} onClick={() => m.mutate(undefined)}>{decision === 'APPROVED' ? 'Approve' : 'Reject'}</Button></>}>
      <Field id="appr-reason" label={decision === 'REJECTED' ? 'Reason (required)' : 'Comment (optional)'}><Textarea id="appr-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  )
}

function AiSuggestionPanel({ t, onDone }: { t: TicketDetail; onDone: () => void }) {
  const { base, orgId } = useOrg()
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })
  const ai = t.aiPrediction
  const accept = useAction(() => api.post(`${base}/tickets/${t.id}/triage`, { categoryId: ai?.predictedCategoryId ?? undefined, priority: ai?.predictedPriority && ai.predictedPriority !== t.priority ? ai.predictedPriority : undefined, version: t.version }), onDone, 'Suggestion accepted')
  return (
    <Card title={<span className="flex items-center gap-1.5"><span aria-hidden>✨</span>AI triage</span>} actions={ai && <span className="text-[11px] text-slate-400" title={ai.modelVersion}>local model</span>}>
      {!ai ? (t.triageStatus === 'PENDING' ? <p className="text-sm text-slate-500">Analysing ticket…</p> : <p className="text-sm text-slate-500">No prediction recorded.</p>) : ai.status === 'FAILED' ? (
        <p className="text-sm text-amber-800">The classifier was unavailable ({ai.error}). Please triage manually.</p>
      ) : (
        <div className="space-y-2 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Category</span><span className="font-medium">{cats.data?.find((c) => c.id === ai.predictedCategoryId)?.name ?? (ai.predictedLabel ? humanize(ai.predictedLabel) : 'Out of scope')}</span></div>
          <Meter value={ai.categoryConfidence} />
          <div className="flex justify-between"><span className="text-slate-500">Priority</span>{ai.predictedPriority && <PriorityBadge priority={ai.predictedPriority} />}</div>
          <Meter value={ai.priorityConfidence} />
          {ai.rationale && <p className="text-xs text-slate-500">{ai.rationale}</p>}
          <p className="text-xs text-slate-500">Outcome: <b>{humanize(ai.status)}</b>{ai.overrideReason ? ` — “${ai.overrideReason}”` : ''}. Confidence is a calibrated model score, not a guarantee.</p>
          {t.permissions.canManage && t.triageStatus === 'NEEDS_REVIEW' && ai.predictedCategoryId && t.status === 'OPEN' && <Button size="sm" loading={accept.isPending} onClick={() => accept.mutate(undefined)}>Accept suggestion</Button>}
        </div>
      )}
    </Card>
  )
}
const Meter = ({ value }: { value: number | null }) => (
  <div className="flex items-center gap-2" aria-label={`Confidence ${pct(value)}`}><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-purple-500" style={{ width: `${Math.round((value ?? 0) * 100)}%` }} /></div><span className="w-12 text-right text-xs tabular-nums text-slate-500">{pct(value)}</span></div>
)

function Timeline({ items, ticketId }: { items: HistoryItem[]; ticketId: string }) {
  const { base } = useOrg()
  if (items.length === 0) return <p className="text-sm text-slate-500">No activity yet.</p>
  return (
    <ol className="space-y-3">
      {items.map((h) => h.kind === 'comment' ? (
        <li key={h.id} className={cx('rounded-lg p-3 text-sm ring-1', h.visibility === 'INTERNAL' ? 'bg-amber-50 ring-amber-200' : h.byRequester ? 'bg-slate-50 ring-slate-200' : 'bg-white ring-slate-200')}>
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-medium text-slate-800">{h.actorName}</span><span>{h.byRequester ? 'Requester' : roleLabel[h.actorRole]}</span>
            {h.visibility === 'INTERNAL' && <Badge className="bg-amber-100 text-amber-900 ring-amber-300">🔒 Internal note</Badge>}
            <span className="ml-auto">{fmtDateTime(h.createdAt)}</span>
          </div>
          <p className="whitespace-pre-wrap break-words text-slate-800">{h.body}</p>
          {h.attachments.length > 0 && <ul className="mt-2 flex flex-wrap gap-2">{h.attachments.map((a) => <li key={a.id}><button className="text-xs text-brand-700 hover:underline" onClick={() => api.download(`${base}/tickets/${ticketId}/attachments/${a.id}`, a.originalName)}>📎 {a.originalName}</button></li>)}</ul>}
        </li>
      ) : (
        <li key={h.id} className="flex gap-2 text-xs text-slate-500">
          <span aria-hidden className="mt-0.5">•</span>
          <span><span className="text-slate-700">{eventText(h)}</span>{h.actorName ? ` · ${h.actorName}` : ''} · {fmtDateTime(h.createdAt)}{h.visibility === 'INTERNAL' && <span className="ml-1 text-amber-700">(staff only)</span>}</span>
        </li>
      ))}
    </ol>
  )
}

function eventText(e: Extract<HistoryItem, { kind: 'event' }>): string {
  const d = e.data as Record<string, any>
  switch (e.type) {
    case 'CREATED': return 'Ticket submitted'
    case 'ASSIGNED': return d.automatic ? `Automatically assigned (agent workload ${d.workload})` : 'Assigned by a manager'
    case 'REASSIGNED': return 'Reassigned'
    case 'ASSIGNMENT_REASON': return `Assignment reason: ${d.reason}`
    case 'ASSIGNMENT_PENDING': return 'Waiting in queue: no eligible agent'
    case 'STATUS_CHANGED': return `Status ${humanize(d.from)} → ${humanize(d.to)}${d.reason ? `: “${d.reason}”` : ''}`
    case 'REOPENED': return `Reopened: “${d.reason}”`
    case 'APPROVAL_STARTED': return `Approval workflow started (${(d.steps ?? []).join(' → ')})`
    case 'APPROVAL_APPROVED': return `Approved: ${d.step}${d.reason ? ` — “${d.reason}”` : ''}`
    case 'APPROVAL_REJECTED': return `Rejected: ${d.step} — “${d.reason}”`
    case 'APPROVAL_COMPLETED': return 'All approvals complete'
    case 'TRIAGED': return `Triaged (priority ${d.priority})`
    case 'AI_SUGGESTION': return d.stale ? 'AI suggestion arrived after a change (advisory only)' : `AI suggested ${d.category ?? d.label ?? 'no category'} / ${d.priority} (${pct(d.categoryConfidence)})`
    case 'AI_TRIAGE_FAILED': return `AI triage failed (${d.error}); manual triage needed`
    case 'SLA_BREACHED': return `SLA ${d.breachType === 'FIRST_RESPONSE' ? 'first response' : 'resolution'} target missed (escalation level ${d.level})`
    case 'FEEDBACK': return `Requester rated ${d.rating}/5`
    default: return humanize(e.type)
  }
}

function Composer({ t, onDone }: { t: TicketDetail; onDone: () => void }) {
  const { base } = useOrg()
  const toast = useToast()
  const [body, setBody] = useState('')
  const [internal, setInternal] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const m = useMutation({
    mutationFn: async () => {
      const c = await api.post<{ id: string }>(`${base}/tickets/${t.id}/comments`, { body, visibility: internal ? 'INTERNAL' : 'PUBLIC' })
      if (files.length) { const fd = new FormData(); files.forEach((f) => fd.append('files', f)); fd.append('commentId', c.id); await api.upload(`${base}/tickets/${t.id}/attachments`, fd) }
    },
    onSuccess: () => { setBody(''); setFiles([]); onDone(); toast('success', internal ? 'Internal note added' : 'Reply sent') },
    onError: (e) => toast('error', (e as Error).message),
  })
  const fileErr = validateFiles(files)
  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <label htmlFor="reply" className="sr-only">Reply</label>
      <Textarea id="reply" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={internal ? 'Internal note (visible to staff only)…' : 'Write a reply…'} className={internal ? 'bg-amber-50' : ''} />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {t.permissions.canAddInternalNote && <label className="flex items-center gap-1.5 text-sm text-slate-700"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} className="accent-amber-600" />Internal note</label>}
        <label className="cursor-pointer text-sm text-brand-700 hover:underline">📎 Attach<input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt" className="sr-only" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></label>
        {files.length > 0 && <span className="text-xs text-slate-500">{files.map((f) => f.name).join(', ')}</span>}
        {fileErr && <span className="text-xs text-rose-700">{fileErr}</span>}
        <Button className="ml-auto" disabled={!body.trim() || !!fileErr} loading={m.isPending} onClick={() => m.mutate()}>{internal ? 'Add note' : 'Send reply'}</Button>
      </div>
    </div>
  )
}

function AttachmentList({ ticketId, items }: { ticketId: string; items: Attachment[] }) {
  const { base } = useOrg()
  const toast = useToast()
  return (
    <Card title={`Attachments (${items.length})`}>
      {items.length === 0 ? <p className="text-sm text-slate-500">No files.</p> : (
        <ul className="space-y-2">{items.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
            <button className="truncate text-left text-brand-700 hover:underline" onClick={() => api.download(`${base}/tickets/${ticketId}/attachments/${a.id}`, a.originalName).catch((e) => toast('error', e.message))}>📎 {a.originalName}</button>
            <span className="shrink-0 text-xs text-slate-500">{fileSize(a.sizeBytes)}{a.visibility === 'INTERNAL' ? ' · 🔒' : ''}</span>
          </li>))}
        </ul>
      )}
    </Card>
  )
}

function RatingForm({ ticketId, onDone }: { ticketId: string; onDone: () => void }) {
  const { base } = useOrg()
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const m = useAction(() => api.post(`${base}/tickets/${ticketId}/feedback`, { rating, comment: comment || undefined }), onDone, 'Thanks for your feedback')
  return (
    <Card title="How did we do?">
      <fieldset><legend className="sr-only">Rating</legend>
        <div className="flex gap-1" role="radiogroup">
          {[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRating(n)} className={cx('text-3xl leading-none', n <= rating ? 'text-amber-500' : 'text-slate-300 hover:text-amber-300')}>★</button>)}
        </div>
      </fieldset>
      <Textarea className="mt-3" aria-label="Comment" placeholder="Optional comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
      <Button className="mt-2" disabled={!rating} loading={m.isPending} onClick={() => m.mutate(undefined)}>Submit rating</Button>
    </Card>
  )
}
