export const API_URL: string = import.meta.env.VITE_API_URL ?? '/api/v1'

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

type TokenListener = (token: string | null) => void

/**
 * Access token lives in memory only. On a 401 the client performs one
 * coordinated refresh (shared promise) via the HttpOnly cookie and retries
 * once; a failed refresh signs the user out without looping.
 */
class ApiClient {
  private token: string | null = null
  private refreshing: Promise<string | null> | null = null
  private listeners = new Set<TokenListener>()
  onUnauthorized: (() => void) | null = null

  setToken(t: string | null) { this.token = t; this.listeners.forEach((l) => l(t)) }
  getToken() { return this.token }
  subscribe(l: TokenListener) { this.listeners.add(l); return () => { this.listeners.delete(l) } }

  async refresh(): Promise<string | null> {
    if (!this.refreshing) {
      this.refreshing = fetch(`${API_URL}/auth/refresh`, { method: 'POST', credentials: 'include' })
        .then(async (r) => (r.ok ? ((await r.json()) as { accessToken: string }).accessToken : null))
        .catch(() => null)
        .then((tok) => { this.setToken(tok); return tok })
        .finally(() => { this.refreshing = null })
    }
    return this.refreshing
  }

  async request<T>(path: string, init: RequestInit & { json?: unknown; raw?: boolean } = {}, retried = false): Promise<T> {
    const headers = new Headers(init.headers)
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`)
    let body = init.body
    if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json) }
    const res = await fetch(`${API_URL}${path}`, { ...init, headers, body, credentials: 'include' })
    if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
      const tok = await this.refresh()
      if (tok) return this.request<T>(path, init, true)
      this.onUnauthorized?.()
    }
    if (!res.ok) {
      let payload: { code?: string; message?: string | string[]; details?: unknown } = {}
      try { payload = await res.json() } catch { /* empty */ }
      const msg = Array.isArray(payload.message) ? payload.message.join('; ') : payload.message ?? res.statusText
      throw new ApiError(res.status, payload.code ?? 'ERROR', msg, payload.details)
    }
    if (init.raw) return res as unknown as T
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  get<T>(path: string, params?: Record<string, string | number | boolean | undefined | null | string[]>) {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) {
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue
      qs.set(k, Array.isArray(v) ? v.join(',') : String(v))
    }
    const q = qs.toString()
    return this.request<T>(q ? `${path}?${q}` : path)
  }
  post<T>(path: string, json?: unknown) { return this.request<T>(path, { method: 'POST', json: json ?? {} }) }
  put<T>(path: string, json?: unknown) { return this.request<T>(path, { method: 'PUT', json }) }
  patch<T>(path: string, json?: unknown) { return this.request<T>(path, { method: 'PATCH', json: json ?? {} }) }
  del<T>(path: string) { return this.request<T>(path, { method: 'DELETE' }) }
  upload<T>(path: string, form: FormData) { return this.request<T>(path, { method: 'POST', body: form }) }

  /** Authenticated download (attachments are never public URLs). */
  async download(path: string, filename: string) {
    const res = await this.request<Response>(path, { raw: true })
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = filename; a.rel = 'noopener'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export const api = new ApiClient()
