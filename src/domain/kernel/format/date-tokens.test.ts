/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  TOKENS,
  formatWithTokens,
  parseWithTokens,
  tokenizePattern,
  type DateTokenResult,
} from './date-tokens'

/**
 * Unwrap a success, failing loudly with the error code when the call did not
 * succeed. Keeps assertions reading as input -> output.
 */
const ok = <A>(result: DateTokenResult<A>): A => {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.message}`)
  return result.value
}

/** Error code of a failure, or `'<ok>'` when it unexpectedly succeeded. */
const errCode = (result: DateTokenResult<unknown>): string =>
  result.ok ? '<ok>' : result.error.code

/** 2026-03-07T14:30:45Z — a Saturday in March, before the EU DST switch. */
const MARCH = new Date('2026-03-07T14:30:45.000Z')

// ─── the four lowercase patterns ─────────────────────────────────────────

describe('patterns mixing MM the month and mm the minute', () => {
  /**
   * All four are lowercase, where `MM` is the month and `mm` the minute, so a
   * replace-chain that ignored case would confuse the two.
   */
  const CASES: ReadonlyArray<readonly [string, string]> = [
    ['yyyy-MM-dd', '2026-03-07'],
    ['yyyy-MM-dd HH:mm:ss', '2026-03-07 14:30:45'],
    ['yyyy/MM/dd HH:mm:ss', '2026/03/07 14:30:45'],
    ['dd/MM/yyyy HH:mm:ss', '07/03/2026 14:30:45'],
  ]

  test.each(CASES)('formats %s in UTC', (pattern, expected) => {
    expect(ok(formatWithTokens(MARCH, pattern))).toBe(expected)
  })

  test.each(CASES)('round-trips %s through parse', (pattern, rendered) => {
    const parsed = ok(parseWithTokens(rendered, pattern))
    expect(ok(formatWithTokens(parsed, pattern))).toBe(rendered)
  })

  test('parse recovers the exact instant for a full date-time pattern', () => {
    const parsed = ok(parseWithTokens('2026-03-07 14:30:45', 'yyyy-MM-dd HH:mm:ss'))
    expect(parsed.toISOString()).toBe('2026-03-07T14:30:45.000Z')
  })
})

// ─── locale names ────────────────────────────────────────────────────────

describe('locale-name tokens', () => {
  /**
   * A replace-chain would render `MMMM` as `0303`, because `/MM/g` matches
   * twice across it. A tokenizer consumes `MMMM` as one token.
   */
  test('MMMM renders a month NAME, not the month number written twice', () => {
    const out = ok(formatWithTokens(MARCH, 'MMMM'))
    expect(out).toBe('March')
    expect(out).not.toBe('0303')
  })

  test('MMM renders the short month name', () => {
    expect(ok(formatWithTokens(MARCH, 'MMM'))).toBe('Mar')
  })

  test('EEEE and EEE render weekday names', () => {
    expect(ok(formatWithTokens(MARCH, 'EEEE'))).toBe('Saturday')
    expect(ok(formatWithTokens(MARCH, 'EEE'))).toBe('Sat')
  })

  test('MMMM composes with numeric tokens without corrupting either', () => {
    expect(ok(formatWithTokens(MARCH, 'MMMM dd, yyyy'))).toBe('March 07, 2026')
  })

  test('French locale names the month and weekday in French', () => {
    expect(ok(formatWithTokens(MARCH, 'MMMM', { locale: 'fr-FR' }))).toBe('mars')
    expect(ok(formatWithTokens(MARCH, 'EEEE', { locale: 'fr-FR' }))).toBe('samedi')
  })

  test('locale changes ONLY the name tokens, never the numeric ones', () => {
    const pattern = 'dd/MM/yyyy'
    expect(ok(formatWithTokens(MARCH, pattern, { locale: 'fr-FR' }))).toBe(
      ok(formatWithTokens(MARCH, pattern, { locale: 'en-US' }))
    )
  })

  test('an invalid locale fails rather than silently falling back', () => {
    expect(errCode(formatWithTokens(MARCH, 'MMMM', { locale: 'not a locale!!' }))).toBe(
      'invalid-locale'
    )
  })
})

// ─── LDML aliasing: legacy spellings must not change output ──────────────

describe('legacy aliases', () => {
  test('YYYY and yyyy produce identical output', () => {
    expect(ok(formatWithTokens(MARCH, 'YYYY'))).toBe(ok(formatWithTokens(MARCH, 'yyyy')))
  })

  test('DD and dd produce identical output', () => {
    expect(ok(formatWithTokens(MARCH, 'DD'))).toBe(ok(formatWithTokens(MARCH, 'dd')))
  })

  test('the shipped uppercase pattern is byte-identical to its lowercase twin', () => {
    expect(ok(formatWithTokens(MARCH, 'YYYY-MM-DD'))).toBe(
      ok(formatWithTokens(MARCH, 'yyyy-MM-dd'))
    )
  })

  test('aliases parse identically too', () => {
    const viaLegacy = ok(parseWithTokens('2026-03-07', 'YYYY-MM-DD'))
    const viaCanonical = ok(parseWithTokens('2026-03-07', 'yyyy-MM-dd'))
    expect(viaLegacy.toISOString()).toBe(viaCanonical.toISOString())
  })
})

// ─── timezone awareness, including a DST boundary ────────────────────────

describe('timezone awareness', () => {
  test('a non-UTC zone shifts the rendered wall clock', () => {
    expect(ok(formatWithTokens(MARCH, 'HH:mm', { timezone: 'Europe/Paris' }))).toBe('15:30')
    expect(ok(formatWithTokens(MARCH, 'HH:mm'))).toBe('14:30')
  })

  test('a zone can roll the rendered DAY across a date boundary', () => {
    const lateUtc = new Date('2026-03-07T23:30:00.000Z')
    expect(ok(formatWithTokens(lateUtc, 'yyyy-MM-dd HH:mm', { timezone: 'Europe/Paris' }))).toBe(
      '2026-03-08 00:30'
    )
  })

  /**
   * Europe/Paris springs forward 2026-03-29 at 02:00 local (CET +1 -> CEST +2).
   * Thirty minutes of UTC either side of the transition must render an hour
   * apart in wall-clock terms — 01:30 then 03:30, with 02:xx never occurring.
   * A fixed-offset implementation renders 01:30 / 02:30 and fails here.
   */
  test('DST spring-forward: the 02:00 hour does not exist in Europe/Paris', () => {
    const before = new Date('2026-03-29T00:30:00.000Z')
    const after = new Date('2026-03-29T01:30:00.000Z')
    expect(ok(formatWithTokens(before, 'HH:mm', { timezone: 'Europe/Paris' }))).toBe('01:30')
    expect(ok(formatWithTokens(after, 'HH:mm', { timezone: 'Europe/Paris' }))).toBe('03:30')
  })

  test('DST autumn-back: the same wall hour repeats in Europe/Paris', () => {
    const first = new Date('2026-10-25T00:30:00.000Z')
    const second = new Date('2026-10-25T01:30:00.000Z')
    expect(ok(formatWithTokens(first, 'HH:mm', { timezone: 'Europe/Paris' }))).toBe('02:30')
    expect(ok(formatWithTokens(second, 'HH:mm', { timezone: 'Europe/Paris' }))).toBe('02:30')
  })

  test('offset differs by season, proving the zone is not a fixed offset', () => {
    const winter = new Date('2026-01-15T12:00:00.000Z')
    const summer = new Date('2026-06-15T12:00:00.000Z')
    expect(ok(formatWithTokens(winter, 'HH', { timezone: 'Europe/Paris' }))).toBe('13')
    expect(ok(formatWithTokens(summer, 'HH', { timezone: 'Europe/Paris' }))).toBe('14')
  })

  test('parse reads input as wall time IN the given zone', () => {
    const parsed = ok(
      parseWithTokens('2026-06-15 12:00:00', 'yyyy-MM-dd HH:mm:ss', {
        timezone: 'Europe/Paris',
      })
    )
    // 12:00 Paris in June is CEST (+2) -> 10:00Z
    expect(parsed.toISOString()).toBe('2026-06-15T10:00:00.000Z')
  })

  test('format(parse(x)) is identity across a DST boundary in a non-UTC zone', () => {
    const pattern = 'yyyy-MM-dd HH:mm:ss'
    const options = { timezone: 'Europe/Paris' }
    const wall = '2026-10-25 02:30:00'
    const parsed = ok(parseWithTokens(wall, pattern, options))
    expect(ok(formatWithTokens(parsed, pattern, options))).toBe(wall)
  })

  test('an invalid IANA zone fails on both format and parse', () => {
    expect(errCode(formatWithTokens(MARCH, 'yyyy', { timezone: 'Nope/Nope' }))).toBe(
      'invalid-timezone'
    )
    expect(errCode(parseWithTokens('2026', 'yyyy', { timezone: 'Nope/Nope' }))).toBe(
      'invalid-timezone'
    )
  })
})

// ─── the closed-set policy ───────────────────────────────────────────────

describe('closed token set', () => {
  test('an unrecognised letter is a loud error, never a pass-through', () => {
    const result = formatWithTokens(MARCH, 'yyyy-QQ')
    expect(errCode(result)).toBe('unknown-token')
    expect(result.ok).toBe(false)
  })

  /**
   * `D`, `h` and `A` are outside the closed set, so a pattern holding one is
   * refused rather than emitted literally.
   */
  test('tokens other date libraries spell and this set does not hold are rejected', () => {
    expect(errCode(formatWithTokens(MARCH, 'MMMM Do, YYYY'))).toBe('unknown-token')
    expect(errCode(formatWithTokens(MARCH, 'h:mm'))).toBe('unknown-token')
    expect(errCode(formatWithTokens(MARCH, 'HH:mm A'))).toBe('unknown-token')
  })

  test('a partially-consumed letter run still errors (MMMMM is not MMMM)', () => {
    expect(errCode(formatWithTokens(MARCH, 'MMMMM'))).toBe('unknown-token')
  })

  test('the error message names the offending token and lists the legal ones', () => {
    const result = formatWithTokens(MARCH, 'QQ')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.message).toContain('"Q"')
      expect(result.error.message).toContain('yyyy')
    }
  })

  test('non-letter punctuation passes through as a literal', () => {
    expect(ok(formatWithTokens(MARCH, 'dd.MM.yyyy'))).toBe('07.03.2026')
    expect(ok(formatWithTokens(MARCH, '[yyyy]'))).toBe('[2026]')
  })

  test('an empty pattern renders empty rather than failing', () => {
    expect(ok(formatWithTokens(MARCH, ''))).toBe('')
  })

  test('a pattern longer than the scanner bound is rejected', () => {
    expect(errCode(formatWithTokens(MARCH, 'x'.repeat(500)))).toBe('pattern-too-long')
  })
})

// ─── LDML single-quote literal escaping ──────────────────────────────────

describe('quoted literals', () => {
  test("quoted letters are emitted literally ('at')", () => {
    expect(ok(formatWithTokens(MARCH, "yyyy-MM-dd 'at' HH:mm"))).toBe('2026-03-07 at 14:30')
  })

  test('quoting is what makes an otherwise-illegal letter legal', () => {
    expect(errCode(formatWithTokens(MARCH, 'yyyy T HH'))).toBe('unknown-token')
    expect(ok(formatWithTokens(MARCH, "yyyy'T'HH"))).toBe('2026T14')
  })

  test("a doubled quote ('') emits one apostrophe", () => {
    expect(ok(formatWithTokens(MARCH, "yyyy''"))).toBe("2026'")
  })

  /**
   * A bare letter following an escaped apostrophe is still a reserved letter
   * (`s` is LDML's seconds). Emitting `2026's` requires quoting the `s` too —
   * the closed-set rule does not relax next to an escape.
   */
  test('a bare letter after an escaped quote is still rejected', () => {
    expect(errCode(formatWithTokens(MARCH, "yyyy''s"))).toBe('unknown-token')
    expect(ok(formatWithTokens(MARCH, "yyyy'''s'"))).toBe("2026's")
  })

  test('token text inside quotes is NOT substituted', () => {
    expect(ok(formatWithTokens(MARCH, "'yyyy'"))).toBe('yyyy')
  })

  test('an unterminated quote is an error', () => {
    expect(errCode(formatWithTokens(MARCH, "yyyy 'unterminated"))).toBe('unterminated-quote')
  })

  test('quoted literals must match exactly when parsing', () => {
    expect(ok(parseWithTokens('2026 at 14', "yyyy 'at' HH")).toISOString()).toBe(
      '2026-01-01T14:00:00.000Z'
    )
    expect(errCode(parseWithTokens('2026 ot 14', "yyyy 'at' HH"))).toBe('input-mismatch')
  })
})

