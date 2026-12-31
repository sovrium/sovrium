/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { filterAllowedFieldsWithRole } from './record-update-permissions'
import type { App } from '@/domain/models/app'

const app = {
  name: 'harbour',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'fee', type: 'integer' },
      ],
      permissions: {
        read: 'all',
        update: 'all',
        fields: [{ field: 'fee', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
} as unknown as App

const writer = { role: 'member', groups: [] }

describe('filterAllowedFieldsWithRole', () => {
  test('keeps the fields the writer may write and names the others', () => {
    const { allowedData, forbiddenFields } = filterAllowedFieldsWithRole(app, 'notes', writer, {
      title: 'Low tide',
      fee: 12,
    })
    expect(allowedData).toEqual({ title: 'Low tide' })
    expect(forbiddenFields).toEqual(['fee'])
  })

  test('judges as many names as a body carries in time with their number', () => {
    const names = Array.from({ length: 200_000 }, (_, at) => [`x${at}`, 1] as const)
    const sent = { title: 'Low tide', ...Object.fromEntries(names) }
    const { allowedData, forbiddenFields } = filterAllowedFieldsWithRole(app, 'notes', writer, sent)
    expect(allowedData).toEqual({ title: 'Low tide' })
    expect(forbiddenFields).toHaveLength(names.length)
  }, 5000)
})
