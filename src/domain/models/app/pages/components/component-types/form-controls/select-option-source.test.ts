/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SELECT_OPTION_SOURCE_DEFAULT_LIMIT,
  SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
  SelectOptionSourceBindingSchema,
  SelectOptionSourceSchema,
  SelectSystemOptionSourceSchema,
} from './select-option-source'

const decode = Schema.decodeUnknownSync(SelectOptionSourceSchema)

/**
 * Boot decodes the app config with `onExcessProperty: 'error'`
 * (`decode-app-config.ts`), so an undeclared key is a startup failure. A bare
 * `decodeUnknownSync` STRIPS excess keys instead — asserting rejection with the
 * default decoder would pass vacuously, so the strict decoder is used for the
 * "narrow schema refuses rows-oriented controls" test.
 */
const decodeStrict = Schema.decodeUnknownSync(SelectOptionSourceSchema, {
  onExcessProperty: 'error',
})

describe('SelectOptionSourceSchema', () => {
  test('decodes the minimal binding (table + displayField)', () => {
    expect(decode({ table: 'categories', displayField: 'name' })).toEqual({
      table: 'categories',
      displayField: 'name',
    })
  })

  test('rejects a binding with no displayField — a blank-label dropdown must not boot', () => {
    expect(() => decode({ table: 'categories' })).toThrow()
  })

  test('rejects a binding with no table', () => {
    expect(() => decode({ displayField: 'name' })).toThrow()
  })

  test('rejects an empty table name', () => {
    expect(() => decode({ table: '', displayField: 'name' })).toThrow()
  })

  test('rejects an empty displayField', () => {
    expect(() => decode({ table: 'categories', displayField: '' })).toThrow()
  })

  test('decodes an explicit valueField', () => {
    const result = decode({ table: 'categories', displayField: 'name', valueField: 'slug' })
    expect(result.valueField).toBe('slug')
  })

  test('decodes sort rules', () => {
    const result = decode({
      table: 'categories',
      displayField: 'name',
      sort: [{ field: 'name', direction: 'asc' }],
    })
    expect(result.sort).toEqual([{ field: 'name', direction: 'asc' }])
  })

  test('decodes literal filter conditions', () => {
    const result = decode({
      table: 'categories',
      displayField: 'name',
      filter: [{ field: 'archived', operator: 'eq', value: false }],
    })
    expect(result.filter).toHaveLength(1)
  })

  test('decodes a $currentUser filter reference — per-user option lists are supported', () => {
    const result = decode({
      table: 'projects',
      displayField: 'name',
      filter: [{ field: 'ownerId', operator: 'eq', value: '$currentUser.id' }],
    })
    expect(result.filter?.[0]?.value).toBe('$currentUser.id')
  })

  test('accepts a limit within the hard cap', () => {
    expect(decode({ table: 'categories', displayField: 'name', limit: 1000 }).limit).toBe(1000)
  })

  test('rejects a limit above the hard cap — the list is server-rendered into the page', () => {
    expect(() => decode({ table: 'categories', displayField: 'name', limit: 1001 })).toThrow()
  })

  test('rejects a zero or negative limit', () => {
    expect(() => decode({ table: 'categories', displayField: 'name', limit: 0 })).toThrow()
    expect(() => decode({ table: 'categories', displayField: 'name', limit: -1 })).toThrow()
  })

  test('rejects a fractional limit', () => {
    expect(() => decode({ table: 'categories', displayField: 'name', limit: 1.5 })).toThrow()
  })

  test('rejects the rows-oriented controls the shared dataSource carries', () => {
    // `mode`, `pagination`, `param`, `searchEngine` and `bindTo` all describe a
    // component that RENDERS records. A select renders a choice list, so the
    // narrow schema must refuse them rather than validate a promise it cannot keep.
    for (const extra of [
      { mode: 'list' },
      { pagination: { pageSize: 10 } },
      { param: 'slug' },
      { searchEngine: 'client' },
      { bindTo: 'other-component' },
      { autoSave: true },
    ]) {
      expect(() => decodeStrict({ table: 'categories', displayField: 'name', ...extra })).toThrow()
    }
    // Positive control: the same strict decoder accepts the declared shape, so
    // the rejections above are the excess keys and not a broken decoder.
    expect(decodeStrict({ table: 'categories', displayField: 'name' }).table).toBe('categories')
  })

  test('exposes the documented defaults', () => {
    expect(SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD).toBe('id')
    expect(SELECT_OPTION_SOURCE_DEFAULT_LIMIT).toBe(100)
  })
})

