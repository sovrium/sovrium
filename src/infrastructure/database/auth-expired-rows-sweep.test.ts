/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import {
  abandonedMetadataClientsDelete,
  abandonedRegisteredClientsDelete,
  expiredRowsDelete,
} from './auth-expired-rows-sweep'
import { dialectOf } from './drizzle/layer'

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = originalDatabaseUrl
  }
})

const CUTOFF = new Date('2026-10-30T12:00:00.000Z')

const flat = (text: string): string => text.replaceAll(/\s+/g, ' ').trim()

describe('expiredRowsDelete', () => {
  test('on PostgreSQL it targets the auth schema and binds the cutoff as an instant', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db'
    const dialect = new PgDialect()
    const deviceCodes = dialect.sqlToQuery(
      expiredRowsDelete(dialectOf('postgres'), 'device_code', CUTOFF)
    )
    const verifications = dialect.sqlToQuery(
      expiredRowsDelete(dialectOf('postgres'), 'verification', CUTOFF)
    )

    expect(flat(deviceCodes.sql)).toBe(
      'DELETE FROM auth.device_code WHERE expires_at < $1 RETURNING id'
    )
    expect(deviceCodes.params).toEqual(['2026-10-30T12:00:00.000Z'])
    expect(flat(verifications.sql)).toBe(
      'DELETE FROM auth.verification WHERE expires_at < $1 AND identifier NOT LIKE $2 RETURNING id'
    )
    expect(verifications.params).toEqual(['2026-10-30T12:00:00.000Z', 'invitation:%'])
  })

  test('on SQLite it targets the flat auth table and binds the cutoff in milliseconds', () => {
    delete process.env.DATABASE_URL
    const dialect = new SQLiteDialect()
    const query = dialect.sqlToQuery(expiredRowsDelete(dialectOf('sqlite'), 'device_code', CUTOFF))

    expect(flat(query.sql)).toBe('DELETE FROM auth_device_code WHERE expires_at < ? RETURNING id')
    expect(query.params).toEqual([CUTOFF.getTime()])
  })

  test('on SQLite it deletes only the rows whose expiry has passed', () => {
    delete process.env.DATABASE_URL
    const database = new Database(':memory:')
    database.run(
      'CREATE TABLE auth_verification (id TEXT PRIMARY KEY, identifier TEXT, expires_at INTEGER)'
    )
    const insert = database.prepare('INSERT INTO auth_verification VALUES (?, ?, ?)')
    insert.run('expired', 'reset-password:abc', CUTOFF.getTime() - 1)
    insert.run('expiring-now', 'reset-password:def', CUTOFF.getTime())
    insert.run('live', 'reset-password:ghi', CUTOFF.getTime() + 60_000)
    insert.run('expired-invitation', 'invitation:jkl', CUTOFF.getTime() - 1)

    const query = new SQLiteDialect().sqlToQuery(
      expiredRowsDelete(dialectOf('sqlite'), 'verification', CUTOFF)
    )
    const deleted = database.prepare(query.sql).all(...(query.params as (number | string)[]))

    expect(deleted).toEqual([{ id: 'expired' }])
    // An expired invitation stays: it is listed as expired and its link answers 410.
    expect(database.prepare('SELECT id FROM auth_verification ORDER BY id').all()).toEqual([
      { id: 'expired-invitation' },
      { id: 'expiring-now' },
      { id: 'live' },
    ])
  })
})

