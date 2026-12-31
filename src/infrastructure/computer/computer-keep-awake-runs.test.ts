/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import { makeKeepAwakeRuns } from './computer-keep-awake-runs'
import type { ComputerOsAdapter } from './computer-host-adapter'

const RUN = { runId: 'run-1', automation: 'night-import' }

/** What the keep-awake tests never ask of an adapter: printing and the status read. */
const NOT_ASKED = { print: () => Effect.void, status: () => Effect.succeed({}) }

/** An adapter writing every take and release it is asked for. */
const recordingAdapter = () => {
  const calls: string[] = []
  const adapter: ComputerOsAdapter = {
    ...NOT_ASKED,
    keepAwakeTake: ({ reason, capMs }) =>
      Effect.sync(() => {
        calls.push(`take:${reason}:${String(capMs > 0)}`)
        return {
          release: ({ reason: why, run }) =>
            Effect.sync(() => {
              calls.push(`release:${why}:${run === undefined ? 'no-run' : run.runId}`)
            }),
        }
      }),
  }
  return { adapter, calls }
}

const sleep = (ms: number) =>
  Effect.promise(() => new Promise((resolve) => setTimeout(resolve, ms)))

describe('makeKeepAwakeRuns', () => {
  test('takes one hold at the step, none for a second step, and releases it at the end', async () => {
    const { adapter, calls } = recordingAdapter()
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const runs = yield* makeKeepAwakeRuns(adapter, 60_000)
          const { heldUntil } = yield* runs.hold(RUN)
          expect(heldUntil).toBeGreaterThan(Date.now() + 50_000)
          yield* runs.hold(RUN)
          yield* runs.working(RUN, false)
          yield* runs.ended(RUN.runId)
        })
      )
    )
    expect(calls).toEqual(['take:step:true', 'release:run-ended:run-1'])
  })

  test('releases while the run waits and takes the hold again when it works', async () => {
    const { adapter, calls } = recordingAdapter()
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const runs = yield* makeKeepAwakeRuns(adapter, 60_000)
          yield* runs.hold(RUN)
          yield* runs.waiting(RUN.runId)
          yield* runs.working(RUN, false)
          yield* runs.ended(RUN.runId)
        })
      )
    )
    expect(calls).toEqual([
      'take:step:true',
      'release:waiting:run-1',
      'take:resumed:true',
      'release:run-ended:run-1',
    ])
  })

  test('releases at the cap for good, leaves one note, and takes nothing more', async () => {
    const { adapter, calls } = recordingAdapter()
    const notes = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const runs = yield* makeKeepAwakeRuns(adapter, 40)
          yield* runs.hold(RUN)
          yield* sleep(120)
          yield* runs.working(RUN, false)
          const read = yield* runs.notes(RUN.runId)
          yield* runs.ended(RUN.runId)
          return read
        })
      )
    )
    expect(calls).toEqual(['take:step:true', 'release:cap:run-1'])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS')
  })

  test('takes again a run an earlier segment held, and releases every hold when the engine stops', async () => {
    const { adapter, calls } = recordingAdapter()
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const runs = yield* makeKeepAwakeRuns(adapter, 60_000)
          yield* runs.working({ runId: 'unknown', automation: 'x' }, false)
          yield* runs.working(RUN, true)
        })
      )
    )
    expect(calls).toEqual(['take:resumed:true', 'release:run-ended:no-run'])
  })

  test('does not mark a run whose take the system refused', async () => {
    const calls: string[] = []
    const refusing: ComputerOsAdapter = {
      ...NOT_ASKED,
      keepAwakeTake: () =>
        Effect.sync(() => calls.push('asked')).pipe(
          Effect.andThen(
            Effect.fail(
              new ComputerFailure({
                code: 'computer_unsupported',
                message: 'computer_unsupported: no',
              })
            )
          )
        ),
    }
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const runs = yield* makeKeepAwakeRuns(refusing, 60_000)
          const refused = yield* Effect.exit(runs.hold(RUN))
          yield* runs.working(RUN, false)
          return refused
        })
      )
    )
    expect(exit._tag).toBe('Success')
    expect(JSON.stringify(exit)).toContain('computer_unsupported')
    expect(calls).toEqual(['asked'])
  })
})
