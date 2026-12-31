/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatDateRecipe, type DateRecipe } from './date-recipe'

const NOON_UTC = '2026-11-20T12:00:00Z'

describe('formatDateRecipe', () => {
  test('writes literals, Latin-digit parts and Intl readings in order, at the zone', () => {
    const recipe: DateRecipe = [
      { p: { day: 'numeric' }, t: 'day' },
      '/',
      { p: { month: 'numeric' }, t: 'month' },
      ' ',
      { f: { month: 'long' } },
    ]
    expect(formatDateRecipe(NOON_UTC, recipe, 'fr-FR', 'Europe/Paris')).toBe('20/11 novembre')
  })

  test('writes AM or PM by the hour of the 24-hour clock at the zone', () => {
    const recipe: DateRecipe = [
      { p: { hour: 'numeric', hourCycle: 'h12' }, t: 'hour' },
      ' ',
      { ap: 1 },
    ]
    expect(formatDateRecipe(NOON_UTC, recipe, 'en-US', 'Europe/Paris')).toBe('1 PM')
    expect(formatDateRecipe('2026-11-20T06:00:00Z', recipe, 'en-US', 'Europe/Paris')).toBe('7 AM')
  })

  test('a midnight hour on the 24-hour clock reads 00, never 24', () => {
    const recipe: DateRecipe = [{ p: { hour: '2-digit', hourCycle: 'h23' }, t: 'hour' }]
    expect(formatDateRecipe('2026-11-19T23:00:00Z', recipe, 'en-US', 'Europe/Paris')).toBe('00')
  })

  test('local and an unknown zone fall back to the runtime zone rather than failing', () => {
    const recipe: DateRecipe = [{ p: { year: 'numeric' }, t: 'year' }]
    expect(formatDateRecipe(NOON_UTC, recipe, 'en-US', 'local')).toBe('2026')
    expect(formatDateRecipe(NOON_UTC, recipe, 'en-US', 'Not/AZone')).toBe('2026')
  })

  test('a value that names no moment comes back as it came', () => {
    expect(formatDateRecipe('soon', [{ f: { year: 'numeric' } }], 'en-US', 'UTC')).toBe('soon')
  })
})
