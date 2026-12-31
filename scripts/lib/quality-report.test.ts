/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import {
  gatesNotRun,
  plannedGates,
  printSummary,
  QualityCheckFailedError,
  verdictLine,
} from './quality-report'
import type { CheckResult } from './quality-report'

/**
 * The close of a quality run, which is two different shapes depending on the
 * verdict — and the asymmetry is forced rather than chosen. T8's glyph set is
 * closed at `✓ ⚠ →` and carries no failure mark, because severity is the word
 * `Error:` and the stderr stream (T3), so a run with failures cannot be
 * rendered as a grouped-`✓` block at all.
 *
 * `printSummary` writes to the real stdout/stderr, so these tests capture the
 * streams rather than asserting on a returned string: the shape IS the bytes.
 */
const capture = async (
  effect: Effect.Effect<unknown, unknown, never>
): Promise<{ out: string; err: string; failed: boolean; exit: unknown }> => {
  const out: string[] = []
  const err: string[] = []
  const realLog = console.log
  const realWrite = process.stderr.write.bind(process.stderr)

  console.log = (...args: unknown[]) => out.push(args.map(String).join(' '))
  process.stderr.write = ((chunk: string) => {
    err.push(String(chunk))
    return true
  }) as typeof process.stderr.write

  const exit = await Effect.runPromiseExit(effect)

  console.log = realLog
  process.stderr.write = realWrite

  return { out: out.join('\n'), err: err.join(''), failed: exit._tag === 'Failure', exit }
}

const ok = (name: string, duration: number): CheckResult => ({ name, success: true, duration })
const bad = (name: string, duration: number): CheckResult => ({ name, success: false, duration })

describe('printSummary — green', () => {
  test('closes with the identity header and ONE total row, never a per-gate list', async () => {
    // T5: a phase renders once. Every verdict already went past as a stamped
    // journal line, so reprinting thirteen of them — without their clocks — is
    // the same information, worse.
    const { out } = await capture(printSummary([ok('Format', 1800), ok('ESLint', 2100)], 3900))

    expect(out).toContain('Sovrium quality v')
    expect(out).toContain('✓ 2 checks in 3.9s')
    expect(out).not.toContain('Format')
    expect(out).not.toContain('ESLint')
  })

  test('inflects the total against its noun (T29)', async () => {
    const { out } = await capture(printSummary([ok('Format', 1800)], 1800))
    expect(out).toContain('✓ 1 check in 1.8s')
    expect(out).not.toContain('check(s)')
  })

  test('renders durations over a minute in minutes', async () => {
    const { out } = await capture(printSummary([ok('Format', 1800)], 215_000))
    expect(out).toContain('3.6m')
  })

  test('regroups degradations so they cannot have scrolled away (T38)', async () => {
    const { out } = await capture(
      printSummary([ok('E2E Regression Tests', 0)], 10, ['E2E ran 0 specs'])
    )
    expect(out).toContain('⚠ E2E ran 0 specs')
  })
})

describe('printSummary — red', () => {
  test('a lone failure names the gate and the consequence, never a 1-of-1 ratio', async () => {
    // Under fail-fast only the failing gate runs, so `1 of 1 failed` would read
    // as "everything failed" when nothing else was attempted.
    const { err, failed } = await capture(printSummary([bad('Format', 7300)], 7300))

    expect(err).toContain('Error: Format failed — the run stopped there')
    expect(err).not.toContain('1 of 1')
    expect(failed).toBe(true)
  })

  test('several failures keep the ratio, which is true once every gate ran', async () => {
    const { err } = await capture(
      printSummary([ok('Format', 10), bad('ESLint', 20), bad('Knip', 30)], 60)
    )
    expect(err).toContain('of 3 failed')
  })

  test('the guidance verb matches what the command actually does', async () => {
    // `bun run format` REWRITES; `bun run lint` SHOWS. A grammatical sentence with
    // the wrong verb passes every pattern, which is why §12 lists this as
    // review-only — and why it gets a test instead.
    const { err } = await capture(printSummary([bad('Format', 10)], 10))
    expect(err).toContain('bun run format to rewrite the offending files')
  })

  test('names where the contract of the gate that stopped the run is written', async () => {
    const { err } = await capture(printSummary([ok('Format', 10), bad('TypeScript', 20)], 30))
    expect(err).toMatch(/Contract: docs\/architecture\/quality-gates\.md:\d+/)
  })

  test('the drift step points at the per-row contracts rather than its own', async () => {
    const { err } = await capture(printSummary([bad('Drift Checks', 20)], 20))
    expect(err).toContain('Contract: each drift report above names its own paragraph.')
  })

  test('fails the effect so the exit code carries the verdict (T33)', async () => {
    // Through `capture`, never a bare `runPromiseExit`. See the leak test below:
    // an uncaptured red summary writes a complete quality verdict to the REAL
    // stderr, and that line ends up inside another gate's failure report.
    const { exit, failed } = await capture(printSummary([bad('Knip', 10)], 10))
    expect(failed).toBe(true)
    expect(String(exit)).toContain(QualityCheckFailedError.name || 'QualityCheckFailed')
  })

  test('names the gate that STOPPED the run, not the first one to go red', async () => {
    // A `continueOnFailure` gate (the pipeline has none today; `Guide Config
    // Validation` was one until ADR-038) can be red while the run carries on, so the first failure is not the
    // blocking one. Naming it would hand the operator a command that reproduces
    // a different check than the one that stopped their run.
    const { err } = await capture(
      printSummary(
        [ok('Format', 10), bad('Some Non-Blocking Gate', 20), bad('Unit Tests', 41_000)],
        41_030
      )
    )
    // The guidance is the last line of the statement, and the assertion is on
    // that line alone: the detail block above it legitimately lists every red
    // gate, so a whole-stream `not.toContain` would be testing nothing.
    const guidance = err.trimEnd().split('\n').at(-1) ?? ''
    expect(guidance).toBe('Run bun test:unit to see the failures.')
  })
})

