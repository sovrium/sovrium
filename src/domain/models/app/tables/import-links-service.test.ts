/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  importedLinksOf,
  judgeName,
  loopingRows,
  namingOrder,
  nameFieldOf,
  nameIn,
  type NamesFound,
} from './import-links-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'links',
  tables: [
    { id: 1, name: 'companies', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'manager',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
        },
        {
          id: 4,
          name: 'reports',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'one-to-many',
        },
        {
          id: 5,
          name: 'by_code',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          relatedField: 'code',
        },
      ],
    },
  ],
} as unknown as App

const keyOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')

describe('importedLinksOf', () => {
  test('lists the links a name can fill, with the field that names their records', () => {
    expect(importedLinksOf(app, 'contacts')).toEqual([
      { field: 'company', relatedTable: 'companies', many: false, shownFields: ['name'] },
      { field: 'manager', relatedTable: 'contacts', many: false, shownFields: ['name'] },
    ])
    expect(importedLinksOf(app, 'companies')).toEqual([])
  })
})

describe('nameIn and nameFieldOf', () => {
  test('a number is an id, a blank is nothing', () => {
    expect(nameIn({ company: 12 }, 'company')).toBeUndefined()
    expect(nameIn({ company: '  ' }, 'company')).toBeUndefined()
    expect(nameIn({ company: ' Horizon ' }, 'company')).toBe('Horizon')
  })

  test('a name is written only in a field that takes a text', () => {
    expect(nameFieldOf(app.tables?.[0], ['name'])).toBe('name')
    expect(nameFieldOf(app.tables?.[1], ['manager'])).toBeUndefined()
  })
})

describe('judgeName', () => {
  const none: NamesFound = {
    holders: new Map(),
    ids: new Map(),
    writtenAsId: (text) => /^\d+$/.test(text),
    refused: new Map(),
  }

  test('ties to the one record of that name, and to none of two', () => {
    const one = { ...none, holders: new Map([['horizon', { total: 1, id: 7 }]]) }
    const two = { ...none, holders: new Map([['horizon', { total: 2, id: 7 }]]) }
    expect(judgeName(keyOf, 'HORIZON.', one)).toEqual({ kind: 'record', id: 7 })
    expect(judgeName(keyOf, 'Horizon', two)).toEqual({
      kind: 'untied',
      why: { reason: 'several', count: 2 },
    })
  })

  test('a text is a name first, then an id', () => {
    const both = {
      ...none,
      holders: new Map([['12', { total: 1, id: 3 }]]),
      ids: new Map([
        ['12', 12],
        ['13', 13],
      ]),
    }
    expect(judgeName(keyOf, '12', both)).toEqual({ kind: 'record', id: 3 })
    expect(judgeName(keyOf, '13', both)).toEqual({ kind: 'record', id: 13 })
  })

  test('adds a name nobody has, unless something refuses it', () => {
    expect(judgeName(keyOf, 'Nordic Timber', none)).toEqual({ kind: 'new', key: 'nordictimber' })
    const why = { reason: 'missing-field', missing: ['registration'] } as const
    const refused = new Map([['nordictimber', why]])
    expect(judgeName(keyOf, 'Nordic Timber', { ...none, refused })).toEqual({ kind: 'untied', why })
    expect(judgeName(keyOf, '--', none)).toEqual({ kind: 'untied', why: { reason: 'not-tied' } })
  })

  test('adds nothing for a text written as an id that ties to no record', () => {
    const untied = { kind: 'untied', why: { reason: 'not-tied' } } as const
    expect(judgeName(keyOf, '1664', none)).toEqual(untied)
    // The text as written decides: a name compared alike is still added.
    expect(judgeName(keyOf, '1 664', none)).toEqual({ kind: 'new', key: '1664' })
    const refused = new Map([['1664', { reason: 'not-allowed' }]] as const)
    expect(judgeName(keyOf, '1664', { ...none, refused })).toEqual(untied)
    // Another row of the file going by that name still wins.
    expect(judgeName(keyOf, '1664', none, [2])).toEqual({ kind: 'row', row: 2 })
  })

  test('counts the rows of the file with the records', () => {
    const one = { ...none, holders: new Map([['ana', { total: 1, id: 7 }]]) }
    expect(judgeName(keyOf, 'Ana', none, [4])).toEqual({ kind: 'row', row: 4 })
    expect(judgeName(keyOf, 'Ana', one, [4])).toEqual({
      kind: 'untied',
      why: { reason: 'several', count: 2 },
    })
  })
})

describe('the order of a file whose rows name each other', () => {
  test('finds the rows of a loop, not the ones that lead to it', () => {
    const namedBy = new Map([
      [0, 1],
      [1, 2],
      [2, 1],
      [3, 3],
      [4, 9],
    ])
    expect([...loopingRows(namedBy)].toSorted()).toEqual([1, 2, 3])
  })

  test('puts each row after the ones it names, and keeps the file order otherwise', () => {
    const names = new Map([
      [0, [3]],
      [3, [2]],
    ])
    const { ordered, depth, closing } = namingOrder([0, 1, 2, 3], (row) => names.get(row) ?? [])
    expect(ordered).toEqual([2, 3, 0, 1])
    expect([0, 1, 2, 3].map((row) => depth.get(row))).toEqual([2, 0, 0, 1])
    expect(closing.size).toBe(0)
  })

  test('tells the name that closes a circle, a row naming itself included', () => {
    const names = new Map([
      [0, [1]],
      [1, [0]],
      [2, [2]],
    ])
    const { ordered, closing } = namingOrder([0, 1, 2], (row) => names.get(row) ?? [])
    expect(ordered).toEqual([1, 0, 2])
    expect(closing).toEqual(
      new Map([
        [1, new Set([0])],
        [2, new Set([2])],
      ])
    )
  })

  test('walks a chain as long as a file', () => {
    const rows = Array.from({ length: 50_000 }, (_, index) => index)
    const { ordered } = namingOrder(rows, (row) => (row + 1 < rows.length ? [row + 1] : []))
    expect(ordered[0]).toBe(49_999)
    expect(loopingRows(new Map(rows.map((row) => [row, row + 1]))).size).toBe(0)
  })
})
