/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSystemColumnClash, renamedSystemColumn } from './system-column-names-service'

const field = (sourceType: string) => ({ sourceId: 'fld1', name: 'Created by', sourceType })

describe('isSystemColumnClash', () => {
  test('a plain field cannot take a column the engine writes', () => {
    expect(isSystemColumnClash('created_at', field('singleLineText'), { tool: 'airtable' })).toBe(
      true
    )
    expect(isSystemColumnClash('id', field('number'), { tool: 'airtable' })).toBe(true)
  })

  test('the authorship field of that column keeps it in an app with accounts', () => {
    expect(isSystemColumnClash('created_by', field('createdBy'), { tool: 'airtable' })).toBe(false)
  })

  test('without accounts the authorship field is text, so it is renamed', () => {
    expect(
      isSystemColumnClash('created_by', field('createdBy'), { tool: 'airtable', accounts: false })
    ).toBe(true)
  })

  test('any other name is free', () => {
    expect(isSystemColumnClash('owner', field('singleLineText'), { tool: 'airtable' })).toBe(false)
  })
})

describe('renamedSystemColumn', () => {
  test('names the column a field was renamed away from', () => {
    expect(renamedSystemColumn('source_created_by', 'Created by')).toBe('created_by')
  })

  test('is undefined for a field whose own name starts with source_', () => {
    expect(renamedSystemColumn('source_created_by', 'Source created by')).toBeUndefined()
    expect(renamedSystemColumn('owner', 'Owner')).toBeUndefined()
  })
})
