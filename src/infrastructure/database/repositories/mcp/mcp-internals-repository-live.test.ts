/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import { McpAuditRepository } from '@/application/ports/repositories/mcp/mcp-audit-repository'
import { McpInternalsRepository } from '@/application/ports/repositories/mcp/mcp-internals-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  InternalTableRegistry,
  type InternalTableEntry,
} from '@/domain/models/app/tables/internal-tables'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { McpAuditRepositoryLive } from './mcp-audit-repository-live'
import {
  isSqliteTimeColumn,
  jsonColumnsFromSchema,
  McpInternalsRepositoryLive,
  timeColumnsFromSchema,
  withSqliteInstants,
} from './mcp-internals-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

describe('timeColumnsFromSchema', () => {
  test('keeps only timestamp_ms columns, keyed by physical table and column name', () => {
    // Given
    const runs = sqliteTable('system_runs', {
      id: text('id').primaryKey(),
      startedAt: integer('started_at', { mode: 'timestamp_ms' }),
      durationMs: integer('duration_ms'),
      enabled: integer('enabled', { mode: 'boolean' }),
      seconds: integer('legacy_seconds', { mode: 'timestamp' }),
    })

    // When
    const map = timeColumnsFromSchema({ runs, notATable: 'x' })

    // Then
    expect([...map.keys()]).toEqual(['system_runs'])
    expect([...(map.get('system_runs') ?? [])]).toEqual(['started_at'])
  })
})

describe('jsonColumnsFromSchema', () => {
  test('keeps only JSON text columns, keyed by physical table and column name', () => {
    // Given
    const runs = sqliteTable('system_runs', {
      id: text('id').primaryKey(),
      status: text('status'),
      triggerData: text('trigger_data', { mode: 'json' }),
      durationMs: integer('duration_ms'),
    })

    // When
    const map = jsonColumnsFromSchema({ runs, notATable: 'x' })

    // Then
    expect([...map.keys()]).toEqual(['system_runs'])
    expect([...(map.get('system_runs') ?? [])]).toEqual(['trigger_data'])
  })
})

describe('isSqliteTimeColumn', () => {
  const schema = new Map([['system_runs', new Set(['started_at'])]])

  test('answers from the schema when the table is declared', () => {
    expect(isSqliteTimeColumn('system_runs', 'started_at', schema)).toBe(true)
    expect(isSqliteTimeColumn('system_runs', 'created_at', schema)).toBe(false)
  })

  test('falls back to the shared time column names for an undeclared table', () => {
    expect(isSqliteTimeColumn('system_other', 'created_at', schema)).toBe(true)
    expect(isSqliteTimeColumn('system_other', 'submitted_at', schema)).toBe(true)
    expect(isSqliteTimeColumn('system_other', 'paused_at', schema)).toBe(true)
    expect(isSqliteTimeColumn('system_other', 'duration_ms', schema)).toBe(false)
  })

  test('reads the real automation runs schema', () => {
    expect(isSqliteTimeColumn('system_automation_runs', 'created_at')).toBe(true)
    expect(isSqliteTimeColumn('system_automation_runs', 'started_at')).toBe(true)
    expect(isSqliteTimeColumn('system_automation_runs', 'duration_ms')).toBe(false)
  })
})

describe('withSqliteInstants', () => {
  const schema = new Map([['system_runs', new Set(['started_at', 'completed_at'])]])

  test('answers a declared time column as a UTC ISO instant with milliseconds', () => {
    // Given
    const row = { id: 'r1', started_at: 1_773_480_600_125, completed_at: null }

    // When
    const answered = withSqliteInstants('system_runs', row, schema)

    // Then
    expect(answered).toEqual({
      id: 'r1',
      started_at: '2026-03-14T09:30:00.125Z',
      completed_at: null,
    })
  })

  test('keeps an integer that is not a time as the number it is', () => {
    // Given
    const row = { started_at: 0, duration_ms: 1500, started_by_hand: 1 }

    // When
    const answered = withSqliteInstants('system_runs', row, schema)

    // Then
    expect(answered).toEqual({
      started_at: '1970-01-01T00:00:00.000Z',
      duration_ms: 1500,
      started_by_hand: 1,
    })
  })
})

const app = {
  name: 'print-shop',
  auth: { organizations: {} },
  tables: [{ name: 'jobs' }],
} as unknown as App

