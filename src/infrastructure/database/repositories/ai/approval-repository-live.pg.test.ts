/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A call held in an organisation, on a real PostgreSQL testcontainer migrated by the
 * real migrations, with `RUN_PG_MIGRATION_TESTS=1`: the write runs in a transaction
 * that answers nothing more once it has failed, and why it failed is still told.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfStaff } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }

const dockerReachable = postgresContainerGate(
  'approval-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('a call held in an organisation, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The repository picks its tables by dialect when it is imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    await client.unsafe(`INSERT INTO auth.organization (id, name, slug, created_at, erasing_since)
      VALUES ('staying', 'staying', 'staying', now(), NULL), ('leaving', 'leaving', 'leaving', now(), now())`)
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  const hold = async (organizationId: string, requestedById?: string) => {
    const { ApprovalRepositoryLive } = await import('./approval-repository-live')
    return Effect.runPromise(
      ApprovalRepository.use((repository) =>
        repository.insertApprovalRow({
          id: `${organizationId}-${requestedById ?? 'nobody'}`,
          status: 'pending',
          agentName: 'quote-clerk',
          actionPayload: { action: 'record.create' },
          actionExecuted: false,
          timeoutSeconds: 60,
          escalated: false,
          executedAs: undefined,
          escalatedTo: undefined,
          expiresAtMs: 60_000,
          requestedById,
          organizationId,
        })
      ).pipe(
        Effect.orElseSucceed(() => 'refused' as const),
        withinReach(reachOfStaff(app)),
        Effect.provide(ApprovalRepositoryLive),
        Effect.provideService(Database, {
          client: drizzle({ client }) as unknown as PortableDb,
          dialect: dialectOf('postgres'),
        })
      )
    )
  }

  test('is kept while it is open, for somebody who still has an account', async () => {
    expect(await hold('staying')).toBe('kept')
    expect(await hold('staying', 'marc')).toBe('asker-gone')
    expect(await hold('leaving')).toBe('refused')
    const kept = await client.unsafe('SELECT id FROM system.automation_approval_requests')
    expect(kept.map(({ id }: { readonly id: string }) => id)).toEqual(['staying-nobody'])
  })
})
