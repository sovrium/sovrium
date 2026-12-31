/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { importFieldsFor } from './import-reader-fields-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'bakery',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' },
        { id: 2, name: 'balance', type: 'decimal' },
        { id: 3, name: 'opinion', type: 'long-text' },
        { id: 4, name: 'ordering_key', type: 'single-line-text', writeOnly: true },
        { id: 5, name: 'hidden_key', type: 'single-line-text', writeOnly: true },
        { id: 6, name: 'label', type: 'formula', formula: 'company', resultType: 'text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        fields: [
          { field: 'balance', read: 'all', write: ['admin'] },
          { field: 'opinion', read: ['admin'], write: 'all' },
          { field: 'ordering_key', write: ['admin'] },
          { field: 'hidden_key', read: ['admin'], write: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const fieldsFor = (role: string) => {
  const { known, fillable } = importFieldsFor(app, app.tables![0]!, { role, groups: [] })
  return { known: [...known], fillable: [...fillable] }
}

describe('importFieldsFor', () => {
  test('a member knows what she reads, and fills what she may change', () => {
    expect(fieldsFor('member')).toEqual({
      known: ['company', 'balance', 'ordering_key', 'label'],
      fillable: ['company'],
    })
  })

  test('whoever may set a write-only field fills it, though nobody reads it back', () => {
    expect(fieldsFor('admin').fillable).toEqual([
      ...['company', 'balance', 'opinion', 'ordering_key', 'hidden_key'],
    ])
  })
})
