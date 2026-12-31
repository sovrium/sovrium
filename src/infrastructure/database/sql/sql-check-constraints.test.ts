/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  generateArrayConstraints,
  generateBarcodeConstraints,
  generateColorConstraints,
  generateMultiSelectConstraints,
  generateMultipleAttachmentsConstraints,
  generateNumericConstraints,
} from './sql-check-constraints'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * Dialect-flip pairs for the CHECK-constraint generators that emit different
 * SQL per dialect. Each generator has a PG variant and a SQLite variant; the
 * pair locks both outputs. The engine is an argument, so each case names the
 * one it asserts.
 */

describe('generateArrayConstraints — array_length vs json_array_length', () => {
  const arrayField = [
    {
      name: 'tags',
      type: 'array',
      maxItems: 5,
    },
  ] as unknown as readonly Fields[number][]

  test('postgres: uses array_length(col, 1)', () => {
    const result = generateArrayConstraints(arrayField, 'postgres')
    expect(result).toEqual([
      'CONSTRAINT check_tags_max_items CHECK (array_length(tags, 1) IS NULL OR array_length(tags, 1) <= 5)',
    ])
  })

  test('sqlite: uses json_array_length(col)', () => {
    const result = generateArrayConstraints(arrayField, 'sqlite')
    expect(result).toEqual([
      'CONSTRAINT check_tags_max_items CHECK (json_array_length(tags) IS NULL OR json_array_length(tags) <= 5)',
    ])
    expect(result[0]).not.toContain('array_length(tags, 1)')
  })
})

describe('generateMultipleAttachmentsConstraints — jsonb_array_length vs json_array_length', () => {
  const attachmentsField = [
    {
      name: 'documents',
      type: 'multiple-attachments',
      maxFiles: 20,
    },
  ] as unknown as readonly Fields[number][]

  test('postgres: uses jsonb_array_length', () => {
    const result = generateMultipleAttachmentsConstraints(attachmentsField, 'postgres')
    expect(result).toEqual([
      'CONSTRAINT check_documents_max_files CHECK (jsonb_array_length(documents) IS NULL OR jsonb_array_length(documents) <= 20)',
    ])
  })

  test('sqlite: uses json_array_length (built-in JSON1)', () => {
    // SQLite has no `jsonb_array_length`: a CHECK that calls it is refused when
    // the table is created, and the app does not boot.
    const result = generateMultipleAttachmentsConstraints(attachmentsField, 'sqlite')
    expect(result).toEqual([
      'CONSTRAINT check_documents_max_files CHECK (json_array_length(documents) IS NULL OR json_array_length(documents) <= 20)',
    ])
    expect(result[0]).not.toContain('jsonb_array_length')
  })
})

describe('generateColorConstraints — regex vs GLOB', () => {
  const colorField = [
    {
      name: 'theme_color',
      type: 'color',
    },
  ] as unknown as readonly Fields[number][]

  test('postgres: uses regex match (~) with hex character class', () => {
    const result = generateColorConstraints(colorField, 'postgres')
    expect(result).toEqual([
      "CONSTRAINT check_theme_color_format CHECK (theme_color ~ '^#[0-9a-fA-F]{6}$')",
    ])
  })

  test('sqlite: uses GLOB with explicit per-character classes', () => {
    const result = generateColorConstraints(colorField, 'sqlite')
    expect(result).toEqual([
      "CONSTRAINT check_theme_color_format CHECK (theme_color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]')",
    ])
    expect(result[0]).not.toContain(' ~ ')
  })
})

