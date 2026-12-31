/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DateTime } from 'effect'
import {
  calendarDayIn,
  minuteOf,
  repeatingTemplatesOf,
  resolveTemplateValues,
  scheduledMinuteAt,
  templateChoiceOf,
} from './record-template-service'
import type { RecordTemplate } from './record-template'

const bug: RecordTemplate = { name: 'bug_report', default: true, values: { status: 'triage' } }
const question: RecordTemplate = { name: 'question' }
const weekly: RecordTemplate = {
  name: 'weekly_review',
  repeat: { cron: '0 9 * * 1', timezone: 'Europe/Paris' },
}

describe('templateChoiceOf', () => {
  const table = { name: 'tickets', templates: [bug, question] }

  test('a named template is chosen, an unknown one is unknown', () => {
    expect(templateChoiceOf(table, 'question')).toEqual({ kind: 'template', template: question })
    expect(templateChoiceOf(table, 'idea')).toEqual({ kind: 'unknown' })
  })

  test('no key takes the default, null takes none', () => {
    expect(templateChoiceOf(table, undefined)).toEqual({ kind: 'template', template: bug })
    expect(templateChoiceOf(table, null)).toEqual({ kind: 'none' })
  })

  test('a table without templates ignores the key, as before templates existed', () => {
    expect(templateChoiceOf({ name: 'tickets' }, 'question')).toEqual({ kind: 'none' })
    expect(templateChoiceOf({ name: 'tickets', templates: [question] }, undefined)).toEqual({
      kind: 'none',
    })
  })
})

describe('resolveTemplateValues', () => {
  const now = new Date('2026-11-15T23:30:00Z')

  test('replaces the tokens, $today in the app time zone', () => {
    expect(
      resolveTemplateValues(
        { reporter: '$currentUser', on: '$today', at: '$now', status: 'triage' },
        { userId: 'u1', now, timeZone: 'Europe/Paris' }
      )
    ).toEqual({
      reporter: 'u1',
      on: '2026-11-16',
      at: '2026-11-15T23:30:00.000Z',
      status: 'triage',
    })
  })

  test('$currentUser with no person behind the create writes nothing', () => {
    expect(
      resolveTemplateValues(
        { reporter: '$currentUser' },
        { userId: undefined, now, timeZone: 'UTC' }
      )
    ).toEqual({})
  })
})

describe('calendarDayIn', () => {
  test('reads the day of the zone, falling back to UTC for an unknown zone', () => {
    const at = new Date('2026-03-29T00:30:00Z')
    expect(calendarDayIn(at, 'America/New_York')).toBe('2026-03-28')
    expect(calendarDayIn(at, 'Mars/Olympus')).toBe('2026-03-29')
  })
})

/** Whether a repeating template is due at the minute of `at`. */
const isDueAt = (template: RecordTemplate, at: Date, zone: string) =>
  scheduledMinuteAt(template, at, zone) !== undefined

describe('repeating templates', () => {
  test('lists the templates that repeat, with their table', () => {
    expect(
      repeatingTemplatesOf({ tables: [{ name: 'tickets', templates: [bug, weekly] }] })
    ).toEqual([{ tableName: 'tickets', template: weekly }])
  })

  test('Monday 09:00 in Paris is 08:00 UTC in November, and no other minute is due', () => {
    expect(isDueAt(weekly, new Date('2026-11-16T08:00:00Z'), 'UTC')).toBe(true)
    expect(isDueAt(weekly, new Date('2026-11-16T08:00:45Z'), 'UTC')).toBe(true)
    expect(isDueAt(weekly, new Date('2026-11-16T09:00:00Z'), 'UTC')).toBe(false)
    expect(isDueAt(weekly, new Date('2026-11-17T08:00:00Z'), 'UTC')).toBe(false)
  })

  test('a cron with no zone is read in the fallback zone', () => {
    const daily: RecordTemplate = { name: 'daily', repeat: { cron: '0 9 * * *' } }
    expect(isDueAt(daily, new Date('2026-07-01T07:00:00Z'), 'Europe/Paris')).toBe(true)
    expect(isDueAt(daily, new Date('2026-07-01T09:00:00Z'), 'Europe/Paris')).toBe(false)
  })

  test('a template without repeat is never due', () => {
    expect(isDueAt(question, new Date('2026-11-16T08:00:00Z'), 'UTC')).toBe(false)
  })

  test('minuteOf drops seconds and milliseconds', () => {
    expect(minuteOf(new Date('2026-11-16T08:00:59.999Z')).toISOString()).toBe(
      '2026-11-16T08:00:00.000Z'
    )
  })
})

