/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComboboxTypeLiteral, comboboxFields } from './combobox'
import { selectFields } from './select'

describe('combobox', () => {
  test('ComboboxTypeLiteral decodes "combobox" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(ComboboxTypeLiteral)
    expect(decode('combobox')).toBe('combobox')
    expect(() => decode('select')).toThrow()
  })

  test('carries the select keys that make sense for a list you type into', () => {
    expect(Object.keys(comboboxFields)).toEqual([
      'props',
      'classes',
      'visibility',
      'i18n',
      'options',
      'dataSource',
      'optionsFrom',
      'publishes',
      'emptyOption',
      'defaultValue',
      'multiple',
      'chips',
      'searchPlaceholder',
      'allowCustomValue',
    ])
  })

  test('leaves out the two keys that name another control', () => {
    expect('searchable' in comboboxFields).toBe(false)
    expect('native' in comboboxFields).toBe(false)
  })

  test('reuses the select definitions rather than redeclaring them', () => {
    expect(comboboxFields.options).toBe(selectFields.options)
    expect(comboboxFields.dataSource).toBe(selectFields.dataSource)
    expect(comboboxFields.emptyOption).toBe(selectFields.emptyOption)
  })

  test('decodes a searchable picker with a custom value', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(comboboxFields))
    const result = decode({
      allowCustomValue: true,
      searchPlaceholder: 'Search frameworks...',
      options: [{ label: 'React', value: 'react' }],
    })
    expect(result.allowCustomValue).toBe(true)
    expect(result.searchPlaceholder).toBe('Search frameworks...')
  })

  test('takes a list of values as its starting set', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(comboboxFields))
    const result = decode({
      multiple: true,
      defaultValue: ['billing', 'urgent'],
      options: [
        { label: 'Billing', value: 'billing' },
        { label: 'Urgent', value: 'urgent' },
      ],
    })
    expect(result.defaultValue).toEqual(['billing', 'urgent'])
    expect(decode({ defaultValue: 'react' }).defaultValue).toBe('react')
  })
})
