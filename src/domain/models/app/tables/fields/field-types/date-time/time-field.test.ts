/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { TimeFieldSchema } from './time-field'

describe('TimeFieldSchema', () => {
  describe('valid values', () => {
    test('should accept minimal time field', () => {
      const field = {
        id: 1,
        name: 'start_time',
        type: 'time' as const,
      }

      const result = Schema.decodeSync(TimeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept time field with all optional properties', () => {
      const field = {
        id: 1,
        name: 'end_time',
        type: 'time' as const,
        required: true,
        timeFormat: '24-hour' as const,
        default: '17:30:00',
      }

      const result = Schema.decodeSync(TimeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept 12-hour time format', () => {
      const field = {
        id: 1,
        name: 'opening_time',
        type: 'time' as const,
        timeFormat: '12-hour' as const,
      }

      const result = Schema.decodeSync(TimeFieldSchema)(field)
      expect(result.timeFormat).toBe('12-hour')
    })

    test('should accept valid name patterns', () => {
      const validNames = ['start_time', 'end_time', 'opening_hours', 'a']

      validNames.forEach((name) => {
        const field = { id: 1, name, type: 'time' as const }
        const result = Schema.decodeSync(TimeFieldSchema)(field)
        expect(result.name).toBe(name)
      })
    })
  })

  describe('invalid values', () => {
    test('should reject field without type', () => {
      const field = { id: 1, name: 'start_time' }

      expect(() => {
        // @ts-expect-error - Testing missing required property: type
        Schema.decodeSync(TimeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject non-time type', () => {
      const field = { id: 1, name: 'test_field', type: 'date' as const }

      expect(() => {
        // @ts-expect-error - Testing wrong type literal
        Schema.decodeSync(TimeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject invalid name patterns', () => {
      const invalidNames = ['StartTime', '123time', 'start-time', '']

      invalidNames.forEach((name) => {
        const field = { id: 1, name, type: 'time' as const }
        expect(() => {
          Schema.decodeSync(TimeFieldSchema)(field)
        }).toThrow()
      })
    })
  })

  describe('type inference', () => {
    test('should infer correct TypeScript type', () => {
      const field: Schema.Schema.Type<typeof TimeFieldSchema> = {
        id: 1,
        name: 'start_time',
        type: 'time' as const,
        timeFormat: '24-hour',
      }
      expect(field.type).toBe('time')
    })
  })
})
