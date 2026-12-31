/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { foundPlaces, notYetWords } from './edit-operation-found-words-service'

const partsWith = (details: readonly string[]) =>
  readAppParts({
    tables: [
      { name: 'deals', fields: details.map((label, index) => ({ name: `d_${index}`, label })) },
      { name: 'clients', fields: [] },
    ],
  })

const DEALS = { kind: 'entity' as const, name: 'Deals', showMe: '/deals' }

describe('foundPlaces', () => {
  test('lists every detail of the one kind of thing found in the summary, and nowhere else', () => {
    expect(foundPlaces([{ ...DEALS, details: ['Title', 'Amount'] }])).toEqual({
      status: 'found',
      summary:
        'Deals is a kind of thing the app tracks, shown on /deals. Its details: Title, Amount.',
      places: [DEALS],
    })
  })

  test('counts details the summary has no room for, and names each in its place', () => {
    const details = Array.from({ length: 40 }, (_, index) => `A detail number ${index + 1}`)
    expect(foundPlaces([{ ...DEALS, details }])).toEqual({
      status: 'found',
      summary: 'Deals is a kind of thing the app tracks, shown on /deals. It has 40 details.',
      places: [{ ...DEALS, details }],
    })
  })

  test('names the details of each when two kinds of thing have the same name', () => {
    const lines = { kind: 'entity' as const, name: 'Lines' }
    const both = [
      { ...lines, details: ['Quote', 'Price'] },
      { ...lines, details: ['Invoice'] },
    ]
    const found = foundPlaces(both)
    expect(found.places).toEqual(both)
    expect(found.summary).toBe(
      'Lines is a kind of thing the app tracks. It has 2 details. Lines is a kind of thing the app tracks. It has one detail.'
    )
  })

  test('says a place without details as it is, after its lead', () => {
    const page = { kind: 'page' as const, name: 'Deals', showMe: '/deals' }
    expect(foundPlaces([page], 'Jobs are called Deals here.')).toEqual({
      status: 'found',
      summary: 'Jobs are called Deals here. Deals is a page, shown on /deals.',
      places: [page],
    })
  })
})

describe('notYetWords', () => {
  test('names what the app has and the ways to add the rest', () => {
    const words = notYetWords(partsWith(['Title']), 'sound engineer')
    expect(words).toContain('In the app: Deals (Title), Clients')
    expect(words).toContain('add_entities')
  })
})
