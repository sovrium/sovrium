/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  DateRangePickerTypeLiteral,
  DateRangePresetSchema,
  dateRangePickerFields,
} from './date-range-picker'

const decode = Schema.decodeUnknownSync(Schema.Struct(dateRangePickerFields))

const ALL_PRESETS = [
  'today',
  'yesterday',
  'last-7-days',
  'last-30-days',
  'this-month',
  'last-month',
  'this-quarter',
  'last-quarter',
  'this-year',
  'last-year',
] as const

describe('DateRangePickerTypeLiteral', () => {
  test('decodes "date-range-picker"', () => {
    // `decodeSync`, not `decodeUnknownSync`: the literal is already assignable
    // to the Encoded type, so the unknown door would discard the compile-time
    // check for nothing.
    expect(Schema.decodeSync(DateRangePickerTypeLiteral)('date-range-picker')).toBe(
      'date-range-picker'
    )
  })

  test('refuses the sibling it sits beside rather than inside', () => {
    // `date-picker` keeps its own `datePickerMode: 'range'`; the two types are
    // neighbours in the kit, so neither name may decode as the other.
    expect(() => Schema.decodeUnknownSync(DateRangePickerTypeLiteral)('date-picker')).toThrow()
  })
})

describe('dateRangePickerFields: the minimum', () => {
  test('every key is optional — a bare picker is a usable picker', () => {
    expect(() => decode({})).not.toThrow()
  })

  test('needs only a name to submit its interval', () => {
    expect(decode({ name: 'period' }).name).toBe('period')
  })
})

describe('DateRangePresetSchema', () => {
  test('decodes every named period the engine can compute', () => {
    for (const preset of ALL_PRESETS) {
      expect(Schema.decodeSync(DateRangePresetSchema)(preset)).toBe(preset)
    }
  })

  test('refuses a preset nobody has taught the engine to compute', () => {
    // Closed by design: a member absent from the list is a schema change, not a
    // config one, so it is refused by name rather than silently offered empty.
    expect(() => Schema.decodeUnknownSync(DateRangePresetSchema)('last-week')).toThrow()
  })
})

describe('dateRangePickerFields: presets', () => {
  test('carries a preset column in the order given', () => {
    const decoded = decode({ presets: ['today', 'last-7-days', 'this-month'] })
    expect(decoded.presets?.length).toBe(3)
    expect(decoded.presets?.[1]).toBe('last-7-days')
  })

  test('refuses an unknown preset inside the column', () => {
    expect(() => decode({ presets: ['today', 'last-week'] })).toThrow()
  })
})

describe('dateRangePickerFields: months', () => {
  test('accepts one calendar and two', () => {
    expect(decode({ months: 1 }).months).toBe(1)
    expect(decode({ months: 2 }).months).toBe(2)
  })

  test('refuses a third calendar', () => {
    // Two is the panel's whole shape — a period crossing one month boundary.
    // Three is not a wider default, it is a panel nobody has drawn.
    expect(() => decode({ months: 3 })).toThrow()
    expect(() => decode({ months: 0 })).toThrow()
  })
})

describe('dateRangePickerFields: the interval', () => {
  test('carries an ISO 8601 interval as the initial period', () => {
    expect(decode({ value: '2026-09-01/2026-09-30' }).value).toBe('2026-09-01/2026-09-30')
  })

  test('refuses an empty name or value', () => {
    expect(() => decode({ name: '' })).toThrow()
    expect(() => decode({ value: '' })).toThrow()
  })

  test('refuses a preset name in `value`, by pattern', () => {
    // The docstring says a preset name is not accepted here, and the pattern is
    // what makes that true rather than aspirational: `this-month` is a legal
    // member of `presets` and a meaningless initial period, so the field would
    // otherwise mean two things depending on which string it held.
    expect(() => decode({ value: 'this-month' })).toThrow()
  })

  test('accepts a deferred reference as the initial period', () => {
    // The two forms a row template writes. Both are resolved per row, so the
    // pattern has to admit them beside the literal interval or a Configuration
    // row could not draw one.
    expect(decode({ value: '$record.period' }).value).toBe('$record.period')
    expect(decode({ value: '$param.window' }).value).toBe('$param.window')
  })

  test('refuses a half-written interval', () => {
    // A single date is the mistake this pattern is most likely to meet — an
    // author reaching for `date-picker`'s shape — and it is the one a renderer
    // would otherwise have to guess an end for.
    expect(() => decode({ value: '2026-09-01' })).toThrow()
    expect(() => decode({ value: '2026-09-01/' })).toThrow()
  })

  test('an inverted min/max pair is not refused either', () => {
    // Both bounds are free ISO strings and the schema encodes no ordering
    // between them; that comparison belongs to whatever draws the calendar.
    expect(() => decode({ minDate: '2026-12-31', maxDate: '2026-01-01' })).not.toThrow()
  })
})

describe('dateRangePickerFields: the full round trip', () => {
  test('carries every key at once', () => {
    const decoded = decode({
      label: 'Period',
      name: 'period',
      placeholder: 'Pick a period',
      value: '2026-09-01/2026-09-30',
      dateFormat: 'D MMM YYYY',
      minDate: '2026-01-01',
      maxDate: '2026-12-31',
      months: 2,
      presets: ['today', 'last-7-days', 'this-month', 'last-month'],
      visibility: { when: 'authenticated' },
    })
    expect(decoded.name).toBe('period')
    expect(decoded.months).toBe(2)
    expect(decoded.presets?.length).toBe(4)
    expect(decoded.dateFormat).toBe('D MMM YYYY')
  })
})

describe('dateRangePickerFields.publishes', () => {
  test('publishes the period as two conditions on one date field', () => {
    expect(decode({ publishes: { bindTo: 'deals', field: 'closing' } }).publishes).toEqual({
      bindTo: 'deals',
      field: 'closing',
    })
  })

  test('or as two request params', () => {
    expect(
      decode({ publishes: { bindTo: 'period', params: { from: 'from', to: 'to' } } }).publishes
    ).toEqual({ bindTo: 'period', params: { from: 'from', to: 'to' } })
  })

  test('refuses a one-value publisher, which would lose an end of the period', () => {
    expect(() => decode({ publishes: { bindTo: 'deals', param: 'closing' } })).toThrow()
    expect(() => decode({ publishes: { bindTo: 'period', params: { from: 'from' } } })).toThrow()
  })

  test('decodes weekStartsOn and refuses a day past Saturday', () => {
    expect(decode({ weekStartsOn: 1 })).toEqual({ weekStartsOn: 1 })
    expect(() => decode({ weekStartsOn: 7 })).toThrow('at ["weekStartsOn"]')
  })
})
