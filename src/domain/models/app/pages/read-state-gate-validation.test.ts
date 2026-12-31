/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  subMenuReadGateKeyHint,
  menuHasReadGatedRow,
  readStateGateViolations,
  sharedComponentPrintViolations,
} from './read-state-gate-validation'

const grid = {
  type: 'table',
  props: { id: 'pending-requests' },
  dataSource: { table: 'requests', bindTo: 'requests-filter', sharedFilter: {} },
}

const button = (gate: Record<string, unknown>) => ({ type: 'button', content: 'Go', ...gate })

describe('readStateGateViolations', () => {
  test('a gate naming a data component or a channel on the page passes', () => {
    const nodes = [
      button({ hiddenWhenRead: { component: 'pending-requests', state: 'nonEmpty' } }),
      button({ disabledWhenRead: { channel: 'requests-filter', state: 'failed' } }),
      grid,
    ]
    expect(readStateGateViolations(nodes, 'page "access"')).toEqual([])
  })

  test('a component id matching no data component is refused, naming it', () => {
    const nodes = [
      button({ hiddenWhenRead: { component: 'pending-request', state: 'nonEmpty' } }),
      grid,
    ]
    const [violation] = readStateGateViolations(nodes, 'page "access"')
    expect(violation).toContain("hiddenWhenRead names component 'pending-request'")
  })

  test('a channel no data component subscribes to is refused, naming it', () => {
    const nodes = [button({ disabledWhenRead: { channel: 'requests', state: 'failed' } }), grid]
    const [violation] = readStateGateViolations(nodes, 'page "access"')
    expect(violation).toContain("disabledWhenRead names channel 'requests'")
  })

  test('a list, a KPI, a chart and a message thread are sources too, by id and by channel', () => {
    const nodes = [
      button({ hiddenWhenRead: { component: 'open-requests', state: 'empty' } }),
      button({ disabledWhenRead: { component: 'pipeline-kpi', state: 'loading' } }),
      button({ hiddenWhenRead: { component: 'reach-chart', state: 'failed' } }),
      button({ disabledWhenRead: { component: 'team-thread', state: 'empty' } }),
      button({ hiddenWhenRead: { channel: 'leads', state: 'nonEmpty' } }),
      { type: 'list', props: { id: 'open-requests' }, dataSource: { table: 'requests' } },
      { type: 'kpi', props: { id: 'pipeline-kpi' }, dataSource: { table: 'deals' } },
      { type: 'chart', props: { id: 'reach-chart' }, dataSource: { table: 'reach' } },
      { type: 'message-scroller', props: { id: 'team-thread' }, dataSource: { table: 'messages' } },
      { type: 'list', dataSource: { table: 'leads', bindTo: 'leads', sharedFilter: {} } },
    ]
    expect(readStateGateViolations(nodes, 'page "workspace"')).toEqual([])
  })

  test('a refusal says no data component holds the name', () => {
    const nodes = [button({ hiddenWhenRead: { component: 'missing', state: 'empty' } }), grid]
    const [violation] = readStateGateViolations(nodes, 'page "access"')
    expect(violation).toContain('no data component on the page has that props.id')
  })

  test('an id on a component that announces no read does not count', () => {
    const nodes = [
      button({ hiddenWhenRead: { component: 'hero', state: 'loading' } }),
      { type: 'container', props: { id: 'hero' } },
    ]
    expect(readStateGateViolations(nodes, 'page "home"')).toHaveLength(1)
  })

  test('a page placing a template is not judged: the source may be inside it', () => {
    const nodes = [
      button({ hiddenWhenRead: { component: 'elsewhere', state: 'nonEmpty' } }),
      { component: 'records-grid' },
    ]
    expect(readStateGateViolations(nodes, 'page "access"')).toEqual([])
  })

  test('a placement carrying a key, slots or vars is a placement too', () => {
    const gated = button({ hiddenWhenRead: { component: 'gdpr-pending-grid', state: 'nonEmpty' } })
    const nodes = [
      gated,
      { component: 'console-grid', key: 'pending', vars: { id: 'gdpr-pending-grid' } },
    ]
    expect(readStateGateViolations(nodes, 'page "gdpr"')).toEqual([])
    const slotted = [gated, { component: 'console-grid', slots: {} }]
    expect(readStateGateViolations(slotted, 'page "gdpr"')).toEqual([])
  })

  test('a gate is never mistaken for a placement', () => {
    const nodes = [button({ hiddenWhenRead: { component: 'nowhere', state: 'nonEmpty' } }), grid]
    expect(readStateGateViolations(nodes, 'page "access"')).toHaveLength(1)
  })

  test('a dropdown-menu item gate naming a source on the page passes', () => {
    const nodes = [
      {
        type: 'dropdown-menu',
        menuItems: [
          { label: 'Export CSV', hiddenWhenRead: { channel: 'requests-filter', state: 'empty' } },
          {
            label: 'More',
            disabledWhenRead: { component: 'pending-requests', state: 'failed' },
            children: [{ label: 'Import CSV' }],
          },
        ],
      },
      grid,
    ]
    expect(readStateGateViolations(nodes, 'page "access"')).toEqual([])
  })

  test('a dropdown-menu item gate naming a missing source is refused, naming the item', () => {
    const nodes = [
      {
        type: 'dropdown-menu',
        menuItems: [
          { label: 'Export CSV', hiddenWhenRead: { channel: 'requests', state: 'empty' } },
          { label: 'More', disabledWhenRead: { component: 'nope', state: 'failed' } },
        ],
      },
      grid,
    ]
    const violations = readStateGateViolations(nodes, 'page "access"')
    expect(violations).toHaveLength(2)
    expect(violations[0]).toContain(
      "the menu item 'Export CSV' whose hiddenWhenRead names channel 'requests'"
    )
    expect(violations[1]).toContain(
      "the menu item 'More' whose disabledWhenRead names component 'nope'"
    )
  })

  test('a read gate on a sub-menu row is refused, naming the row and the fix', () => {
    const nodes = [
      {
        type: 'dropdown-menu',
        menuItems: [
          {
            label: 'Export',
            children: [
              {
                label: 'Export CSV',
                hiddenWhenRead: { component: 'pending-requests', state: 'empty' },
              },
            ],
          },
        ],
      },
      grid,
    ]
    const [violation, ...others] = readStateGateViolations(nodes, 'page "access"')
    expect(others).toEqual([])
    expect(violation).toContain("the menu item 'Export CSV' inside a sub-menu with hiddenWhenRead")
    expect(violation).toContain("gate the sub-menu's own row in menuItems")
  })

  test('an openImport row deeper in a sub-menu is refused, even on a page placing a template', () => {
    const nodes = [
      {
        type: 'dropdown-menu',
        menuItems: [
          {
            label: 'Data',
            children: [
              {
                label: 'More',
                children: [{ label: 'Import CSV', action: { action: 'openImport' } }],
              },
            ],
          },
        ],
      },
      { component: 'records-grid' },
    ]
    const [violation] = readStateGateViolations(nodes, 'page "quotes"')
    expect(violation).toContain(
      "the menu item 'Import CSV' inside a sub-menu with an openImport action"
    )
  })

  test('an openPrint row in a sub-menu or in a menubar is refused, naming the place', () => {
    const print = { action: 'openPrint', table: 'orders' }
    const nodes = [
      {
        type: 'dropdown-menu',
        menuItems: [
          { label: 'Top print', action: print },
          { label: 'Export', children: [{ label: 'Print orders', action: print }] },
        ],
      },
      {
        type: 'menubar',
        props: { menus: [{ label: 'File', items: [{ label: 'Print all', action: print }] }] },
      },
    ]
    const violations = readStateGateViolations(nodes, 'page "menus"')
    expect(violations).toHaveLength(2)
    expect(violations[0]).toContain(
      "the menu item 'Print orders' inside a sub-menu with an openPrint action"
    )
    expect(violations[1]).toContain(
      "the menu item 'Print all' inside a menubar with an openPrint action"
    )
  })

  test('a gate on a context-menu or menubar row is not this rule’s: their rows take no read gate', () => {
    const nodes = [
      {
        type: 'context-menu',
        items: [{ label: 'Export', hiddenWhenRead: { component: 'nope', state: 'empty' } }],
      },
      grid,
    ]
    expect(readStateGateViolations(nodes, 'page "access"')).toEqual([])
  })
})

