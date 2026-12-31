/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDataSourceViewReferences } from './data-source-view-validation'

const configWith = (component: Readonly<Record<string, unknown>>) => ({
  tables: [
    {
      name: 'campaigns',
      views: [
        { id: 'open_campaigns', name: 'Open campaigns' },
        { id: 'per_status', name: 'Per status', query: 'SELECT status FROM campaigns' },
      ],
    },
    { name: 'programmes' },
  ],
  pages: [{ name: 'home', path: '/', components: [component] }],
})

describe('validateDataSourceViewReferences', () => {
  test('a table naming a declared view by id or by name passes', () => {
    for (const view of ['open_campaigns', 'Open campaigns']) {
      expect(
        validateDataSourceViewReferences(
          configWith({ type: 'table', dataSource: { table: 'campaigns', view } })
        )
      ).toEqual([])
    }
  })

  test('an unknown view is refused, naming it and the available ones', () => {
    const [message] = validateDataSourceViewReferences(
      configWith({ type: 'table', dataSource: { table: 'campaigns', view: 'closed_campaigns' } })
    )
    expect(message).toContain("View 'closed_campaigns' not found on table 'campaigns'")
    expect(message).toContain('Available: open_campaigns')
  })

  test('a view written as a query is refused, by its id or its name', () => {
    for (const view of ['per_status', 'Per status']) {
      expect(
        validateDataSourceViewReferences(
          configWith({ type: 'kpi', dataSource: { table: 'campaigns', view } })
        )
      ).toEqual([
        "kpi.dataSource.view: the view 'per_status' of table 'campaigns' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.",
      ])
    }
  })

  test('a view declared on another table does not resolve', () => {
    expect(
      validateDataSourceViewReferences(
        configWith({ type: 'table', dataSource: { table: 'programmes', view: 'open_campaigns' } })
      )
    ).toHaveLength(1)
  })

  test('a view beside a system endpoint is refused', () => {
    const [message] = validateDataSourceViewReferences(
      configWith({ type: 'table', dataSource: { system: { endpoint: '/x' }, view: 'v' } })
    )
    expect(message).toContain('system read endpoint')
  })

  test('a view on a component that does not read records is refused', () => {
    const [message] = validateDataSourceViewReferences(
      configWith({ type: 'form', dataSource: { table: 'campaigns', view: 'open_campaigns' } })
    )
    expect(message).toContain('only a component that reads records')
  })

  test('every component that reads records may bind a view', () => {
    const readers = [
      'table',
      'kanban',
      'event-calendar',
      'gallery',
      'list',
      'chart',
      'kpi',
      'map',
      'tree',
    ]
    for (const type of readers) {
      expect(
        validateDataSourceViewReferences(
          configWith({ type, dataSource: { table: 'campaigns', view: 'open_campaigns' } })
        )
      ).toEqual([])
    }
  })

  test('a filter, sort or field selection beside a view is refused, naming the view', () => {
    for (const key of ['filter', 'sort', 'fields']) {
      const [message] = validateDataSourceViewReferences(
        configWith({
          type: 'kanban',
          dataSource: { table: 'campaigns', view: 'open_campaigns', [key]: [] },
        })
      )
      expect(message).toContain(`dataSource.${key}`)
      expect(message).toContain("the view 'open_campaigns'")
    }
  })

  test('a filter on a binding to the table itself is allowed', () => {
    expect(
      validateDataSourceViewReferences(
        configWith({ type: 'kanban', dataSource: { table: 'campaigns', filter: [] } })
      )
    ).toEqual([])
  })

  test('a binding nested in a props bag is checked once', () => {
    expect(
      validateDataSourceViewReferences(
        configWith({ type: 'table', props: { dataSource: { table: 'campaigns', view: 'nope' } } })
      )
    ).toHaveLength(1)
  })

  test('an unknown table is left to the table-name rule', () => {
    expect(
      validateDataSourceViewReferences(
        configWith({ type: 'table', dataSource: { table: 'ghost', view: 'v' } })
      )
    ).toEqual([])
  })
})

describe('validateDataSourceViewReferences — an array is not a data source', () => {
  test('a dataSource written as an array names no view', () => {
    expect(
      validateDataSourceViewReferences(
        configWith({ type: 'table', dataSource: [{ table: 'campaigns', view: 'nope' }] })
      )
    ).toEqual([])
  })

  test('a config that is an array declares no tables and binds nothing', () => {
    expect(validateDataSourceViewReferences([{ tables: [] }])).toEqual([])
  })
})

