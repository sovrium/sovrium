/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableScopeOf } from './table-field-scope'
import type { Tables } from '@/domain/models/app/tables'

const [staff] = [
  {
    id: 1,
    name: 'staff',
    fields: [
      { id: 1, name: 'full_name', type: 'single-line-text' },
      { id: 2, name: 'team', type: 'single-select', options: [{ value: 'ops', label: 'Ops' }] },
      {
        id: 3,
        name: 'grade',
        type: 'single-select',
        label: 'Pay grade',
        options: [
          { value: 'g7', label: 'Seven' },
          { value: 'ops', label: 'Ops' },
        ],
      },
    ],
  },
] as unknown as Tables

describe('tableScopeOf', () => {
  test('hides the fields outside the set, with their label and their choices', () => {
    const scope = tableScopeOf(staff!, ['full_name', 'team'])
    expect([...scope.hiddenNames]).toEqual(['grade'])
    // `ops` is a choice of a field inside the set too.
    expect([...scope.hiddenTerms]).toEqual(['Pay grade', 'g7'])
  })

  test('a field named to the reader and never read is not hidden', () => {
    const scope = tableScopeOf(staff!, ['full_name', 'team'], new Set(['grade']))
    expect(scope.hiddenNames.size).toBe(0)
  })
})
