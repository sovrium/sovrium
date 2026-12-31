/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CALENDAR_DAY_FLOOR_RULES } from './calendar-day-floor-styles'
import { generateCalendarStyles } from './calendar-styles'

describe('CALENDAR_DAY_FLOOR_RULES', () => {
  test('reads the mobile floor unconditionally and each larger breakpoint under its media query', () => {
    expect(CALENDAR_DAY_FLOOR_RULES).toContain(
      '[data-day-min-height] .fc-daygrid-day { min-height: var(--sv-day-min-height-mobile, 0px) !important; }'
    )
    expect(CALENDAR_DAY_FLOOR_RULES).toContain(
      '@media (width >= 64rem) { [data-day-min-height] .fc-daygrid-day { min-height: var(--sv-day-min-height-lg, 0px) !important; } }'
    )
  })

  test('is served with the calendar theming', () => {
    expect(generateCalendarStyles()).toContain(CALENDAR_DAY_FLOOR_RULES)
  })
})
