/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SelectTypeLiteral, selectFields } from './select'

describe('select', () => {
  test('SelectTypeLiteral decodes "select"', () => {
    const decode = Schema.decodeUnknownSync(SelectTypeLiteral)
    expect(decode('select')).toBe('select')
  })

  test('SelectTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SelectTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('selectFields contains expected keys', () => {
    expect('options' in selectFields).toBe(true)
    expect('dataSource' in selectFields).toBe(true)
    expect('optionsFrom' in selectFields).toBe(true)
    expect('defaultValue' in selectFields).toBe(true)
    expect('multiple' in selectFields).toBe(true)
    expect('searchable' in selectFields).toBe(false)
    expect('props' in selectFields).toBe(true)
  })

  test('declares no top-level valueField / displayField pair', () => {
    // They live inside `dataSource`, where they name the row fields that become
    // each resolved option's value and label. A top-level copy with a different
    // documented meaning would be a second contract for the same two words.
    expect('valueField' in selectFields).toBe(false)
    expect('displayField' in selectFields).toBe(false)
  })
})

describe('select — the shared-filter publisher half', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(selectFields))

  test('accepts a channel and a param', () => {
    const result = decode({
      options: [{ value: 'a', label: 'A' }],
      publishes: { bindTo: 'runs-filter', param: 'automationName' },
    })
    expect(result.publishes).toEqual({ bindTo: 'runs-filter', param: 'automationName' })
  })

  test('requires the param — guessing would publish a key the endpoint never reads', () => {
    expect(() => decode({ publishes: { bindTo: 'runs-filter' } })).toThrow(/param/)
  })

  test('requires the channel', () => {
    expect(() => decode({ publishes: { param: 'status' } })).toThrow(/bindTo/)
  })

  test('refuses an empty channel or param', () => {
    expect(() => decode({ publishes: { bindTo: '', param: 'status' } })).toThrow()
    expect(() => decode({ publishes: { bindTo: 'runs-filter', param: '' } })).toThrow()
  })

  test('a select carrying no publishes decodes unchanged', () => {
    expect(decode({ options: [{ value: 'a', label: 'A' }] }).publishes).toBeUndefined()
  })
})

describe('select — the browser control and type-ahead are their own types', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(selectFields), {
    onExcessProperty: 'error',
  })

  test('refuses native, searchable, searchPlaceholder and allowCustomValue', () => {
    for (const key of ['native', 'searchable', 'searchPlaceholder', 'allowCustomValue']) {
      expect(() => decode({ [key]: true, options: [{ value: 'a', label: 'A' }] })).toThrow()
    }
  })

  test('a plain select still decodes', () => {
    expect(decode({ options: [{ value: 'a', label: 'A' }] }).options).toHaveLength(1)
  })
})

describe('select option groups', () => {
  test('decodes a select whose options carry a group', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(selectFields))
    const select = {
      options: [{ label: 'Chronopost', value: 'chronopost', group: 'Domestic' }],
    }
    expect(decode(select)).toEqual(select)
  })
})

describe('select — options taken from a table field', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(selectFields), {
    onExcessProperty: 'error',
  })

  test('accepts a table and one of its fields', () => {
    const result = decode({ optionsFrom: { table: 'tickets', field: 'status' } })
    expect(result.optionsFrom).toEqual({ table: 'tickets', field: 'status' })
  })

  test('accepts a table named by the page address', () => {
    const result = decode({ optionsFrom: { table: '$param.table', field: 'status' } })
    expect(result.optionsFrom?.table).toBe('$param.table')
  })

  test('requires the field', () => {
    expect(() => decode({ optionsFrom: { table: 'tickets' } })).toThrow(/field/)
  })
})
