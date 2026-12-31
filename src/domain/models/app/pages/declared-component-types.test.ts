/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectDeclaredComponentTypes } from './declared-component-types'
import type { ComponentTreeSource } from './component-tree-has-type'

const appOf = (pages: readonly unknown[], components?: readonly unknown[]): ComponentTreeSource =>
  ({ pages, ...(components ? { components } : {}) }) as ComponentTreeSource

const page = (components: readonly unknown[]) => ({ path: '/', components })

const grid = (onRowClick: unknown) => ({ type: 'table', onRowClick })

const typesOf = (app: ComponentTreeSource): readonly string[] | 'all' => {
  const declared = collectDeclaredComponentTypes(app)
  return declared === 'all' ? 'all' : [...declared].toSorted()
}

describe('collectDeclaredComponentTypes', () => {
  test('an app with no pages declares nothing', () => {
    expect(typesOf(appOf([]))).toEqual([])
    expect(typesOf({})).toEqual([])
  })

  test('a page missing its `components` key declares nothing rather than throwing', () => {
    expect(typesOf(appOf([{ path: '/' }]))).toEqual([])
  })

  test('collects the top-level types of every page', () => {
    const app = appOf([page([{ type: 'text' }, { type: 'table' }]), page([{ type: 'chart' }])])
    expect(typesOf(app)).toEqual(['chart', 'table', 'text'])
  })

  test('descends `children` at any depth', () => {
    const app = appOf([
      page([
        {
          type: 'container',
          children: [{ type: 'section', children: [{ type: 'badge' }] }],
        },
      ]),
    ])
    expect(typesOf(app)).toEqual(['badge', 'container', 'section'])
  })

  test('descends each breakpoint of `responsive.<bp>.children`', () => {
    const app = appOf([
      page([
        {
          type: 'container',
          responsive: {
            md: { children: [{ type: 'tabs' }] },
            lg: { children: [{ type: 'kanban' }] },
          },
        },
      ]),
    ])
    expect(typesOf(app)).toEqual(['container', 'kanban', 'tabs'])
  })

  test('reads a type under a key the renderer owns but no child-list walk knows (a board card)', () => {
    const app = appOf([
      page([{ type: 'kanban', card: { children: [{ type: 'badge' }, { type: 'avatar' }] } }]),
    ])
    expect(typesOf(app)).toEqual(['avatar', 'badge', 'kanban'])
  })

  test('a form field `type` counts as that control type — over-collecting only adds recipes', () => {
    const app = appOf([page([{ type: 'form', fields: [{ name: 'plan', type: 'select' }] }])])
    expect(typesOf(app)).toEqual(['form', 'select'])
  })

  test('follows a `component` reference into its template', () => {
    const app = appOf(
      [page([{ type: 'text' }, { component: 'plan-tabs' }])],
      [{ name: 'plan-tabs', type: 'tabs', panels: [] }]
    )
    expect(typesOf(app)).toEqual(['tabs', 'text'])
  })

  test('follows a `$ref` reference, and a reference nested inside a template', () => {
    const app = appOf(
      [page([{ $ref: 'hero' }])],
      [
        { name: 'hero', type: 'container', children: [{ $ref: 'cta' }] },
        { name: 'cta', type: 'button' },
      ]
    )
    expect(typesOf(app)).toEqual(['button', 'container'])
  })

  test('a template placing itself still gets a verdict', () => {
    const app = appOf(
      [page([{ component: 'loop' }])],
      [{ name: 'loop', type: 'container', children: [{ component: 'loop' }] }]
    )
    expect(typesOf(app)).toEqual(['container'])
  })

  test('a template no page places is declared too (the design-system frame draws it)', () => {
    const app = appOf([page([{ type: 'text' }])], [{ name: 'spare', type: 'carousel' }])
    expect(typesOf(app)).toEqual(['carousel', 'text'])
  })

  test('the page components slotted into a reference count as drawn', () => {
    const app = appOf(
      [page([{ component: 'frame', children: [{ type: 'chart' }] }])],
      [{ name: 'frame', type: 'card' }]
    )
    expect(typesOf(app)).toEqual(['card', 'chart'])
  })

  test('a reference to a template the app does not declare answers `all`', () => {
    expect(typesOf(appOf([page([{ $ref: 'missing' }])]))).toBe('all')
    expect(
      typesOf(appOf([page([{ component: 'missing' }])], [{ name: 'other', type: 'text' }]))
    ).toBe('all')
  })

  test('a `$`-templated type answers `all`', () => {
    const app = appOf([page([{ type: '$kind' }])])
    expect(typesOf(app)).toBe('all')
  })

  test('a type that is not a string answers `all`', () => {
    expect(typesOf(appOf([page([{ type: 42 }])]))).toBe('all')
    expect(typesOf(appOf([page([{ type: { name: 'text' } }])]))).toBe('all')
  })

  test('`all` on one page is `all` for the app, whatever the other pages declare', () => {
    const app = appOf([page([{ type: 'text' }]), page([{ $ref: 'missing' }])])
    expect(typesOf(app)).toBe('all')
  })

  test('a `component` key holding an object (a specimen) is a child, not a reference', () => {
    const app = appOf([page([{ type: 'specimen', component: { type: 'badge' } }])])
    expect(typesOf(app)).toEqual(['badge', 'specimen'])
  })

  describe('overlay openers name a node id, not a template', () => {
    const sheet = { type: 'sheet', id: 'tasks-record', recordFields: [{ type: 'status' }] }

    test("a row click opening a sheet declared beside it resolves to that sheet's types", () => {
      const app = appOf([page([grid({ action: 'openSheet', component: 'tasks-record' }), sheet])])
      expect(typesOf(app)).toEqual(['sheet', 'status', 'table'])
    })

    test('a sheet whose id sits in `props.id` resolves too', () => {
      const app = appOf([
        page([
          grid({ action: 'openSheet', component: 'detail' }),
          { type: 'sheet', props: { id: 'detail' } },
        ]),
      ])
      expect(typesOf(app)).toEqual(['sheet', 'table'])
    })

    test('a menu item opening a dialog declared on the page resolves', () => {
      const app = appOf([
        page([
          {
            type: 'dropdown-menu',
            menuItems: [{ label: 'Keys', action: { action: 'openDialog', component: 'keys' } }],
          },
          { type: 'dialog', props: { id: 'keys' }, children: [{ type: 'kbd' }] },
        ]),
      ])
      expect(typesOf(app)).toEqual(['dialog', 'dropdown-menu', 'kbd'])
    })

    test('a sheet declared inside a template the page places resolves', () => {
      const app = appOf(
        [page([grid({ action: 'openSheet', component: 'tasks-record' }), { $ref: 'drawer' }])],
        [{ name: 'drawer', type: 'container', children: [sheet] }]
      )
      expect(typesOf(app)).toEqual(['container', 'sheet', 'status', 'table'])
    })

    test('an opener inside a template resolves against the sheet the page declares', () => {
      const app = appOf(
        [page([{ component: 'tasks-grid' }, sheet])],
        [{ name: 'tasks-grid', ...grid({ action: 'openSheet', component: 'tasks-record' }) }]
      )
      expect(typesOf(app)).toEqual(['sheet', 'status', 'table'])
    })

    test('an opener naming a template still resolves through the template', () => {
      const app = appOf(
        [page([grid({ action: 'openSheet', component: 'shared-sheet' })])],
        [{ name: 'shared-sheet', type: 'sheet', id: 'other' }]
      )
      expect(typesOf(app)).toEqual(['sheet', 'table'])
    })

    test('an opener naming an id nothing declares answers `all`', () => {
      const app = appOf([page([grid({ action: 'openSheet', component: 'nowhere' }), sheet])])
      expect(typesOf(app)).toBe('all')
    })

    test('an id on a property that is not a node does not resolve an opener', () => {
      const app = appOf([
        page([
          grid({ action: 'openSheet', component: 'nowhere' }),
          { type: 'form', options: [{ id: 'nowhere', label: 'x' }] },
        ]),
      ])
      expect(typesOf(app)).toBe('all')
    })

    test('a `component` string on any other holder is still a template reference', () => {
      const app = appOf([
        page([{ type: 'text', hiddenWhenRead: { component: 'tasks-record' } }, sheet]),
      ])
      expect(typesOf(app)).toBe('all')
    })
  })

  test('ignores non-object items and string props other than `type`', () => {
    const app = appOf([page(['stray', null, { type: 'text', content: 'type' }])])
    expect(typesOf(app)).toEqual(['text'])
  })

  test("reads the template a card's footer places", () => {
    const footer = [{ type: 'container', children: [{ $ref: 'stock' }] }]
    const app = appOf([page([{ type: 'card', footer }])], [{ name: 'stock', type: 'chart' }])
    expect(typesOf(app)).toContain('chart')
  })
})
