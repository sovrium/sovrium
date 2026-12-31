/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fieldSubmitIdentifier,
  validateConditionalFieldReferences,
  validateConditionalOperatorTypes,
} from './form-conditional-logic-validation'

const tables = [
  {
    name: 'guests',
    fields: [
      { name: 'party_size', type: 'integer' },
      { name: 'arrival', type: 'date' },
      { name: 'diet', type: 'single-line-text' },
    ],
  },
]

/** A guest form bound to `guests`, asking `fields`. */
const guestForm = (fields: ReadonlyArray<Record<string, unknown>>) => [
  { name: 'rsvp', submitTo: { table: 'guests' }, fields: fields as never },
]

describe('fieldSubmitIdentifier', () => {
  test('answers a table field by its column, a section by nothing, others by name', () => {
    expect(fieldSubmitIdentifier({ kind: 'table-field', column: 'diet' })).toBe('diet')
    expect(fieldSubmitIdentifier({ kind: 'section', name: 'intro' })).toBeUndefined()
    expect(fieldSubmitIdentifier({ kind: 'calculation', name: 'total' })).toBe('total')
  })
})

describe('validateConditionalFieldReferences', () => {
  test('accepts a condition reading another field of the form', () => {
    expect(
      validateConditionalFieldReferences(
        guestForm([
          { kind: 'table-field', column: 'diet' },
          {
            kind: 'table-field',
            column: 'arrival',
            visibleWhen: { field: 'diet', operator: 'eq', value: 'vegan' },
          },
        ])
      )
    ).toBeUndefined()
  })

  test('refuses a nested rule reading an unknown field, naming the property', () => {
    expect(
      validateConditionalFieldReferences(
        guestForm([
          {
            kind: 'table-field',
            column: 'diet',
            requiredWhen: { and: [{ or: [{ field: 'ghost', operator: 'eq', value: 1 }] }] },
          },
        ])
      )
    ).toBe("forms[0] 'rsvp' fields[0] 'diet': requiredWhen references unknown field 'ghost'")
  })

  test('refuses an enabledWhen reading the field itself', () => {
    expect(
      validateConditionalFieldReferences(
        guestForm([
          {
            kind: 'table-field',
            column: 'diet',
            enabledWhen: { field: 'diet', operator: 'eq', value: 'x' },
          },
        ])
      )
    ).toBe("forms[0] 'rsvp' fields[0] 'diet': enabledWhen reads 'diet', the field itself")
  })
})

describe('validateConditionalOperatorTypes', () => {
  test('accepts an ordered operator on a date column', () => {
    expect(
      validateConditionalOperatorTypes(
        guestForm([
          { kind: 'table-field', column: 'arrival' },
          {
            kind: 'table-field',
            column: 'diet',
            visibleWhen: { field: 'arrival', operator: 'gt', value: '2026-01-01' },
          },
        ]),
        tables
      )
    ).toBeUndefined()
  })

  test('refuses an ordered operator on a text column, naming its type', () => {
    expect(
      validateConditionalOperatorTypes(
        guestForm([
          { kind: 'table-field', column: 'diet' },
          {
            kind: 'table-field',
            column: 'arrival',
            visibleWhen: { field: 'diet', operator: 'lt', value: 'b' },
          },
        ]),
        tables
      )
    ).toBe(
      "forms[0] 'rsvp' fields[1]: visibleWhen uses operator 'lt' on field 'diet' of type 'single-line-text' — lt requires a numeric or date field"
    )
  })

  test('refuses an ordered operator on a standalone text question', () => {
    expect(
      validateConditionalOperatorTypes(
        [
          {
            name: 'quiz',
            submitTo: {},
            fields: [
              { kind: 'standalone', name: 'nick', inputType: 'single-line-text' },
              {
                kind: 'standalone',
                name: 'age',
                inputType: 'number',
                visibleWhen: { field: 'nick', operator: 'gte', value: 'a' },
              },
            ],
          },
        ],
        []
      )
    ).toContain("operator 'gte' on field 'nick'")
  })
})
