/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { LAYER_CHILDREN } from '../../eslint/layout'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  SkillsTreeError,
  collectSkillFiles,
  isSkillsModuleCurrent,
  renderSkillsModule,
  skillsPayloadPaths,
} from './generate-embedded-skills'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const tree = (files: readonly string[]): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-skills-gen-'))
  roots.push(root)
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), '# x\n')
  }
  return root
}

describe('collectSkillFiles', () => {
  test('ships SKILL.md and one-level references, never evals or nested references', () => {
    const root = tree([
      'src/skills/a-skill/SKILL.md',
      'src/skills/a-skill/references/one.md',
      'src/skills/a-skill/references/deep/two.md',
      'src/skills/a-skill/evals/case/prompt.md',
      'src/skills/a-skill/evals/mocks/sovrium/x_config_validate.md',
      'src/skills/b-skill/SKILL.md',
    ])
    expect(collectSkillFiles(root)).toEqual({
      skills: [
        'src/skills/a-skill/references/one.md',
        'src/skills/a-skill/SKILL.md',
        'src/skills/b-skill/SKILL.md',
      ],
      agents: [],
    })
  })

  test('collects a loose `<kebab>.agent.md` into agents, never as a skill', () => {
    const root = tree(['src/skills/a-skill/SKILL.md', 'src/skills/an-editor.agent.md'])
    const collected = collectSkillFiles(root, ['a-skill'])
    expect(collected.agents).toEqual(['src/skills/an-editor.agent.md'])
    expect(collected.skills).toEqual(['src/skills/a-skill/SKILL.md'])
  })

  test('refuses any other loose file under src/skills/', () => {
    const root = tree(['src/skills/a-skill/SKILL.md', 'src/skills/Notes.md'])
    expect(() => collectSkillFiles(root)).toThrow('not an agent file: src/skills/Notes.md')
  })

  test('refuses a non-kebab agent file name', () => {
    const root = tree(['src/skills/a-skill/SKILL.md', 'src/skills/An_Editor.agent.md'])
    expect(() => collectSkillFiles(root)).toThrow(SkillsTreeError)
  })

  test('never ships an `.agent.md` nested inside a skill', () => {
    const root = tree([
      'src/skills/a-skill/SKILL.md',
      'src/skills/a-skill/editor.agent.md',
      'src/skills/a-skill/references/editor.agent.md',
    ])
    const collected = collectSkillFiles(root)
    expect(collected.agents).toEqual([])
    expect(collected.skills).toEqual([
      'src/skills/a-skill/references/editor.agent.md',
      'src/skills/a-skill/SKILL.md',
    ])
  })

  test('refuses a skill directory with no SKILL.md', () => {
    const root = tree(['src/skills/a-skill/SKILL.md', 'src/skills/b-skill/references/one.md'])
    expect(() => collectSkillFiles(root)).toThrow(SkillsTreeError)
    expect(() => collectSkillFiles(root)).toThrow('b-skill')
  })

  test('refuses a non-kebab skill directory', () => {
    expect(() => collectSkillFiles(tree(['src/skills/A_Skill/SKILL.md']))).toThrow('kebab-case')
  })

  test('refuses a missing tree rather than shipping nothing', () => {
    expect(() => collectSkillFiles(tree(['src/docs/x.md']))).toThrow('does not exist')
  })

  test('given the declared list, refuses a difference in either direction', () => {
    const root = tree(['src/skills/a-skill/SKILL.md', 'src/skills/stray/SKILL.md'])
    expect(() => collectSkillFiles(root, ['a-skill', 'b-skill'])).toThrow(
      'undeclared: stray; declared but absent: b-skill'
    )
  })
})

describe('renderSkillsModule', () => {
  test('groups files under their skill, keyed by the path inside it', () => {
    const rendered = renderSkillsModule({
      skills: [
        'src/skills/a-skill/references/one.md',
        'src/skills/a-skill/SKILL.md',
        'src/skills/b-skill/SKILL.md',
      ],
      agents: ['src/skills/an-editor.agent.md'],
    })
    expect(rendered).toContain(
      'export const EMBEDDED_SKILLS = {\n  "a-skill": {\n    "references/one.md": _s0,\n    "SKILL.md": _s1,\n  },\n  "b-skill": {\n    "SKILL.md": _s2,\n  },\n}\n'
    )
    // One import list, one prefix: build-binary counts and presence-checks `_s` imports.
    expect(rendered).toContain(
      "import _s3 from '../../../src/skills/an-editor.agent.md' with { type: 'file' }"
    )
    expect(rendered).toContain('export const EMBEDDED_AGENT_FILES = {\n  "an-editor": _s3,\n}\n')
    // Nothing inlined: the prose never enters a .ts file the CSS harvest reads.
    expect(rendered).not.toContain('# x')
  })
})

describe('the real tree', () => {
  test('matches the layout manifest in both directions', () => {
    // The generator cannot import eslint/ (a build does not read the lint configuration), so the
    // declared-list check is held here, where the test is never mirrored as
    // an entry point.
    const declared = LAYER_CHILDREN['skills'] ?? []
    const skills = [
      ...new Set(collectSkillFiles(REPO_ROOT, declared).skills.map((p) => p.split('/')[2])),
    ]
    expect(skills.toSorted()).toEqual([...declared].toSorted())
  })

  test('ships the config-editor agent file, and no skill is named after it', () => {
    const { agents, skills } = collectSkillFiles(REPO_ROOT)
    expect(agents).toEqual(['src/skills/sovrium-config-editor.agent.md'])
    expect(skills.some((path) => path.split('/')[2] === 'sovrium-config-editor')).toBe(false)
  })

  test('the committed module is the one the tree renders', () => {
    const committed = readFileSync(skillsPayloadPaths(REPO_ROOT).manifest, 'utf8')
    expect(committed).toBe(renderSkillsModule(collectSkillFiles(REPO_ROOT)))
  })
})

/** LF -> CRLF on every bare LF, as a `core.autocrlf=true` checkout writes it. */
const crlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')

describe('the --check comparison on a Windows (CRLF) checkout', () => {
  const paths = ['src/skills/a/SKILL.md', 'src/skills/a/references/x.md']
  const rendered = renderSkillsModule({ skills: paths, agents: [] })
  test('a CRLF committed module is current against its LF rendering', () => {
    expect(isSkillsModuleCurrent(crlf(rendered), rendered)).toBe(true)
  })

  test('an added file still fails', () => {
    const moved = renderSkillsModule({
      skills: [...paths, 'src/skills/a/references/y.md'],
      agents: [],
    })
    expect(isSkillsModuleCurrent(crlf(rendered), moved)).toBe(false)
  })
})
