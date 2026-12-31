/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Exit, Schema, Scope } from 'effect'
import { AppSchema, type App } from '@/domain/models/app'
import { makeDerivedIndexReconciler } from './derived-index-reconciler-live'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

const postgres: DatabaseDialectConfig = {
  dialect: 'postgres',
  databaseUrl: 'postgres://localhost/orders',
}

/** An order desk whose one view reads the orders by `field`. */
const readingBy = (field: 'status' | 'region'): App =>
  Schema.decodeSync(AppSchema)({
    name: 'order-desk',
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'status', type: 'single-line-text' },
          { id: 2, name: 'region', type: 'single-line-text' },
        ],
        views: [{ id: 'focus', name: 'Focus', filters: { field, operator: 'equals', value: 'x' } }],
      },
    ],
  })

/**
 * A probe standing in for the step: each reconciliation records its start,
 * waits until it is released or interrupted, and records how it ended.
 */
const probe = () => {
  const events: string[] = []
  const release = Deferred.makeUnsafe<void>()
  const state = { running: 0, overlapped: false }
  const reconcileOnce = (_config: Readonly<DatabaseDialectConfig>, app: App) =>
    Effect.gen(function* () {
      const reads = JSON.stringify(app.tables?.[0]?.views?.[0]?.filters)
      state.running += 1
      if (state.running > 1) state.overlapped = true
      events.push(`start ${reads}`)
      yield* Deferred.await(release)
      events.push(`done ${reads}`)
    }).pipe(
      Effect.onInterrupt(() => Effect.sync(() => events.push('interrupted'))),
      Effect.ensuring(Effect.sync(() => (state.running -= 1)))
    )
  return { events, release, state, reconcileOnce }
}

/** Run `body` against a reconciler built in a scope of its own, closed by `body`'s caller. */
const inScope = <A>(
  reconcileOnce: Parameters<typeof makeDerivedIndexReconciler>[0],
  body: (
    reconciler: Effect.Success<ReturnType<typeof makeDerivedIndexReconciler>>,
    scope: Scope.Closeable
  ) => Effect.Effect<A>
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const reconciler = yield* makeDerivedIndexReconciler(reconcileOnce).pipe(
      Effect.provideService(Scope.Scope, scope)
    )
    return yield* body(reconciler, scope)
  })

describe('makeDerivedIndexReconciler', () => {
  test('starts nothing until a listening server asks', async () => {
    const { events, reconcileOnce } = probe()
    await Effect.runPromise(inScope(reconcileOnce, () => Effect.sleep('5 millis')))
    expect(events).toEqual([])
  })

  test('returns once the reconciliation is started, never once it is done', async () => {
    const { events, reconcileOnce } = probe()
    await Effect.runPromise(
      inScope(reconcileOnce, (reconciler, scope) =>
        Effect.gen(function* () {
          yield* reconciler.reconcile(postgres, readingBy('status'))
          yield* Effect.sleep('5 millis')
          expect(events).toEqual(['start {"field":"status","operator":"equals","value":"x"}'])
          yield* Scope.close(scope, Exit.void)
        })
      )
    )
  })

  test('a stop interrupts the running reconciliation and waits for its release', async () => {
    const { events, state, reconcileOnce } = probe()
    await Effect.runPromise(
      inScope(reconcileOnce, (reconciler, scope) =>
        Effect.gen(function* () {
          yield* reconciler.reconcile(postgres, readingBy('status'))
          yield* Effect.sleep('5 millis')
          yield* Scope.close(scope, Exit.void)
        })
      )
    )
    expect(events.at(-1)).toBe('interrupted')
    expect(state.running).toBe(0)
  })

  test('a reload that changes the reads interrupts the running one before starting the next', async () => {
    const { events, state, reconcileOnce } = probe()
    await Effect.runPromise(
      inScope(reconcileOnce, (reconciler, scope) =>
        Effect.gen(function* () {
          yield* reconciler.reconcile(postgres, readingBy('status'))
          yield* Effect.sleep('5 millis')
          yield* reconciler.reconcile(postgres, readingBy('region'))
          yield* Effect.sleep('5 millis')
          yield* Scope.close(scope, Exit.void)
        })
      )
    )
    expect(events.slice(0, 3)).toEqual([
      'start {"field":"status","operator":"equals","value":"x"}',
      'interrupted',
      'start {"field":"region","operator":"equals","value":"x"}',
    ])
    expect(state.overlapped).toBe(false)
  })

  test('a reload that leaves the reads unchanged starts none', async () => {
    const { events, release, reconcileOnce } = probe()
    await Effect.runPromise(
      inScope(reconcileOnce, (reconciler, scope) =>
        Effect.gen(function* () {
          yield* reconciler.reconcile(postgres, readingBy('status'))
          yield* Effect.sleep('5 millis')
          yield* reconciler.reconcile(postgres, readingBy('status'))
          yield* Deferred.succeed(release, undefined)
          yield* Effect.sleep('5 millis')
          yield* Scope.close(scope, Exit.void)
        })
      )
    )
    expect(events).toEqual([
      'start {"field":"status","operator":"equals","value":"x"}',
      'done {"field":"status","operator":"equals","value":"x"}',
    ])
  })

  test('does nothing on SQLite, whose indexes the start builds', async () => {
    const { events, reconcileOnce } = probe()
    await Effect.runPromise(
      inScope(reconcileOnce, (reconciler, scope) =>
        Effect.gen(function* () {
          yield* reconciler.reconcile(
            { dialect: 'sqlite', path: '.sovrium/database.db' },
            readingBy('status')
          )
          yield* Effect.sleep('5 millis')
          yield* Scope.close(scope, Exit.void)
        })
      )
    )
    expect(events).toEqual([])
  })
})
