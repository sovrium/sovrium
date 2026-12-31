/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from './drizzle/postgres-test-container'
import { claimSignerOn, unsignedCountOn } from './signature-request-queries'
import { lockRequestOn } from './signature-request-sign-with'
import type { PortableDb } from './drizzle/db'
import type { RawSqlRunner } from './sql/dialect-execute'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * Two signers of a parallel request signing at the same instant, on
 * PostgreSQL, where each transaction reads only what is committed: the
 * request's lock, taken before the signer counts who is left, makes the
 * second wait for the first, so exactly one of them finds no signer left.
 * Without it both count the other as unsigned and the request never moves on
 * to sealing. Runs with RUN_PG_MIGRATION_TESTS=1 and a reachable Docker.
 */

const dockerReachable = postgresContainerGate(
  'signature-request-sign-race',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const dialect = dialectOf('postgres')
const REQUEST = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b50'
const ADA = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b51'
const GRACE = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b52'

describe.skipIf(!dockerReachable)('two signers signing at the same instant — PostgreSQL', () => {
  let container: StartedPostgreSqlContainer | undefined
  let pool: SQL | undefined
  let db: PortableDb | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    pool = new SQL({ url, max: 4 })
    db = drizzlePg({ client: pool }) as unknown as PortableDb
    await pool`INSERT INTO system.signature_requests
                 (id, flow_name, table_name, record_id, status, signing_order, statements)
               VALUES (${REQUEST}, 'contract', 'contracts', '1', 'signing', 'parallel', '{}'::jsonb)`
    await pool`INSERT INTO system.signature_signers
                 (id, request_id, signer_name, position, status, identity_kind)
               VALUES (${ADA}, ${REQUEST}, 'ada', 0, 'invited', 'email-otp'),
                      (${GRACE}, ${REQUEST}, 'grace', 1, 'invited', 'email-otp')`
  }, 180_000)

  afterAll(async () => {
    await pool?.close()
    await container?.stop()
  })

  test('exactly one of them finds no signer left', async () => {
    const portable = db as PortableDb
    const counted = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const sign = (signerId: string, afterCount: () => Promise<void>) =>
      portable.transaction(async (tx) => {
        const runner = tx as unknown as Readonly<RawSqlRunner>
        await lockRequestOn(runner, dialect, REQUEST)
        await claimSignerOn(runner, dialect, { signerId, nowMs: Date.now() })
        const left = await unsignedCountOn(runner, dialect, REQUEST)
        await afterCount()
        return left
      })
    // Ada counts and holds her transaction open; Grace signs meanwhile.
    const ada = sign(ADA, () => {
      counted.resolve()
      return release.promise
    })
    await counted.promise
    const grace = sign(GRACE, () => Promise.resolve())
    await Bun.sleep(200)
    release.resolve()
    expect(await Promise.all([ada, grace])).toEqual([1, 0])
  })
})
