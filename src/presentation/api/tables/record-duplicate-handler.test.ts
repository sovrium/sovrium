/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { duplicateWriterOf } from './record-duplicate-handler'

describe('duplicateWriterOf', () => {
  test("a visitor's duplicate is judged signed out, as her create from a template is", () => {
    const visitor = { session: { userId: GUEST_USER_ID }, userRole: 'all', userGroups: [] }
    expect(duplicateWriterOf(visitor).signedOut).toBe(true)
  })

  test('a signed-in caller is judged as herself', () => {
    const member = { session: { userId: 'u-7' }, userRole: 'member', userGroups: ['crew'] }
    expect(duplicateWriterOf(member)).toEqual({
      role: 'member',
      groups: ['crew'],
      signedOut: false,
      id: 'u-7',
    })
  })
})
