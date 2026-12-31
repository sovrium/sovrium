/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  KanbanGroupBySchema,
  KanbanSwimlanesSchema,
  KanbanCardSchema,
  KanbanCardFooterItemSchema,
  KanbanDragSchema,
} from './schema'
import { kanbanFields, KanbanTypeLiteral } from '.'

const decode = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(schema)

// ---------------------------------------------------------------------------
// KanbanGroupBySchema
// ---------------------------------------------------------------------------

describe('KanbanGroupBySchema', () => {
  test('should accept valid groupBy with field', () => {
    const groupBy = { field: 'status' }
    const result = decode(KanbanGroupBySchema)(groupBy)
    expect(result.field).toBe('status')
  })

  test('should reject groupBy without field', () => {
    expect(() => decode(KanbanGroupBySchema)({})).toThrow()
  })

  test('should reject groupBy with non-string field', () => {
    expect(() => decode(KanbanGroupBySchema)({ field: 123 })).toThrow()
  })

  test('should accept a list of column values that start folded', () => {
    const result = decode(KanbanGroupBySchema)({ field: 'stage', collapsed: ['Won'] })
    expect(result.collapsed).toEqual(['Won'])
  })

  test('should reject an empty collapsed list', () => {
    expect(() => decode(KanbanGroupBySchema)({ field: 'stage', collapsed: [] })).toThrow()
  })

  test('should accept a column aggregate with each function', () => {
    for (const fn of ['count', 'sum', 'avg', 'min', 'max'] as const) {
      const result = decode(KanbanGroupBySchema)({
        field: 'stage',
        aggregate: { field: 'amount', function: fn },
      })
      expect(result.aggregate).toEqual({ field: 'amount', function: fn })
    }
  })

  test('should reject a column aggregate with an unknown function', () => {
    expect(() =>
      decode(KanbanGroupBySchema)({
        field: 'stage',
        aggregate: { field: 'amount', function: 'median' },
      })
    ).toThrow()
  })

  test('should reject a column aggregate without a field', () => {
    expect(() =>
      decode(KanbanGroupBySchema)({ field: 'stage', aggregate: { function: 'sum' } })
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// KanbanSwimlanesSchema
// ---------------------------------------------------------------------------

describe('KanbanSwimlanesSchema', () => {
  test('should accept a lane axis declaring only its field', () => {
    const result = decode(KanbanSwimlanesSchema)({ field: 'team' })
    expect(result.field).toBe('team')
    expect(result.showEmpty).toBeUndefined()
    expect(result.collapsed).toBeUndefined()
  })

  test('should reject swimlanes without a field', () => {
    expect(() => decode(KanbanSwimlanesSchema)({})).toThrow()
  })

  test('should reject a non-string field', () => {
    expect(() => decode(KanbanSwimlanesSchema)({ field: 123 })).toThrow()
  })

  test('should accept showEmpty on either setting', () => {
    expect(decode(KanbanSwimlanesSchema)({ field: 'team', showEmpty: false }).showEmpty).toBe(false)
    expect(decode(KanbanSwimlanesSchema)({ field: 'team', showEmpty: true }).showEmpty).toBe(true)
  })

  test('should accept a collapsed lane list', () => {
    const result = decode(KanbanSwimlanesSchema)({ field: 'team', collapsed: ['Archive'] })
    expect(result.collapsed).toEqual(['Archive'])
  })

  // An empty `collapsed` array says "these lanes start collapsed" and then names
  // none — indistinguishable from omitting the key, so the schema refuses the
  // spelling rather than accepting two ways to mean the same nothing.
  test('should reject an empty collapsed list', () => {
    expect(() => decode(KanbanSwimlanesSchema)({ field: 'team', collapsed: [] })).toThrow()
  })

  test('should reject a collapsed list of non-strings', () => {
    expect(() => decode(KanbanSwimlanesSchema)({ field: 'team', collapsed: [1, 2] })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// KanbanCardFooterItemSchema
// ---------------------------------------------------------------------------

describe('KanbanCardFooterItemSchema', () => {
  test('should accept footer item with field only', () => {
    const item = { field: 'dueDate' }
    const result = decode(KanbanCardFooterItemSchema)(item)
    expect(result.field).toBe('dueDate')
    expect(result.format).toBeUndefined()
  })

  test('should accept footer item with field and format', () => {
    const item = { field: 'assignee', format: 'avatar' }
    const result = decode(KanbanCardFooterItemSchema)(item)
    expect(result.field).toBe('assignee')
    expect(result.format).toBe('avatar')
  })

  test('should accept all valid footer formats', () => {
    const formats = ['relative-date', 'short-date', 'avatar', 'badge', 'text', 'currency'] as const
    for (const format of formats) {
      const result = decode(KanbanCardFooterItemSchema)({ field: 'test', format })
      expect(result.format).toBe(format)
    }
  })

  test('should reject invalid format', () => {
    expect(() => decode(KanbanCardFooterItemSchema)({ field: 'test', format: 'unknown' })).toThrow()
  })

  test('should accept a label printed before the value', () => {
    const result = decode(KanbanCardFooterItemSchema)({
      field: 'amount',
      format: 'currency',
      label: 'Amount',
    })
    expect(result.label).toBe('Amount')
  })

  test('should reject an empty label', () => {
    expect(() => decode(KanbanCardFooterItemSchema)({ field: 'amount', label: '' })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// KanbanCardSchema
// ---------------------------------------------------------------------------

describe('KanbanCardSchema', () => {
  test('should accept empty card (all properties optional)', () => {
    const card = {}
    const result = decode(KanbanCardSchema)(card)
    expect(result.children).toBeUndefined()
    expect(result.onClick).toBeUndefined()
    expect(result.coverImage).toBeUndefined()
    expect(result.colorField).toBeUndefined()
    expect(result.footer).toBeUndefined()
  })

  test('should accept card with children', () => {
    const card = {
      children: [
        { type: 'heading', content: '$record.title' },
        { type: 'paragraph', content: '$record.description' },
      ],
    }
    const result = decode(KanbanCardSchema)(card)
    expect(result.children).toHaveLength(2)
  })

  test('should reject children with empty array', () => {
    expect(() => decode(KanbanCardSchema)({ children: [] })).toThrow()
  })

  test('should accept card with coverImage variable', () => {
    const card = { coverImage: '$record.thumbnail' }
    const result = decode(KanbanCardSchema)(card)
    expect(result.coverImage).toBe('$record.thumbnail')
  })

  test('should accept card with colorField', () => {
    const card = { colorField: 'priority' }
    const result = decode(KanbanCardSchema)(card)
    expect(result.colorField).toBe('priority')
  })

  test('should accept card with footer items', () => {
    const card = {
      footer: [
        { field: 'dueDate', format: 'relative-date' },
        { field: 'assignee', format: 'avatar' },
      ],
    }
    const result = decode(KanbanCardSchema)(card)
    expect(result.footer).toHaveLength(2)
  })

  test('should accept card with onClick navigate action', () => {
    const card = { onClick: { type: 'navigate', path: '/tasks/$record.id' } }
    const result = decode(KanbanCardSchema)(card)
    expect(result.onClick).toEqual({ type: 'navigate', path: '/tasks/$record.id' })
  })

  test('should accept card with onClick openSheet, the shape a grid row click takes', () => {
    const card = { onClick: { action: 'openSheet', component: 'task-detail' } }
    const result = decode(KanbanCardSchema)(card)
    expect(result.onClick).toEqual({ action: 'openSheet', component: 'task-detail' })
  })

  test('should refuse an onClick outside navigate / openSheet — the card never ran it', () => {
    // A crud, fetch or toast action would validate on a card and then do
    // nothing on click. It is refused, as it is on a grid row.
    expect(() =>
      decode(KanbanCardSchema)({
        onClick: {
          type: 'crud',
          operation: 'update',
          table: 'tasks',
          onSuccess: { navigate: '/tasks/$record.id' },
        },
      })
    ).toThrow()
    expect(() =>
      decode(KanbanCardSchema)({ onClick: { type: 'fetch', url: '/api/ping' } })
    ).toThrow()
    expect(() =>
      decode(KanbanCardSchema)({ onClick: { type: 'toast', message: 'Clicked' } })
    ).toThrow()
  })

  test('should refuse an openSheet that names no drawer', () => {
    expect(() => decode(KanbanCardSchema)({ onClick: { action: 'openSheet' } })).toThrow()
  })

  test('should accept fully configured card', () => {
    const card = {
      children: [{ type: 'heading', content: '$record.title' }],
      onClick: { type: 'navigate', path: '/tasks/$record.id' },
      coverImage: '$record.thumbnail',
      colorField: 'priority',
      footer: [{ field: 'dueDate', format: 'relative-date' }],
    }
    const result = decode(KanbanCardSchema)(card)
    expect(result.children).toHaveLength(1)
    expect(result.onClick).toBeDefined()
    expect(result.coverImage).toBe('$record.thumbnail')
    expect(result.colorField).toBe('priority')
    expect(result.footer).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// KanbanDragSchema
// ---------------------------------------------------------------------------

describe('KanbanDragSchema', () => {
  test('should accept empty drag config (all optional)', () => {
    const drag = {}
    const result = decode(KanbanDragSchema)(drag)
    expect(result.enabled).toBeUndefined()
  })

  test('should accept drag with enabled flag', () => {
    const drag = { enabled: true }
    const result = decode(KanbanDragSchema)(drag)
    expect(result.enabled).toBe(true)
  })

  test('should accept drag with enabled false', () => {
    const drag = { enabled: false }
    const result = decode(KanbanDragSchema)(drag)
    expect(result.enabled).toBe(false)
  })

  test('refuses persistAction: a drop always writes the board axis fields itself', () => {
    const drag: unknown = {
      enabled: true,
      persistAction: { type: 'crud', operation: 'update', table: 'tasks' },
    }
    expect(() =>
      Schema.decodeUnknownSync(KanbanDragSchema)(drag, { onExcessProperty: 'error' })
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// kanban dataSource.system (inherited via the shared dataBoundFields union)
// ---------------------------------------------------------------------------

describe('kanban dataSource.system (inherited via dataBoundFields)', () => {
  const decodeKanban = Schema.decodeUnknownSync(
    Schema.Struct({ type: KanbanTypeLiteral, ...kanbanFields })
  )

  test('a kanban board accepts a system read-endpoint data source', () => {
    const result = decodeKanban({
      type: 'kanban',
      dataSource: {
        system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items', idKey: 'id' },
      },
      kanbanGroupBy: { field: 'status' },
    })
    if (result.dataSource === undefined || !('system' in result.dataSource)) {
      throw new Error('expected a system data source on the kanban board')
    }
    expect(result.dataSource.system.endpoint).toBe('/api/admin/automations/runs')
    expect(result.dataSource.system.rowsKey).toBe('items')
  })
})

// ---------------------------------------------------------------------------
// kanban swimlanes (composed into the component field set)
// ---------------------------------------------------------------------------

describe('kanban swimlanes on the composed component', () => {
  const decodeKanban = Schema.decodeUnknownSync(
    Schema.Struct({ type: KanbanTypeLiteral, ...kanbanFields })
  )

  test('a board declares both axes: columns via kanbanGroupBy, lanes via swimlanes', () => {
    const result = decodeKanban({
      type: 'kanban',
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
      swimlanes: { field: 'team', showEmpty: false, collapsed: ['Archive'] },
    })
    expect(result.kanbanGroupBy?.field).toBe('status')
    expect(result.swimlanes?.field).toBe('team')
    expect(result.swimlanes?.showEmpty).toBe(false)
    expect(result.swimlanes?.collapsed).toEqual(['Archive'])
  })

  test('swimlanes stays optional — a single-axis board is unchanged', () => {
    const result = decodeKanban({
      type: 'kanban',
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
    })
    expect(result.swimlanes).toBeUndefined()
  })
})

describe('KanbanGroupBySchema — column sizing', () => {
  const decode = Schema.decodeUnknownSync(KanbanGroupBySchema)

  test('decodes fill sizing with named fixed-width closing columns', () => {
    expect(
      decode({ field: 'stage', columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '96px' } })
    ).toEqual({ field: 'stage', columnSizing: 'fill', columnWidths: { Won: '6rem', Lost: '96px' } })
  })

  test('refuses an unknown sizing and a width that is not px or rem', () => {
    expect(() => decode({ field: 'stage', columnSizing: 'auto' })).toThrow()
    expect(() => decode({ field: 'stage', columnWidths: { Won: '25%' } })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// KanbanDragSchema.onDrop
// ---------------------------------------------------------------------------

describe('KanbanDragSchema.onDrop', () => {
  test('should accept an openSheet hook for one column value', () => {
    const result = decode(KanbanDragSchema)({
      onDrop: [{ when: { value: 'Won' }, action: { action: 'openSheet', component: 'deal-won' } }],
    })
    expect(result.onDrop?.[0]?.when.value).toBe('Won')
    expect(result.onDrop?.[0]?.action).toEqual({ action: 'openSheet', component: 'deal-won' })
  })

  test('should accept a fill hook', () => {
    const result = decode(KanbanDragSchema)({
      onDrop: [
        {
          when: { value: 'Lost' },
          action: { type: 'fill', target: 'loss-note', field: 'deal', value: '$record.title' },
        },
      ],
    })
    expect(result.onDrop?.[0]?.action).toMatchObject({ type: 'fill', target: 'loss-note' })
  })

  test('should reject a hook action other than openSheet or fill', () => {
    expect(() =>
      decode(KanbanDragSchema)({
        onDrop: [{ when: { value: 'Won' }, action: { type: 'toast', message: 'Won!' } }],
      })
    ).toThrow()
  })

  test('should reject a hook without when.value', () => {
    expect(() =>
      decode(KanbanDragSchema)({
        onDrop: [{ when: {}, action: { action: 'openSheet', component: 'deal-won' } }],
      })
    ).toThrow()
  })

  test('should reject an empty onDrop list', () => {
    expect(() => decode(KanbanDragSchema)({ onDrop: [] })).toThrow()
  })
})
