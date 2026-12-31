/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Work that outlives its server reaches the database through that server's
 * lease, so it is refused instead of reopening a pool nothing would close.
 *
 * Exercised on the real SQLite driver (`:memory:`): a runtime holding the
 * owning `DatabaseLive` is built, the service under test is taken from it, the
 * runtime is disposed the way a stopped server disposes it, and the service is
 * used. The client memo staying empty is the half that matters: a forwarder
 * would have passed the read and rebuilt the client.
 */

import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Layer, ManagedRuntime } from 'effect'
import { Auth } from '@/infrastructure/auth/better-auth/auth-service'
import { DatabaseReleasedError } from '@/infrastructure/database/drizzle/database-lease'
import { hasBuiltDbClient, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { Database, DatabaseLive } from '@/infrastructure/database/drizzle/layer'
import { createAppServicesLayer } from '@/infrastructure/layers/app-services-layer'
import { RunOwnerLive } from '@/infrastructure/process/server-life'
import { makeAuthHookPolicies } from './auth-hook-policies'
import { purgeStaleCalendarFeedAddresses } from './calendar-feed-purge'
import { countRunningAutomations } from './idle-exit'
import type { App } from '@/domain/models/app'
import type { Auth as AuthConfig } from '@/domain/models/app/auth'

const previousUrl = process.env['DATABASE_URL']

const authConfig: AuthConfig = { strategies: [{ type: 'emailAndPassword' as const }] }

/** The `DatabaseService` of a runtime, and that runtime, disposed: a stopped server. */
const stoppedServerDatabase = async () => {
  const runtime = ManagedRuntime.make(DatabaseLive)
  const database = await runtime.runPromise(Effect.service(Database))
  await runtime.dispose()
  return database
}

/** Walk an error's causes, however many wrappers the path between put around it. */
const releasedIn = (error: unknown): boolean => {
  if (error instanceof DatabaseReleasedError) return true
  if (typeof error !== 'object' || error === null) return false
  const { cause, message } = error as { readonly cause?: unknown; readonly message?: unknown }
  if (typeof message === 'string' && message.includes('after the server that owned it stopped')) {
    return true
  }
  return cause !== undefined && releasedIn(cause)
}

/** What a thunk rejected with, or fail the test when it resolved. */
const rejectionOf = async (run: () => Promise<unknown>): Promise<unknown> => {
  const outcome = await run().then(
    () => ({ rejected: false as const }),
    (error: unknown) => ({ rejected: true as const, error })
  )
  if (!outcome.rejected) throw new Error('expected the database to refuse')
  return outcome.error
}

beforeEach(() => {
  resetDbCache()
  process.env['DATABASE_URL'] = ':memory:'
})

afterEach(() => {
  resetDbCache()
})

afterAll(() => {
  if (previousUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = previousUrl
})

describe('work reaching a stopped server', () => {
  test("Better Auth's adapter is refused, not reconnected", async () => {
    const runtime = ManagedRuntime.make(
      Layer.provideMerge(
        createAppServicesLayer(authConfig),
        Layer.merge(DatabaseLive, RunOwnerLive)
      )
    )
    const auth = await runtime.runPromise(Effect.service(Auth))
    const writer = await auth.accountWriter()
    await runtime.dispose()

    const refusal = await rejectionOf(() =>
      writer.findUserByEmail('nobody@example.com', { includeAccounts: false })
    )

    expect(releasedIn(refusal)).toBe(true)
    expect(hasBuiltDbClient()).toBe(false)
  })

  test('a hook of an instance with no domain services is refused', async () => {
    const policies = makeAuthHookPolicies(await stoppedServerDatabase())

    const refusal = await rejectionOf(() => policies.writeUserRole('user-1', 'admin'))

    expect(releasedIn(refusal)).toBe(true)
    expect(hasBuiltDbClient()).toBe(false)
  })

  test("the idle monitor's automation count is refused", async () => {
    const { client } = await stoppedServerDatabase()

    const refusal = await rejectionOf(() => countRunningAutomations(client))

    expect(releasedIn(refusal)).toBe(true)
    expect(hasBuiltDbClient()).toBe(false)
  })

  test('a config apply reopens nothing: the purge logs the refusal and returns', async () => {
    const database = await stoppedServerDatabase()

    await Effect.runPromise(
      purgeStaleCalendarFeedAddresses({ name: 'app', tables: [] } as unknown as App).pipe(
        Effect.provideService(Database, database)
      )
    )

    expect(hasBuiltDbClient()).toBe(false)
  })
})
