import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Role } from '../api/types'
import { cx } from '../components/ui'
import { LAST_ORG_KEY, useAuth } from '../features/auth/AuthContext'
import { useOrg } from '../hooks/useOrg'
import { roleLabel } from '../lib/format'

interface NavItem { to: string; label: string; icon: string; roles?: Role[] }
const NAV: { section: string; items: NavItem[] }[] = [
  { section: 'Service desk', items: [
    { to: '/dashboard', label: 'Dashboard', icon: '◧' },
    { to: '/tickets', label: 'Tickets', icon: '☰' },
    { to: '/tickets/new', label: 'New ticket', icon: '+' },
    { to: '/approvals', label: 'Approvals', icon: '✓', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
    { to: '/notifications', label: 'Notifications', icon: '🔔' },
  ] },
  { section: 'Insights', items: [
    { to: '/reports', label: 'Reports', icon: '▤', roles: ['ORG_ADMIN', 'DEPT_MANAGER', 'AGENT'] },
    { to: '/audit', label: 'Audit log', icon: '⧉', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
  ] },
  { section: 'Administration', items: [
    { to: '/admin/departments', label: 'Departments', icon: '▦', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
    { to: '/admin/users', label: 'Members', icon: '☺', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
    { to: '/admin/workflows', label: 'Workflows', icon: '⇉', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
    { to: '/admin/sla', label: 'SLA & escalations', icon: '⏱', roles: ['ORG_ADMIN', 'DEPT_MANAGER'] },
  ] },
]

export function AppShell() {
  const { user, logout } = useAuth()
  const { orgId, membership, role, base, path } = useOrg()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  // Poll unread notifications every 30 seconds (WebSockets are optional).
  const unread = useQuery({ queryKey: [orgId, 'notifications', 'unread'], queryFn: () => api.get<{ unread: number }>(`${base}/notifications/unread-count`), refetchInterval: 30_000, enabled: !!membership })

  const switchOrg = (id: string) => {
    qc.clear() // never leak cached data across tenants
    sessionStorage.setItem(LAST_ORG_KEY, id)
    nav(`/app/${id}/dashboard`)
  }

  const sidebar = (
    <nav className="flex h-full flex-col gap-6 overflow-y-auto px-3 py-4" aria-label="Main">
      {NAV.map((s) => {
        const items = s.items.filter((i) => !i.roles || (role && i.roles.includes(role)))
        if (!items.length) return null
        return (
          <div key={s.section}>
            <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{s.section}</div>
            <ul className="space-y-0.5">
              {items.map((i) => (
                <li key={i.to}>
                  <NavLink end={i.to === '/tickets'} to={path(i.to)} onClick={() => setOpen(false)}
                    className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm', isActive ? 'bg-brand-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white')}>
                    <span aria-hidden className="w-4 text-center">{i.icon}</span>{i.label}
                    {i.to === '/notifications' && !!unread.data?.unread && <span className="ml-auto rounded-full bg-rose-500 px-1.5 text-[11px] font-semibold text-white">{unread.data.unread}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {user?.isPlatformAdmin && <Link to="/platform/organizations" className="mt-auto px-3 text-xs text-slate-400 hover:text-white">Platform administration →</Link>}
    </nav>
  )

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <aside className="hidden w-60 shrink-0 flex-col bg-slate-900 lg:flex">
        <div className="flex h-14 items-center gap-2 px-5"><img src="/favicon.svg" alt="" className="size-7" /><span className="font-semibold text-white">ResolveDesk</span></div>
        {sidebar}
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-slate-900">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
          <button className="rounded p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">☰</button>
          <label className="sr-only" htmlFor="org-switch">Organization</label>
          <select id="org-switch" value={orgId} onChange={(e) => switchOrg(e.target.value)} className="max-w-[55vw] truncate rounded-lg border-0 bg-slate-100 py-1.5 pl-3 pr-8 text-sm font-medium text-slate-800 focus:ring-2 focus:ring-brand-600">
            {user?.memberships.map((m) => <option key={m.id} value={m.organization.id}>{m.organization.name}</option>)}
          </select>
          <span className="hidden text-xs text-slate-500 sm:inline">{role && roleLabel[role]}</span>
          <div className="ml-auto flex items-center gap-2">
            <Link to={path('/notifications')} className="relative rounded-lg p-2 text-slate-600 hover:bg-slate-100" aria-label={`Notifications${unread.data?.unread ? `, ${unread.data.unread} unread` : ''}`}>
              <span aria-hidden>🔔</span>
              {!!unread.data?.unread && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{unread.data.unread > 99 ? '99+' : unread.data.unread}</span>}
            </Link>
            <span className="hidden text-sm text-slate-700 md:inline">{user?.name}</span>
            <button onClick={async () => { await logout(); nav('/login') }} className="rounded-lg px-3 py-1.5 text-sm text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">Sign out</button>
          </div>
        </header>
        <main id="main" className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-7xl p-4 sm:p-6"><Outlet /></div>
        </main>
      </div>
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>{subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