const client = new SqliteDatabase(':memory:')
const orm = drizzle({ client })

beforeAll(() => {
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, "trigger", actions, created_at, updated_at) VALUES ('d1', 'bill', '{}', '[]', 0, 0)`
  )
  for (const [id, organization, at] of [
    ['of-a', 'org-a', 3],
    ['of-b', 'org-b', 2],
    ['of-none', null, 1],
  ] as const) {
    client.run(
      `INSERT INTO system_form_submissions (id, form_name, submitted_at, organization_id) VALUES (?, 'bill', ?, ?)`,
      [id, at, organization]
    )
    client.run(
      `INSERT INTO system_ai_tool_calls (id, tool_name, caller_type, caller_id, caller_role, latency_ms, transport, created_at, organization_id) VALUES (?, 'list', 'oauth', 'nadia', 'admin', 1, 'streamable-http', ?, ?)`,
      [id, at, organization]
    )
  }
})

const as = <A, E>(
  reach: OrganizationReach,
  program: Effect.Effect<A, E, McpInternalsRepository | McpAuditRepository | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide([McpInternalsRepositoryLive, McpAuditRepositoryLive]),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )

const HERS = reachOfOrganization(app, { id: 'org-b' })

const entryOf = (name: string): InternalTableEntry =>
  InternalTableRegistry.find((entry) => entry.name === name) as InternalTableEntry

const page = { limit: 10, since: undefined, where: [], after: undefined }
const ALL = ['of-a', 'of-b', 'of-none']

/** What one caller is listed of two of the engine's tables, and the rows she opens by id. */
const everyRead = Effect.gen(function* () {
  const internals = yield* McpInternalsRepository
  const submissions = entryOf('form_submissions')
  const answers = yield* internals.listRows(submissions, { ...page, timeColumn: 'submitted_at' })
  const opened = yield* Effect.forEach(ALL, (id) => internals.readRow(submissions, id))
  const calls = yield* (yield* McpAuditRepository).listToolCalls({
    ...page,
    timeColumn: 'created_at',
  })
  return {
    answers: answers.map((row) => row['id']),
    opened: opened.flatMap((row) => (row === undefined ? [] : [row['id']])),
    calls: calls.map(({ id }) => id),
  }
})

/** The answers listed to one caller after the row `id`. */
const after = (reach: OrganizationReach, id: string) =>
  as(
    reach,
    McpInternalsRepository.use((internals) =>
      internals.listRows(entryOf('form_submissions'), {
        ...page,
        timeColumn: 'submitted_at',
        after: id,
      })
    )
  )

describe("the lists of the engine's own tables", () => {
  test('answer the rows of one organisation to a key naming it', async () => {
    const hers = ['of-b']
    expect(await as(HERS, everyRead)).toEqual({ answers: hers, opened: hers, calls: hers })
    expect(await as(reachOfNobody(app), everyRead)).toEqual({ answers: [], opened: [], calls: [] })
  })

  test('answer every row to staff, and in an app without organisations', async () => {
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      expect(await as(reach, everyRead)).toEqual({ answers: ALL, opened: ALL, calls: ALL })
    }
  })

  test('continue after no row of another organisation, as after an unknown one', async () => {
    expect(await after(HERS, 'of-a')).toEqual([])
    expect(await after(reachOfStaff(app), 'of-a')).toHaveLength(2)
  })

  test('still name the automation of a run, which belongs to no organisation', async () => {
    const definition = await as(
      HERS,
      McpInternalsRepository.use((internals) =>
        internals.readRow(entryOf('automation_definitions'), 'd1')
      )
    )
    expect(definition?.['name']).toBe('bill')
  })

  test('say which tables file their rows with an organisation, as the database has them', async () => {
    for (const entry of InternalTableRegistry) {
      const said = await as(
        HERS,
        McpInternalsRepository.use((internals) =>
          Effect.all([internals.carriesOrganization(entry), internals.listColumns(entry)])
        )
      )
      const [carries, columns] = said
      expect(columns.length, `${entry.schema}.${entry.name}`).toBeGreaterThan(0)
      expect(carries, `${entry.schema}.${entry.name}`).toBe(
        columns.some(({ name }) => name === 'organization_id')
      )
    }
  })
})
