/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPhysicalColumnField } from './sql-field-predicates'
import type { Fields } from '@/domain/models/app/tables/fields'

const fields = [
  { id: 1, name: 'label', type: 'single-line-text' },
  {
    id: 2,
    name: 'programme',
    type: 'relationship',
    relatedTable: 'programmes',
    relationType: 'many-to-one',
  },
  {
    id: 3,
    name: 'intervenants',
    type: 'relationship',
    relatedTable: 'intervenants',
    relationType: 'many-to-many',
  },
  {
    id: 4,
    name: 'name_target',
    type: 'lookup',
    relationshipField: 'programme',
    relatedField: 'nom',
  },
  {
    id: 5,
    name: 'budget_total',
    type: 'rollup',
    relationshipField: 'programme',
    relatedField: 'budget',
    aggregation: 'sum',
  },
  { id: 6, name: 'links', type: 'count', relationshipField: 'intervenants' },
  { id: 7, name: 'shout', type: 'formula', formula: 'UPPER(name_target)' },
  { id: 8, name: 'plain_formula', type: 'formula', formula: 'UPPER(label)' },
  { id: 9, name: 'go', type: 'button', label: 'Go' },
] as unknown as readonly Fields[number][]

const stored = (name: string): boolean =>
  isPhysicalColumnField(
    fields.find((field) => field.name === name)!,
    fields
  )

describe('isPhysicalColumnField', () => {
  test.each(['label', 'programme', 'plain_formula'])('%s is a stored column', (name) => {
    expect(stored(name)).toBe(true)
  })

  test.each(['name_target', 'budget_total', 'links', 'shout', 'intervenants', 'go'])(
    '%s is never a stored column',
    (name) => {
      expect(stored(name)).toBe(false)
    }
  )
})
