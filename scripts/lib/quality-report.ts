/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { inflect, printFailure, printLine } from '@/infrastructure/logging/cli-output'
import { gateContractLine } from './gate-contract'
import { gateRow, toolBanner, toolFailure } from './tool-output'

/**
 * Check result with timing information
 */
export interface CheckResult {
  readonly name: string
  readonly success: boolean
  readonly duration: number
  readonly error?: string
}

/**
 * Quality check failed error
 */
export class QualityCheckFailedError extends Data.TaggedError('QualityCheckFailedError')<{
  readonly checks: readonly CheckResult[]
}> {}

/** The gate the pipeline runs after its steps, when nothing stopped it first. */
const E2E_GATE = 'E2E Regression Tests'

/** Every gate this run planned, in order: an empty plan in single-file mode, which has none. */
export const plannedGates = (
  steps: readonly { readonly name: string }[],
  options: { readonly file?: string; readonly skipE2E?: boolean }
): readonly string[] =>
  options.file !== undefined
    ? []
    : [...steps.map(({ name }) => name), ...(options.skipE2E === true ? [] : [E2E_GATE])]

/**
 * The planned gates with no result. A gate's result name may carry a suffix the
 * pipeline composes at runtime (`E2E Regression Tests (0 specs ran …)`).
 */
export const gatesNotRun = (
  planned: readonly string[],
  results: readonly CheckResult[]
): readonly string[] =>
  planned.filter(
    (name) => !results.some(({ name: ran }) => ran === name || ran.startsWith(`${name} (`))
  )

/**
 * The run's last line, alone on stdout, for a reader that keeps only the tail
 * (`bun run quality --wait 2>&1 | tail -1`, the `integrate-lanes` recipe):
 * `QUALITY: green <ran>/<planned>` or `QUALITY: red at <the gate that stopped
 * the run>, <n> not run`. The gate named is the LAST failure, as in
 * {@link remediation}. No such line means no verdict was reached (a crash, or
 * a change with nothing to check).
 */
export const verdictLine = (
  results: readonly CheckResult[],
  planned: readonly string[] = []
): string => {
  const failed = results.filter((result) => !result.success)
  const stopper = failed[failed.length - 1]
  return stopper === undefined
    ? `QUALITY: green ${results.length}/${Math.max(planned.length, results.length)}`
    : `QUALITY: red at ${stopper.name}, ${gatesNotRun(planned, results).length} not run`
}

/**
 * Close a quality run.
 *
 * GREEN closes with a BANNER (T4): the `Sovrium quality v…` identity header,
 * then any degradations as `⚠` rows, then one `✓` row per check. RED closes
 * with a STATEMENT instead (T21), and that asymmetry is forced rather than
 * chosen: T8's glyph set is closed at `✓ ⚠ →` and carries no failure mark,
 * because severity is the word `Error:` and the stderr stream (T3). A run with
 * failures therefore cannot be rendered as a grouped-`✓` block at all.
 *
 * The per-check verdicts are NOT repeated here beyond that. Every one of them
 * already went past as a stamped journal line while the run was happening; the
 * close names the shape of the run, not its transcript. The exception is what
 * has no journal line at all: the gates a failure stopped the run before
 * reaching, named so that a partial run can never read as a nearly green one.
 */
export const printSummary = (
  results: readonly CheckResult[],
  overallDuration: number,
  warnings: readonly string[] = [],
  planned: readonly string[] = []
) =>
  Effect.gen(function* () {
    const failed = results.filter((result) => !result.success)

    if (failed.length === 0) {
      // NO per-gate rows. Every verdict already went past as a stamped journal
      // line, and T5 says a phase renders ONCE — printing thirteen of them
      // again, without their clocks, is the same information worse.
      //
      // The `⚠` block is the exception, and it is the banner's whole remaining
      // job besides the total: a degradation emitted mid-run scrolls away above
      // the output, which is the reason install.sh collects its warnings and
      // renders them at the close (T38).
      yield* Effect.sync(() =>
        toolBanner('quality', [
          warnings.map((text) => ({ glyph: 'warn' as const, text })),
          [gateRow(inflect(results.length, 'check'), overallDuration)],
        ])
      )
      yield* Effect.sync(() => printLine(verdictLine(results, planned)))
      return
    }

    const failure = toolFailure({
      tool: 'quality',
      failed: failed.map((result) => ({ name: result.name, durationMs: result.duration })),
      total: results.length,
      guidance: remediation(failed),
      notRun: gatesNotRun(planned, results),
    })
    yield* Effect.sync(() =>
      printFailure({ ...failure, detail: [...(failure.detail ?? []), contractOf(failed)] })
    )
    yield* Effect.sync(() => printLine(verdictLine(results, planned)))

    return yield* new QualityCheckFailedError({ checks: results })
  })

