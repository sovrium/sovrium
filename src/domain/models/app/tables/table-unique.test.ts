/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableUniqueSchema } from './table-unique'

const decode = Schema.decodeUnknownSync(TableUniqueSchema)

describe('TableUniqueSchema', () => {
  test('accepts a rule over one or several fields', () => {
    expect(decode([{ fields: ['slug'] }, { fields: ['tenant', 'slug'] }])).toEqual([
      { fields: ['slug'] },
      { fields: ['tenant', 'slug'] },
    ])
  })

  test('accepts a partial rule under a name', () => {
    const rule = { fields: ['tenant', 'slug'], where: "status = 'published'", name: 'uq_pages' }
    expect(decode([rule])).toEqual([rule])
  })

  test('refuses a rule with no field', () => {
    expect(() => decode([{ fields: [] }])).toThrow(/At least one field is required/)
  })

  test('refuses an empty condition', () => {
    expect(() => decode([{ fields: ['slug'], where: '' }])).toThrow(/This field is required/)
  })

  test('refuses a name the engine keeps for the indexes it derives', () => {
    expect(() => decode([{ fields: ['slug'], name: 'sovrium_pages_slug' }])).toThrow(/sovrium_/)
  })

  test('refuses a name that is not a lowercase identifier of at most 63 characters', () => {
    expect(() => decode([{ fields: ['slug'], name: 'Uq-Pages' }])).toThrow(/lowercase/)
    expect(() => decode([{ fields: ['slug'], name: `u${'x'.repeat(63)}` }])).toThrow(/63/)
  })
})
