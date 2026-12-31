/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ACTIVE_ASSIGNMENT_COOKIE_PREFIX,
  cookieNameForScope,
  pickCandidateSlugs,
  resolveActiveAssignmentForScope,
  slugFromCookieName,
  validateActiveAssignment,
} from './active-assignment-cookie'

describe('active-assignment-cookie', () => {
  test('ACTIVE_ASSIGNMENT_COOKIE_PREFIX is the network-visible contract', () => {
    expect(ACTIVE_ASSIGNMENT_COOKIE_PREFIX).toBe('sovrium_active_assignment_')
  })

  describe('cookieNameForScope', () => {
    test('builds the per-scope cookie name', () => {
      expect(cookieNameForScope('clients')).toBe('sovrium_active_assignment_clients')
      expect(cookieNameForScope('projects')).toBe('sovrium_active_assignment_projects')
    })

    test('round-trips through slugFromCookieName', () => {
      const name = cookieNameForScope('clients')
      expect(slugFromCookieName(name)).toBe('clients')
    })
  })

  describe('slugFromCookieName', () => {
    test('returns the slug when the prefix matches', () => {
      expect(slugFromCookieName('sovrium_active_assignment_clients')).toBe('clients')
    })

    test('returns undefined for unrelated cookies', () => {
      expect(slugFromCookieName('session')).toBeUndefined()
      expect(slugFromCookieName('sovrium_unrelated')).toBeUndefined()
    })

    test('returns undefined when the suffix is empty', () => {
      expect(slugFromCookieName('sovrium_active_assignment_')).toBeUndefined()
    })
  })

  describe('pickCandidateSlugs', () => {
    test('prefers scopeTables when present', () => {
      const result = pickCandidateSlugs(
        ['clients', 'projects'],
        ['sovrium_active_assignment_unrelated', 'session']
      )
      expect(result).toEqual(['clients', 'projects'])
    })

    test('falls back to cookie-derived slugs when scopeTables is undefined', () => {
      const result = pickCandidateSlugs(undefined, [
        'sovrium_active_assignment_clients',
        'session',
        'sovrium_active_assignment_projects',
      ])
      expect(result).toEqual(['clients', 'projects'])
    })

    test('falls back to cookie-derived slugs when scopeTables is empty', () => {
      const result = pickCandidateSlugs([], ['sovrium_active_assignment_clients'])
      expect(result).toEqual(['clients'])
    })

    test('returns an empty array when neither input has anything useful', () => {
      expect(pickCandidateSlugs(undefined, ['session', 'random'])).toEqual([])
      expect(pickCandidateSlugs([], [])).toEqual([])
    })
  })

  describe('validateActiveAssignment', () => {
    test('returns the cookie value when it is in the accessible set', () => {
      expect(validateActiveAssignment('c1', ['c1', 'c2'])).toBe('c1')
    })

    test('returns undefined when the cookie is missing', () => {
      expect(validateActiveAssignment(undefined, ['c1', 'c2'])).toBeUndefined()
    })

    test('returns undefined when the cookie is tampered (not in accessible set)', () => {
      expect(validateActiveAssignment('c-evil', ['c1', 'c2'])).toBeUndefined()
    })

    test('returns undefined when the accessible set is empty', () => {
      expect(validateActiveAssignment('c1', [])).toBeUndefined()
    })
  })

  describe('resolveActiveAssignmentForScope', () => {
    test('returns the cookie value on the happy path', () => {
      expect(resolveActiveAssignmentForScope('c1', ['c1', 'c2'])).toBe('c1')
    })

    test('falls back to the first accessible record when cookie is missing', () => {
      expect(resolveActiveAssignmentForScope(undefined, ['c1', 'c2'])).toBe('c1')
    })

    test('falls back to the first accessible record when cookie is tampered', () => {
      expect(resolveActiveAssignmentForScope('c-evil', ['c1', 'c2'])).toBe('c1')
    })

    test('returns empty string when nothing is accessible', () => {
      expect(resolveActiveAssignmentForScope(undefined, [])).toBe('')
      expect(resolveActiveAssignmentForScope('c-evil', [])).toBe('')
    })
  })
})
