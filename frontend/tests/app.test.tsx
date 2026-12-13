import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutes } from '../src/app/App'
import { StatusBadge } from '../src/components/ui'
import { AuthProvider } from '../src/features/auth/AuthContext'
import { ToastProvider } from '../src/components/ui'
import { api } from '../src/api/client'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function renderApp(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AuthProvider><ToastProvider><AppRoutes /></ToastProvider></AuthProvider></MemoryRouter></QueryClientProvider>,
  )
}

const me = { id: 'u1', email: 'student@uni-a.test', name: 'Sam Student', isPlatformAdmin: false, memberships: [{ id: 'm1', role: 'REQUESTER', organization: { id: 'org-a', name: 'University A', slug: 'university-a' } }] }

describe('routing and auth', () => {
  it('redirects anonymous users from protected pages to login', async () => {
    api.setToken(null)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(401, { message: 'no session' }))
    renderApp('/app/org-a/tickets')
    expect(await screen.findByRole('heading', { name: /sign in to resolvedesk/i })).toBeInTheDocument()
  })

  it('shows validation errors on the login form without calling the API', async () => {
    api.setToken(null)
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(401, {}))
    renderApp('/login')
    await screen.findByRole('heading', { name: /sign in/i })
    const before = f.mock.calls.length
    await userEvent.type(screen.getByLabelText('Email'), 'not-an-email')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument()
    expect(screen.getByText('Password is required')).toBeInTheDocument()
    expect(f.mock.calls.length).toBe(before)
  })

  it('shows the API error message when credentials are wrong', async () => {
    api.setToken(null)
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => String(input).endsWith('/auth/login') ? json(401, { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }) : json(401, {}))
    renderApp('/login')
    await userEvent.type(await screen.findByLabelText('Email'), 'student@uni-a.test')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password')
  })

  it('keeps requesters out of manager-only pages', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 't' })
      if (url.endsWith('/auth/me')) return json(200, me)
      if (url.includes('/unread-count')) return json(200, { unread: 0 })
      if (url.includes('/analytics/overview')) return json(200, { range: { from: '', to: '' }, kpis: { totalTickets: 0, openBacklog: 0, resolutionRate: null, avgFirstResponseMinutes: null, avgResolutionMinutes: null, slaResponseCompliance: null, slaResolutionCompliance: null, csat: null, csatResponses: 0 }, sla: [], statusDistribution: [], priorityDistribution: [], ratingDistribution: [], agentWorkload: [] })
      return json(200, { items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } })
    })
    renderApp('/app/org-a/audit')
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Audit log' })).not.toBeInTheDocument())
    expect(await screen.findByRole('link', { name: /new ticket/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /audit log/i })).not.toBeInTheDocument()
  })
})

describe('StatusBadge', () => {
  it('shows a text label, not colour alone', () => {
    render(<StatusBadge status="WAITING_FOR_REQUESTER" />)
    expect(screen.getByText('Waiting for requester')).toBeInTheDocument()
  })
})
