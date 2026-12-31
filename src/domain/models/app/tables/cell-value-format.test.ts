/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatKpiValue } from '@/domain/models/app/pages/components/component-types/data/kpi/kpi-figure-service'
import {
  dateTimeGlueOf,
  formatCellValue as formatWith,
  formatDateTimeColumn,
  formatDateTimeJoined,
} from './cell-value-format'
import type { CellFormatOptions } from './cell-value-format'

/** The formatter with the clock a caller supplies defaulted to the real one. */
const formatCellValue = (
  value: unknown,
  format: Parameters<typeof formatWith>[1],
  locale: string,
  options: Partial<CellFormatOptions> = {}
): string => formatWith(value, format, locale, { now: new Date(), ...options })

describe("formatCellValue — format: 'bytes'", () => {
  test('prints a binary size, not the SI compact form', () => {
    // The two are different UNITS, which is why `bytes` is a format of its own
    // beside `compact`: 11742 bytes is 11 KB (binary) and "12K" (SI).
    expect(formatCellValue(11_742, 'bytes', 'en-US')).toBe('11 KB')
    expect(formatCellValue(11_742, 'compact', 'en-US')).toBe('12K')
  })

  test('agrees, byte for byte, with the KPI tile formatter', () => {
    // THE point of the shared formatter: a tile and a row on one page must not
    // print one number two ways. Asserted against the real KPI entry point, so
    // re-forking the arithmetic reddens this test rather than shipping.
    for (const bytes of [0, 999, 1536, 11_742, 5 * 1024 * 1024]) {
      expect(formatCellValue(bytes, 'bytes', 'en-US')).toBe(
        formatKpiValue(bytes, { type: 'bytes' })
      )
    }
  })

  test('writes the size in the page locale, as the KPI tile does', () => {
    expect(formatCellValue(1536, 'bytes', 'fr-FR')).toBe('1,5 ko')
    expect(formatCellValue(11_742, 'bytes', 'fr-FR')).toBe('11 ko')
    expect(formatCellValue(1536, 'bytes', 'fr-FR')).toBe(
      formatKpiValue(1536, { type: 'bytes' }, 'fr-FR')
    )
  })

  test('accepts a numeric string, and passes a non-numeric value through', () => {
    expect(formatCellValue('11742', 'bytes', 'en-US')).toBe('11 KB')
    expect(formatCellValue('not-a-size', 'bytes', 'en-US')).toBe('not-a-size')
  })

  test('renders an absent value as the empty string, like every other format', () => {
    expect(formatCellValue(null, 'bytes', 'en-US')).toBe('')
    expect(formatCellValue(undefined, 'bytes', 'en-US')).toBe('')
  })
})

describe('formatCellValue — short-id', () => {
  test('keeps the first eight and last four characters of a long identifier', () => {
    expect(formatCellValue('usr_3c9d71e2b84f4a06a41e', 'short-id', 'en-US')).toBe('usr_3c9d…a41e')
  })

  test('leaves an identifier no longer than the two halves whole', () => {
    expect(formatCellValue('usr_3c9d71e2', 'short-id', 'en-US')).toBe('usr_3c9d71e2')
  })
})

describe('formatCellValue — the formats moved with it', () => {
  test('keeps the pre-move behaviour of the non-byte formats', () => {
    expect(formatCellValue('a'.repeat(60), 'truncate', 'en-US')).toBe(`${'a'.repeat(50)}…`)
    expect(formatCellValue(1500, 'currency', 'en-US')).toBe('$1,500.00')
    expect(formatCellValue(42, 'percentage', 'en-US')).toBe('42%')
    expect(formatCellValue(true, 'yes-no', 'en-US')).toBe('Yes')
    expect(formatCellValue(false, 'check-cross', 'en-US')).toBe('✗')
    expect(formatCellValue('2025-03-05T00:00:00Z', 'short-date', 'en-US')).toContain('2025')
  })

  test('honours the declared currency rather than hard-coding USD', () => {
    expect(formatCellValue(0.35, 'currency', 'en-US', { currency: { currency: 'EUR' } })).toBe(
      '€0.35'
    )
  })
})

