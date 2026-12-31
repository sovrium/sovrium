/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  effectiveKeyType,
  isRecordKeyShaped,
  isWrittenAsRecordId,
  recordKeySpellings,
  relationshipFieldNames,
  toStringRelationshipValue,
  withEffectivePrimaryKey,
  withStringRecordId,
  withStringRelationshipValues,
  type RecordKeyShape,
} from './record-id-service'

describe('withStringRecordId', () => {
  test('a numeric id reads as a string and the other fields are kept', () => {
    const row: Readonly<Record<string, unknown>> = { id: 12, title: 'Kiln' }
    expect(withStringRecordId(row)).toEqual({ id: '12', title: 'Kiln' })
  })

  test('a string id, or a record with no id, is returned as it is', () => {
    const named = { id: '9007199254740993', title: 'Kiln' }
    const bare = { title: 'Kiln' }
    expect(withStringRecordId(named)).toBe(named)
    expect(withStringRecordId(bare)).toBe(bare)
    expect(withStringRecordId({ id: null })).toEqual({ id: null })
  })
})

describe('isRecordKeyShaped', () => {
  test('the default serial key takes a plain integer in its range, and nothing else', () => {
    expect(isRecordKeyShaped('1', {}, undefined)).toBe(true)
    expect(isRecordKeyShaped('2147483647', {}, undefined)).toBe(true)
    expect(isRecordKeyShaped('2147483648', {}, undefined)).toBe(false)
    for (const id of ['abc', '1abc', '1.5', '-1', ' 1', '99999999999999999999', '']) {
      expect(isRecordKeyShaped(id, {}, undefined), id).toBe(false)
    }
  })

  test('a bigserial key takes an integer up to the int8 bound', () => {
    const table = { primaryKey: { type: 'bigserial' } }
    expect(isRecordKeyShaped('9223372036854775807', table, undefined)).toBe(true)
    expect(isRecordKeyShaped('9223372036854775808', table, undefined)).toBe(false)
  })

  test('a uuid key takes a uuid in any spelling PostgreSQL reads, and nothing else', () => {
    const table = { primaryKey: { type: 'uuid' } }
    expect(isRecordKeyShaped('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', table, undefined)).toBe(true)
    expect(isRecordKeyShaped('A0EEBC999C0B4EF8BB6D6BB9BD380A11', table, undefined)).toBe(true)
    expect(isRecordKeyShaped('{a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11}', table, undefined)).toBe(true)
    expect(isRecordKeyShaped('1', table, undefined)).toBe(false)
    expect(isRecordKeyShaped('not-a-uuid', table, undefined)).toBe(false)
  })

  test('a text or composite key, or a declared id field, leaves the id to the query', () => {
    expect(isRecordKeyShaped('abc', { primaryKey: { type: 'text' } }, undefined)).toBe(true)
    expect(isRecordKeyShaped('abc', { primaryKey: { type: 'composite' } }, undefined)).toBe(true)
    expect(isRecordKeyShaped('abc', { fields: [{ name: 'id' }] }, undefined)).toBe(true)
  })
})

describe('isWrittenAsRecordId', () => {
  const uuid = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'
  const names = ['3 Sisters', '1 664', '16-64', '1.5', '-1', 'Horizon', 'REC-17', '']

  test('digits alone are an id of a numbered table, whatever their size', () => {
    for (const table of [{}, { primaryKey: { type: 'bigserial' } }]) {
      for (const id of ['1', '007', '2147483648', '99999999999999999999']) {
        expect(isWrittenAsRecordId(id, table, undefined), id).toBe(true)
      }
      for (const name of [...names, uuid]) {
        expect(isWrittenAsRecordId(name, table, undefined), name).toBe(false)
      }
    }
  })

  test('a uuid is an id of a table keyed by one, and a number there is a name', () => {
    const table = { primaryKey: { type: 'uuid' } }
    for (const id of [uuid, uuid.toUpperCase(), uuid.replaceAll('-', '')]) {
      expect(isWrittenAsRecordId(id, table, undefined), id).toBe(true)
    }
    for (const name of [...names, '1664']) {
      expect(isWrittenAsRecordId(name, table, undefined), name).toBe(false)
    }
  })

  test('where a key takes any text, digits alone and a uuid are ids and a word is a name', () => {
    const tables: readonly RecordKeyShape[] = [
      { primaryKey: { type: 'text' } },
      { primaryKey: { type: 'composite' } },
      { fields: [{ name: 'id' }] },
      { primaryKey: { type: 'uuid' }, fields: [{ name: 'id' }] },
      { name: 'projects' },
    ]
    for (const table of tables) {
      for (const id of ['1664', uuid]) {
        expect(isWrittenAsRecordId(id, table, ['projects']), id).toBe(true)
      }
      for (const name of names) {
        expect(isWrittenAsRecordId(name, table, ['projects']), name).toBe(false)
      }
    }
  })
})

