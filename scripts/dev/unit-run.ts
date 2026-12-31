#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun test:unit` — the unit suite across several isolated worker processes.
 *
 *   bun test:unit                          # half the cores
 *   bun test:unit lane-gates               # only the unit files whose path holds it
 *   bun test:unit --workers 4              # exactly four
 *   SOVRIUM_UNIT_WORKERS=1 bun test:unit   # one single process
 *   bun test:unit -- --bail                # anything after `--` goes to `bun test`
 *
 * The command line itself, and why it is shaped that way, is
 * `scripts/lib/unit-test-command.ts`; the quality `Unit Tests` step builds the
 * same one. This file only resolves the worker count, says what it chose, and
 * propagates the exit code — a red suite exits non-zero, a wrapper that rounded
 * it to 0 would be worse than none.
 */

import { availableParallelism } from 'node:os'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { UNIT_WORKERS_ENV, resolveUnitWorkers, unitTestArgv } from '../lib/unit-test-command'

/**
 * A runaway-catcher, not a target: the suite takes about two minutes on half of
 * 14 cores. `UNIT_RUN_TIMEOUT_MS` raises it.
 */
const DEFAULT_TIMEOUT_MS = 30 * 60_000

const timeoutMs = (): number => {
  const parsed = Number(process.env['UNIT_RUN_TIMEOUT_MS'])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS
}

/** `--workers N` / `--workers=N` out of the argv, and everything else forwarded. */
export const splitArgs = (
  argv: readonly string[]
): { readonly workers: string | undefined; readonly rest: readonly string[] } => {
  const rest: string[] = []
  let workers: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--') {
      rest.push(...argv.slice(i + 1))
      break
    }
    if (arg === '--workers') {
      workers = argv[i + 1] ?? ''
      i++
    } else if (arg.startsWith('--workers=')) {
      workers = arg.slice('--workers='.length)
    } else {
      rest.push(arg)
    }
  }
  return { workers, rest }
}

const run = (argv: readonly string[]): Effect.Effect<number> =>
  spawn(argv, { inherit: true, throwOnError: false, timeout: timeoutMs() }).pipe(
    Effect.map((result) => result.exitCode),
    Effect.catch((error) => {
      const detail =
        error._tag === 'CommandTimeoutError'
          ? `timed out after ${error.timeoutMs} ms — the run was terminated. ` +
            'Raise UNIT_RUN_TIMEOUT_MS if it is legitimately that long.'
          : `failed to spawn: ${String(error.cause ?? error._tag)}`
      printStderr(`unit-run: ${detail}`)
      return Effect.succeed(1)
    }),
    Effect.provide(CommandServiceLive)
  )

if (import.meta.main) {
  const { workers: flag, rest } = splitArgs(process.argv.slice(2))
  const workers = (() => {
    try {
      return resolveUnitWorkers(process.env, flag)
    } catch (error) {
      printStderr(`unit-run: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(2)
    }
  })()
  printStderr(
    `unit-run: ${workers} isolated worker(s) of ${availableParallelism()} core(s) ` +
      `(override with ${UNIT_WORKERS_ENV}=N or --workers N)`
  )
  process.exit(await Effect.runPromise(run(unitTestArgv(workers, rest))))
}
