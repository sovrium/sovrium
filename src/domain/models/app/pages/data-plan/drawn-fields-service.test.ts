/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  boardDrawnFields,
  drawnFieldsOf,
  fieldsParamOf,
  gridDrawnFields,
  listDrawnFields,
  ENVELOPE_FIELDS,
  nameableFields,
  openedViews,
  withSaveVersion,
} from './drawn-fields-service'

const DEALS = ['name', 'stage', 'value', 'margin']

describe('drawnFieldsOf', () => {
  test('names the fields a $record reference and a field-valued string name, sorted, once', () => {
    expect(
      drawnFieldsOf({ title: '$record.name', badge: { field: 'stage' }, again: 'name' }, DEALS)
    ).toEqual(['name', 'stage'])
  })

  test('reads a dotted reference by its first segment, and ignores fields the table lacks', () => {
    expect(drawnFieldsOf({ title: '$record.value.amount — $record.ghost' }, DEALS)).toEqual([
      'value',
    ])
  })

  test('is undefined when the config names no field of the table', () => {
    expect(drawnFieldsOf({ title: 'Deals', label: 'Deal' }, DEALS)).toBeUndefined()
  })
})

/** `count` different field names. */
const names = (count: number) => Array.from({ length: count }, (_, i) => `field_${String(i)}`)

describe('fieldsParamOf', () => {
  test('joins the names, and is undefined for none', () => {
    expect(fieldsParamOf(['name', 'stage'])).toBe('name,stage')
    expect(fieldsParamOf([])).toBeUndefined()
    expect(fieldsParamOf(undefined)).toBeUndefined()
  })

  test('names up to the 200 fields a list request takes, and asks every field past them', () => {
    expect(fieldsParamOf(names(200))?.split(',')).toHaveLength(200)
    expect(fieldsParamOf(names(201))).toBeUndefined()
  })
})

describe('gridDrawnFields', () => {
  test('asks its columns, hidden ones included, its summary and its row colour', () => {
    expect(
      gridDrawnFields(
        {
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'margin', visible: false },
          ],
          summary: [{ field: 'value', function: 'sum' }],
        },
        DEALS
      )
    ).toBe('margin,name,value')
  })

  test('asks every field when a row expands or opens a sheet', () => {
    const columns = [{ field: 'name' }]
    expect(gridDrawnFields({ columns, rowExpand: { fields: ['name'] } }, DEALS)).toBeUndefined()
    expect(
      gridDrawnFields({ columns, onRowClick: { action: 'openSheet', component: 'x' } }, DEALS)
    ).toBeUndefined()
  })

  test('keeps the fields a row click path names', () => {
    expect(
      gridDrawnFields(
        {
          columns: [{ field: 'name' }],
          onRowClick: { type: 'navigate', path: '/d/$record.stage' },
        },
        DEALS
      )
    ).toBe('name,stage')
  })

  test('a board with no card template draws its default card, so it asks every field', () => {
    expect(boardDrawnFields({ kanbanGroupBy: { field: 'stage' } }, DEALS)).toBeUndefined()
  })
})

describe('listDrawnFields and boardDrawnFields', () => {
  test('a list asks the fields its template and its body name', () => {
    expect(
      listDrawnFields({ itemTemplate: { title: '$record.name' }, listBody: 'value' }, DEALS)
    ).toBe('name,value')
  })

  test('a list bound to a grouped view asks the field the view groups by', () => {
    expect(
      listDrawnFields(
        {
          itemTemplate: { title: '$record.name' },
          viewGroupBy: [{ field: 'stage', direction: 'asc' }],
        },
        DEALS
      )
    ).toBe('name,stage')
  })

  test('a board asks the fields its card names and the one it groups by', () => {
    expect(
      boardDrawnFields(
        {
          card: { children: [{ type: 'text', content: '$record.name' }] },
          kanbanGroupBy: { field: 'stage' },
        },
        DEALS
      )
    ).toBe('name,stage')
  })
})

