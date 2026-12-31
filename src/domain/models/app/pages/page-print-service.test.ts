/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asPrintAction,
  isDeclaredPrintTitle,
  openPrintActionOf,
  resolvePrintAction,
  resolvePrintView,
} from './page-print-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'bakery',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [],
      views: [
        { id: 'open_orders', name: 'Open orders' },
        { id: 'raw', name: 'Raw', query: 'SELECT 1' },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      components: [
        {
          type: 'container',
          children: [
            {
              type: 'button',
              action: { action: 'openPrint', table: '1', title: 'Rounds of the day' },
            },
          ],
        },
      ],
    },
  ],
} as unknown as App

describe('asPrintAction', () => {
  test('reads the table, the view and the set-up keys as query values', () => {
    expect(
      asPrintAction({
        action: 'openPrint',
        table: 'orders',
        view: 'open_orders',
        scale: 85,
        gridlines: false,
        layout: 'table',
        colour: 'red',
      })
    ).toEqual({
      table: 'orders',
      view: 'open_orders',
      setup: { layout: 'table', scale: '85', gridlines: 'false' },
    })
  })

  test('is undefined for another action or one naming no table', () => {
    expect(asPrintAction({ action: 'openEmailExport', table: 'orders' })).toBeUndefined()
    expect(asPrintAction({ action: 'openPrint' })).toBeUndefined()
    expect(openPrintActionOf({ type: 'button' })).toBeUndefined()
  })
})

describe('resolvePrintAction', () => {
  test('finds the table by id or name, and the view by id or name', () => {
    expect(resolvePrintAction(app, { table: '1', setup: {} })?.table.name).toBe('orders')
    expect(
      resolvePrintAction(app, { table: 'orders', view: 'Open orders', setup: {} })?.view?.id
    ).toBe('open_orders')
  })

  test('resolves nothing for an unknown table or view, or a view written as a query', () => {
    expect(resolvePrintAction(app, { table: 'invoices', setup: {} })).toBeUndefined()
    expect(resolvePrintAction(app, { table: 'orders', view: 'nope', setup: {} })).toBeUndefined()
    expect(resolvePrintAction(app, { table: 'orders', view: 'raw', setup: {} })).toBeUndefined()
  })
})

describe('isDeclaredPrintTitle', () => {
  test('admits a title an action of the table declares, at any depth, and nothing else', () => {
    expect(isDeclaredPrintTitle(app, 'orders', 'Rounds of the day')).toBe(true)
    expect(isDeclaredPrintTitle(app, 'orders', 'Your account is closed')).toBe(false)
    expect(isDeclaredPrintTitle(app, 'invoices', 'Rounds of the day')).toBe(false)
  })
})

describe('resolvePrintView', () => {
  const table = {
    id: 1,
    name: 'orders',
    fields: [],
    views: [
      { id: 'drafts', name: 'archive' },
      { id: 'archive', name: 'Archive list' },
      { id: 'raw', name: 'Raw', query: 'SELECT 1' },
    ],
  } as never

  test('finds a view by its id before another by its name', () => {
    expect(resolvePrintView(table, 'archive')?.id).toBe('archive')
    expect(resolvePrintView(table, 'Archive list')?.id).toBe('archive')
    expect(resolvePrintView(table, 'drafts')?.id).toBe('drafts')
  })

  test('never finds a view written as a query, nor an unknown key', () => {
    expect(resolvePrintView(table, 'raw')).toBeUndefined()
    expect(resolvePrintView(table, 'Raw')).toBeUndefined()
    expect(resolvePrintView(table, 'nope')).toBeUndefined()
  })
})
