/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { nameInWords } from './name-in-words'

describe('nameInWords', () => {
  test('reads a snake_case name as words', () => {
    expect(nameInWords('annual_revenue')).toBe('Annual revenue')
    expect(nameInWords('created_at')).toBe('Created at')
  })

  test('reads a camelCase or kebab-case name as words', () => {
    expect(nameInWords('dueDate')).toBe('Due date')
    expect(nameInWords('is-active')).toBe('Is active')
  })

  test('capitalises a single word', () => {
    expect(nameInWords('industry')).toBe('Industry')
  })

  test('reads an empty or separator-only name as empty', () => {
    expect(nameInWords('')).toBe('')
    expect(nameInWords('__')).toBe('')
  })
})
