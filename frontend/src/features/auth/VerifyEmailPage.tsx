import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, ApiError } from '../../api/client'
import type { TokenResponse } from '../../api/types'
import { Button, Field, Input } from '../../components/ui'
import { AuthLayout } from '../../layouts/AuthLayout'
import { useAuth } from './AuthContext'
import { homeFor } from './authApi'

const COOLDOWN = 60

export function VerifyEmailPage() {
  const [sp] = useSearchParams()
  const email = sp.get('email') ?? ''
  const nav = useNavigate()
  const loc = useLocation() as { state?: { from?: string } }
  const { completeLogin } = useAuth()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(sp.get('undelivered') ? 'Your account was created, but the email could not be sent. Check the server email settings, then use "Send a new code".' : null)
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(0)
  const resentOnce = useRef(false)

  useEffect(() => {
    if (wait <= 0) return
    const id = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(id)
  }, [wait])

  const resend = async () => {
    setError(null)
    try {
      const r = await api.post<{ emailDelivered: boolean }>('/auth/resend-verification', { email })
      setInfo(r.emailDelivered ? `If ${email} needs verifying, a new code is on its way. Codes expire after 10 minutes.` : 'The email could not be sent. Check the server email settings.')
      setWait(COOLDOWN)
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not send a new code') }
  }

  // Coming from sign-in with an unverified account: send a fresh code once.
  useEffect(() => {
    if (sp.get('resend') && email && !resentOnce.current) { resentOnce.current = true; void resend() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) { setError('Enter the 6-digit code from the email'); return }
    setBusy(true); setError(null)
    try {
      const r = await api.post<TokenResponse>('/auth/verify-email', { email, code })
      const me = await completeLogin(r.accessToken)
      nav(homeFor(me, loc.state?.from), { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed')
      if (err instanceof ApiError && err.code === 'ALREADY_VERIFIED') nav('/login', { replace: true, state: { notice: 'Your email is already verified. Please sign in.' } })
    } finally { setBusy(false) }
  }

  if (!email) return <AuthLayout title="Verify your email"><p className="text-sm text-slate-600">This link is missing an email address. <Link className="text-brand-700 hover:underline" to="/login">Back to sign in</Link></p></AuthLayout>
  return (
    <AuthLayout title="Check your email" footer={<Link className="text-brand-700 hover:underline" to="/login">Back to sign in</Link>}>
      <form className="space-y-4" onSubmit={submit} noValidate>
        <p className="text-sm text-slate-600">We sent a 6-digit code to <b className="text-slate-900">{email}</b>. Enter it below to verify your address and sign in.</p>
        {info && <div role="status" className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">{info}</div>}
        {error && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <Field id="code" label="Verification code"><Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" className="text-center font-mono text-lg tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
        <Button type="submit" className="w-full" loading={busy}>Verify and continue</Button>
        <Button type="button" variant="ghost" className="w-full" disabled={wait > 0} onClick={resend}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</Button>
      </form>
    </AuthLayout>
  )
}
