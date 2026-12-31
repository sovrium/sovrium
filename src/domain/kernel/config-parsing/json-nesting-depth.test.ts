/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_JSON_NESTING, nestsDeeperThan } from './json-nesting-depth'

const nested = (depth: number): unknown => JSON.parse(`${'['.repeat(depth)}${']'.repeat(depth)}`)

describe('nestsDeeperThan', () => {
  test('a scalar nests nowhere, an empty array or object one level', () => {
    expect(nestsDeeperThan('x', 0)).toBe(false)
    expect(nestsDeeperThan([], 0)).toBe(true)
    expect(nestsDeeperThan({}, 1)).toBe(false)
    expect(nestsDeeperThan({ a: { b: [1] } }, 2)).toBe(true)
    expect(nestsDeeperThan({ a: { b: [1] } }, 3)).toBe(false)
  })

  test('answers at the bound for a document nested past what a recursive reader follows', () => {
    expect(nestsDeeperThan(nested(MAX_JSON_NESTING))).toBe(false)
    expect(nestsDeeperThan(nested(MAX_JSON_NESTING + 1))).toBe(true)
    expect(nestsDeeperThan(nested(100_000))).toBe(true)
  })
})
