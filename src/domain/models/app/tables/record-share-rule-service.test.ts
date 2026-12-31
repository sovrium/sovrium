/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaresShare, sharePermits } from './record-share-rule-service'

describe('sharePermits', () => {
  test('nobody shares on a table without a share rule, admins included', () => {
    const table = { permissions: {} }
    expect(declaresShare(table)).toBe(false)
    expect(sharePermits(table, { role: 'admin' })).toBe(false)
  })

  test('the audience and an admin share, nobody else', () => {
    const table = { permissions: { share: ['member', 'group:finance'] } }
    expect(declaresShare(table)).toBe(true)
    expect(sharePermits(table, { role: 'member' })).toBe(true)
    expect(sharePermits(table, { role: 'admin' })).toBe(true)
    expect(sharePermits(table, { role: 'viewer', groups: ['finance'] })).toBe(true)
    expect(sharePermits(table, { role: 'viewer' })).toBe(false)
  })
})
