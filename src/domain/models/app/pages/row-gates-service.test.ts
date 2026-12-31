/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gateCapabilityColumns, gateCommandRows } from './row-gates-service'

const hidden = (row: unknown): boolean =>
  (row as { readonly visibility?: { readonly runtime?: string } }).visibility?.runtime !== 'ai'

const command = {
  type: 'command',
  groups: [
    {
      label: 'Shortcuts',
      items: [{ label: 'Invoices' }, { label: 'Ask', visibility: { runtime: 'ai' } }],
    },
    { label: 'Assistant', visibility: { runtime: 'ai' }, items: [{ label: 'Ask' }] },
    { label: 'Only gated', items: [{ label: 'Ask', visibility: { runtime: 'ai' } }] },
  ],
}

describe('gateCommandRows', () => {
  test('drops a gated group, a gated item, and a group the gate leaves empty', () => {
    expect(gateCommandRows(command, hidden)).toEqual({
      type: 'command',
      groups: [{ label: 'Shortcuts', items: [{ label: 'Invoices' }] }],
    })
  })

  test('returns the same node when every row is admitted', () => {
    expect(gateCommandRows(command, () => true)).toBe(command)
  })

  test('leaves a node that is not a command untouched', () => {
    const table = { type: 'table', groups: [{ label: 'x', items: [] }] }
    expect(gateCommandRows(table, () => false)).toBe(table)
  })
})

describe('gateCapabilityColumns', () => {
  const title = { field: 'title' }
  const table = {
    type: 'table',
    columns: [title, { type: 'actions', capability: 'admin-console' }],
  }

  test('drops a column whose capability the reader lacks, and keeps the others', () => {
    expect(gateCapabilityColumns(table, () => false)).toEqual({ type: 'table', columns: [title] })
  })

  test('returns the same node when she holds it, and for a node with no columns', () => {
    expect(gateCapabilityColumns(table, (capability) => capability === 'admin-console')).toBe(table)
    const text = { type: 'text' }
    expect(gateCapabilityColumns(text, () => false)).toBe(text)
  })
})
