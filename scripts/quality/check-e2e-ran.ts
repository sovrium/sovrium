#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E "tests actually ran" floor gate
 *
 * Reads Playwright's JSON reporter output and asserts that the run EXECUTED
 * tests — enough of them to be plausible — rather than merely exiting 0.
 *
 * WHY THIS EXISTS
 * ---------------
 * A run can execute ZERO tests and exit 0: a runtime that loads no spec, a
 * `--grep` that matches nothing, a `testDir` misconfiguration, a `testMatch` that
 * stops matching, or a globalSetup that throws after the reporter has attached.
 * All of them read as green, and a gate that reports success having verified
 * nothing is worse than none (ADR-028 covers the runtime).
 *
 * `.github/workflows/ci.yml` runs a `json` reporter with
 * `PLAYWRIGHT_JSON_OUTPUT_NAME` and uploads the file as an artifact, while the
 * aggregate `test` job checks only `needs.e2e.result`, a job-level pass/fail.
 * This script is the report's reader.
 *
 * WHAT IT ASSERTS — AND WHAT IT DELIBERATELY DOES NOT
 * ---------------------------------------------------
 * Asserts: the report exists, parses, carries a `stats` block, and that
 * `expected + unexpected + flaky` (the tests that actually EXECUTED — `skipped`
 * is excluded by construction) is at or above a floor.
 *
 * Does NOT assert `unexpected === 0`. Pass/fail is the E2E step's own job and
 * it already fails the build. Folding it in here would give one check two
 * responsibilities and make its message ambiguous: "the suite did not run" and
 * "the suite ran and failed" are different diagnoses and deserve different
 * lines. Failure counts are REPORTED for context and never gate.
 *
 * A FLOOR, NOT AN EXACT COUNT
 * ---------------------------
 * An exact count would break CI on every added spec — the gate would be
 * weakened or skipped within a week, which is how gates die. The floor follows
 * the ratchet idiom of `.docs-property-demos-baseline` /
 * `BASELINE_MAX_KEYS` in `scripts/drift/check-docs-property-demos.ts`, with the
 * inequality reversed: raising it as the suite grows is routine, LOWERING it is
 * the edit that must never be casual, because lowering it is how a real
 * collapse gets absorbed.
 *
 * This gate is a catastrophic-silence detector, not a regression detector. It
 * is sized to catch "zero", "a tenth of the suite", and "the grep stopped
 * matching" — not "three specs were deleted".
 *
 * USAGE
 * -----
 *   bun run scripts/quality/check-e2e-ran.ts <report.json> [--floor N] [--label "..."]
 *     [--listed N] [--shard n/m]
 *
 * `--shard n/m` (the CI sweep runs as two shards): `--listed` is that shard's
 * own `--list --shard=n/m` count, and the absolute floors are shared out
 * between the shards (`floorForListed`, scripts/lib/e2e-floor.ts).
 *
 * Env fallbacks (so the same script serves the CI step and check-quality.ts):
 *   E2E_RAN_REPORT   path to the JSON report
 *   E2E_RAN_FLOOR    minimum executed-test count
 *   E2E_RAN_LABEL    human name for the run, used in messages
 *
 * Exit 0 = the suite executed at or above its floor. Exit 1 = anything else.
 */

import { readFile, rm } from 'node:fs/promises'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { E2E_FULL_SUITE_FLOOR, floorForListed, parseShard } from '../lib/e2e-floor'

// =============================================================================
// The ratchet
// =============================================================================

/**
 * Minimum tests the FULL CI sweep (`--grep "@regression|@packaging"`) must
 * execute.
 *
 * `playwright test --grep "@regression|@packaging" --list` prints the collected
 * count. Executed count is lower because specs self-skip at runtime (a sandbox
 * smoke skips without its secrets, the @packaging tier skips without a built
 * binary), so the floor sits well under the collected count: room for
 * legitimate skips and spec churn, while a 10x collapse or a zero still fails.
 *
 * RAISE this as the suite grows — that is routine and welcome. LOWERING it
 * means accepting that fewer tests now run, which is exactly the event this
 * gate exists to surface: the commit that lowers it must say which tests
 * stopped running and why.
 */
// The value lives in scripts/lib/e2e-floor.ts, shared with the reader of a local
// regression run; re-exported here for this gate's existing callers.
export { E2E_FULL_SUITE_FLOOR } from '../lib/e2e-floor'

/**
 * Minimum for the smart-E2E selection in `scripts/quality/check-quality.ts`.
 *
 * That path runs a CHANGE-DERIVED subset, so no fixed count is meaningful. The
 * only assertion that is both true and useful is "specs were selected, so at
 * least one test must have executed". `check-quality.ts` already warns loudly
 * when zero specs are SELECTED; this covers the different case where specs
 * were selected and the runner executed none of them.
 */
export const E2E_SELECTION_FLOOR = 1

// =============================================================================
// Report parsing
// =============================================================================

/** The subset of Playwright's JSON reporter output this gate reads. */
export interface RunStats {
  readonly expected: number
  readonly unexpected: number
  readonly flaky: number
  readonly skipped: number
  /** Wall-clock ms, as reported. Printed for context; never gates. */
  readonly durationMs: number
}

