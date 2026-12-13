import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { ApiError } from '../../api/client'
import { Button, Field, Input } from '../../components/ui'
import { AuthLayout } from '../../layouts/AuthLayout'
import { useAuth } from './AuthContext'
import { homeFor } from './authApi'
import { GoogleButton } from './GoogleButton'

const schema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Password is required') })
type Form = z.infer<typeof schema>

export function LoginPage() {
  const { login } = useAuth()
  const nav = useNavigate()
  const loc = useLocation() as { state?: { from?: string; notice?: string } }
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })
  const from = loc.state?.from
  const onSubmit = async (v: Form) => {
    setError(null)
    try {
      const me = await login(v.email, v.password)
      nav(homeFor(me, from), { replace: true })
    } catch (e) {
      if (e instanceof ApiError && e.code === 'EMAIL_NOT_VERIFIED') {
        nav(`/verify-email?email=${encodeURIComponent(v.email.trim().toLowerCase())}&resend=1`, { state: { from } })
        return
      }
      setError(e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a minute and try again.' : e instanceof ApiError ? e.message : 'Unable to sign in. Check your connection and try again.')
    }
  }
  return (
    <AuthLayout title="Sign in to ResolveDesk" footer={<>No account? <Link className="font-medium text-brand-700 hover:underline" to="/register">Create one</Link></>}>
      <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
        {loc.state?.notice && <div role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200">{loc.state.notice}</div>}
        {error && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <Field id="email" label="Email" error={errors.email?.message}><Input id="email" type="email" autoComplete="username" aria-invalid={!!errors.email} {...register('email')} /></Field>
        <Field id="password" label="Password" error={errors.password?.message}><Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register('password')} /></Field>
        <div className="-mt-2 text-right text-sm"><Link className="text-brand-700 hover:underline" to="/forgot-password">Forgot password?</Link></div>
        <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
      </form>
      <div className="mt-4"><GoogleButton onSignedIn={(me) => nav(homeFor(me, from), { replace: true })} onError={setError} /></div>
    </AuthLayout>
  )
}
