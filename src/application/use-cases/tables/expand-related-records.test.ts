/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { expandRelatedRecords, readableEmbeddedIds } from './expand-related-records'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
        },
      ],
      permissions: { read: ['member'] },
    },
    {
      id: 2,
      name: 'tags',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: { read: ['member'] },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq', value: 'team' } },
      },
    },
  ],
} as unknown as App

const reader = {
  session: { id: 's1', userId: 'u1', email: 'member@desk.example' } as unknown as UserSession,
  userRole: 'member',
  userGroups: [],
}

/** One method of a counting service: it answers an empty list and counts the call. */
const countingMethod = (calls: { count: number }) => () => {
  calls.count += 1
  return Effect.succeed([])
}

/** A service whose every method answers an empty list, counting each call. */
const counting = (calls: { count: number }) => new Proxy({}, { get: () => countingMethod(calls) })

/** Every service the expansion may ask for, each counting the calls it gets. */
const servicesCounting = (calls: { count: number }) =>
  Layer.mergeAll(
    Layer.succeed(TableRepository, counting(calls) as TableRepository['Service']),
    Layer.succeed(AuthRepository, counting(calls) as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, counting(calls) as DataSourceRepository['Service']),
    Layer.succeed(
      AiComputeStatusRepository,
      counting(calls) as AiComputeStatusRepository['Service']
    ),
    Layer.succeed(AiService, counting(calls) as AiService['Service'])
  )

describe('expandRelatedRecords', () => {
  test('an empty expand answers an empty map without asking any service', async () => {
    const calls = { count: 0 }
    const expanded = await Effect.runPromise(
      expandRelatedRecords({
        ...{ app, tableName: 'orders', reader },
        records: [{ id: 1, fields: { tags: ['1', '2'] } }],
        expand: [],
      }).pipe(Effect.provide(servicesCounting(calls)), withinReach(NEUTRAL_REACH))
    )
    expect(expanded.size).toBe(0)
    expect(calls.count).toBe(0)
  })
})

describe('readableEmbeddedIds', () => {
  test("ids handed in un-narrowed come out without the rows the related table's rule hides", async () => {
    const calls = { count: 0 }
    const rows = [
      { id: 1, name: 'Urgent', visibility: 'team' },
      { id: 2, name: 'Litigation', visibility: 'board' },
      { id: 3, name: 'Export', visibility: 'team' },
    ]
    const tables = Layer.succeed(TableRepository, {
      listRecords: () => {
        calls.count += 1
        return Effect.succeed(rows)
      },
    } as unknown as TableRepository['Service'])
    const others = Layer.mergeAll(
      Layer.succeed(AuthRepository, counting({ count: 0 }) as AuthRepository['Service']),
      Layer.succeed(DataSourceRepository, counting({ count: 0 }) as DataSourceRepository['Service'])
    )
    const readable = await Effect.runPromise(
      readableEmbeddedIds(app, 'tags', ['1', '2', '3'], reader).pipe(
        Effect.provide(Layer.mergeAll(tables, others)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(readable).toEqual(['1', '3'])
    expect(calls.count).toBe(1)
  })

  test('an admin, whom no row rule narrows, gets every id without a statement', async () => {
    const calls = { count: 0 }
    const readable = await Effect.runPromise(
      readableEmbeddedIds(app, 'tags', ['1', '2'], { ...reader, userRole: 'admin' }).pipe(
        Effect.provide(servicesCounting(calls)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(readable).toEqual(['1', '2'])
    expect(calls.count).toBe(0)
  })
})
