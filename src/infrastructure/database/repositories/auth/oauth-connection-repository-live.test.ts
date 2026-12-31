/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  changeConnectionAccessQuery,
  connectionStandsQuery,
  decodeStoredList,
  distinctConnections,
  endConnectionStatements,
  listConnectionsQuery,
  setConnectionAccessQuery,
  storedTokenRowStands,
  storedTokenStandingQuery,
  type StoredTokenTable,
} from './oauth-connection-repository-live'
import type { SQL } from 'drizzle-orm'

const SECOND = 1000
const CONSENTED = Date.UTC(2026, 11, 4, 9, 0, 0)
const sqlite = dialectOf('sqlite')

/** The library's SQLite list encoding: JSON text of the JSON text. */
const twiceEncoded = (list: readonly string[]) => JSON.stringify(JSON.stringify(list))

/** Two people, two clients, the grants the library writes when a client is allowed. */
const seeded = (): Database => {
  const database = new Database(':memory:')
  database.run(
    'CREATE TABLE auth_oauth_client (id TEXT PRIMARY KEY, client_id TEXT, name TEXT, client_discovery_id TEXT, redirect_uris TEXT)'
  )
  database.run(
    'CREATE TABLE auth_oauth_consent (id TEXT PRIMARY KEY, user_id TEXT, client_id TEXT, created_at INTEGER, access TEXT, reference_id TEXT)'
  )
  database.run('CREATE TABLE auth_member (user_id TEXT, organization_id TEXT)')
  database.run('CREATE TABLE auth_organization (id TEXT PRIMARY KEY, name TEXT)')
  ;['auth_oauth_access_token', 'auth_oauth_refresh_token'].forEach((table) =>
    database.run(
      `CREATE TABLE ${table} (id TEXT PRIMARY KEY, user_id TEXT, client_id TEXT, created_at INTEGER, session_id TEXT, reference_id TEXT, revoked INTEGER)`
    )
  )
  database.run('CREATE TABLE auth_session (id TEXT PRIMARY KEY, sign_in_method TEXT)')
  const client = database.prepare('INSERT INTO auth_oauth_client VALUES (?, ?, ?, ?, ?)')
  client.run('row-sync', 'sync', 'Atelier Sync', null, twiceEncoded(['http://localhost:1/cb']))
  client.run('row-devis', 'devis', 'Devis Express', null, twiceEncoded(['https://devis.test/cb']))
  const consent = database.prepare(
    'INSERT INTO auth_oauth_consent (id, user_id, client_id, created_at) VALUES (?, ?, ?, ?)'
  )
  consent.run('c1', 'margaux', 'sync', CONSENTED)
  consent.run('c2', 'margaux', 'devis', CONSENTED + 60 * SECOND)
  consent.run('c3', 'bastien', 'sync', CONSENTED)
  consent.run('c4', 'margaux', 'gone', CONSENTED)
  const refresh = database.prepare(
    'INSERT INTO auth_oauth_refresh_token (id, user_id, client_id, created_at) VALUES (?, ?, ?, ?)'
  )
  refresh.run('r1', 'margaux', 'sync', CONSENTED + 5 * SECOND)
  refresh.run('r2', 'margaux', 'devis', CONSENTED + 61 * SECOND)
  refresh.run('r3', 'bastien', 'sync', CONSENTED)
  const access = database.prepare(
    'INSERT INTO auth_oauth_access_token (id, user_id, client_id, created_at) VALUES (?, ?, ?, ?)'
  )
  access.run('a1', 'margaux', 'sync', CONSENTED + 9 * SECOND)
  return database
}

const run = (database: Database, query: SQL): readonly Record<string, unknown>[] => {
  const compiled = new SQLiteDialect().sqlToQuery(query)
  return database.prepare(compiled.sql).all(...(compiled.params as (number | string)[])) as Record<
    string,
    unknown
  >[]
}

const stands = (database: Database, userId: string, clientId: string, issuedAtMs: number) =>
  run(
    database,
    connectionStandsQuery(
      sqlite,
      { userId, clientId, organizationId: undefined },
      new Date(issuedAtMs)
    )
  ).length > 0

describe('whether a token’s connection stands', () => {
  test('a token issued in the second of the consent, or after it, stands', () => {
    const database = seeded()
    expect(stands(database, 'margaux', 'sync', CONSENTED)).toBe(true)
    expect(stands(database, 'margaux', 'sync', CONSENTED + 3600 * SECOND)).toBe(true)
  })

  test('a token issued before the consent was given does not stand', () => {
    expect(stands(seeded(), 'margaux', 'devis', CONSENTED)).toBe(false)
  })

  test('another person’s consent to the same client does not hold a token up', () => {
    expect(stands(seeded(), 'chloe', 'sync', CONSENTED)).toBe(false)
  })
})

