/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  TableIdSchema,
  FieldIdSchema,
  RecordIdSchema,
  UserIdSchema,
  WorkspaceIdSchema,
  ComponentTemplateIdSchema,
  BrandedViewIdSchema,
} from './branded-ids'

describe('Branded IDs', () => {
  describe('TableIdSchema', () => {
    test('should accept valid table ID', () => {
      const result = Schema.decodeSync(TableIdSchema)(1)
      expect(result as number).toBe(1)
    })

    test('should accept large table ID', () => {
      const result = Schema.decodeSync(TableIdSchema)(1000)
      expect(result as number).toBe(1000)
    })

    test('should reject zero', () => {
      expect(() => Schema.decodeSync(TableIdSchema)(0)).toThrow()
    })

    test('should reject negative numbers', () => {
      expect(() => Schema.decodeSync(TableIdSchema)(-1)).toThrow()
    })

    test('should reject non-integers', () => {
      expect(() => Schema.decodeSync(TableIdSchema)(1.5)).toThrow()
    })
  })

  describe('FieldIdSchema', () => {
    test('should accept valid field ID', () => {
      const result = Schema.decodeSync(FieldIdSchema)(1)
      expect(result as number).toBe(1)
    })

    test('should reject zero', () => {
      expect(() => Schema.decodeSync(FieldIdSchema)(0)).toThrow()
    })
  })

  describe('RecordIdSchema', () => {
    test('should accept valid record ID', () => {
      const result = Schema.decodeSync(RecordIdSchema)(1)
      expect(result as number).toBe(1)
    })

    test('should reject zero', () => {
      expect(() => Schema.decodeSync(RecordIdSchema)(0)).toThrow()
    })
  })

  describe('UserIdSchema', () => {
    test('should accept valid user ID', () => {
      const result = Schema.decodeSync(UserIdSchema)('usr_123abc')
      expect(result as string).toBe('usr_123abc')
    })

    test('should accept UUID format', () => {
      const result = Schema.decodeSync(UserIdSchema)('550e8400-e29b-41d4-a716-446655440000')
      expect(result as string).toBe('550e8400-e29b-41d4-a716-446655440000')
    })

    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(UserIdSchema)('')).toThrow()
    })
  })

  describe('WorkspaceIdSchema', () => {
    test('should accept valid workspace ID', () => {
      const result = Schema.decodeSync(WorkspaceIdSchema)('ws_marketing')
      expect(result as string).toBe('ws_marketing')
    })

    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(WorkspaceIdSchema)('')).toThrow()
    })
  })

  describe('ComponentTemplateIdSchema', () => {
    test('should accept valid component template ID', () => {
      const result = Schema.decodeSync(ComponentTemplateIdSchema)('hero-section')
      expect(result as string).toBe('hero-section')
    })

    test('should accept simple component template ID', () => {
      const result = Schema.decodeSync(ComponentTemplateIdSchema)('hero')
      expect(result as string).toBe('hero')
    })

    test('should reject component template ID starting with number', () => {
      expect(() => Schema.decodeSync(ComponentTemplateIdSchema)('123-section')).toThrow()
    })

    test('should reject component template ID with uppercase', () => {
      expect(() => Schema.decodeSync(ComponentTemplateIdSchema)('Hero-Section')).toThrow()
    })

    test('should reject component template ID with underscores', () => {
      expect(() => Schema.decodeSync(ComponentTemplateIdSchema)('hero_section')).toThrow()
    })

    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(ComponentTemplateIdSchema)('')).toThrow()
    })
  })

  describe('BrandedViewIdSchema', () => {
    test('should accept valid view ID', () => {
      const result = Schema.decodeSync(BrandedViewIdSchema)('active_tasks')
      expect(result as string).toBe('active_tasks')
    })

    test('should accept view ID with numbers', () => {
      const result = Schema.decodeSync(BrandedViewIdSchema)('view2')
      expect(result as string).toBe('view2')
    })

    test('should reject view ID starting with number', () => {
      expect(() => Schema.decodeSync(BrandedViewIdSchema)('2view')).toThrow()
    })

    test('should reject view ID with hyphens', () => {
      expect(() => Schema.decodeSync(BrandedViewIdSchema)('active-tasks')).toThrow()
    })

    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(BrandedViewIdSchema)('')).toThrow()
    })
  })

  describe('Type safety (compile-time)', () => {
    // These tests verify that branded types prevent mixing different ID types
    // The type assertions are checked at compile time by TypeScript

    test('branded types should be distinguishable', () => {
      // Each branded ID should have a unique type
      // This is a runtime check that decoding works correctly
      const tableId = Schema.decodeSync(TableIdSchema)(1)
      const fieldId = Schema.decodeSync(FieldIdSchema)(1)

      // Both have the same runtime value but different types
      expect(tableId as number).toBe(1)
      expect(fieldId as number).toBe(1)

      // At compile time, TypeScript would error if you tried:
      // const wrongTableId: TableId = fieldId  // Error!
      // const wrongFieldId: FieldId = tableId  // Error!
    })
  })
})
