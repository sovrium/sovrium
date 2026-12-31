/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listPagedBinding, listPaging } from './list-paging-service'

const paged = (style: string) => ({ table: 'items', pagination: { pageSize: 5, style } })

describe('listPagedBinding', () => {
  test('pages by an appending pagination when the binding declares no limit', () => {
    expect(listPagedBinding(paged('loadMore'))).toEqual({ ...paged('loadMore'), limit: 5 })
    expect(listPagedBinding(paged('infinite'))).toEqual({ ...paged('infinite'), limit: 5 })
  })

  test('keeps a declared limit, a numbered pagination and a binding without one', () => {
    const limited = { ...paged('loadMore'), limit: 3 }
    expect(listPagedBinding(limited)).toBe(limited)
    const numbered = paged('numbered')
    expect(listPagedBinding(numbered)).toBe(numbered)
    const bare = { table: 'items' }
    expect(listPagedBinding(bare)).toBe(bare)
    expect(listPagedBinding(undefined)).toBeUndefined()
  })
})

const listPagedDisplay = (display: unknown, binding: unknown) =>
  listPaging({ dataSource: binding, listDisplay: display }).display

describe('listPaging', () => {
  test('takes the way to the next page from an appending pagination', () => {
    expect(listPagedDisplay({ emptyMessage: 'None' }, paged('loadMore'))).toEqual({
      emptyMessage: 'None',
      loadMore: 'button',
    })
    expect(listPagedDisplay(undefined, paged('infinite'))).toEqual({ loadMore: 'infinite' })
  })

  test('keeps a declared loadMore, a declared limit and a numbered pagination', () => {
    const declared = { loadMore: 'infinite' }
    expect(listPagedDisplay(declared, paged('loadMore'))).toBe(declared)
    const display = { emptyMessage: 'None' }
    expect(listPagedDisplay(display, { ...paged('loadMore'), limit: 3 })).toBe(display)
    expect(listPagedDisplay(display, paged('numbered'))).toBe(display)
  })
})

test('listPaging reads a component without a binding as it was', () => {
  expect(listPaging({ type: 'list' })).toEqual({ binding: undefined, display: undefined })
  expect(listPaging(undefined)).toEqual({ binding: undefined, display: undefined })
})
