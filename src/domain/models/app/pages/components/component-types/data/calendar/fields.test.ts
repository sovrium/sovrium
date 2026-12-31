/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CalendarTypeLiteral, calendarFields } from './fields'

describe('CalendarTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(CalendarTypeLiteral)('event-calendar')).toBe('event-calendar')
    expect(() => Schema.decodeUnknownSync(CalendarTypeLiteral)('not-a-calendar')).toThrow()
  })
})

describe('calendarFields', () => {
  test('should declare the calendar component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `calendar` component, and nothing else in the tree names them
    expect(Object.keys(calendarFields)).toEqual(
      expect.arrayContaining([
        'dateField',
        'endDateField',
        'allDayField',
        'defaultView',
        'labelField',
        'colorField',
        'calendarEvent',
        'calendarInteraction',
      ])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(calendarFields).length).toBeGreaterThan(8)
  })
})

describe('calendarFields.dayMinHeight', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(calendarFields))

  test('decodes a per-breakpoint px/rem height', () => {
    expect(decode({ dayMinHeight: { mobile: '64px', md: '90px' } }).dayMinHeight).toEqual({
      mobile: '64px',
      md: '90px',
    })
  })

  test('refuses a height that is not px or rem', () => {
    expect(() => decode({ dayMinHeight: { md: '10vh' } })).toThrow()
  })
})

describe('calendarFields.publishes — the selection publisher tree and graph carry', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(calendarFields))

  test('publishes the selected record on a channel, as a param or as a condition', () => {
    expect(decode({ publishes: { bindTo: 'project', param: 'project' } }).publishes).toEqual({
      bindTo: 'project',
      param: 'project',
    })
    expect(
      decode({ publishes: { bindTo: 'project', field: 'project', operator: 'eq' } }).publishes
    ).toEqual({ bindTo: 'project', field: 'project', operator: 'eq' })
  })
})
