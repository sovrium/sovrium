/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formulaColumnsReshaped,
  generatedColumnReadsRetypedColumn,
  isTableDefinitionUnchanged,
} from './table-definition-drift'
import type { Table } from '@/domain/models/app/tables'

// Minimal, structurally-valid table definitions. `isTableDefinitionUnchanged`
// only reads `.name` and canonicalizes the whole object, so a focused shape is
// sufficient.
const newsletterSignups = {
  id: 1,
  name: 'newsletter_signups',
  fields: [
    { id: 1, name: 'email', type: 'email', required: true, unique: true },
    { id: 2, name: 'source', type: 'single-line-text' },
  ],
} as unknown as Table

const previousSchemaOf = (
  ...tables: readonly object[]
): { readonly tables: readonly object[] } => ({
  tables,
})

describe('isTableDefinitionUnchanged', () => {
  test('returns true when the previous table definition is byte-identical', () => {
    const previous = previousSchemaOf(structuredClone(newsletterSignups))
    expect(isTableDefinitionUnchanged(newsletterSignups, previous)).toBe(true)
  })

  test('tolerates JSONB key reordering of the stored snapshot (order-independent)', () => {
    // Same content, but every object has its keys in a different order — this is
    // exactly what Postgres JSONB does to the stored snapshot.
    const reordered = {
      name: 'newsletter_signups',
      fields: [
        { unique: true, type: 'email', name: 'email', required: true, id: 1 },
        { type: 'single-line-text', name: 'source', id: 2 },
      ],
      id: 1,
    }
    expect(isTableDefinitionUnchanged(newsletterSignups, previousSchemaOf(reordered))).toBe(true)
  })

  test('returns false when a constraint-only property changed (unique removed)', () => {
    const previous = previousSchemaOf({
      id: 1,
      name: 'newsletter_signups',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'source', type: 'single-line-text' },
      ],
    })
    expect(isTableDefinitionUnchanged(newsletterSignups, previous)).toBe(false)
  })

  test('returns false when there is no previous schema', () => {
    expect(isTableDefinitionUnchanged(newsletterSignups, undefined)).toBe(false)
  })

  test('returns false when no previous table matches by name', () => {
    const previous = previousSchemaOf({ id: 9, name: 'feedback', fields: [] })
    expect(isTableDefinitionUnchanged(newsletterSignups, previous)).toBe(false)
  })
})

const lineItems = (formulas: readonly object[]) =>
  ({
    id: 5,
    name: 'line_items',
    fields: [
      { id: 1, name: 'quantity', type: 'integer' },
      { id: 2, name: 'unit_price', type: 'integer' },
      ...formulas,
    ],
  }) as unknown as Table
const subtotal = {
  id: 3,
  name: 'subtotal',
  type: 'formula',
  formula: 'quantity * unit_price',
  resultType: 'number',
}
const total = (formula: string) => ({
  id: 4,
  name: 'total_due',
  type: 'formula',
  formula,
  resultType: 'number',
})

describe('formulaColumnsReshaped', () => {
  test('a generated formula moving to the trigger path reshapes its column', () => {
    expect(
      formulaColumnsReshaped(
        lineItems([subtotal, total('subtotal + 5')]),
        lineItems([subtotal]),
        'sqlite'
      )
    ).toBe(true)
  })

  test('a trigger formula edited in place keeps its column shape', () => {
    expect(
      formulaColumnsReshaped(
        lineItems([subtotal, total('subtotal + 8')]),
        lineItems([subtotal, total('subtotal + 5')]),
        'sqlite'
      )
    ).toBe(false)
  })

  test('an unchanged table, or no previous definition, reshapes nothing', () => {
    expect(formulaColumnsReshaped(lineItems([subtotal]), lineItems([subtotal]), 'sqlite')).toBe(
      false
    )
    expect(formulaColumnsReshaped(lineItems([subtotal]), undefined, 'sqlite')).toBe(false)
  })
})

/** A disk-usage table whose generated formula reads two byte counts. */
const disks = (bytes: 'integer' | 'number'): Table =>
  ({
    id: 1,
    name: 'disks',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      { id: 2, name: 'used_bytes', type: bytes },
      { id: 3, name: 'quota_bytes', type: 'integer' },
      {
        id: 4,
        name: 'used_pct',
        type: 'formula',
        formula: 'used_bytes * 100 / quota_bytes',
        resultType: 'decimal',
      },
    ],
  }) as unknown as Table

describe('generatedColumnReadsRetypedColumn', () => {
  const live = new Map([
    ['label', { dataType: 'character varying' }],
    ['used_bytes', { dataType: 'integer' }],
    ['quota_bytes', { dataType: 'integer' }],
    ['used_pct', { dataType: 'numeric' }],
  ])

  test('a column a generated formula reads, changing type, forces a rebuild on PostgreSQL', () => {
    expect(generatedColumnReadsRetypedColumn(disks('number'), live, 'postgres')).toBe(true)
  })

  test('the same table with no type change, or on SQLite, does not', () => {
    expect(generatedColumnReadsRetypedColumn(disks('integer'), live, 'postgres')).toBe(false)
    expect(generatedColumnReadsRetypedColumn(disks('number'), live, 'sqlite')).toBe(false)
  })

  test('a type change on a column no generated formula reads does not', () => {
    const relabelled = new Map([...live, ['label', { dataType: 'integer' }]])
    expect(generatedColumnReadsRetypedColumn(disks('integer'), relabelled, 'postgres')).toBe(false)
  })
})
