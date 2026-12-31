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
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { alignSignatureEvidenceGuardClock } from '../signature-evidence-guard-clock'
import { copySqliteIntoPostgres } from '../sqlite-to-postgres-copy'
import {
  convertRow,
  planColumns,
  selectStatement,
  type TargetColumn,
} from '../sqlite-to-postgres-copy-statements'
import { planTableCopies } from '../sqlite-to-postgres-table-map'
import { dialectOf } from './layer'
import { runMigrations } from './migrate'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * The evidence guards the signature tables' migration creates, driven through
 * the REAL migrations on both engines: the writes a signing flow makes pass,
 * every other write is refused by the database itself.
 *
 * The SQLite half always runs. The PostgreSQL half, and the SQLite →
 * PostgreSQL copy of a chain row's bytes, run with RUN_PG_MIGRATION_TESTS=1
 * and a reachable Docker (a skip reads like a pass in the reporter).
 */

/** What a test needs from one engine: run a statement, read one row, spell names and values. */
interface Engine {
  readonly run: (statement: string) => Promise<void>
  readonly one: (statement: string) => Promise<Record<string, unknown> | undefined>
  /** The physical name of a `system` table. */
  readonly table: (name: string) => string
  /** A timestamp literal, `offsetMs` from now. */
  readonly at: (offsetMs: number) => string
  /** A byte-string literal from hex. */
  readonly bytes: (hex: string) => string
  /** The physical name of `auth.user`. */
  readonly user: string
}

const HOUR = 3_600_000

/** One complete request, with a signer, a challenge, two chain rows and a subject. */
const seed = async (db: Engine, id: string, keepUntil: string = 'NULL'): Promise<void> => {
  await db.run(
    `INSERT INTO ${db.user} (id, name, email, email_verified, created_at, updated_at)
     VALUES ('u-${id}', 'Signer', '${id}@example.com', FALSE, ${db.at(0)}, ${db.at(0)})`
  )
  await db.run(
    `INSERT INTO ${db.table('signature_requests')}
       (id, flow_name, table_name, record_id, signing_order, statements, created_at, keep_until)
     VALUES ('r-${id}', 'contract', 'deals', '1', 'sequential', '{"en":"I agree"}', ${db.at(0)}, ${keepUntil})`
  )
  await db.run(
    `INSERT INTO ${db.table('signature_signers')}
       (id, request_id, signer_name, position, identity_kind, token_hash, user_id, created_at)
     VALUES ('s-${id}', 'r-${id}', 'client', 0, 'account', 'h-${id}', 'u-${id}', ${db.at(0)})`
  )
  await db.run(
    `INSERT INTO ${db.table('signature_challenges')}
       (id, signer_id, channel, code_hmac, expires_at, created_at)
     VALUES ('c-${id}', 's-${id}', 'email', 'hmac', ${db.at(HOUR)}, ${db.at(0)})`
  )
  await db.run(
    `INSERT INTO ${db.table('signature_evidence')}
       (id, request_id, seq, event_type, canonical_bytes, previous_hash, hash, created_at)
     VALUES ('e0-${id}', 'r-${id}', 0, 'created', ${db.bytes('00ff10')}, NULL, 'h0', ${db.at(0)}),
            ('e1-${id}', 'r-${id}', 1, 'invited', ${db.bytes('01')}, 'h0', 'h1', ${db.at(0)})`
  )
  await db.run(
    `INSERT INTO ${db.table('signature_subjects')}
       (id, request_id, signer_id, name, email, salts, created_at)
     VALUES ('p-${id}', 'r-${id}', 's-${id}', 'Ada', 'ada@example.com', '{"name":"s1"}', ${db.at(0)})`
  )
}

const REFUSED = /signature evidence/

