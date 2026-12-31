/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  DEFAULT_SEED_MODE,
  SEED_MODES,
  SeedFileSchema,
  findDuplicateKeys,
  parseSeedMode,
  resolveSeedTableName,
  type SeedFile,
} from './seed-file'

const decode = Schema.decodeUnknownResult(SeedFileSchema)

describe('SeedFileSchema', () => {
  test('accepts a minimal file with only records', () => {
    const result = decode({
      records: [{ key: 'acme', fields: { name: 'Acme Corp' } }],
    })
    expect(result._tag).toBe('Success')
  })

  test('accepts an explicit table and mergeOn', () => {
    const result = decode({
      table: 'companies',
      mergeOn: ['name'],
      records: [{ key: 'acme', fields: { name: 'Acme Corp' } }],
    })
    expect(result._tag).toBe('Success')
  })

  test('says whether its records are samples, and takes nothing but yes or no', () => {
    expect(decode({ sample: false, records: [] })).toMatchObject({
      _tag: 'Success',
      success: { sample: false },
    })
    expect(decode({ sample: 'no', records: [] })._tag).toBe('Failure')
  })

  test('accepts an empty records list', () => {
    // Under --mode replace this means "this table should end up empty", which
    // is a real intent for a table the app populates at runtime.
    expect(decode({ records: [] })._tag).toBe('Success')
  })

  test('accepts heterogeneous field value types', () => {
    const result = decode({
      records: [
        {
          key: 'acme-renewal',
          fields: {
            name: 'Acme renewal',
            value: 48_000,
            active: true,
            tags: ['@tags.urgent', '@tags.billing'],
            notes: null,
          },
        },
      ],
    })
    expect(result._tag).toBe('Success')
  })

  test('rejects a missing records list', () => {
    expect(decode({ table: 'companies' })._tag).toBe('Failure')
  })

  test('rejects a key with characters that cannot appear in a reference', () => {
    // The key must round-trip through `@<table>.<key>`. A key containing a dot
    // or a space could not be referenced unambiguously, so accepting it here
    // would produce a row nothing can point at.
    expect(decode({ records: [{ key: 'acme corp', fields: {} }] })._tag).toBe('Failure')
    expect(decode({ records: [{ key: 'acme.corp', fields: {} }] })._tag).toBe('Failure')
    expect(decode({ records: [{ key: '-acme', fields: {} }] })._tag).toBe('Failure')
    expect(decode({ records: [{ key: '', fields: {} }] })._tag).toBe('Failure')
  })

  test('rejects an empty mergeOn list', () => {
    // `mergeOn: []` is not "no merge key" — it is an upsert that matches every
    // row, which would overwrite the whole table on the first replay.
    expect(decode({ mergeOn: [], records: [] })._tag).toBe('Failure')
  })

  test('rejects a record missing its fields object', () => {
    expect(decode({ records: [{ key: 'acme' }] })._tag).toBe('Failure')
  })
})

describe('parseSeedMode', () => {
  test('an absent flag yields the safe default', () => {
    // `if-empty` is the only mode that cannot destroy data a user typed.
    expect(parseSeedMode(undefined)).toBe(DEFAULT_SEED_MODE)
    expect(DEFAULT_SEED_MODE).toBe('if-empty')
  })

  test('accepts every declared mode', () => {
    SEED_MODES.forEach((mode) => {
      expect(parseSeedMode(mode)).toBe(mode)
    })
  })

  test('an unknown mode yields undefined rather than silently defaulting', () => {
    // Falling back to the default here would run `if-empty` when the operator
    // typed `--mode replaec`, and an unattended seed would report success while
    // never refreshing a single row.
    expect(parseSeedMode('replaec')).toBeUndefined()
    expect(parseSeedMode('REPLACE')).toBeUndefined()
    expect(parseSeedMode('')).toBeUndefined()
  })
})

const withTable = (table?: string): SeedFile =>
  ({ table, mergeOn: undefined, records: [] }) as SeedFile

const fileWithKeys = (keys: readonly string[]): SeedFile =>
  ({
    table: undefined,
    mergeOn: undefined,
    records: keys.map((key) => ({ key, fields: {} })),
  }) as SeedFile

describe('resolveSeedTableName', () => {
  test('an explicit table wins', () => {
    expect(resolveSeedTableName(withTable('deals'), 'seed/pipeline.yaml')).toBe('deals')
  })

  test('defaults to the file stem', () => {
    expect(resolveSeedTableName(withTable(undefined), 'seed/companies.yaml')).toBe('companies')
    expect(resolveSeedTableName(withTable(undefined), 'companies.yml')).toBe('companies')
    expect(
      resolveSeedTableName(withTable(undefined), '/abs/templates/crm/seed/contacts.yaml')
    ).toBe('contacts')
  })

  test('a stem containing dots keeps everything before the final extension', () => {
    expect(resolveSeedTableName(withTable(undefined), 'seed/v2.companies.yaml')).toBe(
      'v2.companies'
    )
  })
})

describe('findDuplicateKeys', () => {
  test('a file with unique keys reports nothing', () => {
    expect(findDuplicateKeys(fileWithKeys(['acme', 'globex']))).toEqual([])
  })

  test('reports each duplicated key once, sorted', () => {
    // A duplicate is not last-one-wins: every `@table.key` pointing at it
    // becomes a coin flip, so the run must stop.
    expect(findDuplicateKeys(fileWithKeys(['zeta', 'acme', 'zeta', 'acme', 'acme']))).toEqual([
      'acme',
      'zeta',
    ])
  })

  test('an empty file reports nothing', () => {
    expect(findDuplicateKeys(fileWithKeys([]))).toEqual([])
  })
})
