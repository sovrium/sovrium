/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatDateTimeColumn, formatDateTimeJoined } from './cell-value-format'
import { formatDateTimeReading } from './date-time-reading-service'

describe('formatDateTimeReading — one datetime spelling for every surface', () => {
  const instant = '2026-10-31T17:00:00Z'

  test('joins the date and the time with the glue it is handed, at the field zone', () => {
    const reading = formatDateTimeReading(instant, 'fr-FR', {
      glue: ' à ',
      timeZone: 'Europe/Paris',
    })
    expect(reading).toBe(formatDateTimeJoined(instant, 'fr-FR', ' à ', 'Europe/Paris'))
    expect(reading).toContain('18:00')
  })

  test('with no glue, reads as the column format does', () => {
    expect(formatDateTimeReading(instant, 'en-US', { timeZone: 'UTC' })).toBe(
      formatDateTimeColumn(instant, 'en-US', 'UTC')
    )
  })

  test('reads `local` at the runtime zone, never as a zone name', () => {
    expect(formatDateTimeReading(instant, 'en-US', { glue: ', ', timeZone: 'local' })).toBe(
      formatDateTimeJoined(instant, 'en-US', ', ', undefined)
    )
  })
})
