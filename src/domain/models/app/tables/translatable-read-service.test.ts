/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readsTranslatableValue, translatableReadFieldsOf } from './translatable-read-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'catalogue',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'collections',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', translatable: true },
        { id: 2, name: 'code', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'long-text', translatable: true },
        { id: 2, name: 'sku', type: 'single-line-text' },
        {
          id: 3,
          name: 'collection',
          type: 'relationship',
          relatedTable: 'collections',
          relationType: 'many-to-one',
        },
        {
          id: 4,
          name: 'collection_title',
          type: 'lookup',
          relationshipField: 'collection',
          relatedField: 'title',
        },
        {
          id: 5,
          name: 'collection_code',
          type: 'lookup',
          relationshipField: 'collection',
          relatedField: 'code',
        },
      ],
    },
  ],
} as unknown as App

describe('readsTranslatableValue', () => {
  test('a translatable field', () => {
    expect(readsTranslatableValue(app, 'products', 'name')).toBe(true)
    expect(readsTranslatableValue(app, 'products', 'sku')).toBe(false)
  })

  test('a lookup of a translatable field, and not of another', () => {
    expect(readsTranslatableValue(app, 'products', 'collection_title')).toBe(true)
    expect(readsTranslatableValue(app, 'products', 'collection_code')).toBe(false)
  })

  test('an unknown field', () => {
    expect(readsTranslatableValue(app, 'products', 'missing')).toBe(false)
  })
})

describe('translatableReadFieldsOf', () => {
  test('lists the translatable fields and their lookups', () => {
    expect([...translatableReadFieldsOf(app, 'products')]).toEqual(['name', 'collection_title'])
  })

  test('is empty for an app without languages', () => {
    const monolingual = { ...app, languages: undefined } as unknown as App
    expect(translatableReadFieldsOf(monolingual, 'products').size).toBe(0)
  })

  test('answers each table of one app once, the same on every ask', () => {
    const first = translatableReadFieldsOf(app, 'products')
    expect(translatableReadFieldsOf(app, 'products')).toBe(first)
    expect([...translatableReadFieldsOf(app, 'collections')]).not.toEqual([...first])
  })

  test('a reloaded app is read afresh', () => {
    const reloaded = { ...app, languages: undefined } as unknown as App
    expect(translatableReadFieldsOf(app, 'products').size).toBe(2)
    expect(translatableReadFieldsOf(reloaded, 'products').size).toBe(0)
  })
})
