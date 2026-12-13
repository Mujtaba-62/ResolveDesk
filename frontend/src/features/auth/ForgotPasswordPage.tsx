import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../../api/client'
import { Button, Field, Input } from '../../components/ui'
import { AuthLayout } from '../../layouts/AuthLayout'

export function ForgotPasswordPage() {
  const nav = useNavigate()
  const [step, setStep] = useState<'email' | 'reset'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const request = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter a valid email'); return }
    setBusy(true); setError(null)
    try {
      const r = await api.post<{ emailDelivered: boolean }>('/auth/password/forgot', { email: email.trim() })
      setInfo(r.emailDelivered ? `If an account exists for ${email.trim()}, we sent a 6-digit code. It expires in 10 minutes.` : 'The email could not be sent. Check the server email settings.')
      setStep('reset')
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not send the code') } finally { setBusy(false) }
  }

  const reset = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) { setError('Enter the 6-digit code from the email'); return }
    if (pw.length < 12) { setError('Use at least 12 characters for the new password'); return }
    if (pw !== pw2) { setError('Passwords do not match'); return }
    setBusy(true); setError(null)
    try {
      await api.post('/auth/password/reset', { email: email.trim(), code, password: pw })
      nav('/login', { replace: true, state: { notice: 'Your password was changed. Sign in with your new password.' } })
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not reset the password') } finally { setBusy(false) }
  }

  return (
    <AuthLayout title="Reset your password" footer={<Link className="text-brand-700 hover:underline" to="/login">Back to sign in</Link>}>
      {info && <div role="status" className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">{info}</div>}
      {error && <div role="alert" className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</div>}
      {step === 'email' ? (
        <form className="space-y-4" onSubmit={request} noValidate>
          <Field id="fp-email" label="Email"><Input id="fp-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button type="submit" className="w-full" loading={busy}>Send reset code</Button>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={reset} noValidate>
          <Field id="fp-code" label="Code from the email"><Input id="fp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="text-center font-mono text-lg tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
          <Field id="fp-pw" label="New password" hint="At least 12 characters."><Input id="fp-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field id="fp-pw2" label="Confirm new password"><Input id="fp-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <Button type="submit" className="w-full" loading={busy}>Change password</Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => request()}>Send another code</Button>
        </form>
      )}
    </AuthLayout>
  )
}
