/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { timelineDatedSource } from './timeline-dated-source'

const dated = { field: 'start', operator: 'isNotEmpty' }

/** A table binding, its own conditions with it. */
type Binding = { readonly table: string; readonly filter?: readonly unknown[] }
const over = (binding: Binding): Binding => binding

describe('timelineDatedSource', () => {
  test('narrows a table binding to the records with a start date, after its own conditions', () => {
    const own = { field: 'status', operator: 'eq', value: 'open' }
    expect(
      timelineDatedSource(over({ table: 'projects', filter: [own] }), { startField: 'start' })
    ).toEqual({ table: 'projects', filter: [own, dated] })
    expect(timelineDatedSource(over({ table: 'projects' }), { startField: 'start' })).toEqual({
      table: 'projects',
      filter: [dated],
    })
  })

  test('passes a view, a system source, or a binding with no start field unchanged', () => {
    const view = { table: 'projects', view: 'active' }
    const system = { table: 'projects', system: { endpoint: '/api/x' } }
    expect(timelineDatedSource(view, { startField: 'start' })).toBe(view)
    expect(timelineDatedSource(system, { startField: 'start' })).toBe(system)
    expect(timelineDatedSource({ table: 'projects' }, {})).toEqual({ table: 'projects' })
    expect(timelineDatedSource(undefined, { startField: 'start' })).toBeUndefined()
  })

  test('keeps the records drawn as milestones on their end date alone', () => {
    const source = over({ table: 'projects' })
    const props = { startField: 'start', endField: 'end', milestones: true }
    expect(timelineDatedSource(source, props)).toBe(source)
    // Without an end field, a record with no start date has nothing to be drawn at.
    expect(timelineDatedSource(source, { startField: 'start', milestones: true })).toEqual({
      table: 'projects',
      filter: [dated],
    })
  })
})
