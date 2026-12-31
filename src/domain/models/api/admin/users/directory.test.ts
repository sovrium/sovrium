/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  adminDirectoryUserSchema,
  adminUsersDirectoryQuerySchema,
  adminUsersDirectoryResponseSchema,
} from './directory'

const validRow = {
  id: 'user-1',
  email: 'engineer@example.com',
  name: 'Ada Okonkwo',
  role: 'engineer',
  roleLabel: 'Engineer',
  banned: false,
  self: false,
  createdAt: '2026-10-01T09:00:00.000Z',
  lastSignInAt: '2026-10-20T08:00:00.000Z',
  activeSessionCount: 1,
  twoFactorEnabled: false,
  signInMethods: ['credential'],
  groups: ['facilitation'],
  groupLabels: ['Facilitation'],
}

const validResponse = {
  users: [
    validRow,
    {
      id: 'user-2',
      email: 'customer@example.com',
      name: 'Bjorn Lindqvist',
      role: 'customer-member',
      roleLabel: 'Customer member',
      banned: true,
      self: false,
      createdAt: '2026-10-02T09:00:00.000Z',
      lastSignInAt: null,
      activeSessionCount: 0,
      twoFactorEnabled: false,
      signInMethods: [],
      groups: [],
      groupLabels: [],
    },
  ],
  total: 2,
  sortKeys: ['id', 'email', 'name', 'role', 'banned'],
}

describe('adminDirectoryUserSchema', () => {
  test('accepts a well-formed directory row', () => {
    const parsed = decodeOrThrow(adminDirectoryUserSchema)(validRow)
    expect(parsed.id).toBe('user-1')
    expect(parsed.email).toBe('engineer@example.com')
    expect(parsed.name).toBe('Ada Okonkwo')
    expect(parsed.role).toBe('engineer')
    expect(parsed.banned).toBe(false)
  })

  test('accepts an empty name (a nameless account is coalesced, not omitted)', () => {
    // The key must always be present: an ABSENT `name` would make "this account
    // has no name" indistinguishable from "this build does not send names", and
    // the directory search matches on the field.
    const parsed = decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, name: '' })
    expect(parsed.name).toBe('')
  })

  test('carries the account groups, and accepts a row whose memberships could not be read', () => {
    expect(decodeOrThrow(adminDirectoryUserSchema)(validRow).groups).toEqual(['facilitation'])
    const { groups: _groups, groupLabels: _groupLabels, ...rowWithoutGroups } = validRow
    expect(decodeOrThrow(adminDirectoryUserSchema)(rowWithoutGroups).groups).toBeUndefined()
    expect(() =>
      decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, groups: undefined })
    ).toThrow()
  })

  test('carries the readable names the console shows for the role and each group', () => {
    const parsed = decodeOrThrow(adminDirectoryUserSchema)(validRow)
    expect(parsed.roleLabel).toBe('Engineer')
    expect(parsed.groupLabels).toEqual(['Facilitation'])
  })

  test('requires a non-empty role label', () => {
    const { roleLabel: _roleLabel, ...rowWithoutRoleLabel } = validRow
    expect(() => decodeOrThrow(adminDirectoryUserSchema)(rowWithoutRoleLabel)).toThrow()
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, roleLabel: '' })).toThrow()
  })

  test('rejects a row with no name key at all', () => {
    const { name: _name, ...rowWithoutName } = validRow
    expect(() => decodeOrThrow(adminDirectoryUserSchema)(rowWithoutName)).toThrow()
  })

  test('rejects an empty id', () => {
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, id: '' })).toThrow()
  })

  test('rejects an empty email', () => {
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, email: '' })).toThrow()
  })

  test('rejects an empty role (the handler must coalesce a null/empty role to the app default)', () => {
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, role: '' })).toThrow()
  })

  test('rejects a non-boolean banned flag', () => {
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, banned: 'yes' })).toThrow()
  })

  test('is strict — a stray credential-shaped key fails validation (anti-leak invariant)', () => {
    expect(() =>
      decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, password: 'hunter2' })
    ).toThrow()
  })
})

