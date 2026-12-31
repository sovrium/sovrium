#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Agent Files — an agent's frontmatter names things that exist.
 *
 * Claude Code reads `.claude/agents/*.md` and says nothing about a wrong name:
 * an agent whose `name:` is not its file's is reached under a name no document
 * uses, a skill that does not exist is not preloaded, and neither is a
 * `disable-model-invocation` one (harness-context §1, F9). Three rules:
 *
 *   1. `name:` is the file name without `.md`;
 *   2. every entry of `skills:` is a folder of `.claude/skills/` with a `SKILL.md`,
 *      listed once, and one a model may start;
 *   3. an agent with `skills:` or an explicit `tools:` lists each tool once.
 *
 * Tool NAMES are not checked: the tree holds no closed list of them (Claude
 * Code's own set moves with its version, an MCP server's with the server).
 *
 * Enforcing, no baseline. Invoked by:
 *   - `bun run scripts/drift/check-agent-files.ts`
 *   - `check-drift.ts` (skip with `--skip-agent-files`)
 *
 * Exit codes: 0 every name resolves, 1 one does not.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { splitSource } from '../lib/agent-instructions/transform'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { invocationOf } from '../lib/drift/skill-registry'
import { REPO_ROOT } from '../lib/drift/walk'
import type { Canary } from '../lib/drift/canaries'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-agent-files'
const MIN_AGENTS = 5
const MIN_SKILLS = 15

export interface AgentFile {
  /** The file name without `.md`. */
  readonly file: string
  readonly data: Readonly<Record<string, unknown>>
}

/** Skill name → whether a model may start it (`false` for a user-only skill). */
export type SkillIndex = ReadonlyMap<string, boolean>

/** A YAML list or a comma-separated string, as both `tools:` and `skills:` accept. Pure. */
export const listOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',') : [])
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)

const repeated = (names: readonly string[]): readonly string[] => [
  ...new Set(names.filter((name, index) => names.indexOf(name) !== index)),
]

/** What is wrong in one agent's frontmatter, one line each. Pure. */
export const agentFindings = (agent: AgentFile, skills: SkillIndex): readonly string[] => {
  const at = `.claude/agents/${agent.file}.md`
  const preloaded = listOf(agent.data['skills'])
  return [
    ...(agent.data['name'] === agent.file
      ? []
      : [
          `${at}: \`name: ${String(agent.data['name'])}\` is not its file name; make the two equal.`,
        ]),
    ...preloaded.flatMap((name) => {
      const startable = skills.get(name)
      if (startable === undefined)
        return [`${at}: \`skills:\` names \`${name}\`, which .claude/skills/ does not hold.`]
      return startable
        ? []
        : [`${at}: \`skills:\` names \`${name}\`, a user-only skill, which is never preloaded.`]
    }),
    ...repeated(preloaded).map((name) => `${at}: \`skills:\` lists \`${name}\` twice.`),
    ...repeated(listOf(agent.data['tools'])).map(
      (name) => `${at}: \`tools:\` lists \`${name}\` twice.`
    ),
  ]
}

const PROBE_SKILLS: SkillIndex = new Map([
  ['real', true],
  ['typed-only', false],
])
const probe = (data: Record<string, unknown>): AgentFile => ({ file: 'probe', data })

const CANARIES: readonly Canary<AgentFile>[] = [
  {
    name: 'a sound agent',
    input: probe({ name: 'probe', tools: 'Read, Bash', skills: ['real'] }),
    expect: 'silent',
    why: 'every agent would be reported.',
  },
  {
    name: 'a name that is not the file',
    input: probe({ name: 'other' }),
    expect: 'flag',
    why: 'a renamed agent keeps its old name and no route reaches it.',
  },
  {
    name: 'a skill that does not exist',
    input: probe({ name: 'probe', skills: ['gone'] }),
    expect: 'flag',
    why: 'a renamed skill silently stops being preloaded.',
  },
  {
    name: 'a user-only skill',
    input: probe({ name: 'probe', skills: ['typed-only'] }),
    expect: 'flag',
    why: 'a preload Claude Code ignores reads as working.',
  },
  {
    name: 'a repeated tool',
    input: probe({ name: 'probe', tools: 'Read, Read' }),
    expect: 'flag',
    why: '`tools:` is no longer read.',
  },
]

const readSkills = (root: string): SkillIndex =>
  new Map(
    readdirSync(join(root, '.claude/skills'))
      .map((name) => [name, join(root, '.claude/skills', name, 'SKILL.md')] as const)
      .filter(([, path]) => existsSync(path))
      .map(([name, path]) => {
        const { data } = splitSource(path, readFileSync(path, 'utf8'))
        return [name, invocationOf(data) !== 'user only'] as const
      })
  )

export const runAgentFiles = (root: string = REPO_ROOT): DriftOutcome => {
  runCanaries(CHECK, CANARIES, (agent) => agentFindings(agent, PROBE_SKILLS).length > 0)
  const skills = readSkills(root)
  const agents = readdirSync(join(root, '.claude/agents'))
    .filter((file) => file.endsWith('.md'))
    .map((file): AgentFile => {
      const path = join(root, '.claude/agents', file)
      return {
        file: file.replace(/\.md$/, ''),
        data: splitSource(path, readFileSync(path, 'utf8')).data,
      }
    })
  const why = 'The folder was not read, so "every name resolves" would mean "none was looked at".'
  assertFloors([
    { check: CHECK, name: 'agent file(s)', actual: agents.length, min: MIN_AGENTS, why },
    { check: CHECK, name: 'skill(s)', actual: skills.size, min: MIN_SKILLS, why },
  ])
  const findings = agents.flatMap((agent) => agentFindings(agent, skills))
  censusLine('agent-files', [
    `${agents.length} agent file(s) against ${skills.size} skill(s)`,
    canaryCensus(CANARIES),
    'not covered: whether a tool name exists, and what the prompts say',
  ])
  return {
    ok: findings.length === 0,
    report:
      findings.length === 0
        ? `Every name in ${agents.length} agent file(s) resolves.`
        : [`${findings.length} name(s) in the agent files resolve to nothing.`, ...findings]
            .map((line, index) => (index === 0 ? line : `  ${line}`))
            .join('\n'),
  }
}

const main = (): number => {
  const outcome = runAgentFiles()
  if (outcome.ok) console.log(outcome.report)
  else printStderr(outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) process.exit(main())