describe('printSummary — a stopped run', () => {
  const planned = ['Format', 'ESLint', 'TypeScript', 'Unit Tests', 'E2E Regression Tests']

  test('names every gate the run never reached, and gives no ratio', async () => {
    const { err } = await capture(
      printSummary([ok('Format', 10), bad('ESLint', 20)], 30, [], planned)
    )
    expect(err).toContain('Error: ESLint failed — the run stopped there, so 3 checks did not run.')
    expect(err).toContain('Not run: TypeScript, Unit Tests, E2E Regression Tests')
    expect(err).not.toContain('of 2 failed')
  })

  test('a run that reached every gate names none', async () => {
    const results = [...planned.slice(0, -1).map((name) => ok(name, 1)), bad(planned[4]!, 1)]
    const { err } = await capture(printSummary(results, 5, [], planned))
    expect(err).toContain('of 5 failed')
    expect(err).not.toContain('Not run:')
  })

  test('a green run prints no such line', async () => {
    const { out, err } = await capture(printSummary([ok('Format', 1)], 1, [], ['Format']))
    expect(`${out}${err}`).not.toContain('Not run:')
  })
})

describe('gatesNotRun', () => {
  test('a result carrying a runtime suffix counts as its gate', () => {
    const results = [ok('E2E Regression Tests (0 specs ran — see warning above)', 0)]
    expect(gatesNotRun(['E2E Regression Tests'], results)).toEqual([])
  })

  test('a prefix of another gate name is not that gate', () => {
    expect(gatesNotRun(['Unit Tests'], [ok('Unit Tests Extra', 0)])).toEqual(['Unit Tests'])
  })
})

describe('plannedGates', () => {
  const steps = [{ name: 'Format' }, { name: 'Knip' }]

  test('the steps, then the E2E gate', () => {
    expect(plannedGates(steps, {})).toEqual(['Format', 'Knip', 'E2E Regression Tests'])
  })

  test('--skip-e2e leaves the E2E gate out', () => {
    expect(plannedGates(steps, { skipE2E: true })).toEqual(['Format', 'Knip'])
  })

  test('single-file mode has no plan', () => {
    expect(plannedGates(steps, { file: 'a.ts' })).toEqual([])
  })
})

describe('printSummary — containment', () => {
  /**
   * A red summary is a fully-formed verdict — `Error: Knip failed — the run
   * stopped there, so the remaining checks did not run.` — written to the real
   * stderr. `check-quality.ts` reports a failing gate's child output VERBATIM, and the Unit Tests gate's child is `bun test`,
   * which runs THIS file. So one uncaptured call here would print that exact
   * sentence into the unit-test transcript, under the `unit-tests` tag of every
   * red run: an authoritative-looking verdict naming a gate that never ran,
   * inside the report of the gate that actually failed.
   *
   * Keyed on this file's own source rather than on a runtime stream, because
   * the leak is a CALL SHAPE: a `printSummary(` that is not an argument to
   * `capture(` escapes, and no assertion inside the test that made it can
   * observe that it did.
   */
  test('every printSummary call in this file goes through capture', async () => {
    const source = await Bun.file(import.meta.path).text()
    // Comments stripped first — this very block names the function — then
    // whitespace collapsed, so a call split across lines reads as one string.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\n]*/g, ' ')
      .replace(/\s+/g, ' ')

    // Composed rather than written out, so this test's own source does not
    // contain the thing it searches for and flag itself.
    const call = `printSummary${'('}`
    const escaping: string[] = []
    for (let at = code.indexOf(call); at !== -1; at = code.indexOf(call, at + 1)) {
      const before = code.slice(0, at).trimEnd()
      if (before.endsWith('capture(')) continue
      // The import binding is the one legitimate mention that is not a call.
      if (/import \{[^}]*$/.test(before)) continue
      escaping.push(code.slice(Math.max(0, at - 40), at + 20))
    }
    expect(escaping).toEqual([])
  })
})

describe('verdictLine — the last line, for a reader that keeps only the tail', () => {
  const planned = ['Format', 'ESLint', 'TypeScript', 'E2E Regression Tests']

  test('green names what ran against what was planned', () => {
    const results = planned.map((name) => ok(name, 1))
    expect(verdictLine(results, planned)).toBe('QUALITY: green 4/4')
  })

  test('red names the gate that stopped the run and how many never ran', () => {
    expect(verdictLine([ok('Format', 1), bad('ESLint', 1)], planned)).toBe(
      'QUALITY: red at ESLint, 2 not run'
    )
  })

  test('it is the LAST stdout line of both closes, so `tail -1` reads it', async () => {
    const green = await capture(printSummary([ok('Format', 1)], 1, [], ['Format']))
    expect(green.out.trim().split('\n').at(-1)).toBe('QUALITY: green 1/1')
    const red = await capture(printSummary([ok('Format', 1), bad('ESLint', 1)], 2, [], planned))
    expect(red.failed).toBe(true)
    expect(red.out.trim().split('\n').at(-1)).toBe('QUALITY: red at ESLint, 2 not run')
  })
})
