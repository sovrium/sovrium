/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AUDIT_TRAIL_COLUMNS,
  holdsLegacyAuditTrail,
  isAuditTrailShape,
  relocateSqliteAuditTrail,
} from './audit-trail-relocation'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'

// Each PostgreSQL test below creates a database and applies every shipped migration
// to it, which outlasts Bun's 5 s default on a busy machine. A hang catcher, not a
// bound on how fast that is.
setDefaultTimeout(60_000)

/** The trail's shape, as `PRAGMA table_info` reports it. */
const TRAIL_SHAPE = AUDIT_TRAIL_COLUMNS.map((name) => ({
  name,
  type: name === 'created_at' ? 'INTEGER' : 'TEXT',
}))

describe('telling the audit trail from an app table of the same name', () => {
  test('the trail: exactly its fourteen columns, its id a text', () => {
    expect(isAuditTrailShape(TRAIL_SHAPE)).toBe(true)
    expect(isAuditTrailShape(TRAIL_SHAPE.map((c) => ({ ...c, type: c.type.toLowerCase() })))).toBe(
      true
    )
  })

  test('an app table: a numbered id and the app’s own fields', () => {
    expect(
      isAuditTrailShape([
        { name: 'id', type: 'INTEGER' },
        { name: 'entry', type: 'TEXT' },
        { name: 'created_at', type: 'TEXT' },
      ])
    ).toBe(false)
  })

  test('a table that only resembles the trail is the app’s: a column missing, added, or a numbered id', () => {
    expect(isAuditTrailShape(TRAIL_SHAPE.slice(1))).toBe(false)
    expect(isAuditTrailShape([...TRAIL_SHAPE, { name: 'entry', type: 'TEXT' }])).toBe(false)
    expect(
      isAuditTrailShape(TRAIL_SHAPE.map((c) => (c.name === 'id' ? { ...c, type: 'INTEGER' } : c)))
    ).toBe(false)
    expect(
      isAuditTrailShape([
        ...TRAIL_SHAPE.filter((c) => c.name !== 'transport'),
        { name: 'entry', type: 'TEXT' },
      ])
    ).toBe(false)
    expect(isAuditTrailShape([])).toBe(false)
  })
})

/** The trail as every release before the move created it, under its old name. */
const LEGACY_TRAIL_DDL = `CREATE TABLE audit_log (
  id text PRIMARY KEY NOT NULL,
  created_at integer NOT NULL,
  action text NOT NULL,
  actor_id text,
  actor_type text NOT NULL,
  actor_role text NOT NULL,
  actor_email text,
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  resource_name text,
  severity text NOT NULL,
  result text NOT NULL,
  transport text DEFAULT 'api' NOT NULL,
  metadata text,
  FOREIGN KEY (actor_id) REFERENCES auth_user(id) ON DELETE SET NULL
)`

const ENTRY_COLUMNS =
  'id, created_at, action, actor_type, actor_role, resource_type, resource_id, severity, result, metadata'
const ENTRY_VALUES = `'entry-1', '2026-11-01T09:00:00.000Z', 'user.role.changed', 'user', 'admin', 'user', 'user-2', 'info', 'success', '{"role":"operator"}'`

/** The tables of a SQLite database named after the trail, old name and new. */
const tables = (db: BunSqlite): readonly string[] =>
  (
    db
      .query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%audit_log'`)
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .toSorted()

describe('SQLite: the trail moves under the engine’s namespace', () => {
  const dirs: string[] = []
  const migrated = async (): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-trail-'))
    dirs.push(dir)
    const path = join(dir, 'app.db')
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    return path
  }
  afterAll(() => {
    dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  })

  test('a fresh install keeps the trail in system_audit_log and leaves audit_log free', async () => {
    const db = new BunSqlite(await migrated())
    expect(tables(db)).toEqual(['system_audit_log'])
    // The name is the author's: her table is created beside the trail.
    db.exec('CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, entry TEXT)')
    expect(holdsLegacyAuditTrail(db)).toBe(false)
    db.close()
  })

  test('a trail kept under the old name is carried across with its entries, once', async () => {
    const path = await migrated()
    const before = new BunSqlite(path)
    before.exec(LEGACY_TRAIL_DDL)
    before.exec('CREATE INDEX audit_log_action_idx ON audit_log (action)')
    before.exec(`INSERT INTO audit_log (${ENTRY_COLUMNS}) VALUES (${ENTRY_VALUES})`)
    before.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    // A second start finds nothing left to move.
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

    const after = new BunSqlite(path)
    expect(tables(after)).toEqual(['system_audit_log'])
    expect(
      after.query('SELECT id, created_at, action, transport, metadata FROM system_audit_log').all()
    ).toEqual([
      {
        id: 'entry-1',
        created_at: '2026-11-01T09:00:00.000Z',
        action: 'user.role.changed',
        transport: 'api',
        metadata: '{"role":"operator"}',
      },
    ])
    after.close()
  })

  test('an app table that took the name is left as it stands, and the trail starts empty', async () => {
    const path = await migrated()
    const before = new BunSqlite(path)
    before.exec('CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, entry TEXT)')
    before.exec(`INSERT INTO audit_log (entry) VALUES ('Stock counted, 42 oak panels')`)
    before.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

    const after = new BunSqlite(path)
    expect(relocateSqliteAuditTrail(after)).toBe(false)
    expect(after.query('SELECT entry FROM audit_log').all()).toEqual([
      { entry: 'Stock counted, 42 oak panels' },
    ])
    expect(after.query('SELECT count(*) AS n FROM system_audit_log').get()).toEqual({ n: 0 })
    after.close()
  })

  test('a trail the app added its own field to is the app’s table now, and is kept', async () => {
    const path = await migrated()
    const before = new BunSqlite(path)
    before.exec(LEGACY_TRAIL_DDL)
    before.exec('ALTER TABLE audit_log ADD COLUMN entry TEXT')
    before.exec(`INSERT INTO audit_log (${ENTRY_COLUMNS}) VALUES (${ENTRY_VALUES})`)
    before.close()

    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))

    const after = new BunSqlite(path)
    expect(tables(after)).toEqual(['audit_log', 'system_audit_log'])
    expect(after.query('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 1 })
    expect(after.query('SELECT count(*) AS n FROM system_audit_log').get()).toEqual({ n: 0 })
    after.close()
  })
})

