/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateUniqueConstraints } from './table-unique-validation'

const fieldNames = new Set(['tenant_id', 'slug', 'title'])

describe('validateUniqueConstraints', () => {
  test('accepts entries naming declared fields', () => {
    expect(
      validateUniqueConstraints(
        [{ fields: ['slug'] }, { fields: ['tenant_id', 'slug'] }],
        fieldNames
      )
    ).toBeUndefined()
  })

  test('names the entry and the missing field', () => {
    const problem = validateUniqueConstraints(
      [{ fields: ['slug'] }, { fields: ['tenant_id', 'slgu'] }],
      fieldNames
    )
    expect(problem?.message).toBe(
      'Unique constraint unique[1] (fields: tenant_id, slgu) references non-existent field "slgu"'
    )
    expect(problem?.path).toEqual(['unique'])
  })

  test('accepts distinct names and unnamed entries side by side', () => {
    expect(
      validateUniqueConstraints(
        [
          { fields: ['slug'], name: 'uq_a' },
          { fields: ['title'], name: 'uq_b' },
          { fields: ['tenant_id'] },
        ],
        fieldNames
      )
    ).toBeUndefined()
  })

  test('refuses two entries taking the same name, naming the name and both entries', () => {
    const problem = validateUniqueConstraints(
      [
        { fields: ['tenant_id', 'slug'], name: 'uq_pages_key' },
        { fields: ['title'] },
        { fields: ['tenant_id', 'title'], name: 'uq_pages_key' },
      ],
      fieldNames
    )
    expect(problem?.message).toContain('"uq_pages_key"')
    expect(problem?.message).toContain('unique[0] and unique[2]')
    expect(problem?.path).toEqual(['unique'])
  })
})
