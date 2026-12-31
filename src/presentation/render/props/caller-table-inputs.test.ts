/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  alternateViewsForReader,
  boundViewFieldsOf,
  fieldEntriesForReader,
  forReader,
  narrowToCaller,
  readableColumnsOf,
  readableFieldSetOf,
  readableFieldsForComponent,
  readableFieldsOf,
  updatableFieldsOf,
  withCallerWritableColumns,
  withoutInlineEditing,
  writableFieldsOf,
} from './caller-table-inputs'
import type { TypeSpecificResolvedInputs } from './resolve-type-specific-inputs'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { Tables } from '@/domain/models/app/tables'

const table = {
  name: 'deals',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'margin', type: 'integer' },
    { name: 'stage', type: 'single-select' },
  ],
  views: [
    { id: 'won', name: 'Won' },
    { id: 'report', name: 'Report', query: 'SELECT 1' },
  ],
} as unknown as Tables[number]

const inputs: TypeSpecificResolvedInputs = {
  dataTableTableFields: ['title', 'margin', 'stage'],
  dataTableFieldMeta: { title: { type: 'single-line-text' }, margin: {}, stage: {} },
  dataTablePermissions: undefined,
  kanbanColumnOptions: undefined,
  kanbanColumnColors: undefined,
  kanbanSwimlaneOptions: undefined,
  colorFieldColors: undefined,
}

const member: CallerTableView = {
  views: [
    {
      id: 'won',
      name: 'Won',
      filters: { and: [{ field: 'stage', operator: 'equals', value: 'won' }] },
    },
    { id: 'report', name: 'Report' },
  ],
  permissionMap: {
    table: { read: true, create: true, update: true, delete: false },
    fields: { stage: { read: true, write: true }, title: { read: true, write: false } },
  },
}

/** A reader the table answers no permission map. */
const guest: CallerTableView = { views: [], permissionMap: undefined }

describe('narrowToCaller', () => {
  test('leaves the inputs untouched without a stamp', () => {
    expect(narrowToCaller(inputs, table, undefined)).toBe(inputs)
  })

  test('names only the fields the reader may read, in declared order', () => {
    const narrowed = narrowToCaller(inputs, table, member)
    expect(narrowed.dataTableTableFields).toEqual(['title', 'stage'])
    expect(Object.keys(narrowed.dataTableFieldMeta ?? {})).toEqual(['title', 'stage'])
    expect(JSON.stringify(narrowed)).not.toContain('margin')
  })

  test('carries the reader’s permission map', () => {
    const narrowed = narrowToCaller(inputs, table, member)
    expect(narrowed.dataTablePermissions).toBe(member.permissionMap)
  })

  test('marks a readable field the reader may not write read-only in its metadata', () => {
    const meta = narrowToCaller(inputs, table, member).dataTableFieldMeta ?? {}
    expect(meta['title']).toEqual({ type: 'single-line-text', readOnly: true })
    expect(meta['stage']).toEqual({})
  })

  test('a reader the permissions route refuses is named no field', () => {
    const refused = { views: [], permissionMap: undefined }
    expect(readableFieldsOf(table, refused)).toEqual([])
    expect(writableFieldsOf(refused)).toEqual([])
    expect(narrowToCaller(inputs, table, refused).dataTableTableFields).toEqual([])
  })
})

describe('withCallerWritableColumns', () => {
  const columns: ReadonlyArray<Readonly<Record<string, unknown>>> = [
    { field: 'title', editable: true },
    { field: 'stage' },
    { type: 'actions' },
  ]

  test('offers no input on a field the reader may not write, whatever the column declares', () => {
    expect(withCallerWritableColumns(columns, member)).toEqual([
      { field: 'title', editable: false },
      { field: 'stage' },
      { type: 'actions' },
    ])
  })

  test('changes nothing without a stamp', () => {
    expect(withCallerWritableColumns(columns, undefined)).toBe(columns)
  })

  test('offers no input at all to a reader the table refuses an update, whatever her field writes', () => {
    const cannotUpdate: CallerTableView = {
      ...member,
      permissionMap: {
        table: { read: true, create: true, update: false, delete: false },
        fields: { stage: { read: true, write: true }, title: { read: true, write: true } },
      },
    }
    expect(withCallerWritableColumns(columns, cannotUpdate)).toEqual([
      { field: 'title', editable: false },
      { field: 'stage', editable: false },
      { type: 'actions' },
    ])
    expect(updatableFieldsOf(cannotUpdate)).toEqual([])
    expect(updatableFieldsOf(member)).toEqual(['stage'])
  })
})

describe('withoutInlineEditing', () => {
  test('closes every field column, an authored editable: true included', () => {
    expect(
      withoutInlineEditing([{ field: 'title', editable: true }, { field: 'status' }, { id: 'x' }])
    ).toEqual([
      { field: 'title', editable: false },
      { field: 'status', editable: false },
      { id: 'x' },
    ])
  })

  test('leaves an absent column list absent', () => {
    expect(withoutInlineEditing(undefined)).toBeUndefined()
  })
})

