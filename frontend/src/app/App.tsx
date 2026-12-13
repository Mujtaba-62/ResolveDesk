import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ApiError } from '../api/client'
import type { Role } from '../api/types'
import { LoadingSkeleton, ToastProvider } from '../components/ui'
import { AuthProvider, LAST_ORG_KEY, useAuth } from '../features/auth/AuthContext'
import { LoginPage } from '../features/auth/LoginPage'
import { ProtectedRoute } from '../features/auth/ProtectedRoute'
import { RegisterPage } from '../features/auth/RegisterPage'
import { SelectOrganizationPage } from '../features/auth/SelectOrganizationPage'
import { VerifyEmailPage } from '../features/auth/VerifyEmailPage'
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage'
import { AppShell } from '../layouts/AppShell'

// Route-level code splitting keeps charts and admin screens out of the first load.
const named = <K extends string>(loader: () => Promise<Record<K, React.ComponentType>>, name: K) => lazy(() => loader().then((m) => ({ default: m[name] })))
const DashboardPage = named(() => import('../features/analytics/DashboardPage'), 'DashboardPage')
const ReportsPage = named(() => import('../features/analytics/ReportsPage'), 'ReportsPage')
const TicketListPage = named(() => import('../features/tickets/TicketListPage'), 'TicketListPage')
const NewTicketPage = named(() => import('../features/tickets/NewTicketPage'), 'NewTicketPage')
const TicketDetailPage = named(() => import('../features/tickets/TicketDetailPage'), 'TicketDetailPage')
const ApprovalsPage = named(() => import('../features/approvals/ApprovalsPage'), 'ApprovalsPage')
const NotificationsPage = named(() => import('../features/notifications/NotificationsPage'), 'NotificationsPage')
const AuditPage = named(() => import('../features/audit/AuditPage'), 'AuditPage')
const DepartmentsPage = named(() => import('../features/admin/DepartmentsPage'), 'DepartmentsPage')
const UsersPage = named(() => import('../features/admin/UsersPage'), 'UsersPage')
const WorkflowsPage = named(() => import('../features/admin/WorkflowsPage'), 'WorkflowsPage')
const SlaPage = named(() => import('../features/admin/SlaPage'), 'SlaPage')
const OrganizationsPage = named(() => import('../features/platform/OrganizationsPage'), 'OrganizationsPage')

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // Never retry auth/permission/validation failures; retry transient errors twice.
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
    mutations: { retry: false },
  },
})

const MANAGERS: Role[] = ['ORG_ADMIN', 'DEPT_MANAGER']
const STAFF: Role[] = ['ORG_ADMIN', 'DEPT_MANAGER', 'AGENT']
const guard = (el: ReactNode, roles?: Role[]) => <ProtectedRoute roles={roles}>{el}</ProtectedRoute>

function Home() {
  const { status, user } = useAuth()
  if (status === 'loading') return <div className="p-8"><LoadingSkeleton /></div>
  if (!user) return <Navigate to="/login" replace />
  const last = sessionStorage.getItem(LAST_ORG_KEY)
  if (last && user.memberships.some((m) => m.organization.id === last)) return <Navigate to={`/app/${last}/dashboard`} replace />
  if (user.memberships.length === 1) return <Navigate to={`/app/${user.memberships[0].organization.id}/dashboard`} replace />
  if (user.memberships.length === 0 && user.isPlatformAdmin) return <Navigate to="/platform/organizations" replace />
  return <Navigate to="/select-organization" replace />
}

/** Signed-in users who open /login or /register go to their workspace instead. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  const from = (useLocation().state as { from?: string } | null)?.from
  if (status === 'loading') return <div className="p-8"><LoadingSkeleton /></div>
  // Keep a deep link the user was sent here from (for example /app/…/tickets/…).
  if (status === 'authenticated') return <Navigate to={from && from.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/'} replace />
  return <>{children}</>
}

function NotFound() {
  return <div className="grid min-h-[50vh] place-items-center text-center"><div><h1 className="text-2xl font-semibold text-slate-900">Page not found</h1><a href="/" className="mt-2 inline-block text-brand-700 hover:underline">Go home</a></div></div>
}

export function AppRoutes() {
  return (
    <Suspense fallback={<div className="p-8"><LoadingSkeleton /></div>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
        <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/select-organization" element={guard(<SelectOrganizationPage />)} />
        <Route path="/platform/organizations" element={<ProtectedRoute platform><OrganizationsPage /></ProtectedRoute>} />
        <Route path="/app/:orgId" element={guard(<AppShell />)}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="tickets" element={<TicketListPage />} />
          <Route path="tickets/new" element={<NewTicketPage />} />
          <Route path="tickets/:id" element={<TicketDetailPage />} />
          <Route path="approvals" element={guard(<ApprovalsPage />, MANAGERS)} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="reports" element={guard(<ReportsPage />, STAFF)} />
          <Route path="audit" element={guard(<AuditPage />, MANAGERS)} />
          <Route path="admin/departments" element={guard(<DepartmentsPage />, MANAGERS)} />
          <Route path="admin/users" element={guard(<UsersPage />, MANAGERS)} />
          <Route path="admin/workflows" element={guard(<WorkflowsPage />, MANAGERS)} />
          <Route path="admin/sla" element={guard(<SlaPage />, MANAGERS)} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <AppRoutes />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
