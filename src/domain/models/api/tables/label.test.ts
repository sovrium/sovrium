/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { labelRecordVersionRequestSchema, labelRecordVersionResponseSchema } from './label'

describe('version name wire schemas', () => {
  test('a name is text or null, and its answer is the entry', () => {
    const decode = Schema.decodeUnknownSync(labelRecordVersionRequestSchema)
    expect(decode({ label: 'Before the board review' })).toEqual({
      label: 'Before the board review',
    })
    expect(decode({ label: null })).toEqual({ label: null })
    expect(() => decode({ label: 42 })).toThrow()
    const entry = {
      id: '6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11',
      label: 'Before the board review',
      action: 'update',
      createdAt: '2026-11-12T09:30:00.000Z',
      changes: null,
      userName: null,
    } as const
    expect(Schema.decodeSync(labelRecordVersionResponseSchema)({ entry })).toEqual({
      entry,
    })
  })
})
