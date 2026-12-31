/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { phoneRowOpen } from './phone-row-open'
import type { DataTableIslandProps } from './island-props'

const REFERENCE = { field: 'reference', label: 'Quote' } as const

const OPEN = {
  label: 'Open',
  action: { type: 'fetch', mode: 'navigate', url: '/quotes/$record.id' },
} as const

const ARCHIVE = {
  label: 'Archive',
  confirm: { title: 'Archive?', message: 'It leaves the list.' },
  action: { type: 'fetch', method: 'POST', url: '/api/quotes/$record.id/archive' },
} as const

const grid = (columns: readonly unknown[], extra: Partial<DataTableIslandProps> = {}) =>
  ({ dataSource: { table: 'quotes' }, columns, ...extra }) as unknown as DataTableIslandProps

describe('phoneRowOpen', () => {
  test('above md the props come back untouched', () => {
    const props = grid([REFERENCE, { type: 'actions', actions: [OPEN] }])
    expect(phoneRowOpen(props, false)).toBe(props)
  })

  test('below md the row opens like the action column Open, and the column is dropped', () => {
    const next = phoneRowOpen(
      grid([REFERENCE, { type: 'actions', actions: [ARCHIVE, OPEN] }]),
      true
    )
    expect(next.onRowClick).toEqual({ type: 'navigate', path: '/quotes/$record.id' })
    expect(next.columns).toEqual([REFERENCE])
  })

  test('a new-tab Open opens in a new tab', () => {
    const open = { ...OPEN, action: { ...OPEN.action, openInNewTab: true } }
    const next = phoneRowOpen(grid([REFERENCE, { type: 'actions', actions: [open] }]), true)
    expect(next.onRowClick).toEqual({
      type: 'navigate',
      path: '/quotes/$record.id',
      openInNewTab: true,
    })
  })

  test('a declared onRowClick wins, and every action column is still dropped', () => {
    const onRowClick = { action: 'openSheet', component: 'quote-drawer' }
    const next = phoneRowOpen(
      grid(
        [REFERENCE, { type: 'actions', actions: [OPEN] }, { type: 'actions', actions: [ARCHIVE] }],
        {
          onRowClick,
        }
      ),
      true
    )
    expect(next.onRowClick).toBe(onRowClick)
    expect(next.columns).toEqual([REFERENCE])
  })

  test('an Open that asks first, edits, or is on some rows only is not a row tap', () => {
    const gated = [
      { ...OPEN, confirm: { title: 'Open?', message: 'Sure?' } },
      { ...OPEN, visibleWhen: { field: 'id', isNotEmpty: true } },
    ]
    const props = grid([REFERENCE, { type: 'actions', actions: gated }])
    expect(phoneRowOpen(props, true)).toBe(props)
  })

  test('a grid read as items keeps its actions for each item, inline or in a menu', () => {
    const columns = [REFERENCE, { type: 'actions', actions: [OPEN, ARCHIVE] }]
    for (const display of ['inline', 'menu'] as const) {
      for (const phoneLayout of ['rows', 'rows-always'] as const) {
        const next = phoneRowOpen(grid(columns, { phoneLayout, rowActions: { display } }), true)
        expect(next.columns).toEqual(columns as never)
        expect(next.onRowClick).toEqual({ type: 'navigate', path: '/quotes/$record.id' })
      }
      const scrolled = phoneRowOpen(grid(columns, { rowActions: { display } }), true)
      expect(scrolled.columns).toEqual([REFERENCE] as never)
    }
  })

  test('a grid whose actions only write keeps its action column on a phone', () => {
    const props = grid([REFERENCE, { type: 'actions', actions: [ARCHIVE] }])
    expect(phoneRowOpen(props, true)).toBe(props)
  })

  test('the rowExpand panel is no open target: the action column stays and the row keeps the panel', () => {
    const onRowClick = { action: 'openSheet', component: 'checkin-row-expand' }
    const props = grid([REFERENCE, { type: 'actions', actions: [ARCHIVE] }], {
      onRowClick,
      rowExpandPanel: true,
    })
    expect(phoneRowOpen(props, true)).toBe(props)
  })

  test('beside the rowExpand panel, a navigate-only Open still takes the tap', () => {
    const next = phoneRowOpen(
      grid([REFERENCE, { type: 'actions', actions: [ARCHIVE, OPEN] }], {
        onRowClick: { action: 'openSheet', component: 'quotes-row-expand' },
        rowExpandPanel: true,
      }),
      true
    )
    expect(next.onRowClick).toEqual({ type: 'navigate', path: '/quotes/$record.id' })
    expect(next.columns).toEqual([REFERENCE])
  })

  test('a grid with no action column is untouched', () => {
    const props = grid([REFERENCE], { onRowClick: { type: 'navigate', path: '/q' } })
    expect(phoneRowOpen(props, true)).toBe(props)
  })
})
