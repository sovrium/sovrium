/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import {
  EMAIL_PATTERN,
  EMAIL_PATTERN_SOURCE,
  MAX_EMAIL_LENGTH,
  isBareMailbox,
  isSingleMailbox,
  isValidEmail,
} from './email-validation'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so an uncapped match would take over ten seconds while the correct code
 * takes a few milliseconds alone, so a second tells the two apart with load
 * headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only an uncapped match does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

describe('isValidEmail', () => {
  it('accepts well-formed addresses', () => {
    expect(isValidEmail('admin@example.com')).toBe(true)
    expect(isValidEmail('a.b+tag@sub.domain.co.example')).toBe(true)
  })

  it('rejects malformed addresses', () => {
    expect(isValidEmail('')).toBe(false)
    expect(isValidEmail('no-at-sign')).toBe(false)
    expect(isValidEmail('missing@tld')).toBe(false)
    expect(isValidEmail('has space@example.com')).toBe(false)
    expect(isValidEmail('@example.com')).toBe(false)
    expect(isValidEmail('user@')).toBe(false)
  })

  it('rejects addresses exceeding the RFC 5321 length cap', () => {
    const tooLong = `${'a'.repeat(MAX_EMAIL_LENGTH)}@example.com`
    expect(tooLong.length).toBeGreaterThan(MAX_EMAIL_LENGTH)
    expect(isValidEmail(tooLong)).toBe(false)
  })

  it('refuses an over-long address before the pattern runs, in bounded time', () => {
    // `'!@!.' + '!.'.repeat(n)` is the worst-case input for the un-guarded
    // pattern. The length cap must short-circuit BEFORE the regex runs: a
    // backtracking address pattern retries every dot of these 200,000
    // characters, quadratic and far past ten seconds, while the cap answers in
    // microseconds, so a one-second budget tells them apart under any load.
    const attack = `!@!.${'!.'.repeat(100_000)}`
    const { value, ms } = fastestRun(() => isValidEmail(attack))
    expect(value).toBe(false)
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })
})

describe('EMAIL_PATTERN', () => {
  it('is the shared constant used by Schema.pattern and client islands', () => {
    expect(EMAIL_PATTERN.test('admin@example.com')).toBe(true)
    expect(EMAIL_PATTERN.test('nope')).toBe(false)
  })
})

describe('isSingleMailbox', () => {
  it('accepts one bare address or one named address', () => {
    expect(isSingleMailbox('claire@atelier.example')).toBe(true)
    expect(isSingleMailbox('  claire@atelier.example ')).toBe(true)
    expect(isSingleMailbox('Claire Martin <claire@atelier.example>')).toBe(true)
  })

  it('refuses a list, whatever the separator', () => {
    expect(isSingleMailbox('a@x.test, b@y.example')).toBe(false)
    expect(isSingleMailbox('a@x.test; b@y.example')).toBe(false)
    expect(isSingleMailbox('a@x.test,')).toBe(false)
  })

  it('refuses a second address hidden in a display name or brackets', () => {
    expect(isSingleMailbox('b@y.example <a@x.test>')).toBe(false)
    expect(isSingleMailbox('Name, b@y.example <a@x.test>')).toBe(false)
    expect(isSingleMailbox('"Name" <a@x.test>')).toBe(false)
    expect(isSingleMailbox('<a@x.test> <b@y.example>')).toBe(false)
  })

  it('refuses what is not an address at all', () => {
    expect(isSingleMailbox('')).toBe(false)
    expect(isSingleMailbox('Claire')).toBe(false)
    expect(isSingleMailbox(`${'a'.repeat(600)}@x.test`)).toBe(false)
  })
})

describe('isBareMailbox', () => {
  it('accepts one bare address', () => {
    expect(isBareMailbox('claire@atelier.example')).toBe(true)
    expect(isBareMailbox('a.b+tag@sub.domain.co.example')).toBe(true)
  })

  it('refuses a display name, a list or address-list punctuation', () => {
    expect(isBareMailbox('Claire <claire@atelier.example>')).toBe(false)
    expect(isBareMailbox('a@x.test,b@y.example')).toBe(false)
    for (const mark of [',', ';', '<', '>', '"', '(', ')', '[', ']', '\\', ':']) {
      expect(isBareMailbox(`cla${mark}ire@atelier.example`)).toBe(false)
    }
  })

  it('refuses a control character, a line break or a NUL among them', () => {
    expect(isBareMailbox('claire@atelier.example\u0000')).toBe(false)
    expect(isBareMailbox('cla\u007Fire@atelier.example')).toBe(false)
    expect(isBareMailbox('claire@atelier.example\r\nBcc: x@y.example')).toBe(false)
  })

  it('refuses a value longer than an address can be', () => {
    expect(isBareMailbox(`${'a'.repeat(MAX_EMAIL_LENGTH)}@example.com`)).toBe(false)
  })
})

describe('EMAIL_PATTERN_SOURCE', () => {
  it('rebuilds the same pattern for a generated browser script', () => {
    const rebuilt = new RegExp(EMAIL_PATTERN_SOURCE)
    expect(rebuilt.test('admin@example.com')).toBe(true)
    expect(rebuilt.test('missing@tld')).toBe(false)
    expect(EMAIL_PATTERN_SOURCE).toBe(EMAIL_PATTERN.source)
  })
})

/**
 * The separation budget for a 1 MiB value, in milliseconds: a scan that
 * backtracked over it would take far past ten seconds, the bounded checks a
 * few milliseconds.
 */
const MEBIBYTE_BUDGET_MS = SEPARATION_BUDGET_MS

/** The fastest of three runs of `work`, in milliseconds (one slow run is load, not cost). */
const fastestOfThree = (work: () => unknown): number =>
  Math.min(
    ...[0, 1, 2].map(() => {
      const started = performance.now()
      work()
      return performance.now() - started
    })
  )

describe('the address checks on a 1 MiB value', () => {
  const dots = `a@${'.'.repeat(1 << 20)}@`
  const letters = 'a'.repeat(1 << 20)

  for (const [name, check] of [
    ['isValidEmail', isValidEmail],
    ['isBareMailbox', isBareMailbox],
    ['isSingleMailbox', isSingleMailbox],
  ] as const) {
    it(`${name} refuses it within ${String(MEBIBYTE_BUDGET_MS)} ms`, () => {
      for (const value of [dots, letters]) {
        expect(check(value)).toBe(false)
        expect(fastestOfThree(() => check(value))).toBeLessThan(MEBIBYTE_BUDGET_MS)
      }
    })
  }
})
