/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiExtractFieldSchema } from './ai-extract-field'

describe('AiExtractFieldSchema', () => {
  const decode = Schema.decodeUnknownSync(AiExtractFieldSchema)

  const minimal = {
    name: 'extracted_data',
    type: 'ai-extract',
    sourceFields: ['raw_text'],
    schema: {
      type: 'object',
      properties: {
        vendor_name: { type: 'string' },
        total_amount: { type: 'number' },
      },
    },
    computeOn: 'create',
  }

  test('accepts minimal valid config', () => {
    const result = decode(minimal)
    expect(result.type).toBe('ai-extract')
    expect(result.schema).toHaveProperty('type', 'object')
  })

  test('accepts config with AI parameters', () => {
    const result = decode({
      ...minimal,
      prompt: 'Extract vendor details',
    })
    expect(result.prompt).toBe('Extract vendor details')
  })

  test('rejects empty sourceFields', () => {
    expect(() => decode({ ...minimal, sourceFields: [] })).toThrow()
  })

  test('rejects missing schema', () => {
    const { schema: _, ...noSchema } = minimal
    expect(() => decode(noSchema)).toThrow()
  })

  test('accepts update computeOn', () => {
    const result = decode({ ...minimal, computeOn: 'update' })
    expect(result.computeOn).toBe('update')
  })

  test.each(['temperature', 'maxTokens'])(
    'refuses `%s`: a structured answer is always asked with temperature 0 and a budget sized from its shape',
    (key) => {
      expect(() =>
        Schema.decodeUnknownSync(AiExtractFieldSchema)(
          { ...minimal, [key]: 1 },
          { onExcessProperty: 'error' }
        )
      ).toThrow(key)
    }
  )
})