// ---------------------------------------------------------------------------
// PostgreSQL: the migration carries the entries itself. OPT-IN, like every
// PostgreSQL migration suite (`migrate-upgrade-path.test.ts`): a skip reads as
// a pass, so a claim about PostgreSQL needs a run with RUN_PG_MIGRATION_TESTS=1.
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'audit-trail-relocation',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** The statement of the shipped migration that carries the entries across. */
const carryStatement = (): string => {
  const root = join(import.meta.dir, '../../../..', 'drizzle')
  const folder = readdirSync(root).find((name) => name.endsWith('_audit_trail_system_namespace'))
  const statements = readFileSync(join(root, folder ?? '', 'migration.sql'), 'utf8').split(
    '--> statement-breakpoint'
  )
  return statements.at(-1) ?? ''
}

const PG_LEGACY_TRAIL_DDL = `CREATE TABLE "public"."audit_log" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "action" text NOT NULL,
  "actor_id" text,
  "actor_type" text NOT NULL,
  "actor_role" text NOT NULL,
  "actor_email" text,
  "resource_type" text NOT NULL,
  "resource_id" text NOT NULL,
  "resource_name" text,
  "severity" text NOT NULL,
  "result" text NOT NULL,
  "transport" text DEFAULT 'api' NOT NULL,
  "metadata" jsonb
)`

/** How many ordinary tables named `audit_log` the `public` schema holds. */
const publicTrail = async (sql: SQL): Promise<number> =>
  (
    await sql.unsafe(
      `SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'audit_log'`
    )
  ).length

describe.skipIf(!dockerReachable)(
  'PostgreSQL: the trail moves under the engine’s namespace',
  () => {
    let stop: (() => Promise<unknown>) | undefined
    let baseUrl = ''

    const database = async (name: string): Promise<string> => {
      const admin = new SQL(baseUrl)
      await admin.unsafe(`CREATE DATABASE ${name}`)
      await admin.close()
      const url = baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`)
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      return url
    }
    beforeAll(async () => {
      const container = await startPostgresTestContainer()
      stop = () => container.stop()
      baseUrl = container.getConnectionUri()
    }, 180_000)

    afterAll(async () => {
      await stop?.()
    })

    test('a fresh install keeps the trail in system.audit_log and leaves public.audit_log free', async () => {
      const sql = new SQL(await database('trail_fresh'))
      expect(await publicTrail(sql)).toBe(0)
      expect((await sql.unsafe('SELECT count(*)::int AS n FROM "system"."audit_log"'))[0]).toEqual({
        n: 0,
      })
      await sql.close()
    })

    test('a trail kept under the old name is carried across with its entries, and running again changes nothing', async () => {
      const sql = new SQL(await database('trail_carried'))
      await sql.unsafe(PG_LEGACY_TRAIL_DDL)
      await sql.unsafe(
        `INSERT INTO "public"."audit_log" (${ENTRY_COLUMNS}) VALUES ('entry-1', '2026-11-01T09:00:00.000Z', 'user.role.changed', 'user', 'admin', 'user', 'user-2', 'info', 'success', '{"role":"operator"}'::jsonb)`
      )
      await sql.unsafe(carryStatement())
      await sql.unsafe(carryStatement())
      expect(await publicTrail(sql)).toBe(0)
      expect(
        await sql.unsafe('SELECT id, action, transport, metadata FROM "system"."audit_log"')
      ).toEqual([
        {
          id: 'entry-1',
          action: 'user.role.changed',
          transport: 'api',
          metadata: { role: 'operator' },
        },
      ])
      await sql.close()
    })

    test('an app table that took the name is left as it stands, and the trail starts empty', async () => {
      const sql = new SQL(await database('trail_app_table'))
      await sql.unsafe('CREATE TABLE "public"."audit_log" (id serial PRIMARY KEY, entry text)')
      await sql.unsafe(`INSERT INTO "public"."audit_log" (entry) VALUES ('Stock counted')`)
      await sql.unsafe(carryStatement())
      expect(await sql.unsafe('SELECT entry FROM "public"."audit_log"')).toEqual([
        { entry: 'Stock counted' },
      ])
      expect((await sql.unsafe('SELECT count(*)::int AS n FROM "system"."audit_log"'))[0]).toEqual({
        n: 0,
      })
      await sql.close()
    })

    test('a trail the app added its own field to is the app’s table now, and is kept', async () => {
      const sql = new SQL(await database('trail_taken_over'))
      await sql.unsafe(PG_LEGACY_TRAIL_DDL)
      await sql.unsafe('ALTER TABLE "public"."audit_log" ADD COLUMN entry text')
      await sql.unsafe(carryStatement())
      expect(await publicTrail(sql)).toBe(1)
      await sql.close()
    })
  }
)
