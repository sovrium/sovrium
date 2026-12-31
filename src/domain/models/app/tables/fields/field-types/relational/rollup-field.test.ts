/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { RollupFieldSchema } from './rollup-field'

/** A field filtered by `filters`, the rest of it fixed. */
const rollupFilteredBy = (filters: unknown) => ({
  id: 3,
  name: 'approved_by_me_total',
  type: 'rollup' as const,
  relationshipField: 'lines',
  relatedField: 'amount',
  aggregation: 'SUM',
  filters,
})

describe('RollupFieldSchema', () => {
  describe('valid values', () => {
    test('should accept valid rollup field', () => {
      // Given: A valid input
      const field = {
        id: 1,
        name: 'total',
        type: 'rollup' as const,
        relationshipField: 'orders',
        relatedField: 'amount',
        aggregation: 'SUM',

        // When: The value is validated against the schema
        // Then: Validation succeeds and the value is accepted
      }
      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with single filter condition', () => {
      // Given: A valid input with a single filter condition
      const field = {
        id: 1,
        name: 'completed_hours',
        type: 'rollup' as const,
        relationshipField: 'project_id',
        relatedField: 'hours',
        aggregation: 'sum',
        filters: { field: 'status', operator: 'equals', value: 'completed' },
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with AND filter group', () => {
      // Given: A valid input with AND filter group
      const field = {
        id: 1,
        name: 'priority_completed_hours',
        type: 'rollup' as const,
        relationshipField: 'project_id',
        relatedField: 'hours',
        aggregation: 'sum',
        filters: {
          and: [
            { field: 'status', operator: 'equals', value: 'completed' },
            { field: 'priority', operator: 'equals', value: 'high' },
          ],
        },
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with OR filter group', () => {
      // Given: A valid input with OR filter group
      const field = {
        id: 1,
        name: 'urgent_hours',
        type: 'rollup' as const,
        relationshipField: 'project_id',
        relatedField: 'hours',
        aggregation: 'sum',
        filters: {
          or: [
            { field: 'priority', operator: 'equals', value: 'high' },
            { field: 'priority', operator: 'equals', value: 'urgent' },
          ],
        },
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with nested filter groups', () => {
      // Given: A valid input with nested filter groups
      const field = {
        id: 1,
        name: 'complex_hours',
        type: 'rollup' as const,
        relationshipField: 'project_id',
        relatedField: 'hours',
        aggregation: 'sum',
        filters: {
          and: [
            { field: 'status', operator: 'equals', value: 'active' },
            {
              or: [
                { field: 'priority', operator: 'equals', value: 'high' },
                { field: 'priority', operator: 'equals', value: 'urgent' },
              ],
            },
          ],
        },
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with format', () => {
      // Given: A valid input with format
      const field = {
        id: 1,
        name: 'total_revenue',
        type: 'rollup' as const,
        relationshipField: 'invoices',
        relatedField: 'amount',
        aggregation: 'sum',
        format: 'currency',
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept rollup field with all optional properties', () => {
      // Given: A valid input with all optional properties
      const field = {
        id: 1,
        name: 'completed_revenue',
        type: 'rollup' as const,
        relationshipField: 'invoices',
        relatedField: 'amount',
        aggregation: 'sum',
        format: 'currency',
        filters: { field: 'status', operator: 'equals', value: 'paid' },
      }

      const result = Schema.decodeSync(RollupFieldSchema)(field)
      expect(result).toEqual(field)
    })
  })

  describe('invalid values', () => {
    test('should reject field without relationshipField', () => {
      // Given: An invalid input without relationshipField
      const field = {
        id: 1,
        name: 'total',
        type: 'rollup' as const,
        relatedField: 'amount',
        aggregation: 'sum',
      }

      expect(() => {
        // @ts-expect-error - Testing missing required property: relationshipField
        Schema.decodeSync(RollupFieldSchema)(field)
      }).toThrow()
    })

    test('should reject field without aggregation', () => {
      // Given: An invalid input without aggregation
      const field = {
        id: 1,
        name: 'total',
        type: 'rollup' as const,
        relationshipField: 'orders',
        relatedField: 'amount',
      }

      expect(() => {
        // @ts-expect-error - Testing missing required property: aggregation
        Schema.decodeSync(RollupFieldSchema)(field)
      }).toThrow()
    })
  })
})

/**
 * A rollup over money is money, so it accepts the same five display properties
 * as a formula; inheriting them from the source field is a rendering rule, not
 * a schema one.
 */
describe('RollupFieldSchema currency display', () => {
  const decode = Schema.decodeUnknownSync(RollupFieldSchema)
  const base = {
    id: 3,
    name: 'total_paid',
    type: 'rollup' as const,
    relationshipField: 'lines',
    relatedField: 'amount',
    aggregation: 'SUM',
  }

  test('should accept a currency code beside format: currency', () => {
    const field = { ...base, format: 'currency', currency: 'EUR' }

    expect(decode(field)).toEqual(field)
  })

  test('should accept the full currency display set', () => {
    const field = {
      ...base,
      currency: 'EUR',
      precision: 0,
      symbolPosition: 'after' as const,
      negativeFormat: 'parentheses' as const,
      thousandsSeparator: 'space' as const,
    }

    expect(decode(field)).toEqual(field)
  })

  test('should stay valid with no display property declared', () => {
    expect(decode(base)).toEqual(base)
  })

  test('should reject a currency code that is not ISO 4217', () => {
    expect(() => decode({ ...base, currency: 'eur' })).toThrow()
    expect(() => decode({ ...base, currency: 'EURO' })).toThrow()
  })

  test('should reject a precision outside the shared 0-10 range', () => {
    expect(() => decode({ ...base, precision: 11 })).toThrow()
  })

  test('should still reject an undeclared display key', () => {
    expect(() =>
      decode({ ...base, currencySymbol: 'EUR' }, { onExcessProperty: 'error' })
    ).toThrow()
  })

  // A rollup is computed once for every reader, so a filter naming the reader
  // is refused when the config is read.
  // A literal value stays valid.
  describe('a filter comparing to $currentUser', () => {
    test('refuses equals $currentUser.id, naming the field', () => {
      expect(() =>
        Schema.decodeUnknownSync(RollupFieldSchema)(
          rollupFilteredBy({ field: 'owner', operator: 'equals', value: '$currentUser.id' })
        )
      ).toThrow(/approved_by_me_total[\s\S]*\$currentUser/)
    })

    test('refuses notEquals $currentUser.id, naming the field', () => {
      expect(() =>
        Schema.decodeUnknownSync(RollupFieldSchema)(
          rollupFilteredBy({ field: 'owner', operator: 'notEquals', value: '$currentUser.id' })
        )
      ).toThrow(/approved_by_me_total[\s\S]*\$currentUser/)
    })

    test('refuses a reference nested inside an and / or group', () => {
      expect(() =>
        Schema.decodeUnknownSync(RollupFieldSchema)(
          rollupFilteredBy({
            and: [
              { field: 'status', operator: 'equals', value: 'approved' },
              { or: [{ field: 'owner_email', operator: 'equals', value: '$currentUser.email' }] },
            ],
          })
        )
      ).toThrow(/approved_by_me_total[\s\S]*\$currentUser/)
    })

    test('still accepts the same filter on a literal value', () => {
      expect(() =>
        Schema.decodeUnknownSync(RollupFieldSchema)(
          rollupFilteredBy({
            field: 'owner_email',
            operator: 'equals',
            value: 'ana.ruiz@example.com',
          })
        )
      ).not.toThrow()
    })
  })
})
