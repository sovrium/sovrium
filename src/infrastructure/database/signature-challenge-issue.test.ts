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
import { codeIssueRefusal } from '@/domain/models/app/signatures/signature-challenge-service'
import { dialectOf, type Dialect } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from './drizzle/postgres-test-container'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { issueChallengeWithinBudgetsOn } from './signature-challenge-issue'
import { challengeStandingOn, expireChallengeAtBirthOn } from './signature-challenge-queries'
import type { PortableDb } from './drizzle/db'
import type { RawSqlRunner } from './sql/dialect-execute'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * Codes asked for together, on real migrated databases: the request's lock
 * (and, on PostgreSQL, the address budget's) makes each issue read what the
 * one before it wrote, so the cooldown admits exactly one code however many
 * arrive at once. PostgreSQL runs with RUN_PG_MIGRATION_TESTS=1 and a
 * reachable Docker.
 */

const REQUEST = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b60'
const ADA = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b61'
const CONCURRENT_ISSUES = 8
const VALIDITY_MS = 10 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/** One issue of a code to Ada from one address, judged by the engine's own rule. */
const issueOn = (db: PortableDb, dialect: Dialect, nowMs: number) =>
  db.transaction(async (tx) =>
    issueChallengeWithinBudgetsOn(tx as unknown as Readonly<RawSqlRunner>, dialect, {
      requestId: REQUEST,
      addressIdentifier: 'signing-address:code-sent:test-address',
      challenge: {
        ...{ id: crypto.randomUUID(), signerId: ADA, channel: 'email' },
        ...{ codeHmac: 'f'.repeat(64), documentHash: 'a'.repeat(64) },
        expiresAtMs: nowMs + VALIDITY_MS,
      },
      ...{ nowMs, sinceMs: nowMs - HOUR_MS, untilMs: nowMs + HOUR_MS },
      refuse: ({ standing, sentFromAddress }) =>
        codeIssueRefusal({ standing, sentFromAddress, nowMs }),
    })
  )

/** Fire `CONCURRENT_ISSUES` issues at once; their outcomes. */
const issueTogether = (db: PortableDb, dialect: Dialect, nowMs: number) =>
  Promise.all(Array.from({ length: CONCURRENT_ISSUES }, () => issueOn(db, dialect, nowMs)))

/** How many email codes Ada received, as stored. */
const standingOf = async (db: PortableDb, dialect: Dialect) => {
  const [row] = await challengeStandingOn(db as unknown as Readonly<RawSqlRunner>, dialect, {
    signerId: ADA,
    channel: 'email',
  })
  return Number(row?.['issued'])
}

describe('codes asked for together — SQLite', () => {
  const dialect = dialectOf('sqlite')
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-signature-issue-'))
  let client: BunSqlite
  let db: PortableDb

  beforeAll(async () => {
    const path = join(dir, 'issue.db')
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new BunSqlite(path)
    db = makeSerializedSqliteClient(client, { logQuery: () => undefined }) as unknown as PortableDb
    client.run(
      `INSERT INTO system_signature_requests
         (id, flow_name, table_name, record_id, status, signing_order, statements, created_at)
       VALUES ('${REQUEST}', 'contract', 'contracts', '1', 'signing', 'parallel', '{}', 0)`
    )
    client.run(
      `INSERT INTO system_signature_signers
         (id, request_id, signer_name, position, status, identity_kind, created_at)
       VALUES ('${ADA}', '${REQUEST}', 'ada', 0, 'invited', 'email-otp', 0)`
    )
  })

  afterAll(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('admits exactly one code within the cooldown', async () => {
    const outcomes = await issueTogether(db, dialect, 1_000_000)
    expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome === 'RESEND_TOO_SOON')).toHaveLength(
      CONCURRENT_ISSUES - 1
    )
    expect(await standingOf(db, dialect)).toBe(1)
    const budget = client
      .query(
        `SELECT COUNT(*) AS n FROM auth_verification WHERE identifier LIKE 'signing-address:%'`
      )
      .get() as { n: number }
    expect(budget.n).toBe(1)
  })

  test('a code whose delivery failed spends none of her codes, and still dates her cooldown', async () => {
    const nowMs = 2_000_000
    expect(await issueOn(db, dialect, nowMs)).toBeUndefined()
    const row = client
      .query(
        `SELECT id, code_hmac, document_hash FROM system_signature_challenges
         WHERE created_at = ${nowMs}`
      )
      .get() as { id: string; code_hmac: string; document_hash: string }
    await db.transaction(async (tx) =>
      expireChallengeAtBirthOn(tx as unknown as Readonly<RawSqlRunner>, dialect, {
        ...{ id: row.id, signerId: ADA, channel: 'email', codeHmac: row.code_hmac },
        ...{ documentHash: row.document_hash, nowMs },
      })
    )
    expect(await standingOf(db, dialect)).toBe(1)
    expect(await issueOn(db, dialect, nowMs + 1000)).toBe('RESEND_TOO_SOON')
  })
})

const dockerReachable = postgresContainerGate(
  'signature-challenge-issue',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('codes asked for together — PostgreSQL', () => {
  const dialect = dialectOf('postgres')
  let container: StartedPostgreSqlContainer | undefined
  let pool: SQL | undefined
  let db: PortableDb | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    pool = new SQL({ url, max: CONCURRENT_ISSUES })
    db = drizzlePg({ client: pool }) as unknown as PortableDb
    await pool`INSERT INTO system.signature_requests
                 (id, flow_name, table_name, record_id, status, signing_order, statements)
               VALUES (${REQUEST}, 'contract', 'contracts', '1', 'signing', 'parallel', '{}'::jsonb)`
    await pool`INSERT INTO system.signature_signers
                 (id, request_id, signer_name, position, status, identity_kind)
               VALUES (${ADA}, ${REQUEST}, 'ada', 0, 'invited', 'email-otp')`
  }, 180_000)

  afterAll(async () => {
    await pool?.close()
    await container?.stop()
  })

  test('admits exactly one code within the cooldown', async () => {
    const portable = db as PortableDb
    const outcomes = await issueTogether(portable, dialect, Date.now())
    expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome === 'RESEND_TOO_SOON')).toHaveLength(
      CONCURRENT_ISSUES - 1
    )
    expect(await standingOf(portable, dialect)).toBe(1)
    const [budget] = await (pool as SQL)`SELECT COUNT(*)::int AS n FROM auth.verification
                                         WHERE identifier LIKE 'signing-address:%'`
    expect(budget.n).toBe(1)
  })
})
