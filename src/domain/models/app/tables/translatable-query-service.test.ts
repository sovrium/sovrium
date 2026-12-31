/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  defaultLanguageColumnsOf,
  EVERY_LANGUAGE,
  isTranslatedTextValue,
  TRANSLATED_TEXT_OPERATOR,
  translatableFieldNamesOf,
  translatedCondition,
  withDefaultLanguageConditions,
} from './translatable-query-service'

const app = {
  languages: { default: 'en' },
  tables: [
    {
      name: 'products',
      fields: [
        { name: 'sku', type: 'single-line-text' },
        { name: 'name', type: 'single-line-text', translatable: true },
        { name: 'notes', type: 'long-text', translatable: true },
      ],
    },
  ],
}

describe('translatableFieldNamesOf', () => {
  test('names the translatable fields of a table', () => {
    expect([...translatableFieldNamesOf(app, 'products')]).toEqual(['name', 'notes'])
  })

  test('names none for an app without languages or an unknown table', () => {
    expect(translatableFieldNamesOf({ tables: app.tables }, 'products').size).toBe(0)
    expect(translatableFieldNamesOf(app, 'missing').size).toBe(0)
  })
})

describe('defaultLanguageColumnsOf', () => {
  test('gives each translatable field the default language', () => {
    expect(defaultLanguageColumnsOf(app, 'products')).toEqual({ name: 'en', notes: 'en' })
  })

  test('is empty without languages', () => {
    expect(defaultLanguageColumnsOf({ tables: app.tables }, 'products')).toEqual({})
  })
})

describe('translatedCondition', () => {
  test('carries the caller operator, value and the language compared', () => {
    expect(
      translatedCondition('name', { operator: 'contains', value: 'lin' }, EVERY_LANGUAGE)
    ).toEqual({
      field: 'name',
      operator: TRANSLATED_TEXT_OPERATOR,
      value: { operator: 'contains', value: 'lin', language: '*' },
    })
  })

  test('leaves out an absent value', () => {
    const condition = translatedCondition('name', { operator: 'isEmpty' }, 'en')
    expect(condition.value).toEqual({ operator: 'isEmpty', language: 'en' })
    expect(isTranslatedTextValue(condition.value)).toBe(true)
  })
})

describe('withDefaultLanguageConditions', () => {
  test('rewrites conditions on translatable fields through nested groups', () => {
    const filter = {
      and: [
        { field: 'sku', operator: 'equals', value: 'LIN-001' },
        { or: [{ field: 'name', operator: 'equals', value: 'Linen shirt' }] },
      ],
    }
    expect(withDefaultLanguageConditions<unknown>(filter, { app, tableName: 'products' })).toEqual({
      and: [
        { field: 'sku', operator: 'equals', value: 'LIN-001' },
        {
          or: [
            {
              field: 'name',
              operator: TRANSLATED_TEXT_OPERATOR,
              value: { operator: 'equals', value: 'Linen shirt', language: 'en' },
            },
          ],
        },
      ],
    })
  })

  test('leaves an already rewritten condition alone', () => {
    const filter = { and: [translatedCondition('name', { operator: 'contains', value: 'x' }, '*')] }
    expect(withDefaultLanguageConditions(filter, { app, tableName: 'products' })).toEqual(filter)
  })

  test('returns the filter as it came for a table without translatable fields', () => {
    const filter = { and: [{ field: 'name', operator: 'equals', value: 'x' }] }
    expect(withDefaultLanguageConditions(filter, { app, tableName: 'missing' })).toBe(filter)
  })
})

describe('isTranslatedTextValue', () => {
  test('refuses a value without an operator and a language', () => {
    expect(isTranslatedTextValue('x')).toBe(false)
    expect(isTranslatedTextValue({ operator: 'equals' })).toBe(false)
    expect(isTranslatedTextValue(null)).toBe(false)
  })
})
