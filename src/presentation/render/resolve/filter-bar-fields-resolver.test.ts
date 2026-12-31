/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { filterBarFieldsOf, withFilterBarFields } from './filter-bar-fields-resolver'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const ORDERS = {
  id: 1,
  name: 'orders',
  fields: [
    { id: 1, name: 'customer', type: 'single-line-text', label: 'Client' },
    { id: 2, name: 'stage', type: 'single-select', options: [{ value: 'new' }, { value: 'paid' }] },
    { id: 3, name: 'total', type: 'number' },
    { id: 4, name: 'placed', type: 'date' },
    { id: 5, name: 'urgent', type: 'checkbox' },
    { id: 6, name: 'created_at', type: 'created-at' },
  ],
}

/** An app with no `auth`, whose orders open `read` to every visitor. */
const openApp = {
  name: 'shop',
  tables: [{ ...ORDERS, permissions: { read: 'all' } }],
} as unknown as App

/** The same app, its orders declaring no `read`: closed to every visitor. */
const closedApp = { name: 'shop', tables: [ORDERS] } as unknown as App

const gatedApp = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      ...ORDERS,
      permissions: { read: 'authenticated', fields: [{ field: 'total', read: ['admin'] }] },
    },
  ],
} as unknown as App

describe('filterBarFieldsOf', () => {
  test('offers every declared field in declaration order, each with its kind', () => {
    const fields = filterBarFieldsOf(openApp, 'orders', undefined)
    expect(fields.map((field) => [field.name, field.kind])).toEqual([
      ['customer', 'text'],
      ['stage', 'select'],
      ['total', 'number'],
      ['placed', 'date'],
      ['urgent', 'select'],
      ['created_at', 'date'],
    ])
  })

  test('names each field by its declared label, else its name in words', () => {
    const labels = filterBarFieldsOf(openApp, 'orders', undefined).map((field) => field.label)
    expect(labels).toEqual(['Client', 'Stage', 'Total', 'Placed', 'Urgent', 'Created at'])
  })

  test('a choice field offers its declared options', () => {
    const stage = filterBarFieldsOf(openApp, 'orders', undefined)[1]
    expect(stage?.options).toEqual([
      { value: 'new', label: 'new' },
      { value: 'paid', label: 'paid' },
    ])
  })

  test('leaves out a field the reader may not read', () => {
    const member = { userId: 'u1', role: 'member' } as never
    const names = filterBarFieldsOf(gatedApp, 'orders', member).map((field) => field.name)
    expect(names).toEqual(['customer', 'stage', 'placed', 'urgent', 'created_at'])
  })

  test('offers nothing for a table the app does not declare', () => {
    expect(filterBarFieldsOf(openApp, 'invoices', undefined)).toEqual([])
  })

  test('without auth, offers nothing of a table that does not open read to everyone', () => {
    expect(filterBarFieldsOf(closedApp, 'orders', undefined)).toEqual([])
  })
})

describe('withFilterBarFields', () => {
  test('writes `fieldsFrom` out as `fields` and drops it', () => {
    const bar = {
      type: 'filter-bar',
      publishes: { bindTo: 'orders-filter' },
      fieldsFrom: { table: 'orders' },
    } as unknown as Component
    const resolved = withFilterBarFields(bar, { app: openApp, session: undefined }) as unknown as {
      fields: readonly { name: string }[]
      fieldsFrom?: unknown
    }
    expect(resolved.fieldsFrom).toBeUndefined()
    expect(resolved.fields.map((field) => field.name)).toContain('customer')
  })

  test('returns any other node as it is', () => {
    const bar = { type: 'filter-bar', fields: [{ name: 'a' }] } as unknown as Component
    expect(withFilterBarFields(bar, { app: openApp, session: undefined })).toBe(bar)
  })
})
