import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import type { Category, Department, MembershipRow } from '../../api/types'
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingSkeleton, Modal, Select, Textarea, useToast } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { roleLabel } from '../../lib/format'

export const AI_LABELS = ['IT', 'FACILITIES', 'FINANCE', 'HR', 'ADMINISTRATION', 'SECURITY'] as const

export function DepartmentsPage() {
  const { base, orgId, role } = useOrg()
  const isAdmin = role === 'ORG_ADMIN'
  const qc = useQueryClient()
  const toast = useToast()
  const depts = useQuery({ queryKey: [orgId, 'departments'], queryFn: () => api.get<Department[]>(`${base}/departments`) })
  const cats = useQuery({ queryKey: [orgId, 'categories', 'all'], queryFn: () => api.get<Category[]>(`${base}/categories`, { includeInactive: isAdmin }) })
  const members = useQuery({ queryKey: [orgId, 'memberships'], queryFn: () => api.get<MembershipRow[]>(`${base}/memberships`), enabled: isAdmin })
  const refresh = () => { qc.invalidateQueries({ queryKey: [orgId, 'departments'] }); qc.invalidateQueries({ queryKey: [orgId, 'categories'] }); qc.invalidateQueries({ queryKey: [orgId, 'memberships'] }) }
  const onError = (e: Error) => toast('error', e.message)

  const [deptForm, setDeptForm] = useState<{ id?: string; name: string; description: string } | null>(null)
  const saveDept = useMutation({
    mutationFn: (d: { id?: string; name: string; description: string }) => d.id ? api.patch(`${base}/departments/${d.id}`, { name: d.name, description: d.description }) : api.post(`${base}/departments`, { name: d.name, description: d.description || undefined }),
    onSuccess: () => { toast('success', 'Department saved'); setDeptForm(null); refresh() }, onError,
  })
  const toggleDept = useMutation({ mutationFn: (d: Department) => api.patch(`${base}/departments/${d.id}`, { active: !d.active }), onSuccess: refresh, onError })
  const [addTo, setAddTo] = useState<Department | null>(null)
  const [addMid, setAddMid] = useState('')
  const addMember = useMutation({ mutationFn: () => api.post(`${base}/departments/${addTo!.id}/members/${addMid}`), onSuccess: () => { toast('success', 'Staff member added'); setAddTo(null); setAddMid(''); refresh() }, onError })
  const removeMember = useMutation({ mutationFn: ({ d, m }: { d: string; m: string }) => api.del(`${base}/departments/${d}/members/${m}`), onSuccess: refresh, onError })

  const [catForm, setCatForm] = useState<{ id?: string; name: string; departmentId: string; aiLabel: string } | null>(null)
  const saveCat = useMutation({
    mutationFn: (c: { id?: string; name: string; departmentId: string; aiLabel: string }) => {
      const body = { name: c.name, departmentId: c.departmentId, aiLabel: c.aiLabel || (c.id ? null : undefined) }
      return c.id ? api.patch(`${base}/categories/${c.id}`, body) : api.post(`${base}/categories`, body)
    },
    onSuccess: () => { toast('success', 'Category saved'); setCatForm(null); refresh() }, onError,
  })
  const toggleCat = useMutation({ mutationFn: (c: Category) => api.patch(`${base}/categories/${c.id}`, { active: !c.active }), onSuccess: refresh, onError })

  if (depts.isLoading) return <LoadingSkeleton />
  if (depts.isError) return <ErrorState error={depts.error} retry={depts.refetch} />
  const staff = (members.data ?? []).filter((m) => m.active && m.role !== 'REQUESTER')

  return (
    <>
      <PageHeader title="Departments & categories" subtitle={isAdmin ? 'Manage departments, staff and the categories requesters choose from.' : 'Departments you manage.'}
        actions={isAdmin && <Button onClick={() => setDeptForm({ name: '', description: '' })}>New department</Button>} />
      {depts.data!.length === 0 ? <EmptyState title="No departments yet" /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {depts.data!.map((d) => (
            <Card key={d.id} title={<span className="flex items-center gap-2">{d.name}{!d.active && <Badge className="bg-slate-100 text-slate-600 ring-slate-200">Inactive</Badge>}</span>}
              actions={isAdmin && <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setDeptForm({ id: d.id, name: d.name, description: d.description ?? '' })}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => toggleDept.mutate(d)}>{d.active ? 'Deactivate' : 'Activate'}</Button>
              </div>}>
              {d.description && <p className="mb-3 text-sm text-slate-600">{d.description}</p>}
              <p className="mb-2 text-xs text-slate-500">{d.openTickets} open tickets</p>
              <ul className="divide-y divide-slate-100 text-sm">
                {d.members.length === 0 && <li className="py-2 text-slate-500">No staff assigned. Tickets routed here stay unassigned.</li>}
                {d.members.map((m) => (
                  <li key={m.membershipId} className="flex items-center justify-between gap-2 py-2">
                    <div><div className="font-medium text-slate-800">{m.name}{!m.active && <span className="ml-1 text-xs text-slate-400">(inactive)</span>}</div><div className="text-xs text-slate-500">{roleLabel[m.role]} · {m.activeTickets} active</div></div>
                    {isAdmin && <Button size="sm" variant="ghost" onClick={() => removeMember.mutate({ d: d.id, m: m.membershipId })} aria-label={`Remove ${m.name} from ${d.name}`}>Remove</Button>}
                  </li>
                ))}
              </ul>
              {isAdmin && <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAddTo(d)}>Add staff</Button>}
            </Card>
          ))}
        </div>
      )}

      <div className="mt-8"><PageHeader title="Categories" subtitle="The AI label maps a category to a model class. Categories without a label are never auto-routed." actions={isAdmin && <Button variant="secondary" onClick={() => setCatForm({ name: '', departmentId: depts.data![0]?.id ?? '', aiLabel: '' })}>New category</Button>} /></div>
      {cats.isLoading ? <LoadingSkeleton /> : cats.isError ? <ErrorState error={cats.error} /> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Department</th><th className="px-4 py-2">AI label</th><th className="px-4 py-2">Status</th>{isAdmin && <th className="px-4 py-2" />}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {cats.data!.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2 font-medium">{c.name}</td><td className="px-4 py-2">{c.departmentName}</td>
                  <td className="px-4 py-2">{c.aiLabel ? <Badge className="bg-violet-50 text-violet-800 ring-violet-200">{c.aiLabel}</Badge> : <span className="text-slate-400">None</span>}</td>
                  <td className="px-4 py-2">{c.active ? 'Active' : 'Inactive'}</td>
                  {isAdmin && <td className="whitespace-nowrap px-4 py-2 text-right"><Button size="sm" variant="ghost" onClick={() => setCatForm({ id: c.id, name: c.name, departmentId: c.departmentId, aiLabel: c.aiLabel ?? '' })}>Edit</Button><Button size="sm" variant="ghost" onClick={() => toggleCat.mutate(c)}>{c.active ? 'Deactivate' : 'Activate'}</Button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!deptForm} onClose={() => setDeptForm(null)} title={deptForm?.id ? 'Edit department' : 'New department'}
        footer={<><Button variant="secondary" onClick={() => setDeptForm(null)}>Cancel</Button><Button loading={saveDept.isPending} disabled={(deptForm?.name.trim().length ?? 0) < 2} onClick={() => saveDept.mutate(deptForm!)}>Save</Button></>}>
        {deptForm && <div className="space-y-3">
          <Field id="d-name" label="Name"><Input id="d-name" value={deptForm.name} maxLength={100} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} /></Field>
          <Field id="d-desc" label="Description"><Textarea id="d-desc" value={deptForm.description} maxLength={500} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal open={!!addTo} onClose={() => setAddTo(null)} title={`Add staff to ${addTo?.name ?? ''}`}
        footer={<><Button variant="secondary" onClick={() => setAddTo(null)}>Cancel</Button><Button disabled={!addMid} loading={addMember.isPending} onClick={() => addMember.mutate()}>Add</Button></>}>
        <Field id="add-mid" label="Staff member" hint="Only agents, department managers and org admins can join a department.">
          <Select id="add-mid" value={addMid} onChange={(e) => setAddMid(e.target.value)}>
            <option value="">Choose…</option>
            {staff.filter((m) => !addTo?.members.some((x) => x.membershipId === m.id)).map((m) => <option key={m.id} value={m.id}>{m.name} ({roleLabel[m.role]})</option>)}
          </Select>
        </Field>
      </Modal>
      <Modal open={!!catForm} onClose={() => setCatForm(null)} title={catForm?.id ? 'Edit category' : 'New category'}
        footer={<><Button variant="secondary" onClick={() => setCatForm(null)}>Cancel</Button><Button loading={saveCat.isPending} disabled={(catForm?.name.trim().length ?? 0) < 2 || !catForm?.departmentId} onClick={() => saveCat.mutate(catForm!)}>Save</Button></>}>
        {catForm && <div className="space-y-3">
          <Field id="c-name" label="Name"><Input id="c-name" value={catForm.name} maxLength={100} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} /></Field>
          <Field id="c-dept" label="Department"><Select id="c-dept" value={catForm.departmentId} onChange={(e) => setCatForm({ ...catForm, departmentId: e.target.value })}>{depts.data!.filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></Field>
          <Field id="c-ai" label="AI label"><Select id="c-ai" value={catForm.aiLabel} onChange={(e) => setCatForm({ ...catForm, aiLabel: e.target.value })}><option value="">None (manual triage)</option>{AI_LABELS.map((l) => <option key={l}>{l}</option>)}</Select></Field>
        </div>}
      </Modal>
    </>
  )
}
