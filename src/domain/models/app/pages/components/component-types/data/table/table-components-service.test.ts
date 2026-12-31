/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectDataTableComponents,
  collectDataTableRowColorBindings,
} from './table-components-service'

describe('collectDataTableComponents', () => {
  test('finds a data-table at a page root', () => {
    const config = {
      name: 'app',
      pages: [
        {
          name: 'tasks',
          components: [{ type: 'table', dataSource: { table: 'tasks', view: 'open_tasks' } }],
        },
      ],
    }
    const found = collectDataTableComponents(config)
    expect(found).toHaveLength(1)
    expect(found[0]?.['dataSource']).toEqual({ table: 'tasks', view: 'open_tasks' })
  })

  test('finds a data-table nested inside a container, not just a page root', () => {
    // The reason this is a deep walk: a data-table can sit inside a container,
    // a tab panel or a split pane, and a `pages[].components[]` sweep would
    // silently exempt exactly the nested surfaces authors get wrong.
    const config = {
      pages: [
        {
          components: [
            {
              type: 'container',
              components: [{ type: 'table', dataSource: { table: 'tasks' } }],
            },
          ],
        },
      ],
    }
    expect(collectDataTableComponents(config)).toHaveLength(1)
  })

  test('finds every data-table across several pages', () => {
    const config = {
      pages: [
        { components: [{ type: 'table' }] },
        { components: [{ type: 'table' }, { type: 'chart' }] },
      ],
    }
    expect(collectDataTableComponents(config)).toHaveLength(2)
  })

  test('ignores components that are not data-tables', () => {
    const config = { pages: [{ components: [{ type: 'kanban' }, { type: 'event-calendar' }] }] }
    expect(collectDataTableComponents(config)).toEqual([])
  })

  test('returns nothing for non-object inputs rather than throwing', () => {
    expect(collectDataTableComponents(undefined)).toEqual([])
    // A parsed YAML config can carry a null node; the walker must survive it.
    expect(collectDataTableComponents(JSON.parse('null'))).toEqual([])
    expect(collectDataTableComponents('table')).toEqual([])
    expect(collectDataTableComponents([])).toEqual([])
  })
})

describe('collectDataTableRowColorBindings', () => {
  test('exposes the binding and the colour field of each grid', () => {
    const config = {
      pages: [
        {
          components: [
            { type: 'table', dataSource: { table: 'orders' }, rowColorField: 'order_status' },
          ],
        },
      ],
    }
    const [grid] = collectDataTableRowColorBindings(config)
    expect(grid?.dataSource?.table).toBe('orders')
    expect(grid?.rowColorField).toBe('order_status')
  })
})

describe('collectDataTableComponents — arrays are walked as lists, never taken as components', () => {
  test('an array carrying a `type` key yields only its elements', () => {
    const list = Object.assign([{ type: 'table' }], { type: 'table' })
    expect(collectDataTableComponents({ pages: [{ components: list }] })).toHaveLength(1)
  })
})