describe('abandonedMetadataClientsDelete', () => {
  test('on PostgreSQL it binds the cutoff as an instant and the discovery id as a value', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db'
    const query = new PgDialect().sqlToQuery(
      abandonedMetadataClientsDelete(dialectOf('postgres'), CUTOFF)
    )
    expect(flat(query.sql)).toBe(
      'DELETE FROM auth.oauth_client WHERE client_discovery_id = $1 AND created_at < $2' +
        ' AND NOT EXISTS (SELECT 1 FROM auth.oauth_consent held WHERE held.client_id = auth.oauth_client.client_id)' +
        ' AND NOT EXISTS (SELECT 1 FROM auth.oauth_access_token held WHERE held.client_id = auth.oauth_client.client_id)' +
        ' AND NOT EXISTS (SELECT 1 FROM auth.oauth_refresh_token held WHERE held.client_id = auth.oauth_client.client_id)' +
        ' RETURNING id'
    )
    expect(query.params).toEqual(['cimd', '2026-10-30T12:00:00.000Z'])
  })

  test('on SQLite it deletes only the old metadata-document clients nobody connected', () => {
    delete process.env.DATABASE_URL
    const database = new Database(':memory:')
    database.run(
      'CREATE TABLE auth_oauth_client (id TEXT PRIMARY KEY, client_id TEXT, client_discovery_id TEXT, created_at INTEGER)'
    )
    ;['auth_oauth_consent', 'auth_oauth_access_token', 'auth_oauth_refresh_token'].forEach(
      (table) => database.run(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, client_id TEXT)`)
    )
    const old = CUTOFF.getTime() - 1
    const client = database.prepare('INSERT INTO auth_oauth_client VALUES (?, ?, ?, ?)')
    client.run('abandoned', 'https://a.test/c', 'cimd', old)
    client.run('consented', 'https://b.test/c', 'cimd', old)
    client.run('with-access', 'https://c.test/c', 'cimd', old)
    client.run('with-refresh', 'https://d.test/c', 'cimd', old)
    client.run('recent', 'https://e.test/c', 'cimd', CUTOFF.getTime() + 1)
    client.run('registered', 'opaque-id', null, old)
    database.run("INSERT INTO auth_oauth_consent VALUES ('1', 'https://b.test/c')")
    database.run("INSERT INTO auth_oauth_access_token VALUES ('1', 'https://c.test/c')")
    database.run("INSERT INTO auth_oauth_refresh_token VALUES ('1', 'https://d.test/c')")

    const query = new SQLiteDialect().sqlToQuery(
      abandonedMetadataClientsDelete(dialectOf('sqlite'), CUTOFF)
    )
    const deleted = database.prepare(query.sql).all(...(query.params as (number | string)[]))

    expect(deleted).toEqual([{ id: 'abandoned' }])
    expect(database.prepare('SELECT id FROM auth_oauth_client ORDER BY id').all()).toEqual([
      { id: 'consented' },
      { id: 'recent' },
      { id: 'registered' },
      { id: 'with-access' },
      { id: 'with-refresh' },
    ])
  })
})

describe('abandonedRegisteredClientsDelete', () => {
  test('on PostgreSQL it selects on the mark, bound as a boolean', () => {
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/db'
    const query = new PgDialect().sqlToQuery(
      abandonedRegisteredClientsDelete(dialectOf('postgres'), CUTOFF)
    )
    expect(flat(query.sql)).toStartWith(
      'DELETE FROM auth.oauth_client WHERE registered_anonymously = $1 AND created_at < $2'
    )
    expect(query.params).toEqual([true, '2026-10-30T12:00:00.000Z'])
  })

  test('on SQLite it deletes only old marked clients nobody connected', () => {
    delete process.env.DATABASE_URL
    const database = new Database(':memory:')
    database.run(
      'CREATE TABLE auth_oauth_client (id TEXT PRIMARY KEY, client_id TEXT, registered_anonymously INTEGER, created_at INTEGER)'
    )
    ;['auth_oauth_consent', 'auth_oauth_access_token', 'auth_oauth_refresh_token'].forEach(
      (table) => database.run(`CREATE TABLE ${table} (id TEXT PRIMARY KEY, client_id TEXT)`)
    )
    const old = CUTOFF.getTime() - 1
    const client = database.prepare('INSERT INTO auth_oauth_client VALUES (?, ?, ?, ?)')
    client.run('abandoned', 'a', 1, old)
    client.run('connected', 'b', 1, old)
    client.run('recent', 'c', 1, CUTOFF.getTime() + 1)
    client.run('by-admin', 'd', null, old)
    client.run('resource-server', 'sovrium-mcp-resource-server', null, old)
    database.run("INSERT INTO auth_oauth_consent VALUES ('1', 'b')")

    const query = new SQLiteDialect().sqlToQuery(
      abandonedRegisteredClientsDelete(dialectOf('sqlite'), CUTOFF)
    )
    const deleted = database.prepare(query.sql).all(...(query.params as (number | string)[]))

    expect(deleted).toEqual([{ id: 'abandoned' }])
    expect(database.prepare('SELECT id FROM auth_oauth_client ORDER BY id').all()).toEqual([
      { id: 'by-admin' },
      { id: 'connected' },
      { id: 'recent' },
      { id: 'resource-server' },
    ])
  })
})
