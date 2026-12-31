/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NativeSelectTypeLiteral, nativeSelectFields } from './native-select'
import { selectFields } from './select'

describe('native-select', () => {
  test('NativeSelectTypeLiteral decodes "native-select" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(NativeSelectTypeLiteral)
    expect(decode('native-select')).toBe('native-select')
    expect(() => decode('select')).toThrow()
  })

  test('carries the keys of a select with native: true, minus the flag', () => {
    expect(Object.keys(nativeSelectFields)).toEqual([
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
    ])
  })

  test('leaves out native and the three type-ahead keys', () => {
    for (const key of ['native', 'searchable', 'searchPlaceholder', 'allowCustomValue']) {
      expect(key in nativeSelectFields).toBe(false)
    }
  })

  test('reuses the select definitions rather than redeclaring them', () => {
    expect(nativeSelectFields.options).toBe(selectFields.options)
    expect(nativeSelectFields.publishes).toBe(selectFields.publishes)
  })

  test('decodes a filter with its unset choice', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(nativeSelectFields))
    const result = decode({
      emptyOption: { label: 'All' },
      options: [{ label: 'Failed', value: 'failed' }],
    })
    expect(result.emptyOption).toEqual({ label: 'All' })
  })
})
