/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { signedOutReaderRows } from './reader-row-admission'
import { gateRecordForCaller, readRowsForCaller } from './record-read-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { BoundRecordOperator } from '@/application/ports/services/bound-record-operator'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/**
 * Projects drawn on a public site, each copying its client's name and budget.
 * The client list's read rule keeps the private clients off the site, and the
 * budget is for signed-in readers.
 */
const studioApp = (extra: Readonly<Record<string, unknown>> = {}): App =>
  ({
    name: 'studio',
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
          { id: 3, name: 'budget', type: 'integer' },
        ],
        permissions: { read: 'all', fields: [{ field: 'budget', read: 'authenticated' }] },
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq', value: 'public' } },
        },
      },
      {
        id: 2,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          {
            id: 2,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'client_name',
            type: 'lookup',
            relationshipField: 'client',
            relatedField: 'name',
          },
          {
            id: 4,
            name: 'client_budget',
            type: 'lookup',
            relationshipField: 'client',
            relatedField: 'budget',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
    ...extra,
  }) as unknown as App

const STORED: Readonly<Record<string, readonly Row[]>> = {
  clients: [
    { id: 1, name: 'Open Co', status: 'public', budget: 100 },
    { id: 2, name: 'Quiet Co', status: 'private', budget: 999 },
  ],
  projects: [
    { id: 1, title: 'Alpha', client: 1, client_name: 'Open Co', client_budget: 100 },
    { id: 2, title: 'Beta', client: 2, client_name: 'Quiet Co', client_budget: 999 },
  ],
}

/** The `id in` keys a read asks for, if any. */
const idsOf = (filter: unknown): readonly string[] | undefined => {
  const entry = (Array.isArray(filter) ? filter : []).find(
    (candidate: { readonly field?: unknown }) => candidate.field === 'id'
  ) as { readonly value?: readonly unknown[] } | undefined
  return entry?.value?.map(String)
}

/** A store holding {@link STORED}, read as the database reads it. */
const db = {
  fetchRecords: async (table: string, options?: { readonly filter?: unknown }) => {
    const ids = idsOf(options?.filter)
    const rows = STORED[table] ?? []
    return ids === undefined ? rows : rows.filter((row) => ids.includes(String(row['id'])))
  },
  countRecords: async (table: string) => (STORED[table] ?? []).length,
  fetchSingleRecord: async (table: string, field: string, value: string) =>
    (STORED[table] ?? []).find((row) => String(row[field]) === value),
  fetchUserAssignments: async () => [],
  readReaderRows: signedOutReaderRows,
} as unknown as DataSourceDb

/** Every project a visitor with no session is drawn on a page. */
const drawnProjects = async (app: App): Promise<readonly Row[]> =>
  (await readRowsForCaller({ app, tableName: 'projects', session: undefined, db, query: {} })).rows

