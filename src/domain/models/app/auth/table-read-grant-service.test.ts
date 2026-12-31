/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  judgeTableExportGrant,
  judgeTableReadGrant,
  judgeVisitorTableReadGrant,
  NOT_FOUND_VERDICT,
} from './table-read-grant-service'
import type { TableGateScope } from './permission-evaluator-service'

const board = { name: 'board', permissions: { read: 'all' as const } }
const notes = { name: 'notes', permissions: { read: 'authenticated' as const } }
const staff = { name: 'staff', permissions: { read: ['member'] } }
const bare = { name: 'bare' }
const pinned = { name: 'pinned', permissions: { inherit: 'board' } }
const orphan = { name: 'orphan', permissions: { inherit: 'missing' } }
const tables = [board, notes, staff, bare, pinned, orphan]
const withAuth = { auth: {}, tables } as unknown as TableGateScope

const signedIn = (...effectiveRoles: string[]) => ({ effectiveRoles, signedOut: false })
const signedOut = { effectiveRoles: [''], signedOut: true }

describe('judgeTableReadGrant', () => {
  test('admits a granted role with no row rule, and answers NotFound otherwise', () => {
    expect(judgeTableReadGrant(staff, signedIn('member'), withAuth)).toEqual({
      _tag: 'Allowed',
      rowRule: 'no-rlp',
    })
    expect(judgeTableReadGrant(staff, signedIn('viewer'), withAuth)).toEqual(NOT_FOUND_VERDICT)
  })

  test('admits a role through any of its effective roles, a group included', () => {
    const grouped = { name: 'g', permissions: { read: ['group:ops'] } }
    expect(judgeTableReadGrant(grouped, signedIn('viewer', 'group:ops'), withAuth)._tag).toBe(
      'Allowed'
    )
  })

  test('opens to a signed-out visitor only a table whose resolved read is all', () => {
    expect(judgeTableReadGrant(board, signedOut, withAuth)._tag).toBe('Allowed')
    expect(judgeTableReadGrant(pinned, signedOut, withAuth)._tag).toBe('Allowed')
    expect(judgeTableReadGrant(notes, signedOut, withAuth)._tag).toBe('NotFound')
    expect(judgeTableReadGrant(bare, signedOut, withAuth)._tag).toBe('NotFound')
    expect(judgeTableReadGrant(orphan, signedOut, withAuth)._tag).toBe('NotFound')
  })

  test('never admits an undeclared table to a signed-out visitor', () => {
    expect(judgeTableReadGrant(undefined, signedOut, withAuth)._tag).toBe('NotFound')
  })
})

describe('judgeTableReadGrant — a table readPassword', () => {
  const members = {
    name: 'members',
    permissions: { read: ['admin'], readPassword: '$env.MEMBERS_PASSWORD' },
  }
  const club = { auth: {}, tables: [members] } as unknown as TableGateScope
  const unlocked = new Set(['$env.MEMBERS_PASSWORD'])

  test('admits a signed-out visitor carrying the unlock of the same password', () => {
    expect(
      judgeTableReadGrant(members, { ...signedOut, unlockedReadPasswords: unlocked }, club)._tag
    ).toBe('Allowed')
  })

  test('refuses her without it, or with another password unlocked', () => {
    expect(judgeTableReadGrant(members, signedOut, club)).toEqual(NOT_FOUND_VERDICT)
    const other = new Set(['$env.PRESS_KIT_PASSWORD'])
    expect(
      judgeTableReadGrant(members, { ...signedOut, unlockedReadPasswords: other }, club)
    ).toEqual(NOT_FOUND_VERDICT)
  })

  test('never counts an unlock for a signed-in caller, whose roles alone decide', () => {
    const asMember = { ...signedIn('member'), unlockedReadPasswords: unlocked }
    expect(judgeTableReadGrant(members, asMember, club)).toEqual(NOT_FOUND_VERDICT)
    expect(judgeTableReadGrant(members, signedIn('admin'), club)._tag).toBe('Allowed')
  })
})

describe('judgeVisitorTableReadGrant — an app with no sign-in', () => {
  const members = { name: 'members', permissions: { readPassword: '$env.MEMBERS_PASSWORD' } }
  const site = { tables: [board, members] } as unknown as TableGateScope
  const unlocked = new Set(['$env.MEMBERS_PASSWORD'])

  test('opens a table whose read is all, and a password table only with its unlock', () => {
    expect(judgeVisitorTableReadGrant(board, undefined, site)._tag).toBe('Allowed')
    expect(judgeVisitorTableReadGrant(members, undefined, site)).toEqual(NOT_FOUND_VERDICT)
    expect(judgeVisitorTableReadGrant(members, unlocked, site)._tag).toBe('Allowed')
  })
})

describe('judgeTableExportGrant', () => {
  const members = {
    name: 'members',
    permissions: { read: ['admin', 'member'], export: ['admin'], readPassword: '$env.PW' },
  }
  const open = { name: 'open', permissions: { read: ['admin'], readPassword: '$env.PW' } }
  const club = { auth: {}, tables: [members, open] } as unknown as TableGateScope
  const unlocked = new Set(['$env.PW'])

  test('needs the read verdict, then a role the export rule names', () => {
    expect(judgeTableExportGrant(members, signedIn('admin'), club)._tag).toBe('Allowed')
    expect(judgeTableExportGrant(members, signedIn('member'), club)).toEqual(NOT_FOUND_VERDICT)
  })

  test('lets the unlocked visitor export only a table declaring no export rule', () => {
    const visitor = { ...signedOut, unlockedReadPasswords: unlocked }
    expect(judgeTableExportGrant(open, visitor, club)._tag).toBe('Allowed')
    expect(judgeTableExportGrant(members, visitor, club)).toEqual(NOT_FOUND_VERDICT)
  })

  test('never counts an unlock for a signed-in account', () => {
    const asViewer = { ...signedIn('viewer'), unlockedReadPasswords: unlocked }
    expect(judgeTableExportGrant(open, asViewer, club)).toEqual(NOT_FOUND_VERDICT)
  })
})
