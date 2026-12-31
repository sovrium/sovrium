/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '../drizzle/postgres-test-container'
import { executeSQL, postgresTransactionLike } from '../sql/sql-execution'
import { activityFieldRenameStatements, activityTakeOutStatements } from './field-activity-entries'
import type { BoundStatement } from './table-activity-entries'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'field-activity-entries.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** The statements a start runs on the entries of a table's fields, on PostgreSQL. */
describe.skipIf(!dockerReachable)('the entries of a field on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    await client.unsafe('CREATE SCHEMA IF NOT EXISTS system')
    await client.unsafe(
      'CREATE TABLE IF NOT EXISTS system.activity_logs (id text PRIMARY KEY, table_name text, changes jsonb)'
    )
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  /** Each entry as `statements` leave it, and whether they wrote it. */
  const after = async (
    entries: Readonly<Record<string, unknown>>,
    statements: readonly BoundStatement[]
  ): Promise<Record<string, { readonly changes: unknown; readonly written: boolean }>> => {
    await client.unsafe('TRUNCATE system.activity_logs')
    for (const [id, changes] of Object.entries(entries)) {
      await client.unsafe(
        `INSERT INTO system.activity_logs VALUES ($1, $2, CAST(CAST($3 AS text) AS jsonb))`,
        [id, id === 'other table' ? 'suppliers' : 'orders', changes && JSON.stringify(changes)]
      )
    }
    const versions = async () =>
      (await client.unsafe(
        'SELECT id, changes, xmin::text AS version FROM system.activity_logs'
      )) as {
        id: string
        changes: unknown
        version: string
      }[]
    const before = new Map((await versions()).map((row) => [row.id, row.version]))
    for (const { sql, params } of statements) {
      await Effect.runPromise(executeSQL(postgresTransactionLike(client), sql, params))
    }
    return Object.fromEntries(
      (await versions()).map((row) => [
        row.id,
        { changes: row.changes, written: before.get(row.id) !== row.version },
      ])
    )
  }

  const entries = {
    'both sides': {
      before: { stage: 'open', note: 'call back' },
      after: { stage: 'won', note: null },
      acceptedProposals: ['stage', 'note'],
      form: 'intake',
    },
    'one side': { before: null, after: { note: { rich: ['text', 1.5] } } },
    'accepted only': { after: { stage: 'won' }, acceptedProposals: ['note'] },
    'no side': null,
    'other field': { before: { stage: 'open' }, after: { stage: 'won' } },
    list: { before: ['note'], after: 'note', acceptedProposals: 'note' },
    number: { before: 1, after: true, acceptedProposals: { note: 'note' } },
    array: ['note'],
    text: 'note',
    half: { before: ['note'], after: { note: 'called', stage: 'won' } },
    'other table': { before: { note: 'theirs' }, after: { note: 'theirs' } },
  }
  const untouched = {
    'no side': { changes: null, written: false },
    'other field': { changes: entries['other field'], written: false },
    'other table': { changes: entries['other table'], written: false },
    list: { changes: entries.list, written: false },
    number: { changes: entries.number, written: false },
    array: { changes: entries.array, written: false },
    text: { changes: entries.text, written: false },
  }

  test('a renamed field takes its new name in the entries that hold it', async () => {
    expect(
      await after(entries, activityFieldRenameStatements('postgres', 'orders', ['note', 'remark']))
    ).toEqual({
      ...untouched,
      'both sides': {
        changes: {
          before: { stage: 'open', remark: 'call back' },
          after: { stage: 'won', remark: null },
          acceptedProposals: ['stage', 'remark'],
          form: 'intake',
        },
        written: true,
      },
      'one side': {
        changes: { before: null, after: { remark: { rich: ['text', 1.5] } } },
        written: true,
      },
      'accepted only': {
        changes: { after: { stage: 'won' }, acceptedProposals: ['remark'] },
        written: true,
      },
      half: {
        changes: { before: ['note'], after: { remark: 'called', stage: 'won' } },
        written: true,
      },
    })
  })

  test('fields taken out leave the entries that held them', async () => {
    expect(
      await after(entries, activityTakeOutStatements('postgres', 'orders', ['note', 'nobody']))
    ).toEqual({
      ...untouched,
      'both sides': {
        changes: {
          before: { stage: 'open' },
          after: { stage: 'won' },
          acceptedProposals: ['stage'],
          form: 'intake',
        },
        written: true,
      },
      'one side': { changes: { before: null, after: {} }, written: true },
      'accepted only': {
        changes: { after: { stage: 'won' }, acceptedProposals: [] },
        written: true,
      },
      half: { changes: { before: ['note'], after: { stage: 'won' } }, written: true },
    })
  })
})
