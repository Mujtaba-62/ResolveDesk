import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import type { MembershipRow, Role } from '../../api/types'
import { ROLES } from '../../api/types'
import { Badge, Button, EmptyState, ErrorState, Field, Input, LoadingSkeleton, Modal, Select, useToast } from '../../components/ui'
import { useAuth } from '../auth/AuthContext'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { roleLabel } from '../../lib/format'

export function UsersPage() {
  const { base, orgId, role } = useOrg()
  const { user } = useAuth()
  const isAdmin = role === 'ORG_ADMIN'
  const qc = useQueryClient()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const q = useQuery({ queryKey: [orgId, 'memberships'], queryFn: () => api.get<MembershipRow[]>(`${base}/memberships`) })
  const refresh = () => qc.invalidateQueries({ queryKey: [orgId, 'memberships'] })
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: { role?: Role; active?: boolean } }) => api.patch(`${base}/memberships/${id}`, body), onSuccess: () => { toast('success', 'Membership updated'); refresh() }, onError: (e: Error) => toast('error', e.message) })
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<{ email: string; role: Role }>({ email: '', role: 'REQUESTER' })
  const add = useMutation({ mutationFn: () => api.post(`${base}/memberships`, form), onSuccess: () => { toast('success', 'Member added'); setAdding(false); setForm({ email: '', role: 'REQUESTER' }); refresh() }, onError: (e: Error) => toast('error', e.message) })

  const rows = (q.data ?? []).filter((m) => !search || `${m.name} ${m.email}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <PageHeader title="Members" subtitle="People in this organization and their roles." actions={isAdmin && <Button onClick={() => setAdding(true)}>Add member</Button>} />
      <div className="mb-3 max-w-sm"><Input aria-label="Search members" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : rows.length === 0 ? <EmptyState title="No members found" /> : (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Role</th><th className="px-4 py-2">Departments</th><th className="px-4 py-2">Active tickets</th><th className="px-4 py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((m) => {
                const self = m.userId === user?.id
                return (
                  <tr key={m.id}>
                    <td className="px-4 py-2"><div className="font-medium text-slate-900">{m.name}{self && <span className="ml-1 text-xs text-slate-400">(you)</span>}</div><div className="text-xs text-slate-500">{m.email}</div></td>
                    <td className="px-4 py-2">{isAdmin ? (
                      <Select aria-label={`Role for ${m.name}`} value={m.role} className="w-44" disabled={update.isPending} onChange={(e) => update.mutate({ id: m.id, body: { role: e.target.value as Role } })}>{ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</Select>
                    ) : roleLabel[m.role]}</td>
                    <td className="px-4 py-2 text-slate-600">{m.departments.map((d) => d.name).join(', ') || '—'}</td>
                    <td className="px-4 py-2">{m.activeTickets}</td>
                    <td className="px-4 py-2">
                      {m.active ? <Badge className="bg-emerald-50 text-emerald-800 ring-emerald-200">Active</Badge> : <Badge className="bg-slate-100 text-slate-600 ring-slate-200">Deactivated</Badge>}
                      {isAdmin && !self && <Button size="sm" variant="ghost" className="ml-2" onClick={() => update.mutate({ id: m.id, body: { active: !m.active } })}>{m.active ? 'Deactivate' : 'Reactivate'}</Button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="Add member"
        footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button loading={add.isPending} disabled={!/^\S+@\S+\.\S+$/.test(form.email)} onClick={() => add.mutate()}>Add</Button></>}>
        <div className="space-y-3">
          <Field id="m-email" label="Email" hint="The person must already have a ResolveDesk account."><Input id="m-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field id="m-role" label="Role"><Select id="m-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}</Select></Field>
        </div>
      </Modal>
    </>
  )
}
