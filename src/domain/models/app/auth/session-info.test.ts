/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import type { SessionInfo } from './session-info'

describe('SessionInfo', () => {
  test('type-checks a valid session info object', () => {
    const session: SessionInfo = { userId: 'user-1', role: 'admin' }
    expect(session.userId).toBe('user-1')
    expect(session.role).toBe('admin')
  })

  test('carries the two-step state as a boolean', () => {
    const session: SessionInfo = { userId: 'user-1', role: 'member', twoFactorEnabled: true }
    expect(session.twoFactorEnabled).toBe(true)
  })
})
