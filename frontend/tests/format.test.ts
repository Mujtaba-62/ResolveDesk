import { describe, expect, it } from 'vitest'
import { fileSize, fmtDuration, humanize, pct, relative } from '../src/lib/format'
import { slugify } from '../src/features/platform/OrganizationsPage'

describe('format helpers', () => {
  it('formats durations', () => {
    expect(fmtDuration(30)).toBe('30m')
    expect(fmtDuration(150)).toBe('2h 30m')
    expect(fmtDuration(60 * 72)).toBe('3d')
    expect(fmtDuration(null)).toBe('—')
  })
  it('formats relative times in both directions', () => {
    const now = Date.parse('2026-01-01T12:00:00Z')
    expect(relative('2026-01-01T13:00:00Z', now)).toBe('in 1h')
    expect(relative('2026-01-01T11:30:00Z', now)).toBe('30m ago')
  })
  it('humanizes enums, percentages and sizes', () => {
    expect(humanize('WAITING_FOR_REQUESTER')).toBe('Waiting for requester')
    expect(pct(0.9567)).toBe('95.7%')
    expect(pct(null)).toBe('—')
    expect(fileSize(2048)).toBe('2.0 KB')
  })
  it('slugifies organization names', () => { expect(slugify('  University A (Main) ')).toBe('university-a-main') })
})
