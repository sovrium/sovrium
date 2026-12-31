/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllComboboxChips } from './combobox-chips-validation'

const pageWith = (component: unknown) => [
  { name: 'tickets', path: '/tickets', components: [component] },
]

describe('validateAllComboboxChips', () => {
  test('passes when there are no pages, and a combobox holding a set with chips', () => {
    expect(validateAllComboboxChips({})).toBe(true)
    expect(
      validateAllComboboxChips({
        pages: pageWith({ type: 'combobox', multiple: true, chips: true }),
      })
    ).toBe(true)
  })

  test('refuses chips without multiple, naming the control and both keys', () => {
    const result = validateAllComboboxChips({
      pages: pageWith({ type: 'combobox', chips: true, props: { id: 'ticket-priority' } }),
    })
    expect(result).toContain("Combobox 'ticket-priority'")
    expect(result).toContain('`chips`')
    expect(result).toContain('`multiple: true`')
  })

  test('finds a combobox nested in a container', () => {
    const result = validateAllComboboxChips({
      pages: pageWith({ type: 'container', children: [{ type: 'combobox', chips: true }] }),
    })
    expect(result).toContain('A combobox declares `chips`')
  })
})
