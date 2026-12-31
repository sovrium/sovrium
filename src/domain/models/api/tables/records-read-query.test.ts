/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cappedPageSize,
  figureAggregateParam,
  figureFilterParam,
  gridFilterParam,
  gridPagination,
  labelsParam,
  sortParam,
  summaryAggregateParam,
} from './records-read-query'

describe('filter parameters', () => {
  test('a grid writes a list under eq as a membership test; a figure does not', () => {
    const filter = [{ field: 'stage', operator: 'eq' as const, value: ['open', 'won'] }]
    expect(gridFilterParam(filter)).toBe(
      JSON.stringify({ and: [{ field: 'stage', operator: 'in', value: ['open', 'won'] }] })
    )
    expect(figureFilterParam(filter)).toBe(
      JSON.stringify({ and: [{ field: 'stage', operator: 'equals', value: ['open', 'won'] }] })
    )
  })

  test('no filter writes no parameter', () => {
    expect(gridFilterParam(undefined)).toBeUndefined()
    expect(figureFilterParam([])).toBeUndefined()
  })
})

describe('sort, page and figure parameters', () => {
  test('sort is field:direction, comma-separated', () => {
    expect(
      sortParam([
        { field: 'name', direction: 'asc' },
        { field: 'value', direction: 'desc' },
      ])
    ).toBe('name:asc,value:desc')
  })

  test('the first page is 25 rows unless sized, never past the limit', () => {
    expect(cappedPageSize(undefined, undefined)).toBe(25)
    expect(cappedPageSize(5, undefined)).toBe(5)
    expect(cappedPageSize(undefined, 10)).toBe(10)
  })

  test('a binding page size sizes the grid; the grid own page size wins', () => {
    expect(gridPagination(undefined, { pagination: { pageSize: 10 } })).toEqual({ pageSize: 10 })
    expect(gridPagination({ pageSize: 5 }, { pagination: { pageSize: 10 } })).toEqual({
      pageSize: 5,
    })
    expect(gridPagination(undefined, { system: {} })).toBeUndefined()
  })

  test('a count asks no figure; any other function asks field:function', () => {
    expect(figureAggregateParam({ function: 'count' })).toBeUndefined()
    expect(figureAggregateParam({ function: 'sum', field: 'value' })).toBe('value:sum')
  })

  test('a summary asks its figures in the JSON form', () => {
    expect(
      summaryAggregateParam([
        { field: 'value', function: 'sum' },
        { field: 'value', function: 'count' },
      ] as never)
    ).toBe(JSON.stringify({ count: true, sum: ['value'] }))
    expect(summaryAggregateParam(undefined)).toBeUndefined()
  })

  test('labels name each column showing a related field', () => {
    expect(
      labelsParam([{ field: 'client', displayField: 'name' }, { field: 'stage' }] as never)
    ).toBe('client:name')
    expect(labelsParam([{ field: 'stage' }] as never)).toBeUndefined()
  })
})
