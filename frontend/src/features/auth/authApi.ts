import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { AuthConfig, Me, PublicOrg } from '../../api/types'

export const useAuthConfig = () => useQuery({ queryKey: ['public', 'auth-config'], queryFn: () => api.get<AuthConfig>('/auth/config'), staleTime: 5 * 60_000, retry: 1 })
export const usePublicOrgs = () => useQuery({ queryKey: ['public', 'organizations'], queryFn: () => api.get<PublicOrg[]>('/auth/organizations'), staleTime: 60_000, retry: 1 })

/** Where to go after signing in. */
export function homeFor(me: Me, from?: string | null) {
  if (from && from !== '/login' && from.startsWith('/') && !from.startsWith('//')) return from
  if (me.memberships.length === 1) return `/app/${me.memberships[0].organization.id}/dashboard`
  if (me.memberships.length === 0 && me.isPlatformAdmin) return '/platform/organizations'
  return '/select-organization'
}

export const codeSchemaMessage = 'Enter the 6-digit code from the email'
