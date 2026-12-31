/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawnRowsWindow,
  NESTED_DRAWN_ROWS,
  RENDER_ROWS_WINDOWS,
  readsRowsAtRender,
  SERVER_DRAWN_ROWS,
} from './render-rows-read-service'

describe('render reads of records', () => {
  test('every render read of records names a window, the list included', () => {
    const unbounded = Object.entries(RENDER_ROWS_WINDOWS)
      .filter(([, window]) => !window.startsWith('none:') && !window.startsWith('window:'))
      .map(([type]) => type)
    expect(unbounded).toEqual([])
  })

  test('a gallery, a calendar, a timeline, a map and a tree read no row to draw their page', () => {
    for (const type of ['gallery', 'event-calendar', 'timeline', 'map', 'tree'])
      expect(readsRowsAtRender(type)).toBe(false)
  })

  test('a figure, a grid and a list still read theirs, and an unlisted type is left as it reads', () => {
    expect(readsRowsAtRender('kpi')).toBe(true)
    expect(readsRowsAtRender('table')).toBe(true)
    expect(readsRowsAtRender('list')).toBe(true)
    expect(readsRowsAtRender('message-scroller')).toBe(true)
  })
})

describe('drawnRowsWindow', () => {
  test('with no limit and no page size, the engine bounds the rows drawn', () => {
    expect(drawnRowsWindow({}, false)).toEqual({ size: SERVER_DRAWN_ROWS, bounded: true })
    expect(drawnRowsWindow({}, true)).toEqual({ size: NESTED_DRAWN_ROWS, bounded: true })
  })

  test('a declared limit or page size is honoured, the smaller of both', () => {
    expect(drawnRowsWindow({ limit: 5 }, false)).toEqual({ size: 5, bounded: false })
    expect(drawnRowsWindow({ pageSize: 20 }, true)).toEqual({ size: 20, bounded: false })
    expect(drawnRowsWindow({ limit: 50, pageSize: 20 }, false)).toEqual({
      size: 20,
      bounded: false,
    })
  })

  test('a declared limit past the bound is cut to it, and says so', () => {
    expect(drawnRowsWindow({ limit: 5000 }, false)).toEqual({
      size: SERVER_DRAWN_ROWS,
      bounded: true,
    })
    expect(drawnRowsWindow({ limit: 500 }, true)).toEqual({ size: 500, bounded: false })
  })

  test('a page size past the bound is cut to it, its pager telling the rest', () => {
    expect(drawnRowsWindow({ pageSize: 5000 }, false)).toEqual({
      size: SERVER_DRAWN_ROWS,
      bounded: false,
    })
  })
})
