import type { ReactNode } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import type { Role } from '../../api/types'
import { LoadingSkeleton } from '../../components/ui'
import { useAuth } from './AuthContext'

/** UX guard only; the API enforces authorization on every request. */
export function ProtectedRoute({ children, roles, platform }: { children: ReactNode; roles?: Role[]; platform?: boolean }) {
  const { status, user, membershipFor } = useAuth()
  const loc = useLocation()
  const { orgId } = useParams()
  if (status === 'loading') return <div className="p-8"><LoadingSkeleton /></div>
  if (status === 'anonymous' || !user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  if (platform && !user.isPlatformAdmin) return <Navigate to="/select-organization" replace />
  if (orgId) {
    const m = membershipFor(orgId)
    if (!m) return <Navigate to="/select-organization" replace />
    if (roles && !roles.includes(m.role)) return <Navigate to={`/app/${orgId}/dashboard`} replace />
  }
  return <>{children}</>
}

export function PermissionGate({ roles, role, children }: { roles: Role[]; role?: Role; children: ReactNode }) {
  return role && roles.includes(role) ? <>{children}</> : null
}