describe('recordKeySpellings', () => {
  const uuid = '7f1c0e52-3b0a-4c7e-9e44-0d5b6a1f2c33'
  const hex = uuid.replaceAll('-', '')

  test('a serial key is compared without its leading zeros', () => {
    expect(recordKeySpellings('01', {}, undefined)).toEqual(['1'])
    expect(recordKeySpellings('000', {}, undefined)).toEqual(['0'])
    const big = { primaryKey: { type: 'bigserial' } }
    expect(recordKeySpellings('0009007199254740993', big, undefined)).toEqual(['9007199254740993'])
  })

  test('a uuid key is compared in lower case, in both forms it is stored in', () => {
    const table = { primaryKey: { type: 'uuid' } }
    for (const written of [uuid, uuid.toUpperCase(), hex, `{${uuid}}`]) {
      expect(recordKeySpellings(written, table, undefined)).toEqual([uuid, hex])
    }
  })

  test('a text key, a table with its own id, and what is no key are kept as written', () => {
    const text = { primaryKey: { type: 'text' } }
    expect(recordKeySpellings('01', text, undefined)).toEqual(['01'])
    expect(recordKeySpellings('01', { name: 'sites' }, ['sites'])).toEqual(['01'])
    expect(recordKeySpellings('01', { fields: [{ name: 'id' }] }, undefined)).toEqual(['01'])
    expect(recordKeySpellings('Billing', {}, undefined)).toEqual(['Billing'])
  })
})

describe('effectiveKeyType', () => {
  const scopeTables = ['projects']

  test('a scope table declaring no key is keyed by generated text', () => {
    expect(effectiveKeyType({ name: 'projects' }, scopeTables)).toBe('text')
    const projects: RecordKeyShape = { name: 'projects' }
    const keyed: unknown = withEffectivePrimaryKey(projects, scopeTables)
    expect(keyed).toEqual({ name: 'projects', primaryKey: { type: 'text', field: 'id' } })
  })

  test('a declared key wins, and a table outside the scope keeps the default key', () => {
    expect(effectiveKeyType({ name: 'projects', primaryKey: { type: 'uuid' } }, scopeTables)).toBe(
      'uuid'
    )
    expect(effectiveKeyType({ name: 'invoices' }, scopeTables)).toBeUndefined()
    expect(effectiveKeyType({ name: 'projects' }, undefined)).toBeUndefined()
    const invoices = { name: 'invoices' }
    expect(withEffectivePrimaryKey(invoices, scopeTables)).toBe(invoices)
  })

  test('a scope table takes its generated text ids on either engine', () => {
    const projects = { name: 'projects' }
    for (const id of ['0123456789abcdef0123456789abcdef', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11']) {
      expect(isRecordKeyShaped(id, projects, scopeTables), id).toBe(true)
      expect(isRecordKeyShaped(id, projects, undefined), id).toBe(false)
    }
  })
})

describe('relationship values', () => {
  test('a number, a bigint or a list of them reads as strings; the rest is kept', () => {
    expect(toStringRelationshipValue(1)).toBe('1')
    expect(toStringRelationshipValue(9_007_199_254_740_993n)).toBe('9007199254740993')
    expect(toStringRelationshipValue([1, '2'])).toEqual(['1', '2'])
    expect(toStringRelationshipValue('3')).toBe('3')
    expect(toStringRelationshipValue(null)).toBeNull()
    const strings = ['1', '2']
    expect(toStringRelationshipValue(strings)).toBe(strings)
  })

  test('only the relationship fields of a table are named', () => {
    const table = {
      fields: [
        { name: 'full_name', type: 'single-line-text' },
        { name: 'company', type: 'relationship' },
        { name: 'tags', type: 'relationship' },
      ],
    }
    expect(relationshipFieldNames(table)).toEqual(['company', 'tags'])
    expect(relationshipFieldNames(undefined)).toEqual([])
  })

  test('a record reads its relationship fields as strings and keeps every other field', () => {
    const row = { id: 4, full_name: 'Ada', company: 1, tags: [2, 3], score: 7 }
    expect(withStringRelationshipValues(row, ['company', 'tags', 'absent'])).toEqual({
      id: 4,
      full_name: 'Ada',
      company: '1',
      tags: ['2', '3'],
      score: 7,
    })
    const already = { company: '1' }
    expect(withStringRelationshipValues(already, ['company'])).toBe(already)
  })
})
