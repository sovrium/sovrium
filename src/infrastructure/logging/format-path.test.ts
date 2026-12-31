/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatPathForDisplay } from './format-path'

describe('formatPathForDisplay', () => {
  test('returns ./relative form when target is under cwd', () => {
    const result = formatPathForDisplay(
      '/Users/op/project/.sovrium/database.db',
      '/Users/op/project'
    )
    expect(result).toBe('./.sovrium/database.db')
  })

  test('returns ./relative form for nested storage directory', () => {
    const result = formatPathForDisplay('/Users/op/project/.sovrium/storage', '/Users/op/project')
    expect(result).toBe('./.sovrium/storage')
  })

  test('falls back to absolute when target sits outside cwd', () => {
    const result = formatPathForDisplay('/var/lib/sovrium/database.db', '/Users/op/project')
    expect(result).toBe('/var/lib/sovrium/database.db')
  })

  test('falls back to absolute for sibling-tree paths (../ prefix)', () => {
    const result = formatPathForDisplay(
      '/Users/op/other-project/.sovrium/database.db',
      '/Users/op/project'
    )
    expect(result).toBe('/Users/op/other-project/.sovrium/database.db')
  })

  test('falls back to absolute when target equals cwd (empty relative)', () => {
    const result = formatPathForDisplay('/Users/op/project', '/Users/op/project')
    expect(result).toBe('/Users/op/project')
  })

  test('passes through non-absolute sentinel inputs (SQLite :memory:)', () => {
    const result = formatPathForDisplay(':memory:', '/Users/op/project')
    expect(result).toBe(':memory:')
  })

  test('passes through other non-absolute inputs unchanged', () => {
    const result = formatPathForDisplay('relative/already.db', '/Users/op/project')
    expect(result).toBe('relative/already.db')
  })

  test('normalises trailing slash on cwd', () => {
    const result = formatPathForDisplay(
      '/Users/op/project/.sovrium/database.db',
      '/Users/op/project/'
    )
    expect(result).toBe('./.sovrium/database.db')
  })
})
