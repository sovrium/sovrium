/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import Handlebars from 'handlebars'
import { registerHelpers } from './handlebars-helpers'

/**
 * Date helper behaviour, exercised through the REAL Handlebars boundary.
 *
 * Rendering rather than calling the implementations directly is deliberate:
 * the trailing `options` hash Handlebars appends to every invocation is where
 * the optional-argument bugs live, and a direct call would not reproduce it.
 * `Template Helper Drift` proves these names are registered; only these tests
 * prove they do the right thing with the right arity.
 */
const render = (template: string, context: Record<string, unknown> = {}): string => {
  const hbs = Handlebars.create()
  registerHelpers(hbs)
  return hbs.compile(template, { noEscape: true })(context)
}

/** A Sunday, 10:30:45 UTC — weekend on purpose, for the weekday predicates. */
const SUNDAY = '2026-03-15T10:30:45Z'

// ─── formatDate ──────────────────────────────────────────────────────────

describe('formatDate — closed token set', () => {
  test('MMMM renders the month NAME, not the month number written twice', () => {
    // Tokens are matched whole: a replace of `/MM/g` would match twice over
    // `MMMM` and render March as "0303".
    expect(render(`{{formatDate "${SUNDAY}" "MMMM"}}`)).toBe('March')
  })

  test('MMM renders the short month name', () => {
    expect(render(`{{formatDate "${SUNDAY}" "MMM"}}`)).toBe('Mar')
  })

  test('lowercase yyyy/dd are the canonical spelling', () => {
    expect(render(`{{formatDate "${SUNDAY}" "yyyy-MM-dd"}}`)).toBe('2026-03-15')
  })

  test('YYYY/DD aliases render byte-identically to the canonical spelling', () => {
    // "YYYY-MM-DD" is the commonest spelling.
    expect(render(`{{formatDate "${SUNDAY}" "YYYY-MM-DD"}}`)).toBe(
      render(`{{formatDate "${SUNDAY}" "yyyy-MM-dd"}}`)
    )
  })

  test('time tokens render 24-hour parts', () => {
    expect(render(`{{formatDate "${SUNDAY}" "HH:mm:ss"}}`)).toBe('10:30:45')
  })

  test('EEEE / EEE render weekday names', () => {
    expect(render(`{{formatDate "${SUNDAY}" "EEEE"}}`)).toBe('Sunday')
    expect(render(`{{formatDate "${SUNDAY}" "EEE"}}`)).toBe('Sun')
  })

  test('a quoted literal emits letters verbatim', () => {
    expect(render(`{{formatDate "${SUNDAY}" "dd 'de' MMMM"}}`)).toBe('15 de March')
  })

  test('an unknown token renders empty rather than a wrong date', () => {
    // "D", "h" and "A" are moment-isms outside the closed set. Failing loudly
    // (to empty) beats silently emitting a plausible-but-wrong string.
    expect(render(`{{formatDate "${SUNDAY}" "MMMM D, YYYY h:mm A"}}`)).toBe('')
  })

  test('unparseable input renders empty', () => {
    expect(render('{{formatDate "not-a-date" "yyyy"}}')).toBe('')
    expect(render('{{formatDate missing "yyyy"}}')).toBe('')
  })
})

describe('formatDate — optional timezone and locale', () => {
  test('two-argument form is unchanged and defaults to UTC', () => {
    expect(render(`{{formatDate "${SUNDAY}" "yyyy-MM-dd HH:mm"}}`)).toBe('2026-03-15 10:30')
  })

  test('third argument shifts the wall clock into an IANA zone', () => {
    // 23:30 UTC is already the next calendar day in Paris (UTC+1 in March).
    expect(render('{{formatDate "2026-03-15T23:30:00Z" "yyyy-MM-dd HH:mm" "Europe/Paris"}}')).toBe(
      '2026-03-16 00:30'
    )
  })

  test('fourth argument localises the NAME tokens', () => {
    expect(render(`{{formatDate "${SUNDAY}" "dd MMMM yyyy" "Europe/Paris" "fr-FR"}}`)).toBe(
      '15 mars 2026'
    )
  })

  test('an invalid timezone renders empty rather than falling back to UTC', () => {
    expect(render(`{{formatDate "${SUNDAY}" "yyyy" "Not/AZone"}}`)).toBe('')
  })
})

// ─── parseDate ───────────────────────────────────────────────────────────

describe('parseDate', () => {
  test('reads a non-ISO wall clock and returns an ISO instant', () => {
    expect(render('{{parseDate "15/03/2026" "dd/MM/yyyy"}}')).toBe('2026-03-15T00:00:00.000Z')
  })

  test('composes with formatDate to convert between layouts', () => {
    expect(render('{{formatDate (parseDate "15/03/2026" "dd/MM/yyyy") "MMMM dd, yyyy"}}')).toBe(
      'March 15, 2026'
    )
  })

  test('the optional timezone reads the input as wall time in that zone', () => {
    // Midnight in Paris is 23:00 UTC the previous day.
    expect(render('{{parseDate "15/03/2026" "dd/MM/yyyy" "Europe/Paris"}}')).toBe(
      '2026-03-14T23:00:00.000Z'
    )
  })

  test('input that does not match the pattern renders empty', () => {
    expect(render('{{parseDate "nonsense" "dd/MM/yyyy"}}')).toBe('')
  })

  test('an impossible calendar day is rejected rather than rolled forward', () => {
    expect(render('{{parseDate "30/02/2026" "dd/MM/yyyy"}}')).toBe('')
  })
})

