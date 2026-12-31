/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Logger } from 'effect'
import { RunWriteFence } from '@/application/ports/contracts/run-write-fence'
import { fencedRunWrite } from './fenced-run-write'

/** A write whose transaction finds its run owned by `owner` only, as the fence's statement does. */
const writeOwnedBy = (owner: string) =>
  Effect.gen(function* () {
    const fence = yield* RunWriteFence
    if (fence !== undefined && fence.owner !== owner) {
      fence.noteLost()
      return yield* Effect.fail('the run is no longer owned by runtime-b' as const)
    }
    return 'written' as const
  })

/** Run a write of `run-9` for `runtime-b`, the log lines it wrote and the runs it stopped kept. */
const runFenced = async (write: Effect.Effect<string, string>) => {
  const lines: string[] = []
  const stopped: string[] = []
  const capture = Logger.make(({ message }) => {
    lines.push(JSON.stringify(message))
  })
  const run = {
    runId: 'run-9',
    owner: 'runtime-b',
    stopRun: (runId: string) => Effect.sync(() => stopped.push(runId)),
  }
  const result = await Effect.runPromise(
    Effect.result(fencedRunWrite(run, write, () => 'refused' as const)).pipe(
      Effect.provide(Logger.layer([capture]))
    )
  )
  return { result, lines, stopped }
}

describe('fencedRunWrite', () => {
  test('logs a refused write with its run and its cause before stopping the run', async () => {
    const { result, lines, stopped } = await runFenced(writeOwnedBy('runtime-a'))

    expect(result._tag).toBe('Failure')
    expect(stopped).toEqual(['run-9'])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('run-9')
    expect(lines[0]).toContain('no longer owned by runtime-b')
  })

  test("logs nothing for its owner's write, nor for a failure of the write's own", async () => {
    const owned = await runFenced(writeOwnedBy('runtime-b'))
    const failed = await runFenced(Effect.fail('constraint'))

    expect(owned.result._tag).toBe('Success')
    expect(failed.result._tag).toBe('Failure')
    expect([...owned.lines, ...failed.lines]).toEqual([])
    expect([...owned.stopped, ...failed.stopped]).toEqual([])
  })
})
