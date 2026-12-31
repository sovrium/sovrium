/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CalendarActionSchema } from './calendar-action'
import { CalendarExportIcsActionSchema } from './export-ics'
import { CalendarImportIcsActionSchema } from './import-ics'

describe('CalendarActionSchema', () => {
  test('is the union of the calendar operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = CalendarActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from
    expect(arms).toHaveLength(2)
    expect(arms[0]).toBe(CalendarImportIcsActionSchema.ast)
    expect(arms[1]).toBe(CalendarExportIcsActionSchema.ast)
  })
})
