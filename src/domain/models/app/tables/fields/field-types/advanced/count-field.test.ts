/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { CountFieldSchema } from './count-field'

/** A field filtered by `filters`, the rest of it fixed. */
const countFilteredBy = (filters: unknown) => ({
  id: 3,
  name: 'my_open_task_count',
  type: 'count' as const,
  relationshipField: 'tasks',
  filters,
})

describe('CountFieldSchema', () => {
  describe('valid values', () => {
    test('should accept valid count field', () => {
      // Given: A valid input
      const field = {
        id: 1,
        name: 'task_count',
        type: 'count' as const,
        relationshipField: 'tasks',

        // When: The value is validated against the schema
        // Then: Validation succeeds and the value is accepted
      }
      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with single filter condition', () => {
      // Given: A valid input with a single filter condition
      const field = {
        id: 1,
        name: 'completed_task_count',
        type: 'count' as const,
        relationshipField: 'tasks',
        filters: { field: 'status', operator: 'equals', value: 'completed' },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with AND filter group', () => {
      // Given: A valid input with AND filter group
      const field = {
        id: 1,
        name: 'high_priority_completed_count',
        type: 'count' as const,
        relationshipField: 'tasks',
        filters: {
          and: [
            { field: 'status', operator: 'equals', value: 'completed' },
            { field: 'priority', operator: 'equals', value: 'high' },
          ],
        },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with OR filter group', () => {
      // Given: A valid input with OR filter group
      const field = {
        id: 1,
        name: 'important_task_count',
        type: 'count' as const,
        relationshipField: 'tasks',
        filters: {
          or: [
            { field: 'priority', operator: 'equals', value: 'high' },
            { field: 'priority', operator: 'equals', value: 'urgent' },
          ],
        },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with nested filter groups', () => {
      // Given: A valid input with nested AND/OR filter groups
      const field = {
        id: 1,
        name: 'complex_count',
        type: 'count' as const,
        relationshipField: 'tasks',
        filters: {
          and: [
            { field: 'status', operator: 'equals', value: 'completed' },
            {
              or: [
                { field: 'priority', operator: 'equals', value: 'high' },
                { field: 'priority', operator: 'equals', value: 'urgent' },
              ],
            },
          ],
        },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with boolean filter value', () => {
      // Given: A valid input with boolean filter value
      const field = {
        id: 1,
        name: 'active_employee_count',
        type: 'count' as const,
        relationshipField: 'employees',
        filters: { field: 'is_active', operator: 'equals', value: true },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept count field with numeric filter value', () => {
      // Given: A valid input with numeric filter value
      const field = {
        id: 1,
        name: 'senior_employee_count',
        type: 'count' as const,
        relationshipField: 'employees',
        filters: { field: 'years_experience', operator: 'greaterThan', value: 5 },
      }

      const result = Schema.decodeSync(CountFieldSchema)(field)
      expect(result).toEqual(field)
    })
  })

  describe('invalid values', () => {
    test('should reject field without relationshipField', () => {
      // Given: An invalid input without relationshipField
      const field = {
        id: 1,
        name: 'task_count',
        type: 'count' as const,
      }

      expect(() => {
        // @ts-expect-error - Testing missing required property: relationshipField
        Schema.decodeSync(CountFieldSchema)(field)
      }).toThrow()
    })

    test('should reject field with empty relationshipField', () => {
      // Given: An invalid input with empty relationshipField
      const field = {
        id: 1,
        name: 'task_count',
        type: 'count' as const,
        relationshipField: '',
      }

      expect(() => {
        Schema.decodeSync(CountFieldSchema)(field)
      }).toThrow()
    })

    test('should reject field with wrong type', () => {
      // Given: An invalid input with wrong type
      const field = {
        id: 1,
        name: 'task_count',
        type: 'rollup' as const,
        relationshipField: 'tasks',
      }

      expect(() => {
        // @ts-expect-error - Testing wrong type
        Schema.decodeSync(CountFieldSchema)(field)
      }).toThrow()
    })
  })

  // A count is computed once for every reader, so a filter naming the reader
  // is refused when the config is read.
  // A literal value stays valid.
  describe('a filter comparing to $currentUser', () => {
    test('refuses equals $currentUser.id, naming the field', () => {
      expect(() =>
        Schema.decodeUnknownSync(CountFieldSchema)(
          countFilteredBy({ field: 'owner', operator: 'equals', value: '$currentUser.id' })
        )
      ).toThrow(/my_open_task_count[\s\S]*\$currentUser/)
    })

    test('refuses notEquals $currentUser.id, naming the field', () => {
      expect(() =>
        Schema.decodeUnknownSync(CountFieldSchema)(
          countFilteredBy({ field: 'owner', operator: 'notEquals', value: '$currentUser.id' })
        )
      ).toThrow(/my_open_task_count[\s\S]*\$currentUser/)
    })

    test('refuses a reference nested inside an and / or group', () => {
      expect(() =>
        Schema.decodeUnknownSync(CountFieldSchema)(
          countFilteredBy({
            and: [
              { field: 'status', operator: 'equals', value: 'approved' },
              { or: [{ field: 'owner_email', operator: 'equals', value: '$currentUser.email' }] },
            ],
          })
        )
      ).toThrow(/my_open_task_count[\s\S]*\$currentUser/)
    })

    test('still accepts the same filter on a literal value', () => {
      expect(() =>
        Schema.decodeUnknownSync(CountFieldSchema)(
          countFilteredBy({
            field: 'owner_email',
            operator: 'equals',
            value: 'ana.ruiz@example.com',
          })
        )
      ).not.toThrow()
    })
  })
})
