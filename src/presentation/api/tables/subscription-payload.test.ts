/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readableChange, rowStreamColumnsOf } from './subscription-payload'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables/table'

const quotes = {
  id: 1,
  name: 'quotes',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' },
    { id: 2, name: 'amount', type: 'single-line-text' },
    { id: 3, name: 'margin', type: 'single-line-text' },
  ],
  permissions: {
    read: 'authenticated',
    fields: [
      { field: 'amount', read: ['admin', 'invoicing'] },
      { field: 'margin', read: ['admin'] },
    ],
  },
} as unknown as Table

const quoteApp = {
  name: 'quotes',
  auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['quotes'] },
  tables: [quotes],
} as unknown as App

const lucas = { role: 'member', groups: [] }

/** A change of the row `id`, on its record and its previous version. */
const changeOf = (id: string, fields: Readonly<Record<string, unknown>>) => ({
  type: 'change',
  event: 'update',
  recordId: id,
  record: { id, fields },
  oldRecord: { id, fields },
})

const fieldsOf = (event: Record<string, unknown>, key: 'record' | 'oldRecord') =>
  Object.keys((event[key] as { fields: Record<string, unknown> }).fields).sort()

const stored = { reference: 'DV-2026-0142', amount: 18_450, margin: 0.3, created_at: '2026-10-01' }

describe('rowStreamColumnsOf', () => {
  test('resolves each role a grant gives her once, at the handshake', () => {
    const grants = new Map([
      ['7', ['invoicing']],
      ['8', ['invoicing']],
    ])
    const columns = rowStreamColumnsOf(quoteApp, quotes, lucas, grants)
    expect(columns.own).toEqual(['reference'])
    expect([...columns.byRole.keys()]).toEqual(['invoicing'])
    expect(columns.byRole.get('invoicing')).toEqual(['reference', 'amount'])
  })
})

describe('readableChange', () => {
  const columns = rowStreamColumnsOf(quoteApp, quotes, lucas, new Map([['7', ['invoicing']]]))

  test('a row no grant names carries the fields of her own role', () => {
    const change = readableChange(columns, changeOf('9', stored))
    expect(fieldsOf(change, 'record')).toEqual(['reference'])
    expect(fieldsOf(change, 'oldRecord')).toEqual(['reference'])
  })

  test('a granted row adds the fields of the role granted there, and no other', () => {
    const change = readableChange(columns, changeOf('7', stored))
    expect(fieldsOf(change, 'record')).toEqual(['amount', 'reference'])
    expect(fieldsOf(change, 'oldRecord')).toEqual(['amount', 'reference'])
  })

  test('a reader of every field gets the declared fields, never a stored system column', () => {
    const admin = rowStreamColumnsOf(quoteApp, quotes, { role: 'admin', groups: [] }, new Map())
    expect(admin.own).toBeUndefined()
    const change = readableChange(admin, changeOf('9', stored))
    expect(fieldsOf(change, 'oldRecord')).toEqual(['amount', 'margin', 'reference'])
  })
})
