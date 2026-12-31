/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appListsUserDirectory,
  holdsPersonField,
  pickedPersonFieldNames,
  tablesHoldingPersonField,
} from './user-directory-need-service'

const table = (name: string, ...types: string[]) => ({
  name,
  fields: types.map((type) => ({ type })),
})

describe('holdsPersonField', () => {
  test('a user, created-by or updated-by field is a person field', () => {
    expect(holdsPersonField(table('jobs', 'single-line-text', 'user'))).toBe(true)
    expect(holdsPersonField(table('notes', 'created-by'))).toBe(true)
    expect(holdsPersonField(table('notes', 'updated-by'))).toBe(true)
  })

  test('other fields are not', () => {
    expect(holdsPersonField(table('notes', 'long-text', 'deleted-by'))).toBe(false)
  })
})

describe('tablesHoldingPersonField', () => {
  test('keeps only the tables holding a person field', () => {
    const app = { tables: [table('jobs', 'user'), table('notes', 'long-text')] }
    expect(tablesHoldingPersonField(app).map((t) => t.name)).toEqual(['jobs'])
    expect(tablesHoldingPersonField({})).toEqual([])
  })
})

describe('appListsUserDirectory', () => {
  test('finds a nested data source bound to the directory', () => {
    const app = {
      pages: [
        {
          components: [
            {
              type: 'section',
              children: [
                { type: 'table', dataSource: { system: { endpoint: '/api/users/directory' } } },
              ],
            },
          ],
        },
      ],
    }
    expect(appListsUserDirectory(app)).toBe(true)
  })

  test('accepts a query string and a component template', () => {
    expect(
      appListsUserDirectory({
        components: [{ dataSource: { system: { endpoint: '/api/users/directory?limit=10' } } }],
      })
    ).toBe(true)
  })

  test('ignores other endpoints and apps with no pages', () => {
    expect(
      appListsUserDirectory({ pages: [{ dataSource: { system: { endpoint: '/api/recent' } } }] })
    ).toBe(false)
    expect(appListsUserDirectory({})).toBe(false)
    expect(
      appListsUserDirectory({ pages: [{ system: { endpoint: '/api/users/directory-export' } }] })
    ).toBe(false)
  })
})

describe('pickedPersonFieldNames', () => {
  test('names the user fields of a table, in order', () => {
    expect(
      pickedPersonFieldNames({
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'technician', type: 'user' },
          { name: 'reviewer', type: 'user' },
        ],
      })
    ).toEqual(['technician', 'reviewer'])
  })

  test('an engine-set stamp is not a field where a person is picked', () => {
    expect(
      pickedPersonFieldNames({
        fields: [
          { name: 'written_by', type: 'created-by' },
          { name: 'edited_by', type: 'updated-by' },
        ],
      })
    ).toEqual([])
  })
})