describe('adminUsersDirectoryResponseSchema', () => {
  test('accepts a fully-populated directory of mixed-role accounts', () => {
    const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(validResponse)
    expect(parsed.users).toHaveLength(2)
    expect(parsed.users[0]?.role).toBe('engineer')
    expect(parsed.users[1]?.banned).toBe(true)
  })

  test('accepts an empty directory (the island then renders its calm empty state)', () => {
    const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)({
      users: [],
      total: 0,
      sortKeys: ['id', 'email', 'name', 'role', 'banned'],
    })
    expect(parsed.users).toEqual([])
    expect(parsed.total).toBe(0)
  })

  test('carries a total that counts the MATCHES, not the page', () => {
    // The pager derives its range and its next-page decision from this number,
    // so a page of 25 out of 33 must say 33 — reporting the rows in hand would
    // claim "1-25 of 25" over the eight it hides.
    const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)({ ...validResponse, total: 33 })
    expect(parsed.total).toBe(33)
    expect(parsed.users).toHaveLength(2)
  })

  test('requires the total — a page with no count leaves the pager to guess', () => {
    const { total: _total, ...withoutTotal } = validResponse
    expect(() => decodeOrThrow(adminUsersDirectoryResponseSchema)(withoutTotal)).toThrow()
  })

  test('rejects a negative or fractional total', () => {
    expect(() =>
      decodeOrThrow(adminUsersDirectoryResponseSchema)({ users: [], total: -1 })
    ).toThrow()
    expect(() =>
      decodeOrThrow(adminUsersDirectoryResponseSchema)({ users: [], total: 1.5 })
    ).toThrow()
  })

  test('is strict — a stray top-level key cannot smuggle data past the boundary', () => {
    expect(() =>
      decodeOrThrow(adminUsersDirectoryResponseSchema)({
        ...validResponse,
        passwordHash: 'hunter2',
      })
    ).toThrow()
  })

  test('rejects a response whose row is missing the required banned flag', () => {
    const { banned: _banned, ...rowWithoutBanned } = validRow
    expect(() =>
      decodeOrThrow(adminUsersDirectoryResponseSchema)({ users: [rowWithoutBanned], total: 1 })
    ).toThrow()
  })
})

describe('adminUsersDirectoryQuerySchema', () => {
  test('defaults to the first page at the size the grid declares', () => {
    // The pager's arithmetic is computed from the declared page size, so an
    // endpoint defaulting to some other number makes the range it prints wrong.
    const parsed = decodeOrThrow(adminUsersDirectoryQuerySchema)({})
    expect(parsed.page).toBe(1)
    expect(parsed.limit).toBe(25)
    expect(parsed.sort).toBeUndefined()
    expect(parsed.order).toBe('asc')
  })

  test('takes a role and a status, and refuses a status that is neither word', () => {
    const parsed = decodeOrThrow(adminUsersDirectoryQuerySchema)({
      role: 'member',
      status: 'banned',
    })
    expect(parsed.role).toBe('member')
    expect(parsed.status).toBe('banned')
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ status: 'suspended' })).toThrow()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ role: '' })).toThrow()
  })

  test('coerces the numeric knobs, which arrive as query strings', () => {
    const parsed = decodeOrThrow(adminUsersDirectoryQuerySchema)({ page: '3', limit: '10' })
    expect(parsed.page).toBe(3)
    expect(parsed.limit).toBe(10)
  })

  test('refuses a page or limit that cannot name a page', () => {
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ page: '0' })).toThrow()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ page: '-1' })).toThrow()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ limit: '0' })).toThrow()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ limit: '1.5' })).toThrow()
  })

  test('caps the page size, so one request cannot ask for the whole table', () => {
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ limit: '201' })).toThrow()
    expect(decodeOrThrow(adminUsersDirectoryQuerySchema)({ limit: '200' }).limit).toBe(200)
  })

  test('accepts the columns the directory renders, and refuses the rest', () => {
    // Refusing is the point: accepting a key it cannot serve would answer 200
    // with rows in scan order under a header painting a sort arrow.
    for (const field of ['id', 'email', 'name', 'role', 'banned']) {
      expect(decodeOrThrow(adminUsersDirectoryQuerySchema)({ sort: field }).sort).toBe(
        field as never
      )
    }
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ sort: 'password' })).toThrow()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ order: 'sideways' })).toThrow()
  })
})

describe('the directory and its reader — self and consoleAccess', () => {
  test('a row says whether it is the reader’s own account', () => {
    expect(decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, self: true }).self).toBe(true)
    expect(decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, self: false }).self).toBe(false)
  })

  test('every row says it: a row without `self` is refused', () => {
    const { self: _self, ...rowWithoutSelf } = validRow
    expect(() => decodeOrThrow(adminDirectoryUserSchema)(rowWithoutSelf)).toThrow()
  })

  test('the reader’s own row carries the caption, and another row may omit it', () => {
    const own = decodeOrThrow(adminDirectoryUserSchema)({
      ...validRow,
      self: true,
      selfLabel: 'You',
    })
    expect(own.selfLabel).toBe('You')
    expect(
      decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, self: false }).selfLabel
    ).toBeUndefined()
    expect(() => decodeOrThrow(adminDirectoryUserSchema)({ ...validRow, selfLabel: '' })).toThrow()
  })

  test('filters on console access by yes or no, and refuses any other word', () => {
    expect(
      decodeOrThrow(adminUsersDirectoryQuerySchema)({ consoleAccess: 'yes' }).consoleAccess
    ).toBe('yes')
    expect(
      decodeOrThrow(adminUsersDirectoryQuerySchema)({ consoleAccess: 'no' }).consoleAccess
    ).toBe('no')
    expect(decodeOrThrow(adminUsersDirectoryQuerySchema)({}).consoleAccess).toBeUndefined()
    expect(() => decodeOrThrow(adminUsersDirectoryQuerySchema)({ consoleAccess: 'true' })).toThrow()
  })
})
