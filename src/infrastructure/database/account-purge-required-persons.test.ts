/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { requiredUserFieldNames } from './account-purge-required-persons'

describe('requiredUserFieldNames', () => {
  test('names the required one-person user fields only', () => {
    const assigned = [
      {
        name: 'assignments',
        fields: [
          { name: 'person', type: 'user', required: true },
          { name: 'reviewer', type: 'user' },
          { name: 'crew', type: 'user', allowMultiple: true, required: true },
          { name: 'form', type: 'single-line-text', required: true },
        ],
      },
      { name: 'cases', fields: [{ name: 'assignee', type: 'user' }] },
    ]
    expect(requiredUserFieldNames(assigned, 'assignments')).toEqual(['person'])
    expect(requiredUserFieldNames(assigned, 'cases')).toEqual([])
    expect(requiredUserFieldNames(undefined, 'cases')).toEqual([])
  })

  test('counts a member of a composite primary key whatever its required flag says', () => {
    const rosters = [
      {
        name: 'rosters',
        fields: [
          { name: 'member', type: 'user' },
          { name: 'slot', type: 'single-line-text' },
          { name: 'backup', type: 'user' },
        ],
        primaryKey: { type: 'composite', fields: ['member', 'slot'] },
      },
      {
        name: 'badges',
        fields: [{ name: 'holder', type: 'user' }],
        primaryKey: { type: 'uuid', field: 'id' },
      },
    ]
    expect(requiredUserFieldNames(rosters, 'rosters')).toEqual(['member'])
    expect(requiredUserFieldNames(rosters, 'badges')).toEqual([])
  })
})
