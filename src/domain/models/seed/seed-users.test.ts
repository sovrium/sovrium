/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SeedUsersFileSchema, findDuplicateAccountEmails, isSeedUsersFile } from './seed-users'

const decode = Schema.decodeUnknownResult(SeedUsersFileSchema)

describe('SeedUsersFileSchema', () => {
  test('decodes accounts with and without a password', () => {
    const result = decode({
      users: [
        {
          email: 'ines@northwind.example',
          name: 'Inès Moreau',
          role: 'admin',
          password: 'x-12345678',
        },
        { email: 'ahmed@northwind.example', name: 'Ahmed Benali', role: 'member' },
      ],
    })
    expect(result._tag).toBe('Success')
  })

  test('refuses an account with no role', () => {
    expect(decode({ users: [{ email: 'a@b.example', name: 'A' }] })._tag).toBe('Failure')
  })

  test('refuses an empty email', () => {
    expect(decode({ users: [{ email: '', name: 'A', role: 'member' }] })._tag).toBe('Failure')
  })

  test('decodes an invited account, with or without the account it is from', () => {
    const result = decode({
      users: [
        { email: 'ines@northwind.example', name: 'Inès Moreau', role: 'admin' },
        {
          email: 'chloe@northwind.example',
          name: 'Chloé Martin',
          role: 'member',
          invited: true,
          invitedBy: 'ines@northwind.example',
        },
        { email: 'noah@northwind.example', name: 'Noah Girard', role: 'member', invited: true },
      ],
    })
    expect(result._tag).toBe('Success')
  })

  test('refuses an invited account that carries a password', () => {
    const result = decode({
      users: [
        {
          email: 'chloe@northwind.example',
          name: 'Chloé Martin',
          role: 'member',
          invited: true,
          password: 'Correct-Horse-Battery-42',
        },
      ],
    })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('takes no password')
  })

  test('refuses invitedBy on an account that is not invited', () => {
    const result = decode({
      users: [
        {
          email: 'chloe@northwind.example',
          name: 'Chloé Martin',
          role: 'member',
          invitedBy: 'ines@northwind.example',
        },
      ],
    })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('is not invited')
  })

  test('refuses an empty invitedBy', () => {
    const result = decode({
      users: [
        {
          email: 'chloe@northwind.example',
          name: 'C',
          role: 'member',
          invited: true,
          invitedBy: '',
        },
      ],
    })
    expect(result._tag).toBe('Failure')
  })
})

describe('SeedUsersFileSchema unclaimed accounts', () => {
  const marc = { email: 'marc@northwind.example', name: 'Marc Dubois', role: 'member' }

  test('decodes an unclaimed account with no password', () => {
    const result = decode({ users: [{ ...marc, unclaimed: true }] })
    expect(result._tag).toBe('Success')
  })

  test('refuses an unclaimed account that carries a password', () => {
    const result = decode({
      users: [{ ...marc, unclaimed: true, password: 'Correct-Horse-Battery-42' }],
    })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('is unclaimed')
  })

  test('refuses an account that is both unclaimed and invited', () => {
    const result = decode({ users: [{ ...marc, unclaimed: true, invited: true }] })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain(
      'both unclaimed and invited'
    )
  })
})

describe('SeedUsersFileSchema grants', () => {
  const nadia = { email: 'nadia@quayside.example', name: 'Nadia Benali', role: 'member' }

  test('decodes an account with grants over records of a scope table', () => {
    const result = decode({
      users: [
        {
          ...nadia,
          grants: [
            {
              table: 'projects',
              records: ['@projects.harbour-refit', '@projects.quay-lighting'],
              role: 'client',
            },
          ],
        },
      ],
    })
    expect(result._tag).toBe('Success')
  })

  test('refuses a grant naming no record', () => {
    const result = decode({
      users: [{ ...nadia, grants: [{ table: 'projects', records: [], role: 'client' }] }],
    })
    expect(result._tag).toBe('Failure')
  })

  test('refuses a grant whose record is a reference into another table', () => {
    const result = decode({
      users: [
        {
          ...nadia,
          grants: [{ table: 'projects', records: ['@clients.quayside'], role: 'client' }],
        },
      ],
    })
    expect(result._tag).toBe('Failure')
    expect(String(result._tag === 'Failure' ? result.failure : '')).toContain('@clients.quayside')
  })

  test('refuses a grant whose record is a bare id rather than a reference', () => {
    const result = decode({
      users: [{ ...nadia, grants: [{ table: 'projects', records: ['p1'], role: 'client' }] }],
    })
    expect(result._tag).toBe('Failure')
  })

  test('refuses a grant with no role', () => {
    const result = decode({
      users: [{ ...nadia, grants: [{ table: 'projects', records: ['@projects.harbour-refit'] }] }],
    })
    expect(result._tag).toBe('Failure')
  })
})

describe('isSeedUsersFile', () => {
  test('a users: list with no records: is an accounts file', () => {
    expect(isSeedUsersFile({ users: [] })).toBe(true)
  })

  test('a table file named users keeps its records: shape', () => {
    expect(isSeedUsersFile({ records: [] })).toBe(false)
    expect(isSeedUsersFile({ users: [], records: [] })).toBe(false)
  })

  test('non-objects are never accounts files', () => {
    expect(isSeedUsersFile(undefined)).toBe(false)
    expect(isSeedUsersFile([])).toBe(false)
    expect(isSeedUsersFile('users')).toBe(false)
  })
})

describe('findDuplicateAccountEmails', () => {
  test('matches emails case-insensitively', () => {
    expect(
      findDuplicateAccountEmails([
        { email: 'Ines@Northwind.example', name: 'A', role: 'admin' },
        { email: 'ines@northwind.example', name: 'B', role: 'member' },
        { email: 'lea@northwind.example', name: 'C', role: 'member' },
      ])
    ).toEqual(['ines@northwind.example'])
  })
})
