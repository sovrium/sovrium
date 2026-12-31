/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  checkImportRequestSchema,
  checkImportResponseSchema,
  importColumnsRequestSchema,
  importColumnsResponseSchema,
  importRecordsRequestSchema,
  importRecordsResponseSchema,
  MAX_COLUMNS_PER_IMPORT,
  MAX_ROWS_PER_IMPORT_CALL,
  MAX_ROWS_PER_IMPORT_CHECK,
} from './record-import'
import type {
  CheckImportResponse,
  ImportColumnsResponse,
  ImportRecordsResponse,
} from './record-import'

const checkWithPart = (rows: readonly number[]) => ({
  links: [],
  notes: [],
  parts: [{ strategy: 'match', rows }],
})

const rowsOf = (count: number) => Array.from({ length: count }, () => ({ fields: {} }))

describe('importRecordsRequestSchema', () => {
  const decode = decodeOrThrow(importRecordsRequestSchema)

  test('defaults to the create strategy', () => {
    const body = decode({ records: [{ fields: { name: 'Alice' } }] })
    expect(body.strategy).toBe('create')
    expect(body.mergeOn).toBeUndefined()
  })

  test('accepts skip and overwrite with the field that identifies a duplicate', () => {
    expect(decode({ records: rowsOf(1), strategy: 'skip', mergeOn: 'email' }).mergeOn).toBe('email')
    expect(decode({ records: rowsOf(1), strategy: 'overwrite', mergeOn: 'email' }).strategy).toBe(
      'overwrite'
    )
  })

  test('refuses skip or overwrite without mergeOn', () => {
    expect(() => decode({ records: rowsOf(1), strategy: 'skip' })).toThrow('needs a mergeOn field')
    expect(() => decode({ records: rowsOf(1), strategy: 'overwrite' })).toThrow(
      'needs a mergeOn field'
    )
  })

  test('accepts match with or without mergeOn', () => {
    expect(decode({ records: rowsOf(1), strategy: 'match' }).mergeOn).toBeUndefined()
    expect(decode({ records: rowsOf(1), strategy: 'match', mergeOn: 'email' }).mergeOn).toBe(
      'email'
    )
  })

  test('takes a linked record by id or by name', () => {
    const records = [{ fields: { company: 12 } }, { fields: { company: 'Atelier Rivoli' } }]
    expect(decode({ records, strategy: 'match' }).records).toEqual(records)
  })

  test('refuses an empty chunk and one past the cap', () => {
    expect(() => decode({ records: [] })).toThrow()
    expect(decode({ records: rowsOf(MAX_ROWS_PER_IMPORT_CALL) }).records).toHaveLength(100)
    expect(() => decode({ records: rowsOf(MAX_ROWS_PER_IMPORT_CALL + 1) })).toThrow()
  })
})

describe('importRecordsResponseSchema', () => {
  const decode = decodeOrThrow(importRecordsResponseSchema)

  test('a plain import answers its three counts and nothing else', () => {
    const answer = { created: 2, updated: 0, skipped: 1 }
    expect(decode(answer)).toStrictEqual(answer)
  })

  test('carries the outcomes, the links and the notes of a match', () => {
    const answer: ImportRecordsResponse = {
      created: 1,
      updated: 1,
      skipped: 3,
      outcomes: { added: 1, alreadyHere: 1, completed: 1, kept: 1, leftOut: 1 },
      links: [{ field: 'company', tied: 2, added: ['Atelier Rivoli'] }],
      notes: [
        { row: 0, reason: 'differs', field: 'email', value: 'ines@rivoli.example' },
        { row: 3, reason: 'several-records', field: 'name', value: 'Ines Caron', count: 2 },
        { row: 4, reason: 'missing-field', field: 'company', value: 'Nord', missing: ['city'] },
      ],
    }
    expect(decode(answer)).toStrictEqual(answer)
  })

  test('refuses a reason outside the vocabulary', () => {
    expect(() =>
      decode({ created: 0, updated: 0, skipped: 1, notes: [{ row: 0, reason: 'unknown' }] })
    ).toThrow()
  })
})

describe('checkImportRequestSchema', () => {
  const decode = decodeOrThrow(checkImportRequestSchema)

  test('defaults to match, and needs no field for any strategy', () => {
    expect(decode({ records: rowsOf(1) }).strategy).toBe('match')
    expect(decode({ records: rowsOf(1), strategy: 'overwrite' }).mergeOn).toBeUndefined()
  })

  test('refuses skip, which the check does not judge', () => {
    expect(() => decode({ records: rowsOf(1), strategy: 'skip', mergeOn: 'email' })).toThrow()
  })

  test('takes a whole file, and refuses an empty one or a row past the cap', () => {
    expect(decode({ records: rowsOf(MAX_ROWS_PER_IMPORT_CHECK) }).records).toHaveLength(50_000)
    expect(() => decode({ records: [] })).toThrow()
    expect(() => decode({ records: rowsOf(MAX_ROWS_PER_IMPORT_CHECK + 1) })).toThrow()
  })
})

describe('checkImportResponseSchema', () => {
  const decode = decodeOrThrow(checkImportResponseSchema)

  test('answers without a recognising field or outcomes', () => {
    const answer: CheckImportResponse = {
      links: [],
      notes: [],
      parts: [{ strategy: 'overwrite', rows: [0, 1] }],
    }
    expect(decode(answer)).toStrictEqual(answer)
  })

  test('requires links, notes and parts', () => {
    expect(() => decode({ notes: [], parts: [] })).toThrow()
    expect(() => decode({ links: [], parts: [] })).toThrow()
    expect(() => decode({ links: [], notes: [] })).toThrow()
  })

  test('a part is one valid import call: 1 to 100 rows', () => {
    expect(() => decode(checkWithPart([]))).toThrow()
    expect(() =>
      decode(checkWithPart(Array.from({ length: MAX_ROWS_PER_IMPORT_CALL + 1 }, (_, row) => row)))
    ).toThrow()
  })
})

const named = (count: number) => ({ columns: Array.from({ length: count }, () => 'Nom') })

describe('importColumnsRequestSchema', () => {
  const decode = decodeOrThrow(importColumnsRequestSchema)

  test('takes the names of the columns, two alike and an empty one included', () => {
    const columns = ['Nom', 'Prénom', 'Nom', '']
    expect(decode({ columns })).toStrictEqual({ columns })
  })

  test('refuses no column, and more than a file may have', () => {
    expect(() => decode(named(0))).toThrow()
    expect(decode(named(MAX_COLUMNS_PER_IMPORT)).columns).toHaveLength(MAX_COLUMNS_PER_IMPORT)
    expect(() => decode(named(MAX_COLUMNS_PER_IMPORT + 1))).toThrow()
  })
})

describe('importColumnsResponseSchema', () => {
  test('says the field of each column, its place among those put together, and nothing for the others', () => {
    const answer: ImportColumnsResponse = {
      columns: [{ field: 'name', place: 1 }, { field: 'name', place: 0 }, { field: 'source' }, {}],
      options: [{ field: 'source', option: 'Trade fair', words: ['salon', 'foire'] }],
    }
    expect(decodeOrThrow(importColumnsResponseSchema)(answer)).toStrictEqual(answer)
  })
})
