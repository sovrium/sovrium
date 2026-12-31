/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAgentMemberAllowances } from './limits-validation'

const counted = (roles?: Record<string, number>) => ({
  name: 'kit-assistant',
  limits: { perMember: { tokens: 1000, ...(roles !== undefined && { roles }) } },
})

describe('validateAgentMemberAllowances', () => {
  test('an app whose agents count no member is not concerned', () => {
    expect(validateAgentMemberAllowances({ agents: [{ name: 'a' }] })).toBeUndefined()
    expect(validateAgentMemberAllowances({})).toBeUndefined()
  })

  test('an allowance for each member needs auth', () => {
    expect(validateAgentMemberAllowances({ agents: [counted()] })).toBe(
      "Agent 'kit-assistant': `limits.perMember` counts the tokens of signed-in members, so it needs `auth`."
    )
  })

  test('a role the app does not have is refused, naming it', () => {
    expect(validateAgentMemberAllowances({ auth: {}, agents: [counted({ manager: 5000 })] })).toBe(
      "Agent 'kit-assistant': `limits.perMember.roles` names 'manager', which is not a role of this app."
    )
  })

  test('built-in roles and declared roles are accepted', () => {
    expect(
      validateAgentMemberAllowances({
        auth: { roles: [{ name: 'manager' }] },
        agents: [counted({ admin: 5000, manager: 4000 })],
      })
    ).toBeUndefined()
  })
})