describe('readableColumnsOf', () => {
  const columns: ReadonlyArray<Readonly<Record<string, unknown>>> = [
    { field: 'title' },
    { field: 'margin' },
    { field: 'created_at' },
    { type: 'actions' },
  ]

  test('drops a column on a declared field the reader may not read, and keeps the rest', () => {
    expect(readableColumnsOf(columns, table, member)).toEqual([
      { field: 'title' },
      { field: 'created_at' },
      { type: 'actions' },
    ])
  })

  test('changes nothing without a stamp', () => {
    expect(readableColumnsOf(columns, table, undefined)).toBe(columns)
  })
})

describe('fieldEntriesForReader', () => {
  const entries = [{ name: 'title' }, { name: 'margin' }, { name: 'stage' }]

  test('leaves out what she may not read, and marks read-only what she may not write', () => {
    expect(fieldEntriesForReader(entries, table, member)).toEqual([
      { name: 'title', readOnly: true },
      { name: 'stage' },
    ])
  })

  test('changes nothing without a stamp', () => {
    expect(fieldEntriesForReader(entries, table, undefined)).toBe(entries)
  })
})

describe('boundViewFieldsOf', () => {
  test('names the view fields as its route masked them', () => {
    expect(boundViewFieldsOf(table, { ...member, boundView: { fields: ['title'] } })).toEqual([
      'title',
    ])
  })

  test('a view the route refuses names no field; no stamp narrows nothing', () => {
    expect(boundViewFieldsOf(table, { ...member, boundView: undefined })).toEqual([])
    expect(boundViewFieldsOf(table, undefined)).toBeUndefined()
  })

  test('a view listing no fields names what the reader may read', () => {
    expect(boundViewFieldsOf(table, { ...member, boundView: {} })).toEqual(['title', 'stage'])
  })

  test('a reader with no map is named what the view serves her, listing fields or not', () => {
    const viewed = { ...guest, boundView: {}, viewFields: ['title'] }
    expect(boundViewFieldsOf(table, viewed)).toEqual(['title'])
    expect(boundViewFieldsOf(table, { ...viewed, boundView: { fields: ['stage'] } })).toEqual([
      'stage',
    ])
  })

  test('a reader with no map is named nothing by a view listing only fields closed to her', () => {
    const closed = { ...guest, boundView: { fields: [] }, viewFields: [] }
    expect(boundViewFieldsOf(table, closed)).toEqual([])
  })

  test('a reader about whom nothing is known is named no field', () => {
    expect(boundViewFieldsOf(table, { ...guest, boundView: {} })).toEqual([])
    expect(boundViewFieldsOf(table, { ...guest, boundView: { fields: [] } })).toEqual([])
  })
})

describe('forReader — a grid reading through a view, a copied choice refused to its reader', () => {
  const COPIED = {
    type: 'lookup',
    drawnOptions: [{ value: 'gold', label: 'Gold', color: '#F59E0B' }],
  }
  const crm = {
    name: 'deals',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'tier', type: 'lookup' },
    ],
    views: [
      { id: 'all', name: 'All' },
      { id: 'tiers', name: 'Tiers', fields: ['title', 'tier'] },
      { id: 'only-tier', name: 'Only tier', fields: ['tier'] },
    ],
  } as unknown as Tables[number]
  const resolved: TypeSpecificResolvedInputs = {
    ...inputs,
    dataTableTableFields: ['title', 'tier'],
    dataTableFieldMeta: { title: { type: 'single-line-text' }, tier: COPIED },
  }
  const drawn = (view: string, boundView: CallerTableView['boundView'], refused = ['tier']) => {
    const callerTable: CallerTableView = {
      views: [],
      permissionMap: undefined,
      boundView,
      viewFields: ['title', 'tier'].filter((name) => !refused.includes(name)),
      ...(refused.length === 0 ? {} : { refusedValues: refused }),
    }
    const grid = {
      type: 'data-table',
      dataSource: { table: 'deals', view },
      props: { _callerTable: callerTable },
    }
    const { dataTableTableFields, dataTableFieldMeta } = forReader(
      resolved,
      crm,
      grid as unknown as Parameters<typeof forReader>[2]
    )
    return { fields: dataTableTableFields, meta: dataTableFieldMeta }
  }
  const TITLE_ONLY = { fields: ['title'], meta: { title: { type: 'single-line-text' } } }

  test('a view listing its fields neither names nor describes it', () => {
    expect(drawn('tiers', { fields: ['title', 'tier'] })).toEqual(TITLE_ONLY)
  })

  test('nor does a view listing none, for a reader with no permission map', () => {
    expect(drawn('all', {})).toEqual(TITLE_ONLY)
  })

  test('a view whose only field is refused names no field at all', () => {
    expect(drawn('only-tier', { fields: ['tier'] })).toEqual({ fields: [], meta: {} })
  })

  test('a reader refused nothing keeps the copied choice', () => {
    expect(drawn('tiers', { fields: ['title', 'tier'] }, [])).toEqual({
      fields: ['title', 'tier'],
      meta: { title: { type: 'single-line-text' }, tier: COPIED },
    })
  })
})

