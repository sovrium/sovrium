/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import {
  loadAgentSkills,
  SKILL_FILE_MAX_BYTES,
  SKILL_REFERENCE_MAX_BYTES,
} from './agent-skills-live'
import type { AgentSkillsShape } from '@/application/ports/services/agent-skills'

const QUOTE = `---
name: quote-review
description: How to review a quote.
---

Check the margin is at least 35 percent.
`

const REFUND = `---
name: refund-policy
description: When a customer is refunded.
---

Refunds within 14 days.
`

let base: string
let project: string

const put = async (relPath: string, content: string): Promise<void> => {
  const path = join(project, relPath)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf-8')
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'sovrium-agent-skills-'))
  project = join(base, 'project')
  await mkdir(project)
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const storeOf = async (
  agents: readonly { readonly name: string; readonly skills?: readonly string[] }[]
): Promise<AgentSkillsShape> => {
  const outcome = await loadAgentSkills(agents, project)
  if (!outcome.ok) throw new Error(outcome.issues.join('\n'))
  return outcome.store
}

const failureOf = async <A, E>(effect: Effect.Effect<A, E>): Promise<E> => {
  const result = await Effect.runPromise(Effect.result(effect))
  if (Result.isSuccess(result)) throw new Error('expected a failure')
  return result.failure
}

describe('loadAgentSkills — boot', () => {
  test('an app whose agents list no skills loads an empty index', async () => {
    const store = await storeOf([{ name: 'a' }])
    expect(store.list('a')).toEqual([])
  })

  test('indexes each agent its own skills, by name and description', async () => {
    await put('skills/quote-review/SKILL.md', QUOTE)
    await put('skills/refund-policy/SKILL.md', REFUND)
    const store = await storeOf([
      { name: 'quote-agent', skills: ['skills/quote-review'] },
      { name: 'support-agent', skills: ['skills/refund-policy'] },
    ])
    expect(store.list('quote-agent')).toEqual([
      { name: 'quote-review', description: 'How to review a quote.' },
    ])
    expect(store.list('support-agent').map((s) => s.name)).toEqual(['refund-policy'])
    expect(store.list('nobody')).toEqual([])
  })

  test('refuses a directory without SKILL.md, naming the file and the agent', async () => {
    await put('skills/quote-review/README.md', '# Quote review\n')
    const outcome = await loadAgentSkills(
      [{ name: 'quote-agent', skills: ['skills/quote-review'] }],
      project
    )
    expect(outcome.ok).toBe(false)
    expect(!outcome.ok && outcome.issues).toEqual([
      "agent 'quote-agent': skills/quote-review/SKILL.md does not exist",
    ])
  })

  test('refuses a missing directory, naming its SKILL.md', async () => {
    const outcome = await loadAgentSkills([{ name: 'a', skills: ['skills/nowhere'] }], project)
    expect(!outcome.ok && outcome.issues[0]).toContain('skills/nowhere/SKILL.md')
  })

  test('refuses a frontmatter without a description, naming the file and the key', async () => {
    await put('skills/refund-policy/SKILL.md', '---\nname: refund-policy\n---\n\nBody\n')
    const outcome = await loadAgentSkills(
      [{ name: 'a', skills: ['skills/refund-policy'] }],
      project
    )
    expect(!outcome.ok && outcome.issues[0]).toBe(
      "agent 'a': skills/refund-policy/SKILL.md has no `description` in its frontmatter"
    )
  })

  test('refuses a name outside the Agent Skills format', async () => {
    await put('skills/x/SKILL.md', '---\nname: Quote Review\ndescription: d\n---\n')
    const outcome = await loadAgentSkills([{ name: 'a', skills: ['skills/x'] }], project)
    expect(!outcome.ok && outcome.issues[0]).toContain('kebab-case')
  })

  test('refuses two skills of one agent declaring the same name', async () => {
    await put('skills/one/SKILL.md', QUOTE)
    await put('skills/two/SKILL.md', QUOTE)
    const outcome = await loadAgentSkills(
      [{ name: 'a', skills: ['skills/one', 'skills/two'] }],
      project
    )
    expect(!outcome.ok && outcome.issues.join('\n')).toContain("name 'quote-review'")
  })

  test('refuses an oversized SKILL.md', async () => {
    await put('skills/big/SKILL.md', `${QUOTE}${'x'.repeat(SKILL_FILE_MAX_BYTES)}`)
    const outcome = await loadAgentSkills([{ name: 'a', skills: ['skills/big'] }], project)
    expect(!outcome.ok && outcome.issues[0]).toContain('is over')
  })

  test('refuses a skill directory that a symbolic link leads out of the project', async () => {
    await mkdir(join(base, 'outside'), { recursive: true })
    await writeFile(join(base, 'outside', 'SKILL.md'), QUOTE)
    await mkdir(join(project, 'skills'), { recursive: true })
    await symlink(join(base, 'outside'), join(project, 'skills', 'escape'))
    const outcome = await loadAgentSkills([{ name: 'a', skills: ['skills/escape'] }], project)
    expect(!outcome.ok && outcome.issues[0]).toContain('outside the project directory')
  })

  test('reports every problem of every agent together', async () => {
    const outcome = await loadAgentSkills(
      [
        { name: 'a', skills: ['skills/one'] },
        { name: 'b', skills: ['skills/two'] },
      ],
      project
    )
    expect(!outcome.ok && outcome.issues.length).toBe(2)
  })
})

