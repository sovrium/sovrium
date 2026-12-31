/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withAccessRoles } from './access-role-overlay-service'
import type { SessionInfo } from './session-info'

const nora: SessionInfo = { userId: 'nora', role: 'member', groups: ['workshop'] }

describe('withAccessRoles', () => {
  test('lays the roles of her grants beside her account role, each once', () => {
    expect(withAccessRoles(nora, ['framer', 'member', 'framer'])).toEqual({
      ...nora,
      effectiveRoles: ['member', 'framer'],
    })
  })

  test('leaves the session of a person with no grant as it is', () => {
    expect(withAccessRoles(nora, [])).toBe(nora)
  })
})
