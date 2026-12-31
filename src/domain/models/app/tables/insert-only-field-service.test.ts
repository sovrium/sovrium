/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { insertOnlyColumnsOf, upsertUpdateChange } from './insert-only-field-service'

describe('insertOnlyColumnsOf', () => {
  const tables = [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'created', type: 'created-at' },
        { name: 'code', type: 'autonumber' },
        { name: 'modified', type: 'updated-at' },
      ],
    },
  ]

  test('lists created_at, then the created-at and autonumber fields', () => {
    expect(insertOnlyColumnsOf(tables, 'projects')).toEqual(['created_at', 'created', 'code'])
  })

  test('is created_at alone for a table that declares neither', () => {
    expect(insertOnlyColumnsOf(tables, 'clients')).toEqual(['created_at'])
    expect(insertOnlyColumnsOf(undefined, 'projects')).toEqual(['created_at'])
  })

  test('names created_at once when a field declares it', () => {
    const declared = [{ name: 'notes', fields: [{ name: 'created_at', type: 'created-at' }] }]
    expect(insertOnlyColumnsOf(declared, 'notes')).toEqual(['created_at'])
  })
})

describe('upsertUpdateChange', () => {
  const merge = { fieldsToMergeOn: ['email'], insertOnlyFields: ['created_at', 'created_by'] }

  test('drops the merge keys and the insert-only columns, keeps every other field', () => {
    expect(
      upsertUpdateChange(
        { email: 'a@x.test', name: 'Ada', created_at: '2026-01-01', created_by: 'u1', score: 3 },
        merge
      )
    ).toEqual({ name: 'Ada', score: 3 })
  })

  test('is empty when the row carries nothing but its merge keys and insert-only columns', () => {
    expect(upsertUpdateChange({ email: 'a@x.test', created_by: 'u1' }, merge)).toEqual({})
  })

  test('keeps a field whose value is null, which the update writes', () => {
    expect(upsertUpdateChange({ email: 'a@x.test', note: null }, merge)).toEqual({ note: null })
  })
})
