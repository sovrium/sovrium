/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sanitizeTableName } from './table-naming'

describe('sanitizeTableName', () => {
  test('converts to lowercase', () => {
    expect(sanitizeTableName('MyTable')).toBe('mytable')
  })

  test('replaces spaces with underscores', () => {
    expect(sanitizeTableName('My Projects')).toBe('my_projects')
  })

  test('replaces hyphens with underscores', () => {
    expect(sanitizeTableName('User-Data')).toBe('user_data')
  })

  test('preserves numbers', () => {
    expect(sanitizeTableName('Sales 2024')).toBe('sales_2024')
  })

  test('removes special characters', () => {
    expect(sanitizeTableName('users@table!')).toBe('users_table')
  })

  test('collapses consecutive underscores', () => {
    expect(sanitizeTableName('a--b  c')).toBe('a_b_c')
  })

  test('strips leading and trailing underscores', () => {
    expect(sanitizeTableName('_leading_')).toBe('leading')
    expect(sanitizeTableName('--surrounded--')).toBe('surrounded')
  })

  test('handles already valid names', () => {
    expect(sanitizeTableName('orders')).toBe('orders')
    expect(sanitizeTableName('user_posts')).toBe('user_posts')
  })
})
