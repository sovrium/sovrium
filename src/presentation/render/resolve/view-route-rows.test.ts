/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readBoundRecordForCaller } from './single-record-read'
import { boundViewOf, readViewRowsForCaller } from './view-route-rows'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'

/** Tasks with a slug, and a public view of the open ones that leaves out the owner and the slug. */
const deskApp = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'stage', type: 'single-line-text' },
        { id: 3, name: 'owner', type: 'single-line-text' },
        { id: 4, name: 'slug', type: 'single-line-text' },
        { id: 5, name: 'archived', type: 'checkbox' },
      ],
      permissions: { read: 'all' },
      views: [
        {
          id: 'open_tasks',
          name: 'Open tasks',
          filters: { and: [{ field: 'archived', operator: 'isFalse', value: false }] },
          fields: ['title', 'stage'],
          permissions: { public: true },
        },
        { id: 'all_tasks', name: 'All tasks' },
      ],
    },
  ],
} as unknown as App

/** A reader whose in-process view route answers `rows`, remembering every address it was asked. */
const routeAnswering = (rows: readonly Readonly<Record<string, unknown>>[]) => {
  const asked: string[] = []
  const db = {
    fetchSystemPage: async (endpoint: string) => {
      asked.push(endpoint)
      return { rows, total: rows.length }
    },
  } as unknown as DataSourceDb
  return { db, asked }
}

const filterOf = (address: string): unknown => {
  const filter = new URL(address, 'http://desk.local').searchParams.get('filter')
  return filter === null ? undefined : JSON.parse(filter)
}

describe('boundViewOf', () => {
  test('names the fields a view leaves out of its table', () => {
    const bound = boundViewOf(deskApp, { table: 'tasks', view: 'open_tasks' })
    expect(bound?.view).toBe('open_tasks')
    expect([...(bound?.leftOut ?? [])].sort()).toEqual(['archived', 'owner', 'slug'])
  })

  test('a view listing no fields leaves none out, and an undeclared view binds none', () => {
    expect(boundViewOf(deskApp, { table: 'tasks', view: 'all_tasks' })?.leftOut.size).toBe(0)
    expect(boundViewOf(deskApp, { table: 'tasks', view: 'closed_tasks' })).toBeUndefined()
    expect(boundViewOf(deskApp, { table: 'tasks' })).toBeUndefined()
  })
})

describe('readViewRowsForCaller', () => {
  const bound = boundViewOf(deskApp, { table: 'tasks', view: 'open_tasks' })!

  test('asks the view route, a condition on a field the view leaves out dropped', async () => {
    const { db, asked } = routeAnswering([{ id: 1, fields: { title: 'Book the venue' } }])
    const { rows } = await readViewRowsForCaller(
      bound,
      {
        filter: [
          { field: 'stage', operator: 'eq', value: 'doing' },
          { field: 'owner', operator: 'eq', value: 'Ana' },
        ],
        pageSize: 10,
      },
      db
    )
    expect(rows).toEqual([{ id: 1, title: 'Book the venue' }])
    expect(asked[0]?.startsWith('/api/tables/tasks/views/open_tasks/records?')).toBe(true)
    expect(JSON.stringify(filterOf(asked[0]!))).toContain('stage')
    expect(JSON.stringify(filterOf(asked[0]!))).not.toContain('owner')
  })

  test('a render with no in-process reader (a static build) reads no row', async () => {
    expect(await readViewRowsForCaller(bound, {}, {} as DataSourceDb)).toEqual({
      rows: [],
      total: 0,
    })
  })
})

/** `open_tasks`'s record at the address `param = value`, read as a visitor. */
const readSingle = (db: DataSourceDb, param: string, value: string) =>
  readBoundRecordForCaller({
    app: deskApp,
    session: undefined,
    db,
    tableName: 'tasks',
    at: { param, value },
    fields: undefined,
    binding: { view: 'open_tasks' },
  })

describe('a single record read through a view', () => {
  test('is the row the view route serves for the address', async () => {
    const { db, asked } = routeAnswering([{ id: 2, fields: { title: 'Book the venue' } }])
    expect(await readSingle(db, 'id', '2')).toMatchObject({ id: 2, title: 'Book the venue' })
    expect(JSON.stringify(filterOf(asked[0]!))).toContain('"id"')
  })

  test('addressed by a field the view leaves out names no record, never the first row', async () => {
    const { db, asked } = routeAnswering([{ id: 2, fields: { title: 'Book the venue' } }])
    const record = await readSingle(db, 'slug', 'does-not-exist')
    expect(record).toBeUndefined()
    expect(asked).toEqual([])
  })
})
