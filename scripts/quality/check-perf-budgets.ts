/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Performance Budgets — the verdict over a `bun run perf:check --counts`
 * report, against the shrink-only ceilings in
 * `scripts/baselines/perf-budgets.json`.
 *
 * NOT a step of `bun run quality`: the report it reads comes from booting
 * servers and driving a browser (minutes, and the machine-wide lock), and
 * everything that boots a server stays outside the quality pipeline. It runs
 * at the end of every counts run of `perf:check`, in the CI `perf-check` job
 * when render, plan, island, realtime or write-route paths change, and on its
 * own:
 *
 *   bun run perf:budgets [--report <path>] [--update-baseline]
 *   bun run perf:budgets --require-returned
 *
 * `--require-returned` reads no report: it fails while a ceiling raised by hand
 * (a `mustReturn` entry) is still above its target. The change that removes
 * such a cost runs it, after banking its counts.
 *
 * The model, what is budgeted and why bytes carry a KiB of headroom:
 * `scripts/lib/perf-budgets.ts`. The procedure: `docs/infrastructure/testing/performance-check.md`.
 */

import { printStderr } from '@/infrastructure/logging/cli-output'
import { baselineUpdateRequested } from '../lib/drift/baseline'
import {
  DEFAULT_PERF_REPORT,
  PERF_BUDGETS_CHECK,
  budgetsPass,
  describeVerdict,
  judgeBudgets,
  pendingReturnsOf,
  ratchetBudgets,
  readPerfBudgets,
  readPerfReport,
  writePerfBudgets,
} from '../lib/perf-budgets'

/** The report path from `--report <path>`, or the harness's default. */
export const reportPathOf = (argv: readonly string[]): string => {
  const at = argv.indexOf('--report')
  const value = at === -1 ? undefined : argv[at + 1]
  return value === undefined || value.startsWith('--') ? DEFAULT_PERF_REPORT : value
}

/** `--require-returned`: fail while any hand-raised ceiling is above its target. */
const requireReturned = (): number => {
  const pending = pendingReturnsOf(readPerfBudgets())
  for (const entry of pending) {
    printStderr(
      `  must return: ${entry.key} held at ${entry.ceiling}, target ${entry.target} ` +
        `(${entry.removedBy}, since ${entry.since}): ${entry.reason}`
    )
  }
  console.log(
    `${PERF_BUDGETS_CHECK}: ${pending.length} ceiling(s) still above their target` +
      (pending.length === 0 ? '.' : '; bank the counts that remove them first.')
  )
  return pending.length === 0 ? 0 : 1
}

const main = (argv: readonly string[]): number => {
  if (argv.includes('--require-returned')) return requireReturned()
  const report = readPerfReport(reportPathOf(argv))
  if (report.mode !== 'counts') {
    printStderr(
      `${PERF_BUDGETS_CHECK}: the report is a ${report.mode} run. Only counts are budgeted; ` +
        'timings are reported, never gated.'
    )
    return 1
  }
  const budgets = readPerfBudgets()
  if (baselineUpdateRequested(argv)) {
    writePerfBudgets(ratchetBudgets(report.rows, budgets))
    console.log(`${PERF_BUDGETS_CHECK}: ceilings lowered or admitted; none raised.`)
    return 0
  }
  const verdict = judgeBudgets(report.rows, budgets)
  const lines = [
    ...describeVerdict(verdict),
    ...(report.runtime === 'source'
      ? ['  The servers ran from source: counts hold, but the run is not a reported number.']
      : []),
  ]
  for (const line of lines.slice(1)) printStderr(line)
  console.log(`${PERF_BUDGETS_CHECK}: ${lines[0] ?? ''}`)
  return budgetsPass(verdict) ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