// ─── arithmetic ──────────────────────────────────────────────────────────

describe('date arithmetic', () => {
  test('addDays shifts forward and composes inside formatDate', () => {
    expect(render(`{{formatDate (addDays "${SUNDAY}" 30) "yyyy-MM-dd"}}`)).toBe('2026-04-14')
  })

  test('subtractDays shifts backward', () => {
    expect(render(`{{formatDate (subtractDays "${SUNDAY}" 30) "yyyy-MM-dd"}}`)).toBe('2026-02-13')
  })

  test('addHours crosses a day boundary', () => {
    expect(render(`{{formatDate (addHours "${SUNDAY}" 14) "yyyy-MM-dd HH:mm"}}`)).toBe(
      '2026-03-16 00:30'
    )
  })

  test('subtractHours crosses a day boundary backward', () => {
    expect(render(`{{formatDate (subtractHours "${SUNDAY}" 11) "yyyy-MM-dd HH:mm"}}`)).toBe(
      '2026-03-14 23:30'
    )
  })

  test('addMinutes shifts by minutes', () => {
    expect(render(`{{formatDate (addMinutes "${SUNDAY}" 45) "HH:mm"}}`)).toBe('11:15')
  })

  test('subtractMinutes shifts backward by minutes', () => {
    expect(render(`{{formatDate (subtractMinutes "${SUNDAY}" 45) "HH:mm"}}`)).toBe('09:45')
  })

  test('subtractMinutes crosses a day boundary backward', () => {
    // The half-hour after midnight is where a minute shift stops being a
    // clock-face subtraction and has to move the calendar day too.
    expect(
      render('{{formatDate (subtractMinutes "2026-03-15T00:30:45Z" 31) "yyyy-MM-dd HH:mm"}}')
    ).toBe('2026-03-14 23:59')
  })

  test('addMonths and subtractMonths shift calendar months', () => {
    expect(render(`{{formatDate (addMonths "${SUNDAY}" 2) "yyyy-MM-dd"}}`)).toBe('2026-05-15')
    expect(render(`{{formatDate (subtractMonths "${SUNDAY}" 3) "yyyy-MM-dd"}}`)).toBe('2025-12-15')
  })

  test('addYears shifts calendar years', () => {
    expect(render(`{{formatDate (addYears "${SUNDAY}" 4) "yyyy-MM-dd"}}`)).toBe('2030-03-15')
  })

  test('subtractYears shifts calendar years backward', () => {
    expect(render(`{{formatDate (subtractYears "${SUNDAY}" 4) "yyyy-MM-dd"}}`)).toBe('2022-03-15')
  })

  test('subtractYears clamps a leap day onto the 28th rather than rolling into March', () => {
    // The calendar edge a year shift actually has — shifts here are anchored
    // in UTC, so there is no DST boundary to cross, but 29 February has no
    // counterpart in a common year. Clamping keeps the result in the month the
    // operator asked for; rolling forward to 1 March would silently land a
    // retention cutoff or an invoice date in the wrong month.
    expect(render('{{formatDate (subtractYears "2028-02-29T10:30:45Z" 1) "yyyy-MM-dd"}}')).toBe(
      '2027-02-28'
    )
    // Leap-to-leap keeps the 29th.
    expect(render('{{formatDate (subtractYears "2028-02-29T10:30:45Z" 4) "yyyy-MM-dd"}}')).toBe(
      '2024-02-29'
    )
  })

  test('a missing amount leaves the input unchanged rather than emitting NaN', () => {
    // The arity edge the drift check explicitly cannot catch: registration
    // proves the name resolves, not that a one-argument call behaves.
    expect(render(`{{addDays "${SUNDAY}"}}`)).toBe(SUNDAY)
    // Same edge on two signs with no other arity cover.
    expect(render(`{{subtractMinutes "${SUNDAY}"}}`)).toBe(SUNDAY)
    expect(render(`{{subtractYears "${SUNDAY}"}}`)).toBe(SUNDAY)
  })

  test('dateDiff counts whole days between two instants', () => {
    expect(render('{{dateDiff "2026-03-15T00:00:00Z" "2026-03-10T00:00:00Z"}}')).toBe('5')
    expect(render('{{dateDiff "2026-03-10T00:00:00Z" "2026-03-15T00:00:00Z"}}')).toBe('-5')
  })

  test('dateDiff on unreadable input yields 0', () => {
    expect(render('{{dateDiff "nope" "2026-03-10T00:00:00Z"}}')).toBe('0')
  })
})

