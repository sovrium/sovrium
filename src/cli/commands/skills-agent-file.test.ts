/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  AGENT_OWNED_PATH,
  AGENT_SEGMENTS,
  agentDirFor,
  agentSymlinkFindings,
  agentWritesForScaffold,
  loadAgentCatalogue,
  parseManifest,
  renderManifest,
  sha256Of,
} from './skills-agent-file'

const cleanup: string[] = []

const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-skills-agent-'))
  cleanup.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })))
})

const AGENT = { path: 'demo-agent.md', content: 'agent\n', sha256: sha256Of('agent\n') }

describe('agentDirFor', () => {
  test('is the agents directory beside the skills directory', () => {
    expect(AGENT_SEGMENTS).toEqual(['.claude', 'agents'])
    expect(agentDirFor(join('/p', '.claude', 'skills'))).toBe(join('/p', '.claude', 'agents'))
  })
})

describe('AGENT_OWNED_PATH', () => {
  test.each([
    ['sovrium-config-editor.md', true],
    ['editor.md', true],
    ['../outside.md', false],
    ['nested/editor.md', false],
    ['Editor.md', false],
    ['editor.txt', false],
    ['', false],
  ])('%p → %p', (path, owned) => {
    expect(AGENT_OWNED_PATH.test(path)).toBe(owned)
  })
})

describe('parseManifest', () => {
  test('a manifest written before the agents list parses with no agent entries', () => {
    const text = JSON.stringify({
      format: 'sovrium-skills',
      schemaVersion: 1,
      files: [{ path: 'demo-skill/SKILL.md', sha256: 'a' }],
    })
    const manifest = parseManifest('/p', text)
    expect([...(manifest?.files ?? [])]).toEqual([['demo-skill/SKILL.md', 'a']])
    expect(manifest?.agents.size).toBe(0)
  })

  test('agent entries outside one kebab file name are ignored, never acted on', () => {
    const text = JSON.stringify({
      format: 'sovrium-skills',
      files: [],
      agents: [
        { path: 'editor.md', sha256: 'x' },
        { path: '../../escape.md', sha256: 'y' },
        { path: 'nested/editor.md', sha256: 'z' },
        { path: 'no-digest.md' },
      ],
    })
    expect([...(parseManifest('/p', text)?.agents ?? [])]).toEqual([['editor.md', 'x']])
  })

  test('no manifest is undefined, an unreadable one throws', () => {
    expect(parseManifest('/p', undefined)).toBeUndefined()
    expect(() => parseManifest('/p', '{"format":"other"}')).toThrow(/not a Sovrium skills/)
  })
})

describe('renderManifest', () => {
  test('writes agents only when given, sorted, at schemaVersion 1', () => {
    const withAgents = JSON.parse(
      renderManifest('1.0.0', 'claude', [], [AGENT, { ...AGENT, path: 'a-agent.md' }])
    ) as { schemaVersion: number; agents: readonly { path: string }[] }
    expect(withAgents.schemaVersion).toBe(1)
    expect(withAgents.agents.map(({ path }) => path)).toEqual(['a-agent.md', 'demo-agent.md'])
    expect(Object.keys(JSON.parse(renderManifest('1.0.0', 'agents', [])))).not.toContain('agents')
  })
})

describe('agentSymlinkFindings', () => {
  test('a linked agents directory is one finding, labelled under .claude/agents', async () => {
    const project = await tempDir()
    const outside = await tempDir()
    await mkdir(join(project, '.claude'), { recursive: true })
    await symlink(outside, join(project, '.claude', 'agents'))
    expect(await agentSymlinkFindings(join(project, '.claude', 'agents'), [AGENT.path])).toEqual([
      { path: '', label: '.claude/agents/' },
    ])
  })

  test('a linked agent file is named; a plain one is not', async () => {
    const dir = join(await tempDir(), '.claude', 'agents')
    await mkdir(dir, { recursive: true })
    await symlink('/nowhere', join(dir, AGENT.path))
    await writeFile(join(dir, 'plain.md'), 'plain\n')
    expect(await agentSymlinkFindings(dir, [AGENT.path, 'plain.md'])).toEqual([
      { path: AGENT.path, label: `.claude/agents/${AGENT.path}` },
    ])
  })
})

describe('agentWritesForScaffold', () => {
  test('adds a missing file, keeps an existing one, and writes nothing through a link', async () => {
    const project = await tempDir()
    const dir = join(project, '.claude', 'agents')
    expect(await agentWritesForScaffold(dir, [AGENT])).toEqual([AGENT])

    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, AGENT.path), 'mine\n')
    expect(await agentWritesForScaffold(dir, [AGENT])).toEqual([])

    const linked = await tempDir()
    await mkdir(join(linked, '.claude'), { recursive: true })
    await symlink(await tempDir(), join(linked, '.claude', 'agents'))
    expect(await agentWritesForScaffold(join(linked, '.claude', 'agents'), [AGENT])).toEqual([])
  })
})

describe('loadAgentCatalogue', () => {
  test('ships the config editor agent with its source bytes, never stamped', async () => {
    const agents = await loadAgentCatalogue()
    const source = readFileSync(
      join(import.meta.dir, '..', '..', 'skills', 'sovrium-config-editor.agent.md'),
      'utf-8'
    )
    expect(agents.map(({ path }) => path)).toEqual(['sovrium-config-editor.md'])
    expect(agents[0]?.content).toBe(source)
    expect(agents[0]?.sha256).toBe(sha256Of(source))
  })
})
