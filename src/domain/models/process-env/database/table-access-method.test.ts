/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  describeMissingTableAccessMethod,
  parseTableAccessMethod,
  TABLE_ACCESS_METHOD_ENV_VAR,
} from './table-access-method'

describe('parseTableAccessMethod', () => {
  test('reads the method the operator names', () => {
    expect(parseTableAccessMethod({ [TABLE_ACCESS_METHOD_ENV_VAR]: 'orioledb' })).toBe('orioledb')
  })

  test('trims the surrounding spaces', () => {
    expect(parseTableAccessMethod({ [TABLE_ACCESS_METHOD_ENV_VAR]: '  heap ' })).toBe('heap')
  })

  test('an absent or blank variable leaves the server default', () => {
    expect(parseTableAccessMethod({})).toBeUndefined()
    expect(parseTableAccessMethod({ [TABLE_ACCESS_METHOD_ENV_VAR]: '' })).toBeUndefined()
    expect(parseTableAccessMethod({ [TABLE_ACCESS_METHOD_ENV_VAR]: '   ' })).toBeUndefined()
  })
})

describe('describeMissingTableAccessMethod', () => {
  test('names the variable and the method', () => {
    expect(describeMissingTableAccessMethod('orioledb')).toBe(
      'DATABASE_TABLE_ACCESS_METHOD names the table access method "orioledb", which this PostgreSQL server does not provide.'
    )
  })
})