describe('loadAgentSkills — on demand', () => {
  beforeEach(async () => {
    await put('skills/quote-review/SKILL.md', QUOTE)
    await put('skills/quote-review/references/discount-grid.md', '# Discount grid\n')
    await put('skills/refund-policy/SKILL.md', REFUND)
  })

  const agents = [
    { name: 'quote-agent', skills: ['skills/quote-review'] },
    { name: 'support-agent', skills: ['skills/refund-policy'] },
  ]

  test('loads a skill body and lists its references', async () => {
    const store = await storeOf(agents)
    const skill = await Effect.runPromise(store.load('quote-agent', 'quote-review'))
    expect(skill.body).toContain('at least 35 percent')
    expect(skill.body).not.toContain('description:')
    expect(skill.references).toEqual(['references/discount-grid.md'])
  })

  test('reads an edit made after boot', async () => {
    const store = await storeOf(agents)
    await put('skills/quote-review/SKILL.md', QUOTE.replace('35', '40'))
    const skill = await Effect.runPromise(store.load('quote-agent', 'quote-review'))
    expect(skill.body).toContain('at least 40 percent')
  })

  test('loads a reference by its path inside the skill', async () => {
    const store = await storeOf(agents)
    const text = await Effect.runPromise(
      store.loadReference('quote-agent', 'quote-review', 'references/discount-grid.md')
    )
    expect(text).toBe('# Discount grid\n')
  })

  test("refuses another agent's skill as not one of this agent's skills", async () => {
    const store = await storeOf(agents)
    const error = await failureOf(store.load('quote-agent', 'refund-policy'))
    expect(error.reason).toBe('not-listed')
    expect(error.message).toMatch(/not one of this agent's skills/)
    const viaReference = await failureOf(
      store.loadReference('quote-agent', 'refund-policy', 'SKILL.md')
    )
    expect(viaReference.reason).toBe('not-listed')
  })

  test.each([
    ['a parent segment', '../refund-policy/SKILL.md'],
    ['an absolute path', '/etc/passwd'],
    ['a backslash', 'references\\discount-grid.md'],
  ])('refuses %s as outside the skill', async (_label, path) => {
    const store = await storeOf(agents)
    const error = await failureOf(store.loadReference('quote-agent', 'quote-review', path))
    expect(error.reason).toBe('outside-skill')
    expect(error.message).toMatch(/outside the skill/)
    expect(error.message).not.toContain(project)
  })

  test('refuses a reference that a symbolic link leads out of the skill', async () => {
    await symlink(
      join(project, 'skills/refund-policy/SKILL.md'),
      join(project, 'skills/quote-review/references/leak.md')
    )
    const store = await storeOf(agents)
    const error = await failureOf(
      store.loadReference('quote-agent', 'quote-review', 'references/leak.md')
    )
    expect(error.reason).toBe('outside-skill')
  })

  test('refuses a missing reference and an oversized one', async () => {
    await put('skills/quote-review/references/huge.md', 'x'.repeat(SKILL_REFERENCE_MAX_BYTES + 1))
    const store = await storeOf(agents)
    const missing = await failureOf(store.loadReference('quote-agent', 'quote-review', 'nope.md'))
    expect(missing.reason).toBe('not-found')
    const huge = await failureOf(
      store.loadReference('quote-agent', 'quote-review', 'references/huge.md')
    )
    expect(huge.reason).toBe('too-large')
  })

  test('refuses a reference that is not text', async () => {
    await writeFile(
      join(project, 'skills/quote-review/references/logo.bin'),
      new Uint8Array([0xff, 0xfe, 0xfd])
    )
    const store = await storeOf(agents)
    const error = await failureOf(
      store.loadReference('quote-agent', 'quote-review', 'references/logo.bin')
    )
    expect(error.reason).toBe('unreadable')
  })
})
