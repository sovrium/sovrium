/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * The identity stamp's triggers, read after EVERY migration has run on each
 * engine (a SQLite table rebuild drops its triggers silently, so a later
 * migration that rebuilds a covered table fails here), and driven through
 * real writes: each covered write moves the stamp, an uncovered one does not,
 * and the stamp never becomes visible before the write it records.
 *
 * The SQLite half always runs. The PostgreSQL half runs with
 * RUN_PG_MIGRATION_TESTS=1 and a reachable Docker.
 */

/** The covered tables and the events each one's triggers fire on. */
const COVERED = {
  user: ['insert', 'update', 'delete'],
  team: ['insert', 'update', 'delete'],
  team_member: ['insert', 'update', 'delete'],
  member: ['insert', 'update', 'delete'],
  user_access: ['insert', 'update', 'delete'],
  organization_closures: ['insert', 'update', 'delete'],
  session: ['delete'],
} as const

/** The covered tables of the `system` namespace; every other one is the auth library's. */
const IN_SYSTEM: ReadonlySet<string> = new Set(['user_access', 'organization_closures'])

/** What a test needs from one engine. */
interface Engine {
  readonly run: (statement: string) => Promise<void>
  readonly value: (statement: string) => Promise<unknown>
  /** The physical name of a covered table. */
  readonly table: (name: keyof typeof COVERED | 'organization') => string
  /** The stamp's physical table. */
  readonly stamp: string
  /** A timestamp literal for now. */
  readonly now: string
  /** A new `user_access` id (a uuid on PostgreSQL). */
  readonly accessId: (id: string) => string
  /** A `record_ids` literal. */
  readonly ids: (ids: readonly string[]) => string
}

const stampOf = async (db: Engine): Promise<number> =>
  Number(await db.value(`SELECT value FROM ${db.stamp} WHERE id = 1`))

/** One account with a session, a group, a membership and an assignment. */
const seed = async (db: Engine, id: string): Promise<void> => {
  await db.run(
    `INSERT INTO ${db.table('user')} (id, name, email, email_verified, created_at, updated_at)
     VALUES ('u-${id}', 'Nadia', '${id}@rota.example', FALSE, ${db.now}, ${db.now})`
  )
  await db.run(
    `INSERT INTO ${db.table('session')} (id, expires_at, token, created_at, updated_at, user_id)
     VALUES ('s-${id}', ${db.now}, 't-${id}', ${db.now}, ${db.now}, 'u-${id}')`
  )
  await db.run(
    `INSERT INTO ${db.table('organization')} (id, name, slug, created_at)
     VALUES ('o-${id}', 'Rota', 'rota-${id}', ${db.now})`
  )
  await db.run(
    `INSERT INTO ${db.table('team')} (id, name, organization_id, created_at, updated_at)
     VALUES ('g-${id}', 'night-crew', 'o-${id}', ${db.now}, ${db.now})`
  )
  await db.run(
    `INSERT INTO ${db.table('team_member')} (id, team_id, user_id) VALUES ('m-${id}', 'g-${id}', 'u-${id}')`
  )
  await db.run(
    `INSERT INTO ${db.table('member')} (id, organization_id, user_id, role, created_at)
     VALUES ('b-${id}', 'o-${id}', 'u-${id}', 'member', ${db.now})`
  )
  await db.run(
    `INSERT INTO ${db.table('user_access')} (id, user_id, table_slug, record_ids, role, created_at)
     VALUES (${db.accessId(id)}, 'u-${id}', 'depots', ${db.ids(['lille'])}, 'depot-lead', ${db.now})`
  )
}

