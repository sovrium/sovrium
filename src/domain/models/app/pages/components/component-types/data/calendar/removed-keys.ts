/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `event-calendar` keys that no longer exist, and what replaces each.
 *
 * `maxEventsPerDay` capped how many events a month cell showed. How much of a
 * full day fits a cell is the engine's to decide: the cell draws the first
 * events, then a count of the rest that opens the whole day.
 */

/** Keys removed from a `type: event-calendar` component. */
const REMOVED_ON_EVENT_CALENDAR: ReadonlyMap<string, string> = new Map([
  [
    'maxEventsPerDay',
    '`maxEventsPerDay` has been removed from event calendars: a month cell shows the events that fit, then a `+N more` that counts the rest of the day and lists them all. Delete the key; no replacement is needed.',
  ],
])

/**
 * The migration message for a removed event calendar key, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param discriminant - The node's `type` literal when it has one (`event-calendar`).
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedEventCalendarKey = (
  discriminant: string | undefined,
  key: string
): string | undefined =>
  discriminant === 'event-calendar' ? REMOVED_ON_EVENT_CALENDAR.get(key) : undefined

/** Every removed key, for the test that pins each message. @internal */
export const REMOVED_EVENT_CALENDAR_KEYS: readonly string[] = [...REMOVED_ON_EVENT_CALENDAR.keys()]
