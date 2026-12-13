import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import type { Me, Role } from '../../api/types'

interface AuthState {
  user: Me | null
  status: 'loading' | 'authenticated' | 'anonymous'
  login: (email: string, password: string) => Promise<Me>
  /** Finish sign-in with a token from email verification or Google. */
  completeLogin: (accessToken: string) => Promise<Me>
  logout: () => Promise<void>
  reloadMe: () => Promise<void>
  /** Active membership for an org id (from the URL). */
  membershipFor: (orgId?: string) => Me['memberships'][number] | undefined
}

const Ctx = createContext<AuthState | null>(null)
export const LAST_ORG_KEY = 'rd:lastOrg'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null)
  const [status, setStatus] = useState<AuthState['status']>('loading')
  const qc = useQueryClient()

  const loadMe = useCallback(async () => {
    const me = await api.get<Me>('/auth/me')
    setUser(me); setStatus('authenticated')
    return me
  }, [])

  // On reload, restore the session from the HttpOnly refresh cookie.
  useEffect(() => {
    let cancelled = false
    api.refresh().then(async (tok) => {
      if (cancelled) return
      if (!tok) { setStatus('anonymous'); return }
      try { await loadMe() } catch { setStatus('anonymous') }
    })
    api.onUnauthorized = () => { setUser(null); setStatus('anonymous'); qc.clear() }
    return () => { cancelled = true }
  }, [loadMe, qc])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ accessToken: string }>('/auth/login', { email, password })
    api.setToken(res.accessToken)
    qc.clear()
    return loadMe()
  }, [loadMe, qc])

  const completeLogin = useCallback(async (accessToken: string) => {
    api.setToken(accessToken)
    qc.clear()
    return loadMe()
  }, [loadMe, qc])

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout') } catch { /* ignore */ }
    api.setToken(null)
    qc.clear() // drop all cached tenant data
    sessionStorage.removeItem(LAST_ORG_KEY)
    setUser(null); setStatus('anonymous')
  }, [qc])

  const value = useMemo<AuthState>(() => ({
    user, status, login, completeLogin, logout,
    reloadMe: async () => { await loadMe() },
    membershipFor: (orgId) => user?.memberships.find((m) => m.organization.id === orgId),
  }), [user, status, login, completeLogin, logout, loadMe])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

export const isStaffRole = (r?: Role) => r === 'ORG_ADMIN' || r === 'DEPT_MANAGER' || r === 'AGENT'
export const isManagerRole = (r?: Role) => r === 'ORG_ADMIN' || r === 'DEPT_MANAGER'
