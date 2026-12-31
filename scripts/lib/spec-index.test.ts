/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { indexSpecs } from './spec-index'

describe('indexSpecs', () => {
  test('keeps the strongest kind an id is titled with, and every mention', () => {
    const index = indexSpecs([
      "test.fixme('APP-X-001: a')",
      "test('APP-X-001: b')",
      "step('APP-Y-002: c')",
    ])
    expect(index.titled.get('APP-X-001')).toBe('green')
    expect(index.titled.has('APP-Y-002')).toBe(false)
    expect(index.mentioned.has('APP-Y-002')).toBe(true)
  })

  test('a describe.fixme or describe.skip caps every title of its file, and only its file', () => {
    const index = indexSpecs([
      "test.describe.fixme('group', () => {\n  test('APP-IN-FIXME-001: a', async () => {})\n})",
      "describe.skip('group', () => {\n  test('APP-IN-SKIP-001: a', async () => {})\n})\ntest.fixme('APP-IN-SKIP-002: b')",
      "test.describe('group', () => {\n  test('APP-PLAIN-001: a', async () => {})\n})",
    ])
    expect(index.titled.get('APP-IN-FIXME-001')).toBe('fixme')
    expect(index.titled.get('APP-IN-SKIP-001')).toBe('skip')
    expect(index.titled.get('APP-IN-SKIP-002')).toBe('skip')
    expect(index.titled.get('APP-PLAIN-001')).toBe('green')
  })
})
