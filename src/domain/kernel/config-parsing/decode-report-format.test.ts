/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formatDecodeReport,
  messageAsConfigFinding,
  messageLinesAsConfigFindings,
  toConfigFindings,
} from './decode-report-format'
import type { DecodeFinding } from './decode-findings'

const NO_REFS: ReadonlyMap<string, string> = new Map()

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so a quadratic scan would take over ten seconds while the correct code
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
 * load explains that; only a quadratic scan does).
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

describe('formatDecodeReport', () => {
  test('prints a decoder message verbatim under the report indentation', () => {
    const finding: DecodeFinding = {
      kind: 'decoder-message',
      path: 'a',
      lines: ['Expected string', '  at ["a"]'],
    }
    expect(formatDecodeReport([finding], NO_REFS)).toEqual(['  Expected string', '    at ["a"]'])
  })

  test('names the partial a finding came from', () => {
    const finding: DecodeFinding = {
      kind: 'check-failure',
      path: 'pages[0].name',
      message: 'Bad name',
    }
    const refs = new Map([['pages[0]', 'pages/home.yaml']])
    expect(formatDecodeReport([finding], refs)).toEqual([
      '  Bad name',
      '    at pages[0].name  (home.yaml)',
    ])
  })
})

describe('toConfigFindings — the echo rule', () => {
  test('drops the rejected value of a union mismatch but keeps its variants', () => {
    const finding: DecodeFinding = {
      kind: 'union-mismatch',
      path: 'x',
      expected: 'Action',
      variants: ['Navigate', 'Open Sheet'],
      got: '"secret"',
    }
    expect(toConfigFindings([finding], NO_REFS)).toEqual([
      {
        path: 'x',
        message: 'Expected Action',
        accepted: ['Navigate', 'Open Sheet'],
        severity: 'error',
      },
    ])
  })
})

/**
 * The readable form of the linear scan, kept as an ORACLE.
 *
 * It is quadratic on the input the timing test feeds the scan, which is the
 * whole point: it can still say what the right answer is on every input small
 * enough for it to answer at all, and the scan must agree with it everywhere.
 */
const readableForm = (message: string): string =>
  message
    .split('\n')
    .map((line) => line.replace(/, got .*$/, ''))
    .join('\n')

describe('messageAsConfigFinding — the clause strip is linear', () => {
  test('agrees with the readable form on every shape the decoder can emit', () => {
    const cases = [
      'Expected array | undefined, got {"STRIPE_SECRET_KEY":"sk_live_x"}',
      'Expected array, got {"note":"x, got y"}',
      'Expected string, got "a"\nExpected number, got 2',
      'Two tables are named `leads`',
      '',
      ', got ',
      // A CRLF-authored config: `split('\n')` leaves the `\r`, so `$` never
      // matches after the clause and the clause survives.
      'Expected string, got "a"\r',
      // A terminator BETWEEN two clauses — the strip lands on the second.
      'a, got X\r, got Y',
      'a, got X\u2028, got Y',
      // Terminators `split('\n')` does not split on, alone on the line.
      ', got x\u2029',
      '\r, got x',
    ] as const

    expect(cases.map((message) => messageAsConfigFinding(message).message)).toEqual(
      cases.map(readableForm)
    )
  })

  test('answers a 480 KB run of the clause in linear time', () => {
    // The strip is linear in the message, whose length belongs to whoever wrote
    // the config. A scan that restarted at each of the 80,000 occurrences would
    // take many seconds; the linear one takes well under a millisecond, so a
    // one-second budget tells them apart under any load.
    const pathological = `${', got '.repeat(80_000)}\r`

    const { value, ms } = fastestRun(() => messageAsConfigFinding(pathological))
    const { message } = value
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)

    // The `\r` means nothing is strippable.
    expect(message).toBe(pathological)
  })

  test('the readable form confirms that answer, at a size it can still answer', () => {
    // The timing test asserts an expected output on an input too large for the
    // oracle. This pins the same SHAPE where the oracle is cheap, so the two
    // tests together say the scan is both fast AND right on it.
    const shape = `${', got '.repeat(50)}\r`

    expect(messageAsConfigFinding(shape).message).toBe(readableForm(shape))
  })
})

describe('messageLinesAsConfigFindings', () => {
  test('pairs a decoder message with the at-line locating it', () => {
    expect(
      messageLinesAsConfigFindings([
        'Expected a value with a length of at most 60, got "a very long title"',
        '  at ["pages"][0]["meta"]["title"]',
      ])
    ).toEqual([
      {
        path: 'pages[0].meta.title',
        message: 'Expected a value with a length of at most 60 (at pages[0].meta.title)',
        severity: 'error',
      },
    ])
  })

  test('keeps a message with no at-line as a config-wide finding', () => {
    expect(messageLinesAsConfigFindings(['Two tables are named `leads`'])).toEqual([
      messageAsConfigFinding('Two tables are named `leads`'),
    ])
  })
})
