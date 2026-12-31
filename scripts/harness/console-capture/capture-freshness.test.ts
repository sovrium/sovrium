/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stale-sibling-scheme guard.
 *
 * Every claim here is about a pair of manifest entries, because that pair is
 * the only place the defect is visible: the scheme being written is fresh by
 * construction and the folder count is right, so a run reports a complete
 * corpus while half of nine folders is from another day.
 */

import { describe, expect, test } from 'bun:test'
import {
  disagreeingSchemes,
  formatAge,
  schemeCaptureGapMs,
  STALE_SIBLING_MS,
} from './capture-freshness'

const at = (iso: string) => ({ capturedAt: iso, cssWidth: 1440, dpr: 2 })

describe('disagreeingSchemes', () => {
  test('a dark entry from days ago beside a fresh light one', () => {
    // `--scheme light` is the ordinary recapture, so this is what every run
    // after the first one left behind.
    const found = disagreeingSchemes({
      light: at('2026-09-14T21:00:00.000Z'),
      dark: at('2026-09-11T02:27:43.000Z'),
    })
    expect(found?.schemes).toEqual(['dark', 'light'])
    expect(found?.reasons.join()).toContain('3d')
  })

  test('two schemes from one run are silent', () => {
    // Reading the FINISHED folder is what keeps a `--scheme both` run silent:
    // evaluated as each scheme is written, it would see the older sibling the
    // run is itself about to rewrite, and warn.
    expect(
      disagreeingSchemes({
        light: at('2026-09-14T21:00:00.000Z'),
        dark: at('2026-09-14T21:05:00.000Z'),
      })
    ).toBeUndefined()
  })

  test('a session-long gap is still silent', () => {
    // The nine dark folders sit 28 minutes after their light siblings on the
    // real corpus. A guard that cried there would be switched off in a day.
    expect(
      disagreeingSchemes({
        light: at('2026-09-14T20:37:00.000Z'),
        dark: at('2026-09-14T21:05:00.000Z'),
      })
    ).toBeUndefined()
  })

  test('a differing cssWidth disagrees however fresh the timestamps', () => {
    const found = disagreeingSchemes({
      light: at('2026-09-14T21:00:00.000Z'),
      dark: { ...at('2026-09-14T20:59:00.000Z'), cssWidth: 1817 },
    })
    expect(found?.reasons.join()).toContain('cssWidth')
  })

  test('a differing dpr disagrees too', () => {
    const found = disagreeingSchemes({
      light: at('2026-09-14T21:00:00.000Z'),
      dark: { ...at('2026-09-14T20:59:00.000Z'), dpr: 1 },
    })
    expect(found?.reasons.join()).toContain('dpr')
  })

  test('an entry with no capturedAt disagrees on that ground alone', () => {
    expect(
      disagreeingSchemes({
        light: at('2026-09-14T21:00:00.000Z'),
        dark: { cssWidth: 1440, dpr: 2 },
      })?.reasons
    ).toContain('an entry carries no capturedAt')
  })

  test('one scheme has nothing to disagree with', () => {
    // The ordinary case: only nine slugs have a dark board at all.
    expect(disagreeingSchemes({ light: at('2026-09-14T21:00:00.000Z') })).toBeUndefined()
    expect(disagreeingSchemes({})).toBeUndefined()
    expect(
      disagreeingSchemes({ light: at('2026-09-14T21:00:00.000Z'), dark: undefined })
    ).toBeUndefined()
  })

  test('the threshold is a parameter, and the default is an hour', () => {
    const halfHour = {
      light: at('2026-09-14T21:00:00.000Z'),
      dark: at('2026-09-14T20:30:00.000Z'),
    }
    expect(disagreeingSchemes(halfHour)).toBeUndefined()
    expect(disagreeingSchemes(halfHour, 60_000)?.schemes).toEqual(['dark', 'light'])
    expect(STALE_SIBLING_MS).toBe(3_600_000)
  })
})

describe('schemeCaptureGapMs', () => {
  test('is the spread between the two schemes', () => {
    expect(
      schemeCaptureGapMs({
        light: at('2026-09-14T21:00:00.000Z'),
        dark: at('2026-09-14T20:00:00.000Z'),
      })
    ).toBe(3_600_000)
  })

  test('a single scheme has no gap — that is a classification, not staleness', () => {
    // Only nine slugs have a dark board at all, so a one-scheme folder is the
    // ordinary case and must never be reported.
    expect(schemeCaptureGapMs({ light: at('2026-09-14T21:00:00.000Z') })).toBeUndefined()
    expect(schemeCaptureGapMs({})).toBeUndefined()
  })

  test('tolerates an absent or undated entry', () => {
    expect(
      schemeCaptureGapMs({ light: at('2026-09-14T21:00:00.000Z'), dark: undefined })
    ).toBeUndefined()
    expect(
      schemeCaptureGapMs({ light: at('2026-09-14T21:00:00.000Z'), dark: { cssWidth: 1440 } })
    ).toBeUndefined()
  })
})

describe('formatAge', () => {
  test('reads in whole units, largest first', () => {
    expect(formatAge(3 * 86_400_000 + 5 * 3_600_000)).toBe('3d 5h')
    expect(formatAge(2 * 3_600_000 + 30 * 60_000)).toBe('2h 30m')
    expect(formatAge(90_000)).toBe('2m')
  })

  test('never rounds a real age down to zero', () => {
    // `0m` would read as "captured just now", which is the opposite of what a
    // reported staleness means.
    expect(formatAge(1000)).toBe('1m')
  })
})