/** An instant, read with Effect `DateTime`. */
const instant = (iso: string): Date => DateTime.toDateUtc(DateTime.makeUnsafe(iso))

/** The local minute a run is keyed by, as the UTC instant with its wall-clock parts. */
const localMinute = (wall: string): Date => instant(`${wall}:00Z`)

describe('repeating across a change of the clocks, in Europe/Paris', () => {
  // Sunday at 02:30: a time the clocks show twice in October and skip in March.
  const sundayNight: RecordTemplate = {
    name: 'sunday_night',
    repeat: { cron: '30 2 * * 0', timezone: 'Europe/Paris' },
  }

  test('when the clocks go back, a local time shown twice runs at its first occurrence only', () => {
    // 02:30 CEST is 00:30 UTC; 02:30 CET, an hour later, is 01:30 UTC.
    expect(scheduledMinuteAt(sundayNight, instant('2026-10-25T00:30:00Z'), 'UTC')).toEqual(
      localMinute('2026-10-25T02:30')
    )
    expect(scheduledMinuteAt(sundayNight, instant('2026-10-25T01:30:00Z'), 'UTC')).toBeUndefined()
    expect(scheduledMinuteAt(sundayNight, instant('2026-10-25T01:31:00Z'), 'UTC')).toBeUndefined()
  })

  test('when the clocks go forward, a skipped local time runs at the first minute after the gap', () => {
    // 01:59 CET (00:59 UTC) is followed by 03:00 CEST (01:00 UTC): 02:30 never shows.
    expect(scheduledMinuteAt(sundayNight, instant('2026-03-29T00:59:00Z'), 'UTC')).toBeUndefined()
    expect(scheduledMinuteAt(sundayNight, instant('2026-03-29T01:00:00Z'), 'UTC')).toEqual(
      localMinute('2026-03-29T02:30')
    )
    expect(scheduledMinuteAt(sundayNight, instant('2026-03-29T01:01:00Z'), 'UTC')).toBeUndefined()
  })

  test('the ledger key is the local minute: two ticks of one minute share it, a week apart do not', () => {
    const first = scheduledMinuteAt(weekly, instant('2026-11-16T08:00:00Z'), 'UTC')
    expect(first).toEqual(localMinute('2026-11-16T09:00'))
    expect(scheduledMinuteAt(weekly, instant('2026-11-16T08:00:45Z'), 'UTC')).toEqual(first)
    expect(scheduledMinuteAt(weekly, instant('2026-11-23T08:00:00Z'), 'UTC')).toEqual(
      localMinute('2026-11-23T09:00')
    )
  })

  test('a minute the clocks do not touch runs as before, on either side of a change', () => {
    const daily: RecordTemplate = {
      name: 'daily',
      repeat: { cron: '0 9 * * *', timezone: 'Europe/Paris' },
    }
    expect(scheduledMinuteAt(daily, instant('2026-10-24T07:00:00Z'), 'UTC')).toEqual(
      localMinute('2026-10-24T09:00')
    )
    expect(scheduledMinuteAt(daily, instant('2026-10-25T08:00:00Z'), 'UTC')).toEqual(
      localMinute('2026-10-25T09:00')
    )
  })
})
