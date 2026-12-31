/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentSchema } from './agent'
import { AgentSkillsSchema } from './skills'

describe('AgentSkillsSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentSkillsSchema)

  test('accepts relative skill directories', () => {
    expect(decode(['skills/quote-review', 'skills/refund-policy'])).toEqual([
      'skills/quote-review',
      'skills/refund-policy',
    ])
  })

  test('accepts an empty list', () => {
    expect(decode([])).toEqual([])
  })

  test.each([
    ['an absolute path', '/etc/skills/quote-review'],
    ['a parent segment', '../skills/quote-review'],
    ['a parent segment in the middle', 'skills/../../quote-review'],
    ['a backslash', 'skills\\quote-review'],
    ['an empty segment', 'skills//quote-review'],
    ['an empty string', ''],
  ])('refuses %s, naming the path', (_label, path) => {
    expect(() => decode([path])).toThrow(/must be relative to the config directory/)
  })

  test('refuses the same directory listed twice', () => {
    expect(() => decode(['skills/a', 'skills/a'])).toThrow(/same directory twice/)
  })
})

describe('AgentSchema skills', () => {
  const decode = Schema.decodeUnknownSync(AgentSchema)
  const minimal = { name: 'quote-agent', role: 'member', systemPrompt: 'You review quotes.' }

  test('is optional', () => {
    expect(decode(minimal).skills).toBeUndefined()
  })

  test('carries the listed skills', () => {
    const agent = decode({ ...minimal, skills: ['skills/quote-review'] })
    expect(agent.skills).toEqual(['skills/quote-review'])
  })
})
