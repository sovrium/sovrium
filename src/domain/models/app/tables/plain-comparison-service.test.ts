/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keyKindOf, matchesPlain, plainKindOf, projectPlain } from './plain-comparison-service'

const NOON = '2026-03-01T12:00:00.000Z'

const linkTo = (relatedTable: string) => ({ name: 'link', type: 'relationship', relatedTable })

/** The records among `stored` a rule admits. */
const admitted = (
  kind: Parameters<typeof matchesPlain>[0],
  operator: string,
  stored: readonly unknown[],
  value: unknown
) => stored.filter((one) => matchesPlain(kind, operator, one, value))

describe('a rule value read as the kind of a plain field', () => {
  test('a time of day is one time however it is written', () => {
    for (const value of ['17:30', '17:30:00', ' 17:30 ', '17:30:00.000']) {
      expect(admitted('time', 'eq', ['08:00:00', '17:30:00', '17:30', null], value)).toEqual([
        '17:30:00',
        '17:30',
      ])
      expect(admitted('time', 'neq', ['08:00:00', '17:30:00', null], value)).toEqual(['08:00:00'])
    }
  })

  test('a number or a yes or no over a text is its text, and nothing else', () => {
    expect(projectPlain('text', 'eq', 75)).toEqual({ operator: 'equals', value: '75' })
    expect(admitted('text', 'eq', ['1', 'true', 'TRUE'], true)).toEqual(['true'])
    expect(admitted('text', 'neq', ['0', 'false', null], false)).toEqual(['0'])
    expect(admitted('text', 'in', ['75', '75.0'], [75, 99])).toEqual(['75'])
  })

  test('a text that is a number is that number', () => {
    for (const value of [4, '4', '4.0', ' 4 ', '4e0', '0x4']) {
      expect(projectPlain('number', 'eq', value)).toEqual({ operator: 'equals', value: 4 })
      expect(admitted('number', 'neq', [2, 4, '4.00', null], value)).toEqual([2])
    }
  })

  test('a number the column does not hold is still a number', () => {
    for (const value of [4.5, 3_000_000_000, 1e16]) {
      expect(admitted('number', 'neq', [2, 4, null], value)).toEqual([2, 4])
      expect(admitted('number', 'eq', [2, 4, null], value)).toEqual([])
    }
  })

  test('a yes or no written as a text is that yes or no', () => {
    for (const value of [true, 1, 'true', 'TRUE', '1', 't']) {
      expect(admitted('yes-no', 'eq', [true, false, null], value)).toEqual([true])
      expect(admitted('yes-no', 'neq', [true, false, null], value)).toEqual([false])
    }
    // A column without a type of its own may hold the word.
    expect(projectPlain('yes-no', 'eq', true)?.value).toContain('true')
  })

  test('a day is the one written, whatever clock and zone follow', () => {
    for (const value of ['2026-03-01', '2026-3-1', NOON, '2026-03-01T23:30:00-03:00']) {
      expect(admitted('day', 'eq', ['2026-03-01', '2026-03-02'], value)).toEqual(['2026-03-01'])
    }
  })

  test('an instant is one moment, and a day its midnight', () => {
    expect(admitted('instant', 'eq', [NOON], '2026-03-01T13:00:00+01:00')).toEqual([NOON])
    expect(admitted('instant', 'eq', [NOON], '2026-03-01T12:00')).toEqual([NOON])
    expect(admitted('instant', 'eq', [NOON, '2026-03-01T00:00:00.000Z'], '2026-03-01')).toEqual([
      '2026-03-01T00:00:00.000Z',
    ])
  })

  test('a moment is read in every zone there is, the farthest included', () => {
    expect(admitted('instant', 'eq', [NOON], '2026-03-02T02:00:00+14:00')).toEqual([NOON])
    expect(admitted('instant', 'neq', [NOON], '2026-03-02T03:59:00+15:59')).toEqual([])
    // A day whose number is sixteen or more is no offset.
    expect(admitted('day', 'eq', ['2026-03-16'], '2026-03-16')).toEqual(['2026-03-16'])
  })

  test('a moment finer than a record shows is no other moment', () => {
    expect(admitted('instant', 'eq', [NOON], '2026-03-01T12:00:00.000500Z')).toEqual([])
    expect(admitted('instant', 'neq', [NOON], '2026-03-01T12:00:00.000500Z')).toEqual([NOON])
  })

  test('a unique number is one whatever its capitals', () => {
    const key = '6f0c1f3e-0000-4000-8000-00000000000b'
    expect(admitted('unique-number', 'eq', [key], key.toUpperCase())).toEqual([key])
    expect(projectPlain('unique-number', 'neq', 'n/a')).toBeUndefined()
    expect(projectPlain('unique-number', 'neq', 1)).toBeUndefined()
  })

  test('a document is compared by the one text it may hold', () => {
    expect(admitted('document', 'eq', ['word', { a: 1 }, null], 'word')).toEqual(['word'])
    expect(admitted('document', 'neq', ['word', { a: 1 }, null], 'word')).toEqual([{ a: 1 }])
    expect(projectPlain('document', 'neq', 1)).toEqual({ operator: 'notEquals', value: '1' })
  })
})

