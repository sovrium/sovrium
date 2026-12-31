/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  broughtOf,
  cellText,
  holdsValue,
  isEmptyCell,
  sameBrought,
  sameCell,
  withAbsentTies,
  writableValue,
  type CellField,
  type CellReader,
  type LinkReader,
} from './match-cell-service'

const field = (type: string, entry: CellField['entry'] = {}): CellField => ({
  name: 'value',
  type,
  entry,
})

const company = field('relationship', { relatedTable: 'companies', relationType: 'many-to-one' })
const teams = field('relationship', { relatedTable: 'teams', relationType: 'many-to-many' })

/** Two companies in the app, `7` and `8`; `gone` is deleted for good, and `8` left its source. */
const links: LinkReader = {
  idOf: (_table, key) => ({ harbour: '7', vogt: '8' })[key],
  isGone: (_table, record) => (typeof record === 'string' ? record === '9' : record.key === 'gone'),
  isAbsent: (_table, id) => id === '8',
  nameOf: (_table, record) => (record === '7' ? 'Harbour' : 'another'),
}

const reader: CellReader = {
  links,
  accounts: new Map([['ann@example.com', 'u-1']]),
  fileKeyOf: ({ position }, path) => `${String(position)}-${path}`,
  zone: 'UTC',
  language: 'fr',
}

const given = (value: unknown) => ({ table: 'contacts', key: 'c-1', value })

describe('isEmptyCell', () => {
  test('takes an unticked box for an empty one', () => {
    expect(isEmptyCell(field('checkbox'), 0)).toBe(true)
    expect(isEmptyCell(field('checkbox'), 1)).toBe(false)
    expect(isEmptyCell(field('integer'), 0)).toBe(false)
    expect(isEmptyCell(field('multi-select'), '[]')).toBe(true)
  })
})

describe('sameCell', () => {
  test('compares a cell with one read back from a file', () => {
    expect(sameCell('2026-01-02T00:00:00.000Z', new Date('2026-01-02T00:00:00Z'))).toBe(true)
    expect(sameCell(null, undefined)).toBe(true)
    expect(sameCell(1, 2)).toBe(false)
  })
})

describe('sameBrought', () => {
  test('compares a link by the record it leads to, however it is written', () => {
    expect(sameBrought(company, ['7'], '@companies.harbour', links)).toBe(true)
    expect(sameBrought(company, ['7'], '@companies.vogt', links)).toBe(false)
  })

  test('takes a link to a record gone for good for none', () => {
    expect(broughtOf(company, '@companies.gone', links)).toEqual([])
    expect(sameBrought(company, null, '@companies.gone', links)).toBe(true)
  })
})

describe('writableValue', () => {
  test('writes a link by the id the app has, and leaves one on its way as it is', () => {
    expect(writableValue(company, '@companies.harbour', links)).toBe(7)
    expect(writableValue(company, '@companies.new', links)).toBe('@companies.new')
    expect(writableValue(teams, ['@teams.gone', '@teams.vogt'], links)).toEqual([8])
    expect(writableValue(company, '@companies.gone', links)).toBeNull()
  })
})

describe('withAbsentTies', () => {
  test('keeps a tie lost only because its record is gone from the source', () => {
    expect(withAbsentTies(company, { before: ['8'], now: undefined }, links)).toBe('8')
    expect(withAbsentTies(company, { before: ['7'], now: undefined }, links)).toBeUndefined()
    expect(withAbsentTies(teams, { before: ['7', '8'], now: ['@teams.harbour'] }, links)).toEqual([
      '@teams.harbour',
      '8',
    ])
  })

  test('gives way to another record in a link that takes one', () => {
    const now = '@companies.harbour'
    expect(withAbsentTies(company, { before: ['8'], now }, links)).toBe(now)
  })
})

describe('holdsValue', () => {
  test('compares in the form the app stores', () => {
    expect(holdsValue(field('single-line-text'), 'Ann', given('Ann'), reader)).toBe(true)
    expect(holdsValue(field('user'), 'u-1', given('@user:Ann@example.com'), reader)).toBe(true)
    expect(
      holdsValue(field('single-attachment'), '0-abc/plan.pdf', given('@asset:abc/plan.pdf'), reader)
    ).toBe(true)
  })

  test('reads a translated text in the language an import writes', () => {
    const translated = field('single-line-text', { translatable: true })
    const cell = '{"fr":"Bonjour","en":"Hello"}'
    expect(holdsValue(translated, cell, given('Bonjour'), reader)).toBe(true)
    expect(holdsValue(translated, cell, given('Hello'), reader)).toBe(false)
  })

  test('holds nothing where the source gives something, and the other way', () => {
    expect(holdsValue(field('email'), null, given('a@b.example'), reader)).toBe(false)
    expect(holdsValue(field('email'), 'a@b.example', given(undefined), reader)).toBe(false)
    expect(holdsValue(field('checkbox'), 0, given(undefined), reader)).toBe(true)
  })
})

describe('cellText', () => {
  test('gives what a person reads', () => {
    expect(cellText(company, 7, reader)).toBe('Harbour')
    expect(cellText(field('user'), 'u-1', reader)).toBe('ann@example.com')
    expect(cellText(field('multi-select'), '["a","b"]', reader)).toBe('a, b')
    expect(cellText(field('checkbox'), null, reader)).toBe('no')
    expect(cellText(field('email'), null, reader)).toBe('')
    expect(cellText(field('single-attachment'), '@asset:abc/plan.pdf', reader)).toBe('plan.pdf')
  })

  test('never reads out a value nobody may read back', () => {
    expect(cellText(field('single-line-text', { writeOnly: true }), 'secret', reader)).toBe(
      'hidden'
    )
  })
})
