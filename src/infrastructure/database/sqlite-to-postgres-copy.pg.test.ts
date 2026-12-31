/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A SQLite → PostgreSQL restore of the replace holds (`replace-hold.ts`). A
 * hold that recorded its send is a debt: when its replace was cut short and
 * its row is gone, it is the only record that bytes sit at its key. So the
 * restore copies the sent holds unchanged and drops the unsent ones, and the
 * first sweep of the restored install treats a sent hold as it would after a
 * crash: it owes the key unless a settled row holds it, then deletes the hold.
 *
 * Pinned against a real SQLite backup database and a real PostgreSQL
 * testcontainer, both migrated to the current schema.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { CLAIM_STALE_AFTER_MS } from '@/infrastructure/storage/catalog-claim'
import { owedKeysAmong } from '@/infrastructure/storage/owed-ledger'
import { releaseStaleHolds } from '@/infrastructure/storage/replace-hold'
import { copySqliteIntoPostgres } from './sqlite-to-postgres-copy'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'sqlite-to-postgres-copy.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const STORE = 'local:restore-test'
/** Old enough that the restored install's first sweep reads it as stale. */
const HELD_AT = Date.UTC(2026, 0, 15, 9, 30, 0)

interface HoldRow {
  readonly token: string
  readonly key: string
  readonly store: string
  readonly bucket: string | null
  readonly sent: boolean
  readonly createdAt: number
}

const SENT: HoldRow = {
  token: 'hold-sent',
  key: 'handovers/sent.pdf',
  store: STORE,
  bucket: 'handovers',
  sent: true,
  createdAt: HELD_AT,
}
const UNSENT: HoldRow = {
  token: 'hold-unsent',
  key: 'handovers/unsent.pdf',
  store: STORE,
  bucket: 'handovers',
  sent: false,
  createdAt: HELD_AT,
}

/** The holds a restored PostgreSQL database keeps, by token. */
const restoredHolds = async (url: string): Promise<readonly HoldRow[]> => {
  const client = new SQL(url)
  try {
    const rows = (await client.unsafe(
      `SELECT token, key, store, bucket, sent,
              (extract(epoch FROM created_at) * 1000)::bigint::text AS "createdAt"
         FROM system.replace_holds ORDER BY token`
    )) as readonly (Omit<HoldRow, 'createdAt'> & { readonly createdAt: string })[]
    return rows.map((row) => ({ ...row, createdAt: Number(row.createdAt) }))
  } finally {
    await client.close()
  }
}

/** The restored install's first owed-delete sweep, as it runs at boot. */
const sweep = async (url: string): Promise<readonly string[]> => {
  // The holds and ledger tables resolve their dialect from DATABASE_URL.
  process.env['DATABASE_URL'] = url
  const client = new SQL(url)
  try {
    const db = drizzle({ client }) as unknown as PortableDb
    await Effect.runPromise(releaseStaleHolds(db, HELD_AT + CLAIM_STALE_AFTER_MS + 60_000))
    return await owedKeysAmong(db, [SENT.key, UNSENT.key])
  } finally {
    await client.close()
  }
}

describe.skipIf(!dockerReachable)('a SQLite → PostgreSQL restore of the replace holds', () => {
  let container: StartedPostgreSqlContainer
  let tempDir = ''
  let databaseUrl = ''
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    databaseUrl = container.getConnectionUri()
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-restore-holds-'))
    priorDatabaseUrl = process.env['DATABASE_URL']
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    rmSync(tempDir, { recursive: true, force: true })
    await container?.stop()
  })

  /** A fresh PostgreSQL database migrated to the current schema, as a restore builds one. */
  const freshPostgres = async (name: string): Promise<string> => {
    const admin = new SQL(databaseUrl)
    await admin.unsafe(`CREATE DATABASE "${name}"`)
    await admin.close()
    const url = new URL(databaseUrl)
    url.pathname = `/${name}`
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url.toString() }))
    return url.toString()
  }

  /** A migrated SQLite backup database holding `holds`, and a settled file row at each of `settled`. */
  const backupWith = async (
    name: string,
    holds: readonly HoldRow[],
    settled: readonly string[] = []
  ): Promise<string> => {
    const path = join(tempDir, `${name}.db`)
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    const sqlite = new Database(path)
    for (const hold of holds) {
      sqlite
        .query(
          'INSERT INTO system_replace_holds (token, key, store, bucket, sent, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(hold.token, hold.key, hold.store, hold.bucket, hold.sent ? 1 : 0, hold.createdAt)
    }
    for (const key of settled) {
      sqlite
        .query(
          "INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, bucket, created_at) VALUES (?, ?, 'file.pdf', 'application/pdf', 3, 'local', 'handovers', ?)"
        )
        .run(crypto.randomUUID(), key, HELD_AT)
    }
    sqlite.close()
    return path
  }

  afterEach(() => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
  })

  test('copies the hold that recorded its send, unchanged, and drops the one that did not', async () => {
    const url = await freshPostgres('restore_holds_copy')
    await copySqliteIntoPostgres(await backupWith('copy', [SENT, UNSENT]), url)
    expect(await restoredHolds(url)).toEqual([SENT])
  }, 60_000)

  test('a restored sent hold with no settled row at its key is owed, then deleted, by the first sweep', async () => {
    const url = await freshPostgres('restore_holds_owed')
    await copySqliteIntoPostgres(await backupWith('owed', [SENT]), url)
    expect(await restoredHolds(url)).toEqual([SENT])
    expect(await sweep(url)).toEqual([SENT.key])
    expect(await restoredHolds(url)).toEqual([])
  }, 60_000)

  test('a restored sent hold whose key a settled row holds is deleted, owing nothing', async () => {
    const url = await freshPostgres('restore_holds_settled')
    await copySqliteIntoPostgres(await backupWith('settled', [SENT], [SENT.key]), url)
    expect(await restoredHolds(url)).toEqual([SENT])
    expect(await sweep(url)).toEqual([])
    expect(await restoredHolds(url)).toEqual([])
  }, 60_000)
})
