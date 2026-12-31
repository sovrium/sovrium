/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cappedPageSize, cappedRows, cappedTotal, gridPagination, pagerPagination } from './row-cap'

describe('cappedPageSize', () => {
  test('defaults to 25 without a cap', () => {
    expect(cappedPageSize(undefined, undefined)).toBe(25)
  })
  test('a cap below the page size wins', () => {
    expect(cappedPageSize(5, undefined)).toBe(5)
    expect(cappedPageSize(5, 25)).toBe(5)
  })
  test('a page size below the cap wins', () => {
    expect(cappedPageSize(12, 5)).toBe(5)
  })
})

describe('cappedTotal', () => {
  test('counts no more than the cap', () => {
    expect(cappedTotal(120, 12)).toBe(12)
    expect(cappedTotal(3, 12)).toBe(3)
    expect(cappedTotal(120, undefined)).toBe(120)
  })
})

describe('cappedRows', () => {
  const page = [11, 12, 13, 14, 15]
  test('cuts the last page at the cap', () => {
    expect(cappedRows(page, 12, 10)).toEqual([11, 12])
  })
  test('leaves a page under the cap whole', () => {
    expect(cappedRows(page, 12, 0)).toBe(page)
    expect(cappedRows(page, undefined, 10)).toBe(page)
  })
  test('holds nothing past the cap', () => {
    expect(cappedRows(page, 12, 15)).toEqual([])
  })
})

describe('pagerPagination', () => {
  test('drops the pager when the cap fits on one page', () => {
    expect(pagerPagination({ pageSize: 25 }, 5)).toBeUndefined()
    expect(pagerPagination({}, 25)).toBeUndefined()
  })
  test('keeps it when the cap spans pages', () => {
    const pagination = { pageSize: 5 }
    expect(pagerPagination(pagination, 12)).toBe(pagination)
    expect(pagerPagination(pagination, undefined)).toBe(pagination)
  })
})

describe('gridPagination', () => {
  test('a table grid declaring no pagination still pages', () => {
    expect(gridPagination(undefined, {})).toEqual({})
  })
  test("the binding's page size sets the page when the grid names none", () => {
    expect(gridPagination(undefined, { pagination: { pageSize: 50 } })).toEqual({ pageSize: 50 })
    expect(gridPagination({ position: 'top' }, { pagination: { pageSize: 50 } })).toEqual({
      position: 'top',
      pageSize: 50,
    })
  })
  test("the grid's own page size wins over the binding's", () => {
    expect(gridPagination({ pageSize: 10 }, { pagination: { pageSize: 50 } })).toEqual({
      pageSize: 10,
    })
  })
  test('a system-endpoint grid declaring no pagination keeps none', () => {
    expect(gridPagination(undefined, { system: { endpoint: 'sessions' } })).toBeUndefined()
  })
})
