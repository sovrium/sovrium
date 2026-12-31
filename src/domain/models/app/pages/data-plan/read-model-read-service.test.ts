/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_PAGE_SIZE } from '@/domain/kernel/sql/page-window'
import {
  READ_MODEL_MAX_ROWS,
  isReadModelEndpoint,
  readModelEndpoint,
  readModelSystemSource,
  readModelWindowOf,
} from './read-model-read-service'

describe('readModelEndpoint', () => {
  test('the wire read of a read model, by its name', () => {
    expect(readModelEndpoint('unpaid-by-region')).toBe('/api/read-models/unpaid-by-region')
  })

  test('nothing for a name no read model can have', () => {
    expect(readModelEndpoint('../tables/users/records')).toBeUndefined()
    expect(readModelEndpoint('Unpaid')).toBeUndefined()
    expect(readModelEndpoint('a?limit=1')).toBeUndefined()
    expect(readModelEndpoint(12)).toBeUndefined()
  })
})

describe('isReadModelEndpoint', () => {
  test('a read model’s address, and no other', () => {
    expect(isReadModelEndpoint('/api/read-models/unpaid')).toBe(true)
    expect(isReadModelEndpoint('/api/read-models/unpaid?client=12&limit=100')).toBe(true)
    expect(isReadModelEndpoint('/api/read-models/unpaid/more')).toBe(false)
    expect(isReadModelEndpoint('/api/tables/unpaid/records')).toBe(false)
    expect(isReadModelEndpoint('/api/read-models/')).toBe(false)
    expect(isReadModelEndpoint(undefined)).toBe(false)
  })
})

describe('readModelWindowOf', () => {
  test('a figure and a grid name no window; every other element asks for the most one read answers', () => {
    expect(readModelWindowOf('kpi')).toBeUndefined()
    expect(readModelWindowOf('table')).toBeUndefined()
    expect(readModelWindowOf('chart')).toBe('100')
    expect(readModelWindowOf('kanban')).toBe('100')
    expect(readModelWindowOf('container')).toBe('100')
  })

  test('the most rows is the ceiling the read routes serve', () => {
    expect(READ_MODEL_MAX_ROWS).toBe(MAX_PAGE_SIZE)
  })
})

describe('readModelSystemSource', () => {
  test('a grid: the address, the rows key, each param as text', () => {
    expect(
      readModelSystemSource('client-invoices-of', {
        params: { client: 12, open: true, owner: 'u1' },
        type: 'table',
      })
    ).toEqual({
      endpoint: '/api/read-models/client-invoices-of?client=12&open=true&owner=u1',
      rowsKey: 'rows',
    })
  })

  test('a figure: the named column of the first row', () => {
    expect(readModelSystemSource('receivables', { value: 'unpaid_total', type: 'kpi' })).toEqual({
      endpoint: '/api/read-models/receivables',
      rowsKey: 'rows',
      valuePath: 'rows.0.unpaid_total',
    })
  })

  test('a chart reads through the widest window', () => {
    expect(readModelSystemSource('revenue-by-month', { type: 'chart' })?.endpoint).toBe(
      '/api/read-models/revenue-by-month?limit=100'
    )
  })

  test('a param value is one query value, whatever it holds', () => {
    const source = readModelSystemSource('by-owner', { params: { owner: 'a&limit=1' } })
    expect(source?.endpoint).toBe('/api/read-models/by-owner?limit=100&owner=a%26limit%3D1')
  })

  test('nothing for a name no read model can have', () => {
    expect(readModelSystemSource('../x')).toBeUndefined()
  })
})
