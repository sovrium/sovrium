/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentSchema, AgentsSchema } from './agent'

describe('AgentSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentSchema)

  const minimal = {
    name: 'support-agent',
    role: 'member',
    systemPrompt: 'You are a helpful support agent.',
  }

  test('accepts minimal agent config', () => {
    const result = decode(minimal)
    expect(result.name).toBe('support-agent')
    expect(result.role).toBe('member')
  })

  test('accepts full agent config', () => {
    const result = decode({
      ...minimal,
      temperature: 0.5,
      maxTokens: 2000,
      instructions: ['Be polite', 'Be concise'],
      enabled: true,
      approval: { mode: 'all' },
      tools: {
        tables: ['tickets'],
        actions: ['record.read', 'record.update'],
      },
      limits: { maxActionsPerMinute: 10 },
      permissions: { type: 'agent' },
      schedule: { cron: '0 9 * * *', taskPrompt: 'Check tickets' },
    })
    expect(result.temperature).toBe(0.5)
    expect(result.tools?.tables).toEqual(['tickets'])
  })

  test('rejects invalid agent name', () => {
    expect(() => decode({ ...minimal, name: 'Invalid Name' })).toThrow()
  })
})

describe('AgentsSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentsSchema)

  test('accepts array with one agent', () => {
    const result = decode([{ name: 'bot', role: 'member', systemPrompt: 'Help users' }])
    expect(result).toHaveLength(1)
  })

  test('rejects empty array', () => {
    expect(() => decode([])).toThrow()
  })

  test('rejects the reserved `system` name, and says so', () => {
    // `system` is legal kebab-case, so only an explicit reservation stops a
    // declaration colliding with the built-in System Agent every app carries.
    expect(() => decode([{ name: 'system', role: 'member', systemPrompt: 'Collides' }])).toThrow(
      /'system' is reserved/
    )
  })

  test('rejects a reserved name anywhere in the array, not just first', () => {
    expect(() =>
      decode([
        { name: 'support-assistant', role: 'member', systemPrompt: 'Help' },
        { name: 'system', role: 'member', systemPrompt: 'Collides' },
      ])
    ).toThrow(/'system' is reserved/)
  })

  test('accepts names that merely contain the reserved word', () => {
    // The reservation is on the exact name; `system-auditor` addresses its own
    // URL and its own rows, so rejecting it would be over-reach.
    const result = decode([
      { name: 'system-auditor', role: 'member', systemPrompt: 'Fine' },
      { name: 'file-system', role: 'member', systemPrompt: 'Also fine' },
    ])
    expect(result).toHaveLength(2)
  })

  test('accepts `default`, which is an ordinary agent name again', () => {
    // The built-in agent is `system`, so `default` collides with nothing.
    const result = decode([{ name: 'default', role: 'member', systemPrompt: 'Mine' }])
    expect(result[0]?.name).toBe('default')
  })
})

describe('AgentSchema description', () => {
  const base = { name: 'support-assistant', role: 'member', systemPrompt: 'You help.' }

  test('accepts a one-line description, leaves it optional, and refuses a line break', () => {
    const decode = Schema.decodeUnknownSync(AgentSchema)
    expect(decode({ ...base, description: 'Answers customers.' }).description).toBe(
      'Answers customers.'
    )
    expect(decode(base).description).toBeUndefined()
    expect(() => decode({ ...base, description: 'one\ntwo' })).toThrow()
  })
})
