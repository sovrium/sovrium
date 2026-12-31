/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entry } from './data-table-toolbar'

type Node = Readonly<Record<string, unknown>> & { readonly children?: readonly Node[] }

/** The block built at its defaults, overlaid by `given`. */
const built = (given: Readonly<Record<string, string>> = {}): Node => {
  const defaults = Object.fromEntries(entry.params.map((p) => [p.name, p.default]))
  return entry.build({ name: 'toolbar', params: { ...defaults, ...given } } as never) as Node
}

/** The right-aligned group holding Export, Import and New. */
const trailingOf = (toolbar: Node): readonly Node[] => toolbar.children?.at(-1)?.children ?? []

describe('block/data-table-toolbar moreLabel', () => {
  test('left empty, Export CSV and Import CSV stay two buttons, as before the parameter', () => {
    expect(trailingOf(built()).map((node) => [node.type, node.label])).toEqual([
      ['button', 'Export CSV'],
      ['button', 'Import CSV'],
    ])
    expect(JSON.stringify(built())).toBe(JSON.stringify(built({ moreLabel: '' })))
  })

  test('set, gathers the two into one menu named by it, each keeping its action', () => {
    const [menu, ...rest] = trailingOf(built({ moreLabel: 'More', newSheet: 'sheet' }))
    expect(menu?.type).toBe('dropdown-menu')
    expect(menu?.triggerLabel).toBe('More')
    const failed = { disabledWhenRead: { channel: 'invoices-filter', state: 'failed' } }
    expect(menu?.menuItems).toEqual([
      {
        label: 'Export CSV',
        action: {
          type: 'fetch',
          mode: 'download',
          url: '/api/tables/invoices/export?format=csv',
          filename: 'invoices.csv',
        },
        ...failed,
      },
      { label: 'Import CSV', action: { action: 'openImport', table: 'invoices' }, ...failed },
    ])
    expect(rest.map((node) => node.label)).toEqual(['New invoice'])
  })

  test('with hideExportWhenEmpty, holds the export item back until the table reads a row', () => {
    const [menu] = trailingOf(built({ moreLabel: 'More', hideExportWhenEmpty: 'true' }))
    const [exportItem, importItem] = (menu?.menuItems ?? []) as readonly Node[]
    expect(exportItem?.hiddenWhenRead).toEqual({
      channel: 'invoices-filter',
      state: ['loading', 'empty'],
    })
    expect(importItem?.hiddenWhenRead).toBeUndefined()
  })

  test('draws no menu when both labels are empty', () => {
    expect(trailingOf(built({ moreLabel: 'More', exportLabel: '', importLabel: '' }))).toEqual([])
  })
})
