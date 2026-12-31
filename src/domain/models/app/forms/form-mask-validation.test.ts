/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormMasks } from './form-mask-validation'

const tables = [
  {
    name: 'orders',
    fields: [
      { name: 'phone', type: 'phone-number' },
      { name: 'notes', type: 'long-text' },
    ],
  },
]

/** The order form asking `fields`. */
const order = (fields: ReadonlyArray<Record<string, unknown>>) => [
  { name: 'order', submitTo: { table: 'orders' }, fields: fields as never },
]

describe('validateFormMasks', () => {
  test('accepts a mask on a short text, a phone and a phone-number column', () => {
    expect(
      validateFormMasks(
        order([
          { kind: 'standalone', name: 'vat', inputType: 'short-text', mask: 'FR## #' },
          { kind: 'standalone', name: 'mobile', inputType: 'phone', mask: '## ##' },
          { kind: 'table-field', column: 'phone', mask: '## ##' },
        ]),
        tables
      )
    ).toBeUndefined()
  })

  test('refuses a mask on a number question or a long-text column, naming the form and the field', () => {
    expect(
      validateFormMasks(
        order([{ kind: 'standalone', name: 'total', inputType: 'number', mask: '###' }]),
        tables
      )
    ).toContain("forms 'order' field 'total'")
    expect(
      validateFormMasks(order([{ kind: 'table-field', column: 'notes', mask: '###' }]), tables)
    ).toContain("field 'notes'")
  })
})
