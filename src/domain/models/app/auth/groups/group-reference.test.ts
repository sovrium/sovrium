/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  GROUP_PREFIX,
  extractGroupNames,
  isGroupReference,
  splitGroupReferences,
  stripGroupPrefix,
  toGroupReference,
} from './group-reference'

describe('GROUP_PREFIX', () => {
  test('is the literal "group:"', () => {
    expect(GROUP_PREFIX).toBe('group:')
  })
})

describe('isGroupReference', () => {
  test('true for group-prefixed entries', () => {
    expect(isGroupReference('group:marketing')).toBe(true)
    expect(isGroupReference('group:')).toBe(true)
  })

  test('false for plain role names', () => {
    expect(isGroupReference('admin')).toBe(false)
    expect(isGroupReference('member')).toBe(false)
    expect(isGroupReference('')).toBe(false)
  })

  test('false when prefix appears mid-string', () => {
    expect(isGroupReference('not-group:marketing')).toBe(false)
  })
})

describe('stripGroupPrefix', () => {
  test('removes the group: prefix', () => {
    expect(stripGroupPrefix('group:marketing')).toBe('marketing')
    expect(stripGroupPrefix('group:dev-team')).toBe('dev-team')
  })

  test('yields empty string for a bare prefix', () => {
    expect(stripGroupPrefix('group:')).toBe('')
  })
})

describe('toGroupReference', () => {
  test('prepends the group: prefix', () => {
    expect(toGroupReference('marketing')).toBe('group:marketing')
    expect(toGroupReference('dev-team')).toBe('group:dev-team')
  })

  test('round-trips with stripGroupPrefix', () => {
    expect(stripGroupPrefix(toGroupReference('finance'))).toBe('finance')
  })
})

describe('splitGroupReferences', () => {
  test('separates role names from group names', () => {
    expect(splitGroupReferences(['admin', 'group:marketing', 'member', 'group:finance'])).toEqual({
      roles: ['admin', 'member'],
      groups: ['marketing', 'finance'],
    })
  })

  test('handles a roles-only list', () => {
    expect(splitGroupReferences(['admin', 'member'])).toEqual({
      roles: ['admin', 'member'],
      groups: [],
    })
  })

  test('handles a groups-only list', () => {
    expect(splitGroupReferences(['group:marketing'])).toEqual({
      roles: [],
      groups: ['marketing'],
    })
  })

  test('handles an empty list', () => {
    expect(splitGroupReferences([])).toEqual({ roles: [], groups: [] })
  })
})

describe('extractGroupNames', () => {
  test('extracts bare group names from a string array', () => {
    expect(extractGroupNames(['admin', 'group:marketing', 'group:finance'])).toEqual([
      'marketing',
      'finance',
    ])
  })

  test('returns empty array for non-array values', () => {
    expect(extractGroupNames(undefined)).toEqual([])
    expect(extractGroupNames('group:marketing')).toEqual([])
    expect(extractGroupNames(null)).toEqual([])
    expect(extractGroupNames(42)).toEqual([])
  })

  test('ignores non-string array entries', () => {
    expect(extractGroupNames(['group:marketing', 123, null, { name: 'x' }])).toEqual(['marketing'])
  })

  test('returns empty array when no group references are present', () => {
    expect(extractGroupNames(['admin', 'member'])).toEqual([])
  })
})