/** The trigger matrix, identical on both engines. */
const stampSuite = (engine: () => Engine): void => {
  test('the stamp row exists, once', async () => {
    const db = engine()
    expect(Number(await db.value(`SELECT COUNT(*) FROM ${db.stamp}`))).toBe(1)
  })

  test('every covered write moves the stamp', async () => {
    const db = engine()
    await seed(db, 'moves')
    const writes = [
      `UPDATE ${db.table('user')} SET role = 'viewer' WHERE id = 'u-moves'`,
      `UPDATE ${db.table('user')} SET email = 'other@rota.example' WHERE id = 'u-moves'`,
      `UPDATE ${db.table('team')} SET name = 'overnight-crew' WHERE id = 'g-moves'`,
      `UPDATE ${db.table('team_member')} SET team_id = 'g-moves' WHERE id = 'm-moves'`,
      `UPDATE ${db.table('user_access')} SET role = 'viewer' WHERE user_id = 'u-moves'`,
      `DELETE FROM ${db.table('user_access')} WHERE user_id = 'u-moves'`,
      `DELETE FROM ${db.table('team_member')} WHERE id = 'm-moves'`,
      // A member given another role, then removed.
      `UPDATE ${db.table('member')} SET role = 'owner' WHERE id = 'b-moves'`,
      `DELETE FROM ${db.table('member')} WHERE id = 'b-moves'`,
      // An organisation closed, its date moved, then opened again.
      `INSERT INTO ${db.table('organization_closures')} (organization_id, closed_at) VALUES ('o-moves', ${db.now})`,
      `UPDATE ${db.table('organization_closures')} SET closed_at = ${db.now} WHERE organization_id = 'o-moves'`,
      `DELETE FROM ${db.table('organization_closures')} WHERE organization_id = 'o-moves'`,
      `DELETE FROM ${db.table('team')} WHERE id = 'g-moves'`,
      `DELETE FROM ${db.table('session')} WHERE id = 's-moves'`,
      `DELETE FROM ${db.table('user')} WHERE id = 'u-moves'`,
    ]
    for (const write of writes) {
      const before = await stampOf(db)
      await db.run(write)
      expect(await stampOf(db), write).toBeGreaterThan(before)
    }
  })

  test('an insert into each covered table moves the stamp', async () => {
    const db = engine()
    const before = await stampOf(db)
    await seed(db, 'inserts')
    // user, team, team_member, member, user_access: five covered inserts at least.
    expect(await stampOf(db)).toBeGreaterThanOrEqual(before + 5)
  })

  test('an organisation deleted leaves its closing state, whose erasure moves the stamp', async () => {
    const db = engine()
    await seed(db, 'erased')
    const closures = `SELECT COUNT(*) FROM ${db.table('organization_closures')} WHERE organization_id = 'o-erased'`
    await db.run(
      `INSERT INTO ${db.table('organization_closures')} (organization_id, closed_at) VALUES ('o-erased', ${db.now})`
    )
    expect(Number(await db.value(closures))).toBe(1)
    await db.run(`DELETE FROM ${db.table('team')} WHERE organization_id = 'o-erased'`)
    await db.run(`DELETE FROM ${db.table('organization')} WHERE id = 'o-erased'`)
    expect(Number(await db.value(closures))).toBe(1)
    const before = await stampOf(db)
    await db.run(
      `UPDATE ${db.table('organization_closures')} SET erased_at = ${db.now} WHERE organization_id = 'o-erased'`
    )
    expect(await stampOf(db)).toBeGreaterThan(before)
  })

  test('a session refreshed or opened does not move the stamp', async () => {
    const db = engine()
    await seed(db, 'refresh')
    const before = await stampOf(db)
    await db.run(`UPDATE ${db.table('session')} SET updated_at = ${db.now} WHERE id = 's-refresh'`)
    await db.run(
      `INSERT INTO ${db.table('session')} (id, expires_at, token, created_at, updated_at, user_id)
       VALUES ('s-refresh-2', ${db.now}, 't-refresh-2', ${db.now}, ${db.now}, 'u-refresh')`
    )
    expect(await stampOf(db)).toBe(before)
  })
}

// ---------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------

const sqliteEngine = (client: BunSqlite): Engine => ({
  run: async (statement) => {
    client.run(statement)
  },
  value: async (statement) =>
    Object.values((client.query(statement).get() as Record<string, unknown> | null) ?? {})[0],
  table: (name) => `${IN_SYSTEM.has(name) ? 'system' : 'auth'}_${name}`,
  stamp: 'system_identity_stamp',
  now: String(Date.now()),
  accessId: (id) => `'a-${id}'`,
  ids: (ids) => `'${JSON.stringify(ids)}'`,
})

