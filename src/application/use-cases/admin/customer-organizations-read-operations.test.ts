/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrganizationsQuery } from './customer-organizations-read-operations'

const decoded = (query: Readonly<Record<string, string>>) => {
  const answer = decodeOrganizationsQuery(query)
  return answer._tag === 'Ok' ? answer.input : answer._tag
}

describe('the order staff ask the organisations in', () => {
  test('is read as a column header spells it, and as two parameters', () => {
    expect(decoded({ sort: 'closedAt:desc' })).toEqual({ sort: 'closedAt', order: 'desc' })
    expect(decoded({ sort: 'closedAt', order: 'desc' })).toEqual({
      sort: 'closedAt',
      order: 'desc',
    })
    expect(decoded({ sort: 'createdAt' })).toEqual({ sort: 'createdAt', order: 'asc' })
    expect(decoded({})).toEqual({ order: 'asc' })
  })

  test('is refused when it names nothing the list is ordered by, or no direction', () => {
    const refused: readonly Readonly<Record<string, string>>[] = [
      { sort: 'memberCount' },
      { sort: 'ownersLabel:asc' },
      { sort: 'closedAt:' },
      { sort: 'closedAt:up' },
    ]
    for (const query of refused) {
      expect(decoded(query)).toBe('InvalidInput')
    }
  })
})
