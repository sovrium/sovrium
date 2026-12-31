/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { heldNamesOf, namesOfPeople } from './record-drawer-held-names'

/** The directory's first page: twenty people, Inès and Malo among them. */
const firstPage = [
  { value: 'u-ines', label: 'Inès Moreau' },
  { value: 'u-malo', label: 'Malo Garnier' },
  ...Array.from({ length: 18 }, (_, index) => ({
    value: `u-${String(index)}`,
    label: `Person ${String(index)}`,
  })),
]

describe('the names of the people a field holds', () => {
  test('a held person outside the directory’s first page is named from the loaded record', () => {
    const record = {
      attendees: ['u-ines', 'u-zoe'],
      _display: { attendees: ['Inès Moreau', 'Zoé Perrin'] },
    }
    const held = heldNamesOf(record, 'attendees')
    expect(namesOfPeople(['u-ines', 'u-zoe'], held, firstPage)).toEqual([
      'Inès Moreau',
      'Zoé Perrin',
    ])
  })

  test('an account the record does not name and the directory does not return stays an id', () => {
    const record = {
      attendees: ['u-ines', 'u-gone'],
      _display: { attendees: ['Inès Moreau', 'u-gone'] },
    }
    const held = heldNamesOf(record, 'attendees')
    expect(held.has('u-gone')).toBe(false)
    expect(namesOfPeople(['u-ines', 'u-gone'], held, firstPage)).toEqual(['Inès Moreau', 'u-gone'])
  })

  test('a person picked meanwhile, not in the loaded record yet, is named by the directory', () => {
    const record = { attendees: ['u-ines'], _display: { attendees: ['Inès Moreau'] } }
    const held = heldNamesOf(record, 'attendees')
    expect(namesOfPeople(['u-ines', 'u-malo'], held, firstPage)).toEqual([
      'Inès Moreau',
      'Malo Garnier',
    ])
  })

  test('a record with no labels (a new record, or a refused read) names from the directory alone', () => {
    const held = heldNamesOf({}, 'attendees')
    expect(held.size).toBe(0)
    expect(namesOfPeople(['u-malo', 'u-zoe'], held, [])).toEqual(['u-malo', 'u-zoe'])
  })
})
