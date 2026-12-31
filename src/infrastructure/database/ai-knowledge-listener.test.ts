/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Context, Effect, Exit, Layer, Scope } from 'effect'
import {
  AiKnowledgeListener,
  makeAiKnowledgeListenerLayer,
  type AiKnowledgeListenerDriver,
} from './ai-knowledge-listener'
import { DatabaseUnownedLive } from './drizzle/layer'
import type { PgNotifyConnection } from './pg-notify-listener'
import type { App } from '@/domain/models/app'

/**
 * The contract for the `LISTEN` connections: **the layer's scope is the
 * disposer**.
 *
 * The listener is not a mutable class with `start()` / `stop()` behind a
 * module-level singleton, released only if a stop routine remembers to call
 * it. It is an `Effect.acquireRelease` over the connection inside a `Layer.effect` —
 * Effect 4's scoped layer constructor — so closing the scope releases it on
 * success, on failure and on interruption alike.
 *
 * The driver boundary is injected as an {@link AiKnowledgeListenerDriver} rather
 * than mocked: `mock.module` contaminates Bun's process-global module cache for
 * every later test FILE, not just this one
 * (`@docs/infrastructure/testing/bun-test.md`). The compute listener next door
 * carries the same seam for the same reason; its gate additionally consults a
 * materialised `AiService`, so its scope contract is pinned here where the gate
 * is pure config.
 *
 * `process.env.DATABASE_URL` is set and restored per test. Bun runs test files
 * sequentially in ONE process and `getDb()` memoises the first dialect it sees,
 * so leaving a postgres URL behind would hand the next file a client it cannot
 * connect. Nothing here ever connects — the driver is a fake.
 */

const POSTGRES_URL = 'postgresql://user:pass@localhost:5432/sovrium'

/** A connection stand-in. Only its identity is ever inspected. */
const fakeClient = { fake: 'client' } as unknown as PgNotifyConnection

interface DriverCalls {
  readonly opened: string[]
  readonly closed: PgNotifyConnection[]
}

/**
 * A driver that records both halves of the acquire/release pair.
 *
 * `result` is REQUIRED rather than defaulted: an explicit `undefined` argument
 * takes a TypeScript default parameter, so a defaulted version would silently
 * hand the "cannot connect" test a working client and pass.
 */
const recordingDriver = (
  calls: DriverCalls,
  result: PgNotifyConnection | undefined
): AiKnowledgeListenerDriver => ({
  open: (databaseUrl) => {
    calls.opened.push(databaseUrl)
    return Promise.resolve(result)
  },
  close: (client) => {
    calls.closed.push(client)
    return Promise.resolve()
  },
})

const appWithKnowledge = (): App =>
  ({
    name: 'test-app',
    tables: [
      {
        name: 'articles',
        fields: [{ name: 'body', type: 'long-text' }],
      },
    ],
    agents: [
      {
        name: 'librarian',
        knowledge: { tables: [{ table: 'articles', fields: ['body'] }] },
      },
    ],
    // The layer reads `tables` and `agents` only; the rest of `App` is not
    // exercised and a full decoded config would bury what this test is about.
  }) as unknown as App

/** Build the layer under an explicit scope so closing it is an observable event. */
const buildListener = (app: App | undefined, driver: AiKnowledgeListenerDriver) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Scope.provide(
      Layer.build(Layer.provide(makeAiKnowledgeListenerLayer(app, driver), DatabaseUnownedLive)),
      scope
    )
    return { scope, status: Context.get(context, AiKnowledgeListener) }
  })

describe('makeAiKnowledgeListenerLayer', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL

  beforeEach(() => {
    process.env.DATABASE_URL = POSTGRES_URL
  })

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl
    }
  })

  describe('Given an app with a knowledge-bound agent', () => {
    test('When the scope closes Then the connection is released exactly once', async () => {
      const calls: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope, status } = yield* buildListener(
            appWithKnowledge(),
            recordingDriver(calls, fakeClient)
          )

          expect(status.listening).toBe(true)
          expect(calls.opened).toEqual([POSTGRES_URL])
          expect(calls.closed).toEqual([])

          // THE MEASUREMENT. Nothing calls a disposer; the scope simply ends.
          yield* Scope.close(scope, Exit.void)

          expect(calls.closed).toEqual([fakeClient])
        })
      )
    })

    test('When the scope is closed twice Then the client is not released twice', async () => {
      const calls: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope } = yield* buildListener(
            appWithKnowledge(),
            recordingDriver(calls, fakeClient)
          )
          yield* Scope.close(scope, Exit.void)
          yield* Scope.close(scope, Exit.void)
          expect(calls.closed).toHaveLength(1)
        })
      )
    })
  })

  describe('Given a connection that cannot be opened', () => {
    test('When the layer is built Then the boot survives and nothing is released', async () => {
      // The acquire half must never reject: a layer-build failure here would be
      // a FAILED BOOT for a best-effort background subscription.
      const calls: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope, status } = yield* buildListener(
            appWithKnowledge(),
            recordingDriver(calls, undefined)
          )
          expect(status.listening).toBe(false)
          yield* Scope.close(scope, Exit.void)
          expect(calls.closed).toEqual([])
        })
      )
    })
  })

  describe('Given nothing to listen for', () => {
    test('When there is no app Then the layer is inert and opens no connection', async () => {
      const calls: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope, status } = yield* buildListener(
            undefined,
            recordingDriver(calls, fakeClient)
          )
          expect(status.listening).toBe(false)
          expect(calls.opened).toEqual([])
          yield* Scope.close(scope, Exit.void)
        })
      )
    })

    test('When the dialect is SQLite Then the layer is inert and opens no connection', async () => {
      // PostgreSQL-only feature: no PL/pgSQL triggers, no `pg_notify`, no LISTEN.
      delete process.env.DATABASE_URL
      const calls: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope, status } = yield* buildListener(
            appWithKnowledge(),
            recordingDriver(calls, fakeClient)
          )
          expect(status.listening).toBe(false)
          expect(calls.opened).toEqual([])
          yield* Scope.close(scope, Exit.void)
        })
      )
    })

    test('When no agent binds a knowledge table Then the layer is inert', async () => {
      const calls: DriverCalls = { opened: [], closed: [] }
      const app = { name: 'test-app', tables: [], agents: [] } as unknown as App
      await Effect.runPromise(
        Effect.gen(function* () {
          const { scope, status } = yield* buildListener(app, recordingDriver(calls, fakeClient))
          expect(status.listening).toBe(false)
          expect(calls.opened).toEqual([])
          yield* Scope.close(scope, Exit.void)
        })
      )
    })
  })

  describe('Given two servers in one process', () => {
    test('When one closes Then the other keeps its connection', async () => {
      // The `serverMode: 'inprocess'` contract: two boots in one process each
      // own their listener, and closing one leaves the other's connection open.
      const first: DriverCalls = { opened: [], closed: [] }
      const second: DriverCalls = { opened: [], closed: [] }
      await Effect.runPromise(
        Effect.gen(function* () {
          const a = yield* buildListener(appWithKnowledge(), recordingDriver(first, fakeClient))
          const b = yield* buildListener(appWithKnowledge(), recordingDriver(second, fakeClient))

          yield* Scope.close(a.scope, Exit.void)

          expect(first.closed).toEqual([fakeClient])
          expect(second.closed).toEqual([])

          yield* Scope.close(b.scope, Exit.void)
          expect(second.closed).toEqual([fakeClient])
        })
      )
    })
  })
})