describe('menuHasReadGatedRow', () => {
  test('a gated top-level row marks the menu', () => {
    expect(menuHasReadGatedRow([{ label: 'Export', hiddenWhenRead: { channel: 'a' } }])).toBe(true)
  })

  test('a menu with no gated top-level row is not marked', () => {
    expect(menuHasReadGatedRow([{ label: 'Export', children: [{ label: 'CSV' }] }])).toBe(false)
    expect(menuHasReadGatedRow(undefined)).toBe(false)
  })
})

describe('sharedComponentPrintViolations', () => {
  const print = { action: 'openPrint', table: 'orders' }

  test('refuses a print row in a shared dropdown sub-menu or menubar, naming the component', () => {
    const config = {
      components: [
        {
          name: 'more-menu',
          type: 'dropdown-menu',
          menuItems: [
            { label: 'Top print', action: print },
            { label: 'Export', children: [{ label: 'Print orders', action: print }] },
          ],
        },
        {
          name: 'shell',
          type: 'container',
          children: [
            {
              type: 'menubar',
              menus: [{ label: 'File', items: [{ label: 'Print', action: print }] }],
            },
          ],
        },
      ],
    }
    const violations = sharedComponentPrintViolations(config)
    expect(violations).toHaveLength(2)
    expect(violations[0]).toContain("Component 'more-menu' declares the menu item 'Print orders'")
    expect(violations[1]).toContain(
      "Component 'shell' declares the menu item 'Print' inside a menubar"
    )
  })

  test('leaves the read gates and openImport of a shared component to their own rules', () => {
    const config = {
      components: [
        {
          name: 'more-menu',
          type: 'dropdown-menu',
          menuItems: [
            {
              label: 'Export',
              children: [
                { label: 'Import', action: { action: 'openImport', table: 'orders' } },
                { label: 'Gated', hiddenWhenRead: { channel: 'x', state: 'empty' } },
              ],
            },
          ],
        },
      ],
    }
    expect(sharedComponentPrintViolations(config)).toEqual([])
    expect(sharedComponentPrintViolations(undefined)).toEqual([])
  })
})

