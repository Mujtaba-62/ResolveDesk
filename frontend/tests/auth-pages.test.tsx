import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { api } from '../src/api/client'
import { AppRoutes } from '../src/app/App'
import { AuthProvider } from '../src/features/auth/AuthContext'
import { ToastProvider } from '../src/components/ui'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
type Handler = (url: string, init?: RequestInit) => Response | undefined

function mockApi(handler: Handler) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const r = handler(url, init)
    if (r) return r
    if (url.endsWith('/auth/refresh')) return json(401, {})
    if (url.endsWith('/auth/config')) return json(200, { googleClientId: null, emailVerification: true })
    if (url.endsWith('/auth/organizations')) return json(200, [{ name: 'University A', slug: 'university-a' }, { name: 'Company B', slug: 'company-b' }])
    return json(404, { code: 'NOT_FOUND', message: 'not mocked' })
  })
}
const body = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

function renderAt(path: string) {
  api.setToken(null)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AuthProvider><ToastProvider><AppRoutes /></ToastProvider></AuthProvider></MemoryRouter></QueryClientProvider>)
}

const me = { id: 'u1', email: 'new@x.test', name: 'New', isPlatformAdmin: false, memberships: [{ id: 'm1', role: 'REQUESTER', organization: { id: 'org-a', name: 'University A', slug: 'university-a' } }] }

describe('registration and email verification', () => {
  it('lets people choose an organization and sends it with the sign-up', async () => {
    const f = mockApi((url, init) => (url.endsWith('/auth/register') ? json(201, { emailDelivered: true, ...body(init) }) : undefined))
    renderAt('/register')
    await userEvent.type(await screen.findByLabelText('Full name'), 'New Person')
    await userEvent.type(screen.getByLabelText('Email'), 'New@X.test')
    await waitFor(() => expect(screen.getByRole('option', { name: 'University A' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Organization'), 'university-a')
    await userEvent.type(screen.getByLabelText('Password'), 'long-enough-password')
    await userEvent.type(screen.getByLabelText('Confirm password'), 'long-enough-password')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
    const call = f.mock.calls.find(([u]) => String(u).endsWith('/auth/register'))!
    expect(body(call[1])).toEqual({ name: 'New Person', email: 'new@x.test', password: 'long-enough-password', organizationSlug: 'university-a' })
    expect(screen.getByText('new@x.test')).toBeInTheDocument()
  })

  it('verifies the code, signs in and shows API errors such as attempts left', async () => {
    let tries = 0
    mockApi((url) => {
      if (url.endsWith('/auth/verify-email')) return ++tries === 1 ? json(400, { code: 'INVALID_CODE', message: 'Incorrect code. 4 attempts left.' }) : json(200, { accessToken: 'tok', expiresIn: 900, user: me })
      if (url.endsWith('/auth/me')) return json(200, me)
      if (url.includes('/unread-count')) return json(200, { unread: 0 })
      if (url.includes('/analytics/')) return json(500, { message: 'x' })
      return undefined
    })
    renderAt('/verify-email?email=new%40x.test')
    const input = await screen.findByLabelText('Verification code')
    await userEvent.type(input, '12a3-456789')
    expect(input).toHaveValue('123456') // digits only, max 6
    await userEvent.click(screen.getByRole('button', { name: 'Verify and continue' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('4 attempts left')
    await userEvent.click(screen.getByRole('button', { name: 'Verify and continue' }))
    expect((await screen.findAllByRole('link', { name: /new ticket/i })).length).toBeGreaterThan(0) // landed in the app
  })

  it('sends unverified users from sign-in to the code page and resends a code', async () => {
    const f = mockApi((url) => {
      if (url.endsWith('/auth/login')) return json(403, { code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email address first.' })
      if (url.endsWith('/auth/resend-verification')) return json(200, { ok: true, emailDelivered: true })
      return undefined
    })
    renderAt('/login')
    await userEvent.type(await screen.findByLabelText('Email'), 'new@x.test')
    await userEvent.type(screen.getByLabelText('Password'), 'long-enough-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument()
    await waitFor(() => expect(f.mock.calls.some(([u]) => String(u).endsWith('/auth/resend-verification'))).toBe(true))
    expect(await screen.findByRole('button', { name: /send a new code in \d+s/i })).toBeDisabled() // cooldown
  })

  it('explains clearly when the email could not be sent', async () => {
    mockApi(() => undefined)
    renderAt('/verify-email?email=a%40b.test&undelivered=1')
    expect(await screen.findByText(/email could not be sent/i)).toBeInTheDocument()
  })
})

describe('password reset', () => {
  it('requests a code, validates the new password and returns to sign-in', async () => {
    const f = mockApi((url) => {
      if (url.endsWith('/password/forgot')) return json(200, { ok: true, emailDelivered: true })
      if (url.endsWith('/password/reset')) return json(200, { ok: true })
      return undefined
    })
    renderAt('/forgot-password')
    await userEvent.type(await screen.findByLabelText('Email'), 'req@x.test')
    await userEvent.click(screen.getByRole('button', { name: 'Send reset code' }))
    await userEvent.type(await screen.findByLabelText('Code from the email'), '654321')
    await userEvent.type(screen.getByLabelText('New password'), 'short')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'short')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 12 characters')
    await userEvent.clear(screen.getByLabelText('New password')); await userEvent.type(screen.getByLabelText('New password'), 'Brand-New-Password-1')
    await userEvent.clear(screen.getByLabelText('Confirm new password')); await userEvent.type(screen.getByLabelText('Confirm new password'), 'Brand-New-Password-1')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText(/password was changed/i)).toBeInTheDocument()
    const call = f.mock.calls.find(([u]) => String(u).endsWith('/password/reset'))!
    expect(body(call[1])).toEqual({ email: 'req@x.test', code: '654321', password: 'Brand-New-Password-1' })
  })
})

describe('Google sign-in button', () => {
  it('is hidden when the server has no Google client id', async () => {
    mockApi(() => undefined)
    renderAt('/login')
    await screen.findByRole('heading', { name: /sign in/i })
    expect(screen.queryByText('or')).not.toBeInTheDocument()
  })
})

describe('session and routing', () => {
  it('a signed-in user opening /login goes to their workspace', async () => {
    mockApi((url) => {
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 't' })
      if (url.endsWith('/auth/me')) return json(200, me)
      if (url.includes('/unread-count')) return json(200, { unread: 0 })
      return undefined
    })
    renderAt('/login')
    expect((await screen.findAllByRole('link', { name: /new ticket/i })).length).toBeGreaterThan(0)
    expect(screen.queryByRole('heading', { name: /sign in/i })).not.toBeInTheDocument()
  })

  it('users without an organization can join one themselves', async () => {
    const empty = { ...me, memberships: [] as typeof me.memberships }
    let joined = false
    const f = mockApi((url) => {
      if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 't' })
      if (url.endsWith('/auth/me')) return json(200, joined ? me : empty)
      if (url.endsWith('/auth/join')) { joined = true; return json(201, { role: 'REQUESTER', organization: { id: 'org-a', name: 'University A', slug: 'university-a' } }) }
      if (url.includes('/unread-count')) return json(200, { unread: 0 })
      return undefined
    })
    renderAt('/select-organization')
    expect(await screen.findByRole('heading', { name: 'Join your organization' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('option', { name: 'Company B' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Join an organization'), 'university-a')
    await userEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect((await screen.findAllByRole('link', { name: /new ticket/i })).length).toBeGreaterThan(0)
    expect(body(f.mock.calls.find(([u]) => String(u).endsWith('/auth/join'))![1])).toEqual({ organizationSlug: 'university-a' })
  })
})
