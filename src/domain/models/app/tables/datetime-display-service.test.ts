/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatDateRecipe, type DateRecipe } from '../../../kernel/format/date-recipe'
import { formatWithTokens } from '../../../kernel/format/date-tokens'
import { clockRecipeOf, fieldDateTimeRecipeOf, patternRecipeOf } from './datetime-display-service'

const NOON_UTC = '2026-11-20T12:00:00Z'
const PARIS = 'Europe/Paris'

const read = (recipe: DateRecipe | undefined, locale = 'en-US', value = NOON_UTC): string =>
  recipe === undefined ? 'none' : formatDateRecipe(value, recipe, locale, PARIS)

const datetime = (declared: Record<string, unknown>) => ({ type: 'datetime', ...declared })

describe('patternRecipeOf', () => {
  test.each([
    'd MMMM yyyy, HH:mm',
    'yyyy-MM-dd HH:mm:ss',
    "HH'h'mm",
    'EEE dd MMM YYYY',
    'EEEE D/MM',
  ])('writes %p exactly as the date tokens do', (pattern) => {
    for (const value of [NOON_UTC, '2026-03-05T23:07:09Z']) {
      const expected = formatWithTokens(new Date(value), pattern, {
        timezone: PARIS,
        locale: 'fr-FR',
      })
      expect(expected.ok).toBe(true)
      if (expected.ok) expect(read(patternRecipeOf(pattern), 'fr-FR', value)).toBe(expected.value)
    }
  })

  test('a pattern naming a letter outside the tokens has no recipe', () => {
    expect(patternRecipeOf('MM/DD/YYYY hh:mm A')).toBeUndefined()
  })
})

describe('fieldDateTimeRecipeOf', () => {
  test('dateFormat writes the day as numbers and timeFormat picks the clock, one space between', () => {
    expect(
      read(fieldDateTimeRecipeOf(datetime({ dateFormat: 'European', timeFormat: '24-hour' })))
    ).toBe('20/11/2026 13:00')
    expect(read(fieldDateTimeRecipeOf(datetime({ dateFormat: 'US', timeFormat: '12-hour' })))).toBe(
      '11/20/2026 1:00 PM'
    )
    expect(read(fieldDateTimeRecipeOf(datetime({ dateFormat: 'ISO' })))).toBe('2026-11-20 01:00 PM')
  })

  test('a pattern wins over the presets', () => {
    const field = datetime({
      format: 'd MMMM yyyy, HH:mm',
      dateFormat: 'US',
      timeFormat: '12-hour',
    })
    expect(read(fieldDateTimeRecipeOf(field))).toBe('20 November 2026, 13:00')
  })

  test('a stamp the engine writes reads its options as a datetime does', () => {
    for (const type of ['created-at', 'updated-at', 'deleted-at']) {
      expect(
        read(fieldDateTimeRecipeOf({ type, dateFormat: 'European', timeFormat: '24-hour' }))
      ).toBe('20/11/2026 13:00')
    }
  })

  test('a field declaring none of the three, or not a datetime, has no recipe', () => {
    expect(fieldDateTimeRecipeOf(datetime({ timeZone: PARIS }))).toBeUndefined()
    expect(fieldDateTimeRecipeOf({ type: 'date', dateFormat: 'ISO' })).toBeUndefined()
    expect(fieldDateTimeRecipeOf(undefined)).toBeUndefined()
  })
})

describe('clockRecipeOf', () => {
  test('the field timeFormat names the clock of a time-only reading', () => {
    expect(read(clockRecipeOf(datetime({ timeFormat: '24-hour' })))).toBe('13:00')
    expect(read(clockRecipeOf(datetime({ timeFormat: '12-hour' })))).toBe('1:00 PM')
    expect(clockRecipeOf(datetime({}))).toBeUndefined()
  })
})
