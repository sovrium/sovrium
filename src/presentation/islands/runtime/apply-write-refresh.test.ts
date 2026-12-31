/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { beginWrite } from './apply-write'
import { concerns, redrawUnnamed } from './apply-write-refresh'
import { rowsOf } from './apply-write-rows'
import { createIslandQueryClient } from './query-client'
import type { PlannedReads } from './planned-query'
import type { Query } from '@tanstack/react-query'

const ordersRows: PlannedReads = { reads: ['orders'], class: 'rows', rows: { table: 'orders' } }

describe('a write and the reads it meets', () => {
  test('a list whose read is still in flight is asked again, even when the write was patched in place', () => {
    const client = createIslandQueryClient()
    const queryKey: readonly unknown[] = ['grid']
    const grid: Query = client.getQueryCache().build(client, { queryKey, meta: ordersRows })
    client.setQueryData(['grid'], { records: [{ id: 2, amount: 900 }] })
    const write = {
      receipt: { tables: [{ table: 'orders', ids: ['2'] }] },
      patched: { table: 'orders', ids: ['2'] },
    }
    expect(concerns(grid, write)).toBe(false)
    grid.setState({ fetchStatus: 'fetching' })
    expect(concerns(grid, write)).toBe(true)
  })

  test('a record the edit took from its writer draws nothing of the answer, in the drawer still open on it', async () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: ordersRows })
    client.setQueryData(['grid'], { records: [{ id: 2, status: 'Open', amount: 900 }] })
    client.getQueryCache().build(client, {
      queryKey: ['drawer'],
      meta: { ...ordersRows, rows: { table: 'orders', shape: 'record' } },
    })
    client.setQueryData(['drawer'], { record: { id: 2, status: 'Open', amount: 900 } })
    const write = beginWrite(
      { table: 'orders', kind: 'update', ids: ['2'], values: { status: 'Archived' } },
      client
    )
    await write.settle({
      status: 200,
      receipt: '{"tables":[{"table":"orders","generation":4,"ids":["2"],"gone":["2"]}]}',
      body: { id: 2, fields: { status: 'Archived', amount: 900, margin: 120 } },
    })
    expect(rowsOf(client.getQueryData(['grid']), 'records')).toEqual([])
    expect(rowsOf(client.getQueryData(['drawer']), 'record')).toEqual([
      { id: 2, status: 'Archived', amount: 900 },
    ])
  })
})

describe('the redraw of what a write did not name', () => {
  test('asks the module it loads to draw again, once', async () => {
    const calls: number[] = []
    await redrawUnnamed(() =>
      Promise.resolve({
        redrawAnswerDrawn: () => {
          calls.push(1)
          return Promise.resolve()
        },
      })
    )
    expect(calls).toHaveLength(1)
  })

  test('a load that fails leaves the page as it is and throws nothing', async () => {
    const reloads: number[] = []
    const location = { reload: () => reloads.push(1) }
    const before = (globalThis as { location?: unknown }).location
    Object.defineProperty(globalThis, 'location', { value: location, configurable: true })
    try {
      expect(await redrawUnnamed(() => Promise.reject(new Error('chunk gone')))).toBeUndefined()
      expect(reloads).toHaveLength(0)
    } finally {
      Object.defineProperty(globalThis, 'location', { value: before, configurable: true })
    }
  })

  test('with no document, the module really loaded draws nothing and resolves', async () => {
    expect(await redrawUnnamed()).toBeUndefined()
  })
})
