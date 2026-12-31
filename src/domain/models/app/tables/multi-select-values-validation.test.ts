/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findMultiSelectSelectionOverflows,
  findUndeclaredMultiSelectValues,
} from './multi-select-values-validation'

const fields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'tags', type: 'multi-select', options: ['tech', 'news', 'tutorial'], maxSelections: 2 },
  { name: 'topics', type: 'multi-select', options: ['a', 'b'] },
] as const

describe('findUndeclaredMultiSelectValues', () => {
  test('accepts a selection whose every value is a declared option', () => {
    expect(findUndeclaredMultiSelectValues(fields, { tags: ['tech', 'news'] })).toEqual([])
  })

  test('reports the values absent from the declared options, and what was allowed', () => {
    expect(findUndeclaredMultiSelectValues(fields, { tags: ['tech', 'nonexistent'] })).toEqual([
      { field: 'tags', invalid: ['nonexistent'], allowed: ['tech', 'news', 'tutorial'] },
    ])
  })

  test('inspects only columns the payload SUPPLIES — the partial-update guarantee', () => {
    // A row already holding an undeclared value must stay editable through its
    // other columns; validating absent columns would turn legacy data into an
    // outage on every write to that row.
    expect(findUndeclaredMultiSelectValues(fields, { title: 'Untagged draft' })).toEqual([])
  })

  test('treats an absent value and an explicit null as no selection, not a violation', () => {
    expect(findUndeclaredMultiSelectValues(fields, { tags: undefined })).toEqual([])
    expect(findUndeclaredMultiSelectValues(fields, { tags: null })).toEqual([])
    expect(findUndeclaredMultiSelectValues(fields, { tags: [] })).toEqual([])
  })

  test('compares on the option VALUE, so an object option is admitted and its label is not', () => {
    const translated = [
      {
        name: 'tags',
        type: 'multi-select',
        options: [{ value: 'tech', label: '$t:tagTech' }, { value: 'news' }, 'tutorial'],
      },
    ] as const
    expect(findUndeclaredMultiSelectValues(translated, { tags: ['tech', 'tutorial'] })).toEqual([])
    expect(findUndeclaredMultiSelectValues(translated, { tags: ['$t:tagTech'] })).toEqual([
      { field: 'tags', invalid: ['$t:tagTech'], allowed: ['tech', 'news', 'tutorial'] },
    ])
  })

  test('reports a non-string element rather than letting it through', () => {
    expect(findUndeclaredMultiSelectValues(fields, { tags: [1] })).toEqual([
      { field: 'tags', invalid: ['1'], allowed: ['tech', 'news', 'tutorial'] },
    ])
  })

  test('ignores non-multi-select columns and non-array values', () => {
    expect(findUndeclaredMultiSelectValues(fields, { title: 'whatever' })).toEqual([])
    // A scalar is a payload SHAPE error owned by request decoding, not a
    // membership violation — this rule declines to invent an answer for it.
    expect(findUndeclaredMultiSelectValues(fields, { tags: 'tech' })).toEqual([])
  })

  test('reports every offending column, in field-declaration order', () => {
    expect(
      findUndeclaredMultiSelectValues(fields, { topics: ['z'], tags: ['bogus'] }).map(
        (v) => v.field
      )
    ).toEqual(['tags', 'topics'])
  })
})

describe('findMultiSelectSelectionOverflows', () => {
  test('allows a selection exactly AT the cap — the boundary is inclusive', () => {
    expect(findMultiSelectSelectionOverflows(fields, { tags: ['tech', 'news'] })).toEqual([])
  })

  test('reports a selection above the cap with the cap and the count', () => {
    expect(
      findMultiSelectSelectionOverflows(fields, { tags: ['tech', 'news', 'tutorial'] })
    ).toEqual([{ field: 'tags', maxSelections: 2, selected: 3 }])
  })

  test('never reports a column that declares no maxSelections', () => {
    expect(findMultiSelectSelectionOverflows(fields, { topics: ['a', 'b'] })).toEqual([])
  })

  test('inspects only columns the payload supplies', () => {
    expect(findMultiSelectSelectionOverflows(fields, { title: 'Untagged draft' })).toEqual([])
  })

  test('counts nothing for an absent, null, or non-array value', () => {
    expect(findMultiSelectSelectionOverflows(fields, { tags: null })).toEqual([])
    expect(findMultiSelectSelectionOverflows(fields, { tags: 'tech' })).toEqual([])
  })
})
