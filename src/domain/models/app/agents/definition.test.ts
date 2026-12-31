/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentDefinitionSchema } from './definition'

describe('AgentDefinitionSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentDefinitionSchema)

  test('accepts minimal definition', () => {
    const result = decode({
      name: 'data-bot',
      role: 'admin',
      systemPrompt: 'You are a data processing bot.',
    })
    expect(result.name).toBe('data-bot')
    expect(result.role).toBe('admin')
  })

  test('accepts full definition', () => {
    const result = decode({
      name: 'content-moderator',
      role: 'member',
      temperature: 0.3,
      maxTokens: 1000,
      systemPrompt: 'Moderate content.',
      instructions: ['Flag spam', 'Escalate threats'],
      enabled: false,
    })
    expect(result.enabled).toBe(false)
    expect(result.instructions).toHaveLength(2)
  })

  test('names no model: every agent calls the model the operator sets in AI_MODEL', () => {
    expect(Object.keys(AgentDefinitionSchema.fields)).not.toContain('model')
  })

  test('rejects name with uppercase', () => {
    expect(() => decode({ name: 'MyBot', role: 'admin', systemPrompt: 'test' })).toThrow()
  })

  test('rejects name with spaces', () => {
    expect(() => decode({ name: 'my bot', role: 'admin', systemPrompt: 'test' })).toThrow()
  })

  test('rejects temperature above 1', () => {
    expect(() =>
      decode({
        name: 'bot',
        role: 'admin',
        systemPrompt: 'test',
        temperature: 1.5,
      })
    ).toThrow()
  })

  test('rejects non-positive maxTokens', () => {
    expect(() =>
      decode({
        name: 'bot',
        role: 'admin',
        systemPrompt: 'test',
        maxTokens: 0,
      })
    ).toThrow()
  })
})