/** The rule matrix, identical on both engines. */
const guardSuite = (engine: () => Engine): void => {
  test('a request advances its status and fills each write-once column once', async () => {
    const db = engine()
    await seed(db, 'req')
    const requests = db.table('signature_requests')
    await db.run(
      `UPDATE ${requests} SET status = 'signing', last_error = 'retry' WHERE id = 'r-req'`
    )
    await db.run(
      `UPDATE ${requests} SET status = 'completed', completed_at = ${db.at(0)}, keep_until = ${db.at(HOUR)}, proof_key = 'k' WHERE id = 'r-req'`
    )
    expect(await db.one(`SELECT status FROM ${requests} WHERE id = 'r-req'`)).toEqual({
      status: 'completed',
    })
    // Filling a write-once column left empty still works after completion.
    await db.run(`UPDATE ${requests} SET sealed_document_key = 's' WHERE id = 'r-req'`)
  })

  test('a request extends its deadline while it runs, and not once it ended', async () => {
    const db = engine()
    await seed(db, 'deadline')
    const requests = db.table('signature_requests')
    await db.run(`UPDATE ${requests} SET expires_at = ${db.at(HOUR)} WHERE id = 'r-deadline'`)
    await db.run(`UPDATE ${requests} SET expires_at = ${db.at(2 * HOUR)} WHERE id = 'r-deadline'`)
    await db.run(`UPDATE ${requests} SET status = 'expired' WHERE id = 'r-deadline'`)
    await expect(
      db.run(`UPDATE ${requests} SET expires_at = ${db.at(3 * HOUR)} WHERE id = 'r-deadline'`)
    ).rejects.toThrow(REFUSED)
    // keep_until stays write-once, the request having ended.
    await db.run(`UPDATE ${requests} SET keep_until = ${db.at(4 * HOUR)} WHERE id = 'r-deadline'`)
    await expect(
      db.run(`UPDATE ${requests} SET keep_until = ${db.at(5 * HOUR)} WHERE id = 'r-deadline'`)
    ).rejects.toThrow(REFUSED)
  })

  test('a request is filed under one organisation, once', async () => {
    const db = engine()
    await seed(db, 'filed')
    const requests = db.table('signature_requests')
    const file = (organization: string) =>
      db.run(`UPDATE ${requests} SET organization_id = ${organization} WHERE id = 'r-filed'`)
    await file(`'org-a'`)
    await file(`'org-a'`)
    await expect(file(`'org-b'`)).rejects.toThrow(REFUSED)
    await expect(file('NULL')).rejects.toThrow(REFUSED)
    expect(await db.one(`SELECT organization_id FROM ${requests} WHERE id = 'r-filed'`)).toEqual({
      organization_id: 'org-a',
    })
  })

  test('a request refuses to rewrite what it froze', async () => {
    const db = engine()
    await seed(db, 'freeze')
    const requests = db.table('signature_requests')
    await db.run(
      `UPDATE ${requests} SET document_hash = 'h0', status = 'completed' WHERE id = 'r-freeze'`
    )
    const refused = [
      `UPDATE ${requests} SET statements = '{"en":"I agree to more"}' WHERE id = 'r-freeze'`,
      `UPDATE ${requests} SET record_id = '2' WHERE id = 'r-freeze'`,
      `UPDATE ${requests} SET document_hash = 'h9' WHERE id = 'r-freeze'`,
      `UPDATE ${requests} SET document_hash = NULL WHERE id = 'r-freeze'`,
      `UPDATE ${requests} SET status = 'signing' WHERE id = 'r-freeze'`,
      `UPDATE ${requests} SET last_error = 'late' WHERE id = 'r-freeze'`,
    ]
    for (const statement of refused) {
      await expect(db.run(statement)).rejects.toThrow(REFUSED)
    }
  })

  test('a signer rotates its link, moves its reminder clock, clears its account on deletion, and freezes once signed', async () => {
    const db = engine()
    await seed(db, 'sig')
    const signers = db.table('signature_signers')
    await db.run(
      `UPDATE ${signers} SET token_hash = 'h-new', status = 'invited', delivered_at = ${db.at(0)}, last_notified_at = ${db.at(0)} WHERE id = 's-sig'`
    )
    // The reminder clock moves both ways: each message sets it, and nothing freezes it.
    await db.run(`UPDATE ${signers} SET last_notified_at = ${db.at(-3 * HOUR)} WHERE id = 's-sig'`)
    await expect(
      db.run(`UPDATE ${signers} SET user_id = 'someone-else' WHERE id = 's-sig'`)
    ).rejects.toThrow(REFUSED)
    await expect(db.run(`UPDATE ${signers} SET position = 1 WHERE id = 's-sig'`)).rejects.toThrow(
      REFUSED
    )

    // Deleting the account fires the FK's SET NULL, which the guard allows.
    await db.run(`DELETE FROM ${db.user} WHERE id = 'u-sig'`)
    expect(await db.one(`SELECT user_id FROM ${signers} WHERE id = 's-sig'`)).toEqual({
      user_id: null,
    })

    await db.run(
      `UPDATE ${signers} SET status = 'signed', signed_at = ${db.at(0)} WHERE id = 's-sig'`
    )
    await expect(
      db.run(`UPDATE ${signers} SET status = 'declined' WHERE id = 's-sig'`)
    ).rejects.toThrow(REFUSED)
    await expect(
      db.run(`UPDATE ${signers} SET signed_at = ${db.at(HOUR)} WHERE id = 's-sig'`)
    ).rejects.toThrow(REFUSED)
  })

  test('a challenge counts attempts upwards and is consumed once', async () => {
    const db = engine()
    await seed(db, 'otp')
    const challenges = db.table('signature_challenges')
    await db.run(`UPDATE ${challenges} SET attempts = attempts + 1 WHERE id = 'c-otp'`)
    await db.run(`UPDATE ${challenges} SET consumed_at = ${db.at(0)} WHERE id = 'c-otp'`)
    const refused = [
      `UPDATE ${challenges} SET attempts = 0 WHERE id = 'c-otp'`,
      `UPDATE ${challenges} SET consumed_at = NULL WHERE id = 'c-otp'`,
      `UPDATE ${challenges} SET code_hmac = 'other' WHERE id = 'c-otp'`,
      `UPDATE ${challenges} SET expires_at = ${db.at(2 * HOUR)} WHERE id = 'c-otp'`,
    ]
    for (const statement of refused) {
      await expect(db.run(statement)).rejects.toThrow(REFUSED)
    }
  })

  test('the chain is append-only, numbered once per request, and kept until its keep date', async () => {
    const db = engine()
    await seed(db, 'chain')
    const evidence = db.table('signature_evidence')
    const requests = db.table('signature_requests')
    await expect(
      db.run(`UPDATE ${evidence} SET hash = 'forged' WHERE id = 'e1-chain'`)
    ).rejects.toThrow(REFUSED)
    // The compare-and-set two writers race on.
    await expect(
      db.run(
        `INSERT INTO ${evidence} (id, request_id, seq, event_type, canonical_bytes, hash, created_at)
         VALUES ('e1b-chain', 'r-chain', 1, 'invited', ${db.bytes('02')}, 'h1b', ${db.at(0)})`
      )
    ).rejects.toThrow()
    // No keep date yet, then a future one: the chain stays.
    await expect(db.run(`DELETE FROM ${evidence} WHERE request_id = 'r-chain'`)).rejects.toThrow(
      REFUSED
    )
    await db.run(`UPDATE ${requests} SET keep_until = ${db.at(HOUR)} WHERE id = 'r-chain'`)
    await expect(db.run(`DELETE FROM ${evidence} WHERE request_id = 'r-chain'`)).rejects.toThrow(
      REFUSED
    )
  })

  test('a chain whose keep date has passed can be swept', async () => {
    const db = engine()
    await seed(db, 'swept', db.at(-HOUR))
    const evidence = db.table('signature_evidence')
    await db.run(`DELETE FROM ${evidence} WHERE request_id = 'r-swept'`)
    expect(
      await db.one(`SELECT count(*) AS n FROM ${evidence} WHERE request_id = 'r-swept'`)
    ).toEqual({ n: 0 })
  })

  test('a subject is never rewritten, and erasure deletes it before the keep date', async () => {
    const db = engine()
    await seed(db, 'subj')
    const subjects = db.table('signature_subjects')
    await expect(
      db.run(`UPDATE ${subjects} SET name = 'Someone' WHERE id = 'p-subj'`)
    ).rejects.toThrow(REFUSED)
    await db.run(`DELETE FROM ${subjects} WHERE signer_id = 's-subj'`)
    expect(
      await db.one(`SELECT count(*) AS n FROM ${subjects} WHERE signer_id = 's-subj'`)
    ).toEqual({ n: 0 })
  })
}

