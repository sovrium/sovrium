/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { comparedValues, fieldOfCompared } from './import-comparison-service'

const none = new Set<string>()

describe('comparedValues', () => {
  test('reads a file and either engine alike', () => {
    const fields = [
      { name: 'label', type: 'single-line-text' },
      { name: 'amount', type: 'currency' },
      { name: 'spent_on', type: 'date' },
      { name: 'paid', type: 'checkbox' },
      { name: 'tags', type: 'multi-select' },
      { name: 'at', type: 'time' },
    ]
    const file = {
      label: 'Taxi',
      amount: '12.50',
      spent_on: '2026-01-03',
      paid: 'true',
      tags: ['b', 'a'],
      at: '9:30',
    }
    const sqlite = {
      label: 'Taxi',
      amount: 12.5,
      spent_on: '2026-01-03',
      paid: 1,
      tags: '["a","b"]',
      at: '09:30',
    }
    const postgres = {
      label: 'Taxi',
      amount: '12.5',
      spent_on: new Date('2026-01-03T00:00:00Z'),
      paid: true,
      tags: ['a', 'b'],
      at: '09:30:00',
    }
    const expected = comparedValues(fields, file, none)
    expect(comparedValues(fields, sqlite, none)).toEqual(expected)
    expect(comparedValues(fields, postgres, none)).toEqual(expected)
    expect(expected['amount']).toBe('12.5')
  })

  test('leaves out what is empty, and what the row does not name', () => {
    const fields = [
      { name: 'name', type: 'single-line-text' },
      { name: 'city', type: 'single-line-text' },
      { name: 'tags', type: 'multi-select' },
      { name: 'website', type: 'url' },
    ]
    expect(
      comparedValues(fields, { name: 'Horizon', city: '', tags: '[]', website: null }, none)
    ).toEqual({
      name: 'Horizon',
    })
  })

  test('compares a field written per language one language at a time', () => {
    const fields = [{ name: 'name', type: 'single-line-text' }]
    const translatable = new Set(['name'])
    const given = comparedValues(fields, { name: { fr: 'Chemise', de: null } }, translatable)
    expect(given).toEqual({ 'name.fr': 'Chemise' })
    expect(comparedValues(fields, { name: '{"en":"Shirt","fr":"Chemise"}' }, translatable)).toEqual(
      {
        'name.en': 'Shirt',
        'name.fr': 'Chemise',
      }
    )
    expect(fieldOfCompared('name.fr', translatable)).toBe('name')
  })
})
