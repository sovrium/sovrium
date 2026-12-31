/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  detectPostgresOauthClientIdCollisions,
  detectSqliteOauthClientIdCollisions,
  formatOauthClientIdCollisionMessage,
  type OauthClientIdCollisionRow,
} from './oauth-client-id-preflight'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const row = (clientId: string, count = 2): OauthClientIdCollisionRow => ({ clientId, count })

describe('formatOauthClientIdCollisionMessage', () => {
  test('names every offending client id so the operator can find the rows', () => {
    const message = formatOauthClientIdCollisionMessage([row('mcp-client-alpha')])
    expect(message).toContain('client_id=mcp-client-alpha')
    expect(message).toContain('2 rows')
  })

  test('states that nothing was changed', () => {
    // The migrator runs the pending set in one transaction, so refusing here
    // leaves the database exactly where it was. Saying so is what stops an
    // operator reaching for a restore they do not need.
    expect(formatOauthClientIdCollisionMessage([row('x')])).toContain('Nothing has been changed')
  })

  test('refuses to choose a survivor, and says what deleting the wrong one costs', () => {
    const message = formatOauthClientIdCollisionMessage([row('dup')])
    expect(message).toContain('will not choose for you')
    expect(message).toContain('revokes a live integration')
  })

  test('summarises the tail instead of printing thousands of rows', () => {
    const many = Array.from({ length: 25 }, (_, i) => row(`client-${i}`))
    const message = formatOauthClientIdCollisionMessage(many)
    expect(message).toContain('25 duplicate client id(s)')
    expect(message).toContain('and 5 more id(s)')
    expect(message).toContain('client-19')
    expect(message).not.toContain('client-20')
  })
})

// ---------------------------------------------------------------------------
// SQLite — exercised against a REAL `bun:sqlite` database rather than a stub.
//
// The "already upgraded" short-circuit is a non-trivial SQL query over
// `pragma_index_list` / `pragma_index_info`, and it has to tell three things
// apart on the same table: the UNIQUE index over `client_id` (the constraint),
// the plain non-unique `oauthClient_clientId_idx` over the same column, and the
// implicit primary-key autoindex over `id`. A stub returns whatever the test
// author types, so it could only ever confirm the author's assumption. Only a
// real SQLite can settle whether the query separates those three.
// ---------------------------------------------------------------------------

/** Build the `auth_oauth_client` shapes this probe has to distinguish. */
const sqliteDb = (opts: {
  readonly table?: boolean
  readonly uniqueIndex?: boolean
  readonly plainIndex?: boolean
  readonly clientIds?: readonly string[]
}): ((sql: string) => readonly unknown[]) => {
  const db = new Database(':memory:')
  if (opts.table !== false) {
    db.exec(`CREATE TABLE auth_oauth_client (id text PRIMARY KEY, client_id text NOT NULL)`)
    if (opts.plainIndex === true) {
      db.exec(`CREATE INDEX oauthClient_clientId_idx ON auth_oauth_client (client_id)`)
    }
    if (opts.uniqueIndex === true) {
      db.exec(
        `CREATE UNIQUE INDEX auth_oauth_client_client_id_unique ON auth_oauth_client (client_id)`
      )
    }
    for (const [i, clientId] of (opts.clientIds ?? []).entries()) {
      db.query(`INSERT INTO auth_oauth_client (id, client_id) VALUES (?, ?)`).run(
        `row-${i}`,
        clientId
      )
    }
  }
  return (sql: string) => db.query(sql).all() as readonly unknown[]
}

