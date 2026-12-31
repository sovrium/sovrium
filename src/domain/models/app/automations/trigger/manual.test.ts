/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ManualTriggerSchema } from './manual'

describe('ManualTriggerSchema', () => {
  test('should accept minimal manual trigger', () => {
    const input = { type: 'manual' }
    const result = Schema.decodeUnknownSync(ManualTriggerSchema)(input)
    expect(result.type).toBe('manual')
  })

  test('should accept with all optional fields', () => {
    const input = {
      type: 'manual',
      label: 'Export All Data',
      inputSchema: {
        type: 'object',
        properties: { format: { type: 'string', enum: ['csv', 'json'] } },
        required: ['format'],
      },
      requiredRole: 'admin',
    }
    const result = Schema.decodeUnknownSync(ManualTriggerSchema)(input)
    expect(result.label).toBe('Export All Data')
    expect(result.requiredRole).toBe('admin')
  })

  test('should accept revealWriteOnly entries written table.field', () => {
    const input = {
      type: 'manual',
      requiredRole: 'admin',
      revealWriteOnly: ['apps.auth_secret', 'apps.signing_key'],
    }
    const result = Schema.decodeUnknownSync(ManualTriggerSchema)(input)
    expect(result.revealWriteOnly).toEqual(['apps.auth_secret', 'apps.signing_key'])
  })

  test('should reject a revealWriteOnly entry without a table', () => {
    expect(() =>
      Schema.decodeSync(ManualTriggerSchema)({
        type: 'manual',
        requiredRole: 'admin',
        revealWriteOnly: ['auth_secret'],
      })
    ).toThrow(/table\.field/)
  })

  test('should reject an empty revealWriteOnly list', () => {
    expect(() =>
      Schema.decodeSync(ManualTriggerSchema)({
        type: 'manual',
        requiredRole: 'admin',
        revealWriteOnly: [],
      })
    ).toThrow()
  })

  test('should accept with only label', () => {
    const input = { type: 'manual', label: 'Run Sync' }
    const result = Schema.decodeUnknownSync(ManualTriggerSchema)(input)
    expect(result.label).toBe('Run Sync')
  })
})
