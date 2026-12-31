/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DropdownMenuTypeLiteral, dropdownMenuFields } from './dropdown-menu'

describe('DropdownMenuTypeLiteral', () => {
  test('decodes the literal value "dropdown-menu"', () => {
    const result = Schema.decodeSync(DropdownMenuTypeLiteral)('dropdown-menu')
    expect(result).toBe('dropdown-menu')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(DropdownMenuTypeLiteral)('other')).toThrow()
  })
})

describe('dropdownMenuFields', () => {
  test('exports a defined object with expected keys', () => {
    expect(dropdownMenuFields).toHaveProperty('menuItems')
    expect(dropdownMenuFields).toHaveProperty('triggerLabel')
  })

  test('triggerLabel decodes optional strings', () => {
    const struct = Schema.Struct(dropdownMenuFields)
    expect(() =>
      Schema.decodeSync(struct)({ triggerLabel: 'Actions', menuItems: [{ label: 'Edit' }] })
    ).not.toThrow()
    expect(() => Schema.decodeSync(struct)({ menuItems: [{ label: 'Edit' }] })).not.toThrow()
  })
})

describe('dropdown-menu item read gates', () => {
  const struct = Schema.Struct(dropdownMenuFields)

  test('a row takes hiddenWhenRead and disabledWhenRead, the read gates a button takes', () => {
    const decoded = Schema.decodeSync(struct)({
      menuItems: [
        { label: 'Export CSV', hiddenWhenRead: { channel: 'invoices', state: 'empty' } },
        {
          label: 'Import CSV',
          disabledWhenRead: { component: 'invoices-grid', state: ['failed'] },
        },
      ],
    })
    expect(decoded.menuItems?.[0]?.hiddenWhenRead).toEqual({ channel: 'invoices', state: 'empty' })
    expect(decoded.menuItems?.[1]?.disabledWhenRead).toEqual({
      component: 'invoices-grid',
      state: ['failed'],
    })
  })

  test('a row with no gate is unchanged', () => {
    const decoded = Schema.decodeSync(struct)({ menuItems: [{ label: 'Edit' }] })
    expect(decoded.menuItems?.[0]).toEqual({ label: 'Edit' })
  })

  test('a gate naming no source, or an unknown state, is refused', () => {
    expect(() =>
      Schema.decodeUnknownSync(struct)({
        menuItems: [{ label: 'X', hiddenWhenRead: { state: 'empty' } }],
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(struct)({
        menuItems: [{ label: 'X', disabledWhenRead: { channel: 'invoices', state: 'gone' } }],
      })
    ).toThrow()
  })
})
