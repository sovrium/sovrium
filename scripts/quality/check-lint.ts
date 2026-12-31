#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Lint gate (ADR-159): `bun lint` for every rule it can run, plus a narrow
 * ESLint pass for the three typed `functional/*` rules it cannot.
 *
 *   bun run lint                        # the whole tree (this script, via package.json)
 *   bun run lint <path>...              # named files or directories
 *   bun run lint --fix [<path>...]      # apply fixes, never a directive removal
 *   bun run lint --no-cache             # the narrow ESLint pass reads no cache
 *
 * TWO PASSES, RUN ONE AFTER THE OTHER, JUDGED AS ONE
 *
 * 1. `bun lint` over the tree with `eslint.config.ts`, the three typed rules
 *    turned off BY NAME (`--rule '<id>: off'`). Never `--allow-unsupported`:
 *    a rule `bun lint` cannot run is exit 2, and exit 2 fails this gate.
 * 2. ESLint with `eslint/functional-typed.config.ts`: the root config with
 *    every rule cut but those three, over `TYPED_FUNCTIONAL_TARGETS` (or the
 *    named paths). It builds a bounded typed program.
 *
 * Both read `eslint-suppressions.json` and run with `--pass-on-unpruned-suppressions`.
 * Each pass sees the rules the OTHER pass owns as off,
 * so each reports a disable directive naming one of them as unused; the
 * judge ({@link judgeLint}) keeps each such report only from the pass that
 * owns the rule. Every other problem, warnings included, fails the gate: the
 * `--max-warnings 0` contract.
 *
 * `--fix` never removes a directive (`--fix-type problem,suggestion,layout`):
 * each pass would delete the other pass's directives as unused.
 *
 * Exit 0 clean, 1 on any problem, 2 when a pass could not run (a refused
 * rule, a config that does not load, a crash, an unreadable report).
 */

import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { TYPED_FUNCTIONAL_RULES } from '../../eslint/functional-typed-rules'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { bunLintArgv, findingLine, judgeLint, readReport, typedPassArgv } from '../lib/lint-passes'
import type { LintArgs, LintFileResult } from '../lib/lint-passes'

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** A cold narrow pass builds the typed program over `src/`: measured minutes, not seconds. */
const PASS_TIMEOUT_MS = 30 * 60_000

/** The heap the typed program needs under Node (`lint:cold` before ADR-159). */
const NODE_HEAP = { NODE_OPTIONS: '--max-old-space-size=12288' } as const

/** Parse the argv; a string is a usage error. Pure. */
export const parseLintArgs = (argv: readonly string[]): LintArgs | string => {
  const unknown = argv.find((arg) => arg.startsWith('-') && arg !== '--fix' && arg !== '--no-cache')
  if (unknown !== undefined) {
    return `Unknown flag ${unknown}. Usage: bun run lint [--fix] [--no-cache] [<path>...]`
  }
  return {
    fix: argv.includes('--fix'),
    cache: !argv.includes('--no-cache'),
    paths: argv.filter((arg) => !arg.startsWith('-')),
  }
}

const runPass = (argv: readonly string[], env?: Readonly<Record<string, string>>) =>
  spawn(argv, {
    cwd: REPO_ROOT,
    timeout: PASS_TIMEOUT_MS,
    throwOnError: false,
    ...(env === undefined ? {} : { env: { ...(process.env as Record<string, string>), ...env } }),
  }).pipe(
    Effect.catchTags({
      CommandTimeoutError: () =>
        Effect.succeed({
          exitCode: 124,
          stdout: '',
          stderr: `timed out after ${PASS_TIMEOUT_MS} ms`,
        }),
      CommandSpawnError: (error) =>
        Effect.succeed({ exitCode: 127, stdout: '', stderr: String(error.cause ?? error) }),
    })
  )

export const lintProgram = (args: LintArgs) =>
  Effect.gen(function* () {
    const started = Date.now()
    const [bunRun, typedRun] = yield* Effect.all(
      [runPass(bunLintArgv(args)), runPass(typedPassArgv(args), NODE_HEAP)],
      // One after the other: the peaks ADD when they overlap (bun lint about 5 GB,
      // the typed program several more) on a 16 GB runner that runs other gates
      // beside this one, and the narrow pass is the long one either way.
      { concurrency: 1 }
    )
    const bunReport = readReport('bun lint', bunRun)
    const typedReport = readReport('ESLint typed pass', typedRun)
    const refusals = [bunReport, typedReport].filter((report) => typeof report === 'string')
    if (refusals.length > 0) {
      refusals.forEach((refusal) => printStderr(`Lint: ${refusal}`))
      return 2
    }
    const bunFiles = bunReport as readonly LintFileResult[]
    const typedFiles = typedReport as readonly LintFileResult[]
    const findings = judgeLint(bunFiles, typedFiles)
    findings.forEach((finding) => printLine(findingLine(finding, REPO_ROOT)))
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    printLine(
      `Lint: ${findings.length} problem(s); bun lint read ${bunFiles.length} file(s), ` +
        `the typed pass ${typedFiles.length} (${TYPED_FUNCTIONAL_RULES.length} rules) in ${seconds}s.`
    )
    return findings.length === 0 ? 0 : 1
  })

if (import.meta.main) {
  const args = parseLintArgs(process.argv.slice(2))
  if (typeof args === 'string') {
    printStderr(args)
    process.exit(2)
  }
  process.exit(await Effect.runPromise(lintProgram(args).pipe(Effect.provide(CommandServiceLive))))
}
