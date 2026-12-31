/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { sha256Of } from './skills-agent-file'
import {
  applyPlan,
  blockingFindings,
  findingRow,
  planTarget,
  type SkillsCatalogue,
} from './skills-files'
import { writeSkillsForScaffold } from './skills-scaffold'

/** A two-file catalogue, enough to exercise every path the planner touches. */
const CATALOGUE: SkillsCatalogue = {
  version: '9.9.9',
  files: [
    { path: 'demo-skill/SKILL.md', content: 'skill\n', sha256: 'a' },
    { path: 'demo-skill/references/notes.md', content: 'notes\n', sha256: 'b' },
  ],
  skills: [{ name: 'demo-skill', description: 'Use when testing.' }],
  agents: [{ path: 'demo-agent.md', content: 'agent\n', sha256: sha256Of('agent\n') }],
}

const cleanup: string[] = []

const tempDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}`))
  cleanup.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })))
})

const symlinkRows = async (project: string, force = false): Promise<readonly string[]> =>
  blockingFindings(await planTarget(CATALOGUE, { projectDir: project, target: 'claude', force }))
    .filter(({ state }) => state === 'symlink')
    .map(({ path }) => path)

describe('planTarget — symlinks', () => {
  test('a dangling link at a skill file blocks, even with --force', async () => {
    const project = await tempDir('skills-files-')
    const outside = await tempDir('skills-outside-')
    await mkdir(join(project, '.claude', 'skills', 'demo-skill'), { recursive: true })
    await symlink(
      join(outside, 'x.md'),
      join(project, '.claude', 'skills', 'demo-skill', 'SKILL.md')
    )

    expect(await symlinkRows(project, true)).toEqual(['demo-skill/SKILL.md'])
  })

  test('a linked skill directory and a linked manifest are both named', async () => {
    const project = await tempDir('skills-files-')
    const outside = await tempDir('skills-outside-')
    await mkdir(join(project, '.claude', 'skills'), { recursive: true })
    await symlink(outside, join(project, '.claude', 'skills', 'demo-skill'))
    await symlink(
      join(outside, 'm.json'),
      join(project, '.claude', 'skills', '.sovrium-skills.json')
    )

    expect(await symlinkRows(project)).toEqual(['.sovrium-skills.json', 'demo-skill/'])
  })

  test('a link below references/ is found without following it', async () => {
    const project = await tempDir('skills-files-')
    const outside = await tempDir('skills-outside-')
    const references = join(project, '.claude', 'skills', 'demo-skill', 'references')
    await mkdir(references, { recursive: true })
    await symlink(join(outside, 'n.md'), join(references, 'notes.md'))

    expect(await symlinkRows(project)).toEqual(['demo-skill/references/notes.md'])
  })

  test('a skills root linked inside the project is honoured, outside it is refused', async () => {
    const project = await tempDir('skills-files-')
    const outside = await tempDir('skills-outside-')
    await mkdir(join(project, '.agents', 'skills'), { recursive: true })
    await mkdir(join(project, '.claude'), { recursive: true })
    await symlink(join(project, '.agents', 'skills'), join(project, '.claude', 'skills'))
    expect(await symlinkRows(project)).toEqual([])

    const escaping = await tempDir('skills-files-')
    await mkdir(join(escaping, '.claude'), { recursive: true })
    await symlink(outside, join(escaping, '.claude', 'skills'))
    expect(await symlinkRows(escaping)).toEqual([''])
  })

  test('the foreign-skill check never reads through a linked folder', async () => {
    const project = await tempDir('skills-files-')
    const outside = await tempDir('skills-outside-')
    await writeFile(join(outside, 'private.md'), 'not a skill file\n')
    const skill = join(project, '.claude', 'skills', 'demo-skill')
    await mkdir(skill, { recursive: true })
    await symlink(outside, join(skill, 'extra'))

    const plan = await planTarget(CATALOGUE, {
      projectDir: project,
      target: 'claude',
      force: false,
    })
    const rows = plan.findings.map(({ state, path }) => `${state} ${path}`)
    expect(rows).toContain('symlink demo-skill/extra')
    expect(rows).not.toContain('foreign demo-skill/')
  })

  test('plain files and directories raise no symlink finding', async () => {
    const project = await tempDir('skills-files-')
    await mkdir(join(project, '.claude', 'skills', 'demo-skill'), { recursive: true })
    await writeFile(join(project, '.claude', 'skills', 'demo-skill', 'SKILL.md'), 'mine\n')

    expect(await symlinkRows(project)).toEqual([])
  })
})

// `writeSkillsForScaffold` loads the real catalogue, whose version comes from
// `getBuildStamp()`: up to three synchronous git spawns (5 s cap each) on the
// first call in the process, plus the whole embedded payload written to disk.
// Under load that outlasts Bun's 5 s default; the budget below is git's caps
// plus the writes. Every test calling it carries the budget, since whichever
// runs first (a name filter can reorder them) pays the uncached git work.
const SCAFFOLD_TIMEOUT_MS = 30_000

describe('writeSkillsForScaffold — symlinks', () => {
  test(
    'skips a skill whose directory is a dangling link and writes the others',
    async () => {
      const project = await tempDir('skills-init-')
      const outside = await tempDir('skills-outside-')
      const skills = join(project, '.claude', 'skills')
      await mkdir(skills, { recursive: true })
      await symlink(join(outside, 'missing'), join(skills, 'sovrium-app'))

      const created = await writeSkillsForScaffold(project)

      expect(created).toHaveLength(3)
      expect(created[1]).toBe(join(project, '.claude', 'agents', 'sovrium-config-editor.md'))
      expect(created[2]).toContain(join(project, '.agents', 'skills'))
      expect(lstatSync(join(skills, 'sovrium-app')).isSymbolicLink()).toBe(true)
      expect(existsSync(join(outside, 'missing'))).toBe(false)
      expect(existsSync(join(skills, 'sovrium-data-model', 'SKILL.md'))).toBe(true)
    },
    SCAFFOLD_TIMEOUT_MS
  )

  test(
    'writes nothing through a skills root that leads outside the project, and still the other folder',
    async () => {
      const project = await tempDir('skills-init-')
      const outside = await tempDir('skills-outside-')
      await mkdir(join(project, '.claude'), { recursive: true })
      await symlink(outside, join(project, '.claude', 'skills'))

      const created = await writeSkillsForScaffold(project)
      expect(created).toHaveLength(1)
      expect(created[0]).toContain(join(project, '.agents', 'skills'))
      expect(readdirSync(outside)).toEqual([])
    },
    SCAFFOLD_TIMEOUT_MS
  )
})

const agentPath = (project: string): string => join(project, '.claude', 'agents', 'demo-agent.md')
const plan = async (project: string, target: 'claude' | 'agents' = 'claude', force = false) =>
  planTarget(CATALOGUE, { projectDir: project, target, force })

const rows = async (project: string): Promise<readonly string[]> => {
  const planned = await plan(project)
  return planned.findings.map((finding) => findingRow(planned, finding))
}

describe('the agent file', () => {
  test('the claude target writes it and records it under agents', async () => {
    const project = await tempDir('skills-agent-')
    const planned = await plan(project)
    expect(planned.agentWrites.map(({ path }) => path)).toEqual(['demo-agent.md'])
    expect(await rows(project)).toContain('missing  .claude/agents/demo-agent.md')

    await applyPlan(planned)
    expect(readFileSync(agentPath(project), 'utf-8')).toBe('agent\n')
    const manifest = JSON.parse(
      await readFile(join(project, '.claude', 'skills', '.sovrium-skills.json'), 'utf-8')
    ) as { schemaVersion: number; agents: unknown }
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.agents).toEqual([{ path: 'demo-agent.md', sha256: sha256Of('agent\n') }])
    expect((await plan(project)).findings.filter(({ path }) => path === 'demo-agent.md')).toEqual(
      []
    )
  })

  test('the agents target plans no agent file and records no agents list', async () => {
    const project = await tempDir('skills-agent-')
    const planned = await plan(project, 'agents')
    expect(planned.agentWrites).toEqual([])
    expect(planned.findings.some(({ label }) => label !== undefined)).toBe(false)
    expect(Object.keys(JSON.parse(planned.manifestText))).not.toContain('agents')
  })

  test('edited is kept unless forced, an unrecorded file is foreign even with --force', async () => {
    const project = await tempDir('skills-agent-')
    await applyPlan(await plan(project))
    const recorded = await readFile(
      join(project, '.claude', 'skills', '.sovrium-skills.json'),
      'utf-8'
    )
    await writeFile(agentPath(project), 'edited\n')
    expect(await rows(project)).toContain('edited   .claude/agents/demo-agent.md')
    const kept = await plan(project)
    expect(blockingFindings(kept)).toEqual([])
    expect(kept.agentWrites).toEqual([])
    expect(kept.keptEdited).toContain('.claude/agents/demo-agent.md')
    expect(kept.manifestText).toBe(recorded)
    const forced = await plan(project, 'claude', true)
    expect(forced.keptEdited).not.toContain('.claude/agents/demo-agent.md')
    expect(forced.agentWrites.map(({ path }) => path)).toEqual(['demo-agent.md'])

    const foreign = await tempDir('skills-agent-')
    await mkdir(join(foreign, '.claude', 'agents'), { recursive: true })
    await writeFile(agentPath(foreign), 'theirs\n')
    const refused = await plan(foreign, 'claude', true)
    expect(blockingFindings(refused).map(({ label }) => label)).toEqual([
      '.claude/agents/demo-agent.md',
    ])
    expect(refused.agentWrites).toEqual([])
  })

  test('a recorded agent file this version no longer ships is removed when unedited', async () => {
    const project = await tempDir('skills-agent-')
    await applyPlan(await plan(project))
    const manifestPath = join(project, '.claude', 'skills', '.sovrium-skills.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as {
      agents: readonly unknown[]
    }
    const retired = join(project, '.claude', 'agents', 'old-agent.md')
    await writeFile(retired, 'old\n')
    await writeFile(
      manifestPath,
      JSON.stringify({
        ...manifest,
        agents: [...manifest.agents, { path: 'old-agent.md', sha256: sha256Of('old\n') }],
      })
    )
    const planned = await plan(project)
    expect(planned.agentRemovals).toEqual(['old-agent.md'])
    expect(await rows(project)).toContain('retired  .claude/agents/old-agent.md')
    await applyPlan(planned)
    expect(existsSync(retired)).toBe(false)
    expect(existsSync(agentPath(project))).toBe(true)
  })

  test('a linked .claude/agents refuses the run, --force included', async () => {
    const project = await tempDir('skills-agent-')
    const outside = await tempDir('skills-outside-')
    await mkdir(join(project, '.claude'), { recursive: true })
    await symlink(outside, join(project, '.claude', 'agents'))
    expect(blockingFindings(await plan(project, 'claude', true))).toContainEqual({
      state: 'symlink',
      path: '',
      label: '.claude/agents/',
    })
    expect(blockingFindings(await plan(project, 'agents', true))).toEqual([])
  })
})

describe('writeSkillsForScaffold — one folder under two names', () => {
  test(
    'writes a .claude/skills linked to .agents/skills once, under one record',
    async () => {
      const project = await tempDir('skills-init-')
      await mkdir(join(project, '.agents', 'skills'), { recursive: true })
      await mkdir(join(project, '.claude'), { recursive: true })
      await symlink(join(project, '.agents', 'skills'), join(project, '.claude', 'skills'))

      const created = await writeSkillsForScaffold(project)

      expect(created).toHaveLength(2)
      const shared = join(project, '.agents', 'skills')
      expect(existsSync(join(shared, 'sovrium-app', 'SKILL.md'))).toBe(true)
      expect(readdirSync(shared).filter((name) => name.startsWith('.sovrium-skills'))).toEqual([
        '.sovrium-skills.json',
      ])
    },
    SCAFFOLD_TIMEOUT_MS
  )
})

describe('writeSkillsForScaffold — the agent file', () => {
  test(
    'keeps an existing agent file byte for byte, and records nothing for it',
    async () => {
      const project = await tempDir('skills-init-')
      const agents = join(project, '.claude', 'agents')
      await mkdir(agents, { recursive: true })
      await writeFile(join(agents, 'sovrium-config-editor.md'), 'ours\n')

      const created = await writeSkillsForScaffold(project)

      // one entry per skills folder, and no agent file
      expect(created).toHaveLength(2)
      expect(readFileSync(join(agents, 'sovrium-config-editor.md'), 'utf-8')).toBe('ours\n')
      const manifest = JSON.parse(
        await readFile(join(project, '.claude', 'skills', '.sovrium-skills.json'), 'utf-8')
      ) as { agents: readonly unknown[] }
      expect(manifest.agents).toEqual([])
    },
    SCAFFOLD_TIMEOUT_MS
  )

  test(
    'skips a linked .claude/agents and still writes the skills',
    async () => {
      const project = await tempDir('skills-init-')
      const outside = await tempDir('skills-outside-')
      await mkdir(join(project, '.claude'), { recursive: true })
      await symlink(outside, join(project, '.claude', 'agents'))

      expect(await writeSkillsForScaffold(project)).toHaveLength(2)
      expect(readdirSync(outside)).toEqual([])
      expect(existsSync(join(project, '.claude', 'skills', 'sovrium-app', 'SKILL.md'))).toBe(true)
    },
    SCAFFOLD_TIMEOUT_MS
  )
})