/** The config, its one page reading its record through `dataSource`. */
const pageBoundTo = (dataSource: Readonly<Record<string, unknown>>) => ({
  ...configWith({ type: 'text', content: 'hi' }),
  pages: [{ name: 'campaign', path: '/campaigns/:id', dataSource, components: [] }],
})

describe('validateDataSourceViewReferences — a page reading its record through a view', () => {
  const single = { table: 'campaigns', mode: 'single', param: 'id' }

  test('a page binding naming a declared view passes', () => {
    expect(
      validateDataSourceViewReferences(pageBoundTo({ ...single, view: 'open_campaigns' }))
    ).toEqual([])
  })

  test('a page binding naming an undeclared view is refused, naming the ones there are', () => {
    expect(
      validateDataSourceViewReferences(pageBoundTo({ ...single, view: 'closed_campaigns' }))
    ).toEqual([
      "pages[0].dataSource.view: View 'closed_campaigns' not found on table 'campaigns'. Available: open_campaigns",
    ])
  })

  test('a page binding repeating what its view owns is refused, naming the view', () => {
    const [message] = validateDataSourceViewReferences(
      pageBoundTo({ ...single, view: 'open_campaigns', filter: [] })
    )
    expect(message).toStartWith(
      "pages[0].dataSource.filter: the view 'open_campaigns' owns the filter"
    )
  })

  test('a view on a node nested under a page that is no component is still refused', () => {
    const config = {
      ...configWith({ type: 'text', content: 'hi' }),
      pages: [
        {
          name: 'x',
          path: '/x',
          meta: { dataSource: { table: 'campaigns', view: 'open_campaigns' } },
        },
      ],
    }
    expect(validateDataSourceViewReferences(config)).toHaveLength(1)
  })
})

/** The tasks table with a slug, whose view serves `servedFields` (every field when absent). */
const sluggedConfig = (servedFields: readonly string[] | undefined, binding: object) => ({
  tables: [
    {
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'slug', type: 'single-line-text' },
      ],
      views: [
        {
          id: 'open_tasks',
          name: 'Open tasks',
          ...(servedFields === undefined ? {} : { fields: servedFields }),
        },
      ],
    },
  ],
  pages: [{ name: 'task', path: '/tasks/:slug', ...binding }],
})

describe('a single binding addressing its record by a field its view leaves out', () => {
  const bySlug = { table: 'tasks', view: 'open_tasks', mode: 'single', param: 'slug' }
  const onPage = { dataSource: bySlug, components: [] }
  const onList = { components: [{ type: 'list', dataSource: bySlug, children: [] }] }

  test('on a page’s own binding it is refused, naming the view, the field and the fix', () => {
    expect(validateDataSourceViewReferences(sluggedConfig(['title'], onPage))).toEqual([
      "pages[0].dataSource.param: the view 'open_tasks' leaves out 'slug', so no address can name a record through it. Add 'slug' to the view's fields, or address the record by its id.",
    ])
  })

  test('on a component it is refused with the same sentence, naming no release', () => {
    const [refusal, ...rest] = validateDataSourceViewReferences(sluggedConfig(['title'], onList))
    expect(rest).toEqual([])
    expect(refusal).toStartWith("list.dataSource.param: the view 'open_tasks' leaves out 'slug'")
    expect(refusal).toEndWith("Add 'slug' to the view's fields, or address the record by its id.")
  })

  test('a view serving the field, or every field, draws neither', () => {
    for (const served of [['title', 'slug'], undefined]) {
      for (const binding of [onPage, onList]) {
        expect(validateDataSourceViewReferences(sluggedConfig(served, binding))).toEqual([])
      }
    }
  })

  test('a param naming no field of the table is the record id, and draws neither', () => {
    const byId = { ...bySlug, param: 'id' }
    expect(
      validateDataSourceViewReferences(sluggedConfig(['title'], { dataSource: byId }))
    ).toEqual([])
    expect(
      validateDataSourceViewReferences(
        sluggedConfig(['title'], { components: [{ type: 'list', dataSource: byId }] })
      )
    ).toEqual([])
  })
})
