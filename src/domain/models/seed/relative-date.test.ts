/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  expandRelativeDate,
  expandSeedStringValue,
  looksLikeToken,
  parseRelativeDateToken,
  pinRunAtToDay,
} from './relative-date'

/**
 * A fixed anchor instant. Deliberately mid-afternoon UTC so a `today` computed
 * in a western timezone would yield a DIFFERENT calendar date — that is the
 * regression the UTC rule exists for, and a midnight-UTC anchor would hide it.
 */
const RUN_AT = new Date('2026-06-15T14:30:00.000Z')

describe('parseRelativeDateToken', () => {
  test('parses a bare anchor with no offset', () => {
    expect(parseRelativeDateToken('{{today}}')).toEqual({ anchor: 'today', amount: 0, unit: 'd' })
    expect(parseRelativeDateToken('{{now}}')).toEqual({ anchor: 'now', amount: 0, unit: 'd' })
  })

  test('parses positive and negative offsets across every unit', () => {
    expect(parseRelativeDateToken('{{today+7d}}')).toEqual({
      anchor: 'today',
      amount: 7,
      unit: 'd',
    })
    expect(parseRelativeDateToken('{{today-30d}}')).toEqual({
      anchor: 'today',
      amount: -30,
      unit: 'd',
    })
    expect(parseRelativeDateToken('{{today+2w}}')).toEqual({
      anchor: 'today',
      amount: 2,
      unit: 'w',
    })
    expect(parseRelativeDateToken('{{now-6h}}')).toEqual({ anchor: 'now', amount: -6, unit: 'h' })
    expect(parseRelativeDateToken('{{now+45m}}')).toEqual({ anchor: 'now', amount: 45, unit: 'm' })
  })

  test('tolerates whitespace inside the braces', () => {
    expect(parseRelativeDateToken('{{ today + 7 d }}')).toEqual({
      anchor: 'today',
      amount: 7,
      unit: 'd',
    })
  })

  test('rejects an embedded token — the value must be the whole field', () => {
    // Rule 1 in the module docs: an embedded token cannot decide whether the
    // surrounding column wants a date or a sentence.
    expect(parseRelativeDateToken('Due {{today+7d}}')).toBeUndefined()
    expect(parseRelativeDateToken('{{today+7d}} is the date')).toBeUndefined()
  })

  test('rejects unknown anchors, unknown units and missing magnitudes', () => {
    expect(parseRelativeDateToken('{{tomorrow}}')).toBeUndefined()
    expect(parseRelativeDateToken('{{today+7y}}')).toBeUndefined()
    expect(parseRelativeDateToken('{{today+d}}')).toBeUndefined()
    expect(parseRelativeDateToken('{{today 7d}}')).toBeUndefined()
  })
})

describe('expandRelativeDate', () => {
  test('`today` renders a date-only value, `now` a full instant', () => {
    expect(expandRelativeDate({ anchor: 'today', amount: 0, unit: 'd' }, RUN_AT)).toBe('2026-06-15')
    expect(expandRelativeDate({ anchor: 'now', amount: 0, unit: 'd' }, RUN_AT)).toBe(
      '2026-06-15T14:30:00.000Z'
    )
  })

  test('offsets move the value in the expected direction and magnitude', () => {
    expect(expandRelativeDate({ anchor: 'today', amount: 7, unit: 'd' }, RUN_AT)).toBe('2026-06-22')
    expect(expandRelativeDate({ anchor: 'today', amount: -30, unit: 'd' }, RUN_AT)).toBe(
      '2026-05-16'
    )
    expect(expandRelativeDate({ anchor: 'today', amount: 2, unit: 'w' }, RUN_AT)).toBe('2026-06-29')
    expect(expandRelativeDate({ anchor: 'now', amount: -6, unit: 'h' }, RUN_AT)).toBe(
      '2026-06-15T08:30:00.000Z'
    )
  })

  test('a day offset crossing a month boundary rolls the month', () => {
    expect(expandRelativeDate({ anchor: 'today', amount: 20, unit: 'd' }, RUN_AT)).toBe(
      '2026-07-05'
    )
  })

  test('is computed in UTC regardless of the anchor time of day', () => {
    // 23:30 UTC on the 15th is already the 16th in Paris. A local-time
    // implementation would render 2026-06-16 here, and a machine in Paris would
    // disagree with one in UTC about what {{today}} means.
    const lateUtc = new Date('2026-06-15T23:30:00.000Z')
    expect(expandRelativeDate({ anchor: 'today', amount: 0, unit: 'd' }, lateUtc)).toBe(
      '2026-06-15'
    )
  })

  test('every row in one run shares the anchor instant', () => {
    // The point of passing `runAt` rather than reading the clock: two tables
    // seeded either side of midnight must not disagree about "today".
    const first = expandRelativeDate({ anchor: 'today', amount: 0, unit: 'd' }, RUN_AT)
    const second = expandRelativeDate({ anchor: 'today', amount: 0, unit: 'd' }, RUN_AT)
    expect(first).toBe(second)
  })
})

