/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeSkillFrontmatterProblem,
  parseSkillFrontmatter as parseWith,
} from './skill-frontmatter'

/** The readers pass Bun's native parser; so does every case here. */
const parseSkillFrontmatter = (text: string) => parseWith(text, Bun.YAML)

describe('parseSkillFrontmatter', () => {
  test('reads name, description, metadata and the body', () => {
    const result = parseSkillFrontmatter(
      '---\nname: quote-review\ndescription: How to review a quote.\nmetadata:\n  author: me\n---\n\n# Body\n'
    )
    expect(result).toEqual({
      ok: true,
      skill: {
        name: 'quote-review',
        description: 'How to review a quote.',
        metadata: { author: 'me' },
        body: '\n# Body\n',
      },
    })
  })

  test('accepts CRLF line endings', () => {
    const result = parseSkillFrontmatter('---\r\nname: a\r\ndescription: b\r\n---\r\nBody')
    expect(result.ok && result.skill.body).toBe('Body')
  })

  test('metadata is {} when absent', () => {
    const result = parseSkillFrontmatter('---\nname: a\ndescription: b\n---\n')
    expect(result.ok && result.skill.metadata).toEqual({})
  })

  test('refuses a text without a frontmatter block', () => {
    expect(parseSkillFrontmatter('# Just a heading\n')).toEqual({
      ok: false,
      problem: { kind: 'no-frontmatter' },
    })
  })

  test('reports the missing keys, blank counting as missing', () => {
    expect(parseSkillFrontmatter('---\nname: a\n---\n')).toEqual({
      ok: false,
      problem: { kind: 'missing', keys: ['description'] },
    })
    expect(parseSkillFrontmatter("---\nname: ''\ndescription: 3\n---\n")).toEqual({
      ok: false,
      problem: { kind: 'missing', keys: ['name', 'description'] },
    })
  })

  test('reports YAML that does not parse', () => {
    const result = parseSkillFrontmatter('---\nname: [unclosed\n---\n')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.problem.kind).toBe('malformed')
  })
})

describe('describeSkillFrontmatterProblem', () => {
  test('names what is missing', () => {
    expect(describeSkillFrontmatterProblem({ kind: 'missing', keys: ['description'] })).toBe(
      'has no `description` in its frontmatter'
    )
    expect(
      describeSkillFrontmatterProblem({ kind: 'missing', keys: ['name', 'description'] })
    ).toBe('has no `name` and no `description` in its frontmatter')
  })

  test('names a missing block and malformed YAML', () => {
    expect(describeSkillFrontmatterProblem({ kind: 'no-frontmatter' })).toContain('frontmatter')
    expect(describeSkillFrontmatterProblem({ kind: 'malformed', detail: 'bad' })).toContain('bad')
  })
})
