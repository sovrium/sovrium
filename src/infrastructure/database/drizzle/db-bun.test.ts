/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `hasBuiltDbClient` tells a connectivity check whether the request pool
 * exists yet: before it, a start's first read goes through the maintenance
 * slot; after it, the check reuses the pool instead of opening a connection
 * beside it (`bytea-adapter.ts`). Exercised on the real SQLite driver through
 * the sanctioned `resetDbCache()` hook — no `mock.module()`.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ownWritesAreGated } from '../sql/own-write-admission'
import { builtDriverHandles, getDb, hasBuiltDbClient, resetDbCache } from './db-bun'

describe('hasBuiltDbClient', () => {
  const previousUrl = process.env['DATABASE_URL']

  beforeAll(() => {
    process.env['DATABASE_URL'] = ':memory:'
    resetDbCache()
  })

  afterAll(() => {
    resetDbCache()
    if (previousUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = previousUrl
  })

  test('is false until the first getDb(), true after it, and false again after a reset', () => {
    expect(hasBuiltDbClient()).toBe(false)
    getDb()
    expect(hasBuiltDbClient()).toBe(true)
    resetDbCache()
    expect(hasBuiltDbClient()).toBe(false)
  })
})

/**
 * On PostgreSQL every statement of the process leaves through the client
 * `getDb()` is built over, so that client is the gated one
 * (`sql/own-write-admission.ts`): a write cannot reach the database around
 * it. Building a pool opens no connection, so no database is needed here.
 */
/** Put back an environment variable as it was. */
const restore = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

describe('the PostgreSQL client statements are built over', () => {
  const previous = {
    url: process.env['DATABASE_URL'],
    replicas: process.env['DATABASE_READ_REPLICA_URLS'],
  }

  afterAll(() => {
    resetDbCache()
    restore('DATABASE_URL', previous.url)
    restore('DATABASE_READ_REPLICA_URLS', previous.replicas)
    resetDbCache()
  })

  test('is gated, and the pool kept beside it for what is no data statement is not', () => {
    process.env['DATABASE_URL'] = 'postgresql://nobody@127.0.0.1:1/none'
    delete process.env['DATABASE_READ_REPLICA_URLS']
    resetDbCache()
    const client: unknown = Reflect.get(getDb(), '$client')
    expect(ownWritesAreGated(client)).toBe(true)
    expect(ownWritesAreGated(builtDriverHandles().primary)).toBe(false)
  })
})
