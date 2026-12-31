/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkTranslatableValues, withLanguageMaps } from './seed-translatable'

const products = {
  name: 'products',
  fields: [
    { name: 'sku', type: 'single-line-text' },
    { name: 'name', type: 'single-line-text', translatable: true },
  ],
}

const file = (fields: Readonly<Record<string, unknown>>) => ({
  fileName: 'products.yaml',
  table: 'products',
  mergeOn: undefined,
  records: [{ key: 'shirt', fields }],
})

describe('checkTranslatableValues', () => {
  test('accepts a string and a map of declared languages', () => {
    expect(checkTranslatableValues([file({ name: 'Shirt' })], [products], ['en', 'fr'])).toEqual([])
    expect(
      checkTranslatableValues(
        [file({ name: { en: 'Shirt', fr: 'Chemise' } })],
        [products],
        ['en', 'fr']
      )
    ).toEqual([])
  })

  test('refuses an undeclared language, naming the file, the field and the language', () => {
    const [error] = checkTranslatableValues(
      [file({ name: { en: 'Shirt', de: 'Hemd' } })],
      [products],
      ['en', 'fr']
    )
    expect(error).toContain('products.yaml')
    expect(error).toContain('"name"')
    expect(error).toContain('"de"')
  })

  test('refuses a language whose value is not text', () => {
    expect(
      checkTranslatableValues([file({ name: { en: 3 } })], [products], ['en', 'fr'])
    ).toHaveLength(1)
  })
})

describe('withLanguageMaps', () => {
  test('files a planned string under the default language and leaves other fields alone', () => {
    const [record] = withLanguageMaps(
      [
        {
          key: 'shirt',
          fields: {
            sku: { kind: 'literal', value: 'LIN-001' },
            name: { kind: 'literal', value: 'Shirt' },
          },
        },
      ],
      products,
      'en'
    )
    expect(record?.fields).toEqual({
      sku: { kind: 'literal', value: 'LIN-001' },
      name: { kind: 'literal', value: { en: 'Shirt' } },
    })
  })
})
