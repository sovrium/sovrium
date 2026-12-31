/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { caseFoldedSortFieldsOf } from './text-sort-service'

const app = {
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'notes', type: 'long-text' },
        { name: 'email', type: 'email' },
        { name: 'since', type: 'date' },
        { name: 'stage', type: 'single-select' },
        { name: 'revenue', type: 'currency' },
      ],
    },
  ],
}

describe('caseFoldedSortFieldsOf', () => {
  test('names the text fields of the table, in declaration order', () => {
    expect(caseFoldedSortFieldsOf(app, 'clients')).toEqual(['name', 'notes', 'email'])
  })

  test('leaves dates, options and numbers to their own order', () => {
    const folded = caseFoldedSortFieldsOf(app, 'clients')
    expect(folded).not.toContain('since')
    expect(folded).not.toContain('stage')
    expect(folded).not.toContain('revenue')
  })

  test('names nothing for an unknown table or no app', () => {
    expect(caseFoldedSortFieldsOf(app, 'missing')).toEqual([])
    expect(caseFoldedSortFieldsOf(undefined, 'clients')).toEqual([])
  })
})

describe('caseFoldedSortFieldsOf on a translatable field', () => {
  const bilingual = {
    languages: { default: 'en' },
    tables: [
      {
        name: 'products',
        fields: [
          { name: 'sku', type: 'single-line-text' },
          { name: 'name', type: 'single-line-text', translatable: true },
        ],
      },
    ],
  }

  test('sorts it by its default-language value', () => {
    expect(caseFoldedSortFieldsOf(bilingual, 'products')).toEqual([
      'sku',
      { field: 'name', language: 'en' },
    ])
  })
})
