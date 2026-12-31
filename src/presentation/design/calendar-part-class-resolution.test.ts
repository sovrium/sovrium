/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeCalendarToolbarClasses } from './calendar-default-classes'
import { declaredCalendarPartClasses } from './calendar-part-class-resolution'

describe('declaredCalendarPartClasses', () => {
  test('a calendar naming no calendar part sends nothing', () => {
    expect(declaredCalendarPartClasses(undefined)).toEqual({})
    expect(declaredCalendarPartClasses({ title: 'text-lg' })).toEqual({})
  })

  test('grid parts travel as written, the toolbar merged over its recipe', () => {
    const { calendarClasses } = declaredCalendarPartClasses({
      event: 'bg-card',
      toolbar: 'font-mono',
    })
    expect(calendarClasses?.event).toBe('bg-card')
    expect(calendarClasses?.day).toBeUndefined()
    expect(calendarClasses?.toolbar).toBe(`${computeCalendarToolbarClasses()} font-mono`)
  })
})
