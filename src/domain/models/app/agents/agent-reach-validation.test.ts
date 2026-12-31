/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeOnAddressableAgentMessage, isAutomationOnlyAgent } from './agent-reach-validation'

const coder = (trigger?: unknown) => ({
  name: 'ops-runner',
  tools: { actions: ['record.read', 'code.runTypescript'] },
  ...(trigger !== undefined && { permissions: { trigger } }),
})

describe('isAutomationOnlyAgent', () => {
  test('only a trigger of none keeps people out', () => {
    expect(isAutomationOnlyAgent({ permissions: { trigger: 'none' } })).toBe(true)
    expect(isAutomationOnlyAgent({ permissions: { trigger: ['admin'] } })).toBe(false)
    expect(isAutomationOnlyAgent({})).toBe(false)
  })
})

describe('codeOnAddressableAgentMessage', () => {
  test('refuses the code action on an agent with an omitted trigger, naming agent and action', () => {
    const message = codeOnAddressableAgentMessage(coder())
    expect(message).toContain("Agent 'ops-runner'")
    expect(message).toContain("'code.runTypescript'")
    expect(message).toContain('automation')
  })

  test('refuses it whatever people the trigger names, admins included', () => {
    expect(codeOnAddressableAgentMessage(coder(['admin']))).toBeDefined()
    expect(codeOnAddressableAgentMessage(coder('authenticated'))).toBeDefined()
    expect(codeOnAddressableAgentMessage(coder('all'))).toBeDefined()
  })

  test('keeps it on an agent only automations reach', () => {
    expect(codeOnAddressableAgentMessage(coder('none'))).toBeUndefined()
  })

  test('says nothing of an agent without the code action', () => {
    expect(
      codeOnAddressableAgentMessage({ name: 'helper', tools: { actions: ['record.read'] } })
    ).toBeUndefined()
    expect(codeOnAddressableAgentMessage({ name: 'bare' })).toBeUndefined()
  })
})
