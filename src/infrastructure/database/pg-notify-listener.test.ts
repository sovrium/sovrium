/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect, Exit, Layer, Scope } from 'effect'
import {
  makePgNotifyListenerLayer,
  type PgNotifyConnection,
  type PgNotifyListenerDriver,
  type PgNotifyListenerStatus,
  type PgNotifySetup,
  type PgNotifySubscription,
} from './pg-notify-listener'

/**
 * The shared LISTEN skeleton, driven through an injected driver boundary (never
 * `mock.module`: it contaminates Bun's process-global module cache). Nothing
 * here connects.
 */

class TestListener extends Context.Service<TestListener, PgNotifyListenerStatus>()(
  'TestListener'
) {}

/** A connection stand-in. Only its identity is ever inspected. */
const fakeClient = { fake: 'client' } as unknown as PgNotifyConnection

interface Calls {
  readonly opened: { readonly databaseUrl: string; readonly setup: PgNotifySetup }[]
  readonly closed: { readonly client: PgNotifyConnection; readonly channel: string }[]
}

const recordingDriver = (
  calls: Calls,
  result: PgNotifyConnection | undefined
): PgNotifyListenerDriver => ({
  open: (databaseUrl, setup) => {
    calls.opened.push({ databaseUrl, setup })
    return Promise.resolve(result)
  },
  close: (client, channel) => {
    calls.closed.push({ client, channel })
    return Promise.resolve()
  },
})

const subscription = (onPayload: (raw: string) => Promise<void>): PgNotifySubscription => ({
  databaseUrl: 'postgresql://user:pass@localhost:5432/sovrium',
  setupSql: ['CREATE FUNCTION a()', 'CREATE TRIGGER a'],
  onPayload,
})

/** What a gate answers when this boot has no reason to listen. */
const NO_SUBSCRIPTION: PgNotifySubscription | undefined = undefined

const build = (
  shouldListen: Effect.Effect<PgNotifySubscription | undefined>,
  driver: PgNotifyListenerDriver
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Scope.provide(
      Layer.build(
        makePgNotifyListenerLayer(TestListener, {
          channel: 'sovrium_test',
          label: '[test]',
          shouldListen,
          driver,
        })
      ),
      scope
    )
    return { scope, status: Context.get(context, TestListener) }
  })

describe('makePgNotifyListenerLayer', () => {
  test('Given no reason to listen Then it is inert and opens no connection', async () => {
    const calls: Calls = { opened: [], closed: [] }
    await Effect.runPromise(
      Effect.gen(function* () {
        const { scope, status } = yield* build(
          Effect.succeed(NO_SUBSCRIPTION),
          recordingDriver(calls, fakeClient)
        )
        expect(status.listening).toBe(false)
        yield* Scope.close(scope, Exit.void)
      })
    )
    expect(calls.opened).toEqual([])
    expect(calls.closed).toEqual([])
  })

  test('Given a subscription Then it opens on the channel with the setup and closes once', async () => {
    const calls: Calls = { opened: [], closed: [] }
    await Effect.runPromise(
      Effect.gen(function* () {
        const { scope, status } = yield* build(
          Effect.succeed(subscription(() => Promise.resolve())),
          recordingDriver(calls, fakeClient)
        )
        expect(status.listening).toBe(true)
        expect(calls.closed).toEqual([])
        yield* Scope.close(scope, Exit.void)
      })
    )
    expect(calls.opened).toHaveLength(1)
    expect(calls.opened[0]?.databaseUrl).toBe('postgresql://user:pass@localhost:5432/sovrium')
    expect(calls.opened[0]?.setup.channel).toBe('sovrium_test')
    expect(calls.opened[0]?.setup.setupSql).toEqual(['CREATE FUNCTION a()', 'CREATE TRIGGER a'])
    expect(calls.closed).toEqual([{ client: fakeClient, channel: 'sovrium_test' }])
  })

  test('Given a connection that cannot be opened Then the build survives and nothing is closed', async () => {
    const calls: Calls = { opened: [], closed: [] }
    await Effect.runPromise(
      Effect.gen(function* () {
        const { scope, status } = yield* build(
          Effect.succeed(subscription(() => Promise.resolve())),
          recordingDriver(calls, undefined)
        )
        expect(status.listening).toBe(false)
        yield* Scope.close(scope, Exit.void)
      })
    )
    expect(calls.opened).toHaveLength(1)
    expect(calls.closed).toEqual([])
  })

  test('Given a notification Then the payload reaches the handler, and a rejecting handler is contained', async () => {
    const calls: Calls = { opened: [], closed: [] }
    const received: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        const { scope } = yield* build(
          Effect.succeed(
            subscription((raw) => {
              received.push(raw)
              return Promise.reject(new Error('provider down'))
            })
          ),
          recordingDriver(calls, fakeClient)
        )
        calls.opened[0]?.setup.onNotification('{"id":"1"}')
        yield* Effect.promise(() => Promise.resolve())
        yield* Scope.close(scope, Exit.void)
      })
    )
    expect(received).toEqual(['{"id":"1"}'])
  })
})
