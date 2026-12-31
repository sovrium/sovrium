/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  keptRowsOf,
  listWindowKeysOf,
  listWindowPagingOf,
  pagerEntriesOf,
  windowAddressOf,
  windowNumberOf,
  windowReadOf,
  windowsOf,
  withRepeatedWindowsVoided,
} from './list-window-service'

describe('windowNumberOf', () => {
  test('reads a well-formed page number', () => {
    expect(windowNumberOf('2')).toBe(2)
    expect(windowNumberOf('10000')).toBe(10_000)
  })

  test('reads anything else as the first window', () => {
    for (const value of [undefined, '', '0', '-2', '2.5', '02', 'two', ' 2', '10001', '123456']) {
      expect(windowNumberOf(value)).toBe(1)
    }
  })
})

describe('listWindowPagingOf', () => {
  test('a pagination pages by its page size, numbered by default', () => {
    expect(listWindowPagingOf({ table: 't', pagination: { pageSize: 5 } }, undefined)).toEqual({
      mode: 'numbered',
      size: 5,
      limit: undefined,
    })
    expect(
      listWindowPagingOf({ pagination: { pageSize: 4, style: 'loadMore' }, limit: 9 }, undefined)
    ).toEqual({ mode: 'loadMore', size: 4, limit: 9 })
  })

  test('a limit with listDisplay.loadMore is the window', () => {
    expect(listWindowPagingOf({ limit: 5 }, { loadMore: 'button' })).toEqual({
      mode: 'loadMore',
      size: 5,
    })
    expect(listWindowPagingOf({ limit: 5 }, { loadMore: 'infinite' })?.mode).toBe('infinite')
  })

  test('a list declaring neither does not page', () => {
    expect(listWindowPagingOf({ limit: 5 }, undefined)).toBeUndefined()
    expect(listWindowPagingOf({ table: 't' }, { loadMore: 'button' })).toBeUndefined()
    expect(listWindowPagingOf(undefined, undefined)).toBeUndefined()
  })
})

describe('listWindowKeysOf', () => {
  test('a list keeps its own id when no other list or control claims it', () => {
    const keys = listWindowKeysOf(
      [
        { region: 'AAAAAAAAAAAAAAAA', id: 'items' },
        { region: 'BBBBBBBBBBBBBBBB', id: 'latest' },
      ],
      new Set()
    )
    expect(keys.get('AAAAAAAAAAAAAAAA')).toBe('items')
    expect(keys.get('BBBBBBBBBBBBBBBB')).toBe('latest')
  })

  test('a shared id, a missing id or a mirrored parameter falls back to the region', () => {
    const keys = listWindowKeysOf(
      [
        { region: 'AAAAAAAAAAAAAAAA', id: 'items' },
        { region: 'BBBBBBBBBBBBBBBB', id: 'items' },
        { region: 'CCCCCCCCCCCCCCCC' },
        { region: 'DDDDDDDDDDDDDDDD', id: 'shelf' },
      ],
      new Set(['shelf.page'])
    )
    expect([...keys.values()]).toEqual([
      'AAAAAAAAAAAAAAAA',
      'BBBBBBBBBBBBBBBB',
      'CCCCCCCCCCCCCCCC',
      'DDDDDDDDDDDDDDDD',
    ])
  })
})

describe('windows', () => {
  const numbered = { mode: 'numbered' as const, size: 5 }
  const appended = { mode: 'loadMore' as const, size: 5 }

  test('counts the windows the rows fill, capped by the limit and the bound', () => {
    expect(windowsOf(numbered, 12)).toBe(3)
    expect(windowsOf({ ...numbered, limit: 7 }, 12)).toBe(2)
    expect(windowsOf(numbered, 0)).toBe(0)
    expect(windowsOf(appended, 5000)).toBe(200)
    expect(windowsOf(numbered, 5000)).toBe(1000)
  })

  test('numbered reads window n alone; appending reads windows 1 to n', () => {
    expect(windowReadOf(numbered, 3)).toEqual({ page: 3, pageSize: 5 })
    expect(windowReadOf(appended, 3)).toEqual({ page: 1, pageSize: 15 })
    expect(windowReadOf(appended, 900)).toEqual({ page: 1, pageSize: 1000 })
  })

  test('no window keeps a row past the limit', () => {
    expect(keptRowsOf({ ...numbered, limit: 7 }, 2, 5)).toBe(2)
    expect(keptRowsOf({ ...appended, limit: 7 }, 2, 10)).toBe(7)
    expect(keptRowsOf(numbered, 2, 5)).toBe(5)
  })
})

describe('pagerEntriesOf', () => {
  test('draws every page of a short list', () => {
    expect(pagerEntriesOf(1, 3)).toEqual([1, 2, 3])
    expect(pagerEntriesOf(1, 1)).toEqual([1])
  })

  test('draws the ends, two on each side, and a gap', () => {
    expect(pagerEntriesOf(10, 20)).toEqual([1, 'gap', 8, 9, 10, 11, 12, 'gap', 20])
    expect(pagerEntriesOf(1, 20)).toEqual([1, 2, 3, 'gap', 20])
    expect(pagerEntriesOf(4, 20)).toEqual([1, 2, 3, 4, 5, 6, 'gap', 20])
  })
})

describe('windowAddressOf', () => {
  const base = { path: '/shelf', params: [['q', 'tea'] as const, ['items.page', '3'] as const] }

  test('carries the window and keeps the other parameters', () => {
    expect(windowAddressOf(base, 'items', 2)).toBe('/shelf?q=tea&items.page=2')
  })

  test('the first window carries no parameter', () => {
    expect(windowAddressOf(base, 'items', 1)).toBe('/shelf?q=tea')
    expect(windowAddressOf({ path: '/shelf', params: [] }, 'items', 1)).toBe('/shelf')
  })
})

describe('withRepeatedWindowsVoided', () => {
  test('a window parameter given twice is read as no window', () => {
    expect(
      withRepeatedWindowsVoided(
        { 'items.page': '2', q: 'a' },
        { 'items.page': ['2', '3'], q: ['a', 'b'] }
      )
    ).toEqual({ 'items.page': '', q: 'a' })
  })

  test('a query with no repeated window comes back as it was', () => {
    const query = { 'items.page': '2' }
    expect(withRepeatedWindowsVoided(query, { 'items.page': ['2'] })).toBe(query)
  })
})