/** A campaign table with a public view and a members' view naming `owner_email`. */
const CAMPAIGNS = {
  fields: [{ name: 'name' }, { name: 'status' }, { name: 'owner_email' }, { name: 'budget' }],
  views: [
    { id: 'open', fields: ['name', 'status'], permissions: { public: true } },
    { id: 'team', fields: ['name', 'owner_email'], permissions: { read: 'all' } },
  ],
}

/** A visitor: she may open only the public view, and may read every field but the budget. */
const VISITOR = {
  readsTable: true,
  readable: (field: string) => field !== 'budget',
  opens: (view: { readonly id: string | number }) => view.id === 'open',
}

describe('openedViews', () => {
  test('a grid with a switcher reads through only the views its reader may open', () => {
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'open' } }
    expect(openedViews(grid, CAMPAIGNS, VISITOR.opens).map((view) => view.id)).toEqual(['open'])
  })

  test('a grid saying no to the switcher, a list and a board read through their bound view alone', () => {
    const grid = {
      type: 'table',
      viewSwitcher: false,
      dataSource: { table: 'campaigns', view: 'team' },
    }
    expect(openedViews(grid, CAMPAIGNS, () => true).map((view) => view.id)).toEqual(['team'])
    const list = { type: 'list', dataSource: { table: 'campaigns', view: 'open' } }
    expect(openedViews(list, CAMPAIGNS, () => true).map((view) => view.id)).toEqual(['open'])
  })
})

describe('nameableFields', () => {
  test('a view-bound element names only fields a view its reader may open shows', () => {
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'open' } }
    expect(nameableFields(grid, CAMPAIGNS, VISITOR)).toEqual(['name', 'status', ...ENVELOPE_FIELDS])
  })

  test('a reader who may open both views may name the fields of both', () => {
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'open' } }
    const member = { readsTable: true, readable: () => true, opens: () => true }
    expect(nameableFields(grid, CAMPAIGNS, member)).toEqual([
      'name',
      'status',
      'owner_email',
      ...ENVELOPE_FIELDS,
    ])
  })

  test('an element bound to a view its reader may not open names no field', () => {
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'team' } }
    expect(nameableFields(grid, CAMPAIGNS, VISITOR)).toEqual([])
  })

  test('a table-bound element names every field its reader may read, and none she may not', () => {
    const list = { type: 'list', dataSource: { table: 'campaigns' } }
    expect(nameableFields(list, CAMPAIGNS, VISITOR)).toEqual([
      'name',
      'status',
      'owner_email',
      ...ENVELOPE_FIELDS,
    ])
  })

  test('an element over a table whose records route refuses its reader names no field', () => {
    const list = { type: 'list', dataSource: { table: 'campaigns' } }
    const refused = { ...VISITOR, readsTable: false }
    expect(nameableFields(list, CAMPAIGNS, refused)).toEqual([])
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'open' } }
    expect(nameableFields(grid, CAMPAIGNS, refused)).toEqual(['name', 'status', ...ENVELOPE_FIELDS])
  })

  test("a grid over the config naming a field outside its reader's views never names it", () => {
    const grid = { type: 'table', dataSource: { table: 'campaigns', view: 'open' } }
    const names = nameableFields(grid, CAMPAIGNS, VISITOR)
    const views = openedViews(grid, CAMPAIGNS, VISITOR.opens)
    expect(
      gridDrawnFields(
        { columns: [{ field: 'name' }, { field: 'owner_email' }], groupBy: [undefined, views] },
        names
      )
    ).toBe('name,status')
  })
})

describe('withSaveVersion', () => {
  test('an element that can save its rows also asks their version', () => {
    expect(withSaveVersion('name,stage', true)).toBe('name,stage,updatedAt')
  })

  test('a read-only element asks no envelope key, and one asking every field is unchanged', () => {
    expect(withSaveVersion('name', false)).toBe('name')
    expect(withSaveVersion(undefined, true)).toBeUndefined()
  })
})
