import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../../api/client'
import type { Me, TokenResponse } from '../../api/types'
import { useAuth } from './AuthContext'
import { useAuthConfig } from './authApi'

interface GsiApi { accounts: { id: { initialize: (o: object) => void; renderButton: (el: HTMLElement, o: object) => void } } }
declare global { interface Window { google?: GsiApi } }

let scriptPromise: Promise<void> | null = null
function loadGsi() {
  if (window.google?.accounts) return Promise.resolve()
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => { scriptPromise = null; reject(new Error('Could not load Google sign-in')) }
    document.head.appendChild(s)
  })
  return scriptPromise
}

/**
 * "Sign in with Google" using Google Identity Services (ID token flow).
 * Renders nothing unless the server has GOOGLE_CLIENT_ID configured.
 */
export function GoogleButton({ organizationSlug, onSignedIn, onError, text = 'signin_with' }: { organizationSlug?: string; onSignedIn: (me: Me) => void; onError: (msg: string) => void; text?: 'signin_with' | 'signup_with' | 'continue_with' }) {
  const cfg = useAuthConfig()
  const { completeLogin } = useAuth()
  const ref = useRef<HTMLDivElement>(null)
  const [unavailable, setUnavailable] = useState(false)
  const latest = useRef({ organizationSlug, onSignedIn, onError })
  useEffect(() => { latest.current = { organizationSlug, onSignedIn, onError } })
  const clientId = cfg.data?.googleClientId

  useEffect(() => {
    if (!clientId || !ref.current) return
    let cancelled = false
    loadGsi().then(() => {
      if (cancelled || !ref.current || !window.google) return
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async ({ credential }: { credential: string }) => {
          try {
            const res = await api.post<TokenResponse>('/auth/google', { credential, organizationSlug: latest.current.organizationSlug || undefined })
            latest.current.onSignedIn(await completeLogin(res.accessToken))
          } catch (e) { latest.current.onError(e instanceof ApiError ? e.message : 'Google sign-in failed') }
        },
      })
      window.google.accounts.id.renderButton(ref.current, { theme: 'outline', size: 'large', width: 320, text, shape: 'pill' })
    }).catch(() => !cancelled && setUnavailable(true))
    return () => { cancelled = true }
  }, [clientId, completeLogin, text])

  if (!clientId) return null
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" />or<span className="h-px flex-1 bg-slate-200" /></div>
      {unavailable ? <p className="text-center text-xs text-slate-500">Google sign-in could not be loaded. Check your connection or use email and password.</p> : <div ref={ref} className="flex justify-center" />}
    </div>
  )
}