describe('detectSqliteOauthClientIdCollisions', () => {
  test('is a no-op on a fresh install where the table does not exist yet', () => {
    expect(detectSqliteOauthClientIdCollisions(sqliteDb({ table: false }))).toEqual([])
  })

  test('is a no-op once the unique index exists, even over what were colliding rows', () => {
    // Already upgraded: the constraint is in place, so re-probing every boot
    // must cost nothing and must never re-refuse.
    const query = sqliteDb({ uniqueIndex: true, clientIds: ['a', 'b'] })
    expect(detectSqliteOauthClientIdCollisions(query)).toEqual([])
  })

  test('reports duplicate client ids on a pre-upgrade database', () => {
    const query = sqliteDb({ clientIds: ['dup', 'dup', 'solo'] })
    expect(detectSqliteOauthClientIdCollisions(query)).toEqual([{ clientId: 'dup', count: 2 }])
  })

  test('does NOT mistake the plain clientId index for the unique constraint', () => {
    // `oauthClient_clientId_idx` has shipped since 0000 over the very same
    // column. Treating it as the constraint would make the probe fail OPEN on
    // every pre-upgrade database — which is every database this guard is for.
    const query = sqliteDb({ plainIndex: true, clientIds: ['dup', 'dup'] })
    expect(detectSqliteOauthClientIdCollisions(query)).toEqual([{ clientId: 'dup', count: 2 }])
  })

  test('does NOT mistake the primary-key autoindex over id for the constraint', () => {
    // `id text PRIMARY KEY` gives the table a `sqlite_autoindex_…` unique index.
    // It is unique and single-column, so only the column-name check excludes it.
    const query = sqliteDb({ clientIds: ['dup', 'dup'] })
    expect(detectSqliteOauthClientIdCollisions(query)).not.toEqual([])
  })

  test('orders the worst offenders first so a truncated list names them', () => {
    const query = sqliteDb({ clientIds: ['small', 'small', 'big', 'big', 'big'] })
    expect(detectSqliteOauthClientIdCollisions(query).map((r) => [r.clientId, r.count])).toEqual([
      ['big', 3],
      ['small', 2],
    ])
  })
})

