/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { calendarFields } from './fields'
import {
  migrationHintForRemovedEventCalendarKey,
  REMOVED_EVENT_CALENDAR_KEYS,
} from './removed-keys'

describe('migrationHintForRemovedEventCalendarKey', () => {
  test('maxEventsPerDay says what a month cell does now and to delete the key', () => {
    expect(migrationHintForRemovedEventCalendarKey('event-calendar', 'maxEventsPerDay')).toBe(
      '`maxEventsPerDay` has been removed from event calendars: a month cell shows the events that fit, then a `+N more` that counts the rest of the day and lists them all. Delete the key; no replacement is needed.'
    )
  })

  test('no removed key is still a field of the calendar', () => {
    expect(REMOVED_EVENT_CALENDAR_KEYS).toEqual(['maxEventsPerDay'])
    for (const key of REMOVED_EVENT_CALENDAR_KEYS) expect(key in calendarFields).toBe(false)
  })

  test('says nothing of the key on another type, or of another key', () => {
    expect(migrationHintForRemovedEventCalendarKey('kanban', 'maxEventsPerDay')).toBeUndefined()
    expect(migrationHintForRemovedEventCalendarKey(undefined, 'maxEventsPerDay')).toBeUndefined()
    expect(migrationHintForRemovedEventCalendarKey('event-calendar', 'dateField')).toBeUndefined()
  })
})
