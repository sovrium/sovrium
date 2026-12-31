/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyMemberChanges,
  isScimRefusal,
  scimDisplayNameOf,
  scimEmailOf,
  scimMemberChanges,
  scimTokenRefusal,
  scimUserChanges,
  scimUserNameFilter,
  splitScimName,
} from './scim-service'

const joiner = {
  userName: 'Baptiste.Renard@acme.example',
  name: { givenName: 'Baptiste', familyName: 'Renard' },
  emails: [
    { value: 'b.renard@acme.test' },
    { value: 'baptiste.renard@acme.example', primary: true },
  ],
}

describe('reading a User body', () => {
  test('the email is the primary one, else the first, else the userName, lowercased', () => {
    expect(scimEmailOf(joiner)).toBe('baptiste.renard@acme.example')
    expect(scimEmailOf({ ...joiner, emails: [{ value: 'B@acme.test' }] })).toBe('b@acme.test')
    expect(scimEmailOf({ userName: 'Solo@Acme.example' })).toBe('solo@acme.example')
  })

  test('the name is formatted, else given + family, else displayName, else userName', () => {
    expect(scimDisplayNameOf(joiner)).toBe('Baptiste Renard')
    expect(scimDisplayNameOf({ userName: 'x@acme.example', displayName: 'Bap' })).toBe('Bap')
    expect(scimDisplayNameOf({ userName: 'x@acme.example' })).toBe('x@acme.example')
  })

  test('a stored name splits at its first space', () => {
    expect(splitScimName('Baptiste Renard-Ollier')).toEqual({
      givenName: 'Baptiste',
      familyName: 'Renard-Ollier',
    })
    expect(splitScimName('Cher')).toEqual({ givenName: 'Cher' })
  })
})

describe('scimUserChanges', () => {
  test('reads active and name operations, case-insensitively', () => {
    expect(scimUserChanges([{ op: 'Replace', path: 'active', value: 'False' }])).toEqual({
      active: false,
    })
    expect(
      scimUserChanges([
        {
          op: 'replace',
          path: 'name',
          value: { givenName: 'Baptiste', familyName: 'Renard-Ollier' },
        },
      ])
    ).toEqual({ name: 'Baptiste Renard-Ollier' })
  })

  test('reads attributes from a path-less value, as Entra ID sends them', () => {
    expect(
      scimUserChanges([{ op: 'replace', value: { active: true, displayName: 'Bap' } }])
    ).toEqual({
      active: true,
      name: 'Bap',
    })
  })

  test('ignores a role or an email, so SCIM can neither grant admin nor repoint an account', () => {
    expect(
      scimUserChanges([
        { op: 'add', path: 'roles', value: [{ value: 'admin' }] },
        { op: 'replace', path: 'emails', value: [{ value: 'attacker@evil.example' }] },
        {
          op: 'replace',
          value: { roles: [{ value: 'admin' }], userName: 'attacker@evil.example' },
        },
      ])
    ).toEqual({})
  })

  test('refuses a non-boolean active and an unknown operation', () => {
    expect(isScimRefusal(scimUserChanges([{ op: 'replace', path: 'active', value: 3 }]))).toBe(true)
    expect(isScimRefusal(scimUserChanges([{ op: 'move', path: 'active', value: true }]))).toBe(true)
  })
})

describe('scimMemberChanges', () => {
  test('adds, removes by filter, and replaces members', () => {
    const add = scimMemberChanges([{ op: 'add', path: 'members', value: [{ value: 'u1' }] }])
    expect(add).toEqual({ add: ['u1'], remove: [] })
    const remove = scimMemberChanges([{ op: 'remove', path: 'members[value eq "u1"]' }])
    expect(remove).toEqual({ add: [], remove: ['u1'] })
    const replace = scimMemberChanges([
      { op: 'replace', path: 'members', value: [{ value: 'u2' }] },
    ])
    expect(replace).toEqual({ add: [], remove: [], replace: ['u2'] })
  })

  test('applies changes to the current members, keeping them unique', () => {
    expect(applyMemberChanges(['u1'], { add: ['u2', 'u1'], remove: [] })).toEqual(['u1', 'u2'])
    expect(applyMemberChanges(['u1', 'u2'], { add: [], remove: ['u1'] })).toEqual(['u2'])
    expect(applyMemberChanges(['u1'], { add: [], remove: [], replace: ['u3'] })).toEqual(['u3'])
  })

  test('refuses a path other than members', () => {
    expect(isScimRefusal(scimMemberChanges([{ op: 'add', path: 'owners', value: [] }]))).toBe(true)
  })
})

describe('scimUserNameFilter', () => {
  test('reads userName eq, and refuses any other filter', () => {
    expect(scimUserNameFilter('userName eq "Baptiste.Renard@acme.example"')).toBe(
      'baptiste.renard@acme.example'
    )
    expect(scimUserNameFilter(undefined)).toBeUndefined()
    expect(isScimRefusal(scimUserNameFilter('emails co "acme"'))).toBe(true)
  })

  test('refuses a compared value longer than 256 characters, naming the limit', () => {
    const atBound = `${'a'.repeat(243)}@acme.example`
    expect(scimUserNameFilter(`userName eq "${atBound}"`)).toBe(atBound)
    const refused = scimUserNameFilter(`userName eq "${atBound}x"`)
    expect(isScimRefusal(refused)).toBe(true)
    expect(isScimRefusal(refused) ? refused.detail : '').toContain('256')
  })
})

describe('scimTokenRefusal', () => {
  test('refuses a short token by naming its variable, never its value', () => {
    const refusal = scimTokenRefusal('$env.SCIM_TOKEN', 'acme-scim-2026-okta-01')
    expect(refusal).toContain('SCIM_TOKEN must be at least 32 characters')
    expect(refusal).not.toContain('acme-scim')
  })

  test('accepts 32 characters and leaves an empty token to the required check', () => {
    expect(scimTokenRefusal('$env.SCIM_TOKEN', 'x'.repeat(32))).toBeUndefined()
    expect(scimTokenRefusal('$env.SCIM_TOKEN', '')).toBeUndefined()
  })
})