const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 86_400_000 - 3_600_000).toISOString()

describe('formatCellValue — the page language', () => {
  test('names the month of every date format in the page language', () => {
    const at = '2026-03-15T14:30:00'
    expect(formatCellValue(at, 'datetime', 'fr-FR')).toContain('15 mars 2026')
    expect(formatCellValue('2025-03-15T14:30:00', 'short-date', 'fr-FR')).toBe('15 mars 2025')
    expect(formatCellValue(at, 'long-date', 'fr-FR')).toBe('15 mars 2026')
    expect(formatCellValue(at, 'long-date', 'en-US')).toBe('March 15, 2026')
    expect(formatCellValue(at, 'datetime', 'en-US')).toContain('Mar 15, 2026')
  })

  test('answers yes-no in the page language, and in English for an unlisted one', () => {
    expect(formatCellValue(true, 'yes-no', 'fr-FR')).toBe('Oui')
    expect(formatCellValue(false, 'yes-no', 'fr')).toBe('Non')
    expect(formatCellValue(true, 'yes-no', 'ja-JP')).toBe('Yes')
  })

  test('abbreviates compact figures the way the page language does', () => {
    expect(formatCellValue(12_500, 'compact', 'fr-FR')).toMatch(/^13\sk$/)
    expect(formatCellValue(12_500, 'compact', 'en-US')).toBe('13K')
  })

  test('reads relative-date against the instant it is handed, not the wall clock', () => {
    const now = new Date('2026-03-12T10:00:00.000Z')
    expect(formatCellValue('2026-03-09T10:00:00.000Z', 'relative-date', 'en-US', { now })).toBe(
      '3 days ago'
    )
  })

  test('phrases relative-date in the page language, keeping the English buckets', () => {
    expect(formatCellValue(daysAgo(3), 'relative-date', 'fr-FR')).toBe('il y a 3 jours')
    expect(formatCellValue(daysAgo(3), 'relative-date', 'en-US')).toBe('3 days ago')
    expect(formatCellValue(daysAgo(1), 'relative-date', 'en-US')).toBe('yesterday')
    expect(formatCellValue(daysAgo(0), 'relative-date', 'en-US')).toBe('today')
    expect(formatCellValue(daysAgo(65), 'relative-date', 'en-US')).toBe('2 months ago')
    expect(formatCellValue(daysAgo(800), 'relative-date', 'en-US')).toBe('2 years ago')
  })

  test('falls back to the platform default on a malformed page language', () => {
    expect(formatCellValue(true, 'yes-no', 'not a tag!')).toBe('Yes')
    expect(formatCellValue('2026-03-15T14:30:00', 'long-date', 'not a tag!')).toBe('March 15, 2026')
  })
})

describe('formatCellValue date formats in an explicit zone', () => {
  // 23:30 UTC on 14 January is already 15 January in Paris and Tokyo.
  const LATE_EVENING_UTC = '2026-01-14T23:30:00Z'

  test('renders the calendar day of the given zone, not the runtime zone', () => {
    const lastYear = '2025-01-14T23:30:00Z'
    expect(formatCellValue(lastYear, 'short-date', 'en-US', { timeZone: 'UTC' })).toBe(
      'Jan 14, 2025'
    )
    expect(formatCellValue(lastYear, 'short-date', 'en-US', { timeZone: 'Europe/Paris' })).toBe(
      'Jan 15, 2025'
    )
  })

  test('renders the wall-clock time of the given zone', () => {
    // The separator between date and time is ICU-version dependent; the hour
    // is what the zone decides.
    const rendered = formatCellValue(LATE_EVENING_UTC, 'datetime', 'en-GB', {
      timeZone: 'Asia/Tokyo',
    })
    expect(rendered).toContain('15 Jan 2026')
    expect(rendered).toContain('08:30')
  })

  test('degrades to the runtime zone on an unknown zone instead of throwing', () => {
    expect(() =>
      formatCellValue(LATE_EVENING_UTC, 'long-date', 'en-US', { timeZone: 'Mars/Olympus' })
    ).not.toThrow()
  })
})

