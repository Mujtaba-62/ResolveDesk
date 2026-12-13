import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../../api/client'
import { Button, Field, Select } from '../../components/ui'
import { AuthLayout } from '../../layouts/AuthLayout'
import { roleLabel } from '../../lib/format'
import { LAST_ORG_KEY, useAuth } from './AuthContext'
import { usePublicOrgs } from './authApi'

function JoinForm({ exclude }: { exclude: string[] }) {
  const orgs = usePublicOrgs()
  const { reloadMe } = useAuth()
  const nav = useNavigate()
  const [slug, setSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const options = (orgs.data ?? []).filter((o) => !exclude.includes(o.slug))
  const join = async () => {
    setBusy(true); setError(null)
    try {
      const r = await api.post<{ organization: { id: string } }>('/auth/join', { organizationSlug: slug })
      await reloadMe()
      sessionStorage.setItem(LAST_ORG_KEY, r.organization.id)
      nav(`/app/${r.organization.id}/dashboard`, { replace: true })
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not join') } finally { setBusy(false) }
  }
  if (orgs.isSuccess && options.length === 0) return null
  return (
    <div className="space-y-3">
      {error && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</div>}
      <Field id="join-org" label="Join an organization" hint="You join as a requester and can submit tickets right away.">
        <Select id="join-org" value={slug} onChange={(e) => setSlug(e.target.value)} disabled={orgs.isLoading}>
          <option value="">{orgs.isLoading ? 'Loading…' : 'Choose an organization'}</option>
          {options.map((o) => <option key={o.slug} value={o.slug}>{o.name}</option>)}
        </Select>
      </Field>
      <Button className="w-full" disabled={!slug} loading={busy} onClick={join}>Join</Button>
    </div>
  )
}

export function SelectOrganizationPage() {
  const { user, logout } = useAuth()
  const [showJoin, setShowJoin] = useState(false)
  if (!user) return <Navigate to="/login" replace />
  const none = user.memberships.length === 0
  return (
    <AuthLayout title={none ? 'Join your organization' : 'Choose an organization'} footer={<button className="text-slate-600 hover:underline" onClick={logout}>Sign out</button>}>
      {none ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Your account is ready. Pick the organization you want to contact.</p>
          <JoinForm exclude={[]} />
          {user.isPlatformAdmin && <Link className="block text-sm text-brand-700 hover:underline" to="/platform/organizations">Platform administration →</Link>}
        </div>
      ) : (
        <ul className="space-y-2">
          {user.memberships.map((m) => (
            <li key={m.id}>
              <Link to={`/app/${m.organization.id}/dashboard`} onClick={() => sessionStorage.setItem(LAST_ORG_KEY, m.organization.id)}
                className="flex items-center justify-between rounded-lg px-4 py-3 ring-1 ring-slate-200 hover:bg-brand-50 hover:ring-brand-500">
                <span className="font-medium text-slate-900">{m.organization.name}</span>
                <span className="text-xs text-slate-500">{roleLabel[m.role]}</span>
              </Link>
            </li>
          ))}
          <li className="pt-2">{showJoin ? <JoinForm exclude={user.memberships.map((m) => m.organization.slug)} /> : <button className="text-sm text-brand-700 hover:underline" onClick={() => setShowJoin(true)}>Join another organization</button>}</li>
          {user.isPlatformAdmin && <li><Link className="block px-1 pt-2 text-sm text-brand-700 hover:underline" to="/platform/organizations">Platform administration →</Link></li>}
        </ul>
      )}
    </AuthLayout>
  )
}
