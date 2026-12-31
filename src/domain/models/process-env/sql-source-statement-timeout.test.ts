/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  parseSqlSourceStatementTimeoutMs,
  SQL_SOURCE_STATEMENT_TIMEOUT_ENV_VAR,
} from './sql-source-statement-timeout'

const bounds = { fallback: 10_000, max: 60_000 }
const read = (value: string | undefined) =>
  parseSqlSourceStatementTimeoutMs({ [SQL_SOURCE_STATEMENT_TIMEOUT_ENV_VAR]: value }, bounds)

describe('parseSqlSourceStatementTimeoutMs', () => {
  test('reads the bound the operator names', () => {
    expect(read('1000')).toBe(1000)
    expect(read('25000')).toBe(25_000)
  })

  test('unset or blank falls back to the default', () => {
    expect(parseSqlSourceStatementTimeoutMs({}, bounds)).toBe(10_000)
    expect(read('')).toBe(10_000)
  })

  test('a value it cannot use falls back to the default', () => {
    expect(read('5s')).toBe(10_000)
    expect(read('1.5')).toBe(10_000)
    expect(read('0')).toBe(10_000)
    expect(read('-200')).toBe(10_000)
    expect(read('999')).toBe(10_000)
  })

  test('a value above the most a statement may run is capped', () => {
    expect(read('120000')).toBe(60_000)
  })
})
