/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { matchesWorkedOut, projectWorkedOut } from './worked-out-comparison-service'

const NOON = '2026-03-01T12:00:00.000Z'

describe('a rule value read as the kind of the field', () => {
  test.each([
    ['number', 750, 750],
    ['number', '750', 750],
    ['number', ' 750.00 ', 750],
    ['yes-no', 'TRUE', true],
    ['yes-no', 0, false],
    ['instant', '2026-03-01', '2026-03-01T00:00:00.000Z'],
    ['instant', '2026-03-01T12:00', NOON],
    ['text', 'Paris', 'Paris'],
    ['text', 750, '750'],
  ] as const)('%s written %p is asked as %p', (kind, value, asked) => {
    expect(projectWorkedOut(kind, 'eq', value)).toEqual({ operator: 'equals', value: asked })
    expect(projectWorkedOut(kind, 'neq', value)).toEqual({ operator: 'notEquals', value: asked })
  })

  test('a day is the one written first, whatever clock and zone follow', () => {
    for (const value of ['2026-3-1', '2026-03-01', '2026-03-01T23:30:00-05:00']) {
      expect(matchesWorkedOut('day', 'eq', '2026-03-01', value)).toBe(true)
      expect(matchesWorkedOut('day', 'neq', '2026-03-01', value)).toBe(false)
      expect(matchesWorkedOut('day', 'eq', '2026-03-02', value)).toBe(false)
      expect(projectWorkedOut('day', 'eq', value)?.value).toContain('2026-03-01')
    }
  })

  test('a yes or no over a text is every spelling of it', () => {
    for (const stored of ['true', 'TRUE', 'True', 't', '1']) {
      expect(matchesWorkedOut('text', 'eq', stored, true)).toBe(true)
      expect(matchesWorkedOut('text', 'neq', stored, false)).toBe(true)
    }
    expect(matchesWorkedOut('text', 'eq', 'yes', true)).toBe(false)
  })
})

describe('a rule value that cannot be read as the kind', () => {
  test.each([
    ['number', 'n/a'],
    ['number', ''],
    ['number', true],
    ['yes-no', 'yes'],
    ['day', 'today'],
    ['day', 'tomorrow'],
    ['day', 'infinity'],
    ['day', '2026-02-30'],
    ['day', 20_260_301],
    ['instant', 'now'],
    ['instant', '2026-03-01T25:00'],
    ['unknown', 'anything'],
  ] as const)('%s written %p admits no row, with every operator', (kind, value) => {
    const rows = [value, 1, '1', true, '2026-03-01', new Date(NOON)]
    for (const operator of ['eq', 'neq', 'in'] as const) {
      expect(projectWorkedOut(kind, operator, value)).toBeUndefined()
      for (const stored of rows) {
        expect(matchesWorkedOut(kind, operator, stored, value)).toBe(false)
      }
    }
  })

  test('one in a list is left out, and a list of nothing else admits no row', () => {
    expect(projectWorkedOut('number', 'in', [750, 'n/a'])).toEqual({ operator: 'in', value: [750] })
    expect(matchesWorkedOut('number', 'in', 750, [750, 'n/a'])).toBe(true)
    expect(matchesWorkedOut('number', 'in', 10, [750, 'n/a'])).toBe(false)
    expect(projectWorkedOut('number', 'in', ['n/a', ''])).toBeUndefined()
  })

  test('a list is read by `in` alone', () => {
    expect(projectWorkedOut('number', 'in', [750, '10'])).toEqual({
      operator: 'in',
      value: [750, 10],
    })
    expect(projectWorkedOut('number', 'eq', [750])).toBeUndefined()
    expect(matchesWorkedOut('number', 'neq', 1, [750])).toBe(false)
  })
})

