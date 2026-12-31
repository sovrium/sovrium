/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readPasswordLengthRefusal,
  declaredReadPasswords,
  readPasswordAdmits,
  readPasswordExports,
  readPasswordOfTable,
} from './read-password-grant-service'

const members = {
  name: 'members',
  permissions: { read: ['admin'], readPassword: '$env.MEMBERS_PASSWORD' },
}
const minutes = {
  name: 'minutes',
  permissions: { readPassword: '$env.MEMBERS_PASSWORD', export: ['admin'] },
}
const archive = { name: 'archive', permissions: { inherit: 'members' } }
const ownPassword = {
  name: 'notes',
  permissions: { inherit: 'members', readPassword: '$env.NOTES_PASSWORD' },
}
const broken = { name: 'broken', permissions: { inherit: 'missing', readPassword: '$env.X' } }
const tables = [members, minutes, archive, ownPassword, broken]

const unlocked = new Set(['$env.MEMBERS_PASSWORD'])
const visitor = { signedOut: true, unlockedReadPasswords: unlocked }

describe('readPasswordOfTable', () => {
  test("reads a table's own password, and never a parent's through inherit", () => {
    expect(readPasswordOfTable(members, tables)).toBe('$env.MEMBERS_PASSWORD')
    expect(readPasswordOfTable(archive, tables)).toBeUndefined()
    expect(readPasswordOfTable(ownPassword, tables)).toBe('$env.NOTES_PASSWORD')
  })

  test('resolves to none on a broken inheritance chain, or with no permissions', () => {
    expect(readPasswordOfTable(broken, tables)).toBeUndefined()
    expect(readPasswordOfTable({ name: 'bare' }, tables)).toBeUndefined()
  })
})

describe('readPasswordAdmits', () => {
  test('admits a signed-out visitor who unlocked the same password', () => {
    expect(readPasswordAdmits(members, visitor, tables)).toBe(true)
  })

  test('refuses without an unlock, with another one, or for a signed-in caller', () => {
    expect(readPasswordAdmits(members, { signedOut: true }, tables)).toBe(false)
    expect(
      readPasswordAdmits(
        members,
        { signedOut: true, unlockedReadPasswords: new Set(['$env.OTHER']) },
        tables
      )
    ).toBe(false)
    expect(readPasswordAdmits(members, { ...visitor, signedOut: false }, tables)).toBe(false)
    expect(readPasswordAdmits(archive, visitor, tables)).toBe(false)
  })
})

describe('readPasswordExports', () => {
  test('lets her export where the table declares no export audience of its own', () => {
    expect(readPasswordExports(members, visitor, tables)).toBe(true)
    expect(readPasswordExports(minutes, visitor, tables)).toBe(false)
    expect(readPasswordExports(members, { signedOut: true }, tables)).toBe(false)
  })
})

describe('declaredReadPasswords', () => {
  test('lists each password the tables name once', () => {
    expect([...declaredReadPasswords(tables)].toSorted()).toEqual([
      '$env.MEMBERS_PASSWORD',
      '$env.NOTES_PASSWORD',
    ])
    expect(declaredReadPasswords(undefined).size).toBe(0)
  })
})

describe('readPasswordLengthRefusal', () => {
  const club = {
    env: [{ key: 'MEMBERS_PASSWORD' }],
    tables: [{ name: 'members', permissions: { readPassword: '$env.MEMBERS_PASSWORD' } }],
  }

  test('refuses a value under 12 characters, naming the variable and the table, never the value', () => {
    const refusal = readPasswordLengthRefusal(club, { MEMBERS_PASSWORD: 'oar-and-cox' })
    expect(refusal).toBe(
      'MEMBERS_PASSWORD holds fewer than 12 characters, and as the readPassword of table "members" it opens every record of it and its download: give it at least 12 characters.'
    )
    expect(refusal).not.toContain('oar-and-cox')
  })

  test('accepts 12 characters, and leaves an unset variable to the required-env check', () => {
    expect(readPasswordLengthRefusal(club, { MEMBERS_PASSWORD: 'harbour-lant' })).toBeUndefined()
    expect(readPasswordLengthRefusal(club, {})).toBeUndefined()
    expect(readPasswordLengthRefusal({ tables: [] }, { MEMBERS_PASSWORD: 'x' })).toBeUndefined()
  })
})
