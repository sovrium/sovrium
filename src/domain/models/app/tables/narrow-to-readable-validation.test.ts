/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateNarrowToReadableDeclarations } from './narrow-to-readable-validation'
import type { App } from '@/domain/models/app'

const appWith = (supplierField: Record<string, unknown>): Pick<App, 'tables'> =>
  ({
    tables: [
      { id: 1, name: 'suppliers', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
      {
        id: 2,
        name: 'orders',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          {
            id: 2,
            name: 'supplier',
            type: 'relationship',
            relatedTable: 'suppliers',
            ...supplierField,
          },
        ],
      },
    ],
  }) as unknown as Pick<App, 'tables'>

describe('validateNarrowToReadableDeclarations', () => {
  test('accepts a link without the opt-in', () => {
    expect(validateNarrowToReadableDeclarations(appWith({ relationType: 'many-to-one' }))).toBe(
      true
    )
  })

  test('accepts the opt-in on a many-to-many and a one-to-many link', () => {
    for (const relationType of ['many-to-many', 'one-to-many']) {
      expect(
        validateNarrowToReadableDeclarations(appWith({ relationType, narrowToReadable: true }))
      ).toBe(true)
    }
  })

  test('accepts narrowToReadable: false on a link to one record', () => {
    expect(
      validateNarrowToReadableDeclarations(
        appWith({ relationType: 'many-to-one', narrowToReadable: false })
      )
    ).toBe(true)
  })

  test('refuses the opt-in on a link to one record, naming the table and the field', () => {
    for (const relationType of ['many-to-one', 'one-to-one']) {
      const verdict = validateNarrowToReadableDeclarations(
        appWith({ relationType, narrowToReadable: true })
      )
      expect(verdict).toBe(
        `narrowToReadable is not allowed on the ${relationType} relationship orders.supplier: it shows a link to many records`
      )
    }
  })

  test('reads an undeclared relation type as many-to-one', () => {
    expect(validateNarrowToReadableDeclarations(appWith({ narrowToReadable: true }))).toMatch(
      /many-to-one relationship orders\.supplier/
    )
  })

  test('accepts an app without tables', () => {
    expect(validateNarrowToReadableDeclarations({})).toBe(true)
  })
})