describe('readRowsForCaller with no auth block', () => {
  test('a lookup through a link to a row the related read rule hides is left out', async () => {
    const [alpha, beta] = await drawnProjects(studioApp())
    expect(alpha?.['client_name']).toBe('Open Co')
    expect(beta?.['title']).toBe('Beta')
    expect(beta).not.toHaveProperty('client_name')
  })

  test('a lookup of a related field kept to signed-in readers reaches no visitor', async () => {
    const rows = await drawnProjects(studioApp())
    expect(rows.map((row) => Object.hasOwn(row, 'client_budget'))).toEqual([false, false])
  })

  test('the operator console mounted into an app reads no row of a table it declares for no operator', async () => {
    expect(await drawnProjects(studioApp({ mountBasePath: '/_admin' }))).toEqual([])
  })

  test('the operator console mounted into an app reads a table it declares for its operator, on her host app', async () => {
    const host = studioApp({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    const session = { userId: 'u-ana', role: 'admin' }
    const asked: unknown[] = []
    const operator = {
      app: host,
      session,
      readReaderRows: async (app: App, tableName: string, of: unknown) => {
        asked.push({ app, tableName, of })
        return signedOutReaderRows(app, tableName, undefined)
      },
      loadRowRuleContext: db.loadRowRuleContext,
      readRecordLabels: db.readRecordLabels,
    } as unknown as BoundRecordOperator
    const { rows } = await readRowsForCaller({
      app: studioApp({ mountBasePath: '/_admin' }),
      tableName: 'projects',
      session: undefined,
      db: { ...db, boundRecordOperator: operator },
      query: {},
    })
    expect(asked).toContainEqual({ app: host, tableName: 'projects', of: session })
    expect(rows.map((row) => row['title'])).toEqual(['Alpha', 'Beta'])
  })
})

describe('gateRecordForCaller with no auth block', () => {
  test('the record a page is bound to leaves out the lookups its visitor may not read', async () => {
    const record = STORED['projects']?.[1] ?? {}
    const gated = await gateRecordForCaller({
      app: studioApp(),
      tableName: 'projects',
      session: undefined,
      db,
      record,
    })
    expect(gated?.['title']).toBe('Beta')
    expect(gated).not.toHaveProperty('client_name')
    expect(gated).not.toHaveProperty('client_budget')
  })
})

/** A store that records what each read asked of it, answering as {@link db}. */
const recordingDb = () => {
  const asked: { readonly kind: 'fetch' | 'count'; readonly options: unknown }[] = []
  const store = {
    ...db,
    fetchRecords: async (table: string, options?: Readonly<Record<string, unknown>>) => {
      asked.push({ kind: 'fetch', options })
      const rule = options?.['rowRule'] as { readonly value?: unknown } | undefined
      const rows = await db.fetchRecords(table, options as never)
      const admitted = rule === undefined ? rows : rows.filter((r) => r['status'] === rule.value)
      const size = options?.['pageSize'] as number | undefined
      return size === undefined ? admitted : admitted.slice(0, size)
    },
    countRecords: async (table: string, _filter?: unknown, options?: unknown) => {
      asked.push({ kind: 'count', options })
      return (STORED[table] ?? []).filter((r) => r['status'] === 'public').length
    },
  } as unknown as DataSourceDb
  return { store, asked }
}

describe('readRowsForCaller under a read rule', () => {
  test('asks the database for the page of rows the rule admits, and counts them there', async () => {
    const { store, asked } = recordingDb()
    const read = await readRowsForCaller({
      app: studioApp(),
      tableName: 'clients',
      session: undefined,
      db: store,
      query: { fields: ['name'], pageSize: 1 },
      withTotal: true,
    })
    const rule = { field: 'status', operator: 'equals', value: 'public' }
    expect(asked).toEqual([
      { kind: 'fetch', options: expect.objectContaining({ pageSize: 1, page: 1, rowRule: rule }) },
      { kind: 'count', options: expect.objectContaining({ rowRule: rule }) },
    ])
    expect(read.rows.map((row) => row['name'])).toEqual(['Open Co'])
    expect(read.total).toBe(1)
  })

  test('a rule admitting the reader no row answers no row and a total of 0, reading nothing', async () => {
    const { store, asked } = recordingDb()
    const app = studioApp({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    // Her clients are those she is assigned, and she is assigned none.
    const assigned = {
      ...app,
      tables: app.tables?.map((table) =>
        table.name === 'clients'
          ? {
              ...table,
              permissions: { read: 'authenticated' },
              rowLevelPermissions: {
                read: {
                  when: {
                    field: 'id',
                    operator: 'in',
                    value: '$currentUser.assignments.clients',
                  },
                },
              },
            }
          : table
      ),
    } as unknown as App
    const read = await readRowsForCaller({
      app: assigned,
      tableName: 'clients',
      session: { userId: 'u-1', role: 'member' } as never,
      db: store,
      query: { pageSize: 5 },
      withTotal: true,
    })
    expect(read).toEqual({ rows: [], total: 0 })
    expect(asked).toEqual([])
  })
})
