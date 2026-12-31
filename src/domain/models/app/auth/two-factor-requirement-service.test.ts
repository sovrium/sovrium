/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  disableRefused,
  isEnrolPagePath,
  mustEnrol,
  requirementCovers,
  storedRoleNames,
  twoFactorRequirementOf,
} from './two-factor-requirement-service'

const everyone = { twoFactor: { required: { enrolPage: '/security' } } }
const admins = { twoFactor: { required: { enrolPage: '/security', roles: ['admin'] } } }

describe('twoFactorRequirementOf', () => {
  test('reads the requirement off the object form only', () => {
    expect(twoFactorRequirementOf(everyone)).toEqual({ enrolPage: '/security' })
    expect(twoFactorRequirementOf({ twoFactor: true })).toBeUndefined()
    expect(twoFactorRequirementOf({ twoFactor: { issuer: 'A' } })).toBeUndefined()
    expect(twoFactorRequirementOf(undefined)).toBeUndefined()
  })
})

describe('requirementCovers', () => {
  test('covers every account when roles is omitted, a role-less one included', () => {
    expect(requirementCovers({ enrolPage: '/s' }, 'member')).toBe(true)
    expect(requirementCovers({ enrolPage: '/s' }, undefined)).toBe(true)
  })

  test('covers only the listed roles, any of a comma-separated set', () => {
    const requirement = { enrolPage: '/s', roles: ['admin'] }
    expect(requirementCovers(requirement, 'admin')).toBe(true)
    expect(requirementCovers(requirement, 'member,admin')).toBe(true)
    expect(requirementCovers(requirement, 'member')).toBe(false)
    expect(requirementCovers(requirement, null)).toBe(false)
  })

  test('splits a stored role on commas', () => {
    expect(storedRoleNames(' admin , member ')).toEqual(['admin', 'member'])
    expect(storedRoleNames('')).toEqual([])
  })
})

describe('mustEnrol', () => {
  test('holds an account in scope without a confirmed second factor', () => {
    expect(mustEnrol(everyone, { role: 'member', twoFactorEnabled: false })).toBe(true)
    expect(mustEnrol(everyone, { role: 'member', twoFactorEnabled: null })).toBe(true)
  })

  test('releases an enrolled account, one out of scope, and an app without the requirement', () => {
    expect(mustEnrol(everyone, { role: 'member', twoFactorEnabled: true })).toBe(false)
    expect(mustEnrol(admins, { role: 'member', twoFactorEnabled: false })).toBe(false)
    expect(mustEnrol({ twoFactor: true }, { role: 'admin', twoFactorEnabled: false })).toBe(false)
  })
})

describe('disableRefused', () => {
  test('refuses the disable call for an account in scope only', () => {
    expect(disableRefused(admins, 'admin')).toBe(true)
    expect(disableRefused(admins, 'member')).toBe(false)
    expect(disableRefused({ twoFactor: { issuer: 'A' } }, 'admin')).toBe(false)
  })
})

describe('isEnrolPagePath', () => {
  test('matches the page, a trailing slash and a language prefix', () => {
    expect(isEnrolPagePath('/security', '/security', [])).toBe(true)
    expect(isEnrolPagePath('/security', '/security/', [])).toBe(true)
    expect(isEnrolPagePath('/security', '/fr/security', ['fr'])).toBe(true)
  })

  test('refuses every other path', () => {
    expect(isEnrolPagePath('/security', '/security-old', [])).toBe(false)
    expect(isEnrolPagePath('/security', '/security/more', [])).toBe(false)
    expect(isEnrolPagePath('/security', '/de/security', ['fr'])).toBe(false)
  })
})
