/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { spellingRegexOf } from '@/domain/kernel/sql/spelling-pattern'
import { substituteChildTemplate } from './search-list-renderers'
import { rowMatchesQuery, rowMatchesWithinOneEdit } from './search-row-match'

const book = { title: 'Kindred', author: 'Octavia Butler', isbn: '978-0807083697' }
const shownTitleAndAuthor = [
  { type: 'text', content: '$record.title' },
  { type: 'text', content: '$record.author' },
]

describe('rowMatchesQuery', () => {
  test('with no searchFields, a row matches on any text it shows', () => {
    const input = { searchFields: [], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesQuery(book, 'octavia', input)).toBe(true)
    expect(rowMatchesQuery(book, 'KINDRED', input)).toBe(true)
  })
  test('with no searchFields, a column the row never shows does not match', () => {
    const input = { searchFields: [], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesQuery(book, '978', input)).toBe(false)
  })
  test('with no searchFields, an item template is the text a row shows', () => {
    const input = {
      searchFields: [],
      childTemplate: [],
      itemTemplate: { title: '$record.title', metadata: [{ field: 'author' }] },
    }
    expect(rowMatchesQuery(book, 'kindred', input)).toBe(true)
    expect(rowMatchesQuery(book, 'butler', input)).toBe(true)
    expect(rowMatchesQuery(book, '978', input)).toBe(false)
  })
  test('declared searchFields must hold the term, and the shown text too', () => {
    const input = { searchFields: ['title'], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesQuery(book, 'kindred', input)).toBe(true)
    expect(rowMatchesQuery(book, 'octavia', input)).toBe(false)
  })
})

describe('the accents and the capitals of a search', () => {
  const names = [
    'Zdeněk Glass',
    'ÉTAINS Moreau',
    'Harbour Timber',
    'Lebœuf',
    'ΟΔΟΣ',
    'ДМИТРИЙ',
    '한글',
  ]
  const terms = [
    'zdenek',
    'étains',
    'hârbour',
    'LEBŒUF',
    'leboeuf',
    'οδος',
    'дмитрий',
    'e\u0301t',
    '하',
    'é.',
  ]
  const input = { searchFields: ['name'], childTemplate: [] }

  test.each(terms)('%s keeps the rows the database keeps', (term) => {
    const database = names.filter((name) => new RegExp(spellingRegexOf(term)).test(name))
    expect(names.filter((name) => rowMatchesQuery({ name }, term, input))).toEqual(database)
  })

  test('are set aside in the text a row shows too', () => {
    const shown = { searchFields: [], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesQuery({ title: 'Étés', author: 'Zoé' }, 'ZOE', shown)).toBe(true)
  })
})

describe('rowMatchesWithinOneEdit', () => {
  test('finds the author one swapped letter away in the shown text', () => {
    const input = { searchFields: [], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesWithinOneEdit(book, 'Octavai', input)).toBe(true)
    expect(rowMatchesWithinOneEdit(book, 'Okonkwo', input)).toBe(false)
  })
  test('reads declared searchFields, and the shown text too', () => {
    const input = { searchFields: ['title'], childTemplate: shownTitleAndAuthor }
    expect(rowMatchesWithinOneEdit(book, 'kindrde', input)).toBe(true)
    expect(rowMatchesWithinOneEdit(book, 'octavai', input)).toBe(false)
  })
})

describe('a part a row is drawn with only where it carries a field', () => {
  const part = {
    type: 'text',
    content: 'worth',
    _onlyWhereCarried: [{ field: 'profit', neq: 12 }],
  }
  const childTemplate = [{ type: 'container', children: [part] }]
  const rows = [{ id: '1' }, { id: '2', profit: null }, { id: '3', profit: 700 }]

  test('is searched and drawn on those rows alone', () => {
    const found = rows.map((row) =>
      rowMatchesQuery(row, 'worth', { searchFields: [], childTemplate })
    )
    expect(found).toEqual([false, true, true])
    const shown = rows.map((row) => JSON.stringify(substituteChildTemplate(childTemplate, row)))
    expect(shown.map((row) => row.includes('worth'))).toEqual([false, true, true])
  })

  test('reads a dotted field by the field the row carries', () => {
    const linked = [{ ...part, _onlyWhereCarried: [{ field: 'customer.name', neq: 'x' }] }]
    const shown = [{ id: '1' }, { id: '2', customer: { name: 'Perrin' } }].map(
      (row) => substituteChildTemplate(linked, row).length
    )
    expect(shown).toEqual([0, 1])
  })
})
