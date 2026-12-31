/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { McpAuditRepository } from '@/application/ports/repositories/mcp/mcp-audit-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { holdPlan, holdStatement, McpAuditRepositoryLive } from './mcp-audit-repository-live'
import type { Table } from '@/domain/models/app/tables'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const table = (name: string): Table => ({ id: 1, name, fields: [] }) as unknown as Table

const contacts = table('contacts')
const companies = table('companies')
const shipments = table('shipments')

/** The SQL text of a statement as PostgreSQL receives it. */
const pgText = (statement: ReturnType<typeof holdStatement>): string =>
  new PgDialect().sqlToQuery(statement).sql

describe('holdPlan', () => {
  test('takes its locks table by table, by name, then id by id, whatever order the call listed them in', () => {
    const plan = holdPlan(
      [
        { tableName: 'shipments', recordId: '12' },
        { tableName: 'contacts', recordId: '9' },
        { tableName: 'companies', recordId: 'b' },
        { tableName: 'contacts', recordId: '10' },
        { tableName: 'companies', recordId: 'a' },
        { tableName: 'contacts', recordId: '2' },
      ],
      [shipments, contacts, companies]
    )
    expect(plan.map((group) => [group.table.name, group.ids])).toEqual([
      ['companies', ['a', 'b']],
      ['contacts', ['2', '9', '10']],
      ['shipments', ['12']],
    ])
  })

  test('two calls listing the same records in opposite orders take them in the same order', () => {
    const forward = holdPlan(
      [
        { tableName: 'contacts', recordId: '1' },
        { tableName: 'companies', recordId: '7' },
      ],
      [contacts, companies]
    )
    const backward = holdPlan(
      [
        { tableName: 'companies', recordId: '7' },
        { tableName: 'contacts', recordId: '1' },
      ],
      [companies, contacts]
    )
    expect(backward).toEqual(forward)
  })

  test('holds no record of a table it was not asked to hold', () => {
    expect(
      holdPlan(
        [
          { tableName: 'contacts', recordId: '1' },
          { tableName: 'companies', recordId: '7' },
        ],
        [contacts]
      ).map((group) => group.table.name)
    ).toEqual(['contacts'])
    expect(holdPlan([{ tableName: 'contacts', recordId: '1' }], [])).toEqual([])
  })
})

describe('holdStatement', () => {
  test('on PostgreSQL, shares the rows in id order, so the rows of one table lock in the plan order', () => {
    const text = pgText(holdStatement(dialectOf('postgres'), { table: contacts, ids: ['2', '9'] }))
    expect(text).toContain('FROM "contacts"')
    expect(text).toMatch(/ORDER BY "id" FOR SHARE$/)
  })

  test('on SQLite, takes no row lock: the one writer is the hold', () => {
    const text = pgText(holdStatement(dialectOf('sqlite'), { table: contacts, ids: ['2'] }))
    expect(text).toMatch(/ORDER BY "id"$/)
    expect(text).not.toContain('FOR SHARE')
  })
})

/** What the ledger keeps of one call recorded within `reach`, its records included or not. */
const filedWithin = async (reach: OrganizationReach, recordIds: readonly string[] = []) => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('nadia', 'Nadia', 'nadia@shop.example', 1, 0, 0)`
  )
  client.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('org-a', 'org-a', 'org-a', 0)`
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* (yield* McpAuditRepository).recordToolCall({
        toolName: 'shop_jobs_create',
        callerType: 'oauth',
        callerId: 'nadia',
        callerRole: 'member',
        oauthClientId: undefined,
        inputArgs: { title: 'Menu' },
        result: { ok: true },
        errorMessage: undefined,
        errorCode: undefined,
        latencyMs: 4,
        records: recordIds.map((recordId) => ({ tableName: 'jobs', recordId })),
      })
    }).pipe(
      withinReach(reach),
      Effect.provide(McpAuditRepositoryLive),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )
  return client.query('SELECT tool_name, organization_id FROM system_ai_tool_calls').all()
}

describe('a call kept in the ledger', () => {
  const organized = {
    name: 'shop',
    auth: { organizations: {} },
    tables: [{ id: 1, name: 'jobs', fields: [] }],
  } as unknown as Parameters<typeof reachOfOrganization>[0]

  test('is filed with the organisation its caller works in, with or without records', async () => {
    const reach = reachOfOrganization(organized, {
      id: 'org-a',
      holder: { userId: 'nadia', role: 'member' },
    })
    const kept = [{ tool_name: 'shop_jobs_create', organization_id: 'org-a' }]
    expect(await filedWithin(reach)).toEqual(kept)
    expect(await filedWithin(reach, ['1', '2'])).toEqual(kept)
  })

  test('is filed with none in an app without organisations', async () => {
    expect(await filedWithin(NEUTRAL_REACH)).toEqual([
      { tool_name: 'shop_jobs_create', organization_id: null },
    ])
  })
})
