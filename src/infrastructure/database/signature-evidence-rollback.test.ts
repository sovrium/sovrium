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
import { sql } from 'drizzle-orm'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { SignatureEvidenceRecorder } from '@/application/ports/services/signature-evidence-recorder'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { tryTransactionWithOutbox } from '@/infrastructure/webhooks/webhook-outbox-queries'
import { Database, dialectOf, type Dialect } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from './drizzle/postgres-test-container'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { evidenceTable } from './signature-evidence-queries'
import { SignatureEvidenceRecorderLive } from './signature-evidence-recorder-live'
import { executeRawOn, executeRawTypedOn } from './sql/dialect-execute'
import { beyondOrganizations } from './table-queries/statement/tenant-relation'
import type { PortableDb } from './drizzle/db'
import type { CapturedSignatureEvidence } from '@/application/ports/services/signature-evidence-recorder'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * A signature is never committed without its evidence, on the clients the
 * server really runs: the serialised SQLite client and `bun:sql`. The record
 * write is the real `tryTransactionWithOutbox` door the table repositories
 * use; the evidence insert is made to fail by a request row already holding
 * the capture's evidence id, and the record update must roll back with it.
 *
 * The PostgreSQL half runs with RUN_PG_MIGRATION_TESTS=1 and a reachable
 * Docker (a skip reads like a pass in the reporter).
 */

const ID_OK = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b01'
const ID_TAKEN = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b02'

const captured = (
  evidenceId: string,
  recordId: string
): CapturedSignatureEvidence & { readonly recordId: string } => ({
  ...{ tableName: 'contracts', recordId, field: 'employee_signature' },
  value: {
    ...{ version: 2, evidenceId, image: `signature-evidence/${evidenceId}.png` },
    ...{ signerName: 'Ada Lovelace', signedAt: '2026-11-03T10:00:00.000Z' },
    ...{ statement: 'I accept the contract.', method: 'drawn' },
    identity: { kind: 'account' },
  },
  subject: { email: 'ada@example.com', ipAddress: '203.0.113.7', userAgent: 'Firefox' },
})

/** One engine under test: its client, its dialect, and how to seed the `contracts` table. */
interface Engine {
  readonly db: PortableDb
  readonly dialect: Dialect
}

/** The record write the repositories make: an UPDATE on the transaction, reported as one change. */
const storingWrite = (engine: Engine, recordId: string, cell: string) =>
  tryTransactionWithOutbox({
    author: undefined,
    database: { client: engine.db, dialect: beyondOrganizations(engine.dialect) },
    transaction: async (tx) => {
      await executeRawOn(
        engine.dialect.kind,
        tx,
        sql`UPDATE contracts SET employee_signature = ${cell} WHERE id = ${recordId}`
      )
      return recordId
    },
    changesOf: (id) => [{ tableName: 'contracts', event: 'update', recordId: id }],
    catch: (cause) => cause,
  })

const capture = (
  engine: Engine,
  evidence: CapturedSignatureEvidence & { readonly recordId: string }
) =>
  Effect.runPromise(
    SignatureEvidenceRecorder.use((recorder) =>
      recorder.recordWith(evidence, storingWrite(engine, evidence.recordId, 'signed'))
    ).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(
        SignatureEvidenceRecorderLive.pipe(
          Layer.provide(Layer.succeed(Database, { client: engine.db, dialect: engine.dialect }))
        )
      )
    )
  )

const cellOf = async (engine: Engine, recordId: string): Promise<unknown> =>
  (
    await executeRawTypedOn<{ readonly cell: unknown }>(
      engine.dialect.kind,
      engine.db,
      sql`SELECT employee_signature AS cell FROM contracts WHERE id = ${recordId}`
    )
  )[0]?.cell

const countOf = async (engine: Engine, table: string, requestId: string): Promise<number> =>
  Number(
    (
      await executeRawTypedOn<{ readonly n: unknown }>(
        engine.dialect.kind,
        engine.db,
        sql`SELECT COUNT(*) AS n FROM ${evidenceTable(engine.dialect, table)} WHERE request_id = ${requestId}`
      )
    )[0]?.n ?? 0
  )

/** Seed two unsigned records and a request row that already holds `ID_TAKEN`. */
const seed = async (engine: Engine, at: number | string): Promise<void> => {
  const run = (statement: ReturnType<typeof sql>) =>
    executeRawOn(engine.dialect.kind, engine.db, statement)
  await run(sql`CREATE TABLE contracts (id TEXT PRIMARY KEY, employee_signature TEXT)`)
  await run(
    sql`INSERT INTO contracts (id, employee_signature) VALUES ('1', 'before'), ('2', 'before')`
  )
  await run(
    sql`INSERT INTO ${evidenceTable(engine.dialect, 'signature_requests')}
          (id, flow_name, table_name, record_id, signing_order, statements, created_at)
        VALUES (${ID_TAKEN}, 'contract', 'contracts', '2', 'parallel', ${'{"signer":"x"}'}, ${at})`
  )
}

const rollbackSuite = (engine: () => Engine): void => {
  test('a capture whose evidence commits stores the value with its request, subject and chain', async () => {
    expect(await capture(engine(), captured(ID_OK, '1'))).toBe('1')
    expect(await cellOf(engine(), '1')).toBe('signed')
    expect(await countOf(engine(), 'signature_evidence', ID_OK)).toBe(2)
    expect(await countOf(engine(), 'signature_subjects', ID_OK)).toBe(1)
  })

  test('a capture whose evidence fails rolls the record write back with it', async () => {
    // The request row already holding the evidence id makes the evidence insert fail.
    await expect(capture(engine(), captured(ID_TAKEN, '2'))).rejects.toBeDefined()
    expect(await cellOf(engine(), '2')).toBe('before')
    expect(await countOf(engine(), 'signature_evidence', ID_TAKEN)).toBe(0)
    expect(await countOf(engine(), 'signature_subjects', ID_TAKEN)).toBe(0)
    expect(await countOf(engine(), 'signature_signers', ID_TAKEN)).toBe(0)
  })
}

describe('signature evidence rollback — SQLite (serialised client)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-rollback-'))
  let client: BunSqlite | undefined
  let db: PortableDb | undefined

  beforeAll(async () => {
    const path = join(dir, 'app.db')
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
    client.exec('PRAGMA foreign_keys = ON')
    db = makeSerializedSqliteClient(client, { logQuery: () => undefined }) as unknown as PortableDb
    await seed({ db, dialect: dialectOf('sqlite') }, Date.now())
  })

  afterAll(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  rollbackSuite(() => ({ db: db as PortableDb, dialect: dialectOf('sqlite') }))
})

const dockerReachable = postgresContainerGate(
  'signature-evidence-rollback',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('signature evidence rollback — PostgreSQL', () => {
  let container: StartedPostgreSqlContainer | undefined
  let pool: SQL | undefined
  let db: PortableDb | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    pool = new SQL(url)
    db = drizzlePg({ client: pool }) as unknown as PortableDb
    await seed({ db, dialect: dialectOf('postgres') }, new Date().toISOString())
  }, 180_000)

  afterAll(async () => {
    await pool?.close()
    await container?.stop()
  })

  rollbackSuite(() => ({ db: db as PortableDb, dialect: dialectOf('postgres') }))
})