/** Margaux connects `sync` to the first of her two organisations, on top of what is seeded. */
const connectedToFirst = (): Database => {
  const database = seeded()
  database.run(
    "INSERT INTO auth_organization VALUES ('one', 'Atelier Nord'), ('two', 'Atelier Sud')"
  )
  database.run("INSERT INTO auth_member VALUES ('margaux', 'one'), ('margaux', 'two')")
  database.run("UPDATE auth_oauth_consent SET reference_id = 'one' WHERE id = 'c1'")
  return database
}

/** Whether a token of margaux's `sync` connection to that organisation stands. */
const standsIn = (database: Database, organizationId: string) =>
  run(
    database,
    connectionStandsQuery(
      sqlite,
      { userId: 'margaux', clientId: 'sync', organizationId },
      new Date(CONSENTED)
    )
  ).length > 0

describe('a connection of one organisation', () => {
  test('holds up a token naming it, and no other', () => {
    const database = connectedToFirst()
    expect(standsIn(database, 'one')).toBe(true)
    expect(standsIn(database, 'two')).toBe(false)
    expect(stands(database, 'margaux', 'sync', CONSENTED)).toBe(false)
  })

  test('stands no more once its person belongs to it no more', () => {
    const database = connectedToFirst()
    database.run("DELETE FROM auth_member WHERE organization_id = 'one'")
    expect(standsIn(database, 'one')).toBe(false)
  })

  test('is listed with the name of every organisation it works in, at its widest access', () => {
    const database = connectedToFirst()
    database.run(
      `INSERT INTO auth_oauth_consent VALUES ('c6', 'margaux', 'sync', ${CONSENTED + SECOND}, 'full', 'two')`
    )
    const records = distinctConnections(run(database, listConnectionsQuery(sqlite, 'margaux')))
    const sync = records.filter((record) => record.clientId === 'sync')
    expect(sync).toHaveLength(1)
    expect(sync[0]).toMatchObject({
      organizations: ['Atelier Sud', 'Atelier Nord'],
      access: 'full',
      consents: [
        { organizationId: 'two', access: 'full' },
        { organizationId: 'one', access: 'read' },
      ],
    })
    // The connection naming no organisation carries no consent apart.
    expect(records.filter((record) => record.clientId !== 'sync')).not.toContainEqual(
      expect.objectContaining({ consents: expect.anything() })
    )
  })

  test('takes the access chosen for it alone', () => {
    const database = connectedToFirst()
    database.run(
      `INSERT INTO auth_oauth_consent VALUES ('c6', 'margaux', 'sync', ${CONSENTED}, 'read', 'two')`
    )
    const changed = run(
      database,
      setConnectionAccessQuery(
        sqlite,
        { userId: 'margaux', clientId: 'sync', organizationId: 'one' },
        'full'
      )
    )
    expect(changed).toEqual([{ id: 'c1' }])
  })
})

/** A consent, a client per consent policy, and token rows keyed by their stored key. */
const withTokens = (): Database => {
  const database = new Database(':memory:')
  database.run('CREATE TABLE auth_oauth_client (client_id TEXT, skip_consent INTEGER)')
  database.run(
    'CREATE TABLE auth_oauth_consent (user_id TEXT, client_id TEXT, created_at INTEGER, reference_id TEXT)'
  )
  database.run('CREATE TABLE auth_member (user_id TEXT, organization_id TEXT)')
  ;['auth_oauth_access_token', 'auth_oauth_refresh_token'].forEach((table) =>
    database.run(
      `CREATE TABLE ${table} (token TEXT, user_id TEXT, client_id TEXT, created_at INTEGER, reference_id TEXT)`
    )
  )
  database.run("INSERT INTO auth_oauth_client VALUES ('agenda', 0), ('trusted', 1)")
  database.run(`INSERT INTO auth_oauth_consent VALUES ('margaux', 'agenda', ${CONSENTED}, NULL)`)
  const access = database.prepare(
    'INSERT INTO auth_oauth_access_token (token, user_id, client_id, created_at) VALUES (?, ?, ?, ?)'
  )
  access.run('covered', 'margaux', 'agenda', CONSENTED + 2 * SECOND)
  access.run('older', 'margaux', 'agenda', CONSENTED - 2 * SECOND)
  access.run('orphan', null, 'agenda', CONSENTED + 2 * SECOND)
  access.run('exempt', 'margaux', 'trusted', CONSENTED + 2 * SECOND)
  database.run(
    `INSERT INTO auth_oauth_refresh_token VALUES ('refresh', 'margaux', 'agenda', ${CONSENTED}, NULL)`
  )
  return database
}