describe('subMenuReadGateKeyHint', () => {
  const gate = { component: 'quotes-grid', state: 'empty' }
  const document = {
    pages: [
      {
        name: 'quotes',
        components: [
          {
            type: 'dropdown-menu',
            menuItems: [
              { label: 'Export', children: [{ label: 'Export CSV', hiddenWhenRead: gate }] },
            ],
          },
          { type: 'menubar', menuItems: [{ label: 'File', children: [{ label: 'Save' }] }] },
        ],
      },
    ],
  }
  const row = 'pages.0.components.0.menuItems.0.children.0'

  test('names the sub-menu row and the read gate it carries', () => {
    const hint = subMenuReadGateKeyHint(row, undefined, 'hiddenWhenRead', { document })
    expect(hint).toMatch(/'Export CSV'[\s\S]*sub-menu[\s\S]*hiddenWhenRead/)
    expect(hint).toContain('top-level rows')
  })

  test('reads a bracketed path the same way', () => {
    expect(
      subMenuReadGateKeyHint(
        'pages[0].components[0].menuItems[0].children[0]',
        undefined,
        'disabledWhenRead',
        { document }
      )
    ).toContain("'Export CSV' inside a sub-menu with disabledWhenRead")
  })

  test('says nothing of another key, a top-level row or another component', () => {
    expect(subMenuReadGateKeyHint(row, undefined, 'tooltip', { document })).toBeUndefined()
    expect(
      subMenuReadGateKeyHint('pages.0.components.0.menuItems.0', undefined, 'hiddenWhenRead', {
        document,
      })
    ).toBeUndefined()
    expect(
      subMenuReadGateKeyHint(
        'pages.0.components.1.menuItems.0.children.0',
        undefined,
        'hiddenWhenRead',
        { document }
      )
    ).toBeUndefined()
    expect(subMenuReadGateKeyHint(row, undefined, 'hiddenWhenRead')).toBeUndefined()
  })
})
