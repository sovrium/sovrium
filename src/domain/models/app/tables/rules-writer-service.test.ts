/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { judgedWriterOf } from './rules-writer-service'

describe('judgedWriterOf', () => {
  test('the writer named for the rules alone is read whole, before the caller role', () => {
    expect(
      judgedWriterOf({
        rulesWriter: { role: 'bookkeeping', groups: [] },
        userRole: 'member',
        userGroups: ['sales'],
      })
    ).toEqual({ userRole: 'bookkeeping', userGroups: [] })
  })

  test('without one, the caller own role and groups', () => {
    expect(judgedWriterOf({ userRole: 'member', userGroups: ['sales'] })).toEqual({
      userRole: 'member',
      userGroups: ['sales'],
    })
  })

  test('a write no person made names no role at all', () => {
    expect(judgedWriterOf({ rulesWriter: undefined })).toEqual({})
  })
})