// ---------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------

const sqliteEngine = (client: BunSqlite): Engine => ({
  run: async (statement) => {
    client.run(statement)
  },
  one: async (statement) =>
    (client.query(statement).get() as Record<string, unknown> | null) ?? undefined,
  table: (name) => `system_${name}`,
  at: (offsetMs) => String(Date.now() + offsetMs),
  bytes: (hex) => `X'${hex}'`,
  user: 'auth_user',
})

describe('signature evidence guards — SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-guards-'))
  const path = join(dir, 'guards.db')
  let client: BunSqlite

  beforeAll(async () => {
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
    client.exec('PRAGMA foreign_keys = ON')
  })

  afterAll(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  guardSuite(() => sqliteEngine(client))

  test('a chain row is copied to PostgreSQL as the same bytes', () => {
    // GIVEN: a chain row whose bytes include NUL and high bytes
    const bytes = new Uint8Array([0, 255, 16, 0, 128, 10])
    client.run(
      `INSERT INTO system_signature_requests (id, flow_name, table_name, record_id, signing_order, statements, created_at)
       VALUES ('r-blob', 'contract', 'deals', '1', 'parallel', '{}', ${Date.now()})`
    )
    client
      .query(
        `INSERT INTO system_signature_evidence (id, request_id, seq, event_type, canonical_bytes, hash, created_at)
         VALUES ('e-blob', 'r-blob', 0, 'created', ?, 'h', ?)`
      )
      .run(bytes, Date.now())

    // WHEN: the copy plans the table and converts the row it reads
    const [copy] = planTableCopies(
      ['system_signature_evidence'],
      new Set(['system.signature_evidence'])
    ).copies
    expect(copy).toEqual({
      source: 'system_signature_evidence',
      schema: 'system',
      table: 'signature_evidence',
    })
    if (copy === undefined) return
    const source = client
      .query(`SELECT name, type, pk FROM pragma_table_info('system_signature_evidence')`)
      .all() as { name: string; type: string; pk: number }[]
    const target: readonly TargetColumn[] = source.map((column) => ({
      name: column.name,
      type:
        column.name === 'canonical_bytes'
          ? 'bytea'
          : column.name === 'created_at'
            ? 'timestamp with time zone'
            : column.type === 'integer'
              ? 'integer'
              : 'text',
      notNull: false,
      hasDefault: false,
      generated: false,
    }))
    const columns = planColumns(copy, source, target)
    const row = client
      .query(selectStatement('system_signature_evidence', columns, '"id"', `"id" = 'e-blob'`))
      .get() as Record<string, unknown>
    const values = convertRow(copy, columns, row)

    // THEN: the bytes column is bound as the exact bytes
    const index = columns.findIndex((column) => column.name === 'canonical_bytes')
    expect(columns[index]?.kind).toBe('bytea')
    expect(new Uint8Array(values[index] as Uint8Array)).toEqual(bytes)
  })
})

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

