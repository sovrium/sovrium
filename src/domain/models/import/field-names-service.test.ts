/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldNamesOf, fullFieldNamesOf } from './field-names-service'
import type { CanonicalField } from './canonical-base'

const field = (name: string): CanonicalField => ({ sourceId: name, name, sourceType: 'text' })

describe('fieldNamesOf', () => {
  test('writes each name in snake case, twice the same made two', () => {
    expect(fieldNamesOf([field('Shoe size'), field('Shoe Size')], { tool: 'csv' })).toEqual([
      'shoe_size',
      'shoe_size_2',
    ])
  })

  test('never takes the field the source ids are kept in, nor a name the table has', () => {
    const [id, notes] = fieldNamesOf(
      [field('source_id'), field('Notes')],
      { tool: 'csv' },
      new Set(['notes'])
    )
    expect(id).not.toBe('source_id')
    expect(notes).toBe('notes_2')
  })

  test('cuts a long name to fit, and tells the full one', () => {
    const long = field('a'.repeat(120))
    expect(fullFieldNamesOf([long], { tool: 'csv' })[0]).toHaveLength(120)
    expect(fieldNamesOf([long], { tool: 'csv' })[0]?.length).toBeLessThan(64)
  })
})
