/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { repeatRowsHeaderOf } from './repeat-row-posts'

describe('repeatRowsHeaderOf', () => {
  test('names each group with one row more than its highest index', () => {
    expect(
      repeatRowsHeaderOf({
        'attendees.0.email': 'clara@lemonde.example',
        'attendees.2.email': '',
        'guests.0.name': 'Ana',
        company: 'Le Monde',
      })
    ).toBe('attendees=3,guests=1')
  })

  test('names none when no row was posted', () => {
    expect(repeatRowsHeaderOf({ company: 'Le Monde' })).toBeUndefined()
  })

  test('counts as many groups as a post names in time with their number', () => {
    const count = 150_000
    const answers = Object.fromEntries(
      Array.from({ length: count }, (_, at) => [`g${at}.0.name`, 'x'])
    )
    expect(repeatRowsHeaderOf(answers)?.split(',').length).toBe(count)
  }, 20_000)
})
