/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema, type App } from '@/domain/models/app'
import {
  callerAuthorityOf,
  passesTablePermission,
  readerListsTable,
  tablesCountAccessRoles,
  tableToolIsOffered,
} from './table-tool-authority'

const app: App = Schema.decodeSync(AppSchema)({
  name: 'office',
  auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'payroll' }] },
  tables: [
    {
      id: 1,
      name: 'payslips',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' }],
      permissions: { read: ['admin', 'group:payroll'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'shifts',
      fields: [{ id: 1, name: 'shift', type: 'single-line-text' }],
      permissions: { read: ['admin', 'member'] },
    },
  ],
})

const payslips = app.tables![0]!
const shifts = app.tables![1]!

describe('callerAuthorityOf', () => {
  test('puts the account role first, then one group reference per membership', () => {
    const authority = callerAuthorityOf('member', ['payroll'], [])
    expect(authority.effectiveRoles).toEqual(['member', 'group:payroll'])
    expect(authority.groups).toEqual(['payroll'])
  })
})

describe('passesTablePermission', () => {
  test('admits a member to a table its group is granted', () => {
    const marc = callerAuthorityOf('member', ['payroll'], [])
    expect(passesTablePermission(app, payslips, 'read', marc)).toBe(true)
    expect(passesTablePermission(app, payslips, 'delete', marc)).toBe(false)
  })

  test('refuses the same member without the membership', () => {
    const nina = callerAuthorityOf('member', [], [])
    expect(passesTablePermission(app, payslips, 'list', nina)).toBe(false)
    expect(passesTablePermission(app, shifts, 'list', nina)).toBe(true)
  })
})

describe('tablesCountAccessRoles', () => {
  test('is false when no table has row-level rules', () => {
    expect(tablesCountAccessRoles(app.tables ?? [])).toBe(false)
  })
})

/** A row lookup that answers `kind`, as the records API's row admission would. */
const rowsOf = (kind: string) => () => Effect.succeed({ admission: { kind } })

describe('readerListsTable', () => {
  test('answers her list: past the read gate, at least one row', () => {
    const nina = callerAuthorityOf('member', [], [])
    expect(Effect.runSync(readerListsTable(app, shifts, nina, rowsOf('every-row')))).toBe(true)
    expect(Effect.runSync(readerListsTable(app, shifts, nina, rowsOf('no-row')))).toBe(false)
  })

  test('never asks for the rows of a table whose read gate refuses her', () => {
    const nina = callerAuthorityOf('member', [], [])
    const asked = { count: 0 }
    const counted = () =>
      Effect.sync(() => {
        asked.count += 1
        return { admission: { kind: 'every-row' } }
      })
    expect(Effect.runSync(readerListsTable(app, payslips, nina, counted))).toBe(false)
    expect(asked.count).toBe(0)
  })
})

describe('tableToolIsOffered', () => {
  test('offers a read tool only where her list answers her', () => {
    const nina = callerAuthorityOf('member', [], [])
    expect(tableToolIsOffered(app, shifts, 'list', { authority: nina, listsTable: true })).toBe(
      true
    )
    expect(tableToolIsOffered(app, shifts, 'read', { authority: nina, listsTable: false })).toBe(
      false
    )
  })

  test('offers a write tool by its own grant, whether or not she lists the table', () => {
    const admin = callerAuthorityOf('admin', [], [])
    const marc = callerAuthorityOf('member', ['payroll'], [])
    expect(
      tableToolIsOffered(app, payslips, 'delete', { authority: admin, listsTable: false })
    ).toBe(true)
    expect(tableToolIsOffered(app, payslips, 'delete', { authority: marc, listsTable: true })).toBe(
      false
    )
  })
})
