/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllDefaultValueLists } from './default-value-list-validation'

const page = (component: Record<string, unknown>) => ({
  pages: [{ name: 'p', path: '/p', components: [{ type: 'form', children: [component] }] }],
})

describe('validateAllDefaultValueLists', () => {
  test('accepts a list beside multiple: true, and a single value without it', () => {
    expect(
      validateAllDefaultValueLists(
        page({ type: 'combobox', multiple: true, defaultValue: ['billing', 'urgent'] })
      )
    ).toBe(true)
    expect(validateAllDefaultValueLists(page({ type: 'combobox', defaultValue: 'a,b' }))).toBe(true)
    expect(validateAllDefaultValueLists(page({ type: 'record-picker', defaultValue: '42' }))).toBe(
      true
    )
    expect(validateAllDefaultValueLists({})).toBe(true)
  })

  test('refuses a nested combobox list without multiple, naming its id and multiple', () => {
    const result = validateAllDefaultValueLists(
      page({ type: 'combobox', props: { id: 'priority' }, defaultValue: ['low', 'high'] })
    )
    expect(result).toContain("Combobox 'priority'")
    expect(result).toContain('`multiple: true`')
  })

  test('refuses a record-picker list without multiple, and leaves other types alone', () => {
    const result = validateAllDefaultValueLists(
      page({ type: 'record-picker', defaultValue: ['1', '2'] })
    )
    expect(result).toContain('A record picker gives `defaultValue` a list')
    expect(validateAllDefaultValueLists(page({ type: 'select', defaultValue: ['1'] }))).toBe(true)
  })
})
