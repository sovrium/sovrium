/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateFormAccess,
  evaluateFormDoor,
  toFormAccessSession,
  type FormAccessSession,
  emailDomainAdmits,
  placementGateOf,
} from './form-access-flow'

const member: FormAccessSession = { userId: 'u1', role: 'member' }
const partner: FormAccessSession = { userId: 'u2', role: 'partner' }
const grouped: FormAccessSession = { userId: 'u3', role: 'member', groups: ['marketing'] }

describe('evaluateFormAccess', () => {
  test('undefined require allows everyone', () => {
    expect(evaluateFormAccess(undefined, undefined)).toEqual({ kind: 'allow' })
  })

  test("'all' allows anonymous", () => {
    expect(evaluateFormAccess('all', undefined)).toEqual({ kind: 'allow' })
  })

  test("'authenticated' denies anonymous with unauthorized (401 intent)", () => {
    expect(evaluateFormAccess('authenticated', undefined)).toEqual({
      kind: 'unauthorized',
      require: 'authenticated',
    })
  })

  test("'authenticated' allows any logged-in session", () => {
    expect(evaluateFormAccess('authenticated', member)).toEqual({ kind: 'allow' })
  })

  test('role array denies anonymous with not-found (anti-enumeration)', () => {
    expect(evaluateFormAccess(['partner'], undefined)).toEqual({ kind: 'not-found' })
  })

  test('role array denies non-matching role with not-found', () => {
    expect(evaluateFormAccess(['partner'], member)).toEqual({ kind: 'not-found' })
  })

  test('role array allows matching role', () => {
    expect(evaluateFormAccess(['partner'], partner)).toEqual({ kind: 'allow' })
  })

  test('role array allows one of several roles', () => {
    expect(evaluateFormAccess(['admin', 'partner'], partner)).toEqual({ kind: 'allow' })
  })

  test('group reference allows a member of the group', () => {
    expect(evaluateFormAccess(['group:marketing'], grouped)).toEqual({ kind: 'allow' })
  })

  test('group reference denies a non-member with not-found', () => {
    expect(evaluateFormAccess(['group:sales'], grouped)).toEqual({ kind: 'not-found' })
  })

  test('group reference denies a session with no groups', () => {
    expect(evaluateFormAccess(['group:marketing'], member)).toEqual({ kind: 'not-found' })
  })
})

describe('evaluateFormAccess — the admin-equivalent role', () => {
  const app = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'dispatcher', level: 40 },
      ],
    },
  }
  const engineer = toFormAccessSession({ userId: 'e1', role: 'engineer' }, app)
  const dispatcher = toFormAccessSession({ userId: 'd1', role: 'dispatcher' }, app)

  test('toFormAccessSession marks the app top role admin-equivalent', () => {
    expect(engineer.adminEquivalent).toBe(true)
    expect(dispatcher.adminEquivalent).toBe(false)
  })

  test('toFormAccessSession keeps groups and marks the built-in admin', () => {
    expect(toFormAccessSession({ userId: 'a', role: 'admin', groups: ['ops'] }, {})).toEqual({
      userId: 'a',
      role: 'admin',
      groups: ['ops'],
      adminEquivalent: true,
    })
  })

  test("require: ['admin'] admits the app's admin-equivalent role", () => {
    expect(evaluateFormAccess(['admin'], engineer)).toEqual({ kind: 'allow' })
  })

  test("require: ['admin'] keeps a lower custom role out with not-found", () => {
    expect(evaluateFormAccess(['admin'], dispatcher)).toEqual({ kind: 'not-found' })
  })

  test('a list not naming admin stays closed to the admin-equivalent role', () => {
    expect(evaluateFormAccess(['editor'], engineer)).toEqual({ kind: 'not-found' })
  })
})

describe('evaluateFormDoor', () => {
  test('a form with a password is locked until it is unlocked, whoever asks', () => {
    const access = { require: 'all' as const, password: '$env.SURVEY_PASSWORD' }
    expect(evaluateFormDoor(access, undefined)).toEqual({ kind: 'locked' })
    expect(evaluateFormDoor(access, member)).toEqual({ kind: 'locked' })
    expect(evaluateFormDoor(access, undefined, true)).toEqual({ kind: 'allow' })
  })

  test('once unlocked, the role gate still decides', () => {
    const access = { require: ['partner'] as const, password: '$env.P' }
    expect(evaluateFormDoor(access as never, member, true)).toEqual({ kind: 'not-found' })
  })

  test('a caller the role gate refuses is never shown the prompt', () => {
    const access = { require: ['partner'] as const, password: '$env.P' }
    expect(evaluateFormDoor(access as never, member)).toEqual({ kind: 'not-found' })
  })

  test('without a password the door is the role gate alone', () => {
    expect(evaluateFormDoor(undefined, undefined)).toEqual({ kind: 'allow' })
    expect(evaluateFormDoor({ require: 'authenticated' }, undefined).kind).toBe('unauthorized')
  })
})

describe('email domains', () => {
  test('emailDomainAdmits matches the part after the @ exactly, in any letter case', () => {
    expect(emailDomainAdmits(['atelier-marceau.example'], 'Ines@Atelier-Marceau.EXAMPLE')).toBe(
      true
    )
    expect(
      emailDomainAdmits(['atelier-marceau.example'], 'lea@paris.atelier-marceau.example')
    ).toBe(false)
    expect(emailDomainAdmits(['atelier-marceau.example'], 'paul@other.example')).toBe(false)
    expect(emailDomainAdmits(['atelier-marceau.example'], undefined)).toBe(false)
  })

  test('evaluateFormDoor answers an account outside the domains, or unconfirmed, as not found', () => {
    const access = { require: 'authenticated' as const, emailDomains: ['atelier-marceau.example'] }
    const member = { userId: 'u1', role: 'member' }
    expect(
      evaluateFormDoor(access, { ...member, confirmedEmail: 'ines@atelier-marceau.example' })
    ).toEqual({ kind: 'allow' })
    expect(evaluateFormDoor(access, member)).toEqual({ kind: 'not-found' })
    expect(evaluateFormDoor(access, { ...member, confirmedEmail: 'p@other.example' })).toEqual({
      kind: 'not-found',
    })
    expect(evaluateFormDoor(access, undefined)).toEqual({
      kind: 'unauthorized',
      require: 'authenticated',
    })
  })

  test('placementGateOf leaves the domains out', () => {
    expect(placementGateOf({ require: 'authenticated', emailDomains: ['a.fr'] })).toEqual({
      require: 'authenticated',
    })
    expect(placementGateOf(undefined)).toBeUndefined()
  })
})