const dockerReachable = postgresContainerGate(
  'signature-evidence-guards',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const postgresEngine = (client: SQL): Engine => ({
  run: async (statement) => {
    await client.unsafe(statement)
  },
  one: async (statement) => {
    const rows = (await client.unsafe(statement)) as Record<string, unknown>[]
    const [row] = rows
    if (row === undefined) return undefined
    // `count(*)` is a bigint; the matrix compares plain numbers.
    return Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'bigint' || (key === 'n' && typeof value === 'string')
          ? Number(value)
          : value,
      ])
    )
  },
  table: (name) => `"system"."${name}"`,
  at: (offsetMs) => `(now() + interval '${offsetMs} milliseconds')`,
  bytes: (hex) => `'\\x${hex}'::bytea`,
  user: '"auth"."user"',
})

describe.skipIf(!dockerReachable)('signature evidence guards — PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let baseUrl: string
  let client: SQL

  const createDatabase = async (name: string): Promise<string> => {
    const admin = new SQL(baseUrl)
    await admin.unsafe(`CREATE DATABASE ${name}`)
    await admin.close()
    return baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`)
  }

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    baseUrl = container.getConnectionUri()
    const url = await createDatabase('signature_guards')
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  guardSuite(() => postgresEngine(client))

  test('the delete guard follows a pinned development timeline, then the real clock again', async () => {
    // GIVEN: a request kept 30 days from now, and a boot pinned 31 days ahead
    const db = postgresEngine(client)
    const day = 24 * HOUR
    await seed(db, 'pinned', db.at(30 * day))
    const runner = drizzlePg({ client }) as never
    const dialect = dialectOf('postgres')
    const pinned = { pinnedMs: Date.now() + 31 * day, bootedMs: Date.now() }
    const evidence = db.table('signature_evidence')

    // WHEN: the guard is put on the pinned timeline
    expect(await alignSignatureEvidenceGuardClock(runner, dialect, pinned)).toBe(true)

    // THEN: the chain past its keep date on that timeline can be swept
    await db.run(`DELETE FROM ${evidence} WHERE request_id = 'r-pinned'`)

    // WHEN: a boot without the pin puts the database clock back (once)
    expect(await alignSignatureEvidenceGuardClock(runner, dialect, undefined)).toBe(true)
    expect(await alignSignatureEvidenceGuardClock(runner, dialect, undefined)).toBe(false)

    // THEN: a chain kept 30 days is refused again
    await seed(db, 'unpinned', db.at(30 * day))
    await expect(db.run(`DELETE FROM ${evidence} WHERE request_id = 'r-unpinned'`)).rejects.toThrow(
      REFUSED
    )
  })

  test('a SQLite chain row is restored into PostgreSQL as the same bytes', async () => {
    // GIVEN: a SQLite database holding one chain row with NUL and high bytes
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-copy-'))
    const path = join(dir, 'source.db')
    const bytes = new Uint8Array([0, 255, 16, 0, 128, 10])
    try {
      await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
      const sqlite = new BunSqlite(path)
      sqlite.run(
        `INSERT INTO system_signature_requests (id, flow_name, table_name, record_id, signing_order, statements, created_at, keep_until)
         VALUES ('r-copy', 'contract', 'deals', '1', 'parallel', '{"en":"I agree"}', ${Date.now()}, ${Date.now() + HOUR})`
      )
      sqlite
        .query(
          `INSERT INTO system_signature_evidence (id, request_id, seq, event_type, canonical_bytes, hash, created_at)
           VALUES ('e-copy', 'r-copy', 0, 'created', ?, 'h', ?)`
        )
        .run(bytes, Date.now())
      sqlite.close()

      // WHEN: it is copied into a freshly migrated PostgreSQL database
      const url = await createDatabase('signature_copy')
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      await copySqliteIntoPostgres(path, url)

      // THEN: the bytes, the request and its keep date arrive intact, and the
      // guards are back on after the copy
      const target = new SQL(url)
      try {
        const [row] = (await target.unsafe(
          `SELECT canonical_bytes FROM "system"."signature_evidence" WHERE id = 'e-copy'`
        )) as { canonical_bytes: Uint8Array }[]
        expect(new Uint8Array(row?.canonical_bytes ?? [])).toEqual(bytes)
        const [request] = (await target.unsafe(
          `SELECT statements, keep_until > now() AS kept FROM "system"."signature_requests" WHERE id = 'r-copy'`
        )) as { statements: unknown; kept: boolean }[]
        expect(request).toEqual({ statements: { en: 'I agree' }, kept: true })
        await expect(
          target.unsafe(`UPDATE "system"."signature_evidence" SET hash = 'x' WHERE id = 'e-copy'`)
        ).rejects.toThrow(REFUSED)
      } finally {
        await target.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
