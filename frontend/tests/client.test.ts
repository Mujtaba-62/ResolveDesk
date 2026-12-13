import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../src/api/client'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('ApiClient', () => {
  beforeEach(() => { api.setToken(null); api.onUnauthorized = null })

  it('sends the bearer token and builds query strings without empty params', async () => {
    api.setToken('tok')
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { ok: true }))
    await api.get('/x', { a: 1, b: '', c: undefined, d: ['P', 'Q'] })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('/api/v1/x?a=1&d=P%2CQ')
    expect(new Headers(init!.headers).get('Authorization')).toBe('Bearer tok')
    expect(init!.credentials).toBe('include')
  })

  it('maps the error envelope to ApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(409, { statusCode: 409, code: 'STALE_VERSION', message: 'Ticket changed' }))
    await expect(api.post('/t')).rejects.toMatchObject({ status: 409, code: 'STALE_VERSION', message: 'Ticket changed' })
    await expect(api.post('/t')).rejects.toBeInstanceOf(ApiError)
  })

  it('refreshes once for concurrent 401s and retries', async () => {
    api.setToken('old')
    let refreshes = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) { refreshes++; await new Promise((r) => setTimeout(r, 5)); return json(200, { accessToken: 'new' }) }
      const auth = new Headers(init?.headers).get('Authorization')
      return auth === 'Bearer new' ? json(200, { ok: url }) : json(401, { code: 'UNAUTHORIZED', message: 'expired' })
    })
    const [a, b] = await Promise.all([api.get<{ ok: string }>('/a'), api.get<{ ok: string }>('/b')])
    expect(a.ok).toContain('/a'); expect(b.ok).toContain('/b')
    expect(refreshes).toBe(1)
    expect(api.getToken()).toBe('new')
  })

  it('signs out when refresh fails, without looping', async () => {
    const onUnauth = vi.fn()
    api.onUnauthorized = onUnauth
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => String(input).endsWith('/auth/refresh') ? json(401, {}) : json(401, { message: 'no' }))
    await expect(api.get('/secure')).rejects.toMatchObject({ status: 401 })
    expect(onUnauth).toHaveBeenCalledOnce()
    expect(f).toHaveBeenCalledTimes(2)
  })
})