/** Whether the token stored under `key` in `table` stands. */
const tokenStands = (database: Database, table: StoredTokenTable, key: string) => {
  const [row] = run(database, storedTokenStandingQuery(sqlite, table, key))
  return row !== undefined && storedTokenRowStands(row)
}

describe('whether an opaque token stands on its stored row', () => {
  test('a token created no earlier than its person’s consent stands, in either table', () => {
    const database = withTokens()
    expect(tokenStands(database, 'oauth_access_token', 'covered')).toBe(true)
    expect(tokenStands(database, 'oauth_refresh_token', 'refresh')).toBe(true)
  })

  test('once the consent is gone, the row left behind does not stand', () => {
    const database = withTokens()
    database.run('DELETE FROM auth_oauth_consent')
    expect(tokenStands(database, 'oauth_access_token', 'covered')).toBe(false)
    expect(tokenStands(database, 'oauth_refresh_token', 'refresh')).toBe(false)
  })

  test('a token older than the consent, or naming no person, does not stand', () => {
    const database = withTokens()
    expect(tokenStands(database, 'oauth_access_token', 'older')).toBe(false)
    expect(tokenStands(database, 'oauth_access_token', 'orphan')).toBe(false)
    expect(tokenStands(database, 'oauth_access_token', 'unknown')).toBe(false)
  })

  test('a client that skips consent stands on its row', () => {
    expect(tokenStands(withTokens(), 'oauth_access_token', 'exempt')).toBe(true)
  })
})

describe('ending connections', () => {
  test('ending one client removes that consent and its grants, and nothing else', () => {
    const database = seeded()
    const statements = endConnectionStatements(sqlite, 'margaux', 'sync')
    const removed = statements.map((statement) => run(database, statement))
    // The consent goes first, so a failure or a refresh between the deletes leaves only refused grants
    expect(removed[0]).toHaveLength(1)
    expect(stands(database, 'margaux', 'sync', CONSENTED + 3600 * SECOND)).toBe(false)
    expect(stands(database, 'margaux', 'devis', CONSENTED + 3600 * SECOND)).toBe(true)
    expect(stands(database, 'bastien', 'sync', CONSENTED)).toBe(true)
    expect(
      run(database, listConnectionsQuery(sqlite, undefined) as SQL).map((row) => row['user_id'])
    ).toEqual(['margaux', 'bastien'])
    const grants = database
      .query("SELECT id FROM auth_oauth_refresh_token WHERE user_id = 'margaux'")
      .all()
    expect(grants).toEqual([{ id: 'r2' }])
    expect(database.query('SELECT id FROM auth_oauth_access_token').all()).toEqual([])
  })

  test('ending every connection of a person leaves other people’s standing', () => {
    const database = seeded()
    endConnectionStatements(sqlite, 'margaux', undefined).forEach((statement) =>
      run(database, statement)
    )
    expect(stands(database, 'margaux', 'devis', CONSENTED + 3600 * SECOND)).toBe(false)
    expect(stands(database, 'bastien', 'sync', CONSENTED)).toBe(true)
  })
})

