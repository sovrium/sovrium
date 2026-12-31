/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ContentSchema, contentFields } from './content'

describe('modules/content', () => {
  test('decodes content and refuses an invalid content', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(contentFields))
    expect(decode({ content: { button: { text: 'Start' } } })).toEqual({
      content: { button: { text: 'Start' } },
    })
    expect(() => decode({ content: 3 })).toThrow('at ["content"]')
  })

  test('contentFields contains content key', () => {
    expect('content' in contentFields).toBe(true)
  })

  describe('ContentSchema', () => {
    const decode = Schema.decodeUnknownSync(ContentSchema)

    test('accepts string content', () => {
      expect(decode('Hello world')).toBe('Hello world')
    })

    test('accepts record content', () => {
      const result = decode({ button: { text: 'Click' } })
      expect(result).toEqual({ button: { text: 'Click' } })
    })

    test('rejects number', () => {
      expect(() => decode(42)).toThrow()
    })

    test('rejects boolean', () => {
      expect(() => decode(true)).toThrow()
    })
  })
})
