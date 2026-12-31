/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCalendarAllDayFields } from './calendar-all-day-field-validation'

const app = (allDayField: string) => ({
  tables: [
    {
      name: 'events',
      fields: [
        { name: 'all_day', type: 'checkbox' },
        { name: 'all_day_text', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'calendar',
      components: [
        {
          type: 'container',
          children: [{ type: 'event-calendar', dataSource: { table: 'events' }, allDayField }],
        },
      ],
    },
  ],
})

describe('validateCalendarAllDayFields', () => {
  test('refuses a text field, naming allDayField, the field and a checkbox', () => {
    const [message] = validateCalendarAllDayFields(app('all_day_text'))
    expect(message).toContain('allDayField')
    expect(message).toContain("'all_day_text'")
    expect(message).toContain('checkbox')
  })

  test('accepts a checkbox', () => {
    expect(validateCalendarAllDayFields(app('all_day'))).toEqual([])
  })

  test('leaves an unknown field to the field-reference sweep', () => {
    expect(validateCalendarAllDayFields(app('alday'))).toEqual([])
  })
})
