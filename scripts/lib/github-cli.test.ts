/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isGhWrite } from './github-cli'

describe('isGhWrite', () => {
  test('reads are not writes', () => {
    expect(isGhWrite(['label', 'list', '--repo', 'o/r'])).toBe(false)
    expect(isGhWrite(['issue', 'list', '--search', 'x'])).toBe(false)
    expect(isGhWrite(['api', 'repos/o/r/issues/1'])).toBe(false)
    expect(isGhWrite(['api', '--method', 'GET', 'repos/o/r/issues/1'])).toBe(false)
  })

  test('mutations are writes', () => {
    expect(isGhWrite(['label', 'create', 'x'])).toBe(true)
    expect(isGhWrite(['issue', 'edit', '1'])).toBe(true)
    expect(isGhWrite(['issue', 'comment', '1'])).toBe(true)
    expect(isGhWrite(['api', '--method', 'POST', 'repos/o/r/issues'])).toBe(true)
    expect(isGhWrite(['api', '--method', 'PATCH', 'repos/o/r/issues/1'])).toBe(true)
  })
})
