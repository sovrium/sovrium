/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDayCalendarDefaults } from './day-calendar-validation'

const page = (component: unknown) => ({
  pages: [{ name: 'p', path: '/', components: [component] }],
})

describe('validateDayCalendarDefaults', () => {
  test('defaults in the shape of their mode pass', () => {
    expect(
      validateDayCalendarDefaults(page({ type: 'calendar', defaultValue: '2026-10-14' }))
    ).toEqual([])
    expect(
      validateDayCalendarDefaults(
        page({ type: 'calendar', mode: 'range', defaultValue: { from: '2026-10-19' } })
      )
    ).toEqual([])
    expect(
      validateDayCalendarDefaults(page({ type: 'calendar', mode: 'multiple', defaultValue: [] }))
    ).toEqual([])
  })

  test('a single date on a range is refused, naming both keys', () => {
    const [message] = validateDayCalendarDefaults(
      page({ type: 'calendar', mode: 'range', defaultValue: '2026-10-19' })
    )
    expect(message).toContain('`defaultValue`')
    expect(message).toContain('`mode: range`')
  })

  test('other types are not governed', () => {
    expect(validateDayCalendarDefaults(page({ type: 'date-picker', defaultValue: 3 }))).toEqual([])
  })
})
