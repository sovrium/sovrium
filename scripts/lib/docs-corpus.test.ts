/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { collectSkillsCorpus, isManualPath, isPublicProsePath, isSkillPath } from './docs-corpus'

describe('isSkillPath', () => {
  test.each([
    ['src/skills/sovrium-app/SKILL.md', true],
    ['src/skills/sovrium-app/references/workflow.md', true],
    ['src/skills/sovrium-data-model/references/field-types.generated.md', true],
    // evals are internal fixtures, never shipped
    ['src/skills/sovrium-app/evals/evals.md', false],
    ['src/skills/sovrium-app/evals/mocks/playwright/browser_snapshot.md', false],
    // references are exactly one level deep
    ['src/skills/sovrium-app/references/nested/deep.md', false],
    // the entry file is named by the format, exactly
    ['src/skills/sovrium-app/Skill.md', false],
    ['src/skills/sovrium-app/skill.md', false],
    // a skill directory is kebab-case
    ['src/skills/Sovrium_App/SKILL.md', false],
    // nothing else under the tree, and nothing outside it
    ['src/skills/sovrium-app/notes.md', false],
    ['src/skills/SKILL.md', false],
    ['src/docs/SKILL.md', false],
    ['src/skills/sovrium-app/references/workflow.ts', false],
    // the loose agent files directly under the tree are public prose too
    ['src/skills/sovrium-config-editor.agent.md', true],
    ['src/skills/Sovrium_Editor.agent.md', false],
    ['src/skills/sovrium-app/editor.agent.md', false],
    ['src/skills/sovrium-config-editor.md', false],
    ['src/docs/sovrium-config-editor.agent.md', false],
  ])('%s → %p', (path, expected) => {
    expect(isSkillPath(path)).toBe(expected)
  })
})

describe('isPublicProsePath', () => {
  test('is the manual plus the skills, and nothing else', () => {
    expect(isPublicProsePath('src/cli/commands/start.docs.md')).toBe(true)
    expect(isPublicProsePath('src/docs/guides/first-app.md')).toBe(true)
    expect(isPublicProsePath('src/skills/sovrium-pages/SKILL.md')).toBe(true)
    expect(isPublicProsePath('src/skills/sovrium-pages/evals/evals.json')).toBe(false)
    expect(isPublicProsePath('src/admin/NOTES.md')).toBe(false)
  })

  test('does not widen the manual: a skill is not a manual page', () => {
    expect(isManualPath('src/skills/sovrium-app/SKILL.md')).toBe(false)
    expect(isManualPath('src/skills/sovrium-app/references/workflow.md')).toBe(false)
  })
})

describe('collectSkillsCorpus', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })
  const tree = (files: readonly string[]): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-skills-corpus-'))
    roots.push(root)
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), '# x\n')
    }
    return root
  }

  test('an absent tree is an empty corpus', () => {
    expect(collectSkillsCorpus(tree(['src/docs/a.md']))).toEqual([])
  })

  test('keeps entries and one-level references, drops evals and strays, sorted by localeCompare', () => {
    const root = tree([
      'src/skills/b-skill/SKILL.md',
      'src/skills/a-skill/references/z.md',
      'src/skills/a-skill/SKILL.md',
      'src/skills/a-skill/evals/evals.md',
      'src/skills/a-skill/references/deep/y.md',
      'src/skills/a-skill/notes.md',
    ])
    expect(collectSkillsCorpus(root)).toEqual([
      'src/skills/a-skill/references/z.md',
      'src/skills/a-skill/SKILL.md',
      'src/skills/b-skill/SKILL.md',
    ])
  })
})
