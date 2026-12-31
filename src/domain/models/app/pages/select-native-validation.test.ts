/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllNativeSelects } from './select-native-validation'

const pageWith = (component: unknown) => [
  { name: 'dashboard', path: '/dashboard', components: [component] },
]

describe('validateAllNativeSelects', () => {
  test('passes when there are no pages', () => {
    expect(validateAllNativeSelects({})).toBe(true)
  })

  test('passes a select that does not ask for the platform control', () => {
    const app = {
      pages: pageWith({
        type: 'select',
        searchable: true,
        allowCustomValue: true,
        options: [{ label: 'A', value: 'a', icon: 'flag' }],
      }),
    }
    expect(validateAllNativeSelects(app)).toBe(true)
  })

  test('passes a coherent native select', () => {
    const app = {
      pages: pageWith({
        type: 'select',
        native: true,
        props: { id: 'status-filter' },
        options: [
          { label: 'All', value: '' },
          { label: 'Failed', value: 'failed' },
        ],
      }),
    }
    expect(validateAllNativeSelects(app)).toBe(true)
  })

  test('refuses native + searchable and names the control', () => {
    const app = {
      pages: pageWith({
        type: 'select',
        native: true,
        searchable: true,
        props: { id: 'status-filter' },
      }),
    }
    const result = validateAllNativeSelects(app)
    expect(result).toContain("Select 'status-filter'")
    expect(result).toContain('searchable')
  })

  test('refuses native + allowCustomValue', () => {
    const app = {
      pages: pageWith({ type: 'select', native: true, allowCustomValue: true }),
    }
    const result = validateAllNativeSelects(app)
    expect(result).toContain('A select')
    expect(result).toContain('allowCustomValue')
  })

  test('refuses native + a per-option icon, and names the option', () => {
    const app = {
      pages: pageWith({
        type: 'select',
        native: true,
        options: [
          { label: 'All', value: '' },
          { label: 'France', value: 'fr', icon: 'flag' },
        ],
      }),
    }
    const result = validateAllNativeSelects(app)
    expect(result).toContain("'France'")
    expect(result).toContain('icon')
  })

  test('a dataSource-resolved option list cannot carry an icon, so it is not inspected', () => {
    // `valueKey` / `labelKey` project a row into `{ value, label }` — there is
    // no third key an icon could arrive through, so a native select bound to a
    // source is always coherent on this rule.
    const app = {
      pages: pageWith({
        type: 'select',
        native: true,
        dataSource: {
          system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
          labelKey: 'name',
        },
      }),
    }
    expect(validateAllNativeSelects(app)).toBe(true)
  })

  test('finds a select nested inside a container and a form', () => {
    const app = {
      pages: pageWith({
        type: 'container',
        children: [
          { type: 'text', content: 'hello' },
          {
            type: 'form',
            children: [{ type: 'select', native: true, searchable: true }],
          },
        ],
      }),
    }
    expect(validateAllNativeSelects(app)).toContain('searchable')
  })

  test('ignores a non-select node carrying the same key name', () => {
    const app = {
      pages: pageWith({ type: 'container', native: true, searchable: true }),
    }
    expect(validateAllNativeSelects(app)).toBe(true)
  })

  test('reports the FIRST offender when several are wrong', () => {
    const app = {
      pages: [
        {
          name: 'dashboard',
          path: '/dashboard',
          components: [
            { type: 'select', native: true, searchable: true, props: { id: 'first' } },
            { type: 'select', native: true, allowCustomValue: true, props: { id: 'second' } },
          ],
        },
      ],
    }
    expect(validateAllNativeSelects(app)).toContain("'first'")
  })
})