describe('listing connections', () => {
  test('a person’s connections, newest first, with when each last obtained access', () => {
    const records = distinctConnections(run(seeded(), listConnectionsQuery(sqlite, 'margaux')))
    expect(records.map((record) => [record.name, record.clientRowId])).toEqual([
      ['Devis Express', 'row-devis'],
      ['Atelier Sync', 'row-sync'],
    ])
    const sync = records[1]!
    expect(sync.redirectUris).toEqual(['http://localhost:1/cb'])
    expect(sync.connectedAt.getTime()).toBe(CONSENTED)
    expect(sync.lastActiveAt?.getTime()).toBe(CONSENTED + 9 * SECOND)
  })

  test('says which came from a session a passkey opened, while its token stands', () => {
    const database = seeded()
    database.run("INSERT INTO auth_session VALUES ('key', 'passkey'), ('word', NULL)")
    database.run("UPDATE auth_oauth_refresh_token SET session_id = 'key' WHERE id = 'r1'")
    database.run("UPDATE auth_oauth_refresh_token SET session_id = 'word' WHERE id = 'r2'")
    const fromPasskey = () =>
      distinctConnections(run(database, listConnectionsQuery(sqlite, 'margaux'))).map(
        (record) => [record.clientId, record.fromPasskey] as const
      )
    expect(fromPasskey()).toEqual([
      ['devis', undefined],
      ['sync', true],
    ])
    database.run("UPDATE auth_oauth_refresh_token SET revoked = 1 WHERE id = 'r1'")
    expect(fromPasskey()).toContainEqual(['sync', undefined])
  })

  test('a consent whose client no longer exists is not a connection', () => {
    const records = distinctConnections(run(seeded(), listConnectionsQuery(sqlite, 'margaux')))
    expect(records.map((record) => record.clientId)).not.toContain('gone')
  })

  test('two consents of one person to one client are one connection', () => {
    const database = seeded()
    database.run(
      `INSERT INTO auth_oauth_consent (id, user_id, client_id, created_at) VALUES ('c5', 'margaux', 'sync', ${CONSENTED - SECOND})`
    )
    const records = distinctConnections(run(database, listConnectionsQuery(sqlite, 'margaux')))
    expect(records.filter((record) => record.clientId === 'sync')).toHaveLength(1)
  })
})

describe('decoding a stored list', () => {
  test('reads an array, JSON text, and the twice-encoded text SQLite holds', () => {
    expect(decodeStoredList(['a'])).toEqual(['a'])
    expect(decodeStoredList('["a"]')).toEqual(['a'])
    expect(decodeStoredList(twiceEncoded(['a', 'b']))).toEqual(['a', 'b'])
  })

  test('reads anything else as an empty list, and drops what is not text', () => {
    expect(decodeStoredList('{a}')).toEqual([])
    expect(decodeStoredList(null)).toEqual([])
    expect(decodeStoredList('[1, "b", {}]')).toEqual(['b'])
  })
})

/** How many of margaux's consents to `sync` a conditional change to `access` wrote. */
const change = (database: Database, access: 'read' | 'full') =>
  run(database, changeConnectionAccessQuery(sqlite, 'margaux', 'sync', access)).length

describe('changing a connection’s access', () => {
  test('writes the consents that read otherwise, and a second identical change writes none', () => {
    const database = seeded()
    expect(change(database, 'full')).toBe(1)
    expect(change(database, 'full')).toBe(0)
    expect(change(database, 'read')).toBe(1)
    expect(change(database, 'read')).toBe(0)
    expect(database.query("SELECT access FROM auth_oauth_consent WHERE id = 'c1'").get()).toEqual({
      access: 'read',
    })
  })

  test('an empty stored access reads read, so setting read changes nothing', () => {
    const database = seeded()
    database.run("UPDATE auth_oauth_consent SET access = '' WHERE id = 'c3'")
    expect(change(database, 'read')).toBe(0)
    expect(
      run(database, changeConnectionAccessQuery(sqlite, 'bastien', 'sync', 'read'))
    ).toHaveLength(0)
    expect(database.query("SELECT access FROM auth_oauth_consent WHERE id = 'c1'").get()).toEqual({
      access: null,
    })
  })

  test('touches neither another person’s consent nor another client’s', () => {
    const database = seeded()
    change(database, 'full')
    expect(database.query("SELECT id FROM auth_oauth_consent WHERE access = 'full'").all()).toEqual(
      [{ id: 'c1' }]
    )
  })

  test('the consent-time record stays unconditional', () => {
    const database = seeded()
    database.run("UPDATE auth_oauth_consent SET access = 'read' WHERE id = 'c1'")
    expect(
      run(
        database,
        setConnectionAccessQuery(
          sqlite,
          { userId: 'margaux', clientId: 'sync', organizationId: undefined },
          'read'
        )
      )
    ).toHaveLength(1)
  })

  test('on PostgreSQL the same condition guards the update, bound as a value', () => {
    const compiled = new PgDialect().sqlToQuery(
      changeConnectionAccessQuery(dialectOf('postgres'), 'margaux', 'sync', 'read')
    )
    expect(compiled.sql).toBe(
      `UPDATE auth.oauth_consent SET access = $1 WHERE user_id = $2 AND client_id = $3 AND (CASE WHEN access = 'full' THEN 'full' ELSE 'read' END) <> $4 RETURNING id`
    )
    expect(compiled.params).toEqual(['read', 'margaux', 'sync', 'read'])
  })
})