describe('a stored value in the shape its driver gives it', () => {
  test('a decimal as text, a whole number as a bigint, a yes or no as 1 or 0', () => {
    expect(matchesWorkedOut('number', 'eq', '750.00', 750)).toBe(true)
    expect(matchesWorkedOut('number', 'eq', 750n, '750')).toBe(true)
    expect(matchesWorkedOut('yes-no', 'eq', 1, true)).toBe(true)
    expect(matchesWorkedOut('yes-no', 'neq', 0, true)).toBe(true)
  })

  test('a decimal near a whole number is not that number, as PostgreSQL compares it', () => {
    const near = '0.99999999999999999999'
    expect(matchesWorkedOut('number', 'eq', near, 1)).toBe(false)
    expect(matchesWorkedOut('number', 'neq', near, 1)).toBe(true)
    expect(matchesWorkedOut('number', 'eq', '1.0000000000000000', 1)).toBe(true)
    expect(matchesWorkedOut('number', 'eq', '12.5000000000000000', 12.5)).toBe(true)
    // Beside a number that is not whole, PostgreSQL compares every one as a double.
    expect(matchesWorkedOut('number', 'in', near, [1, 2.5])).toBe(true)
  })

  test('a number too long for its digits to be kept is not read', () => {
    for (const value of ['9007199254740993', 9_007_199_254_740_992]) {
      expect(projectWorkedOut('number', 'eq', value)).toBeUndefined()
      expect(matchesWorkedOut('number', 'eq', '9007199254740993', value)).toBe(false)
      expect(matchesWorkedOut('number', 'neq', '5', value)).toBe(false)
    }
  })

  test('a day and an instant as a Date', () => {
    expect(matchesWorkedOut('day', 'eq', new Date('2026-03-01T00:00:00Z'), '2026-03-01')).toBe(true)
    expect(matchesWorkedOut('instant', 'eq', new Date(NOON), '2026-03-01T13:00:00+01:00')).toBe(
      true
    )
  })

  test('nothing stored, and a list, satisfy no operator', () => {
    for (const stored of [null, undefined, ['a']]) {
      for (const operator of ['eq', 'neq', 'in'] as const) {
        expect(matchesWorkedOut('text', operator, stored, 'a')).toBe(false)
      }
    }
  })
})

describe('a time of day', () => {
  test('is the same with and without its seconds', () => {
    for (const value of ['17:30', '17:30:00', ' 17:30 ']) {
      for (const stored of ['17:30', '17:30:00']) {
        expect(matchesWorkedOut('time', 'eq', stored, value)).toBe(true)
        expect(matchesWorkedOut('time', 'neq', stored, value)).toBe(false)
      }
      expect(matchesWorkedOut('time', 'neq', '17:30:05', value)).toBe(true)
    }
    expect(projectWorkedOut('time', 'eq', '8:05:30')).toEqual({
      operator: 'equals',
      value: '08:05:30',
    })
    expect(projectWorkedOut('time', 'neq', '17:30')?.operator).toBe('notIn')
  })

  test('written as anything else admits no row', () => {
    for (const value of ['noon', '25:00', 1730, true, '2026-03-01']) {
      expect(projectWorkedOut('time', 'neq', value)).toBeUndefined()
      expect(matchesWorkedOut('time', 'neq', '08:00:00', value)).toBe(false)
    }
  })
})

