/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { parseCanonicalEvent } from '@/domain/models/app/signatures/signature-evidence-chain-service'
import { eraseSignatureSubjectsOf } from './account-purge-signatures'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from './drizzle/postgres-test-container'
import { appendChainEventOn, readChainOn } from './signature-evidence-queries'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { SQL as DrizzleSql } from 'drizzle-orm'

/**
 * An account erasure appends its `erased` event to a chain another writer is
 * appending to at the same instant, on PostgreSQL where the two really race:
 * the erasure's insert loses `UNIQUE(request_id, seq)`, rolls back to its
 * savepoint, reads the head again and appends after the other event, and the
 * erasure as a whole commits.
 *
 * Runs with RUN_PG_MIGRATION_TESTS=1 and a reachable Docker (a skip reads like
 * a pass in the reporter). The SQLite engine holds its write lock for the
 * whole erasure, so no append can race it there.
 */

const dockerReachable = postgresContainerGate(
  'account-purge-signatures',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const REQUEST = '2b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b01'
const dialect = dialectOf('postgres')
const printer = new PgDialect()

describe.skipIf(!dockerReachable)('an account erasure racing another append — PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let other: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
    other = new SQL(url)
    await client.unsafe(
      `INSERT INTO "auth"."user" (id, name, email, email_verified, created_at, updated_at)
       VALUES ('u-ada', 'Ada', 'ada@example.com', FALSE, now(), now())`
    )
    await client.unsafe(
      `INSERT INTO "system"."signature_requests" (id, flow_name, table_name, record_id, status, signing_order, statements)
       VALUES ('${REQUEST}', 'contract', 'contracts', '1', 'signing', 'parallel', '{}')`
    )
    await client.unsafe(
      `INSERT INTO "system"."signature_signers" (id, request_id, signer_name, position, status, identity_kind, user_id)
       VALUES ('s-ada', '${REQUEST}', 'employee', 0, 'signed', 'email-otp', 'u-ada'),
              ('s-grace', '${REQUEST}', 'manager', 1, 'invited', 'email-otp', NULL)`
    )
    await client.unsafe(
      `INSERT INTO "system"."signature_subjects" (id, request_id, signer_id, email, salts)
       VALUES ('p-ada', '${REQUEST}', 's-ada', 'ada@example.com', '{}')`
    )
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await other?.close()
    await container?.stop()
  })

  test('appends after the other event instead of failing the erasure', async () => {
    // GIVEN: another writer that appends to the chain just before the erasure inserts
    const db = drizzlePg({ client })
    const competitor = drizzlePg({ client: other })
    const state = { raced: false }

    // WHEN: the erasure runs, its first chain insert preceded by the other append
    await db.transaction(async (tx) => {
      const racing = {
        execute: async (query: DrizzleSql) => {
          const text = printer.sqlToQuery(query).sql
          const chainInsert =
            text.trimStart().startsWith('INSERT INTO') && text.includes('signature_evidence')
          if (!state.raced && chainInsert) {
            state.raced = true
            await appendChainEventOn(competitor as never, dialect, {
              requestId: REQUEST,
              body: { type: 'opened', at: '2026-11-03T10:00:00.000Z', signer: 'manager', data: {} },
              nowMs: Date.now(),
            })
          }
          return tx.execute(query)
        },
      }
      await eraseSignatureSubjectsOf({ tx: racing as never, dialect }, 'u-ada')
    })

    // THEN: the chain holds the other event, then her erasure, once
    const chain = (await readChainOn(db as never, dialect, REQUEST)).map((row) => {
      const event = parseCanonicalEvent(row.canonicalBytes)
      return `${String(row.seq)}:${event?.type ?? '?'}:${event?.signer ?? ''}`
    })
    expect(state.raced).toBe(true)
    expect(chain).toEqual(['1:opened:manager', '2:erased:employee'])
  })
})
