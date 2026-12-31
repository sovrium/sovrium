/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gridConfigForReader } from './grid-config-for-reader'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const app = {
  name: 'removals',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'depots',
      fields: [
        { id: 1, name: 'town', type: 'single-line-text' },
        { id: 2, name: 'gate_code', type: 'single-line-text' },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'gate_code', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'jobs',
      fields: [
        { id: 1, name: 'crates', type: 'integer' },
        { id: 2, name: 'profit', type: 'integer' },
        {
          id: 3,
          name: 'depot',
          type: 'relationship',
          relatedTable: 'depots',
          displayField: 'town',
        },
      ],
      permissions: { read: ['admin', 'member'] },
    },
  ],
} as unknown as App

const grid = (parts: object) =>
  ({ type: 'table', dataSource: { table: 'jobs' }, ...parts }) as unknown as Component

const served = (parts: object, role = 'member', closed: readonly string[] = ['profit']) =>
  gridConfigForReader(grid(parts), {
    app,
    table: app.tables![1]!,
    closed: new Set(closed),
    relatedReader: { role, signedOut: false },
  })

describe('gridConfigForReader', () => {
  test('keeps the totals and the columns on the other fields', () => {
    const total = { field: 'crates', function: 'sum' }
    const parts = {
      summary: [total, { field: 'profit', function: 'sum' }],
      columns: [{ field: 'crates' }, { field: 'profit' }],
    }
    expect(served(parts)).toEqual(grid({ summary: [total], columns: [{ field: 'crates' }] }))
  })

  test('declares no summary when every total is on a closed field', () => {
    const { summary } = served({ summary: [{ field: 'profit', function: 'sum' }] }) as unknown as {
      readonly summary?: unknown
    }
    expect(summary).toBeUndefined()
  })

  test('names a linked record as the relationship does, where the column names a closed field', () => {
    const columns = [{ field: 'depot', label: 'From', displayField: 'gate_code' }]
    expect(served({ columns })).toEqual(grid({ columns: [{ field: 'depot', label: 'From' }] }))
    const open = [{ field: 'depot', displayField: 'town' }]
    expect(served({ columns: open })).toEqual(grid({ columns: open }))
  })

  test('hands back the grid itself when nothing in it is closed', () => {
    const component = grid({
      columns: [{ field: 'depot', displayField: 'gate_code' }],
      summary: [],
    })
    const reading = {
      app,
      table: app.tables![1]!,
      closed: new Set<string>(),
      relatedReader: { role: 'admin', signedOut: false },
    }
    expect(gridConfigForReader(component, reading)).toBe(component)
  })
})