// ─── truncation ──────────────────────────────────────────────────────────

describe('startOf / endOf', () => {
  test('startOf day truncates in UTC by default', () => {
    expect(render(`{{startOf "${SUNDAY}" "day"}}`)).toBe('2026-03-15T00:00:00.000Z')
  })

  test('startOf day truncates in the requested zone, not UTC', () => {
    // Midnight Paris on the 15th is 23:00 UTC on the 14th.
    expect(render(`{{startOf "${SUNDAY}" "day" "Europe/Paris"}}`)).toBe('2026-03-14T23:00:00.000Z')
  })

  test('endOf month lands on the final millisecond', () => {
    expect(render(`{{endOf "${SUNDAY}" "month"}}`)).toBe('2026-03-31T23:59:59.999Z')
  })

  test('startOf year and hour truncate at their unit', () => {
    expect(render(`{{startOf "${SUNDAY}" "year"}}`)).toBe('2026-01-01T00:00:00.000Z')
    expect(render(`{{startOf "${SUNDAY}" "hour"}}`)).toBe('2026-03-15T10:00:00.000Z')
  })

  test('an unrecognised unit renders empty rather than guessing', () => {
    expect(render(`{{startOf "${SUNDAY}" "fortnight"}}`)).toBe('')
  })

  test('a missing unit renders empty rather than leaking the options hash', () => {
    expect(render(`{{startOf "${SUNDAY}"}}`)).toBe('')
  })
})

// ─── weekday ─────────────────────────────────────────────────────────────

describe('weekday helpers', () => {
  test('dayOfWeek returns the full localised name', () => {
    expect(render(`{{dayOfWeek "${SUNDAY}"}}`)).toBe('Sunday')
    expect(render(`{{dayOfWeek "${SUNDAY}" "UTC" "fr-FR"}}`)).toBe('dimanche')
  })

  test('isWeekend / isWeekday are complements on a readable date', () => {
    expect(render(`{{isWeekend "${SUNDAY}"}}`)).toBe('true')
    expect(render(`{{isWeekday "${SUNDAY}"}}`)).toBe('false')
    expect(render('{{isWeekend "2026-03-18T10:00:00Z"}}')).toBe('false')
    expect(render('{{isWeekday "2026-03-18T10:00:00Z"}}')).toBe('true')
  })

  test('the timezone argument can move a date across the weekend boundary', () => {
    // 23:00 UTC Friday is already Saturday in Tokyo (UTC+9).
    expect(render('{{isWeekend "2026-03-20T23:00:00Z"}}')).toBe('false')
    expect(render('{{isWeekend "2026-03-20T23:00:00Z" "Asia/Tokyo"}}')).toBe('true')
  })

  test('BOTH predicates answer false for an unreadable date', () => {
    // Documented asymmetry: declining to answer beats inventing one.
    expect(render('{{isWeekend "nope"}}')).toBe('false')
    expect(render('{{isWeekday "nope"}}')).toBe('false')
  })
})

// ─── epoch ───────────────────────────────────────────────────────────────

describe('timestamp / fromTimestamp', () => {
  test('timestamp returns epoch MILLISECONDS', () => {
    expect(render(`{{timestamp "${SUNDAY}"}}`)).toBe('1773570645000')
  })

  test('fromTimestamp is the inverse and round-trips', () => {
    expect(render(`{{fromTimestamp (timestamp "${SUNDAY}")}}`)).toBe('2026-03-15T10:30:45.000Z')
  })

  test('unreadable input renders empty rather than NaN', () => {
    expect(render('{{timestamp "nope"}}')).toBe('')
    expect(render('{{fromTimestamp "nope"}}')).toBe('')
  })
})

// ─── now / today ─────────────────────────────────────────────────────────

describe('now / today', () => {
  test('now renders a full ISO 8601 instant', () => {
    expect(render('{{now}}')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })

  test('today renders a bare calendar date', () => {
    expect(render('{{today}}')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('today accepts an optional timezone without leaking the options hash', () => {
    expect(render('{{today "Asia/Tokyo"}}')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('a zero-argument helper must be PARENTHESISED to compose', () => {
    // Handlebars invokes a zero-argument helper only in HELPER position
    // (`{{now}}`). As an argument or inside a subexpression, a bare `now` is
    // resolved as a context PATH — undefined on an empty context — so the
    // whole expression renders empty. Parentheses force the helper call.
    //
    // This is pinned because it is a silent trap: the bare form renders an
    // empty date and raises nothing.
    expect(render('{{formatDate now "yyyy-MM-dd"}}')).toBe('')
    expect(render('{{formatDate (addDays now 1) "yyyy-MM-dd"}}')).toBe('')

    expect(render('{{formatDate (now) "yyyy-MM-dd"}}')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(render('{{formatDate (addDays (now) 1) "yyyy-MM-dd"}}')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
