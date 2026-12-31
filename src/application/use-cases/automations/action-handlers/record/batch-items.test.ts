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
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { engineKeptItemsOutcome, type BatchWriteOperator } from './batch-items'
import type { ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'created_by', type: 'created-by' },
      ],
    },
  ],
} as unknown as App

/** A run nobody started: it writes as the system, so no identity is read. */
const nobody = { name: 'sync', id: 'a2' } as const

/** No identity is read for a run nobody started: the services are never asked. */
const unread = Layer.mergeAll(
  Layer.succeed(AuthRepository, {} as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {} as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {} as TableRepository['Service'])
)

const outcomeOf = (items: readonly unknown[], operator: BatchWriteOperator) =>
  Effect.runPromise(
    engineKeptItemsOutcome({ app, automation: nobody, tableName: 'tasks' }, items, operator).pipe(
      Effect.provide(unread),
      withinReach(NEUTRAL_REACH)
    )
  )

const refused = (name: string): ActionOutcome => ({
  status: 'failure',
  error: `Cannot write to readonly field '${name}'`,
})

describe('engineKeptItemsOutcome', () => {
  test('one bad item among good ones refuses the whole step, before any item is written', async () => {
    const items = [{ title: 'A' }, { title: 'B', deleted_at: '2020-01-01' }, { title: 'C' }]
    expect(await outcomeOf(items, 'batchCreate')).toEqual(refused('deleted_at'))
    expect(await outcomeOf(items, 'batchUpsert')).toEqual(refused('deleted_at'))
  })

  test('a batch update judges each item’s values, not its filter, in any letter case', async () => {
    const filtered = [
      { filter: { field: 'deleted_at', operator: 'isEmpty' }, data: { title: 'A' } },
    ]
    expect(await outcomeOf(filtered, 'batchUpdate')).toBeUndefined()
    const items = [
      { filter: { field: 'title', operator: 'equals', value: 'A' }, data: { title: 'B' } },
      { filter: { field: 'title', operator: 'equals', value: 'C' }, fields: { Deleted_At: 'x' } },
    ]
    expect(await outcomeOf(items, 'batchUpdate')).toEqual(refused('Deleted_At'))
    const stamped = [{ data: { id: '9' } }]
    expect(await outcomeOf(stamped, 'batchUpdate')).toEqual(refused('id'))
  })

  test('a declared authorship field keeps its own rules; clean items pass', async () => {
    const items = [{ title: 'A', created_by: 'someone' }]
    expect(await outcomeOf(items, 'batchCreate')).toBeUndefined()
    expect(await outcomeOf([{ title: 'A' }], 'batchUpdate')).toBeUndefined()
  })
})