describe('a formula whose config names no kind', () => {
  test('is compared by what the value names', () => {
    expect(matchesWorkedOut('undeclared', 'eq', '750.00', 750)).toBe(true)
    expect(matchesWorkedOut('undeclared', 'eq', 1, true)).toBe(true)
    expect(matchesWorkedOut('undeclared', 'neq', false, true)).toBe(true)
    expect(matchesWorkedOut('undeclared', 'in', 'Big', ['Big', 'Huge'])).toBe(true)
    expect(projectWorkedOut('undeclared', 'eq', 750)).toEqual({
      operator: 'equals',
      value: 750,
      readAs: 'number',
    })
    expect(projectWorkedOut('undeclared', 'neq', 'Big')).toEqual({
      operator: 'notEquals',
      value: 'Big',
      readAs: 'text',
    })
    expect(projectWorkedOut('number', 'eq', 750)).toEqual({ operator: 'equals', value: 750 })
  })

  test.each([
    ['F', ['F'], ['M', 'false', false, 'f']],
    ['75', ['75', '75.0', '75.00', 75], ['075', '75,00', '751', 7.5]],
    ['007', ['007', '007.0', 7], ['7', '07']],
    ['7', ['7', '7.0', 7], ['007', '07']],
    ['0750', ['0750', 750], ['750', '750.00']],
    [' .5', [' .5', 0.5], ['0.5', 5]],
    ['17:30', ['17:30', '17:30:00'], ['17:30:01', '1730']],
    ['8:05', ['8:05', '08:05:00'], ['18:05:00']],
    ['2026-3-1', ['2026-3-1', '2026-03-01', new Date('2026-03-01T00:00:00Z')], [new Date(NOON)]],
    ['750.50', ['750.5', '750.500', 750.5], ['750.05']],
    ['true', ['true', true, 1, '1'], ['t', 'yes', false, 0]],
    ['False', ['False', 'false', false, 0, '0'], ['f', true, 1]],
    ['1', ['1', '1.0', 1, true], ['true', false]],
    ['0', ['0', '0.0', 0, false], ['false', true]],
    ['no', ['no'], ['false', false, 0]],
    ['Big', ['Big'], ['big', 750, true, new Date(NOON), ['Big', 'Small'], { Big: 1 }, '']],
    ['2026-03-01', ['2026-03-01', new Date('2026-03-01T00:00:00Z')], ['2026-3-1', new Date(NOON)]],
  ] as ReadonlyArray<readonly [string, readonly unknown[], readonly unknown[]]>)(
    'a text %p is its own text, and any other value another one',
    (value, same, other) => {
      for (const stored of same) {
        expect(matchesWorkedOut('undeclared', 'eq', stored, value)).toBe(true)
        expect(matchesWorkedOut('undeclared', 'in', stored, ['x', value])).toBe(true)
        expect(matchesWorkedOut('undeclared', 'neq', stored, value)).toBe(false)
      }
      for (const stored of other) {
        expect(matchesWorkedOut('undeclared', 'eq', stored, value)).toBe(false)
        expect(matchesWorkedOut('undeclared', 'neq', stored, value)).toBe(true)
      }
      expect(matchesWorkedOut('undeclared', 'neq', null, value)).toBe(false)
    }
  )

  test.each([['2026-03-01T12:00'], ['2026-03-01 12:00:00Z'], [[750, 'Big']]])(
    'admits no row for %p, which names no kind',
    (value) => {
      for (const operator of ['eq', 'neq', 'in'] as const) {
        expect(projectWorkedOut('undeclared', operator, value)).toBeUndefined()
        expect(matchesWorkedOut('undeclared', operator, 'Big', value)).toBe(false)
      }
    }
  )

  test('a list and a document are another text, however a rule writes one', () => {
    for (const stored of [['Big'], [], { Big: 1 }]) {
      for (const value of ['Big', '["Big"]', '{Big}', '{"Big":1}', '{"Big": 1}', '[]']) {
        expect(matchesWorkedOut('undeclared', 'eq', stored, value)).toBe(false)
        expect(matchesWorkedOut('undeclared', 'neq', stored, value)).toBe(true)
      }
    }
  })

  test('a value without end, or a number that is none, satisfies no rule', () => {
    for (const kind of ['undeclared', 'read:number', 'read:text'] as const) {
      for (const stored of [Infinity, -Infinity, NaN]) {
        for (const value of [750, '750', 'red', 'NaN', '2026-03-01']) {
          expect(matchesWorkedOut(kind, 'eq', stored, value)).toBe(false)
          expect(matchesWorkedOut(kind, 'neq', stored, value)).toBe(false)
        }
      }
    }
  })

  test('a day outside the years 1 to 9999 is found by the text the engine writes it by', () => {
    for (const year of ['+010239', '-000165', '0000']) {
      const instant = `${year}-11-20T00:00:00.000Z`
      for (const stored of [instant, new Date(instant)]) {
        expect(matchesWorkedOut('undeclared', 'eq', stored, instant)).toBe(true)
        expect(matchesWorkedOut('undeclared', 'neq', stored, instant)).toBe(false)
        expect(matchesWorkedOut('undeclared', 'eq', stored, '2026-03-01')).toBe(false)
        expect(matchesWorkedOut('undeclared', 'neq', stored, '2026-03-01')).toBe(true)
        expect(matchesWorkedOut('read:day', 'neq', stored, '2026-03-01')).toBe(false)
      }
    }
  })

  test('a text that only looks like a day is compared as the text it is', () => {
    const texts = ['0000-00-00', '0000-10-25', '0000-12-34', '+010239-11-20', 'red']
    for (const kind of ['undeclared', 'read:text'] as const) {
      for (const [stored, value] of texts.flatMap((one) => texts.map((other) => [one, other]))) {
        expect(matchesWorkedOut(kind, 'eq', stored, value)).toBe(stored === value)
        expect(matchesWorkedOut(kind, 'neq', stored, value)).toBe(stored !== value)
        expect(matchesWorkedOut(kind, 'in', stored, [value, 'blue'])).toBe(stored === value)
      }
    }
  })

  test('a number too long for its digits to be kept is compared as it is written', () => {
    const [written, near] = ['9007199254740993', Number('9007199254740993')]
    expect(matchesWorkedOut('undeclared', 'eq', written, written)).toBe(true)
    expect(matchesWorkedOut('undeclared', 'neq', written, '9007199254740992')).toBe(true)
    for (const asked of [written, '9007199254740992', '9007199254740993.0']) {
      expect(matchesWorkedOut('undeclared', 'eq', near, asked)).toBe(false)
      expect(matchesWorkedOut('undeclared', 'neq', near, asked)).toBe(true)
    }
    expect(matchesWorkedOut('undeclared', 'eq', 1_600_000_000_000_000, '1600000000000000')).toBe(
      true
    )
  })

  test('a day written with a time is left out of a list', () => {
    expect(matchesWorkedOut('undeclared', 'in', 'Big', ['Big', '2026-03-01T12:00'])).toBe(true)
    expect(matchesWorkedOut('undeclared', 'in', NOON, ['Big', NOON])).toBe(false)
  })
})