export type ParseOutcome =
  | { readonly ok: true; readonly stats: RunStats; readonly errors: readonly string[] }
  | { readonly ok: false; readonly reason: string }

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * Parse a Playwright JSON report into the counts this gate needs.
 *
 * Every failure path returns a REASON rather than throwing: a malformed or
 * absent report is itself a finding ("the run produced no readable evidence"),
 * not a crash, and the caller renders it with the same framing as a low count.
 */
export const parseReport = (raw: string | undefined): ParseOutcome => {
  if (raw === undefined) {
    return { ok: false, reason: 'the report file does not exist' }
  }
  if (raw.trim().length === 0) {
    return { ok: false, reason: 'the report file is empty' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, reason: `the report file is not valid JSON (${message})` }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'the report root is not a JSON object' }
  }

  const { stats } = parsed as { stats?: unknown }
  if (typeof stats !== 'object' || stats === null || Array.isArray(stats)) {
    return {
      ok: false,
      reason: 'the report has no `stats` block (not a Playwright JSON report?)',
    }
  }

  const record = stats as Record<string, unknown>
  const required = ['expected', 'unexpected', 'flaky', 'skipped'] as const
  const missing = required.filter((key) => !isFiniteNumber(record[key]))
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `\`stats\` is missing numeric field(s): ${missing.join(', ')}`,
    }
  }

  const rawErrors = (parsed as { errors?: unknown }).errors
  const errors = Array.isArray(rawErrors)
    ? rawErrors
        .map((entry) =>
          typeof entry === 'object' && entry !== null
            ? String((entry as { message?: unknown }).message ?? '')
            : String(entry)
        )
        .filter((message) => message.length > 0)
    : []

  return {
    ok: true,
    errors,
    stats: {
      expected: record['expected'] as number,
      unexpected: record['unexpected'] as number,
      flaky: record['flaky'] as number,
      skipped: record['skipped'] as number,
      durationMs: isFiniteNumber(record['duration']) ? (record['duration'] as number) : 0,
    },
  }
}

/**
 * Tests that actually EXECUTED. `skipped` is excluded on purpose — a suite
 * where every test is skipped verified nothing, and counting skips would let
 * exactly that pass.
 */
export const executedCount = (stats: RunStats): number =>
  stats.expected + stats.unexpected + stats.flaky

// =============================================================================
// Verdict
// =============================================================================

export interface Verdict {
  readonly ok: boolean
  readonly message: string
}

export interface EvaluateInput {
  readonly outcome: ParseOutcome
  readonly floor: number
  readonly label: string
  /** Where the report was expected. Named in failures so the fix is obvious. */
  readonly reportPath: string
}

const SILENT_GREEN_NOTE =
  '  A suite that exits 0 having executed nothing reports SUCCESS while verifying nothing.\n' +
  '  That is the failure this gate exists to catch — see ADR-028\n' +
  '  for the measurement that motivated it.'

/**
 * Decide whether a parsed run cleared its floor.
 *
 * Kept pure and separate from I/O so every branch is unit-testable — a gate
 * whose failure path has never been executed is not a gate.
 */
export const evaluateRun = (input: EvaluateInput): Verdict => {
  const { outcome, floor, label, reportPath } = input

  if (!outcome.ok) {
    return {
      ok: false,
      message:
        `E2E RAN GATE FAILED — ${label}: no usable test report.\n` +
        `  Expected a Playwright JSON report at: ${reportPath}\n` +
        `  Problem: ${outcome.reason}\n` +
        '  Without a report there is no evidence any test executed, so this cannot pass.\n' +
        '  Check that the run listed `json` in its `--reporter` flag and that\n' +
        '  PLAYWRIGHT_JSON_OUTPUT_NAME points at the path above.',
    }
  }

  const executed = executedCount(outcome.stats)
  const { expected, unexpected, flaky, skipped } = outcome.stats
  const breakdown =
    `expected=${expected} unexpected=${unexpected} flaky=${flaky} ` + `(skipped=${skipped})`

  if (executed === 0) {
    const reported =
      outcome.errors.length > 0
        ? `\n  The runner reported: ${outcome.errors.join(' | ')}`
        : '\n  The runner reported no error at all — it simply executed nothing.'
    return {
      ok: false,
      message:
        `E2E RAN GATE FAILED — ${label}: ZERO tests executed.\n` +
        `  Required: at least ${floor}. Executed: 0. Reported: ${breakdown}${reported}\n` +
        SILENT_GREEN_NOTE,
    }
  }

  if (executed < floor) {
    return {
      ok: false,
      message:
        `E2E RAN GATE FAILED — ${label}: only ${executed} test(s) executed, ` +
        `below the floor of ${floor}.\n` +
        `  Reported: ${breakdown}\n` +
        '  Either a large part of the suite stopped being collected (grep, testDir,\n' +
        '  testMatch, a crashed worker), or the suite legitimately shrank.\n' +
        '  If it legitimately shrank, LOWER the floor in scripts/quality/check-e2e-ran.ts and say\n' +
        '  in the commit which tests stopped running. Lowering it silently absorbs exactly\n' +
        '  what this gate is here to catch.',
    }
  }

  return {
    ok: true,
    message:
      `E2E ran gate passed — ${label}: ${executed} test(s) executed ` +
      `(floor ${floor}). Reported: ${breakdown}`,
  }
}

