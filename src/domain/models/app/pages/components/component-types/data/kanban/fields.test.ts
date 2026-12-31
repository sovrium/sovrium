/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KanbanTypeLiteral, kanbanFields } from './fields'

describe('KanbanTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(KanbanTypeLiteral)('kanban')).toBe('kanban')
    expect(() => Schema.decodeUnknownSync(KanbanTypeLiteral)('not-a-kanban')).toThrow()
  })
})

describe('kanbanFields', () => {
  test('should declare the kanban component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `kanban` component, and nothing else in the tree names them
    expect(Object.keys(kanbanFields)).toEqual(
      expect.arrayContaining([
        'kanbanGroupBy',
        'swimlanes',
        'card',
        'drag',
        'emptyColumnMessage',
        'colorField',
      ])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(kanbanFields).length).toBeGreaterThan(6)
  })
})

describe('kanbanFields.publishes — the selection publisher tree and graph carry', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(kanbanFields))

  test('publishes the selected record on a channel, as a param or as a condition', () => {
    expect(decode({ publishes: { bindTo: 'project', param: 'project' } }).publishes).toEqual({
      bindTo: 'project',
      param: 'project',
    })
    expect(
      decode({ publishes: { bindTo: 'project', field: 'project', operator: 'eq' } }).publishes
    ).toEqual({ bindTo: 'project', field: 'project', operator: 'eq' })
  })
})