// ─── parse rejection ─────────────────────────────────────────────────────

describe('parse rejects malformed input', () => {
  test('non-digits where digits are required', () => {
    expect(errCode(parseWithTokens('abcd-03-07', 'yyyy-MM-dd'))).toBe('input-mismatch')
  })

  test('a wrong literal separator', () => {
    expect(errCode(parseWithTokens('2026/03/07', 'yyyy-MM-dd'))).toBe('input-mismatch')
  })

  test('truncated input', () => {
    expect(errCode(parseWithTokens('2026-03', 'yyyy-MM-dd'))).toBe('input-mismatch')
  })

  test('trailing junk after a complete match', () => {
    expect(errCode(parseWithTokens('2026-03-07xyz', 'yyyy-MM-dd'))).toBe('input-mismatch')
  })

  test('empty input against a non-empty pattern', () => {
    expect(errCode(parseWithTokens('', 'yyyy-MM-dd'))).toBe('input-mismatch')
  })

  test('a field outside its range', () => {
    expect(errCode(parseWithTokens('2026-13-07', 'yyyy-MM-dd'))).toBe('out-of-range')
    expect(errCode(parseWithTokens('2026-03-07 25:00:00', 'yyyy-MM-dd HH:mm:ss'))).toBe(
      'out-of-range'
    )
  })

  /**
   * `DateTime.makeZoned` silently rolls 30 February forward to 2 March, so
   * without an explicit calendar check this input would parse "successfully"
   * to the wrong day.
   */
  test('a well-formed but non-existent calendar day', () => {
    expect(errCode(parseWithTokens('2026-02-30', 'yyyy-MM-dd'))).toBe('invalid-date')
    expect(errCode(parseWithTokens('2026-04-31', 'yyyy-MM-dd'))).toBe('invalid-date')
  })

  test('leap-year handling is real, not approximated', () => {
    expect(ok(parseWithTokens('2024-02-29', 'yyyy-MM-dd')).toISOString()).toBe(
      '2024-02-29T00:00:00.000Z'
    )
    expect(errCode(parseWithTokens('2026-02-29', 'yyyy-MM-dd'))).toBe('invalid-date')
  })

  test('a locale-name token cannot be parsed and says so', () => {
    expect(errCode(parseWithTokens('March 07', 'MMMM dd'))).toBe('unparseable-token')
  })

  test('absent fields default to the start of their period', () => {
    expect(ok(parseWithTokens('2026-03', 'yyyy-MM')).toISOString()).toBe('2026-03-01T00:00:00.000Z')
  })
})

