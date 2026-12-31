/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateNoReservedTablePrefixes } from './reserved-prefix-validation'

describe('validateNoReservedTablePrefixes', () => {
  test('passes for ordinary user-defined table names', () => {
    const app = { tables: [{ name: 'customers' }, { name: 'orders' }, { name: 'products' }] }
    expect(validateNoReservedTablePrefixes(app)).toBe(true)
  })

  test('passes for names sharing the words but not the prefix', () => {
    const app = { tables: [{ name: 'authors' }, { name: 'systems' }, { name: 'authentication' }] }
    expect(validateNoReservedTablePrefixes(app)).toBe(true)
  })

  test('passes an app without tables', () => {
    expect(validateNoReservedTablePrefixes({})).toBe(true)
  })

  test('refuses a table named with the auth_ prefix', () => {
    const result = validateNoReservedTablePrefixes({ tables: [{ name: 'auth_user' }] })
    expect(result).not.toBe(true)
    expect(result).toContain("Table 'auth_user'")
    expect(result).toContain('reserved prefix')
    expect(result).toContain('admin internals')
  })

  test('refuses a table named with the system_ prefix', () => {
    expect(validateNoReservedTablePrefixes({ tables: [{ name: 'system_audit' }] })).toContain(
      "Table 'system_audit'"
    )
  })

  test('judges the stored name, and says so', () => {
    expect(
      validateNoReservedTablePrefixes({ tables: [{ name: 'System Activity Logs' }] })
    ).toContain("(stored as 'system_activity_logs')")
  })
})
