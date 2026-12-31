/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `Database` layer owns the client's lifetime: acquired once per runtime,
 * adopting a client the boot already built, closing it when the last runtime
 * releases. Exercised on the real SQLite driver (`:memory:`) through the
 * sanctioned `resetDbCache()` hook — no `mock.module()`.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Context, Effect, Layer, ManagedRuntime } from 'effect'
import { activeDialectKind } from './active-dialect'
import { DatabaseReleasedError, liveDatabaseLeases } from './database-lease'
import { getDb, hasBuiltDbClient, resetDbCache } from './db-bun'
import {
  Database,
  DatabaseLive,
  DatabaseUnownedLive,
  dialectOf,
  layerOverDatabase,
  unownedDatabase,
} from './layer'
import type { PortableDb } from './portable-db'

const previousUrl = process.env['DATABASE_URL']

/** The `Database` service, read off the running fiber. */
const readDatabase = Effect.service(Database)

const setUrl = (url: string | undefined): void => {
  if (url === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = url
}

/** The driver handle under a client. */
const driverHandle = (client: PortableDb): unknown =>
  (client as unknown as { readonly $client: unknown }).$client

/** The `bun:sqlite` handle under the memoised client. */
const rawSqlite = (): BunSqlite => {
  const handle = driverHandle(getDb())
  if (!(handle instanceof BunSqlite)) throw new TypeError('expected the SQLite driver')
  return handle
}

const isClosed = (handle: BunSqlite): boolean => {
  try {
    handle.query('select 1').get()
    return false
  } catch {
    return true
  }
}

beforeEach(() => {
  setUrl(':memory:')
  resetDbCache()
})

afterEach(() => {
  resetDbCache()
})

afterAll(() => {
  setUrl(previousUrl)
  resetDbCache()
})

describe('DatabaseLive', () => {
  test('is acquired once per runtime and carries the dialect of DATABASE_URL', async () => {
    const runtime = ManagedRuntime.make(DatabaseLive)
    const [first, second] = await runtime.runPromise(Effect.all([readDatabase, readDatabase]))
    expect(first).toBe(second)
    expect(first.dialect.kind).toBe('sqlite')
    expect(liveDatabaseLeases()).toBe(1)
    expect(activeDialectKind()).toBe('sqlite')
    await runtime.dispose()
  })

  test('adopts the client the boot already built instead of opening a second one', async () => {
    rawSqlite().run('create table boot_marker (id integer)')
    const before = rawSqlite()
    const runtime = ManagedRuntime.make(DatabaseLive)
    const service = await runtime.runPromise(readDatabase)
    expect(Object.is(driverHandle(service.client), before)).toBe(true)
    await runtime.dispose()
  })

  test('closes the client when released, and a later acquire builds a fresh one', async () => {
    const first = ManagedRuntime.make(DatabaseLive)
    const service = await first.runPromise(readDatabase)
    const firstHandle: unknown = driverHandle(service.client)
    await first.dispose()

    expect(firstHandle instanceof BunSqlite && isClosed(firstHandle)).toBe(true)
    expect(hasBuiltDbClient()).toBe(false)
    expect(liveDatabaseLeases()).toBe(0)
    expect(activeDialectKind()).toBeUndefined()

    const second = ManagedRuntime.make(DatabaseLive)
    const fresh = await second.runPromise(readDatabase)
    expect(driverHandle(fresh.client) === firstHandle).toBe(false)
    expect(isClosed(rawSqlite())).toBe(false)
    await second.dispose()
  })

  test('keeps the client open until the LAST runtime holding it releases', async () => {
    const a = ManagedRuntime.make(DatabaseLive)
    const b = ManagedRuntime.make(DatabaseLive)
    await a.runPromise(readDatabase)
    await b.runPromise(readDatabase)
    const handle = rawSqlite()
    await a.dispose()
    expect(isClosed(handle)).toBe(false)
    await b.dispose()
    expect(isClosed(handle)).toBe(true)
  })

  test('a released service refuses to serve, by name, instead of reopening a pool', async () => {
    const runtime = ManagedRuntime.make(DatabaseLive)
    const service = await runtime.runPromise(readDatabase)
    await runtime.dispose()
    expect(() => driverHandle(service.client)).toThrow(DatabaseReleasedError)
    expect(hasBuiltDbClient()).toBe(false)
  })

  test('a runtime whose generation a reset retired closes nothing on release', async () => {
    const stale = ManagedRuntime.make(DatabaseLive)
    await stale.runPromise(readDatabase)
    resetDbCache()
    const current = rawSqlite()
    await stale.dispose()
    expect(isClosed(current)).toBe(false)
  })

  test('resolves the postgres dialect from a postgres URL without connecting', async () => {
    setUrl('postgres://nobody@127.0.0.1:1/never')
    resetDbCache()
    const runtime = ManagedRuntime.make(DatabaseLive)
    const service = await runtime.runPromise(readDatabase)
    expect(service.dialect.kind).toBe('postgres')
    expect(service.dialect.sql.authTableRef('user').queryChunks).toEqual([{ value: 'auth.user' }])
    expect(hasBuiltDbClient()).toBe(false)
    await runtime.dispose()
  })
})

describe('the unowned client with no layer alive', () => {
  test('builds the client on first read, as the CLI and the boot steps need', () => {
    expect(hasBuiltDbClient()).toBe(false)
    expect(driverHandle(unownedDatabase().client)).toBeInstanceOf(BunSqlite)
    expect(hasBuiltDbClient()).toBe(true)
  })

  test('reaches the very client a running layer owns', async () => {
    const runtime = ManagedRuntime.make(DatabaseLive)
    const service = await runtime.runPromise(readDatabase)
    expect(driverHandle(unownedDatabase().client)).toBe(driverHandle(service.client))
    await runtime.dispose()
  })

  test('DatabaseUnownedLive owns nothing: its release leaves the client open', async () => {
    const handle = rawSqlite()
    await Effect.runPromise(
      Effect.provide(Effect.asVoid(readDatabase), Layer.fresh(DatabaseUnownedLive))
    )
    expect(isClosed(handle)).toBe(false)
    expect(liveDatabaseLeases()).toBe(0)
  })
})

describe('layerOverDatabase', () => {
  /** A two-member service, one a function and one a value. */
  class Probe extends Context.Service<
    Probe,
    { readonly kindOf: () => string; readonly sameClient: boolean }
  >()('Probe') {}

  test('builds every member over the provided client and dialect', async () => {
    const { client } = unownedDatabase()
    const provided = Layer.succeed(
      Database,
      Database.of({ client, dialect: dialectOf('postgres') })
    )
    const probe = await Effect.runPromise(
      Effect.provide(
        Effect.service(Probe),
        Layer.provide(
          layerOverDatabase(Probe, {
            kindOf: (_client, dialect) => () => dialect.kind,
            sameClient: (held) => held === client,
          }),
          provided
        )
      )
    )
    expect(probe.kindOf()).toBe('postgres')
    expect(probe.sameClient).toBe(true)
  })
})
