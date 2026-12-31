/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  SYSTEM_AGENT_NAME,
  declaredAgentNames,
  isConversationSourceAgent,
  isSystemAgentName,
} from './agent-identity'

describe('declaredAgentNames', () => {
  test('an app that declares no agents still exposes the built-in System Agent', () => {
    expect(declaredAgentNames(undefined)).toEqual([SYSTEM_AGENT_NAME])
    expect(declaredAgentNames([])).toEqual([SYSTEM_AGENT_NAME])
  })

  test('the System Agent is INCLUSIVE — it survives alongside declared agents', () => {
    // The boundary the buckets precedent decides the other way. NULL-agent rows
    // accumulate through `/api/ai/chat` whether or not agents are declared, so
    // dropping the System Agent here would hide real conversations.
    expect(declaredAgentNames([{ name: 'support-assistant' }])).toEqual([
      SYSTEM_AGENT_NAME,
      'support-assistant',
    ])
  })

  test('declaration order is preserved, with the System Agent leading', () => {
    expect(
      declaredAgentNames([
        { name: 'support-assistant' },
        { name: 'project-helper' },
        { name: 'project-historian' },
      ])
    ).toEqual([SYSTEM_AGENT_NAME, 'support-assistant', 'project-helper', 'project-historian'])
  })

  test('every declared agent appears exactly once, and the System Agent exactly once', () => {
    const names = declaredAgentNames([{ name: 'support-assistant' }, { name: 'project-helper' }])
    expect(new Set(names).size).toBe(names.length)
    expect(names.filter((n) => n === SYSTEM_AGENT_NAME)).toHaveLength(1)
  })

  test('the returned list is never empty, for any input', () => {
    expect(declaredAgentNames(undefined).length).toBeGreaterThan(0)
    expect(declaredAgentNames([]).length).toBeGreaterThan(0)
    expect(declaredAgentNames([{ name: 'a' }]).length).toBeGreaterThan(0)
  })
})

describe('isConversationSourceAgent', () => {
  const agents = [{ name: 'support-assistant' }, { name: 'project-helper' }]

  test('admits the built-in System Agent — which a bare `app.agents` membership test would 404', () => {
    expect(isConversationSourceAgent(agents, SYSTEM_AGENT_NAME)).toBe(true)
    // Even with no declarations at all: the NULL-agent rows accumulate anyway.
    expect(isConversationSourceAgent(undefined, SYSTEM_AGENT_NAME)).toBe(true)
    expect(isConversationSourceAgent([], SYSTEM_AGENT_NAME)).toBe(true)
  })

  test('admits every declared agent', () => {
    expect(isConversationSourceAgent(agents, 'support-assistant')).toBe(true)
    expect(isConversationSourceAgent(agents, 'project-helper')).toBe(true)
  })

  test('still 404s a genuinely undeclared name — it is not weakened into admitting everything', () => {
    expect(isConversationSourceAgent(agents, 'ghost-agent')).toBe(false)
    expect(isConversationSourceAgent(agents, 'no-such-agent')).toBe(false)
    expect(isConversationSourceAgent(undefined, 'support-assistant')).toBe(false)
    expect(isConversationSourceAgent(agents, '')).toBe(false)
  })

  test('admits EXACTLY the set the index advertises — the property that keeps the two in step', () => {
    // The sidebar lists `declaredAgentNames`; the gate admits this predicate.
    // Equality here is what makes "every advertised agent opens" structural.
    for (const name of declaredAgentNames(agents)) {
      expect(isConversationSourceAgent(agents, name)).toBe(true)
    }
  })
})

describe('isSystemAgentName', () => {
  test('identifies the built-in System Agent name and nothing else', () => {
    expect(isSystemAgentName(SYSTEM_AGENT_NAME)).toBe(true)
    expect(isSystemAgentName('support-assistant')).toBe(false)
    // Near-misses: agent names are kebab-case, so these are all declarable.
    expect(isSystemAgentName('default')).toBe(false)
    expect(isSystemAgentName('system-agent')).toBe(false)
    expect(isSystemAgentName('my-system')).toBe(false)
    expect(isSystemAgentName('')).toBe(false)
  })

  test('the reserved name is itself a legal kebab-case agent name — which is why it must be reserved', () => {
    // `system` matches the AgentSchema name pattern, so an operator CAN write
    // it. Nothing but an explicit reservation stops a declared `system` from
    // colliding with the built-in System Agent.
    expect(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(SYSTEM_AGENT_NAME)).toBe(true)
  })
})
