/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkNumberValues,
  checkUndeclaredFields,
  resolveMergeOn,
  SEEDABLE_SYSTEM_COLUMNS,
} from './seed-checks'
import type { LoadedSeedFile } from './seed-checks'
import type { SeedTableConfig } from './seed-config'

const tables: readonly SeedTableConfig[] = [
  { name: 'campagnes', fields: [{ name: 'code', type: 'single-line-text' }] },
]

const fileWith = (fields: Readonly<Record<string, unknown>>): readonly LoadedSeedFile[] => [
  {
    fileName: 'campagnes.yaml',
    table: 'campagnes',
    mergeOn: ['code'],
    records: [{ key: 'printemps', fields }],
  },
]

describe('checkUndeclaredFields', () => {
  test('admits created_at, the one system column a seed may set', () => {
    expect(SEEDABLE_SYSTEM_COLUMNS).toEqual(['created_at'])
    expect(
      checkUndeclaredFields(fileWith({ code: 'A', created_at: '2023-03-14T12:00:00Z' }), tables)
    ).toEqual([])
  })

  test('still refuses the engine-owned system columns', () => {
    const errors = checkUndeclaredFields(
      fileWith({ code: 'A', updated_at: '2023-03-14T12:00:00Z', deleted_at: null }),
      tables
    )
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('"campagnes" declares no field "updated_at"')
    expect(errors[1]).toContain('"campagnes" declares no field "deleted_at"')
  })

  test('refuses a field the table does not declare, naming the file and key', () => {
    expect(checkUndeclaredFields(fileWith({ revenue: 1 }), tables)).toEqual([
      'campagnes.yaml (key "printemps"): "campagnes" declares no field "revenue". Fields declared: code.',
    ])
  })
})

const proposals: SeedTableConfig = {
  name: 'proposals',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'code', type: 'single-line-text', unique: true },
  ],
}

const proposalsFile = (
  fields: Readonly<Record<string, unknown>>,
  mergeOn?: readonly string[]
): LoadedSeedFile => ({
  fileName: 'proposals.yaml',
  table: 'proposals',
  mergeOn,
  records: [{ key: 'p1', fields }],
})

describe('resolveMergeOn', () => {
  test("matches on the table's only unique field when every record fills it", () => {
    expect(resolveMergeOn(proposalsFile({ title: 'A', code: 'p1' }), proposals)).toEqual({
      ok: true,
      mergeOn: ['code'],
    })
  })

  test('refuses a record leaving the unique field absent, naming file, key, field and fix', () => {
    expect(resolveMergeOn(proposalsFile({ title: 'A' }), proposals)).toEqual({
      ok: false,
      error:
        'proposals.yaml (key "p1"): field "code" is empty, but --mode upsert matches rows on "code" ' +
        "(the table's only unique field). Fill it, or declare mergeOn in proposals.yaml.",
    })
  })

  test("refuses a blank string or null in the file's own mergeOn column", () => {
    const blank = resolveMergeOn(proposalsFile({ title: '  ' }, ['title']), proposals)
    expect(blank).toEqual({
      ok: false,
      error: expect.stringContaining("(the file's mergeOn). Fill it, or change mergeOn"),
    })
    const nulled = resolveMergeOn(proposalsFile({ title: 'A', code: null }, ['code']), proposals)
    expect(nulled).toEqual({ ok: false, error: expect.stringContaining('field "code" is empty') })
  })
})

const stock: readonly SeedTableConfig[] = [
  { name: 'stock', fields: [{ name: 'quantity', type: 'integer' }] },
]
const stockFile = (quantity: unknown): readonly LoadedSeedFile[] => [
  {
    fileName: 'stock.yaml',
    table: 'stock',
    mergeOn: undefined,
    records: [{ key: 'mugs', fields: { quantity } }],
  },
]

describe('checkNumberValues', () => {
  test('refuses a fraction for a whole-number column, naming the file, row, field and value', () => {
    expect(checkNumberValues(stockFile(2.5), stock)).toEqual([
      'stock.yaml (key "mugs"): Field \'quantity\' must be a whole number, not 2.5.',
    ])
  })

  test('accepts a whole number and the text of one', () => {
    expect(checkNumberValues(stockFile(7), stock)).toEqual([])
    expect(checkNumberValues(stockFile('7'), stock)).toEqual([])
  })
})
