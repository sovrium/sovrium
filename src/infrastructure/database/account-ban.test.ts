/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { banAndSignOut } from './account-ban'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const NOW = Date.now()
const sqlite = dialectOf('sqlite')

/** An in-memory SQLite database migrated by the shipped migrations: Lucie, signed in, who connected a client. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    'INSERT INTO auth_user (id, name, email, email_verified, banned, created_at, updated_at) VALUES (?, ?, ?, 0, 0, ?, ?)',
    ['lucie', 'Lucie', 'lucie@example.test', NOW, NOW]
  )
  client.run(
    'INSERT INTO auth_session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)',
    ['s1', NOW + 3_600_000, 'token-1', NOW, NOW, 'lucie']
  )
  client.run(
    'INSERT INTO auth_oauth_consent (id, user_id, client_id, scopes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['c1', 'lucie', 'claude', '["openid"]', NOW, NOW]
  )
  return { client, db: orm as unknown as PortableDb }
}

const countOf = (client: SqliteDatabase, table: string): number =>
  (client.query(`SELECT count(*) AS n FROM ${table}`).get() as { readonly n: number }).n

const isBanned = (client: SqliteDatabase): boolean =>
  (client.query("SELECT banned FROM auth_user WHERE id = 'lucie'").get() as { banned: number })
    .banned === 1

describe('banAndSignOut', () => {
  test('a ban ends the sessions and the connections, and logs nothing', async () => {
    const { client, db } = migratedDatabase()
    const logged: unknown[] = []

    await banAndSignOut(db, sqlite, 'lucie', {
      reason: 'compromised',
      logFailure: (_message, cause) => {
        logged.push(cause)
      },
    })

    expect(isBanned(client)).toBe(true)
    expect(countOf(client, 'auth_session')).toBe(0)
    expect(countOf(client, 'auth_oauth_consent')).toBe(0)
    expect(logged).toEqual([])
  })

  test('when ending the connections fails, the ban stands, the cause is logged, and nothing is raised', async () => {
    const { client, db } = migratedDatabase()
    // The connections cannot be ended: the first of their deletes fails.
    client.run('DROP TABLE auth_oauth_consent')
    const logged: { readonly message: string; readonly cause: unknown }[] = []

    await banAndSignOut(db, sqlite, 'lucie', {
      logFailure: (message, cause) => {
        logged.push({ message, cause })
      },
    })

    expect(isBanned(client)).toBe(true)
    expect(countOf(client, 'auth_session')).toBe(0)
    expect(logged).toHaveLength(1)
    expect(logged[0]!.message).toContain('ban stood')
    expect(logged[0]!.cause).toBeInstanceOf(Error)
  })

  test('when ending the sessions fails, the connections are still ended, then the session error is raised', async () => {
    const { client, db } = migratedDatabase()
    // The sessions cannot be ended: their delete fails.
    client.run('DROP TABLE auth_session')
    const logged: unknown[] = []

    const failure = await banAndSignOut(db, sqlite, 'lucie', {
      logFailure: (_message, cause) => {
        logged.push(cause)
      },
    }).then(
      () => undefined,
      (error: unknown) => error
    )

    expect(String(failure)).toContain('auth_session')
    expect(isBanned(client)).toBe(true)
    expect(countOf(client, 'auth_oauth_consent')).toBe(0)
    expect(logged).toEqual([])
  })

  test('when both fail, the session error is raised and the connection failure is logged', async () => {
    const { client, db } = migratedDatabase()
    client.run('DROP TABLE auth_session')
    client.run('DROP TABLE auth_oauth_consent')
    const logged: { readonly message: string; readonly cause: unknown }[] = []

    const failure = await banAndSignOut(db, sqlite, 'lucie', {
      logFailure: (message, cause) => {
        logged.push({ message, cause })
      },
    }).then(
      () => undefined,
      (error: unknown) => error
    )

    expect(String(failure)).toContain('auth_session')
    expect(isBanned(client)).toBe(true)
    expect(logged).toHaveLength(1)
    expect(String(logged[0]!.cause)).toContain('auth_oauth_consent')
  })
})
