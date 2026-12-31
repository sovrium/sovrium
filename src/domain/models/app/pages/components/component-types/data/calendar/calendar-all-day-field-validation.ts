/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A calendar's `allDayField` names a `checkbox`: ticked, it draws the event in
 * the all-day row. Any other type has no single "ticked" reading, and would
 * leave every event at its time with no word, so it is refused wherever a
 * config is read, naming the field.
 *
 * Existence of the field is the field-reference sweep's verdict
 * (`component-field-references.ts`), and an unresolvable table the table
 * rule's; neither is repeated here. Pure: no I/O, no schema import.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { collectComponentsOfType } from '@/domain/models/app/pages/components/component-field-references'
import { fieldType } from './calendar-color-field-validation'

/**
 * Refuse a calendar whose `allDayField` names a field that is not a checkbox.
 *
 * @returns one message per offending calendar, empty otherwise
 */
export function validateCalendarAllDayFields(config: unknown): readonly string[] {
  return collectComponentsOfType(config, 'event-calendar').flatMap((calendar) => {
    const { allDayField: field, dataSource: source } = calendar
    const { table } = isRecord(source) ? source : {}
    if (typeof field !== 'string' || typeof table !== 'string') return []
    const type = fieldType(config, table, field)
    return type === undefined || type === 'checkbox'
      ? []
      : [
          `Calendar allDayField '${field}' names a ${String(type)} field on table '${table}': it is read as ticked or not. Name a checkbox field.`,
        ]
  })
}
