/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  candidateFieldsOf,
  candidateRolesOf,
  isCandidateAccount,
  newlyNamedAccounts,
} from './user-field-candidates-service'

describe('candidateRolesOf', () => {
  test('reads the roles a user field names, each once', () => {
    const field = {
      name: 'lead',
      type: 'user',
      candidates: { roles: ['admin', 'engineer', 'admin'] },
    }
    expect(candidateRolesOf(field)).toEqual(['admin', 'engineer'])
  })

  test('a user field without candidates, or another field, names none', () => {
    expect(candidateRolesOf({ name: 'contact', type: 'user' })).toBeUndefined()
    expect(
      candidateRolesOf({
        name: 'title',
        type: 'single-line-text',
        candidates: { roles: ['admin'] },
      })
    ).toBeUndefined()
    expect(
      candidateRolesOf({ name: 'lead', type: 'user', candidates: { roles: [] } })
    ).toBeUndefined()
    expect(candidateRolesOf(undefined)).toBeUndefined()
  })
})

describe('candidateFieldsOf', () => {
  test('keeps only the user fields naming candidates', () => {
    const fields = [
      { name: 'title', type: 'single-line-text' },
      { name: 'lead', type: 'user', candidates: { roles: ['engineer'] } },
      { name: 'contact', type: 'user' },
    ]
    expect(candidateFieldsOf(fields)).toEqual([{ name: 'lead', roles: ['engineer'] }])
    expect(candidateFieldsOf(undefined)).toEqual([])
  })
})

describe('newlyNamedAccounts', () => {
  test('one account: the same id is not new, another is', () => {
    expect(newlyNamedAccounts('u1', 'u1')).toEqual([])
    expect(newlyNamedAccounts('u2', 'u1')).toEqual(['u2'])
    expect(newlyNamedAccounts('u2', undefined)).toEqual(['u2'])
  })

  test('a list: only the ids the held list lacks are new, whatever its stored shape', () => {
    expect(newlyNamedAccounts(['u1', 'u3'], ['u1', 'u2'])).toEqual(['u3'])
    expect(newlyNamedAccounts(['u1', 'u2'], '["u2","u1"]')).toEqual([])
  })

  test('a blank names no one', () => {
    expect(newlyNamedAccounts(null, 'u1')).toEqual([])
    expect(newlyNamedAccounts('', undefined)).toEqual([])
    expect(newlyNamedAccounts([], ['u1'])).toEqual([])
  })
})

describe('isCandidateAccount', () => {
  const roles = ['admin', 'engineer']

  test('an active account holding a listed role is a candidate', () => {
    expect(isCandidateAccount(roles, { role: 'engineer', active: true })).toBe(true)
  })

  test('another role, no role, a banned account or no account is not', () => {
    expect(isCandidateAccount(roles, { role: 'client', active: true })).toBe(false)
    expect(isCandidateAccount(roles, { role: undefined, active: true })).toBe(false)
    expect(isCandidateAccount(roles, { role: 'engineer', active: false })).toBe(false)
    expect(isCandidateAccount(roles, undefined)).toBe(false)
  })
})
