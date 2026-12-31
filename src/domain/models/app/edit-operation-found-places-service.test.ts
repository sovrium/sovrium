/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { placesCalled, placesHolding } from './edit-operation-found-places-service'

const PARTS = readAppParts({
  languages: {
    default: 'en',
    translations: {
      en: { many: 'Deals', stage: 'Stage', won: 'Won' },
      fr: { many: 'Affaires', stage: 'Étape', won: 'Gagnée' },
    },
  },
  tables: [
    {
      name: 'deals',
      labelPlural: '$t:many',
      fields: [
        { name: 'old_name', label: 'Close date', type: 'date' },
        {
          name: 'stage',
          label: '$t:stage',
          type: 'single-select',
          options: [{ value: 'closed-won', label: '$t:won' }, 'Lost'],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [{ type: 'table', dataSource: { table: 'deals' } }],
    },
  ],
})

const names = (places: ReturnType<typeof placesCalled>) =>
  places.map(({ kind, name, choice }) => [kind, name, ...(choice === undefined ? [] : [choice])])

describe('placesCalled', () => {
  test('finds a kind of thing and its page by a word of each language', () => {
    expect(names(placesCalled(PARTS, 'Affaires'))).toEqual([['entity', 'Deals']])
    expect(names(placesCalled(PARTS, 'deals'))).toEqual([
      ['entity', 'Deals'],
      ['page', 'Deals'],
    ])
  })

  test('keeps the kind of place the person named', () => {
    expect(names(placesCalled(PARTS, 'deals', 'page'))).toEqual([['page', 'Deals']])
    expect(names(placesCalled(PARTS, 'stage', 'page'))).toEqual([['field', 'Stage']])
  })

  test('finds a choice by its label or its value, with its detail and kind of thing', () => {
    expect(placesCalled(PARTS, 'gagnée')).toEqual([
      { kind: 'field', name: 'Stage', entity: 'Deals', choice: 'Won', showMe: '/deals' },
    ])
    expect(names(placesCalled(PARTS, 'lost'))).toEqual([['field', 'Stage', 'Lost']])
  })

  test('follows a choice with the kind of thing its word may be short for', () => {
    const calls = readAppParts({
      tables: [
        {
          name: 'interactions',
          labelPlural: 'Calls and meetings',
          fields: [{ name: 'kind', options: ['Call', 'Meeting'] }],
        },
      ],
      pages: [{ name: 'calls-and-meetings', path: '/calls' }],
    })
    expect(names(placesCalled(calls, 'call'))).toEqual([
      ['field', 'Kind', 'Call'],
      ['entity', 'Calls and meetings'],
      ['page', 'Calls and meetings'],
    ])
    expect(names(placesCalled(calls, 'call', 'page'))).toEqual([['page', 'Calls and meetings']])
  })

  test('never finds a detail by a stored name the app no longer shows', () => {
    expect(placesCalled(PARTS, 'old name')).toEqual([])
  })
})

describe('placesHolding', () => {
  test('finds a name that holds the words said', () => {
    expect(names(placesHolding(PARTS, 'close'))).toEqual([['field', 'Close date']])
    expect(placesHolding(PARTS, 'closing')).toEqual([])
  })
})
