/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  TEXT_FIELD_TYPES,
  searchableTextColumns,
} from '@/domain/models/app/tables/searchable-text-columns'

describe('searchableTextColumns', () => {
  test('keeps every text-typed field and drops the rest', () => {
    expect(
      searchableTextColumns([
        { name: 'title', type: 'single-line-text' },
        { name: 'quantity', type: 'number' },
        { name: 'body', type: 'long-text' },
        { name: 'due', type: 'date' },
        { name: 'notes', type: 'rich-text' },
        { name: 'contact', type: 'email' },
        { name: 'website', type: 'url' },
        { name: 'done', type: 'checkbox' },
      ])
    ).toEqual(['title', 'body', 'notes', 'contact', 'website'])
  })

  test('preserves declaration order, because the label COALESCE depends on it', () => {
    expect(
      searchableTextColumns([
        { name: 'body', type: 'long-text' },
        { name: 'title', type: 'single-line-text' },
      ])
    ).toEqual(['body', 'title'])
  })

  test('returns an empty list for no text fields, for an empty list, and for undefined', () => {
    expect(searchableTextColumns([{ name: 'quantity', type: 'number' }])).toEqual([])
    expect(searchableTextColumns([])).toEqual([])
    expect(searchableTextColumns(undefined)).toEqual([])
  })

  test('exposes exactly the five text field types', () => {
    expect([...TEXT_FIELD_TYPES].sort()).toEqual([
      'email',
      'long-text',
      'rich-text',
      'single-line-text',
      'url',
    ])
  })

  test('leaves out a write-only text field, whose value no one may match', () => {
    expect(
      searchableTextColumns([
        { name: 'slug', type: 'single-line-text' },
        { name: 'sso_client_secret', type: 'single-line-text', writeOnly: true } as never,
      ])
    ).toEqual(['slug'])
  })
})
