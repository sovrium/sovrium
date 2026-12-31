/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionTemplateVariablesSchema } from './variables'

describe('ActionTemplateVariablesSchema', () => {
  test('should accept a record of string keys with unknown values', () => {
    const result = Schema.decodeSync(ActionTemplateVariablesSchema)({
      recipientEmail: 'admin@example.com',
      subject: 'Default Subject',
    })
    expect(result).toEqual({
      recipientEmail: 'admin@example.com',
      subject: 'Default Subject',
    })
  })

  test('should accept an empty record', () => {
    const result = Schema.decodeSync(ActionTemplateVariablesSchema)({})
    expect(result).toEqual({})
  })

  test('should reject non-object input', () => {
    expect(() => Schema.decodeUnknownSync(ActionTemplateVariablesSchema)(null)).toThrow()
  })
})