describe.each(['undeclared', 'read:number'] as const)('a number asked of %s', (kind) => {
  test.each(['1e3', ' 750 ', '0x10', 'Infinity', 'NaN', '', '.5', '5.', '9'.repeat(256), true])(
    '%p is no number, so no rule naming one admits it',
    (stored) => {
      expect(matchesWorkedOut(kind, 'eq', stored, Number(stored) || 0)).toBe(false)
      expect(matchesWorkedOut(kind, 'neq', stored, 12)).toBe(false)
    }
  )

  test('a decimal is compared as the nearest number it can be kept as', () => {
    expect(matchesWorkedOut(kind, 'eq', '0.99999999999999999999', 1)).toBe(true)
    expect(matchesWorkedOut(kind, 'neq', '0.99999999999999999999', 1)).toBe(false)
    expect(matchesWorkedOut(kind, 'eq', 0.300_000_000_000_000_04, 0.3)).toBe(false)
    expect(matchesWorkedOut(kind, 'eq', '0.30000000000000004', 0.3)).toBe(false)
  })
})

describe('a formula computed as it is read is read as the type written for it', () => {
  test('a yes or no', () => {
    for (const kind of ['undeclared', 'read:yes-no'] as const) {
      for (const stored of ['yes', ' true ', '', 'n/a', '750', 2]) {
        expect(matchesWorkedOut(kind, 'eq', stored, true)).toBe(false)
        expect(matchesWorkedOut(kind, 'neq', stored, true)).toBe(false)
      }
      for (const stored of ['TRUE', '1', 1, '1.00', true]) {
        expect(matchesWorkedOut(kind, 'eq', stored, true)).toBe(true)
        expect(matchesWorkedOut(kind, 'neq', stored, false)).toBe(true)
        expect(matchesWorkedOut(kind, 'neq', stored, true)).toBe(false)
      }
    }
    expect(matchesWorkedOut('read:yes-no', 'eq', 'true', 'TRUE')).toBe(true)
    expect(matchesWorkedOut('read:yes-no', 'neq', 'true', 'yes')).toBe(false)
  })

  test('a text', () => {
    expect(matchesWorkedOut('read:text', 'eq', '750.00', 750)).toBe(true)
    expect(matchesWorkedOut('read:text', 'neq', 750, '750')).toBe(false)
    expect(matchesWorkedOut('read:text', 'eq', true, true)).toBe(true)
    expect(matchesWorkedOut('read:text', 'eq', 1, true)).toBe(true)
    expect(matchesWorkedOut('read:text', 'neq', '750.00, 12.00', 750)).toBe(true)
    expect(matchesWorkedOut('read:text', 'neq', '17:30:00', '17:30')).toBe(false)
    expect(matchesWorkedOut('read:text', 'eq', new Date(NOON), '2026-03-01 12:00Z')).toBe(true)
    expect(matchesWorkedOut('read:text', 'eq', '2026-03-01', '2026-03-01T12:00')).toBe(false)
  })

  test('a day and an instant, which a text writing no day is not', () => {
    const midnight = new Date('2026-03-01T00:00:00Z')
    for (const stored of ['2026-03-01', '2026-03-01T00:00:00.000Z', midnight]) {
      expect(matchesWorkedOut('read:day', 'eq', stored, '2026-3-1')).toBe(true)
      expect(matchesWorkedOut('read:instant', 'eq', stored, '2026-03-01')).toBe(true)
      expect(matchesWorkedOut('read:instant', 'neq', stored, NOON)).toBe(true)
      expect(matchesWorkedOut('read:day', 'neq', stored, '2026-03-01')).toBe(false)
    }
    expect(matchesWorkedOut('read:instant', 'eq', new Date(NOON), NOON)).toBe(true)
    expect(matchesWorkedOut('read:day', 'eq', new Date(NOON), '2026-03-01')).toBe(true)
    expect(matchesWorkedOut('read:day', 'neq', NOON, '2026-03-01')).toBe(false)
    for (const kind of ['read:day', 'read:instant'] as const) {
      expect(matchesWorkedOut(kind, 'neq', 'n/a', '2026-03-01')).toBe(false)
      expect(matchesWorkedOut(kind, 'neq', 5, '2026-03-01')).toBe(false)
    }
  })
})
