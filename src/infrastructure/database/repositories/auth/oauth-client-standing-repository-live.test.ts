/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { connectedMetadataClientQuery } from './oauth-client-standing-repository-live'

const NOW = new Date('2026-12-03T12:00:00.000Z')
const AT = NOW.getTime()

/** A database holding one client of each standing. */
const seeded = (): Database => {
  const database = new Database(':memory:')
  database.run(
    'CREATE TABLE auth_oauth_client (id TEXT PRIMARY KEY, client_id TEXT, client_discovery_id TEXT)'
  )
  database.run('CREATE TABLE auth_oauth_consent (id TEXT PRIMARY KEY, client_id TEXT)')
  ;['auth_oauth_access_token', 'auth_oauth_refresh_token'].forEach((table) =>
    database.run(
      `CREATE TABLE ${table} (id TEXT PRIMARY KEY, client_id TEXT, revoked INTEGER, expires_at INTEGER)`
    )
  )
  const client = database.prepare('INSERT INTO auth_oauth_client VALUES (?, ?, ?)')
  ;['consented', 'live-access', 'live-refresh', 'expired', 'revoked', 'stranger'].forEach((name) =>
    client.run(name, `https://${name}.test/c`, 'cimd')
  )
  client.run('registered', 'https://registered.test/c', null)
  database.run("INSERT INTO auth_oauth_consent VALUES ('1', 'https://consented.test/c')")
  database.run("INSERT INTO auth_oauth_consent VALUES ('2', 'https://registered.test/c')")
  const access = database.prepare('INSERT INTO auth_oauth_access_token VALUES (?, ?, ?, ?)')
  access.run('1', 'https://live-access.test/c', null, AT + 60_000)
  access.run('2', 'https://expired.test/c', null, AT - 1)
  access.run('3', 'https://revoked.test/c', AT - 1, AT + 60_000)
  const refresh = database.prepare('INSERT INTO auth_oauth_refresh_token VALUES (?, ?, ?, ?)')
  refresh.run('1', 'https://live-refresh.test/c', null, AT + 60_000)
  refresh.run('2', 'https://expired.test/c', null, AT)
  return database
}

const isConnected = (database: Database, clientId: string): boolean => {
  const query = new SQLiteDialect().sqlToQuery(
    connectedMetadataClientQuery(dialectOf('sqlite'), clientId, NOW)
  )
  return database.prepare(query.sql).all(...(query.params as (number | string)[])).length > 0
}

describe('connectedMetadataClientQuery', () => {
  test('a metadata-document client with a consent or a live token is connected', () => {
    const database = seeded()
    expect(isConnected(database, 'https://consented.test/c')).toBe(true)
    expect(isConnected(database, 'https://live-access.test/c')).toBe(true)
    expect(isConnected(database, 'https://live-refresh.test/c')).toBe(true)
  })

  test('expired or revoked tokens, no grant at all, or a registered client are not', () => {
    const database = seeded()
    expect(isConnected(database, 'https://expired.test/c')).toBe(false)
    expect(isConnected(database, 'https://revoked.test/c')).toBe(false)
    expect(isConnected(database, 'https://stranger.test/c')).toBe(false)
    expect(isConnected(database, 'https://registered.test/c')).toBe(false)
    expect(isConnected(database, 'https://never-stored.test/c')).toBe(false)
  })
})
