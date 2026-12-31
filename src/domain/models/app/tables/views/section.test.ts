/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ViewSectionSchema } from './section'

describe('ViewSectionSchema', () => {
  test('accepts a heading of up to 60 characters', () => {
    expect(Schema.decodeSync(ViewSectionSchema)('Follow-up')).toBe('Follow-up')
    expect(Schema.decodeSync(ViewSectionSchema)('x'.repeat(60))).toHaveLength(60)
  })

  test('refuses an empty, a blank and a too-long heading', () => {
    for (const section of ['', '   ', 'x'.repeat(61)]) {
      expect(Schema.decodeResult(ViewSectionSchema)(section)._tag).toBe('Failure')
    }
  })
})