describe('formatCellValue short-date — the year only when it is not this one', () => {
  // Pinned, so no test changes answer on New Year's Day.
  const now = new Date('2026-09-24T10:00:00Z')

  test('writes a date of this year as day and month, in the page language order', () => {
    const options = { timeZone: 'UTC', now }
    expect(formatCellValue('2026-09-22T12:00:00Z', 'short-date', 'en-US', options)).toBe('Sep 22')
    expect(formatCellValue('2026-09-22T12:00:00Z', 'short-date', 'fr-FR', options)).toBe('22 sept.')
  })

  test('keeps the year of a date in another year', () => {
    expect(
      formatCellValue('2024-03-05T12:00:00Z', 'short-date', 'en-US', { timeZone: 'UTC', now })
    ).toBe('Mar 5, 2024')
    expect(
      formatCellValue('2027-01-05T12:00:00Z', 'short-date', 'fr-FR', { timeZone: 'UTC', now })
    ).toBe('5 janv. 2027')
  })

  test('reads both years in the given zone', () => {
    // 23:30 UTC on the last day of last year is already this year in Paris.
    const newYearsEve = '2025-12-31T23:30:00Z'
    expect(formatCellValue(newYearsEve, 'short-date', 'en-US', { timeZone: 'UTC', now })).toBe(
      'Dec 31, 2025'
    )
    expect(
      formatCellValue(newYearsEve, 'short-date', 'en-US', { timeZone: 'Europe/Paris', now })
    ).toBe('Jan 1')
  })

  test('reads "this year" at the instant it is given, in the given zone', () => {
    // 23:30 UTC on 31 December is already the next year in Paris, so a date of
    // that December carries its year there and not in UTC.
    const lateNight = new Date('2026-12-31T23:30:00Z')
    const december = '2026-12-15T12:00:00Z'
    expect(
      formatCellValue(december, 'short-date', 'en-US', { timeZone: 'UTC', now: lateNight })
    ).toBe('Dec 15')
    expect(
      formatCellValue(december, 'short-date', 'en-US', {
        timeZone: 'Europe/Paris',
        now: lateNight,
      })
    ).toBe('Dec 15, 2026')
  })

  test('without an instant, reads this year on the runtime clock', () => {
    const thisYear = new Date().getUTCFullYear()
    expect(
      formatCellValue(`${thisYear}-06-15T12:00:00Z`, 'short-date', 'en-US', { timeZone: 'UTC' })
    ).toBe('Jun 15')
  })
})

describe('formatDateTimeColumn', () => {
  test('prints exactly what the datetime column format prints', () => {
    const instant = '2026-10-16T07:00:00Z'
    expect(formatDateTimeColumn(instant, 'en-US', 'Europe/Paris')).toBe(
      formatCellValue(instant, 'datetime', 'en-US', { timeZone: 'Europe/Paris' })
    )
    expect(formatDateTimeColumn(instant, 'en-US', 'Europe/Paris')).toContain('09:00')
  })

  test('a value that is no date prints as itself', () => {
    expect(formatDateTimeColumn('soon', 'en-US', 'UTC')).toBe('soon')
  })
})

describe('dateTimeGlueOf + formatDateTimeJoined', () => {
  const instant = '2025-03-20T14:05:00Z'

  test('the glue is the text between the date and the time of this runtime', () => {
    const glue = dateTimeGlueOf('en-US')
    expect(glue).toBeDefined()
    expect(formatDateTimeJoined(instant, 'en-US', glue!, 'UTC')).toBe(
      formatCellValue(instant, 'datetime', 'en-US', { timeZone: 'UTC' })
    )
    const french = dateTimeGlueOf('fr-FR')!
    expect(formatDateTimeJoined(instant, 'fr-FR', french, 'Europe/Paris')).toBe(
      formatCellValue(instant, 'datetime', 'fr-FR', { timeZone: 'Europe/Paris' })
    )
  })

  test('another glue gives the same date and time around it', () => {
    expect(formatDateTimeJoined(instant, 'en-US', ', ', 'UTC')).toMatch(/^Mar 20, 2025, 02:05\sPM$/)
  })

  test('a value that is no date prints as itself', () => {
    expect(formatDateTimeJoined('soon', 'en-US', ' at ', 'UTC')).toBe('soon')
  })
})