describe('identity stamp triggers — SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-identity-stamp-'))
  const path = join(dir, 'stamp.db')
  let client: BunSqlite

  beforeAll(async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
    client.exec('PRAGMA journal_mode = WAL')
    client.exec('PRAGMA foreign_keys = ON')
  })

  afterAll(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('after every migration, each covered table carries one trigger per covered event', () => {
    const triggers = client
      .query(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger'`)
      .all() as { name: string; tbl_name: string; sql: string }[]
    const stamping = triggers.filter((trigger) => trigger.sql.includes('system_identity_stamp'))
    const expected = Object.entries(COVERED).flatMap(([table, events]) =>
      events.map((event) =>
        [`${IN_SYSTEM.has(table) ? 'system' : 'auth'}_${table}`, event].join(':')
      )
    )
    const found = stamping.map((trigger) =>
      [
        trigger.tbl_name,
        /AFTER (INSERT|UPDATE|DELETE)/i.exec(trigger.sql)?.[1]?.toLowerCase(),
      ].join(':')
    )
    expect(found.toSorted()).toEqual(expected.toSorted())
  })

  stampSuite(() => sqliteEngine(client))

  test('a reader during an open write sees the old stamp with the old access, and the new pair after the commit', async () => {
    const db = sqliteEngine(client)
    await seed(db, 'between')
    const reader = new BunSqlite(path)
    const pair = () =>
      reader
        .query(
          `SELECT u.role AS role, s.value AS stamp FROM auth_user u JOIN system_identity_stamp s ON s.id = 1 WHERE u.id = 'u-between'`
        )
        .get() as { role: string | null; stamp: number }
    try {
      const before = pair()
      client.run('BEGIN IMMEDIATE')
      client.run(`UPDATE auth_user SET role = 'viewer' WHERE id = 'u-between'`)
      // A remembered answer read now is filed under the stamp it was read with.
      expect(pair()).toEqual(before)
      client.run('COMMIT')
      const after = pair()
      expect(after.role).toBe('viewer')
      expect(after.stamp).toBeGreaterThan(before.stamp)
    } finally {
      reader.close()
    }
  })

  test('a rolled-back write leaves the stamp and the access as they were', async () => {
    const db = sqliteEngine(client)
    await seed(db, 'rollback')
    const before = await stampOf(db)
    client.run('BEGIN IMMEDIATE')
    client.run(`UPDATE auth_user SET role = 'viewer' WHERE id = 'u-rollback'`)
    client.run('ROLLBACK')
    expect(await stampOf(db)).toBe(before)
    expect(await db.value(`SELECT role FROM auth_user WHERE id = 'u-rollback'`)).not.toBe('viewer')
  })
})

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'identity-stamp-triggers',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const postgresEngine = (client: SQL): Engine => ({
  run: async (statement) => {
    await client.unsafe(statement)
  },
  value: async (statement) => {
    const rows = (await client.unsafe(statement)) as Record<string, unknown>[]
    return Object.values(rows[0] ?? {})[0]
  },
  table: (name) => `"${IN_SYSTEM.has(name) ? 'system' : 'auth'}"."${name}"`,
  stamp: '"system"."identity_stamp"',
  now: 'now()',
  accessId: () => 'gen_random_uuid()',
  ids: (ids) => `ARRAY[${ids.map((id) => `'${id}'`).join(', ')}]`,
})

