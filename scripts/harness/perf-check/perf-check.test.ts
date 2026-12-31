/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { CommandServiceLive } from '../../lib/effect/command-service'
import { binaryStampCommit, readHeadCommit, sameCommit } from './perf-check'
import { UNKNOWN_COMMIT } from './perf-report'

/** A directory holding a `git` that does `body`, put first on the PATH of one call. */
let bin = ''
const fakeGit = (body: string): Record<string, string> => {
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${body}\n`, 'utf8')
  chmodSync(join(bin, 'git'), 0o755)
  return { PATH: `${bin}:${process.env.PATH ?? ''}` }
}

const run = (options: Parameters<typeof readHeadCommit>[0]) =>
  Effect.runPromise(readHeadCommit(options).pipe(Effect.provide(CommandServiceLive)))

describe('readHeadCommit', () => {
  beforeAll(() => {
    bin = mkdtempSync(join(tmpdir(), 'sovrium-perf-git-'))
  })
  afterAll(() => {
    rmSync(bin, { recursive: true, force: true })
  })

  // A real `git rev-parse` in a partial clone shared by every worktree: under
  // load it can take longer than Bun's 5 s default, and past the module's own
  // 10 s it would answer `unknown`, failing the pattern below. The test gives
  // git 20 s and itself 30 s, so only a git that never answers fails it.
  test('names HEAD in this repository', async () => {
    expect(await run({ timeoutMs: 20_000 })).toMatch(/^[0-9a-f]{7,40}$/)
  }, 30_000)

  test('a git that hangs (a gc or a repack holding the repository) is `unknown`, not a failed run', async () => {
    // The shape that discarded two finished measurements: `rev-parse` waiting
    // behind another process for longer than its timeout.
    const started = Date.now()
    expect(await run({ timeoutMs: 300, env: fakeGit('sleep 20') })).toBe(UNKNOWN_COMMIT)
    expect(Date.now() - started).toBeLessThan(10_000)
  }, 15_000)

  test('a git that fails is `unknown`', async () => {
    expect(await run({ env: fakeGit('echo "fatal: not a git repository" >&2; exit 128') })).toBe(
      UNKNOWN_COMMIT
    )
  }, 15_000)
})

describe('sameCommit', () => {
  test('two abbreviations of one commit agree', () => {
    expect(sameCommit('abc1234', 'abc1234def')).toBe(true)
    expect(sameCommit('abc1234def', 'abc1234')).toBe(true)
  })

  test('two commits do not', () => {
    expect(sameCommit('abc1234', 'fed4321')).toBe(false)
  })
})

describe('binaryStampCommit', () => {
  test('reads the commit a build stamp names, and nothing from a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-perf-stamp-'))
    try {
      const stamp = join(dir, 'stamp.json')
      writeFileSync(stamp, JSON.stringify({ fingerprint: 'x', commit: 'abc1234' }), 'utf8')
      expect(binaryStampCommit(stamp)).toBe('abc1234')
      expect(binaryStampCommit(join(dir, 'missing.json'))).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