describe("formatCellValue — 'relative-time' in the largest whole unit", () => {
  const now = new Date('2026-10-09T12:00:00.000Z')
  const at = (offsetMs: number, locale = 'en-US') =>
    formatCellValue(new Date(now.getTime() + offsetMs).toISOString(), 'relative-time', locale, {
      now,
    })
  const MINUTE = 60_000
  const HOUR = 60 * MINUTE

  test('under a minute reads now, in the page language', () => {
    expect(at(-30_000)).toBe('now')
    expect(at(-30_000, 'fr-FR')).toBe('maintenant')
  })

  test('minutes and hours, backward and forward', () => {
    expect(at(-(5 * MINUTE + 10_000))).toBe('5 min. ago')
    expect(at(3 * HOUR + 10 * MINUTE)).toBe('in 3 hr.')
  })

  test('the neighbouring day by name, then days', () => {
    expect(at(-26 * HOUR)).toBe('yesterday')
    expect(at(26 * HOUR)).toBe('tomorrow')
    expect(at(-(73 * HOUR), 'fr-FR')).toMatch(/^il y a 3\s?j$/u)
  })
})

describe("formatCellValue — 'time-ms'", () => {
  test('the time of day to the millisecond in the operator zone, 24-hour in every language', () => {
    const value = '2026-10-09T12:03:07.425Z'
    expect(formatCellValue(value, 'time-ms', 'en-US', { timeZone: 'Europe/Paris' })).toBe(
      '14:03:07.425'
    )
    expect(
      formatCellValue('2026-10-09T00:03:07.005Z', 'time-ms', 'fr-FR', { timeZone: 'UTC' })
    ).toBe('00:03:07.005')
  })

  test('a value that names no instant prints as stored', () => {
    expect(formatCellValue('soon', 'time-ms', 'en-US')).toBe('soon')
  })
})

describe("formatCellValue — format: 'duration'", () => {
  test('reads a number as milliseconds by default', () => {
    expect(formatCellValue(180, 'duration', 'en-US')).toBe('180 ms')
    expect(formatCellValue(1400, 'duration', 'en-US')).toBe('1.4 s')
    expect(formatCellValue(138_000, 'duration', 'en-US')).toBe('2 min 18 s')
  })

  test("reads a duration field's stored seconds when told so", () => {
    expect(formatCellValue(138, 'duration', 'en-US', { durationUnit: 'seconds' })).toBe(
      '2 min 18 s'
    )
  })

  test('writes the decimal in the page locale', () => {
    expect(formatCellValue(1400, 'duration', 'fr-FR')).toBe('1,4 s')
  })

  test('prints an unreadable value as stored rather than inventing a duration', () => {
    expect(formatCellValue('soon', 'duration', 'en-US')).toBe('soon')
    expect(formatCellValue(-3, 'duration', 'en-US')).toBe('-3')
    expect(formatCellValue(null, 'duration', 'en-US')).toBe('')
  })
})

