/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withTemplateLanguageText, withTriggerLanguageText } from './translatable-template-service'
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
      name: 'products',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', translatable: true },
        { id: 2, name: 'sku', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App

describe('withTemplateLanguageText', () => {
  test('prints a map as its default-language value and keeps each language addressable', () => {
    const record = withTemplateLanguageText(app, 'products', {
      sku: 'LIN-001',
      title: { en: 'Linen shirt', fr: 'Chemise en lin' },
    })
    expect(String(record['title'])).toBe('Linen shirt')
    expect((record['title'] as Record<string, unknown>)['fr']).toBe('Chemise en lin')
    expect(record['sku']).toBe('LIN-001')
  })

  test('serialises as the plain map', () => {
    const record = withTemplateLanguageText(app, 'products', { title: { fr: 'Chemise en lin' } })
    expect(JSON.stringify(record)).toBe('{"title":{"fr":"Chemise en lin"}}')
    // No default-language value: the first declared language holding one.
    expect(String(record['title'])).toBe('Chemise en lin')
  })

  test('returns a record of a table with no translatable field as it came', () => {
    const record = { title: 'x' }
    expect(withTemplateLanguageText(app, 'missing', record)).toBe(record)
  })
})

describe('withTriggerLanguageText', () => {
  test('reads the record and the previous record of a record trigger', () => {
    const data = withTriggerLanguageText(app, 'products', {
      record: { title: { en: 'New' } },
      previousRecord: { title: { en: 'Old' } },
    })
    expect(String((data['record'] as Record<string, unknown>)['title'])).toBe('New')
    expect(String((data['previousRecord'] as Record<string, unknown>)['title'])).toBe('Old')
  })

  test('returns other trigger data as it came', () => {
    const data = { body: { title: { en: 'x' } } }
    expect(withTriggerLanguageText(app, undefined, data)).toBe(data)
    expect(withTriggerLanguageText(app, 'products', data)).toBe(data)
  })
})
