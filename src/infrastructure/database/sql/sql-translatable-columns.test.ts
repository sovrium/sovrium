/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collapsedValueDdl,
  generateTranslatableConstraints,
  recordLanguagesOf,
  sqliteMapColumns,
  sqliteTranslatableCopyExpression,
  stampRecordLanguages,
  translatableDefaultClause,
  withTranslatableToggle,
  translatableUsingClause,
} from './sql-translatable-columns'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'

/** The catalogue's `name` field, stamped with English then French. */
const stamped = (field: Record<string, unknown>): Fields[number] => {
  const table = { id: 1, name: 'products', fields: [field] } as unknown as Table
  return stampRecordLanguages([table], ['en', 'fr'])[0]!.fields[0]!
}

const translatable = stamped({ id: 2, name: 'name', type: 'single-line-text', translatable: true })
const plain = stamped({ id: 2, name: 'name', type: 'single-line-text' })

describe('stampRecordLanguages', () => {
  test('stamps text fields only, and nothing when the app declares no languages', () => {
    expect(recordLanguagesOf(translatable)).toEqual(['en', 'fr'])
    expect(recordLanguagesOf(stamped({ id: 3, name: 'n', type: 'integer' }))).toEqual([])
    const table = { id: 1, name: 't', fields: [{ id: 1, name: 'x', type: 'long-text' }] }
    expect(stampRecordLanguages([table as unknown as Table], [])[0]).toBe(table as never)
  })

  test('keeps the stamp out of the serialised field', () => {
    expect(JSON.stringify(translatable)).not.toContain('en')
  })
})

describe('translatableDefaultClause', () => {
  test('writes a string default under the default language, as jsonb on PostgreSQL', () => {
    const withDefault = stamped({ ...translatable, default: 'Untitled' })
    expect(translatableDefaultClause(withDefault, 'postgres')).toBe(
      ` DEFAULT '{"en":"Untitled"}'::jsonb`
    )
  })

  test('writes a map default as JSON text on SQLite', () => {
    const withDefault = stamped({ ...translatable, default: { en: 'A', fr: 'B' } })
    expect(translatableDefaultClause(withDefault, 'sqlite')).toBe(` DEFAULT '{"en":"A","fr":"B"}'`)
  })

  test('leaves a field that is not translatable to the generic clause', () => {
    expect(translatableDefaultClause(plain, 'sqlite')).toBeUndefined()
  })
})

describe('generateTranslatableConstraints', () => {
  test('checks the column holds JSON on SQLite only', () => {
    expect(generateTranslatableConstraints([translatable], 'sqlite')).toEqual([
      'CONSTRAINT check_name_languages CHECK (json_valid(name))',
    ])
    expect(generateTranslatableConstraints([translatable], 'postgres')).toEqual([])
  })
})

const types = (normalizedExisting: string, normalizedTarget: string) => ({
  normalizedExisting,
  normalizedTarget,
})

describe('translatableUsingClause', () => {
  test('wraps a text value under the default language when turned on', () => {
    expect(translatableUsingClause(translatable, '"name"', types('varchar', 'jsonb'), false)).toBe(
      ` USING CASE WHEN "name" IS NULL OR "name" = '' THEN NULL ELSE jsonb_build_object('en', "name") END`
    )
  })

  test('collapses to the default language, else the next, when turned off', () => {
    expect(translatableUsingClause(plain, '"name"', types('jsonb', 'varchar'), true)).toBe(
      ` USING COALESCE(NULLIF("name"->>'en', ''), NULLIF("name"->>'fr', ''))`
    )
  })

  test('is undefined for any other conversion', () => {
    expect(translatableUsingClause(plain, '"name"', types('text', 'varchar'), true)).toBeUndefined()
  })

  test('is undefined for a jsonb column that never held languages', () => {
    expect(translatableUsingClause(plain, '"name"', types('jsonb', 'text'), false)).toBeUndefined()
  })
})

describe('collapsedValueDdl', () => {
  test('reads the default language, else the next, on either engine', () => {
    expect(collapsedValueDdl(plain, 'sqlite')).toBe(
      `COALESCE(NULLIF(json_extract(name, '$."en"'), ''), NULLIF(json_extract(name, '$."fr"'), ''))`
    )
    expect(collapsedValueDdl(plain, 'postgres')).toBe(
      `COALESCE(NULLIF(name->>'en', ''), NULLIF(name->>'fr', ''))`
    )
  })
})

describe('withTranslatableToggle', () => {
  test('drops the default and the per-language indexes before a collapse, then restores it', () => {
    const withDefault = stamped({ ...plain, default: 'x' })
    expect(withTranslatableToggle('products', withDefault, 'jsonb', 'ALTER')).toEqual([
      'DROP INDEX IF EXISTS idx_products_name_en',
      'DROP INDEX IF EXISTS products_name_en_key',
      'DROP INDEX IF EXISTS idx_products_name_fr',
      'DROP INDEX IF EXISTS products_name_fr_key',
      'ALTER TABLE products ALTER COLUMN name DROP DEFAULT',
      'ALTER',
      `ALTER TABLE products ALTER COLUMN name SET DEFAULT 'x'`,
    ])
  })

  test('restores a string default as a map when turned on', () => {
    const withDefault = stamped({ ...translatable, default: 'x' })
    expect(withTranslatableToggle('products', withDefault, 'character varying', 'ALTER')).toEqual([
      'ALTER TABLE products ALTER COLUMN name DROP DEFAULT',
      'ALTER',
      `ALTER TABLE products ALTER COLUMN name SET DEFAULT '{"en":"x"}'::jsonb`,
    ])
  })

  test('returns the statement alone when the field keeps its shape', () => {
    expect(withTranslatableToggle('products', translatable, 'jsonb', 'ALTER')).toEqual(['ALTER'])
  })
})

describe('sqliteTranslatableCopyExpression', () => {
  test('wraps a plain column, collapses a map column, copies an unchanged one', () => {
    expect(sqliteTranslatableCopyExpression(translatable, false)).toContain("json_object('en'")
    expect(sqliteTranslatableCopyExpression(plain, true)).toBe(
      `COALESCE(NULLIF(json_extract(name, '$."en"'), ''), NULLIF(json_extract(name, '$."fr"'), ''))`
    )
    expect(sqliteTranslatableCopyExpression(translatable, true)).toBeUndefined()
  })

  test('reads the map columns from a CREATE TABLE text', () => {
    expect([...sqliteMapColumns('CHECK (json_valid("name")), CHECK (json_valid(body))')]).toEqual([
      'name',
      'body',
    ])
  })
})
