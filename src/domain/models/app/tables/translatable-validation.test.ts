/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTranslatableContent } from './translatable-validation'

const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }
const name = { name: 'name', type: 'single-line-text', translatable: true }
const sku = { name: 'sku', type: 'single-line-text' }

/** The catalogue with `fields`, and table-level options. */
const catalogue = (fields: readonly object[], table: object = {}) => ({
  languages,
  tables: [{ name: 'products', fields: [sku, ...fields], ...table }] as never,
})

describe('validateTranslatableContent', () => {
  test('accepts a translatable field in a bilingual app', () => {
    expect(validateTranslatableContent(catalogue([name]))).toBe(true)
  })

  test.each(['writeOnly', 'fullTextSearch'])('refuses translatable with %s', (option) => {
    const verdict = validateTranslatableContent(catalogue([{ ...name, [option]: true }]))
    expect(verdict).toContain('"name"')
    expect(verdict).toContain(option)
  })

  test('accepts unique on a translatable single-line text: unique within each language', () => {
    expect(validateTranslatableContent(catalogue([{ ...name, unique: true }]))).toBe(true)
  })

  test('refuses unique on a translatable long text, naming the type', () => {
    const description = { name: 'description', type: 'long-text', translatable: true, unique: true }
    const verdict = validateTranslatableContent(catalogue([description]))
    expect(verdict).toContain('"description"')
    expect(verdict).toContain('unique')
    expect(verdict).toContain('long-text')
  })

  test('refuses a table unique entry naming it, naming the table and the entry', () => {
    const entry = validateTranslatableContent(catalogue([name], { unique: [{ fields: ['name'] }] }))
    expect(entry).toMatch(/"products".*unique\.0.*"name"/)
    expect(
      validateTranslatableContent(
        catalogue([name], { unique: [{ fields: ['name'], name: 'uq_products_name' }] })
      )
    ).toMatch(/"name".*unique/)
  })

  test('asks for two languages when the app declares one or none', () => {
    const one = { default: 'en', supported: [{ code: 'en' }] }
    expect(validateTranslatableContent({ ...catalogue([name]), languages: one })).toMatch(
      /two languages/
    )
    expect(validateTranslatableContent({ tables: catalogue([name]).tables })).toMatch(
      /two languages/
    )
  })

  test('refuses a map default on an untranslatable field, or naming an undeclared language', () => {
    expect(
      validateTranslatableContent(catalogue([{ ...sku, name: 'title', default: { en: 'x' } }]))
    ).toMatch(/"title".*translatable/)
    expect(validateTranslatableContent(catalogue([{ ...name, default: { de: 'x' } }]))).toMatch(
      /"de"/
    )
  })

  test('refuses a formula reading a translatable field', () => {
    const label = { name: 'label', type: 'formula', formula: "CONCAT(sku, ' ', name)" }
    expect(validateTranslatableContent(catalogue([name, label]))).toMatch(/"label".*"name"/)
  })

  test('refuses a row-level condition naming it, at any depth of a group', () => {
    const rule = {
      rowLevelPermissions: {
        read: { when: { conditions: [{ field: 'name', operator: 'eq', value: 'x' }] } },
      },
    }
    expect(validateTranslatableContent(catalogue([name], rule))).toMatch(/"products".*"name"/)
  })

  test('refuses a rollup reading a translatable field of the related table', () => {
    const app = {
      languages,
      tables: [
        {
          name: 'collections',
          fields: [
            { name: 'products', type: 'relationship', relatedTable: 'products' },
            {
              name: 'names',
              type: 'rollup',
              relationshipField: 'products',
              relatedField: 'name',
            },
          ],
        },
        { name: 'products', fields: [sku, name] },
      ] as never,
    }
    expect(validateTranslatableContent(app)).toMatch(/"names".*"name"/)
  })
})
