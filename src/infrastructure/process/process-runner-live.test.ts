/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { ProcessRunner } from '@/application/ports/services/process-runner'
import { ProcessRunnerLive } from './process-runner-live'

const run = (argv: readonly [string, ...string[]], timeoutMs = 5000, maxOutputBytes = 1024) =>
  Effect.runPromiseExit(
    Effect.gen(function* () {
      const runner = yield* ProcessRunner
      return yield* runner.run(argv, { timeoutMs, maxOutputBytes })
    }).pipe(Effect.provide(ProcessRunnerLive))
  )

describe('ProcessRunnerLive', () => {
  test('answers the exit status and both streams, a non-zero exit included', async () => {
    const exit = await run(['/bin/sh', '-c', 'echo out; echo err >&2; exit 3'])
    expect(Exit.isSuccess(exit) && exit.value).toEqual({
      exitCode: 3,
      stdout: 'out\n',
      stderr: 'err\n',
      truncated: false,
    })
  })

  test('keeps only maxOutputBytes of a stream and says so', async () => {
    const exit = await run(['/bin/sh', '-c', 'printf 0123456789'], 5000, 4)
    expect(Exit.isSuccess(exit) && exit.value.stdout).toBe('0123')
    expect(Exit.isSuccess(exit) && exit.value.truncated).toBe(true)
  })

  test('stops a child that outlives its time limit and fails timed-out', async () => {
    const started = Date.now()
    const exit = await run(['/bin/sh', '-c', 'sleep 30'], 200)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('timed-out')
  })

  // `sleep` cannot be exec'd by the shell here, whichever shell `/bin/sh` is,
  // so it runs as a grandchild holding the output pipes: only a kill of the
  // whole process group ends the run at its time limit.
  test('stops a grandchild the child left holding its output', async () => {
    const started = Date.now()
    const exit = await run(['/bin/sh', '-c', 'sleep 30; echo unreachable'], 200)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('timed-out')
  })

  test('stops a background job that outlives the child itself', async () => {
    const started = Date.now()
    const exit = await run(['/bin/sh', '-c', 'sleep 30 & echo started'], 200)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('timed-out')
  })

  test('fails spawn-failed for an executable that does not exist', async () => {
    const exit = await run(['/nonexistent/systemctl', 'show'])
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('spawn-failed')
  })
})
