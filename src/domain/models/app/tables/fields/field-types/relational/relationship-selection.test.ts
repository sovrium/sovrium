/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RelationshipFieldSchema } from './relationship-field'
import { RelationshipSelectionSchema } from './relationship-selection'

describe('RelationshipSelectionSchema', () => {
  const decode = Schema.decodeUnknownSync(RelationshipSelectionSchema)

  test('accepts a view, a filter reading the record being written, or both', () => {
    expect(decode({ view: 'active_companies' })).toEqual({ view: 'active_companies' })
    expect(
      decode({ filter: { field: 'company', operator: 'equals', value: '$record.company' } })
    ).toEqual({ filter: { field: 'company', operator: 'equals', value: '$record.company' } })
    expect(
      decode({
        view: 'active_contacts',
        filter: { and: [{ field: 'company', operator: 'equals', value: '$record.company' }] },
      })
    ).toEqual({
      view: 'active_contacts',
      filter: { and: [{ field: 'company', operator: 'equals', value: '$record.company' }] },
    })
  })

  test('refuses an empty view name', () => {
    expect(() => decode({ view: '' })).toThrow()
  })

  test('is carried by a relationship field', () => {
    const field = Schema.decodeSync(RelationshipFieldSchema)({
      id: 3,
      name: 'company',
      type: 'relationship',
      relatedTable: 'companies',
      relationType: 'many-to-one',
      selection: { view: 'active_companies' },
    })
    expect(field.selection).toEqual({ view: 'active_companies' })
  })
})
