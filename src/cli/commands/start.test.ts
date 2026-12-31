/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ConfigRejectedError, formatConfigRejection } from '@/domain/errors/config-rejected'

/**
 * The exit contract for `sovrium start` refusing a configuration.
 *
 * WHY THIS EXISTS. `specs/fixtures/server.ts` retries a failed server boot,
 * and a retry is only ever correct for a TRANSIENT failure — a port collision,
 * an exhausted Postgres pool, a spawn that lost a race. Retrying a config the
 * binary has already judged invalid just spends the whole cost twice and
 * reaches the same verdict, across hundreds of rejection specs.
 *
 * Distinguishing the two from OUTSIDE the process means reading the exit code,
 * the terminating signal and the output. So this pins the refusal side of that
 * boundary: a refused config is a signal-free exit 1, carrying the refusal
 * banner and NONE of the infrastructure markers a transient failure leaves
 * behind. A retry guard keyed on a string ("Unexpected failure") rots the
 * day a refusal stops printing it, and nothing notices, because a rotted guard
 * degrades to "slower", never to a red test. A cheap spawn here is what makes
 * that silence impossible.
 *
 * This spawns the real CLI on purpose. The contract is about the PROCESS —
 * its code, its signal, its streams — and calling the handler in-process would
 * assert on none of those.
 */

const REPO_ROOT = dirname(dirname(dirname(import.meta.dir)))

/** First line of the refusal banner, taken from the formatter, not retyped. */
const REFUSAL_BANNER = formatConfigRejection(new ConfigRejectedError(''), 'started')
const REFUSAL_HEADLINE = REFUSAL_BANNER.slice(0, REFUSAL_BANNER.indexOf('\n'))

/** Markers that mean "the environment failed", never "the config is wrong". */
const INFRA_MARKERS = /ECONNREFUSED|AggregateError|EADDRINUSE/

describe('sovrium start — config refusal exit contract', () => {
  let dir: string
  let exitCode: number | null
  let signalCode: string | null
  let stdout: string
  let stderr: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-refusal-'))
    const result = Bun.spawnSync(['bun', 'run', 'src/cli/index.ts', 'start'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        APP_SCHEMA: JSON.stringify({ name: 'refusal-contract', definitelyNotAProperty: true }),
        // SQLite in a throwaway dir: the decode precedes every database touch,
        // so this only has to be a path nothing else owns.
        DATABASE_URL: `file:${join(dir, 'x.db')}`,
        // MANDATORY. `start` exits 1 on a live lock file BEFORE it decodes
        // anything, so a lock left by any other process on this machine would
        // make the assertions below pass for entirely the wrong reason.
        SOVRIUM_LOCK_DIR: dir,
        SOVRIUM_DATA_DIR: dir,
        PORT: '0',
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    exitCode = result.exitCode
    // Bun's `spawnSync` reports the no-signal case as `undefined` where Node
    // reports `null`; normalise so the assertion below is about "no signal"
    // and not about which of the two spellings the runtime chose.
    const signal = result.signalCode ?? null
    signalCode = signal === null ? null : String(signal)
    stdout = result.stdout?.toString() ?? ''
    stderr = result.stderr?.toString() ?? ''
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test('exits 1 without a terminating signal', () => {
    expect(exitCode).toBe(1)
    // A signal would mean the process was killed rather than refusing — the
    // one shape a caller must be free to retry.
    expect(signalCode).toBeNull()
  })

  test('prints the refusal banner on stderr', () => {
    expect(stderr).toContain(REFUSAL_HEADLINE)
  })

  test('does not print the crash headline', () => {
    // The refusal is routed before the top-level catch in `cli/index.ts`, so
    // its "Unexpected failure" headline must not appear. A refusal reaching
    // that catch would mean the routing regressed.
    expect(stderr).not.toContain('Unexpected failure')
  })

  test('carries no infrastructure failure markers', () => {
    expect(`${stdout}${stderr}`).not.toMatch(INFRA_MARKERS)
  })

  test('never prints a server banner', () => {
    // Nothing was started, so nothing may claim a URL.
    expect(`${stdout}${stderr}`).not.toMatch(/http:\/\/localhost:\d+/)
  })
})
