/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedFieldsStamp } from './description-field-stamps'

type Derived = readonly { readonly field: string; readonly _recordDisplay?: unknown }[]

const derivedOf = (record: Readonly<Record<string, unknown>>): Derived =>
  (derivedFieldsStamp(record, record, 'portals') as { readonly _derived: Derived })._derived

describe('derivedFieldsStamp', () => {
  test('draws a write-only field from its presence flag, never a value', () => {
    const derived = derivedOf({
      id: 1,
      supplier: 'Moulin Bertrand',
      _writeOnly: { portal_password: true, pin: false },
    })
    expect(derived.map((entry) => entry.field)).toEqual([
      'id',
      'supplier',
      'portal_password',
      'pin',
    ])
    const display = Object.fromEntries(derived.map((entry) => [entry.field, entry._recordDisplay]))
    expect(display['portal_password']).toBe('Set')
    expect(display['pin']).toBe('Not set')
  })

  test('adds no pair for a record that names no write-only field', () => {
    expect(derivedOf({ id: 1, supplier: 'Moulin Bertrand' }).map((entry) => entry.field)).toEqual([
      'id',
      'supplier',
    ])
  })

  test('keeps a flag that is not a boolean out of the list', () => {
    const derived = derivedOf({ id: 1, _writeOnly: { secret: 'flour-2026!' } })
    expect(derived.map((entry) => entry.field)).toEqual(['id'])
    expect(JSON.stringify(derived)).not.toContain('flour-2026!')
  })
})
