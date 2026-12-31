/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sheetNameCharactersCheck, sheetNameCheck, sheetNameKey } from './sheet-name-validation'

const CHARACTERS = {
  code: 'sheet-name-characters' as const,
  message: 'A sheet name may not hold control, direction or invisible characters',
}
const SPACES = {
  code: 'sheet-name-spaces' as const,
  message: 'A sheet name may not begin or end with a space',
}

describe('a sheet name', () => {
  test.each([
    'Budget\u061C',
    '\u200BBudget',
    'Bud\u200Dget',
    'Budget\uFEFF',
    'Bud\u00ADget',
    'Bud\u180Eget',
    'Bu\u034Fdget',
    'Bud\u2060get',
    'Bud\u3164get',
    'Budget\u{E0041}',
    'Budget\uFE0F',
    '1\u200D2',
    'Bud\uD800get',
    'Bud\u2028get',
    'Bud\tget',
    'Budget\u0000',
    'Budget\u0085',
    'Budget\u202Etxt.exe',
    '\u2066Budget\u2069',
  ])('refuses %j with sheet-name-characters', (name) => {
    expect(sheetNameCheck(name)).toEqual(CHARACTERS)
    expect(sheetNameCharactersCheck(name)).toBe(CHARACTERS.message)
  })

  test.each([' Budget', 'Budget ', 'Budget\u00A0', '\u3000Budget'])(
    'refuses %j with sheet-name-spaces, never trimming it',
    (name) => {
      expect(sheetNameCheck(name)).toEqual(SPACES)
    }
  )

  test.each([
    'Budget 2026',
    'Pr\u00E9visions',
    '\u9810\u7B97',
    '\u0628\u0648\u062F\u062C\u0647',
    'Q1 \u00B7 Ventes',
    '\u2764\uFE0F Budget',
    '\u{1F469}\u200D\u{1F4BB} Team',
    '\u{1F44D}\u{1F3FD} Approved',
    '#\uFE0F\u20E3 Tickets',
    '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} Scotland',
  ])('accepts %j', (name) => {
    expect(sheetNameCheck(name)).toBe(true)
    expect(sheetNameCharactersCheck(name)).toBe(true)
  })

  test('checks the characters before the edges', () => {
    expect(sheetNameCheck('\tBudget')).toEqual(CHARACTERS)
  })
})

describe('the same name', () => {
  test.each([
    ['\uFF22\uFF35\uFF24\uFF27\uFF25\uFF34', 'budget'],
    ['\uFB01les', 'files'],
    ['\u2764\uFE0F Budget', '\u2764 Budget'],
    ['Budget  2026', 'Budget 2026'],
  ])('%j and %j are one name', (one, other) => {
    expect(sheetNameKey(one)).toBe(sheetNameKey(other))
  })

  test('different names keep different keys', () => {
    expect(sheetNameKey('Costs')).not.toBe(sheetNameKey('Cost'))
  })
})
