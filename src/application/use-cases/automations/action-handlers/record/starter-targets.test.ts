/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { handleRecordBatchDelete } from './batch-delete'
import { resolveRunTargetIds } from './starter-targets'
import type { ActionOutcome, AutomationContext } from '../shared'
import type { QueryFilter } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/**
 * How a record write's filter is resolved for the run: `record/upsert`,
 * `record/batchUpdate`, `record/batchUpsert` and `record/batchDelete` resolve
 * theirs through the same seam as `record/update` and `record/delete`, which
 * the E2E specs pin; these tests pin the seam itself. Ports are injected as
 * stub layers, never `mock.module()`.
 */

/** A pay desk: members read the northern studio, and never a salary. */
const app = {
  name: 'pay-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'salary', type: 'integer' },
        { id: 3, name: 'studio', type: 'single-line-text' },
      ],
      permissions: {
        read: ['member', 'admin'],
        update: ['member', 'admin'],
        delete: ['member', 'admin'],
        fields: [{ field: 'salary', read: ['admin'], write: ['member', 'admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'studio', operator: 'eq', value: 'north' } },
      },
    },
  ],
} as unknown as App

const ROWS = [
  { id: 101, name: 'Margaux Lefèvre', salary: 58_317, studio: 'north' },
  { id: 102, name: 'Hugo Benali', salary: 64_129, studio: 'south' },
] as const

const startedByNadia: AutomationContext = {
  ...{ name: 'tidy', id: 'a1', userId: 'u-nadia', startedByHand: true },
}
const nobodyStarted: AutomationContext = { name: 'tidy', id: 'a1' }

/**
 * The ports a run's resolution reads: Nadia is an active member, and the table
 * hands back BOTH rows whatever filter it is given, so a test sees whether the
 * row a rule hides is dropped by the resolver rather than by the engine.
 */
const ports = (listRecords: TableRepository['Service']['listRecords']) =>
  Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      isActiveUser: () => Effect.succeed(true),
      getUserRole: () => Effect.succeed('member'),
      getUserGroups: () => Effect.succeed([]),
      findUserEmailById: () => Effect.void,
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAccessRoles: () => Effect.succeed([]),
      fetchUserAssignments: () => Effect.succeed([]),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {
      listRecords,
      getRecord: (_session: unknown, _table: string, id: string) =>
        Effect.succeed(ROWS.find((row) => String(row.id) === id)),
    } as unknown as TableRepository['Service'])
  )

/** A table that records each filter it is asked for and answers with every row. */
const recordingTable = () => {
  const filters: (QueryFilter | undefined)[] = []
  const listRecords: TableRepository['Service']['listRecords'] = (config) =>
    Effect.sync(() => {
      filters.push(config.filter)
      return [...ROWS]
    })
  return { filters, layer: ports(listRecords) }
}

const where = (field: string, operator: string, value: unknown) => ({
  conditions: [{ field, operator, value }],
})

const resolve = (
  automation: AutomationContext,
  filter: unknown,
  layer: ReturnType<typeof ports>,
  idFastPath?: string
) =>
  Effect.runPromise(
    resolveRunTargetIds({
      ...{ operator: 'record.upsert', app, automation, tableName: 'employees', filter },
      idFastPath,
    }).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
  )

describe('a hand-started run resolves its filter as its starter reads', () => {
  test('a filter on a column she may not read is refused before any row is listed', async () => {
    const { filters, layer } = recordingTable()
    const targets = await resolve(startedByNadia, where('salary', 'equals', 58_317), layer)
    expect(targets).toEqual({
      resolved: false,
      outcome: { status: 'failure', error: 'Resource not found' },
    })
    expect(filters).toEqual([])
  })

  test('a filter on columns she reads carries her row rule and targets only her rows', async () => {
    const { filters, layer } = recordingTable()
    const targets = await resolve(startedByNadia, where('name', 'contains', 'e'), layer)
    expect(targets).toEqual({ resolved: true, ids: ['101'] })
    expect(filters).toHaveLength(1)
    expect(JSON.stringify(filters[0])).toContain('studio')
  })

  test('a failed lookup reads as matching nothing', async () => {
    const layer = ports(() => Effect.fail(new DatabaseError('connection terminated')))
    const targets = await resolve(startedByNadia, where('name', 'contains', 'e'), layer)
    expect(targets).toEqual({ resolved: true, ids: [] })
  })

  test('a run whose starter is gone is refused', async () => {
    const { filters, layer } = recordingTable()
    const orphan: AutomationContext = { name: 'tidy', id: 'a1', startedByHand: true }
    const targets = await resolve(orphan, where('name', 'contains', 'e'), layer)
    expect(targets).toMatchObject({ resolved: false })
    expect(filters).toEqual([])
  })

  test('an explicit id or an id-equals filter skips the lookup, as before', async () => {
    const { filters, layer } = recordingTable()
    expect(await resolve(startedByNadia, undefined, layer, '102')).toEqual({
      resolved: true,
      ids: ['102'],
    })
    expect(await resolve(startedByNadia, where('id', 'equals', 102), layer)).toEqual({
      resolved: true,
      ids: ['102'],
    })
    expect(filters).toEqual([])
  })
})

describe('a run nobody started resolves its filter over the whole table', () => {
  test('every column may be named and every matching row is a target', async () => {
    const { filters, layer } = recordingTable()
    const targets = await resolve(nobodyStarted, where('salary', 'equals', 64_129), layer)
    expect(targets).toEqual({ resolved: true, ids: ['101', '102'] })
    expect(JSON.stringify(filters[0])).not.toContain('studio')
  })
})

const purge = (filter: unknown) => ({
  name: 'purge',
  type: 'record',
  operator: 'batchDelete',
  props: { table: 'employees', filter },
})

const runPurge = (filter: unknown, layer: ReturnType<typeof ports>) => {
  const declared = handleRecordBatchDelete(purge(filter), app, startedByNadia)
  // The narrowing IS this harness: a refused purge reaches no write, so the
  // three ports resolution reads are all it needs. An unprovided tag dies at
  // runtime, so a wrong narrowing fails the test rather than passing it.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary
  >
  return Effect.runPromise(program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH)))
}

describe('record/batchDelete resolves a hand-started filter the same way', () => {
  test('a filter on a column she may not read is refused whole, nothing listed', async () => {
    const { filters, layer } = recordingTable()
    const outcome = await runPurge(where('salary', 'equals', 64_129), layer)
    expect(outcome).toEqual({
      status: 'failure',
      error: 'Resource not found',
      output: { matched: 0, deleted: 0 },
    })
    expect(filters).toEqual([])
  })

  test('a filter matching only a row a rule hides from her matches nothing', async () => {
    const layer = ports(() => Effect.succeed([ROWS[1]]))
    const outcome = await runPurge(where('name', 'contains', 'Benali'), layer)
    expect(outcome).toEqual({ status: 'success', output: { matched: 0, deleted: 0 } })
  })
})
