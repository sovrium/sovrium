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
import { plannedColumns, planQueryReadModel, type PlanInput } from './query-read-model-plan'
import type { TableAccess } from './read-model-access'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App, Table } from '@/domain/models/app'
import type { ReadModelQuery } from '@/domain/models/app/read-models'

const ports = Layer.mergeAll(
  Layer.succeed(AuthRepository, {} as unknown as AuthRepository['Service']),
  Layer.succeed(DataSourceRepository, {} as unknown as DataSourceRepository['Service']),
  Layer.succeed(TableRepository, {} as unknown as TableRepository['Service'])
)

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const app = {
  name: 'ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        text(1, 'number'),
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
        {
          id: 3,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
        },
      ],
    },
    {
      id: 2,
      name: 'clients',
      fields: [
        text(1, 'name'),
        {
          id: 2,
          name: 'invoices',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'one-to-many',
          foreignKey: 'client',
        },
      ],
    },
    { id: 3, name: 'tags', fields: [text(1, 'label')] },
  ],
} as unknown as App

const tableOf = (name: string) => (app.tables ?? []).find((table) => table.name === name) as Table

const accessOf = (name: string, hidden: readonly string[] = []): TableAccess => ({
  table: tableOf(name),
  readable: (field) => !hidden.includes(field),
  rows: undefined,
})

const reader = {
  session: { userId: 'u1', token: '' } as unknown as UserSession,
  role: 'member',
  groups: [],
  signedOut: false,
}

const plan = (
  model: Partial<ReadModelQuery> & { readonly table: string },
  access: Readonly<Record<string, TableAccess>>
) => {
  const base = tableOf(model.table)
  const input: PlanInput = {
    app,
    model: { name: 'm', kind: 'query', ...model } as ReadModelQuery,
    base,
    access: new Map(Object.entries(access)),
    baseAccess: access[model.table] as TableAccess,
    reader,
    params: new Map(),
    page: { limit: 20, offset: 0 },
    sort: undefined,
  }
  return Effect.runPromise(
    planQueryReadModel(input).pipe(Effect.provide(ports), withinReach(NEUTRAL_REACH))
  )
}

describe('planQueryReadModel', () => {
  test('follows no link through a field she may not read on the base table', async () => {
    const include = [{ field: 'client', fields: ['name'] }]
    const open = await plan(
      { table: 'invoices', fields: ['number'], include },
      { invoices: accessOf('invoices'), clients: accessOf('clients') }
    )
    expect(open.includes.map((planned) => planned.column)).toEqual(['client'])
    const hidden = await plan(
      { table: 'invoices', fields: ['number'], include },
      { invoices: accessOf('invoices', ['client']), clients: accessOf('clients') }
    )
    expect(hidden.includes).toEqual([])
  })

  test('follows no link to many through the linked field holding the base id she may not read', async () => {
    const include = [{ field: 'invoices', fields: ['number'] }]
    const hidden = await plan(
      { table: 'clients', fields: ['name'], include },
      { clients: accessOf('clients'), invoices: accessOf('invoices', ['client']) }
    )
    expect(hidden.includes).toEqual([])
  })

  test('never offers an include as a column to sort by', async () => {
    const planned = await plan(
      { table: 'invoices', fields: ['number'], include: [{ field: 'client', fields: ['name'] }] },
      { invoices: accessOf('invoices'), clients: accessOf('clients') }
    )
    expect([...plannedColumns(planned)]).toEqual(['number'])
  })

  test('compares a condition on a many-to-many field through its link table, never its absent column', async () => {
    const planned = await plan(
      {
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'tags', operator: 'eq', value: 7 }],
      } as Partial<ReadModelQuery> & { readonly table: string },
      { invoices: accessOf('invoices') }
    )
    expect(JSON.stringify(planned.rows)).toContain('matchesLinkedRecords')
  })
})