describe('SelectSystemOptionSourceSchema', () => {
  const decodeSystem = Schema.decodeUnknownSync(SelectSystemOptionSourceSchema)
  // Boot uses `onExcessProperty: 'error'`; the bare decoder STRIPS, so a
  // rejection asserted with it would pass vacuously. See the note above.
  const decodeSystemStrict = Schema.decodeUnknownSync(SelectSystemOptionSourceSchema, {
    onExcessProperty: 'error',
  })

  test('decodes the minimal binding — an endpoint and a label key', () => {
    const source = decodeSystem({
      system: { endpoint: '/api/admin/automations', rowsKey: 'automations' },
      labelKey: 'name',
    })
    expect(source.system.endpoint).toBe('/api/admin/automations')
    expect(source.labelKey).toBe('name')
    expect(source.valueKey).toBeUndefined()
  })

  test('carries a valueKey when the submitted value is not the row identity', () => {
    // A role picker submits `name`, never a numeric id — which is exactly why
    // valueKey exists rather than always reusing the envelope idKey.
    const source = decodeSystem({
      system: { endpoint: '/api/admin/roles' },
      valueKey: 'name',
      labelKey: 'label',
    })
    expect(source.valueKey).toBe('name')
  })

  test('requires labelKey — guessing renders a dropdown of blank rows', () => {
    expect(() => decodeSystem({ system: { endpoint: '/api/admin/roles' } })).toThrow()
  })

  test('requires an endpoint', () => {
    expect(() => decodeSystem({ system: {}, labelKey: 'name' })).toThrow()
  })

  test('caps limit at 1000 — the list is server-rendered into the page', () => {
    expect(decodeSystem({ system: { endpoint: '/x' }, labelKey: 'name', limit: 1000 }).limit).toBe(
      1000
    )
    expect(() =>
      decodeSystem({ system: { endpoint: '/x' }, labelKey: 'name', limit: 1001 })
    ).toThrow()
  })

  test('refuses the table-shaped keys — the two sources are not interchangeable', () => {
    expect(() =>
      decodeSystemStrict({ system: { endpoint: '/x' }, labelKey: 'name', displayField: 'name' })
    ).toThrow()
  })
})

describe('SelectOptionSourceBindingSchema', () => {
  const decodeBinding = Schema.decodeUnknownSync(SelectOptionSourceBindingSchema)
  const decodeBindingStrict = Schema.decodeUnknownSync(SelectOptionSourceBindingSchema, {
    onExcessProperty: 'error',
  })

  test('accepts the table-backed member', () => {
    const source = decodeBinding({ table: 'categories', displayField: 'name' })
    expect(source).toHaveProperty('table', 'categories')
  })

  test('accepts the system-backed member', () => {
    const source = decodeBinding({ system: { endpoint: '/api/admin/agents' }, labelKey: 'name' })
    expect(source).toHaveProperty('labelKey', 'name')
  })

  test('refuses a binding declaring neither table nor system', () => {
    expect(() => decodeBinding({ labelKey: 'name' })).toThrow()
  })

  test('refuses a binding mixing both members', () => {
    expect(() =>
      decodeBindingStrict({
        table: 'roles',
        displayField: 'name',
        system: { endpoint: '/api/admin/roles' },
        labelKey: 'name',
      })
    ).toThrow()
  })
})
