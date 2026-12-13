import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import type { Category, Department, TicketType, Workflow, WorkflowStep } from '../../api/types'
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingSkeleton, Modal, Select, useToast } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDateTime, humanize, roleLabel } from '../../lib/format'

interface Draft { id?: string; name: string; ticketType: TicketType; categoryId: string; steps: WorkflowStep[] }
const blankStep = (): WorkflowStep => ({ name: '', approverRole: 'DEPT_MANAGER', approverDepartmentId: null })

export function WorkflowsPage() {
  const { base, orgId, role } = useOrg()
  const isAdmin = role === 'ORG_ADMIN'
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: [orgId, 'workflows'], queryFn: () => api.get<Workflow[]>(`${base}/workflows`) })
  const depts = useQuery({ queryKey: [orgId, 'departments'], queryFn: () => api.get<Department[]>(`${base}/departments`) })
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })
  const refresh = () => qc.invalidateQueries({ queryKey: [orgId, 'workflows'] })
  const onError = (e: Error) => toast('error', e.message)
  const [draft, setDraft] = useState<Draft | null>(null)

  const clean = (steps: WorkflowStep[]) => steps.map((s) => ({ name: s.name.trim(), approverRole: s.approverRole, approverDepartmentId: s.approverDepartmentId || null }))
  const save = useMutation({
    mutationFn: (d: Draft) => d.id
      ? api.put(`${base}/workflows/${d.id}/draft`, { name: d.name.trim(), steps: clean(d.steps) })
      : api.post(`${base}/workflows`, { name: d.name.trim(), ticketType: d.ticketType, categoryId: d.categoryId || null, steps: clean(d.steps) }),
    onSuccess: () => { toast('success', 'Draft saved. Publish it to use it for new tickets.'); setDraft(null); refresh() }, onError,
  })
  const publish = useMutation({ mutationFn: (id: string) => api.post(`${base}/workflows/${id}/publish`), onSuccess: () => { toast('success', 'Published a new version. Existing tickets keep their version.'); refresh() }, onError })
  const setActive = useMutation({ mutationFn: (w: Workflow) => api.patch(`${base}/workflows/${w.id}`, { active: !w.active }), onSuccess: refresh, onError })

  const valid = draft && draft.name.trim().length >= 2 && draft.steps.length > 0 && draft.steps.every((s) => s.name.trim().length >= 2 && (s.approverRole !== 'DEPT_MANAGER' || s.approverDepartmentId))
  const updStep = (i: number, p: Partial<WorkflowStep>) => setDraft((d) => d && { ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) })
  const move = (i: number, dir: -1 | 1) => setDraft((d) => {
    if (!d) return d
    const s = [...d.steps]; const j = i + dir
    if (j < 0 || j >= s.length) return d
    ;[s[i], s[j]] = [s[j], s[i]]
    return { ...d, steps: s }
  })

  return (
    <>
      <PageHeader title="Approval workflows" subtitle="Service requests matching a workflow need sequential approvals before work starts. A category-specific workflow wins over a type-wide one."
        actions={isAdmin && <Button onClick={() => setDraft({ name: '', ticketType: 'SERVICE_REQUEST', categoryId: '', steps: [blankStep()] })}>New workflow</Button>} />
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : q.data!.length === 0 ? <EmptyState title="No workflows yet" body="Service requests are routed straight to their department." /> : (
        <div className="space-y-4">
          {q.data!.map((w) => {
            const latest = w.versions[0]
            const dirty = !latest || JSON.stringify(clean(w.draftSteps)) !== JSON.stringify(clean(latest.steps))
            return (
              <Card key={w.id} title={<span className="flex flex-wrap items-center gap-2">{w.name}
                {w.active ? <Badge className="bg-emerald-50 text-emerald-800 ring-emerald-200">Active</Badge> : <Badge className="bg-slate-100 text-slate-600 ring-slate-200">Inactive</Badge>}
                {latest ? <Badge className="bg-slate-100 text-slate-700 ring-slate-200">v{latest.version}</Badge> : <Badge className="bg-amber-50 text-amber-800 ring-amber-200">Unpublished</Badge>}
                {latest && dirty && <Badge className="bg-amber-50 text-amber-800 ring-amber-200">Draft changes</Badge>}</span>}
                actions={isAdmin && <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setDraft({ id: w.id, name: w.name, ticketType: w.ticketType, categoryId: w.categoryId ?? '', steps: w.draftSteps.map((s) => ({ ...s })) })}>Edit draft</Button>
                  <Button size="sm" variant="secondary" disabled={!dirty} loading={publish.isPending && publish.variables === w.id} onClick={() => publish.mutate(w.id)}>Publish</Button>
                  <Button size="sm" variant="ghost" onClick={() => setActive.mutate(w)}>{w.active ? 'Deactivate' : 'Activate'}</Button>
                </div>}>
                <p className="mb-3 text-sm text-slate-600">{humanize(w.ticketType)} · {w.categoryName ? `Category: ${w.categoryName}` : 'All categories (fallback)'}</p>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Draft steps</h4>
                    <StepList steps={w.draftSteps} depts={depts.data ?? []} />
                  </div>
                  <div>
                    <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Version history</h4>
                    {w.versions.length === 0 ? <p className="text-sm text-slate-500">Not published yet.</p> : (
                      <ul className="space-y-2 text-sm">
                        {w.versions.map((v) => (
                          <li key={v.id}><details><summary className="cursor-pointer text-slate-800">v{v.version} · {fmtDateTime(v.publishedAt)} · {v.steps.length} step{v.steps.length === 1 ? '' : 's'}</summary><div className="mt-1 pl-4"><StepList steps={v.steps} depts={depts.data ?? []} /></div></details></li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}
      <Modal open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit workflow draft' : 'New workflow'}
        footer={<><Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button><Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate(draft!)}>Save draft</Button></>}>
        {draft && <div className="space-y-3">
          <Field id="w-name" label="Name"><Input id="w-name" value={draft.name} maxLength={120} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
          {!draft.id && <div className="grid gap-3 sm:grid-cols-2">
            <Field id="w-type" label="Ticket type"><Select id="w-type" value={draft.ticketType} onChange={(e) => setDraft({ ...draft, ticketType: e.target.value as TicketType })}><option value="SERVICE_REQUEST">Service request</option><option value="COMPLAINT">Complaint</option></Select></Field>
            <Field id="w-cat" label="Category"><Select id="w-cat" value={draft.categoryId} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}><option value="">All categories (fallback)</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          </div>}
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">Approval steps (in order)</div>
            <ol className="space-y-2">
              {draft.steps.map((s, i) => (
                <li key={i} className="rounded-lg border border-slate-200 p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-500">Step {i + 1}
                    <span className="flex gap-1">
                      <Button size="sm" variant="ghost" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                      <Button size="sm" variant="ghost" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => move(i, 1)}>↓</Button>
                      <Button size="sm" variant="ghost" aria-label={`Remove step ${i + 1}`} disabled={draft.steps.length === 1} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })}>✕</Button>
                    </span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Input aria-label={`Step ${i + 1} name`} placeholder="Step name" value={s.name} maxLength={120} onChange={(e) => updStep(i, { name: e.target.value })} />
                    <Select aria-label={`Step ${i + 1} approver role`} value={s.approverRole} onChange={(e) => updStep(i, { approverRole: e.target.value as WorkflowStep['approverRole'], approverDepartmentId: e.target.value === 'ORG_ADMIN' ? null : s.approverDepartmentId })}>
                      <option value="DEPT_MANAGER">{roleLabel.DEPT_MANAGER}</option><option value="ORG_ADMIN">{roleLabel.ORG_ADMIN}</option>
                    </Select>
                    <Select aria-label={`Step ${i + 1} department`} value={s.approverDepartmentId ?? ''} disabled={s.approverRole === 'ORG_ADMIN'} onChange={(e) => updStep(i, { approverDepartmentId: e.target.value || null })}>
                      <option value="">{s.approverRole === 'ORG_ADMIN' ? 'Any org admin' : 'Choose department…'}</option>
                      {(depts.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </Select>
                  </div>
                </li>
              ))}
            </ol>
            <Button size="sm" variant="secondary" className="mt-2" disabled={draft.steps.length >= 10} onClick={() => setDraft({ ...draft, steps: [...draft.steps, blankStep()] })}>Add step</Button>
          </div>
        </div>}
      </Modal>
    </>
  )
}

function StepList({ steps, depts }: { steps: WorkflowStep[]; depts: Department[] }) {
  if (!steps.length) return <p className="text-sm text-slate-500">No steps.</p>
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
      {steps.map((s, i) => <li key={i}><span className="font-medium">{s.name}</span> · {roleLabel[s.approverRole]}{s.approverDepartmentId ? ` (${s.approverDepartmentName ?? depts.find((d) => d.id === s.approverDepartmentId)?.name ?? 'department'})` : ''}</li>)}
    </ol>
  )
}