// ─── the exported vocabulary ─────────────────────────────────────────────

describe('TOKENS', () => {
  test('exposes exactly the closed vocabulary', () => {
    expect(TOKENS.map((t) => t.token).sort()).toEqual(
      [
        'EEE',
        'EEEE',
        'HH',
        'MM',
        'MMM',
        'MMMM',
        'YYYY',
        'd',
        'D',
        'dd',
        'DD',
        'mm',
        'ss',
        'yyyy',
      ].sort()
    )
  })

  test('every alias points at a token that exists', () => {
    const names = new Set(TOKENS.map((t) => t.token))
    for (const token of TOKENS) {
      if (token.aliasOf !== undefined) expect(names.has(token.aliasOf)).toBe(true)
    }
  })

  test('exactly the locale-name tokens are marked unparseable', () => {
    expect(
      TOKENS.filter((t) => !t.parseable)
        .map((t) => t.token)
        .sort()
    ).toEqual(['D', 'EEE', 'EEEE', 'MMM', 'MMMM', 'd'].sort())
  })

  test('d and D print the day of month without a leading zero', () => {
    expect(ok(formatWithTokens(MARCH, 'D MMMM YYYY'))).toBe('7 March 2026')
    expect(ok(formatWithTokens(MARCH, 'd/MM'))).toBe('7/03')
  })

  test('every declared token actually tokenizes', () => {
    for (const token of TOKENS) {
      const result = tokenizePattern(token.token)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.value).toEqual([{ kind: 'token', token: token.token }])
      }
    }
  })
})
