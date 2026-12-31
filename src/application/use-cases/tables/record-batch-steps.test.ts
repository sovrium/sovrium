/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { AfterCommit, type AfterCommitShape } from '@/application/ports/contracts/after-commit'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { DateDependencyLimitError } from '@/domain/errors'
import { DATE_DEPENDENCY_LIMIT_REFUSAL } from '@/domain/models/app/tables/date-dependency-service'
import { signalOnceCommitted } from './record-batch-steps'

/** The tracked background, run inline so a started signal is seen at once. */
const inlineBridge = AutomationFiberBridge.of({
  promiseRunner: (services) => (program) => Effect.runPromiseWith(services)(program),
  trackBackground: (_kind, program) => program,
})

/**
 * A write made as one, as the record write unit makes it: the work its body
 * defers runs after the body succeeded (the commit), and is dropped when the
 * body fails (the rollback).
 */
const asOneUnit = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    let deferred: readonly Effect.Effect<void>[] = []
    let first: readonly Effect.Effect<void>[] = []
    const scope: AfterCommitShape = {
      defer: (work) =>
        Effect.sync(() => {
          deferred = [...deferred, work((services) => services)]
        }),
      deferFirst: (work) =>
        Effect.sync(() => {
          first = [...first, work]
        }),
    }
    const exit = yield* Effect.exit(Effect.provideService(body, AfterCommit, scope))
    if (Exit.isSuccess(exit)) {
      yield* Effect.forEach([...first, ...deferred], (work) => work, { discard: true })
    }
    return yield* exit
  })

/** A batch update's write: its rows written, then its AI signal handed to the commit. */
const batchWrite = (signals: string[]) =>
  Effect.succeed({ changes: ['1', '2'] }).pipe(
    Effect.tap(() => signalOnceCommitted(Effect.sync(() => void signals.push('signal'))))
  )

/** Runs the program, then lets a signal it started in a detached fiber run. */
const run = async <A, E>(program: Effect.Effect<A, E, AutomationFiberBridge>) => {
  const exit = await Effect.runPromiseExit(
    Effect.provideService(program, AutomationFiberBridge, inlineBridge)
  )
  await Bun.sleep(10)
  return exit
}

describe('signalOnceCommitted', () => {
  test('a batch refused after joining a unit (a date cascade over the limit) starts no AI signal', async () => {
    const signals: string[] = []
    const cascadeOverLimit = Effect.fail(
      new DateDependencyLimitError(DATE_DEPENDENCY_LIMIT_REFUSAL)
    )
    const exit = await run(asOneUnit(Effect.andThen(batchWrite(signals), cascadeOverLimit)))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(signals).toEqual([])
  })

  test('a batch whose unit commits starts its AI signal once, after the commit', async () => {
    const signals: string[] = []
    const exit = await run(
      asOneUnit(
        batchWrite(signals).pipe(Effect.tap(() => Effect.sync(() => void signals.push('body'))))
      )
    )
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(signals).toEqual(['body', 'signal'])
  })

  test('outside a unit the AI signal starts at once, as before', async () => {
    const signals: string[] = []
    await run(batchWrite(signals))
    expect(signals).toEqual(['signal'])
  })
})
