/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findUndeclaredSingleSelectValues } from './single-select-values-validation'

const fields = [
  { name: 'title', type: 'single-line-text' },
  {
    name: 'priority',
    type: 'single-select',
    options: ['low', 'medium', { value: 'high', label: 'High priority' }],
  },
  {
    name: 'status',
    type: 'status',
    options: [
      { value: 'To do', color: '#94A3B8' },
      { value: 'In progress', color: '#3B82F6' },
    ],
  },
  { name: 'tags', type: 'multi-select', options: ['a', 'b'] },
] as const

describe('findUndeclaredSingleSelectValues', () => {
  test('accepts declared option values in bare and object form', () => {
    expect(
      findUndeclaredSingleSelectValues(fields, { priority: 'high', status: 'In progress' })
    ).toEqual([])
    expect(findUndeclaredSingleSelectValues(fields, { priority: 'low' })).toEqual([])
  })

  test('reports an undeclared single-select value with the allowed option values', () => {
    expect(findUndeclaredSingleSelectValues(fields, { priority: 'urgent' })).toEqual([
      { field: 'priority', invalid: 'urgent', allowed: ['low', 'medium', 'high'] },
    ])
  })

  test('a display label is not an option value', () => {
    expect(findUndeclaredSingleSelectValues(fields, { priority: 'High priority' })).toEqual([
      { field: 'priority', invalid: 'High priority', allowed: ['low', 'medium', 'high'] },
    ])
  })

  test('applies the same rule to a status column', () => {
    expect(findUndeclaredSingleSelectValues(fields, { status: 'Blocked' })).toEqual([
      { field: 'status', invalid: 'Blocked', allowed: ['To do', 'In progress'] },
    ])
  })

  test('reports every offender, in field-declaration order', () => {
    const found = findUndeclaredSingleSelectValues(fields, { status: 'x', priority: 'y' })
    expect(found.map((violation) => violation.field)).toEqual(['priority', 'status'])
  })

  test('inspects only columns the payload supplies', () => {
    expect(findUndeclaredSingleSelectValues(fields, { title: 'Untouched' })).toEqual([])
  })

  test('treats undefined and null as no value, not a violation', () => {
    expect(findUndeclaredSingleSelectValues(fields, { priority: undefined })).toEqual([])
    expect(findUndeclaredSingleSelectValues(fields, { status: null })).toEqual([])
  })

  test('stringifies a non-string value instead of letting it through', () => {
    expect(findUndeclaredSingleSelectValues(fields, { priority: 1 })).toEqual([
      { field: 'priority', invalid: '1', allowed: ['low', 'medium', 'high'] },
    ])
  })

  test('ignores multi-select columns, which have their own rule', () => {
    expect(findUndeclaredSingleSelectValues(fields, { tags: ['z'] })).toEqual([])
  })
})
