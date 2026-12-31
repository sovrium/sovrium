/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { rejectNonKeyRecordId, validateTable } from './table'
import type { App } from '@/domain/models/app'

const app = {
  name: 'lookup-probe',
  tables: [
    { id: 7, name: 'tasks', fields: [] },
    { id: 8, name: '7', fields: [] },
  ],
} as unknown as App

const probe = () =>
  new Hono()
    .use('/api/tables/:tableId', validateTable(app))
    .get('/api/tables/:tableId', (c) => c.text(String(c.get('tableName' as never))))
    .use('/api/tables/:tableId/records/:recordId', rejectNonKeyRecordId(app))
    .get('/api/tables/:tableId/records/:recordId', (c) => c.text('reached'))

const read = async (path: string) => {
  const response = await probe().request(path)
  return { status: response.status, body: await response.text() }
}

describe('validateTable', () => {
  test('resolves a table by its numeric id and by its name alike', async () => {
    expect(await read('/api/tables/7')).toEqual({ status: 200, body: 'tasks' })
    expect(await read('/api/tables/tasks')).toEqual({ status: 200, body: 'tasks' })
  })

  test('takes the first table whose id or name matches, in declaration order', async () => {
    expect(await read('/api/tables/8')).toEqual({ status: 200, body: '7' })
    expect((await read('/api/tables/7')).body).toBe('tasks')
  })

  test('answers 404 for a key no table carries', async () => {
    expect((await read('/api/tables/missing')).status).toBe(404)
  })
})

describe('rejectNonKeyRecordId', () => {
  test('judges the record id against the table addressed by id or by name', async () => {
    for (const tableKey of ['7', 'tasks']) {
      expect((await read(`/api/tables/${tableKey}/records/12`)).status).toBe(200)
      expect((await read(`/api/tables/${tableKey}/records/abc`)).status).toBe(404)
    }
  })

  test('lets an unknown table through to the gate that owns it', async () => {
    expect((await read('/api/tables/missing/records/abc')).status).toBe(200)
  })
})
