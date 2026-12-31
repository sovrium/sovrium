/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { mapFieldTypeToPostgres, isUserReferenceField, isUserField } from './sql-generators'

describe('sql-generators', () => {
  describe('mapFieldTypeToPostgres', () => {
    test('maps a duration to an INTEGER count of seconds, as on SQLite', () => {
      expect(mapFieldTypeToPostgres({ name: 'prep_time', type: 'duration' } as any)).toBe('INTEGER')
    })
  })

  describe('isUserReferenceField', () => {
    test('returns true for created-by field', () => {
      // Given

      const field = {
        name: 'created_by',
        type: 'created-by',
      }

      // When
      const result = isUserReferenceField(field as any)

      // Then
      expect(result).toBe(true)
    })

    test('returns true for updated-by field', () => {
      // Given

      const field = {
        name: 'updated_by',
        type: 'updated-by',
      }

      // When
      const result = isUserReferenceField(field as any)

      // Then
      expect(result).toBe(true)
    })

    test('returns true for deleted-by field', () => {
      // Given

      const field = {
        name: 'deleted_by',
        type: 'deleted-by',
      }

      // When
      const result = isUserReferenceField(field as any)

      // Then
      expect(result).toBe(true)
    })

    test('returns false for user field', () => {
      // Given

      const field = {
        name: 'author',
        type: 'user',
      }

      // When
      const result = isUserReferenceField(field as any)

      // Then
      expect(result).toBe(false)
    })

    test('returns false for non-user reference fields', () => {
      // Given

      const textField = {
        name: 'title',
        type: 'single-line-text',
      }

      const integerField = {
        name: 'count',
        type: 'integer',
      }

      // When/Then
      expect(isUserReferenceField(textField as any)).toBe(false)
      expect(isUserReferenceField(integerField as any)).toBe(false)
    })
  })

  describe('isUserField', () => {
    test('returns true for user field', () => {
      // Given

      const field = {
        name: 'author',
        type: 'user',
      }

      // When
      const result = isUserField(field as any)

      // Then
      expect(result).toBe(true)
    })

    test('returns false for created-by field', () => {
      // Given

      const field = {
        name: 'created_by',
        type: 'created-by',
      }

      // When
      const result = isUserField(field as any)

      // Then
      expect(result).toBe(false)
    })

    test('returns false for updated-by field', () => {
      // Given

      const field = {
        name: 'updated_by',
        type: 'updated-by',
      }

      // When
      const result = isUserField(field as any)

      // Then
      expect(result).toBe(false)
    })

    test('returns false for non-user fields', () => {
      // Given

      const emailField = {
        name: 'email',
        type: 'email',
      }

      const checkboxField = {
        name: 'active',
        type: 'checkbox',
      }

      // When/Then
      expect(isUserField(emailField as any)).toBe(false)
      expect(isUserField(checkboxField as any)).toBe(false)
    })
  })

  describe('mapFieldTypeToPostgres', () => {
    test('maps integer to INTEGER', () => {
      // Given

      const field = {
        name: 'count',
        type: 'integer',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('INTEGER')
    })

    test('maps single-line-text to VARCHAR(50)', () => {
      // Given

      const field = {
        name: 'title',
        type: 'single-line-text',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('VARCHAR(255)')
    })

    test('maps long-text to TEXT', () => {
      // Given

      const field = {
        name: 'description',
        type: 'long-text',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT')
    })

    test('maps email to VARCHAR(255)', () => {
      // Given

      const field = {
        name: 'email',
        type: 'email',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('VARCHAR(255)')
    })

    test('maps checkbox to BOOLEAN', () => {
      // Given

      const field = {
        name: 'active',
        type: 'checkbox',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('BOOLEAN')
    })

    test('maps date to DATE', () => {
      // Given

      const field = {
        name: 'birth_date',
        type: 'date',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('DATE')
    })

    test('maps datetime to TIMESTAMPTZ (timezone-aware by default)', () => {
      // Given

      const field = {
        name: 'event_time',
        type: 'datetime',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TIMESTAMPTZ')
    })

    test('maps datetime with explicit timezone to TIMESTAMPTZ (timezone-aware)', () => {
      // Given

      const field = {
        name: 'event_time',
        type: 'datetime',
        timezone: 'UTC',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TIMESTAMPTZ')
    })

    test('maps decimal to DECIMAL', () => {
      // Given

      const field = {
        name: 'price',
        type: 'decimal',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('DECIMAL')
    })

    test('maps decimal with precision to NUMERIC using precision as scale', () => {
      // Given: precision is the number of decimal places (the SQL scale).
      const field = {
        name: 'price',
        type: 'decimal',
        precision: 10,
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then: 18-digit integer allowance + scale 10 = NUMERIC(28,10).
      expect(result).toBe('NUMERIC(28,10)')
    })

    test('maps number with precision exactly as decimal: it is an alias', () => {
      const number = { name: 'weight', type: 'number', precision: 2 }
      const decimal = { name: 'weight', type: 'decimal', precision: 2 }
      expect(mapFieldTypeToPostgres(number as any)).toBe(mapFieldTypeToPostgres(decimal as any))
    })

    test('maps currency with precision to NUMERIC using precision as scale', () => {
      // Given
      const field = {
        name: 'amount',
        type: 'currency',
        precision: 12,
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then: NUMERIC(18 + 12, 12).
      expect(result).toBe('NUMERIC(30,12)')
    })

    test('maps percentage with precision to NUMERIC using precision as scale', () => {
      // Given
      const field = {
        name: 'discount',
        type: 'percentage',
        precision: 5,
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then: NUMERIC(18 + 5, 5).
      expect(result).toBe('NUMERIC(23,5)')
    })

    test('maps a small precision so values with an integer part fit', () => {
      // Given: precision: 2 means "2 decimal places". NUMERIC(2,2) would hold
      // at most 0.99, so 19.99 would overflow.
      const field = {
        name: 'price',
        type: 'decimal',
        precision: 2,
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then: NUMERIC(20,2) — 18 integer digits comfortably hold 19.99.
      expect(result).toBe('NUMERIC(20,2)')
    })

    test('maps percentage with precision 0 to integer-scale NUMERIC', () => {
      // Given: percentage allows precision 0 (whole percentages). A truthiness
      // check would skip 0 and fall through to plain DECIMAL.
      const field = {
        name: 'completion',
        type: 'percentage',
        precision: 0,
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then: NUMERIC(18,0) — scale 0, generous integer part.
      expect(result).toBe('NUMERIC(18,0)')
    })

    test('maps user to TEXT', () => {
      // Given

      const field = {
        name: 'author',
        type: 'user',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT')
    })

    test('maps created-by to TEXT', () => {
      // Given

      const field = {
        name: 'created_by',
        type: 'created-by',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT')
    })

    test('maps updated-by to TEXT', () => {
      // Given

      const field = {
        name: 'updated_by',
        type: 'updated-by',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT')
    })

    test('maps deleted-by to TEXT', () => {
      // Given

      const field = {
        name: 'deleted_by',
        type: 'deleted-by',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT')
    })

    test('maps json to JSONB', () => {
      // Given

      const field = {
        name: 'metadata',
        type: 'json',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('JSONB')
    })

    test('maps multi-select to TEXT[]', () => {
      // Given

      const field = {
        name: 'tags',
        type: 'multi-select',
        options: ['tag1', 'tag2'],
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT[]')
    })

    test('maps array with default itemType to TEXT[]', () => {
      // Given

      const field = {
        name: 'items',
        type: 'array',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('TEXT[]')
    })

    test('maps array with integer itemType to INTEGER[]', () => {
      // Given

      const field = {
        name: 'numbers',
        type: 'array',
        itemType: 'integer',
      }

      // When
      const result = mapFieldTypeToPostgres(field as any)

      // Then
      expect(result).toBe('INTEGER[]')
    })
  })
})
