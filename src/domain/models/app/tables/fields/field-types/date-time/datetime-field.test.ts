/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { DateTimeFieldSchema } from './datetime-field'

describe('DateTimeFieldSchema', () => {
  describe('valid values', () => {
    test('should accept minimal datetime field', () => {
      const field = {
        id: 1,
        name: 'starts_at',
        type: 'datetime' as const,
      }

      const result = Schema.decodeSync(DateTimeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept datetime field with all optional properties', () => {
      const field = {
        id: 1,
        name: 'starts_at',
        type: 'datetime' as const,
        required: true,
        format: 'YYYY-MM-DD HH:mm',
        dateFormat: 'ISO' as const,
        timeFormat: '24-hour' as const,
        timezone: 'UTC',
        default: '2025-01-01T00:00:00Z',
      }

      const result = Schema.decodeSync(DateTimeFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept datetime field with timeZone local setting', () => {
      const field = {
        id: 1,
        name: 'event_time',
        type: 'datetime' as const,
        timeZone: 'local' as const,
      }

      const result = Schema.decodeSync(DateTimeFieldSchema)(field)
      expect(result.timeZone).toBe('local')
    })

    test('should accept all date format presets', () => {
      const presets = ['US', 'European', 'ISO'] as const

      presets.forEach((dateFormat) => {
        const field = {
          id: 1,
          name: 'test_field',
          type: 'datetime' as const,
          dateFormat,
        }
        const result = Schema.decodeSync(DateTimeFieldSchema)(field)
        expect(result.dateFormat).toBe(dateFormat)
      })
    })

    test('should accept valid name patterns', () => {
      const validNames = ['starts_at', 'ends_at', 'deadline', 'created_at', 'a']

      validNames.forEach((name) => {
        const field = { id: 1, name, type: 'datetime' as const }
        const result = Schema.decodeSync(DateTimeFieldSchema)(field)
        expect(result.name).toBe(name)
      })
    })
  })

  describe('invalid values', () => {
    test('should reject field without type', () => {
      const field = { id: 1, name: 'starts_at' }

      expect(() => {
        // @ts-expect-error - Testing missing required property: type
        Schema.decodeSync(DateTimeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject non-datetime type', () => {
      const field = { id: 1, name: 'test_field', type: 'date' as const }

      expect(() => {
        // @ts-expect-error - Testing wrong type literal
        Schema.decodeSync(DateTimeFieldSchema)(field)
      }).toThrow()
    })

    test('should reject invalid name patterns', () => {
      const invalidNames = ['StartsAt', '123date', 'starts-at', '']

      invalidNames.forEach((name) => {
        const field = { id: 1, name, type: 'datetime' as const }
        expect(() => {
          Schema.decodeSync(DateTimeFieldSchema)(field)
        }).toThrow()
      })
    })
  })

  describe('type inference', () => {
    test('should infer correct TypeScript type', () => {
      const field: Schema.Schema.Type<typeof DateTimeFieldSchema> = {
        id: 1,
        name: 'starts_at',
        type: 'datetime' as const,
        timezone: 'UTC',
      }
      expect(field.type).toBe('datetime')
    })
  })
})
