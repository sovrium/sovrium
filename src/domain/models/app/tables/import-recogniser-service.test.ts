/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReadAsName, recogniserOf, storedReadingOf } from './import-recogniser-service'

const fields = [
  { name: 'city', type: 'single-select' },
  { name: 'name', type: 'single-line-text' },
  { name: 'email', type: 'email' },
  { name: 'vat', type: 'single-line-text', unique: true },
  { name: 'tags', type: 'multi-select' },
]
const filled = (...names: readonly string[]) => new Set(names)

describe('recogniserOf', () => {
  test('takes the unique field when the file fills it, else the name', () => {
    expect(recogniserOf(fields, filled('name', 'email', 'vat'))?.name).toBe('vat')
    expect(recogniserOf(fields, filled('city', 'name', 'email'))?.name).toBe('name')
    expect(recogniserOf(fields, filled('email'))?.name).toBe('email')
    expect(recogniserOf(fields, filled('city'))).toBeUndefined()
  })

  test('takes the field the reader chose, when it can recognise a row', () => {
    expect(recogniserOf(fields, filled('name', 'email', 'vat'), 'email')?.name).toBe('email')
    expect(recogniserOf(fields, filled('name', 'tags'), 'tags')).toBeUndefined()
  })
})

describe('storedReadingOf', () => {
  test('reads each kind of value as the database stores it', () => {
    expect(storedReadingOf({ name: 'amount', type: 'currency' })).toBe('number')
    expect(storedReadingOf({ name: 'spent_on', type: 'date' })).toBe('day')
    expect(
      storedReadingOf({ name: 'company', type: 'relationship', relationType: 'many-to-one' })
    ).toBe('key')
    expect(
      storedReadingOf({ name: 'tags', type: 'relationship', relationType: 'many-to-many' })
    ).toBeUndefined()
    expect(isReadAsName({ name: 'email', type: 'email' })).toBe(false)
  })
})
