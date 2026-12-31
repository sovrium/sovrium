/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LabelTypeLiteral, labelFields } from './label'

describe('label', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(labelFields))

  test('the literal is label', () => {
    expect(Schema.decodeSync(LabelTypeLiteral)('label')).toBe('label')
  })

  test('text is required and non-empty; for and required are optional', () => {
    expect(decode({ text: 'Work email' })).toEqual({ text: 'Work email' })
    expect(decode({ text: 'Work email', for: 'email', required: true }).for).toBe('email')
    expect(() => decode({})).toThrow()
    expect(() => decode({ text: '' })).toThrow()
    expect(() => decode({ text: 'Work email', for: '' })).toThrow()
  })
})