/**
 * The verb-led line T17 makes mandatory whenever a command stopped short of
 * what the operator asked for — here, the command that reproduces the first
 * failure in isolation.
 *
 * One line, not a menu, and the VERB is the command's own — `bun format`
 * rewrites files, `bun run lint` shows findings, and a guidance line that got
 * that backwards would be the exact defect §12 lists as review-only: a
 * grammatical sentence that is not true.
 *
 * T21: "Guidance is not volume." Where several checks failed, the one to name is
 * the gate that STOPPED the run — and under fail-fast that is the LAST failure,
 * not the first.
 *
 * It read `failed[0]`, on the stated reasoning that "the pipeline is fail-fast,
 * so the rest are usually downstream of it". A `continueOnFailure` gate inverts
 * that exactly: it is deliberately not fail-fast, so it can already be red
 * while the pipeline runs on. When a later gate then stops the run, `failed[0]`
 * names the gate that did NOT stop it and hands the operator that gate's
 * command for a failure in, say, the unit tests — a command that reproduces
 * something else entirely. (`Guide Config Validation` was that gate until it
 * left with the website docs, ADR-038; the mechanism stays for the next one.)
 *
 * There is exactly one consumer (`check-quality.ts`) and it is always fail-fast,
 * so "last failure" is "the gate that stopped the run" with no further caveat.
 */
const remediation = (failed: readonly CheckResult[]): string => {
  const stopper = failed[failed.length - 1]?.name ?? ''
  const command = REMEDIES.find(([name]) => stopper.startsWith(name))?.[1]
  return command === undefined
    ? `Re-run bun run quality after fixing ${stopper}.`
    : `Run ${command}.`
}

/**
 * Where the contract of the gate that stopped the run is written, as the last
 * detail row: the reason a gate exists is usually the reason the obvious fix
 * is wrong. `Drift Checks` is many gates, and each drifted row's report above
 * already names its own paragraph, so the step itself points there.
 */
const contractOf = (failed: readonly CheckResult[]): string => {
  const stopper = failed[failed.length - 1]?.name ?? ''
  return stopper.startsWith('Drift Checks')
    ? 'Contract: each drift report above names its own paragraph.'
    : gateContractLine(stopper)
}

/**
 * Per-check remediation commands, matched by NAME PREFIX so the parameterised
 * names keep working — `Unit Test (foo.test.ts)` and
 * `E2E Regression Tests (0 specs ran — see warning above)` both carry a suffix
 * the pipeline composes at runtime.
 */
const REMEDIES: readonly (readonly [string, string])[] = [
  ['Format', 'bun run format to rewrite the offending files'],
  ['Lint', 'bun run lint to see every finding'],
  ['Workflow Lint', 'bun run lint:workflows to see every finding'],
  ['Drift Checks', 'bun run scripts/quality/check-drift.ts to see which gate drifted'],
  [
    'Committed Secrets',
    'bun run scripts/quality/check-env-secrets.ts to see which file carries one',
  ],
  ['Dependency Audit', 'bun run scripts/quality/check-dependency-audit.ts to see the advisories'],
  ['TypeScript', 'bun run typecheck to see every type error'],
  [
    'Effect Diagnostics',
    'bunx effect-tsgo diagnostics --project tsconfig.tsgo.json to see every diagnostic',
  ],
  ['Unit Test', 'bun test:unit to see the failures'],
  ['Knip', 'bun run clean to see the unused code'],
  [
    'Test File Presence',
    'bun run scripts/quality/check-test-file-presence.ts to see which files lack a sibling',
  ],
  [
    'E2E Regression Tests',
    'bun test:e2e -- <failing spec file> --grep <ID> to re-run a failure (never the full suite)',
  ],
]
