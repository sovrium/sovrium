/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldNamesMatch, findMatchingFieldName, normalizeFieldName } from './field-name-matching'

describe('normalizeFieldName', () => {
  test('folds camelCase, snake_case and kebab-case to one comparison form', () => {
    expect(normalizeFieldName('firstName')).toBe('firstname')
    expect(normalizeFieldName('first_name')).toBe('firstname')
    expect(normalizeFieldName('first-name')).toBe('firstname')
    expect(normalizeFieldName('FIRST_NAME')).toBe('firstname')
  })

  test('leaves a single-word name untouched apart from case', () => {
    expect(normalizeFieldName('email')).toBe('email')
    expect(normalizeFieldName('Email')).toBe('email')
  })
})

describe('fieldNamesMatch', () => {
  test('matches across conventions', () => {
    expect(fieldNamesMatch('firstName', 'first_name')).toBe(true)
    expect(fieldNamesMatch('first-name', 'FirstName')).toBe(true)
  })

  // The folding must not collapse genuinely different columns, or a typo would
  // resolve to a neighbouring field instead of being reported.
  test('does not match different names', () => {
    expect(fieldNamesMatch('firstName', 'lastName')).toBe(false)
    expect(fieldNamesMatch('email', 'emails')).toBe(false)
  })
})

describe('findMatchingFieldName', () => {
  const declared = ['first_name', 'last_name', 'email']

  test('resolves a camelCase reference to its snake_case column', () => {
    expect(findMatchingFieldName(declared, 'firstName')).toBe('first_name')
  })

  test('resolves an exact reference to itself', () => {
    expect(findMatchingFieldName(declared, 'email')).toBe('email')
  })

  // An exact hit wins outright so the folding can never re-point a config that
  // already names a real column at a differently-spelled sibling.
  test('prefers an exact hit over a folded one', () => {
    expect(findMatchingFieldName(['user_name', 'username'], 'username')).toBe('username')
  })

  test('returns undefined for a name no column matches', () => {
    expect(findMatchingFieldName(declared, 'prioirty')).toBeUndefined()
    expect(findMatchingFieldName([], 'email')).toBeUndefined()
  })
})
