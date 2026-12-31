/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  ACCOUNT_ISSUER_GUIDE_URL,
  detectPostgresAccountCollisions,
  detectSqliteAccountCollisions,
  formatAccountCollisionMessage,
  type AccountCollisionRow,
} from './account-issuer-preflight'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const row = (providerId: string, accountId: string, count = 2): AccountCollisionRow => ({
  providerId,
  accountId,
  count,
})

describe('formatAccountCollisionMessage', () => {
  test('names every offending pair so the operator can find the rows', () => {
    const message = formatAccountCollisionMessage([row('google', '11223344')])
    expect(message).toContain('provider_id=google')
    expect(message).toContain('account_id=11223344')
    expect(message).toContain(ACCOUNT_ISSUER_GUIDE_URL)
  })

  test('states that nothing was changed', () => {
    // The migrator runs the pending set in one transaction, so refusing here
    // leaves the database exactly where it was. Saying so is what stops an
    // operator reaching for a restore they do not need.
    expect(formatAccountCollisionMessage([row('google', 'x')])).toContain(
      'Nothing has been changed'
    )
  })

  test('refuses to choose a survivor', () => {
    const message = formatAccountCollisionMessage([row('credential', 'u1')])
    expect(message).toContain('will not choose for you')
  })

  test('summarises the tail instead of printing thousands of rows', () => {
    const many = Array.from({ length: 25 }, (_, i) => row('google', `id-${i}`))
    const message = formatAccountCollisionMessage(many)
    expect(message).toContain('25 duplicate identity group(s)')
    expect(message).toContain('and 5 more group(s)')
    expect(message).toContain('id-19')
    expect(message).not.toContain('id-20')
  })
})

/** Stand in for `bun:sqlite`, answering each probe query from a fixture. */
const stub =
  (responses: Record<string, readonly unknown[]>) =>
  (sql: string): readonly unknown[] => {
    if (sql.includes('sqlite_master')) return responses['table'] ?? []
    if (sql.includes('PRAGMA table_info')) return responses['columns'] ?? []
    return responses['collisions'] ?? []
  }

describe('detectSqliteAccountCollisions', () => {
  test('is a no-op on a fresh install where the table does not exist yet', () => {
    expect(detectSqliteAccountCollisions(stub({ table: [] }))).toEqual([])
  })

  test('is a no-op once the issuer column exists', () => {
    // Costs nothing on every boot after the upgrade.
    const query = stub({
      table: [{ name: 'auth_account' }],
      columns: [{ name: 'id' }, { name: 'issuer' }],
      collisions: [{ provider_id: 'google', account_id: 'x', n: 2 }],
    })
    expect(detectSqliteAccountCollisions(query)).toEqual([])
  })

  test('reports duplicate identity groups on a pre-upgrade database', () => {
    const query = stub({
      table: [{ name: 'auth_account' }],
      columns: [{ name: 'id' }, { name: 'provider_id' }],
      collisions: [{ provider_id: 'google', account_id: '11223344', n: 2 }],
    })
    expect(detectSqliteAccountCollisions(query)).toEqual([
      { providerId: 'google', accountId: '11223344', count: 2 },
    ])
  })

  test('coerces a string count, which is how Postgres returns it', () => {
    const query = stub({
      table: [{ name: 'auth_account' }],
      columns: [{ name: 'provider_id' }],
      collisions: [{ provider_id: 'credential', account_id: 'u1', n: '3' }],
    })
    expect(detectSqliteAccountCollisions(query)[0]?.count).toBe(3)
  })
})

// PostgreSQL.
//
// OPT-IN via RUN_PG_MIGRATION_TESTS=1 plus a reachable Docker socket, matching
// the gate in `migrate-upgrade-path.test.ts`. A SKIP here is indistinguishable
// from a PASS in the reporter output. Any claim that the Postgres probe is
// covered must be backed by a run reporting `0 skip` under
// RUN_PG_MIGRATION_TESTS=1.
//
// Why a REAL database and not a stub: the two short-circuits below compare
// driver output with `!== true` / `=== true`. A stub returns whatever the test
// author types, so it can only ever confirm the author's assumption about the
// driver. What matters is the driver's own behaviour: whether `bun:sql` hands
// back a JS boolean for a Postgres BOOL, or `'t'` / `1` / a string. Under any
// non-boolean mapping `table_exists !== true` holds even when the table is
// present, the probe returns [], and the migration proceeds into exactly the
// opaque `UNIQUE constraint failed` this file exists to prevent. It would fail
// OPEN. Only a real driver against a real Postgres can settle that.

