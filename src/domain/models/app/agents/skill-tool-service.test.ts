/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LOAD_SKILL_TOOL_NAME,
  loadedSkillText,
  loadSkillToolDefinition,
  parseLoadSkillArguments,
  skillIndexText,
} from './skill-tool-service'

describe('skillIndexText', () => {
  test('is undefined for an agent with no skill', () => {
    expect(skillIndexText([])).toBeUndefined()
  })

  test('lists every skill by name and description, and names the tool', () => {
    const text = skillIndexText([
      { name: 'quote-review', description: 'How to review a quote.' },
      { name: 'refund-policy', description: 'When a customer is refunded.' },
    ])
    expect(text).toContain('- quote-review: How to review a quote.')
    expect(text).toContain('- refund-policy: When a customer is refunded.')
    expect(text).toContain(LOAD_SKILL_TOOL_NAME)
  })
})

describe('loadSkillToolDefinition', () => {
  test('requires a name and accepts an optional path', () => {
    const definition = loadSkillToolDefinition()
    expect(definition.function.name).toBe('load_skill')
    expect(definition.function.parameters).toMatchObject({
      required: ['name'],
      properties: { name: { type: 'string' }, path: { type: 'string' } },
    })
  })
})

describe('parseLoadSkillArguments', () => {
  test('a name alone loads the skill', () => {
    expect(parseLoadSkillArguments({ name: 'quote-review' })).toEqual({
      kind: 'skill',
      name: 'quote-review',
    })
  })

  test('an empty path loads the skill', () => {
    expect(parseLoadSkillArguments({ name: 'quote-review', path: '' }).kind).toBe('skill')
  })

  test('a name and a path load a reference', () => {
    expect(parseLoadSkillArguments({ name: 'quote-review', path: 'references/grid.md' })).toEqual({
      kind: 'reference',
      name: 'quote-review',
      path: 'references/grid.md',
    })
  })

  test('a missing name, or a path that is not text, is invalid', () => {
    expect(parseLoadSkillArguments({}).kind).toBe('invalid')
    expect(parseLoadSkillArguments({ name: '  ' }).kind).toBe('invalid')
    expect(parseLoadSkillArguments({ name: 'quote-review', path: 3 }).kind).toBe('invalid')
  })
})

describe('loadedSkillText', () => {
  test('is the body alone when the skill holds no other file', () => {
    expect(loadedSkillText({ body: '# Body\n', references: [] })).toBe('# Body\n')
  })

  test('lists the files beside the body', () => {
    const text = loadedSkillText({ body: '# Body\n', references: ['references/grid.md'] })
    expect(text.startsWith('# Body\n')).toBe(true)
    expect(text).toContain('- references/grid.md')
  })
})
