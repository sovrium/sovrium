/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { grantWritesRecord, recordWriteReach } from './record-write-reach-service'
import type { App, Table } from '@/domain/models/app'

/** Projects members read, and clients change. */
const projects = {
  id: 1,
  name: 'projects',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  permissions: { read: ['member', 'client'], update: ['client'], delete: ['group:office'] },
  rowLevelPermissions: {},
} as unknown as Table

const appWith = (scopeTables?: readonly string[]) =>
  ({ name: 'portal', auth: { scopeTables }, tables: [projects] }) as unknown as App

/** A caller of `accountRoles` who holds `granted` through her assignments. */
const caller = (
  accountRoles: readonly string[],
  granted: readonly string[] = [],
  app: App = appWith(['projects'])
) => ({ accountRoles, effectiveRoles: [...accountRoles, ...granted], allTables: app })

describe('recordWriteReach', () => {
  test('the role of her account, or a group of hers, counts on every record', () => {
    expect(recordWriteReach(projects, 'write', caller(['client']))).toBe('every-record')
    expect(recordWriteReach(projects, 'delete', caller(['member', 'group:office']))).toBe(
      'every-record'
    )
  })

  test('on a scope table, a role an assignment gives her counts on the records it names', () => {
    expect(recordWriteReach(projects, 'write', caller(['member'], ['client']))).toBe(
      'granted-records'
    )
    expect(recordWriteReach(projects, 'delete', caller(['member'], ['client']))).toBe('no-record')
  })

  test('on any other table, it counts on the whole table', () => {
    const elsewhere = appWith(['clients'])
    expect(recordWriteReach(projects, 'write', caller(['member'], ['client'], elsewhere))).toBe(
      'every-record'
    )
  })

  test('a viewer account writes through no role of an assignment', () => {
    expect(recordWriteReach(projects, 'write', caller(['viewer'], ['client']))).toBe('no-record')
  })
})

describe('grantWritesRecord', () => {
  const grants = new Map([
    ['p1', ['client']],
    ['p2', ['reviewer']],
    ['p3', ['reviewer', 'client']],
  ])
  const writes = (id: string, account = 'member') =>
    grantWritesRecord(projects, 'write', caller([account]), { grants, id })

  test('each record is judged on the roles granted on it', () => {
    expect(['p1', 'p2', 'p3', 'p4'].map((id) => writes(id))).toEqual([true, false, true, false])
  })

  test('a viewer account writes none of them', () => {
    expect(writes('p1', 'viewer')).toBe(false)
  })
})
