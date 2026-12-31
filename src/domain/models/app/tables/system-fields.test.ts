/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AUTHORSHIP_TABLE_COLUMNS,
  INTRINSIC_TABLE_COLUMNS,
  PROMOTED_SYSTEM_FIELD_NAMES,
  SYSTEM_FIELD_NAMES,
  isResolvableColumnName,
  isSystemFieldName,
} from './system-fields'

describe('INTRINSIC_TABLE_COLUMNS', () => {
  test('is exactly the four columns the DDL adds when undeclared', () => {
    // The DDL-side parity guard lives next to the generator that emits them
    // (`infrastructure/database/table-operations/intrinsic-column-parity.test.ts`);
    // this asserts the constant's own shape so a silent edit here is visible.
    expect([...INTRINSIC_TABLE_COLUMNS]).toEqual(['id', 'created_at', 'updated_at', 'deleted_at'])
  })
})

describe('isSystemFieldName', () => {
  test('admits every intrinsic column', () => {
    for (const name of INTRINSIC_TABLE_COLUMNS) {
      expect(isSystemFieldName(name)).toBe(true)
    }
  })

  test('admits the authorship columns', () => {
    for (const name of AUTHORSHIP_TABLE_COLUMNS) {
      expect(isSystemFieldName(name)).toBe(true)
    }
  })

  test('admits the camelCase spellings the record transformer promotes', () => {
    // `transformRecord` lifts `created_at` → `createdAt` (and the authorship
    // trio likewise) to the record ROOT, and the grid flattens root over
    // `fields`. So these are live row keys, not aliases.
    for (const name of PROMOTED_SYSTEM_FIELD_NAMES) {
      expect(isSystemFieldName(name)).toBe(true)
    }
  })

  test('rejects an author-declared field name', () => {
    // The whole point: a name outside the namespace must still be checked
    // against `fields[]` by the caller.
    expect(isSystemFieldName('title')).toBe(false)
    expect(isSystemFieldName('status')).toBe(false)
  })

  test('rejects a near-miss typo of a system name', () => {
    expect(isSystemFieldName('createdat')).toBe(false)
    expect(isSystemFieldName('created')).toBe(false)
    expect(isSystemFieldName('id_')).toBe(false)
  })

  test('is case-sensitive', () => {
    // `Id` is not a column any generator emits; admitting it would let a real
    // typo through.
    expect(isSystemFieldName('Id')).toBe(false)
    expect(isSystemFieldName('CREATED_AT')).toBe(false)
  })
})

describe('SYSTEM_FIELD_NAMES', () => {
  test('is the union of the three sources and nothing else', () => {
    expect([...SYSTEM_FIELD_NAMES].sort()).toEqual(
      [
        ...INTRINSIC_TABLE_COLUMNS,
        ...AUTHORSHIP_TABLE_COLUMNS,
        ...PROMOTED_SYSTEM_FIELD_NAMES,
      ].sort()
    )
  })

  test('omits `deletedAt`, which no surface exposes', () => {
    // `transformRecord` destructures `created_by`/`updated_by`/`deleted_by` and
    // the two timestamps out of the record, but NOT `deleted_at` — it stays
    // inside `fields`, so the row key remains snake_case. Admitting a
    // `deletedAt` spelling would accept a reference that resolves to nothing.
    expect(isSystemFieldName('deletedAt')).toBe(false)
  })
})

describe('isResolvableColumnName', () => {
  const declared: ReadonlySet<string> = new Set(['kind', 'email'])

  test('accepts an author-declared field', () => {
    expect(isResolvableColumnName(declared, 'kind')).toBe(true)
    expect(isResolvableColumnName(declared, 'email')).toBe(true)
  })

  test('accepts a system column absent from the declared set', () => {
    // A record filter commonly targets `field: 'id'`, which no
    // config declares. Refusing it would refuse to boot apps already in use.
    expect(isResolvableColumnName(declared, 'id')).toBe(true)
    expect(isResolvableColumnName(declared, 'created_at')).toBe(true)
    expect(isResolvableColumnName(declared, 'createdBy')).toBe(true)
  })

  test('refuses a name that is neither declared nor a system column', () => {
    // The transposition this whole check exists for: `knid` for `kind`. On
    // SQLite an unrefused `"knid"` degrades to a string LITERAL, so the
    // predicate stops narrowing and a `record/delete` empties the table.
    expect(isResolvableColumnName(declared, 'knid')).toBe(false)
    expect(isResolvableColumnName(declared, 'emial')).toBe(false)
  })

  test('refuses everything but the system namespace when nothing is declared', () => {
    const none: ReadonlySet<string> = new Set()
    expect(isResolvableColumnName(none, 'id')).toBe(true)
    expect(isResolvableColumnName(none, 'kind')).toBe(false)
  })

  test('is case-sensitive, so a wrong-case field is refused', () => {
    // `Kind` is not the emitted column; admitting it would let a real typo
    // through to an identifier that resolves to nothing.
    expect(isResolvableColumnName(declared, 'Kind')).toBe(false)
  })
})
