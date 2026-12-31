/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseLintArgs } from './check-lint'

describe('arguments', () => {
  test('flags and paths', () => {
    expect(parseLintArgs(['--fix', 'src'])).toEqual({ fix: true, cache: true, paths: ['src'] })
    expect(parseLintArgs(['--no-cache'])).toEqual({ fix: false, cache: false, paths: [] })
    expect(typeof parseLintArgs(['--allow-unsupported'])).toBe('string')
  })
})
