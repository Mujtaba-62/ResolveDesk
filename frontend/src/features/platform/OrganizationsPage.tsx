import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { OrgSummary } from '../../api/types'
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingSkeleton, Modal, useToast } from '../../components/ui'
import { useAuth } from '../auth/AuthContext'
import { fmtDate } from '../../lib/format'

export const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/** Platform admin view: organization metadata only, never complaint content. */
export function OrganizationsPage() {
  const { user, logout, reloadMe } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: ['platform', 'orgs'], queryFn: () => api.get<OrgSummary[]>('/organizations') })
  const [form, setForm] = useState<{ name: string; slug: string; adminEmail: string } | null>(null)
  const create = useMutation({
    mutationFn: () => api.post('/organizations', { name: form!.name.trim(), slug: form!.slug, adminEmail: form!.adminEmail.trim() || undefined }),
    onSuccess: async () => { toast('success', 'Organization created with default SLA policies'); setForm(null); await qc.invalidateQueries({ queryKey: ['platform'] }); await reloadMe() },
    onError: (e: Error) => toast('error', e.message),
  })
  const [edit, setEdit] = useState<{ id: string; name: string; slug: string } | null>(null)
  const [toggle, setToggle] = useState<OrgSummary | null>(null)
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ['platform'] }); await reloadMe() }
  const save = useMutation({
    mutationFn: () => api.patch(`/platform/organizations/${edit!.id}`, { name: edit!.name.trim(), slug: edit!.slug }),
    onSuccess: async () => { toast('success', 'Organization updated'); setEdit(null); await refresh() },
    onError: (e: Error) => toast('error', e.message),
  })
  const setActive = useMutation({
    mutationFn: (o: OrgSummary) => api.patch(`/platform/organizations/${o.id}`, { isActive: !o.isActive }),
    onSuccess: async (_d, o) => { toast('success', o.isActive ? `${o.name} deactivated. Its data is kept and it can be reactivated.` : `${o.name} reactivated`); setToggle(null); await refresh() },
    onError: (e: Error) => toast('error', e.message),
  })
  const editValid = edit && edit.name.trim().length >= 2 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(edit.slug)
  const valid = form && form.name.trim().length >= 2 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(form.slug) && (!form.adminEmail || /^\S+@\S+\.\S+$/.test(form.adminEmail))
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
        <div className="font-semibold text-slate-900">ResolveDesk <span className="font-normal text-slate-500">· Platform administration</span></div>
        <div className="flex items-center gap-3 text-sm">{user?.memberships.length ? <Link className="text-brand-700 hover:underline" to="/select-organization">My organizations</Link> : null}<span className="text-slate-500">{user?.email}</span><Button size="sm" variant="ghost" onClick={() => logout()}>Sign out</Button></div>
      </header>
      <main className="mx-auto max-w-5xl p-6">
        <div className="mb-4 flex items-center justify-between"><div><h1 className="text-xl font-semibold text-slate-900">Organizations</h1><p className="text-sm text-slate-500">Platform admins see organization metadata only. Ticket content stays private to each organization.</p></div>
          <Button onClick={() => setForm({ name: '', slug: '', adminEmail: '' })}>New organization</Button></div>
        {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} retry={q.refetch} /> : q.data!.length === 0 ? <EmptyState title="No organizations yet" /> : (
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Slug</th><th className="px-4 py-2">Members</th><th className="px-4 py-2">Departments</th><th className="px-4 py-2">Created</th><th className="px-4 py-2">Status</th><th className="px-4 py-2"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {q.data!.map((o) => (
                  <tr key={o.id}><td className="px-4 py-2 font-medium">{o.name}</td><td className="px-4 py-2 font-mono text-xs">{o.slug}</td><td className="px-4 py-2">{o.memberCount ?? '—'}</td><td className="px-4 py-2">{o.departmentCount ?? '—'}</td><td className="px-4 py-2">{fmtDate(o.createdAt)}</td>
                    <td className="px-4 py-2">{o.isActive ? <Badge className="bg-emerald-50 text-emerald-800 ring-emerald-200">Active</Badge> : <Badge className="bg-slate-100 text-slate-600 ring-slate-200">Inactive</Badge>}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right"><Button size="sm" variant="ghost" onClick={() => setEdit({ id: o.id, name: o.name, slug: o.slug })}>Edit</Button><Button size="sm" variant="ghost" onClick={() => setToggle(o)}>{o.isActive ? 'Deactivate' : 'Reactivate'}</Button></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      <Modal open={!!form} onClose={() => setForm(null)} title="New organization"
        footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>Create</Button></>}>
        {form && <div className="space-y-3">
          <Field id="o-name" label="Name"><Input id="o-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value, slug: form.slug === slugify(form.name) ? slugify(e.target.value) : form.slug })} /></Field>
          <Field id="o-slug" label="Slug" hint="Lowercase letters, numbers and hyphens."><Input id="o-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} /></Field>
          <Field id="o-admin" label="First org admin (optional)" hint="Email of an existing registered user."><Input id="o-admin" type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit organization"
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button disabled={!editValid} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        {edit && <div className="space-y-3">
          <Field id="e-name" label="Name"><Input id="e-name" value={edit.name} maxLength={120} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field id="e-slug" label="Slug" hint="Used as the organization code when people sign up."><Input id="e-slug" value={edit.slug} maxLength={60} onChange={(e) => setEdit({ ...edit, slug: e.target.value })} /></Field>
        </div>}
      </Modal>
      <ConfirmDialog open={!!toggle} onClose={() => setToggle(null)} loading={setActive.isPending} danger={toggle?.isActive}
        title={toggle?.isActive ? `Deactivate ${toggle?.name}?` : `Reactivate ${toggle?.name}?`}
        confirmLabel={toggle?.isActive ? 'Deactivate' : 'Reactivate'}
        onConfirm={() => toggle && setActive.mutate(toggle)}
        body={toggle?.isActive
          ? <>Members will no longer be able to open this organization, and it is hidden from sign-up. Tickets, files and the audit trail are kept, and you can reactivate it at any time. Organizations are never permanently deleted, because the audit trail must stay intact.</>
          : <>Members regain access with their previous roles.</>} />
    </div>
  )
}
