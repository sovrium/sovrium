/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { substituteRecordInFilter } from './record-filter-substitution-service'
import type { DataFilter } from './components/data-source'

/** The mystery box: in no category, tagged with the empty text. */
const mysteryBox = { slug: 'mystery-box', category: null, tag: '', code: 'three' }

/** The notebook: in category 2, tagged `pa`. */
const notebook = { slug: 'notebook', category: 2, tag: 'pa', links: '["4","5"]' }

const nothing = (field: string): DataFilter => ({ field, operator: 'in', value: [] })

describe('substituteRecordInFilter', () => {
  test('substitutes a token the record fills', () => {
    expect(
      substituteRecordInFilter({ field: 'id', operator: 'eq', value: '$record.category' }, notebook)
    ).toEqual({ field: 'id', operator: 'eq', value: '2' })
    expect(
      substituteRecordInFilter(
        { field: 'title', operator: 'contains', value: '$record.tag' },
        notebook
      )
    ).toEqual({ field: 'title', operator: 'contains', value: 'pa' })
  })

  test('matches nothing, whatever the operator, when the token resolves empty', () => {
    for (const operator of ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'in'] as const) {
      expect(
        substituteRecordInFilter({ field: 'id', operator, value: '$record.category' }, mysteryBox)
      ).toEqual(nothing('id'))
    }
    for (const operator of ['contains', 'startsWith'] as const) {
      expect(
        substituteRecordInFilter({ field: 'title', operator, value: '$record.tag' }, mysteryBox)
      ).toEqual(nothing('title'))
    }
    expect(
      substituteRecordInFilter(
        { field: 'id', operator: 'between', value: ['$record.category', '$record.category'] },
        mysteryBox
      )
    ).toEqual(nothing('id'))
  })

  test('drops from an in list the items resolving empty', () => {
    expect(
      substituteRecordInFilter(
        { field: 'id', operator: 'in', value: ['$record.category', '7'] },
        mysteryBox
      )
    ).toEqual({ field: 'id', operator: 'in', value: ['7'] })
  })

  test('keeps the empty text the author wrote as a comparison with it', () => {
    const written: DataFilter = { field: 'tag', operator: 'eq', value: '' }
    expect(substituteRecordInFilter(written, mysteryBox)).toEqual(written)
  })

  test('takes the list a field holds wholly for an in, and leaves a filter with no value', () => {
    expect(
      substituteRecordInFilter({ field: 'id', operator: 'in', value: '$record.links' }, notebook)
    ).toEqual({ field: 'id', operator: 'in', value: ['4', '5'] })
    const valueless: DataFilter = { field: 'tag', operator: 'isEmpty' }
    expect(substituteRecordInFilter(valueless, mysteryBox)).toBe(valueless)
  })
})
