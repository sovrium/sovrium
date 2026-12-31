#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run typecheck:effect` — the quality gate's Effect Diagnostics step, alone.
 *
 * Runs the SAME command line as the `Effect Diagnostics` step of
 * `bun run quality` (`effectDiagnosticsCommand` over `tsconfig.tsgo.json`, i.e.
 * `bunx effect-tsgo diagnostics --project tsconfig.tsgo.json --format text`) and
 * applies the SAME verdict, so a lane can run the gate without the whole
 * pipeline (`.claude/rules/parallel-gates.md`).
 *
 * Why not the bare command in `package.json`: `effect-tsgo diagnostics` exits 0
 * on warnings and messages, and on a run that checked zero files. The gate fails
 * on all three, so a script that trusted the exit code would be green where the
 * router's quality run is red. The predicates come from
 * `scripts/lib/typescript-check-outcome.ts`, which `check-quality.ts` also reads.
 *
 * Exit 0 clean, 1 on any diagnostic or on output the verdict cannot read.
 */

import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { KILLED_EXIT_CODE } from '../lib/lane-gates'
import {
  EFFECT_DIAGNOSTICS_PROJECT,
  describeDiagnosticFailure,
  describeSkippedFiles,
  effectDiagnosticsCommand,
  parseCheckedFileCount,
  parseDiagnosticCounts,
} from '../lib/typescript-check-outcome'

/** A runaway-catcher: the project run takes well under a minute. */
const TIMEOUT_MS = 10 * 60_000

/**
 * The gate's verdict on one project run: `undefined` when it passed, else the
 * reason. Pure; the same order of checks as `runEffectDiagnostics` in
 * `scripts/quality/check-quality.ts`.
 */
export const effectDiagnosticsVerdict = (stdout: string, exitCode: number): string | undefined => {
  if (exitCode === KILLED_EXIT_CODE)
    return 'effect-tsgo was killed before it finished (exit 137), most often for want of memory: it verified nothing.'
  const checked = parseCheckedFileCount(stdout)
  if (checked === undefined || checked === 0) {
    return (
      `Effect Diagnostics inspected ${checked ?? 'an unreported number of'} files. ` +
      `A run that checked nothing cannot pass: confirm ${EFFECT_DIAGNOSTICS_PROJECT} still ` +
      'carries the @effect/language-service plugin entry and that its include resolves.'
    )
  }
  const failure =
    describeSkippedFiles(stdout) ?? describeDiagnosticFailure(parseDiagnosticCounts(stdout))
  if (failure !== undefined) return failure
  if (exitCode !== 0) {
    return `effect-tsgo exited ${exitCode} with a clean summary: something failed that the summary does not describe.`
  }
  return undefined
}

const program = spawn(effectDiagnosticsCommand({ project: EFFECT_DIAGNOSTICS_PROJECT }), {
  throwOnError: false,
  timeout: TIMEOUT_MS,
}).pipe(
  Effect.map((result) => {
    if (result.stdout.length > 0) console.log(result.stdout.trimEnd())
    if (result.stderr.length > 0) printStderr(result.stderr.trimEnd())
    const verdict = effectDiagnosticsVerdict(result.stdout, result.exitCode)
    if (verdict === undefined) return 0
    printStderr(verdict)
    // Passed on, so `gates:lane` can tell a killed run from a finding.
    return result.exitCode === KILLED_EXIT_CODE ? KILLED_EXIT_CODE : 1
  }),
  Effect.catch((error) => {
    printStderr(
      error._tag === 'CommandTimeoutError'
        ? `effect-diagnostics: timed out after ${error.timeoutMs} ms`
        : `effect-diagnostics: ${error._tag}: ${String(error.cause ?? '')}`
    )
    return Effect.succeed(1)
  }),
  Effect.provide(CommandServiceLive)
)

if (import.meta.main) {
  process.exit(await Effect.runPromise(program))
}