describe('generateBarcodeConstraints — regex vs GLOB (with relaxed degradation)', () => {
  test('postgres: EAN-13 uses regex with quantifier', () => {
    const result = generateBarcodeConstraints(
      [{ name: 'sku', type: 'barcode', format: 'EAN-13' }] as unknown as readonly Fields[number][],
      'postgres'
    )
    expect(result).toEqual(["CONSTRAINT check_sku_format CHECK (sku ~ '^[0-9]{13}$')"])
  })

  test('sqlite: EAN-13 uses GLOB with 13 explicit digit classes', () => {
    const result = generateBarcodeConstraints(
      [{ name: 'sku', type: 'barcode', format: 'EAN-13' }] as unknown as readonly Fields[number][],
      'sqlite'
    )
    expect(result).toEqual([
      "CONSTRAINT check_sku_format CHECK (sku GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')",
    ])
    expect(result[0]).not.toContain(' ~ ')
  })

  test('sqlite: CODE-128 has no GLOB representation — degrades to LENGTH > 0', () => {
    const result = generateBarcodeConstraints(
      [
        { name: 'code', type: 'barcode', format: 'CODE-128' },
      ] as unknown as readonly Fields[number][],
      'sqlite'
    )
    expect(result).toEqual(['CONSTRAINT check_code_format CHECK (LENGTH(code) > 0)'])
  })

  test('sqlite: unknown format drops the constraint (same as PG)', () => {
    const result = generateBarcodeConstraints(
      [
        { name: 'code', type: 'barcode', format: 'UNKNOWN-FORMAT' },
      ] as unknown as readonly Fields[number][],
      'sqlite'
    )
    expect(result).toEqual([])
  })
})

describe('generateMultiSelectConstraints — PG-only contained-by; SQLite drops constraint', () => {
  const multiSelectField = [
    {
      name: 'tags',
      type: 'multi-select',
      options: ['work', 'personal', "with 'apostrophe"],
    },
  ] as unknown as readonly Fields[number][]

  test('postgres: uses native array contained-by operator', () => {
    const result = generateMultiSelectConstraints(multiSelectField, 'postgres')
    expect(result).toEqual([
      "CONSTRAINT check_tags_options CHECK (tags <@ ARRAY['work', 'personal', 'with ''apostrophe']::text[])",
    ])
  })

  test('sqlite: drops the constraint entirely (degraded — application-layer validation only)', () => {
    // SQLite prohibits subqueries in CHECK constraints
    // (`subqueries prohibited in CHECK constraints` at CREATE TABLE time).
    // The only semantically-equivalent SQL idiom for "every JSON-array element
    // is in a fixed allowlist" uses `NOT EXISTS (SELECT 1 FROM json_each(...))`,
    // which is prohibited. The constraint is dropped on SQLite (matches
    // CODE-128 barcode and other partial-degradation patterns).
    const result = generateMultiSelectConstraints(multiSelectField, 'sqlite')
    expect(result).toEqual([])
  })

  // object-form `{ value, label }`
  // options (label may be a $t: key) mixed with bare strings — the member
  // CHECK must be built on the option VALUE, never the display label.
  test('postgres: object options normalize to their VALUE in the member CHECK', () => {
    const objectOptionField = [
      {
        name: 'tags',
        type: 'multi-select',
        options: [
          { value: 'tech', label: '$t:tagTech' },
          { value: 'news', label: 'News' },
          'howto',
        ],
      },
    ] as unknown as readonly Fields[number][]
    const result = generateMultiSelectConstraints(objectOptionField, 'postgres')
    expect(result).toEqual([
      "CONSTRAINT check_tags_options CHECK (tags <@ ARRAY['tech', 'news', 'howto']::text[])",
    ])
  })
})

describe('generateNumericConstraints — number is an alias of decimal', () => {
  test('a number field with min and max gets the same range check as a decimal', () => {
    const fields = [
      { id: 1, name: 'weight', type: 'number', min: 0, max: 10 },
      { id: 2, name: 'price', type: 'decimal', min: 0, max: 10 },
    ] as unknown as Fields
    const [number, decimal] = generateNumericConstraints(fields)
    expect(number).toBe('CONSTRAINT check_weight_range CHECK (weight >= 0 AND weight <= 10)')
    expect(decimal).toBe('CONSTRAINT check_price_range CHECK (price >= 0 AND price <= 10)')
  })
})