describe('a rule value that cannot be read as the kind of a plain field', () => {
  test.each([
    ['number', 'n/a'],
    ['number', ''],
    ['number', true],
    ['number', 'NaN'],
    ['number', 'Infinity'],
    ['number', '4,0'],
    ['yes-no', 'yes'],
    ['yes-no', 4],
    ['day', 'today'],
    ['day', 'infinity'],
    ['day', '2026-02-30'],
    ['day', '03/01/2026'],
    ['instant', 'now'],
    ['instant', '17:30'],
    ['instant', '2026-03-01T09:30:00+16:00'],
    ['instant', '2026-03-01T09:30-1700'],
    ['day', '2026-03-01T09:30:00.500+23'],
    ['time', 'now'],
    ['time', '5:30 PM'],
    ['time', '25:00'],
    ['time', 1],
    ['unknown', 'word'],
  ] as const)('%s written %p names nothing', (kind, value) => {
    for (const operator of ['eq', 'neq', 'in']) {
      expect(projectPlain(kind, operator, value)).toBeUndefined()
      expect(matchesPlain(kind, operator, value, value)).toBe(false)
    }
  })

  test('it is left out of a list', () => {
    expect(projectPlain('number', 'in', ['4', 'n/a'])).toEqual({ operator: 'in', value: [4] })
    expect(projectPlain('number', 'in', ['n/a'])).toBeUndefined()
    expect(projectPlain('text', 'in', [])).toEqual({ operator: 'in', value: [] })
  })
})

describe('a list under eq or neq', () => {
  test('of one value is that value, of any other length names nothing', () => {
    expect(admitted('text', 'eq', ['13', '75'], ['75'])).toEqual(['75'])
    expect(admitted('number', 'neq', [2, 4], [4])).toEqual([2])
    for (const value of [['13', '75'], []]) {
      expect(projectPlain('text', 'eq', value)).toBeUndefined()
      expect(projectPlain('text', 'neq', value)).toBeUndefined()
    }
  })
})

describe('the kind of a plain field', () => {
  const people = { name: 'people', primaryKey: { type: 'uuid' }, fields: [] }
  const sites = { name: 'sites', primaryKey: { type: 'text' }, fields: [] }
  const codes = { name: 'codes', fields: [{ name: 'id', type: 'single-line-text' }] }
  const lines = { name: 'lines', primaryKey: { type: 'bigserial' }, fields: [] }
  const pairs = { name: 'pairs', primaryKey: { type: 'composite' }, fields: [] }
  const orders = { name: 'orders', fields: [] }
  const regions = { name: 'regions', fields: [] }
  const app = {
    auth: { scopeTables: ['regions', 'lines', 'codes'] },
    tables: [people, sites, codes, lines, pairs, orders, regions],
  }

  test.each([
    ['single-select', 'text'],
    ['user', 'text'],
    ['duration', 'number'],
    ['count', 'number'],
    ['checkbox', 'yes-no'],
    ['date', 'day'],
    ['created-at', 'instant'],
    ['time', 'time'],
    ['json', 'document'],
    ['multiple-attachments', 'document'],
    ['geolocation', 'unknown'],
    ['array', 'unknown'],
  ])('%s is a %s', (type, kind) => {
    expect(plainKindOf({ name: 'one', type }, app)).toBe(kind as never)
  })

  test('a link follows the key of the table it names', () => {
    expect(plainKindOf(linkTo('people'), app)).toBe('unique-number')
    expect(plainKindOf(linkTo('sites'), app)).toBe('text')
    expect(plainKindOf(linkTo('codes'), app)).toBe('text')
    expect(plainKindOf(linkTo('lines'), app)).toBe('number')
  })

  test('a key left undeclared is a whole number, or a text on a table accounts are assigned to', () => {
    expect(plainKindOf(linkTo('orders'), app)).toBe('number')
    expect(plainKindOf(linkTo('regions'), app)).toBe('text')
    expect(plainKindOf(linkTo('regions'), { tables: app.tables })).toBe('number')
    expect(keyKindOf(orders, undefined)).toBe('number')
    expect(keyKindOf(regions, ['regions'])).toBe('text')
    // The rows of a table in an outside database, and a table with no name, tell no key.
    expect(keyKindOf({ ...orders, source: { connection: 'shop' } }, undefined)).toBeUndefined()
    expect(keyKindOf({ fields: [] }, undefined)).toBeUndefined()
  })

  test('a field or a key the config does not describe is not told', () => {
    expect(plainKindOf({ name: 'one' }, app)).toBeUndefined()
    expect(plainKindOf(linkTo('pairs'), app)).toBeUndefined()
    expect(plainKindOf(linkTo('elsewhere'), app)).toBeUndefined()
    expect(plainKindOf({ name: 'file', type: 'single-attachment', storeMetadata: true }, {})).toBe(
      'document'
    )
  })
})
