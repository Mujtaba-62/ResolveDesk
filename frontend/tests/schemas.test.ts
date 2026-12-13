import { describe, expect, it } from 'vitest'
import { ticketSchema, validateFiles } from '../src/features/tickets/schemas'
import { registerSchema } from '../src/features/auth/RegisterPage'

const file = (name: string, size: number) => { const f = new File(['x'], name); Object.defineProperty(f, 'size', { value: size }); return f }

describe('ticketSchema', () => {
  it('accepts a valid ticket and trims text', () => {
    const r = ticketSchema.parse({ type: 'COMPLAINT', subject: '  Wi-Fi down  ', description: 'No connection in the library since 9am' })
    expect(r.subject).toBe('Wi-Fi down')
  })
  it('rejects short subject and description with readable messages', () => {
    const r = ticketSchema.safeParse({ type: 'COMPLAINT', subject: 'hi', description: 'short' })
    expect(r.success).toBe(false)
    const msgs = r.error!.issues.map((i) => i.message)
    expect(msgs).toContain('Subject must be at least 5 characters')
    expect(msgs).toContain('Describe the issue in at least 10 characters')
  })
  it('rejects unknown ticket types', () => {
    expect(ticketSchema.safeParse({ type: 'BUG', subject: 'Valid subject', description: 'Long enough description' }).success).toBe(false)
  })
})

describe('validateFiles', () => {
  it('allows supported files', () => { expect(validateFiles([file('a.pdf', 100), file('b.PNG', 2000), file('c.txt', 5)])).toBeNull() })
  it('rejects unsupported types such as HTML and SVG', () => {
    expect(validateFiles([file('x.html', 10)])).toMatch(/only PDF/)
    expect(validateFiles([file('x.svg', 10)])).toMatch(/only PDF/)
  })
  it('rejects files over 10 MB, empty files and more than 5 files', () => {
    expect(validateFiles([file('big.pdf', 10 * 1024 * 1024 + 1)])).toMatch(/larger than 10 MB/)
    expect(validateFiles([file('e.txt', 0)])).toMatch(/empty/)
    expect(validateFiles(Array.from({ length: 6 }, (_, i) => file(`${i}.txt`, 1)))).toMatch(/at most 5/)
  })
})

describe('registerSchema', () => {
  it('requires a strong password that matches confirmation', () => {
    const base = { name: 'Test User', email: 'test@example.test' }
    expect(registerSchema.safeParse({ ...base, password: 'short', confirmPassword: 'short' }).success).toBe(false)
    expect(registerSchema.safeParse({ ...base, password: 'Long-Password-1', confirmPassword: 'Different-1' }).success).toBe(false)
  })
})
