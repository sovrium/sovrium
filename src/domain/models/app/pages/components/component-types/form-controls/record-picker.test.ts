/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  RecordPickerSourceSchema,
  RecordPickerTypeLiteral,
  recordPickerFields,
} from './record-picker'

describe('record-picker', () => {
  test('RecordPickerTypeLiteral decodes "record-picker"', () => {
    const decode = Schema.decodeUnknownSync(RecordPickerTypeLiteral)
    expect(decode('record-picker')).toBe('record-picker')
  })

  test('RecordPickerTypeLiteral rejects an invalid value', () => {
    const decode = Schema.decodeUnknownSync(RecordPickerTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('recordPickerFields contains the expected keys', () => {
    expect('dataSource' in recordPickerFields).toBe(true)
    expect('allowCreate' in recordPickerFields).toBe(true)
    expect('multiple' in recordPickerFields).toBe(true)
    expect('maxLinked' in recordPickerFields).toBe(true)
    expect('placeholder' in recordPickerFields).toBe(true)
    expect('readOnly' in recordPickerFields).toBe(true)
    expect('props' in recordPickerFields).toBe(true)
    expect('defaultValue' in recordPickerFields).toBe(true)
  })

  test('defaultValue takes one record id or a list of ids', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(recordPickerFields))
    const source = { table: 'clients', displayField: 'name' }
    expect(decode({ dataSource: source, defaultValue: '42' }).defaultValue).toBe('42')
    expect(
      decode({ dataSource: source, multiple: true, defaultValue: ['12', '31'] }).defaultValue
    ).toEqual(['12', '31'])
    expect(() => decode({ dataSource: source, defaultValue: [12] })).toThrow()
  })
})

describe('RecordPickerSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(RecordPickerSourceSchema)

  test('accepts a table alone — displayField is optional here', () => {
    // Deliberately unlike `SelectOptionSourceSchema`, which REQUIRES it. A
    // select with no display field renders blank labels; a picker degrades to
    // searching by id and saying so, which is a usable state.
    expect(decode({ table: 'companies' }).table).toBe('companies')
  })

  test('accepts the full source shape', () => {
    const source = decode({
      table: 'companies',
      displayField: 'name',
      valueField: 'slug',
      filter: [{ field: 'city', operator: 'eq', value: 'Lyon' }],
      sort: [{ field: 'name', direction: 'asc' }],
      pageSize: 20,
    })
    expect(source.displayField).toBe('name')
    expect(source.pageSize).toBe(20)
  })

  test('rejects an empty table name', () => {
    expect(() => decode({ table: '' })).toThrow()
  })

  test('rejects a missing table — a picker with nothing to search is not a picker', () => {
    expect(() => decode({ displayField: 'name' })).toThrow()
  })

  test('caps pageSize at 100, because a picker is a shortlist', () => {
    expect(decode({ table: 'companies', pageSize: 100 }).pageSize).toBe(100)
    expect(() => decode({ table: 'companies', pageSize: 101 })).toThrow()
  })

  test('rejects a non-positive or fractional pageSize', () => {
    expect(() => decode({ table: 'companies', pageSize: 0 })).toThrow()
    expect(() => decode({ table: 'companies', pageSize: 2.5 })).toThrow()
  })
})