/**
 * Read a report off disk and judge it, consuming the file.
 *
 * The shared entry point for both call sites, so the "how do we treat a missing
 * file / a temp report" decision lives in ONE place rather than being re-decided
 * by each caller. The report is deleted after reading: it is a per-run temp
 * artifact in the `check-quality.ts` path, and a stale one left behind would let
 * a LATER run be judged on an EARLIER run's evidence — the same class of lie
 * this gate exists to catch.
 */
export const gateReportFile = async (input: {
  readonly reportPath: string
  readonly floor: number
  readonly label: string
  /** CI keeps the report as an uploaded artifact; the local path does not. */
  readonly consume?: boolean
}): Promise<Verdict> => {
  const raw = await readFile(input.reportPath, 'utf8').catch(() => undefined)
  if (input.consume === true) await rm(input.reportPath, { force: true })
  return evaluateRun({ ...input, outcome: parseReport(raw) })
}

// =============================================================================
// CLI
// =============================================================================

interface CliArgs {
  readonly reportPath: string
  readonly floor: number
  readonly label: string
}

export const parseCliArgs = (argv: readonly string[]): CliArgs | { readonly error: string } => {
  const positional: string[] = []
  let floor: number | undefined
  let label: string | undefined

  // `--listed N`: the count `playwright test --list` reported for the same grep
  // in the same job. The floor becomes a share of it (scripts/lib/e2e-floor.ts)
  // unless `--floor` set one; an unreadable count falls back to the absolute
  // floor, never to none. Taken out of argv first so its value is never read
  // as the report path.
  const listedAt = argv.indexOf('--listed')
  const shardAt = argv.indexOf('--shard')
  const valueIndexes = new Set([listedAt, shardAt].flatMap((i) => (i >= 0 ? [i, i + 1] : [])))
  const rest = argv.filter((_, index) => !valueIndexes.has(index))
  // `--shard n/m`: the floor's absolute numbers are this shard's share. An
  // unreadable value is refused rather than read as an unsharded run, which
  // would hold one shard to the whole suite's floor and fail it.
  const shard = shardAt >= 0 ? parseShard(argv[shardAt + 1]) : undefined
  if (shardAt >= 0 && shard === undefined) {
    return { error: `--shard expects n/m with 1 <= n <= m, got: ${String(argv[shardAt + 1])}` }
  }

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (arg === '--floor') {
      const value = Number(rest[index + 1])
      if (!Number.isFinite(value) || value < 0) {
        return { error: `--floor expects a non-negative number, got: ${String(rest[index + 1])}` }
      }
      floor = value
      index += 1
    } else if (arg === '--label') {
      label = rest[index + 1]
      index += 1
    } else if (arg !== undefined && !arg.startsWith('--')) {
      positional.push(arg)
    }
  }
  if (listedAt >= 0) {
    const listed = Number(argv[listedAt + 1])
    floor ??= floorForListed(Number.isFinite(listed) ? listed : undefined, shard?.total)
  } else if (shard !== undefined) {
    floor ??= floorForListed(undefined, shard.total)
  }

  const reportPath = positional[0] ?? process.env['E2E_RAN_REPORT']
  if (reportPath === undefined || reportPath.length === 0) {
    return {
      error:
        'No report path given.\n' +
        '  Usage: bun run scripts/quality/check-e2e-ran.ts <report.json> [--floor N] [--label "..."]\n' +
        '  (or set E2E_RAN_REPORT)',
    }
  }

  const envFloor = process.env['E2E_RAN_FLOOR']
  const resolvedFloor =
    floor ?? (envFloor !== undefined && envFloor.length > 0 ? Number(envFloor) : undefined)
  if (resolvedFloor !== undefined && !Number.isFinite(resolvedFloor)) {
    return { error: `E2E_RAN_FLOOR is not a number: ${String(envFloor)}` }
  }

  return {
    reportPath,
    floor: resolvedFloor ?? E2E_FULL_SUITE_FLOOR,
    label: label ?? process.env['E2E_RAN_LABEL'] ?? 'E2E suite',
  }
}

const main = async (): Promise<void> => {
  const args = parseCliArgs(process.argv.slice(2))
  if ('error' in args) {
    printStderr(args.error)
    process.exit(1)
  }

  const raw = await readFile(args.reportPath, 'utf8').catch(() => undefined)
  const verdict = evaluateRun({
    outcome: parseReport(raw),
    floor: args.floor,
    label: args.label,
    reportPath: args.reportPath,
  })

  if (verdict.ok) {
    console.log(verdict.message)
    return
  }

  printStderr(verdict.message)
  process.exit(1)
}

if (import.meta.main) {
  await main()
}