const dockerReachable = postgresContainerGate(
  'account-issuer-preflight',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('detectPostgresAccountCollisions', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  /** The exact call shape `migrate.ts` hands the probe. */
  const probe = () => detectPostgresAccountCollisions((sql) => client.unsafe(sql))

  /** Rebuild `auth.account` from scratch; `withIssuer` models the post-upgrade shape. */
  const seed = async (
    withIssuer: boolean,
    rows: readonly (readonly [id: string, accountId: string, providerId: string])[]
  ): Promise<void> => {
    await client.unsafe(`DROP SCHEMA IF EXISTS auth CASCADE`)
    await client.unsafe(`CREATE SCHEMA auth`)
    await client.unsafe(
      `CREATE TABLE auth.account (
         id text PRIMARY KEY,
         account_id text NOT NULL,
         provider_id text NOT NULL${withIssuer ? ', issuer text' : ''}
       )`
    )
    for (const [id, accountId, providerId] of rows) {
      await client.unsafe(
        `INSERT INTO auth.account (id, account_id, provider_id) VALUES ($1,$2,$3)`,
        [id, accountId, providerId]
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

  test('is a no-op once the issuer column exists, even over colliding rows', async () => {
    // Already upgraded: the UNIQUE index is in place, so re-probing every boot
    // must cost nothing and must never re-refuse.
    await seed(true, [
      ['1', '11223344', 'google'],
      ['2', '11223344', 'google'],
    ])
    expect(await probe()).toEqual([])
  })

  test('reports duplicate identity groups on a pre-upgrade database', async () => {
    await seed(false, [
      ['1', '11223344', 'google'],
      ['2', '11223344', 'google'],
      ['3', 'solo', 'google'],
    ])
    expect(await probe()).toEqual([{ providerId: 'google', accountId: '11223344', count: 2 }])
  })

  test('does NOT fail open when the table exists and the issuer column does not', async () => {
    // What this whole block exists for. If `bun:sql` ever stops mapping a
    // Postgres BOOL to a JS boolean, `table_exists !== true` holds here despite
    // the table being present, the probe returns [], and the migration walks
    // into the opaque failure. An empty result is the bug.
    await seed(false, [
      ['1', '11223344', 'google'],
      ['2', '11223344', 'google'],
    ])
    const collisions = await probe()
    expect(collisions).not.toEqual([])
    expect(collisions).toHaveLength(1)
  })

  test('coerces the string COUNT Postgres returns for a bigint into a number', async () => {
    await seed(false, [
      ['1', 'u1', 'credential'],
      ['2', 'u1', 'credential'],
      ['3', 'u1', 'credential'],
    ])
    const [first] = await probe()
    expect(first?.count).toBe(3)
    expect(typeof first?.count).toBe('number')
  })

  test('orders the worst offenders first so a truncated list names them', async () => {
    // `formatAccountCollisionMessage` prints only the first 20 groups, so the
    // ORDER BY is what decides which groups an operator actually gets told about.
    await seed(false, [
      ['1', 'small', 'google'],
      ['2', 'small', 'google'],
      ['3', 'big', 'google'],
      ['4', 'big', 'google'],
      ['5', 'big', 'google'],
    ])
    expect((await probe()).map((r) => [r.accountId, r.count])).toEqual([
      ['big', 3],
      ['small', 2],
    ])
  })

  test('bun:sql maps a Postgres BOOL to a JS boolean, which is what makes `!== true` safe', async () => {
    // Driver-drift canary, asserted directly rather than inferred. The probe's
    // two short-circuits are strict identity comparisons against `true`; they
    // are correct only while this holds. If this test ever fails, the guard is
    // failing OPEN and the comparisons must be revisited — do not "fix" it by
    // loosening them without re-reading the branch above.
    await seed(false, [])
    const [state] = (await client.unsafe(
      `SELECT
         to_regclass('auth.account') IS NOT NULL AS table_exists,
         EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'auth' AND table_name = 'account' AND column_name = 'issuer'
         ) AS column_exists`
    )) as readonly Record<string, unknown>[]
    expect(typeof state?.['table_exists']).toBe('boolean')
    expect(state?.['table_exists']).toBe(true)
    expect(typeof state?.['column_exists']).toBe('boolean')
    expect(state?.['column_exists']).toBe(false)
  })
})
