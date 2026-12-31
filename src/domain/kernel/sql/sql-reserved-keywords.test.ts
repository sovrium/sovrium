/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SQL_RESERVED_KEYWORDS } from './sql-reserved-keywords'

describe('SQL_RESERVED_KEYWORDS', () => {
  test('holds the statement keywords a name must never equal', () => {
    for (const keyword of ['select', 'from', 'where', 'table', 'user', 'order', 'group']) {
      expect(SQL_RESERVED_KEYWORDS.has(keyword)).toBe(true)
    }
  })

  test('is lower-case only, so callers compare against a lower-cased name', () => {
    expect([...SQL_RESERVED_KEYWORDS].every((keyword) => keyword === keyword.toLowerCase())).toBe(
      true
    )
  })

  test('does not reserve an ordinary column name', () => {
    expect(SQL_RESERVED_KEYWORDS.has('title')).toBe(false)
  })
})
