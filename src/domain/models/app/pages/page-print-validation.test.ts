/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { printActionKeyHint, validatePagePrints } from './page-print-validation'

const configWith = (view: string) => ({
  tables: [
    {
      id: 1,
      name: 'orders',
      views: [
        { id: 'open', name: 'Open orders' },
        { id: 'totals', name: 'Totals', query: 'SELECT status FROM orders' },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      components: [
        {
          type: 'dropdown-menu',
          menuItems: [{ label: 'Print', action: { action: 'openPrint', table: 'orders', view } }],
        },
      ],
    },
  ],
})

describe('validatePagePrints', () => {
  test('a print of a described view passes', () => {
    expect(validatePagePrints(configWith('open'))).toEqual([])
  })

  test('a print of a view written as a query is refused, named openPrint.view', () => {
    expect(validatePagePrints(configWith('Totals'))).toEqual([
      "Page 'desk': openPrint.view: the view 'totals' of table 'orders' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.",
    ])
  })

  test('a view or a table the config does not declare is left to the button', () => {
    expect(validatePagePrints(configWith('nope'))).toEqual([])
    expect(validatePagePrints({ pages: configWith('totals').pages })).toEqual([])
  })
})

const pageWith = (...components: readonly unknown[]) => ({
  pages: [{ name: 'summary', path: '/summary', components }],
})

const PRINT = { type: 'print', paper: 'a4' }
const MISPLACED = 'A print action runs from a button or a menu item.'

describe('a page print action where none runs', () => {
  test('a button and a top-level row of a dropdown or context menu run it', () => {
    expect(
      validatePagePrints(
        pageWith(
          { type: 'button', content: 'Download PDF', action: PRINT },
          { type: 'dropdown-menu', menuItems: [{ label: 'Print', action: PRINT }] },
          { type: 'context-menu', menuItems: [{ label: 'Print', action: PRINT }] },
          { type: 'container', children: [{ type: 'button', action: PRINT }] }
        )
      )
    ).toEqual([])
  })

  test("a table's action column is refused, naming the place", () => {
    expect(
      validatePagePrints(
        pageWith({
          type: 'table',
          dataSource: { table: 'intakes' },
          columns: [
            { field: 'patient', label: 'Patient' },
            { type: 'actions', actions: [{ label: 'Print', action: PRINT }] },
          ],
        })
      )
    ).toEqual([`Page 'summary': components[0].columns[1].actions[0].action: ${MISPLACED}`])
  })

  test('a row click, a link and a menubar or sub-menu row are refused', () => {
    expect(
      validatePagePrints(
        pageWith(
          { type: 'list', dataSource: { table: 'intakes' }, onRowClick: PRINT },
          { type: 'link', content: 'Print', action: PRINT },
          {
            type: 'menubar',
            menus: [{ label: 'File', items: [{ label: 'Print', action: PRINT }] }],
          },
          {
            type: 'dropdown-menu',
            menuItems: [{ label: 'More', children: [{ label: 'Print', action: PRINT }] }],
          }
        )
      )
    ).toEqual([
      `Page 'summary': components[0].onRowClick: ${MISPLACED}`,
      `Page 'summary': components[1].action: ${MISPLACED}`,
      `Page 'summary': components[2].menus[0].items[0].action: ${MISPLACED}`,
      `Page 'summary': components[3].menuItems[0].children[0].action: ${MISPLACED}`,
    ])
  })

  test('a shared component is refused under its name', () => {
    expect(
      validatePagePrints({
        pages: [],
        components: [{ name: 'report-link', type: 'link', action: PRINT }],
      })
    ).toEqual([`Component 'report-link': action: ${MISPLACED}`])
  })
})

describe('printActionKeyHint', () => {
  const document = pageWith(
    { type: 'badge', content: 'Print', action: PRINT },
    { type: 'badge', content: 'Go', action: { type: 'navigate', path: '/' } }
  )

  test('names the print on a component that takes no action', () => {
    expect(printActionKeyHint('pages[0].components[0]', 'badge', 'action', { document })).toBe(
      MISPLACED
    )
  })

  test('says nothing of another action, another key, or a path that holds nothing', () => {
    expect(printActionKeyHint('pages[0].components[1]', 'badge', 'action', { document })).toBe(
      undefined
    )
    expect(printActionKeyHint('pages[0].components[0]', 'badge', 'href', { document })).toBe(
      undefined
    )
    expect(printActionKeyHint('pages[3].components[0]', 'badge', 'action', { document })).toBe(
      undefined
    )
    expect(printActionKeyHint('pages[0].components[0]', 'badge', 'action')).toBe(undefined)
  })
})
