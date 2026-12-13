import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { api, ApiError } from '../../api/client'
import { Button, Field, Input, Select } from '../../components/ui'
import { AuthLayout } from '../../layouts/AuthLayout'
import { homeFor, usePublicOrgs } from './authApi'
import { GoogleButton } from './GoogleButton'

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().email('Enter a valid email'),
  organizationSlug: z.string().optional(),
  password: z.string().min(12, 'Use at least 12 characters').max(128),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })
type Form = z.infer<typeof registerSchema>

export function RegisterPage() {
  const nav = useNavigate()
  const orgs = usePublicOrgs()
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<Form>({ resolver: zodResolver(registerSchema), defaultValues: { name: '', email: '', organizationSlug: '', password: '', confirm: '' } })
  const slug = watch('organizationSlug')
  const onSubmit = async (v: Form) => {
    setError(null)
    try {
      const email = v.email.trim().toLowerCase()
      const r = await api.post<{ emailDelivered: boolean }>('/auth/register', { name: v.name, email, password: v.password, organizationSlug: v.organizationSlug || undefined })
      nav(`/verify-email?email=${encodeURIComponent(email)}${r.emailDelivered ? '' : '&undelivered=1'}`, { replace: true })
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Registration failed. Check your connection and try again.') }
  }
  return (
    <AuthLayout title="Create your account" footer={<>Already registered? <Link className="font-medium text-brand-700 hover:underline" to="/login">Sign in</Link></>}>
      <form className="space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
        {error && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <Field id="name" label="Full name" error={errors.name?.message}><Input id="name" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} /></Field>
        <Field id="email" label="Email" error={errors.email?.message}><Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} /></Field>
        <Field id="org" label="Organization" hint="You join as a requester and can submit tickets right away. Staff roles are given by an administrator.">
          <Select id="org" {...register('organizationSlug')} disabled={orgs.isLoading}>
            <option value="">{orgs.isLoading ? 'Loading…' : 'Choose later'}</option>
            {orgs.data?.map((o) => <option key={o.slug} value={o.slug}>{o.name}</option>)}
          </Select>
        </Field>
        <Field id="password" label="Password" hint="At least 12 characters." error={errors.password?.message}><Input id="password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...register('password')} /></Field>
        <Field id="confirm" label="Confirm password" error={errors.confirm?.message}><Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!errors.confirm} {...register('confirm')} /></Field>
        <p className="text-xs text-slate-500">We email you a 6-digit code to confirm your address.</p>
        <Button type="submit" className="w-full" loading={isSubmitting}>Create account</Button>
      </form>
      <div className="mt-4"><GoogleButton text="signup_with" organizationSlug={slug} onSignedIn={(me) => nav(homeFor(me), { replace: true })} onError={setError} /></div>
    </AuthLayout>
  )
}
