/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableOpensForReader, viewOpensForReader } from './view-grant-service'
import type { App } from '@/domain/models/app'

const TABLE = {
  id: 1,
  name: 'campaigns',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  permissions: { read: ['admin', 'member'] },
} as unknown as NonNullable<App['tables']>[number]

const APP = {
  name: 'portal',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [TABLE],
} as unknown as App

const MEMBER = { role: 'member', groups: [] }

describe('viewOpensForReader', () => {
  test('a public view opens to a visitor, a signed-in-only view does not', () => {
    expect(viewOpensForReader(APP, TABLE, { permissions: { public: true } }, undefined)).toBe(true)
    expect(viewOpensForReader(APP, TABLE, { permissions: { read: 'all' } }, undefined)).toBe(false)
  })

  test('a signed-in-only view opens to a member', () => {
    expect(viewOpensForReader(APP, TABLE, { permissions: { read: 'all' } }, MEMBER)).toBe(true)
  })

  test('a view with no grant inherits its table: a member reads it, a visitor does not', () => {
    expect(viewOpensForReader(APP, TABLE, {}, MEMBER)).toBe(true)
    expect(viewOpensForReader(APP, TABLE, {}, undefined)).toBe(false)
  })

  test('a role list admits its roles and an admin, nobody else', () => {
    const view = { permissions: { read: ['manager'] } }
    expect(viewOpensForReader(APP, TABLE, view, MEMBER)).toBe(false)
    expect(viewOpensForReader(APP, TABLE, view, { role: 'manager', groups: [] })).toBe(true)
    expect(viewOpensForReader(APP, TABLE, view, { role: 'admin', groups: [] })).toBe(true)
  })

  test('a view written as a query opens to nobody', () => {
    const view = { query: 'SELECT 1', permissions: { public: true } }
    expect(viewOpensForReader(APP, TABLE, view, { role: 'admin', groups: [] })).toBe(false)
  })
})

describe('tableOpensForReader', () => {
  test('a table admits the roles its read names, never a visitor or another role', () => {
    expect(tableOpensForReader(APP, TABLE, MEMBER)).toBe(true)
    expect(tableOpensForReader(APP, TABLE, { role: 'viewer', groups: [] })).toBe(false)
    expect(tableOpensForReader(APP, TABLE, undefined)).toBe(false)
  })
})
