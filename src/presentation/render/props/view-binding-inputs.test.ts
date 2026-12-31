/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isViewBoundSource, narrowToBoundView } from './view-binding-inputs'
import type { TypeSpecificResolvedInputs } from './resolve-type-specific-inputs'

const inputs: TypeSpecificResolvedInputs = {
  dataTableTableFields: ['name', 'status', 'owner_email'],
  dataTableFieldMeta: { name: {}, status: {}, owner_email: {} },
  dataTablePermissions: { fields: [{ field: 'owner_email', read: ['admin'] }] },
  kanbanColumnOptions: undefined,
  kanbanColumnColors: undefined,
  kanbanSwimlaneOptions: undefined,
  colorFieldColors: undefined,
}

describe('narrowToBoundView', () => {
  test("keeps only the view's columns and drops the permissions", () => {
    const narrowed = narrowToBoundView(inputs, {
      id: 'open',
      name: 'Open',
      fields: ['name', 'status'],
    } as never)
    expect(narrowed.dataTableTableFields).toEqual(['name', 'status'])
    expect(Object.keys(narrowed.dataTableFieldMeta ?? {})).toEqual(['name', 'status'])
    expect(narrowed.dataTablePermissions).toBeUndefined()
    expect(JSON.stringify(narrowed)).not.toContain('owner_email')
  })

  test('a view listing no fields keeps the columns of a render carrying no reader', () => {
    const narrowed = narrowToBoundView(inputs, { id: 'all', name: 'All' } as never)
    expect(narrowed.dataTableTableFields).toEqual(inputs.dataTableTableFields)
  })

  test('an empty masked list — a reader the view refuses — names no column', () => {
    const narrowed = narrowToBoundView(inputs, { id: 'all', name: 'All' } as never, [])
    expect(narrowed.dataTableTableFields).toEqual([])
    expect(narrowed.dataTableFieldMeta).toEqual({})
    expect(JSON.stringify(narrowed)).not.toContain('owner_email')
  })

  test('a masked list narrows a view listing no fields to the columns it names', () => {
    const narrowed = narrowToBoundView(inputs, { id: 'all', name: 'All' } as never, ['name'])
    expect(narrowed.dataTableTableFields).toEqual(['name'])
  })
})

describe('isViewBoundSource', () => {
  test('is true only for a data source naming a view', () => {
    expect(isViewBoundSource({ table: 't', view: 'v' })).toBe(true)
    expect(isViewBoundSource({ table: 't' })).toBe(false)
    expect(isViewBoundSource(undefined)).toBe(false)
  })
})
