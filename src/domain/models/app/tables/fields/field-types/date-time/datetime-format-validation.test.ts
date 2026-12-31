/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { datetimeFormatRefusalOf, validateDateTimeFormats } from './datetime-format-validation'
import type { App } from '@/domain/models/app'

const appWith = (field: Record<string, unknown>): Pick<App, 'tables'> =>
  ({
    tables: [{ id: 1, name: 'bookings', fields: [{ id: 2, name: 'starts_at', ...field }] }],
  }) as unknown as Pick<App, 'tables'>

describe('validateDateTimeFormats', () => {
  test('refuses a pattern naming a letter outside the tokens, naming the field and the letters', () => {
    const verdict = validateDateTimeFormats(
      appWith({ type: 'datetime', format: 'MM/DD/YYYY hh:mm A' })
    )
    expect(verdict).toContain("'bookings' field 'starts_at'")
    expect(verdict).toContain('names "hh"')
  })

  test('refuses the same pattern on a stamp the engine writes', () => {
    const verdict = validateDateTimeFormats(
      appWith({ type: 'created-at', format: 'd MMMM yyyy, hh:mm' })
    )
    expect(verdict).toContain("'bookings' field 'starts_at'")
    expect(verdict).toContain('names "hh"')
  })

  test('accepts a pattern in the tokens, a field with no format and a non-datetime format', () => {
    expect(validateDateTimeFormats(appWith({ type: 'datetime', format: 'MM/dd/yyyy HH:mm' }))).toBe(
      true
    )
    expect(validateDateTimeFormats(appWith({ type: 'datetime' }))).toBe(true)
    expect(validateDateTimeFormats(appWith({ type: 'barcode', format: 'EAN-13' }))).toBe(true)
  })
})

describe('datetimeFormatRefusalOf', () => {
  test('names the whole run of the unknown letter, and an unclosed quote', () => {
    expect(datetimeFormatRefusalOf('HH:mm A')).toContain('names "A"')
    expect(datetimeFormatRefusalOf("HH'h")).toContain('cannot be printed')
    expect(datetimeFormatRefusalOf("HH'h'mm")).toBeUndefined()
  })
})