const board = (dataSource: Record<string, unknown>) =>
  ({ type: 'kanban', dataSource }) as unknown as Parameters<typeof readableFieldsForComponent>[1]

const gridFor = (callerTable: CallerTableView | undefined) =>
  forReader(inputs, table, {
    type: 'table',
    dataSource: { table: 'deals', view: 'won' },
    props: callerTable === undefined ? {} : { _callerTable: callerTable },
  } as unknown as Parameters<typeof forReader>[2])

describe('forReader — a grid reading through a view that lists no field', () => {
  test('names and describes only the fields the view serves a reader with no map', () => {
    const grid = gridFor({ ...guest, boundView: {}, viewFields: ['title'] })
    expect(grid.dataTableTableFields).toEqual(['title'])
    expect(Object.keys(grid.dataTableFieldMeta ?? {})).toEqual(['title'])
  })

  test('names nothing to a reader about whom nothing is known', () => {
    const grid = gridFor({ ...guest, boundView: {} })
    expect(grid.dataTableTableFields).toEqual([])
    expect(grid.dataTableFieldMeta).toEqual({})
  })

  test('names a reader of the table her fields, and every field without a stamp', () => {
    expect(gridFor({ ...member, boundView: {} }).dataTableTableFields).toEqual(['title', 'stage'])
    expect(gridFor(undefined).dataTableTableFields).toEqual(['title', 'margin', 'stage'])
  })
})

const calendar = (props: object) =>
  ({ ...board({ table: 'deals', view: 'won' }), props }) as ReturnType<typeof board>

describe('readableFieldSetOf', () => {
  test('a calendar through a view knows the fields the view serves her, all without a stamp', () => {
    const viewed = { ...guest, boundView: {}, viewFields: ['stage'] }
    expect(readableFieldSetOf(table, calendar({ _callerTable: viewed }))).toEqual(
      new Set(['stage'])
    )
    expect(readableFieldSetOf(table, calendar({}))).toBeUndefined()
  })
})

describe('alternateViewsForReader', () => {
  const grid = {
    dataSource: { table: 'deals', view: 'won' },
    views: ['table', 'kanban', 'calendar'],
    kanbanGroupBy: { field: 'stage' },
    dateField: 'margin',
  }

  test('through a view, a reader with no map is offered the views laid out by a field it serves', () => {
    const viewed = { ...guest, boundView: {}, viewFields: ['title', 'stage'] }
    expect(alternateViewsForReader(grid, table, viewed)).toEqual({
      dataSource: grid.dataSource,
      views: ['table', 'kanban'],
      kanbanGroupBy: { field: 'stage' },
    } as unknown as typeof grid)
    expect(
      alternateViewsForReader(grid, table, { ...viewed, viewFields: ['stage', 'margin'] })
    ).toBe(grid)
  })
})

describe('readableFieldsForComponent', () => {
  test('through a view, the view’s columns as its route served them — not the table’s grant', () => {
    const viewed = { ...guest, boundView: { fields: ['title', 'stage'] } }
    expect(
      readableFieldsForComponent(table, board({ table: 'deals', view: 'won' }), viewed)
    ).toEqual(['title', 'stage'])
  })

  test('through a view listing none, the fields it serves a reader with no map, or none', () => {
    const over = board({ table: 'deals', view: 'won' })
    const viewed = { ...guest, boundView: {}, viewFields: ['title'] }
    expect(readableFieldsForComponent(table, over, viewed)).toEqual(['title'])
    expect(readableFieldsForComponent(table, over, { ...guest, boundView: {} })).toEqual([])
  })

  test('through a view listing none, a reader of the table keeps her permission map', () => {
    const over = board({ table: 'deals', view: 'won' })
    expect(readableFieldsForComponent(table, over, { ...member, boundView: {} })).toEqual([
      'title',
      'stage',
    ])
  })

  test('through a view the route refuses, no field', () => {
    expect(
      readableFieldsForComponent(table, board({ table: 'deals', view: 'won' }), guest)
    ).toEqual([])
  })

  test('bound to the table, the reader’s permission map', () => {
    expect(readableFieldsForComponent(table, board({ table: 'deals' }), member)).toEqual([
      'title',
      'stage',
    ])
    expect(readableFieldsForComponent(table, board({ table: 'deals' }), guest)).toEqual([])
  })
})