describe('day-relative-time', () => {
  const now = new Date('2026-10-17T09:45:00Z')
  const at = (iso: string, locale = 'en-US', timeZone = 'UTC') =>
    formatCellValue(iso, 'day-relative-time', locale, { timeZone, now })

  test('today and yesterday read as words, with a 24-hour time', () => {
    expect(at('2026-10-17T06:00:00Z')).toBe('Today 06:00')
    expect(at('2026-10-16T18:00:00Z')).toBe('Yesterday 18:00')
    expect(at('2026-10-16T18:00:00Z', 'fr-FR')).toBe('Hier 18:00')
  })

  test('an older day reads its day and month, the year only for another year', () => {
    expect(at('2026-10-13T07:30:00Z')).toBe('Oct 13, 07:30')
    expect(at('2026-10-13T07:30:00Z', 'en-GB')).toBe('13 Oct, 07:30')
    expect(at('2025-12-30T09:15:00Z')).toBe('Dec 30, 2025, 09:15')
  })

  test('the day is read in the operator zone', () => {
    expect(at('2026-10-16T23:30:00Z', 'en-US', 'Europe/Paris')).toBe('Today 01:30')
  })
})

describe('day-relative-time-seconds', () => {
  const now = new Date('2026-10-17T09:45:00Z')
  const at = (iso: string, locale = 'en-US') =>
    formatCellValue(iso, 'day-relative-time-seconds', locale, { timeZone: 'UTC', now })

  test('reads the day-relative stamp to the second', () => {
    expect(at('2026-10-17T06:00:07Z')).toBe('Today 06:00:07')
    expect(at('2026-10-13T07:30:05Z')).toBe('Oct 13, 07:30:05')
    expect(at('2026-10-16T18:00:09Z', 'fr-FR')).toBe('Hier 18:00:09')
  })
})

/**
 * The relative formats with a formatter built per call: the reference that the
 * shared path, which reads the kernel's memoised `relativeFormatterOf`, must match
 * byte for byte.
 */
const referenceRelativeDate = (value: string, locale: string, now: Date): string => {
  const diffDays = Math.floor((now.getTime() - new Date(value).getTime()) / 86_400_000)
  if (diffDays < 30) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-diffDays, 'day')
  }
  const phrase = new Intl.RelativeTimeFormat(locale, { numeric: 'always' })
  return diffDays < 365
    ? phrase.format(-Math.floor(diffDays / 30), 'month')
    : phrase.format(-Math.floor(diffDays / 365), 'year')
}

const referenceRelativeTime = (value: string, locale: string, now: Date): string => {
  const diff = new Date(value).getTime() - now.getTime()
  const magnitude = Math.abs(diff)
  const [unit, size] =
    magnitude >= 86_400_000
      ? (['day', 86_400_000] as const)
      : magnitude >= 3_600_000
        ? (['hour', 3_600_000] as const)
        : (['minute', 60_000] as const)
  const whole = Math.floor(magnitude / size)
  const count = whole === 0 ? 0 : Math.sign(diff) * whole
  const phrase = new Intl.RelativeTimeFormat(locale, { style: 'short', numeric: 'auto' })
  return count === 0 ? phrase.format(0, 'second') : phrase.format(count, unit)
}

describe('relative formats — memoised formatter matches a per-call one', () => {
  const now = new Date('2026-10-17T12:00:00Z')
  const offsetsMs = [
    -3 * 365 * 86_400_000,
    -400 * 86_400_000,
    -45 * 86_400_000,
    -29 * 86_400_000,
    -2 * 86_400_000,
    -86_400_000,
    -5 * 3_600_000,
    -90_000,
    -10_000,
    0,
    10_000,
    90_000,
    5 * 3_600_000,
    86_400_000,
    3 * 86_400_000,
  ]
  const locales = ['en-US', 'fr-FR', 'de-DE', 'es-ES', 'ja-JP', 'ar-EG']

  test.each(locales)('relative-date and relative-time read alike in %s', (locale) => {
    for (const offset of offsetsMs) {
      const value = new Date(now.getTime() + offset).toISOString()
      // Twice: the second call reads the memoised formatter.
      for (const _ of [0, 1]) {
        expect(formatCellValue(value, 'relative-date', locale, { now })).toBe(
          referenceRelativeDate(value, locale, now)
        )
        expect(formatCellValue(value, 'relative-time', locale, { now })).toBe(
          referenceRelativeTime(value, locale, now)
        )
      }
    }
  })
})
