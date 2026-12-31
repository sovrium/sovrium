/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEmbeddedAgent } from '@/domain/models/app/agent-embed'
import { validateEmbeddedAgents } from './embed-validation'

const tables = [
  { name: 'opening_hours', permissions: { read: 'all' } },
  { name: 'orders', permissions: { read: ['admin'] } },
]

const helper = (overrides: Record<string, unknown> = {}) => ({
  name: 'bakery-help',
  embed: { enabled: true },
  tools: { tables: ['opening_hours'], actions: ['record.read', 'record.list'] },
  ...overrides,
})

describe('validateEmbeddedAgents', () => {
  test('an embedded agent reading tables everyone may read is accepted', () => {
    expect(validateEmbeddedAgents({ agents: [helper()], tables })).toBeUndefined()
  })

  test('a writing action is refused, naming the agent and the action', () => {
    const agent = helper({
      tools: { tables: ['opening_hours'], actions: ['record.read', 'record.update'] },
    })
    expect(validateEmbeddedAgents({ agents: [agent], tables })).toBe(
      "Agent 'bakery-help' is embedded, so visitors who are not signed in reach it: its tools may only read. Remove 'record.update' from tools.actions, or the embed."
    )
  })

  test('a table not everyone may read is refused, naming it', () => {
    const agent = helper({
      tools: { tables: ['opening_hours', 'orders'], actions: ['record.read'] },
    })
    expect(validateEmbeddedAgents({ agents: [agent], tables })).toBe(
      "Agent 'bakery-help' is embedded, so its tables must be readable by everyone: table 'orders' is not. Set its permissions.read to 'all', or remove it from tools.tables."
    )
  })

  test('a browser, an MCP server or skills are refused', () => {
    const sentence =
      "Agent 'bakery-help' is embedded, so it cannot use a browser, an MCP server or skills. Remove tools.browser, mcp and skills, or the embed."
    const browsing = helper({
      tools: { tables: [], actions: ['record.read'], browser: { allowedHosts: ['a.example'] } },
    })
    expect(validateEmbeddedAgents({ agents: [browsing], tables })).toBe(sentence)
    expect(validateEmbeddedAgents({ agents: [helper({ mcp: { servers: [] } })], tables })).toBe(
      sentence
    )
    expect(validateEmbeddedAgents({ agents: [helper({ skills: ['help'] })], tables })).toBe(
      sentence
    )
  })

  test('the manual tools are read tools', () => {
    const agent = helper({ tools: { tables: [], actions: ['manual.search', 'manual.read'] } })
    expect(validateEmbeddedAgents({ agents: [agent], tables })).toBeUndefined()
  })

  test('an agent that is not embedded, or whose embed is off, is not held to these rules', () => {
    const writer = { name: 'desk', tools: { tables: ['orders'], actions: ['record.update'] } }
    const off = helper({ embed: { enabled: false }, tools: writer.tools })
    expect(validateEmbeddedAgents({ agents: [writer, off], tables })).toBeUndefined()
    expect(isEmbeddedAgent(off)).toBe(false)
  })
})