describe('looksLikeToken', () => {
  test('detects an unescaped brace pair', () => {
    expect(looksLikeToken('{{today}}')).toBe(true)
    expect(looksLikeToken('{{tomorrow}}')).toBe(true)
  })

  test('ordinary prose is not a token', () => {
    expect(looksLikeToken('Acme Corp')).toBe(false)
    expect(looksLikeToken('a { single brace }')).toBe(false)
  })

  test('an escaped value is not a token', () => {
    expect(looksLikeToken('\\{{today}}')).toBe(false)
  })
})

describe('expandSeedStringValue', () => {
  test('expands a well-formed token', () => {
    expect(expandSeedStringValue('{{today+7d}}', RUN_AT)).toEqual({
      ok: true,
      value: '2026-06-22',
    })
  })

  test('passes ordinary values through untouched', () => {
    expect(expandSeedStringValue('Acme Corp', RUN_AT)).toEqual({ ok: true, value: 'Acme Corp' })
  })

  test('strips the escape and stores the literal', () => {
    expect(expandSeedStringValue('\\{{today}}', RUN_AT)).toEqual({ ok: true, value: '{{today}}' })
  })

  test('REFUSES a malformed token rather than storing braces verbatim', () => {
    // Rule 2 in the module docs. Silently passing this through renders literal
    // braces on a live demo page, and nothing in the run reports a problem.
    // A missing unit is the likeliest real typo: `+7` reads as "seven of
    // something", and a lenient parser would have silently chosen days.
    const outcome = expandSeedStringValue('{{today+7}}', RUN_AT)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.reason).toContain('{{today+7}}')
      expect(outcome.reason).toContain('{{today+7d}}')
    }
  })

  test('whitespace around the offset is tolerated, not refused', () => {
    // The grammar allows optional whitespace, so this IS a legal token. The
    // refusal above must not be broad enough to reject readable spacing.
    expect(expandSeedStringValue('{{today +7d}}', RUN_AT)).toEqual({
      ok: true,
      value: '2026-06-22',
    })
  })

  test('the refusal names the escape hatch, so the author can opt out', () => {
    const outcome = expandSeedStringValue('{{unknown}}', RUN_AT)
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) {
      expect(outcome.reason).toContain('\\{{unknown}}')
    }
  })
})

describe('pinRunAtToDay', () => {
  test('moves the anchor onto the pinned day, keeping the time of day', () => {
    expect(pinRunAtToDay('2026-09-24', RUN_AT)?.toISOString()).toBe('2026-09-24T14:30:00.000Z')
  })

  test('a pinned day resolves {{today+12d}} across a month end', () => {
    const runAt = pinRunAtToDay('2026-09-24', RUN_AT)
    expect(runAt).toBeDefined()
    if (runAt)
      expect(expandSeedStringValue('{{today+12d}}', runAt)).toEqual({
        ok: true,
        value: '2026-10-06',
      })
  })

  test('a non-leap February rolls into March correctly', () => {
    const runAt = pinRunAtToDay('2026-02-20', RUN_AT)
    if (runAt)
      expect(expandSeedStringValue('{{today+12d}}', runAt)).toEqual({
        ok: true,
        value: '2026-03-04',
      })
  })

  test('refuses anything that is not a real calendar day', () => {
    expect(pinRunAtToDay('2026-02-30', RUN_AT)).toBeUndefined()
    expect(pinRunAtToDay('2026-13-01', RUN_AT)).toBeUndefined()
    expect(pinRunAtToDay('24/09/2026', RUN_AT)).toBeUndefined()
    expect(pinRunAtToDay('tomorrow', RUN_AT)).toBeUndefined()
    expect(pinRunAtToDay('', RUN_AT)).toBeUndefined()
  })
})

describe('a time of day on a relative date', () => {
  const runAt = new Date('2026-09-24T08:31:12.000Z')

  test('renders that time on the resolved day, in UTC', () => {
    expect(expandSeedStringValue('{{today+6d 14:00}}', runAt)).toEqual({
      ok: true,
      value: '2026-09-30T14:00:00.000Z',
    })
    expect(expandSeedStringValue('{{today 09:05}}', runAt)).toEqual({
      ok: true,
      value: '2026-09-24T09:05:00.000Z',
    })
  })

  test('refuses a time that is not a time of day, or one on `now`', () => {
    expect(expandSeedStringValue('{{today+1d 25:00}}', runAt).ok).toBe(false)
    expect(expandSeedStringValue('{{now 14:00}}', runAt).ok).toBe(false)
  })
})