describe.skipIf(!dockerReachable)('identity stamp triggers — PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let url: string
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const baseUrl = container.getConnectionUri()
    const admin = new SQL(baseUrl)
    await admin.unsafe('CREATE DATABASE identity_stamp')
    await admin.close()
    url = baseUrl.replace(/\/[^/?]+(\?|$)/, '/identity_stamp$1')
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  test('after every migration, each covered table carries its stamp triggers', async () => {
    const rows = (await client.unsafe(
      `SELECT event_object_schema AS schema, event_object_table AS table, event_manipulation AS event
         FROM information_schema.triggers WHERE action_statement LIKE '%identity_stamp_bump%'`
    )) as { schema: string; table: string; event: string }[]
    const found = rows.map((row) => `${row.table}:${row.event.toLowerCase()}`)
    const expected = Object.entries(COVERED).flatMap(([table, events]) =>
      events.map((event) => `${table}:${event}`)
    )
    expect([...new Set(found)].toSorted()).toEqual(expected.toSorted())
  })

  stampSuite(() => postgresEngine(client))

  test('a truncate of a covered table moves the stamp', async () => {
    const db = postgresEngine(client)
    await seed(db, 'truncate')
    const before = await stampOf(db)
    await db.run(`TRUNCATE ${db.table('user_access')}`)
    expect(await stampOf(db)).toBeGreaterThan(before)
  })

  test('a reader during an open write sees the old stamp with the old access, and the new pair after the commit', async () => {
    const db = postgresEngine(client)
    await seed(db, 'between')
    const reader = new SQL(url)
    const pair = async () => {
      const [row] = (await reader.unsafe(
        `SELECT u.role AS role, s.value AS stamp FROM "auth"."user" u JOIN "system"."identity_stamp" s ON s.id = 1 WHERE u.id = 'u-between'`
      )) as { role: string | null; stamp: string | number }[]
      return { role: row?.role ?? null, stamp: Number(row?.stamp) }
    }
    try {
      const before = await pair()
      const writer = await client.reserve()
      try {
        await writer.unsafe('BEGIN')
        await writer.unsafe(`UPDATE "auth"."user" SET role = 'viewer' WHERE id = 'u-between'`)
        // A remembered answer read now is filed under the stamp it was read with.
        expect(await pair()).toEqual(before)
        await writer.unsafe('COMMIT')
      } finally {
        writer.release()
      }
      const after = await pair()
      expect(after.role).toBe('viewer')
      expect(after.stamp).toBeGreaterThan(before.stamp)
    } finally {
      await reader.close()
    }
  })

  test('a rolled-back write leaves the stamp and the access as they were', async () => {
    const db = postgresEngine(client)
    await seed(db, 'rollback')
    const before = await stampOf(db)
    const writer = await client.reserve()
    try {
      await writer.unsafe('BEGIN')
      await writer.unsafe(`UPDATE "auth"."user" SET role = 'viewer' WHERE id = 'u-rollback'`)
      await writer.unsafe('ROLLBACK')
    } finally {
      writer.release()
    }
    expect(await stampOf(db)).toBe(before)
  })

  test('after every migration, every row trigger is deferred to the commit; only the truncate ones are not', async () => {
    const rows = (await client.unsafe(
      `SELECT tgname AS name, tgdeferrable AS deferrable, tginitdeferred AS deferred
         FROM pg_trigger WHERE tgname LIKE 'identity_stamp_%' AND NOT tgisinternal`
    )) as { name: string; deferrable: boolean; deferred: boolean }[]
    const rowTriggers = rows.filter((row) => !row.name.endsWith('_truncate'))
    const truncateTriggers = rows.filter((row) => row.name.endsWith('_truncate'))
    expect(rowTriggers.map((row) => row.name).toSorted()).toEqual(
      Object.keys(COVERED)
        .map((table) => `identity_stamp_${IN_SYSTEM.has(table) ? 'system' : 'auth'}_${table}`)
        .toSorted()
    )
    expect(truncateTriggers).toHaveLength(Object.keys(COVERED).length)
    for (const row of rowTriggers) {
      expect(row.deferrable && row.deferred, row.name).toBe(true)
    }
  })

  test('a reader during the commit itself sees the old stamp with the old access, and the new pair once it lands', async () => {
    const db = postgresEngine(client)
    await seed(db, 'committing')
    const reader = new SQL(url)
    const pair = async () => {
      const [row] = (await reader.unsafe(
        `SELECT u.role AS role, s.value AS stamp FROM "auth"."user" u JOIN "system"."identity_stamp" s ON s.id = 1 WHERE u.id = 'u-committing'`
      )) as { role: string | null; stamp: string | number }[]
      return { role: row?.role ?? null, stamp: Number(row?.stamp) }
    }
    const holder = await client.reserve()
    const writer = await client.reserve()
    try {
      const before = await pair()
      // GIVEN: a third connection holds the stamp row, so the writer's commit
      // stops inside its deferred bump.
      await holder.unsafe('BEGIN')
      await holder.unsafe(`SELECT value FROM "system"."identity_stamp" WHERE id = 1 FOR UPDATE`)
      const writerPid = await pidOf(writer)
      await writer.unsafe('BEGIN')
      await writer.unsafe(`UPDATE "auth"."user" SET role = 'viewer' WHERE id = 'u-committing'`)
      // A Bun query starts when it is subscribed to, so subscribe now.
      const committed = writer.unsafe('COMMIT').then(() => undefined)
      await waitUntilBlocked(writerPid)
      // WHEN: a reader lands while the commit is under way
      // THEN: it sees the old pair, never the new stamp with the old access
      expect(await pair()).toEqual(before)
      await holder.unsafe('COMMIT')
      await committed
      const after = await pair()
      expect(after.role).toBe('viewer')
      expect(after.stamp).toBe(before.stamp + 1)
    } finally {
      holder.release()
      writer.release()
      await reader.close()
    }
  })

  test('a sign-out beside an account update: both transactions commit, without a deadlock', async () => {
    const db = postgresEngine(client)
    await seed(db, 'deadlock')
    const before = await stampOf(db)
    const a = await client.reserve()
    const b = await client.reserve()
    try {
      const aPid = await pidOf(a)
      // A deletes a session; B updates the account; A updates the same account.
      await a.unsafe('BEGIN')
      await a.unsafe(`DELETE FROM "auth"."session" WHERE id = 's-deadlock'`)
      await b.unsafe('BEGIN')
      await b.unsafe(`UPDATE "auth"."user" SET role = 'viewer' WHERE id = 'u-deadlock'`)
      const aUpdate = a
        .unsafe(`UPDATE "auth"."user" SET name = 'Nadia B.' WHERE id = 'u-deadlock'`)
        .then(() => undefined)
      await waitUntilBlocked(aPid)
      // B commits first, then A: neither may fail.
      await b.unsafe('COMMIT')
      await aUpdate
      await a.unsafe('COMMIT')
    } finally {
      a.release()
      b.release()
    }
    const [row] = (await client.unsafe(
      `SELECT role, name FROM "auth"."user" WHERE id = 'u-deadlock'`
    )) as { role: string; name: string }[]
    expect(row).toEqual({ role: 'viewer', name: 'Nadia B.' })
    expect(await stampOf(db)).toBe(before + 2)
  })

  test('a hundred grants written in one transaction move the stamp by exactly one', async () => {
    const db = postgresEngine(client)
    await seed(db, 'bulk')
    const before = await stampOf(db)
    const writer = await client.reserve()
    try {
      await writer.unsafe('BEGIN')
      for (let index = 0; index < 100; index++) {
        await writer.unsafe(
          `INSERT INTO "system"."user_access" (user_id, table_slug, record_ids, role)
           VALUES ('u-bulk', 'depots', ARRAY['depot-${index}'], 'depot-lead')`
        )
      }
      await writer.unsafe('COMMIT')
    } finally {
      writer.release()
    }
    expect(await stampOf(db)).toBe(before + 1)
  })

  /** The backend pid behind a reserved connection. */
  const pidOf = async (connection: SQL): Promise<number> => {
    const [row] = (await connection.unsafe('SELECT pg_backend_pid() AS pid')) as { pid: number }[]
    return Number(row?.pid)
  }

  /** Resolves once `pid` is waiting on a lock; fails after ten seconds. */
  const waitUntilBlocked = async (pid: number): Promise<void> => {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      const [row] = (await client.unsafe(
        `SELECT wait_event_type AS wait FROM pg_stat_activity WHERE pid = ${pid}`
      )) as { wait: string | null }[]
      if (row?.wait === 'Lock') return
      await Bun.sleep(20)
    }
    throw new Error(`backend ${pid} never waited on a lock`)
  }
})
