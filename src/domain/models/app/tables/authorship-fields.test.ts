/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  withoutAuthorshipPersonWrites,
  buildCurrentUserDefaults,
  buildCreateAuthorshipOverrides,
  buildUpdateAuthorshipOverrides,
  createdByFieldNames,
  deletedByFieldNames,
  isServerResolvedDefault,
  updatedByFieldNames,
} from './authorship-fields'

const tables = [
  {
    name: 'applications',
    fields: [
      { name: 'company', type: 'single-line-text' },
      { name: 'created_by', type: 'created-by' },
      { name: 'author', type: 'created-by' },
      { name: 'updated_by', type: 'updated-by' },
      { name: 'last_editor', type: 'updated-by' },
      { name: 'removed_by', type: 'deleted-by' },
    ],
  },
  {
    name: 'plain',
    fields: [{ name: 'title', type: 'single-line-text' }],
  },
]

describe('createdByFieldNames', () => {
  test('returns literal and custom created-by field names', () => {
    expect(createdByFieldNames(tables, 'applications')).toEqual(['created_by', 'author'])
  })

  test('returns empty for a table with no created-by fields', () => {
    expect(createdByFieldNames(tables, 'plain')).toEqual([])
  })

  test('returns empty for an unknown table', () => {
    expect(createdByFieldNames(tables, 'missing')).toEqual([])
  })

  test('returns empty for undefined tables', () => {
    expect(createdByFieldNames(undefined, 'applications')).toEqual([])
  })
})

describe('updatedByFieldNames', () => {
  test('returns literal and custom updated-by field names', () => {
    expect(updatedByFieldNames(tables, 'applications')).toEqual(['updated_by', 'last_editor'])
  })
})

describe('buildCreateAuthorshipOverrides', () => {
  test('stamps the actor id into every created-by AND updated-by field', () => {
    expect(buildCreateAuthorshipOverrides(tables, 'applications', 'user_1')).toEqual({
      created_by: 'user_1',
      author: 'user_1',
      updated_by: 'user_1',
      last_editor: 'user_1',
    })
  })

  test('returns empty object for a table with no authorship fields', () => {
    expect(buildCreateAuthorshipOverrides(tables, 'plain', 'user_1')).toEqual({})
  })
})

describe('buildUpdateAuthorshipOverrides', () => {
  test('stamps the actor id into updated-by fields only (never created-by)', () => {
    expect(buildUpdateAuthorshipOverrides(tables, 'applications', 'system')).toEqual({
      updated_by: 'system',
      last_editor: 'system',
    })
  })
})

describe('deletedByFieldNames', () => {
  test('returns custom-named deleted-by fields', () => {
    // GDPR Art. 17 erasure resolves the shed columns by TYPE, so a soft-delete
    // stamp is shed under whatever name the table gives it.
    expect(deletedByFieldNames(tables, 'applications')).toEqual(['removed_by'])
  })

  test('returns empty for a table with no deleted-by fields', () => {
    expect(deletedByFieldNames(tables, 'plain')).toEqual([])
  })

  test('returns empty for an unknown table', () => {
    expect(deletedByFieldNames(tables, 'nope')).toEqual([])
  })
})

describe('buildCurrentUserDefaults', () => {
  const tables = [
    {
      name: 'pieces',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'owner', type: 'user', default: '$currentUser' },
        { name: 'reviewer', type: 'user' },
      ],
    },
  ]

  test('fills an empty user field defaulting to the signed-in person', () => {
    expect(buildCurrentUserDefaults(tables, 'pieces', 'u-1', { title: 'x' })).toEqual({
      owner: 'u-1',
    })
    expect(buildCurrentUserDefaults(tables, 'pieces', 'u-1', { owner: '' })).toEqual({
      owner: 'u-1',
    })
  })

  test('keeps a value the caller supplies', () => {
    expect(buildCurrentUserDefaults(tables, 'pieces', 'u-1', { owner: 'u-2' })).toEqual({})
  })
})

describe('isServerResolvedDefault', () => {
  test('holds back only the token the server resolves', () => {
    expect(isServerResolvedDefault('$currentUser')).toBe(true)
  })

  test('treats any other text starting with a dollar sign as a plain default', () => {
    expect(isServerResolvedDefault('$5 plan')).toBe(false)
    expect(isServerResolvedDefault('$currentUser.id')).toBe(false)
    expect(isServerResolvedDefault('$now')).toBe(false)
    expect(isServerResolvedDefault(5)).toBe(false)
    expect(isServerResolvedDefault(undefined)).toBe(false)
  })
})

describe('withoutAuthorshipPersonWrites', () => {
  const tables = [
    {
      name: 'notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'author', type: 'created-by' },
        { name: 'editor', type: 'updated-by' },
        { name: 'remover', type: 'deleted-by' },
      ],
    },
  ]

  test('leaves out every author value, custom-named or intrinsic, and keeps the rest', () => {
    expect(
      withoutAuthorshipPersonWrites(tables, 'notes', {
        title: 'Edited',
        author: 'someone',
        editor: 'someone',
        remover: 'someone',
        created_by: 'someone',
        deleted_by: 'someone',
      })
    ).toEqual({ title: 'Edited' })
  })
})
