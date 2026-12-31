/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { READ_MODEL_ENDPOINT_PREFIX } from '@/domain/models/app/pages/data-plan/read-model-read-service'
import { readModelPageAddress, readModelPageOf, readsReadModel } from './read-model-table-fetch'
import type { ResolvedQuery } from './data-table-fetch'
import type { DataTableSystemSource } from '@/domain/models/app/pages/components/component-types/data/table/schema'

const MODEL: DataTableSystemSource = {
  endpoint: '/api/read-models/open-invoices?client=12',
  rowsKey: 'rows',
}

const questionOf = (more: Partial<ResolvedQuery> = {}): ResolvedQuery =>
  ({ pagination: { pageIndex: 0, pageSize: 20 }, ...more }) as ResolvedQuery

describe('readsReadModel', () => {
  test('a read model’s read, by the address the server binds it to', () => {
    expect(readsReadModel({ endpoint: `${READ_MODEL_ENDPOINT_PREFIX}unpaid` })).toBe(true)
    expect(readsReadModel(MODEL)).toBe(true)
    expect(readsReadModel({ endpoint: '/api/admin/automations/runs' })).toBe(false)
  })
})

describe('readModelPageAddress', () => {
  test('the first page names its params and its page size, never a page number', () => {
    expect(readModelPageAddress(questionOf(), MODEL)).toBe(
      '/api/read-models/open-invoices?client=12&limit=20'
    )
  })

  test('a later page is an offset, in rows', () => {
    const address = readModelPageAddress(
      questionOf({ pagination: { pageIndex: 2, pageSize: 20 } }),
      MODEL
    )
    expect(address).toBe('/api/read-models/open-invoices?client=12&limit=20&offset=40')
  })

  test('it orders by one column and is sent no search term', () => {
    const address = readModelPageAddress(
      questionOf({ sortParam: 'amount:desc,number:asc', globalFilter: 'acme' }),
      MODEL
    )
    const params = new URL(address, 'http://x.invalid').searchParams
    expect(params.get('sort')).toBe('amount:desc')
    expect(params.get('q')).toBeNull()
    expect(params.get('page')).toBeNull()
  })
})

describe('readModelPageOf', () => {
  test('its rows, and its total where the records list says it', () => {
    const page = readModelPageOf(
      questionOf(),
      MODEL
    )({
      rows: [
        { id: '1', amount: 5 },
        { id: '2', amount: 7 },
      ],
      pagination: { total: 57 },
    })
    expect(page.records).toHaveLength(2)
    expect(page.total).toBe(57)
    expect(page.aggregations).toBeUndefined()
  })

  test('its footer’s figures are reduced from its rows when they are the whole answer', () => {
    const summed = questionOf({
      summary: [{ field: 'amount', function: 'sum' }],
    } as Partial<ResolvedQuery>)
    const rows = [{ amount: 5 }, { amount: 7 }]
    expect(
      readModelPageOf(summed, MODEL)({ rows, pagination: { total: 2 } }).aggregations
    ).toBeDefined()
    // One page of several, or an answer that does not say its size: no figure.
    expect(
      readModelPageOf(summed, MODEL)({ rows, pagination: { total: 57 } }).aggregations
    ).toBeUndefined()
    expect(readModelPageOf(summed, MODEL)({ rows }).aggregations).toBeUndefined()
  })
})