// ---------------------------------------------------------------------------
// PostgreSQL. OPT-IN via RUN_PG_MIGRATION_TESTS=1 plus a reachable Docker
// socket, matching the gate in `migrate-upgrade-path.test.ts` and
// `account-issuer-preflight.test.ts`.
//
// A SKIP here is indistinguishable from a PASS in the reporter output. Any
// claim that the Postgres probe is covered must be backed by a run reporting
// `0 skip` under RUN_PG_MIGRATION_TESTS=1.
//
// Why a REAL database and not a stub: the short-circuits compare driver output
// with `!== true` / `=== true`, and the unique-index probe is a `pg_index` /
// `pg_attribute` join whose correctness is a property of Postgres's catalogue,
// not of this file. Under any non-boolean BOOL mapping `table_exists !== true`
// holds even when the table is present, the probe returns [], and the migration
// walks into the opaque `duplicate key` error this file exists to prevent. It
// fails OPEN. Only a real driver against a real Postgres can settle that.
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'oauth-client-id-preflight',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('detectPostgresOauthClientIdCollisions', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  /** The exact call shape `migrate.ts` hands the probe. */
  const probe = () => detectPostgresOauthClientIdCollisions((sql) => client.unsafe(sql))

  /** Rebuild `auth.oauth_client`; the flags model the pre- and post-upgrade shapes. */
  const seed = async (
    opts: {
      readonly uniqueConstraint?: boolean
      readonly plainIndex?: boolean
    },
    clientIds: readonly string[]
  ): Promise<void> => {
    await client.unsafe(`DROP SCHEMA IF EXISTS auth CASCADE`)
    await client.unsafe(`CREATE SCHEMA auth`)
    await client.unsafe(
      `CREATE TABLE auth.oauth_client (id text PRIMARY KEY, client_id text NOT NULL)`
    )
    if (opts.plainIndex === true) {
      await client.unsafe(
        `CREATE INDEX "oauthClient_clientId_idx" ON auth.oauth_client (client_id)`
      )
    }
    for (const [i, clientId] of clientIds.entries()) {
      await client.unsafe(`INSERT INTO auth.oauth_client (id, client_id) VALUES ($1,$2)`, [
        `row-${i}`,
        clientId,
      ])
    }
    if (opts.uniqueConstraint === true) {
      await client.unsafe(
        `ALTER TABLE auth.oauth_client ADD CONSTRAINT oauth_client_client_id_unique UNIQUE (client_id)`
      )
    }
  }

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri())
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  test('is a no-op on a fresh install where the schema does not exist yet', async () => {
    await client.unsafe(`DROP SCHEMA IF EXISTS auth CASCADE`)
    expect(await probe()).toEqual([])
  })

  test('is a no-op once the unique constraint exists', async () => {
    await seed({ uniqueConstraint: true }, ['alpha', 'beta'])
    expect(await probe()).toEqual([])
  })

  test('reports duplicate client ids on a pre-upgrade database', async () => {
    await seed({}, ['dup', 'dup', 'solo'])
    expect(await probe()).toEqual([{ clientId: 'dup', count: 2 }])
  })

  test('does NOT fail open when the table exists and the constraint does not', async () => {
    // What this whole block exists for. If `bun:sql` ever stops mapping a
    // Postgres BOOL to a JS boolean, `table_exists !== true` holds here despite
    // the table being present, the probe returns [], and the migration walks
    // into the opaque failure. An empty result is the bug.
    await seed({}, ['dup', 'dup'])
    const collisions = await probe()
    expect(collisions).not.toEqual([])
    expect(collisions).toHaveLength(1)
  })

  test('does NOT mistake the plain clientId index for the unique constraint', async () => {
    // `oauthClient_clientId_idx` has shipped since 0000 over the same column.
    // Counting it as the constraint would fail OPEN on every pre-upgrade
    // database — which is every database this guard is for.
    await seed({ plainIndex: true }, ['dup', 'dup'])
    expect(await probe()).toEqual([{ clientId: 'dup', count: 2 }])
  })

  test('does NOT mistake the primary-key index over id for the constraint', async () => {
    // `id text PRIMARY KEY` is a unique single-column index on the same table;
    // only the column-name check excludes it.
    await seed({}, ['dup', 'dup'])
    expect(await probe()).toHaveLength(1)
  })

  test('coerces the string COUNT Postgres returns for a bigint into a number', async () => {
    await seed({}, ['u1', 'u1', 'u1'])
    const [first] = await probe()
    expect(first?.count).toBe(3)
    expect(typeof first?.count).toBe('number')
  })

  test('orders the worst offenders first so a truncated list names them', async () => {
    // `formatOauthClientIdCollisionMessage` prints only the first 20 ids, so the
    // ORDER BY decides which ids an operator actually gets told about.
    await seed({}, ['small', 'small', 'big', 'big', 'big'])
    expect((await probe()).map((r) => [r.clientId, r.count])).toEqual([
      ['big', 3],
      ['small', 2],
    ])
  })

  test('bun:sql maps a Postgres BOOL to a JS boolean, which is what makes `!== true` safe', async () => {
    // Driver-drift canary, asserted directly rather than inferred. If this ever
    // fails, the guard is failing OPEN — do not "fix" it by loosening the
    // comparisons without re-reading the branch above.
    await seed({}, [])
    const [state] = (await client.unsafe(
      `SELECT
         to_regclass('auth.oauth_client') IS NOT NULL AS table_exists,
         EXISTS (
           SELECT 1
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
           WHERE n.nspname = 'auth'
             AND c.relname = 'oauth_client'
             AND i.indisunique
             AND i.indnkeyatts = 1
             AND a.attname = 'client_id'
         ) AS unique_exists`
    )) as readonly Record<string, unknown>[]
    expect(typeof state?.['table_exists']).toBe('boolean')
    expect(state?.['table_exists']).toBe(true)
    expect(typeof state?.['unique_exists']).toBe('boolean')
    expect(state?.['unique_exists']).toBe(false)
  })
})
