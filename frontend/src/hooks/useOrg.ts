import { useParams } from 'react-router-dom'
import { useAuth } from '../features/auth/AuthContext'

/** Active organization from the URL plus the caller's membership in it. */
export function useOrg() {
  const { orgId = '' } = useParams()
  const { membershipFor } = useAuth()
  const membership = membershipFor(orgId)
  return { orgId, membership, role: membership?.role, base: `/organizations/${orgId}`, path: (p = '') => `/app/${orgId}${p}` }
}
