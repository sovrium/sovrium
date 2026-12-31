/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressOf,
  atAddress,
  entityPlaceOf,
  opensAsIs,
  showMeFor,
  shownAt,
} from './edit-operation-address-service'
import { readAppParts } from './edit-operation-app-parts-service'

const table = (name: string) => ({ type: 'table', dataSource: { table: name } })

const PARTS = readAppParts({
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'due_date', label: 'Due date', type: 'date' },
      ],
    },
    { id: 2, name: 'clients', label: 'Customer', labelPlural: 'Customers', fields: [] },
    { id: 3, name: 'notes', fields: [] },
  ],
  pages: [
    { name: 'quote', path: '/quotes/:id', components: [table('quotes')] },
    { name: 'quotes', path: '/quotes', components: [table('quotes')] },
    { name: 'note', path: '/notes/:id', components: [table('notes')] },
  ],
})

const [QUOTE, QUOTES, NOTE] = PARTS.pages

describe('opensAsIs', () => {
  test('is false for an address filled in from a record', () => {
    expect(['/', '/quotes', '/quotes/new'].every(opensAsIs)).toBe(true)
    expect(['/quotes/:id', '/docs/:path*', '/docs/*'].some(opensAsIs)).toBe(false)
  })
})

describe('showMeFor', () => {
  test('is the page that lists the records, never the page of one of them', () => {
    expect(showMeFor(PARTS, 'quotes', 'due_date')).toBe('/quotes')
    expect(showMeFor(PARTS, 'clients')).toBeUndefined()
    expect(showMeFor(PARTS, 'notes')).toBeUndefined()
  })
})

describe('entityPlaceOf', () => {
  test('gives the page of a kind of thing and every one of its details', () => {
    expect(PARTS.entities.map((entity) => entityPlaceOf(PARTS, entity))).toEqual([
      {
        kind: 'entity',
        name: 'Quotes',
        showMe: '/quotes',
        details: ['Reference', 'Due date'],
      },
      { kind: 'entity', name: 'Customers' },
      { kind: 'entity', name: 'Notes' },
    ])
  })
})

describe('addressOf, shownAt and atAddress', () => {
  test("say a page's own address when it opens, else its list's, else none", () => {
    if (QUOTE === undefined || QUOTES === undefined || NOTE === undefined) throw new Error('pages')
    expect(addressOf(PARTS, QUOTES)).toBe('/quotes')
    expect(addressOf(PARTS, QUOTE)).toBe('/quotes')
    expect(shownAt(PARTS, NOTE)).toEqual({})
    expect([atAddress(QUOTES), atAddress(QUOTE)]).toEqual([' at /quotes', ''])
  })
})
