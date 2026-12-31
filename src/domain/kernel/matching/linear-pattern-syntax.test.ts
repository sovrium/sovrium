/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parsePattern } from './linear-pattern-syntax'

describe('parsePattern', () => {
  test('reads groups, names them, and counts the capturing ones', () => {
    const parsed = parsePattern('(?<user>\\w+)@(?:old|new)\\.(\\w+)', false)
    if ('unread' in parsed) throw new TypeError(parsed.unread)
    expect(parsed.groups).toBe(2)
    expect([...parsed.names]).toEqual([['user', 1]])
  })

  test('names what it does not read', () => {
    expect(parsePattern('(?=a)b', false)).toEqual({ unread: '(?=' })
    expect(parsePattern('\\p{Lu}', true)).toEqual({ unread: '\\p{Lu}' })
  })

  test('reads nothing it does not support, nor an unbalanced pattern', () => {
    for (const source of ['(a', 'a)', '[b-a]', '(?<x>a)(?<x>b)', '(?=a)', 'a**']) {
      expect('unread' in parsePattern(source, false)).toBe(true)
    }
  })
})
