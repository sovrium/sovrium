/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  getEffectivePermissions,
  inheritanceFailed,
  tablesOf,
} from './permission-inheritance-service'

const parent = { name: 'boards', permissions: { read: 'all' as const, create: ['member'] } }
const child = { name: 'pins', permissions: { inherit: 'boards', create: 'all' as const } }
const orphan = { name: 'orphan', permissions: { inherit: 'missing' } }
const tables = [parent, child, orphan]

describe('tablesOf', () => {
  test('reads the tables of an app scope and a bare list alike', () => {
    expect(tablesOf(tables)).toBe(tables)
    expect(tablesOf({ tables })).toBe(tables)
    expect(tablesOf(undefined)).toBeUndefined()
  })
})

describe('getEffectivePermissions', () => {
  test('a table with no inherit keeps its own block', () => {
    expect(getEffectivePermissions(parent, tables)).toBe(parent.permissions)
  })

  test('an inheriting table takes the parent grant it does not set itself', () => {
    expect(getEffectivePermissions(child, { tables })).toMatchObject({
      read: 'all',
      create: 'all',
    })
  })

  test('an inheriting table keeps its own export rule, else its parent one, through the chain', () => {
    const contacts = { name: 'contacts', permissions: { read: ['member'], export: ['admin'] } }
    const leads = { name: 'leads', permissions: { inherit: 'contacts' } }
    const visits = { name: 'visits', permissions: { inherit: 'leads' } }
    const invoices = { name: 'invoices', permissions: { inherit: 'contacts', export: ['finance'] } }
    const open = { name: 'open', permissions: { inherit: 'boards' } }
    const chain = [contacts, leads, visits, invoices, parent, open]
    expect(getEffectivePermissions(leads, chain)).toMatchObject({ export: ['admin'] })
    expect(getEffectivePermissions(visits, chain)).toMatchObject({ export: ['admin'] })
    expect(getEffectivePermissions(invoices, chain)).toMatchObject({ export: ['finance'] })
    expect(getEffectivePermissions(open, chain)).not.toHaveProperty('export')
  })

  test('without a scope there is nothing to resolve against', () => {
    expect(getEffectivePermissions(child, undefined)).toBe(child.permissions)
  })
})

describe('inheritanceFailed', () => {
  test('is true only for an inherit that does not resolve against the scope', () => {
    expect(getEffectivePermissions(orphan, tables)).toBeUndefined()
    expect(inheritanceFailed(orphan, tables, getEffectivePermissions(orphan, tables))).toBe(true)
    expect(inheritanceFailed(child, tables, getEffectivePermissions(child, tables))).toBe(false)
    expect(inheritanceFailed(orphan, undefined, undefined)).toBe(false)
  })
})
