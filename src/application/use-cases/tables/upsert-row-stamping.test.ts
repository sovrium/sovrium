/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { stampUpsertRows } from './upsert-row-stamping'
import type { App } from '@/domain/models/app'

const app = {
  name: 'notes',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'author', type: 'created-by' },
        { id: 3, name: 'editor', type: 'updated-by' },
        { id: 4, name: 'remover', type: 'deleted-by' },
      ],
    },
  ],
} as unknown as App

describe('stampUpsertRows', () => {
  test('a person never writes who made, changed or deleted a row, on either half', () => {
    const { recordsData } = stampUpsertRows('user-1', app, 'notes', [
      { title: 'Kept', author: 'someone', editor: 'someone', remover: 'someone', deleted_by: 'x' },
    ])
    expect(recordsData).toEqual([{ title: 'Kept', author: 'user-1', editor: 'user-1' }])
  })

  test('the author stays insert-only, so a matched row keeps its own', () => {
    const { insertOnlyFields } = stampUpsertRows('user-1', app, 'notes', [{ title: 'Kept' }])
    expect(insertOnlyFields).toContain('author')
    expect(insertOnlyFields).not.toContain('editor')
  })

  test('an automation, as the system actor, never writes who made, changed or deleted a row', () => {
    const { recordsData } = stampUpsertRows(SYSTEM_USER_ID, app, 'notes', [
      { title: 'Kept', author: 'someone', editor: 'someone', remover: 'someone' },
    ])
    expect(recordsData[0]?.['remover']).toBeUndefined()
    expect(recordsData[0]?.['author']).not.toBe('someone')
    expect(recordsData[0]?.['editor']).not.toBe('someone')
  })
})
