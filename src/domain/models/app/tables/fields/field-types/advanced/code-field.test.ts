/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { CodeFieldSchema } from './code-field'

describe('CodeFieldSchema', () => {
  describe('valid values', () => {
    test('should accept valid code field with required language', () => {
      const field = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
        language: 'javascript',
      }

      const result = Schema.decodeSync(CodeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept code field with all optional properties', () => {
      const field = {
        id: 1,
        name: 'config_script',
        type: 'code' as const,
        language: 'typescript',
        lineNumbers: true,
        minLines: 5,
        maxLines: 30,
        tabSize: 4,
        required: true,
      }

      const result = Schema.decodeSync(CodeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept code field with tabSize at boundary values', () => {
      const field1 = {
        id: 1,
        name: 'script',
        type: 'code' as const,
        language: 'python',
        tabSize: 1,
      }
      expect(Schema.decodeSync(CodeFieldSchema)(field1)).toEqual(field1)

      const field8 = {
        id: 2,
        name: 'script2',
        type: 'code' as const,
        language: 'python',
        tabSize: 8,
      }
      expect(Schema.decodeSync(CodeFieldSchema)(field8)).toEqual(field8)
    })
  })

  describe('invalid values', () => {
    test('should reject code field without language', () => {
      const field = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
      } as Record<string, unknown>

      expect(() => {
        Schema.decodeSync(CodeFieldSchema)(field as never)
      }).toThrow()
    })

    test('should reject code field with tabSize below 1', () => {
      const field = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
        language: 'javascript',
        tabSize: 0,
      }

      expect(() => {
        Schema.decodeSync(CodeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject code field with tabSize above 8', () => {
      const field = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
        language: 'javascript',
        tabSize: 9,
      }

      expect(() => {
        Schema.decodeSync(CodeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject code field with minLines below 1', () => {
      const field = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
        language: 'javascript',
        minLines: 0,
      }

      expect(() => {
        Schema.decodeSync(CodeFieldSchema)(field)
      }).toThrow()
    })
  })

  describe('type inference', () => {
    test('should infer correct TypeScript type', () => {
      const field: Schema.Schema.Type<typeof CodeFieldSchema> = {
        id: 1,
        name: 'source_code',
        type: 'code' as const,
        language: 'yaml',
        lineNumbers: true,
        tabSize: 2,
      }
      expect(field.type).toBe('code')
      expect(field.language).toBe('yaml')
    })
  })
})
