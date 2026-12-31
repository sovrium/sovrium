/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AiActionSchema } from './ai-action'
import { AiTranslateActionSchema } from './translate'

const decode = Schema.decodeUnknownSync(AiTranslateActionSchema)

describe('AiTranslateActionSchema', () => {
  test('should accept a record translated with every default', () => {
    const step = decode({
      name: 'translateProduct',
      type: 'ai',
      operator: 'translate',
      props: { table: 'products', record: '{{trigger.data.record.id}}' },
    })
    expect(step.props.table).toBe('products')
    expect(step.props.to).toBeUndefined()
  })

  test('should accept fields, languages, a replace mode and a character limit', () => {
    const step = decode({
      name: 'translateProduct',
      type: 'ai',
      operator: 'translate',
      props: {
        table: 'products',
        record: '{{trigger.data.record.id}}',
        fields: ['name', 'description'],
        from: 'en',
        to: ['fr', 'de'],
        replace: 'all',
        maxCharacters: 5000,
      },
    })
    expect(step.props.to).toEqual(['fr', 'de'])
    expect(step.props.replace).toBe('all')
  })

  test('should refuse a replace mode it does not know', () => {
    expect(() =>
      decode({
        name: 'translateProduct',
        type: 'ai',
        operator: 'translate',
        props: { table: 'products', record: '1', replace: 'missing' },
      })
    ).toThrow()
  })

  test('should refuse a character limit above 200000', () => {
    expect(() =>
      decode({
        name: 'translateProduct',
        type: 'ai',
        operator: 'translate',
        props: { table: 'products', record: '1', maxCharacters: 200_001 },
      })
    ).toThrow()
  })

  test('should refuse a target language that is not two lowercase letters', () => {
    expect(() =>
      decode({
        name: 'translateProduct',
        type: 'ai',
        operator: 'translate',
        props: { table: 'products', record: '1', to: ['FR'] },
      })
    ).toThrow()
  })

  test('should take no provider, no model and no connection: the instance’s resolver chooses', () => {
    const props = Object.keys(AiTranslateActionSchema.fields.props.fields)
    expect(props).not.toContain('model')
    expect(props).not.toContain('provider')
    expect(props).not.toContain('connection')
  })

  test('should be one of the AI operators', () => {
    const step = Schema.decodeSync(AiActionSchema)({
      name: 'translateProduct',
      type: 'ai',
      operator: 'translate',
      props: { table: 'products', record: '1' },
    })
    expect(step.operator).toBe('translate')
  })
})
