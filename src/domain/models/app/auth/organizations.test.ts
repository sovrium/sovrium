/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthSchema } from './auth'
import { AuthOrganizationsSchema } from './organizations'

const decode = Schema.decodeUnknownSync(AuthOrganizationsSchema)

describe('AuthOrganizationsSchema', () => {
  test('accepts an empty block, which takes every default', () => {
    expect(decode({})).toEqual({})
  })

  test('accepts the three ways an organisation may be opened, and no other', () => {
    for (const creation of ['staff', 'sign-up', 'members']) {
      expect(decode({ creation })).toEqual({ creation } as never)
    }
    expect(() => decode({ creation: 'anyone' })).toThrow('["creation"]')
  })

  test('accepts the describing table and the shared tables', () => {
    const block = { table: 'customers', sharedTables: ['price_book', 'withdrawal_requests'] }
    expect(decode(block)).toEqual(block)
  })

  test('refuses an empty list of shared tables, and a table named twice', () => {
    expect(() => decode({ sharedTables: [] })).toThrow('lists no table')
    expect(() => decode({ sharedTables: ['plans', 'plans'] })).toThrow('names "plans" twice')
  })

  test('auth without the block decodes to the same value, with no key added', () => {
    const auth = { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true }
    const decoded = Schema.decodeUnknownSync(AuthSchema)(auth)
    expect(decoded).toEqual(auth as never)
    expect('organizations' in decoded).toBe(false)
  })

  test('auth refuses opening at sign-up while sign-up is closed', () => {
    const auth = {
      strategies: [{ type: 'emailAndPassword' }],
      organizations: { creation: 'sign-up' },
    }
    expect(() => Schema.decodeUnknownSync(AuthSchema)(auth)).toThrow('auth.allowSignUp is not true')
    expect(
      Schema.decodeUnknownSync(AuthSchema)({ ...auth, allowSignUp: true }).organizations
    ).toEqual({ creation: 'sign-up' })
  })
})
