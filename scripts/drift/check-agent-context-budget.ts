/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Agent Context Budget: what the binary hands an END USER's AI to read before
 * it can make one change to their app, held against
 * `scripts/baselines/agent-context-budget.json`.
 *
 * The sibling of `check-instruction-budget.ts`, pointed the other way: that
 * gate measures this repository's own instructions to Claude Code; this one
 * measures what Sovrium SHIPS to any AI client, a weak local model included
 * (ADR-092 D4: the weakest supported model is the design target). Measured, in
 * UTF-8 bytes, because a byte is what a context window is filled with:
 *
 *   - `brief.<slug>`         the PORTABLE brief `sovrium init --template <slug>`
 *                            scaffolds, and `brief.default` for a plain `init`:
 *                            the file every AI client reads first. That is
 *                            `AGENTS.md` (portable init, DEC-1876), with `CLAUDE.md` reduced to a pointer
 *                            whose first line is `@AGENTS.md`, and
 *                            {@link scaffoldBriefFiles} renders both through
 *                            init's own pure renderers (`generateAgentsMd`,
 *                            `generateClaudePointer`). {@link portableBrief}
 *                            still reads a lone `CLAUDE.md` as the brief, for
 *                            the canaries and any future producer without one.
 *   - `pointer.<slug>`       that pointer `CLAUDE.md` (Claude Code loads it and
 *                            the file it imports).
 *   - `mcp.brief.max`        the stdio MCP's `project-brief` prompt composed
 *                            through `composeProjectBrief` from the largest
 *                            scaffold, under the file names it really reads
 *                            (`PROJECT_BRIEF_FILES`): a portable brief the MCP
 *                            does not read is printed as a gap.
 *   - `skill.<name>`         each shipped `src/skills/<name>/SKILL.md`.
 *   - `agent.config-editor`  `src/skills/sovrium-config-editor.agent.md`.
 *   - `mcp.toolsList.read` / `mcp.toolsList.write`  the serialised `tools/list`
 *                            of the stdio config MCP, write tools off and on.
 *   - `mcp.promptsList`      the serialised `prompts/list` (one row per skill).
 *   - `perChange.fixed`      the largest brief + the largest pointer + the core
 *                            skill (`sovrium-app`) + the write-enabled tool
 *                            list: the fixed cost of one change before any
 *                            retrieval.
 *
 * A tripwire keeps the retarget honest: once the story row
 * {@link PORTABLE_INIT_CRITERION} is shipped (✅) and no scaffold brief comes
 * from `AGENTS.md`, the check THROWS, because it would be measuring a file the
 * product no longer hands first.
 *
 * REPORT-ONLY: the targets in the baseline are the stated goal (brief 2 KB, a
 * skill 4 KB, the tool list 4 KB), not ceilings, because the skills are above
 * them. It still FAILS on a broken instrument: an unreadable source or baseline,
 * a floor (too few templates, skills or tools read) or a flipped canary. The
 * contract is the `Agent Context Budget` paragraph of
 * `docs/architecture/quality-gates.md`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import {
  asServedConfigTools,
  compileConfigTools,
} from '@/application/use-cases/config/config-mcp-tools'
import { generateAgentsMd, generateClaudePointer } from '@/cli/commands/init/portable-notes'
import {
  TEMPLATE_MANIFEST_FILE,
  decodeTemplateManifest,
} from '@/cli/commands/init/template-manifest'
import { PROJECT_BRIEF_FILES, composeProjectBrief } from '@/cli/commands/mcp-project-brief'
import { parseSkillFrontmatter } from '@/domain/kernel/markdown/skill-frontmatter'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { baselineUpdateRequested, readBaseline, writeBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-agent-context-budget'
export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'agent-context-budget.json')
const UPDATE_COMMAND = 'bun run scripts/drift/check-agent-context-budget.ts --update-baseline'

/** The skill every change loads (ADR-092: the conversation contract lives there). */
export const CORE_SKILL = 'sovrium-app'
const AGENT_FILE = 'sovrium-config-editor.agent.md'
/** The app name the tool list is compiled under; real names are rarely shorter. */
const SAMPLE_APP = 'app'
/** The config file every scaffold writes (all templates ship `app.yaml`; `init`'s default too). */
const CONFIG_FILE = 'app.yaml'

// =============================================================================
// Baseline
// =============================================================================

/** The brief file portable init makes the source (DEC-1876). */
export const PORTABLE_BRIEF_FILE = 'AGENTS.md'
/** The file Claude Code reads, a pointer to {@link PORTABLE_BRIEF_FILE} once portable. */
export const CLAUDE_BRIEF_FILE = 'CLAUDE.md'
/** The story row whose shipping makes `AGENTS.md` the only acceptable brief source. */
export const PORTABLE_INIT_CRITERION = 'CLI-COMMANDS-INIT-033'
const PORTABLE_INIT_STORY = join(
  'docs',
  'user-stories',
  'as-developer',
  'cli',
  'commands',
  'init.md'
)

/** Each measured subject belongs to one family, and each family has one target. */
export const FAMILIES = [
  'brief',
  'pointer',
  'skill',
  'agent',
  'toolsList',
  'promptsList',
  'perChange',
] as const
export type Family = (typeof FAMILIES)[number]

const Baseline = Schema.Struct({
  $comment: Schema.String,
  targets: Schema.Struct({
    brief: Schema.Finite,
    pointer: Schema.Finite,
    skill: Schema.Finite,
    agent: Schema.Finite,
    toolsList: Schema.Finite,
    promptsList: Schema.Finite,
    perChange: Schema.Finite,
  }),
  frozen: Schema.Struct({
    date: Schema.String,
    bytes: Schema.Record(Schema.String, Schema.Finite),
  }),
})
export type Baseline = typeof Baseline.Type

const BASELINE_COMMENT =
  "Agent Context Budget (scripts/drift/check-agent-context-budget.ts), REPORT-ONLY. UTF-8 bytes of what the binary hands an end user's AI: the scaffolded portable brief (AGENTS.md) and its CLAUDE.md pointer, each shipped SKILL.md, the config-editor agent, the stdio MCP tools/list and prompts/list, and the fixed per-change sum. targets = the stated goal (ADR-092 D4), not ceilings yet; frozen = the sizes measured on the date shown, refrozen with --update-baseline. Tokens are not measured: bytes / 4 is printed as an estimate only."

// =============================================================================
// Measurement
// =============================================================================

export interface Reading {
  readonly subject: string
  readonly family: Family
  readonly bytes: number
}

export interface Census {
  readonly readings: readonly Reading[]
  /** Which file each scaffold's brief was read from. */
  readonly briefSources: Readonly<Record<string, string>>
  /** Set when the MCP's `project-brief` cannot read the portable brief's file. */
  readonly mcpBriefGap: string | undefined
  readonly templates: number
  readonly skills: number
  readonly readTools: number
  readonly writeTools: number
}

/** Bytes, never characters: `é` fills two bytes of a context window, not one. */
export const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength

const read = (path: string): string => {
  if (!existsSync(path)) throw new Error(`${CHECK}: cannot read ${path}; nothing was measured.`)
  return readFileSync(path, 'utf8')
}

const childDirs = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()

/** The brief files one scaffold writes, by file name, rendered by the real renderers. */
export type ScaffoldBriefFiles = Readonly<Record<string, string>>

/**
 * THE seam portable init moved: the brief files `init` writes, per scaffold,
 * rendered by init's own pure renderers. Each scaffold writes `AGENTS.md` (the
 * brief, headed by the app name and, for a template, the tagline of its decoded
 * `template.yaml`, exactly as `writeProjectNotes` passes it) and the `CLAUDE.md`
 * pointer that imports it. The app name is the one `init` falls back to without
 * a name hint: the template config's `name`, else the slug; `app` for a plain
 * `init`. Every reading below follows from this map.
 */
export const scaffoldBriefFiles = (
  root: string
): readonly { readonly slug: string; readonly files: ScaffoldBriefFiles }[] => {
  const dir = join(root, 'src', 'templates')
  const portable = (appName: string, tagline?: string): ScaffoldBriefFiles => ({
    [PORTABLE_BRIEF_FILE]: generateAgentsMd(appName, {
      configFile: CONFIG_FILE,
      ...(tagline === undefined ? {} : { tagline }),
    }),
    [CLAUDE_BRIEF_FILE]: generateClaudePointer(),
  })
  return [
    { slug: 'default', files: portable('app') },
    ...childDirs(dir)
      .filter((slug) => existsSync(join(dir, slug, TEMPLATE_MANIFEST_FILE)))
      .map((slug) => {
        const decoded = decodeTemplateManifest(read(join(dir, slug, TEMPLATE_MANIFEST_FILE)))
        if (Result.isFailure(decoded))
          throw new Error(`${CHECK}: src/templates/${slug}: ${decoded.failure.message}`)
        return {
          slug,
          files: portable(templateAppName(join(dir, slug), slug), decoded.success.tagline),
        }
      }),
  ]
}

/** The config's `name`, which `init` heads the brief with when given no name hint. */
const templateAppName = (templateDir: string, slug: string): string => {
  const configPath = join(templateDir, CONFIG_FILE)
  if (!existsSync(configPath)) return slug
  const parsed: unknown = Bun.YAML.parse(read(configPath))
  const name =
    typeof parsed === 'object' && parsed !== null && 'name' in parsed ? parsed.name : undefined
  return typeof name === 'string' && name !== '' ? name : slug
}

/** The brief an AI reads first, and the pointer beside it, out of one scaffold's files. */
export interface PortableBrief {
  readonly source: string
  readonly text: string
  readonly pointer: string | undefined
}

/**
 * The plan's rule: `AGENTS.md` is the source when written, and a `CLAUDE.md`
 * whose first line is `@AGENTS.md` is its pointer; otherwise (before portable
 * init) the brief is `CLAUDE.md` itself. A scaffold with neither is a broken
 * instrument, never an empty brief.
 */
export const portableBrief = (files: ScaffoldBriefFiles): PortableBrief => {
  const agents = files[PORTABLE_BRIEF_FILE]
  const claude = files[CLAUDE_BRIEF_FILE]
  if (agents !== undefined) {
    const isPointer = claude?.split('\n', 1)[0]?.trim() === `@${PORTABLE_BRIEF_FILE}`
    return { source: PORTABLE_BRIEF_FILE, text: agents, pointer: isPointer ? claude : undefined }
  }
  if (claude !== undefined) return { source: CLAUDE_BRIEF_FILE, text: claude, pointer: undefined }
  throw new Error(
    `${CHECK}: a scaffold wrote neither ${PORTABLE_BRIEF_FILE} nor ${CLAUDE_BRIEF_FILE}.`
  )
}

/** Whether the portable-init story row is shipped (✅); a missing row throws. */
export const portableInitShipped = (storyText: string): boolean => {
  const row = storyText
    .split('\n')
    .find((line) => line.trimStart().startsWith(`| ${PORTABLE_INIT_CRITERION} `))
  if (row === undefined)
    throw new Error(
      `${CHECK}: ${PORTABLE_INIT_CRITERION} is not in ${PORTABLE_INIT_STORY}, so the tripwire that moves this check to ${PORTABLE_BRIEF_FILE} reads nothing.`
    )
  const cells = row.split('|').map((cell) => cell.trim())
  return cells.at(-2) === '✅'
}

const shippedSkills = (root: string): readonly { name: string; text: string }[] => {
  const dir = join(root, 'src', 'skills')
  return childDirs(dir)
    .filter((name) => existsSync(join(dir, name, 'SKILL.md')))
    .map((name) => ({ name, text: read(join(dir, name, 'SKILL.md')) }))
}

/** The `prompts/list` payload `mcp-prompts.ts` serves, from the same frontmatter. */
const promptsList = (skills: readonly { name: string; text: string }[]): string =>
  JSON.stringify({
    prompts: skills.map(({ name, text }) => {
      const parsed = parseSkillFrontmatter(text, Bun.YAML)
      if (!parsed.ok) throw new Error(`${CHECK}: src/skills/${name}/SKILL.md has no frontmatter.`)
      return { name, description: parsed.skill.description }
    }),
  })

const toolsList = (writeEnabled: boolean) =>
  asServedConfigTools(compileConfigTools(SAMPLE_APP, { writeEnabled }))

/** The `project-brief` prompt the stdio MCP composes from one scaffold, and any gap. */
const mcpProjectBrief = (
  files: ScaffoldBriefFiles,
  brief: PortableBrief
): { readonly text: string | undefined; readonly gap: string | undefined } => {
  const readable: ReadonlySet<string> = new Set(PROJECT_BRIEF_FILES)
  const served = Object.entries(files).filter(([name]) => readable.has(name))
  const text = composeProjectBrief(
    served.map(([name, content]) => ({ name, bytes: new TextEncoder().encode(content) }))
  ).brief?.text
  return {
    text,
    gap: readable.has(brief.source)
      ? undefined
      : `the stdio MCP project-brief reads ${PROJECT_BRIEF_FILES.join(', ')}, not ${brief.source}`,
  }
}

export const measure = (root: string = REPO_ROOT): Census => {
  const scaffolds = scaffoldBriefFiles(root).map(({ slug, files }) => ({
    slug,
    files,
    brief: portableBrief(files),
  }))
  const skills = shippedSkills(root)
  const readTools = toolsList(false)
  const writeTools = toolsList(true)
  const largest = scaffolds.toSorted(
    (a, b) => byteLength(b.brief.text) - byteLength(a.brief.text)
  )[0]
  const mcp = largest === undefined ? undefined : mcpProjectBrief(largest.files, largest.brief)
  const core = skills.find((skill) => skill.name === CORE_SKILL)
  const writeList = JSON.stringify({ tools: writeTools })
  const briefReadings: readonly Reading[] = [
    ...scaffolds.map(({ slug, brief }) => ({
      subject: `brief.${slug}`,
      family: 'brief' as const,
      bytes: byteLength(brief.text),
    })),
    ...(mcp?.text === undefined
      ? []
      : [{ subject: 'mcp.brief.max', family: 'brief' as const, bytes: byteLength(mcp.text) }]),
  ]
  const pointerReadings: readonly Reading[] = scaffolds.flatMap(({ slug, brief }) =>
    brief.pointer === undefined
      ? []
      : [
          {
            subject: `pointer.${slug}`,
            family: 'pointer' as const,
            bytes: byteLength(brief.pointer),
          },
        ]
  )
  const maxBrief = Math.max(...briefReadings.map((r) => r.bytes))
  const maxPointer = Math.max(0, ...pointerReadings.map((r) => r.bytes))
  return {
    briefSources: Object.fromEntries(scaffolds.map(({ slug, brief }) => [slug, brief.source])),
    mcpBriefGap: mcp?.gap,
    templates: scaffolds.length - 1,
    skills: skills.length,
    readTools: readTools.length,
    writeTools: writeTools.length,
    readings: [
      ...briefReadings,
      ...pointerReadings,
      ...skills.map(({ name, text }) => ({
        subject: `skill.${name}`,
        family: 'skill' as const,
        bytes: byteLength(text),
      })),
      {
        subject: 'agent.config-editor',
        family: 'agent',
        bytes: byteLength(read(join(root, 'src', 'skills', AGENT_FILE))),
      },
      {
        subject: 'mcp.toolsList.read',
        family: 'toolsList',
        bytes: byteLength(JSON.stringify({ tools: readTools })),
      },
      { subject: 'mcp.toolsList.write', family: 'toolsList', bytes: byteLength(writeList) },
      { subject: 'mcp.promptsList', family: 'promptsList', bytes: byteLength(promptsList(skills)) },
      {
        subject: 'perChange.fixed',
        family: 'perChange',
        bytes: maxBrief + maxPointer + byteLength(core?.text ?? '') + byteLength(writeList),
      },
    ],
  }
}

// =============================================================================
// Verdicts
// =============================================================================

/** Over its family's target: the one verdict this gate prints. */
export const overTarget = (reading: Reading, targets: Baseline['targets']): boolean =>
  reading.bytes > targets[reading.family]

const SAMPLE_TARGETS: Baseline['targets'] = {
  brief: 2048,
  pointer: 199,
  skill: 4096,
  agent: 4096,
  toolsList: 4096,
  promptsList: 4096,
  perChange: 10_240,
}

export const CANARIES: readonly Canary<Reading>[] = [
  {
    name: 'a 5 KB skill is over a 4 KB target',
    input: { subject: 'skill.probe', family: 'skill', bytes: 5000 },
    expect: 'flag',
    why: 'the comparison no longer sees an oversized skill, so every row reads as on target.',
  },
  {
    name: 'a 100-byte brief is within a 2 KB target',
    input: { subject: 'brief.probe', family: 'brief', bytes: 100 },
    expect: 'silent',
    why: 'the comparison flags everything, so the census no longer tells a met target from a missed one.',
  },
  {
    name: '3,000 accented letters are 6,000 bytes, over 4 KB',
    input: { subject: 'skill.probe', family: 'skill', bytes: byteLength('é'.repeat(3000)) },
    expect: 'flag',
    why: 'the measure counts characters, not bytes, and under-reports every non-ASCII text a model is sent.',
  },
]

/** The retarget's own probes: which file the brief is read from. */
export const SOURCE_CANARIES: readonly Canary<ScaffoldBriefFiles>[] = [
  {
    name: 'AGENTS.md beside a pointer CLAUDE.md is the brief',
    input: { [PORTABLE_BRIEF_FILE]: '# app', [CLAUDE_BRIEF_FILE]: '@AGENTS.md\n' },
    expect: 'flag',
    why: 'the portable brief is never read, so the check keeps measuring the old CLAUDE.md after portable init ships.',
  },
  {
    name: 'a lone CLAUDE.md is the brief before portable init',
    input: { [CLAUDE_BRIEF_FILE]: '# app' },
    expect: 'silent',
    why: 'a producer writing only CLAUDE.md stops being measured, and its frozen brief row reads as gone.',
  },
]

// =============================================================================
// Run
// =============================================================================

export interface AgentContextOutcome extends DriftOutcome {
  readonly census: Census
}

const fmt = (n: number): string => n.toLocaleString('en-US')

const frozenNote = (reading: Reading, frozen: Readonly<Record<string, number>>): string => {
  const before = frozen[reading.subject]
  if (before === undefined) return ', new since the freeze'
  if (before === reading.bytes) return ''
  const delta = reading.bytes - before
  return `, ${delta > 0 ? '+' : ''}${fmt(delta)} since the freeze`
}

export const formatTable = (census: Census, baseline: Baseline): string =>
  census.readings
    .map((r) => {
      const target = baseline.targets[r.family]
      const verdict =
        r.bytes > target
          ? `target ${fmt(target)} (${fmt(r.bytes - target)} to go)`
          : `target ${fmt(target)} met`
      return `  ${r.subject}: ${fmt(r.bytes)} B (~${fmt(Math.round(r.bytes / 4))} tokens est.), ${verdict}${frozenNote(r, baseline.frozen.bytes)}`
    })
    .join('\n')

const freeze = (census: Census, targets: Baseline['targets'], date: string): Baseline => ({
  $comment: BASELINE_COMMENT,
  targets,
  frozen: {
    date,
    bytes: Object.fromEntries(census.readings.map((r) => [r.subject, r.bytes])),
  },
})

export const runAgentContextBudget = (
  options: { readonly root?: string; readonly rewriteBaseline?: boolean } = {}
): AgentContextOutcome => {
  const root = options.root ?? REPO_ROOT
  const baselinePath = join(root, 'scripts', 'baselines', 'agent-context-budget.json')
  runCanaries(CHECK, CANARIES, (reading) => overTarget(reading, SAMPLE_TARGETS))
  runCanaries(
    CHECK,
    SOURCE_CANARIES,
    (files) => portableBrief(files).source === PORTABLE_BRIEF_FILE
  )
  const census = measure(root)
  const fromAgents = Object.values(census.briefSources).filter((s) => s === PORTABLE_BRIEF_FILE)
  if (portableInitShipped(read(join(root, PORTABLE_INIT_STORY))) && fromAgents.length === 0)
    throw new Error(
      `${CHECK}: ${PORTABLE_INIT_CRITERION} is shipped but every scaffold brief is still read from ${CLAUDE_BRIEF_FILE}. Add the ${PORTABLE_BRIEF_FILE} renderer to scaffoldBriefFiles, then refreeze.`
    )
  assertFloors([
    {
      check: CHECK,
      name: 'template brief(s)',
      actual: census.templates,
      min: 10,
      why: 'src/templates/*/template.yaml no longer resolves, so the brief a template scaffolds is unmeasured.',
    },
    {
      check: CHECK,
      name: 'shipped skill(s)',
      actual: census.skills,
      min: 8,
      why: 'src/skills/*/SKILL.md no longer resolves, so the skill entry files are unmeasured.',
    },
    {
      check: CHECK,
      name: 'read tool(s)',
      actual: census.readTools,
      min: 4,
      why: 'compileConfigTools no longer returns the read tools, so tools/list is under-measured.',
    },
    {
      check: CHECK,
      name: 'write-enabled tool(s)',
      actual: census.writeTools,
      min: 8,
      why: 'compileConfigTools no longer returns the write tools, so the editor-facing tools/list is under-measured.',
    },
  ])

  if (options.rewriteBaseline === true) {
    const targets = existsSync(baselinePath)
      ? readBaseline(baselinePath, Baseline, { check: CHECK, updateCommand: UPDATE_COMMAND })
          .targets
      : SAMPLE_TARGETS
    writeBaseline(baselinePath, freeze(census, targets, new Date().toISOString().slice(0, 10)))
    return { ok: true, census, report: `Froze ${baselinePath.replace(`${REPO_ROOT}/`, '')}.` }
  }

  const baseline = readBaseline(baselinePath, Baseline, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const over = census.readings.filter((r) => overTarget(r, baseline.targets))
  censusLine('agent-context-budget', [
    `${census.readings.length} reading(s): ${census.templates} template brief(s) + default (source: ${[...new Set(Object.values(census.briefSources))].join(', ')}${fromAgents.length === 0 ? `, pre-portable: no scaffold writes ${PORTABLE_BRIEF_FILE} yet` : ''}), ${census.skills} skill(s), 1 agent, tools/list (${census.readTools} read, ${census.writeTools} with write), prompts/list, the per-change sum`,
    `${over.length} over target (report-only); frozen ${baseline.frozen.date}${census.mcpBriefGap === undefined ? '' : `; gap: ${census.mcpBriefGap}`}`,
    canaryCensus(CANARIES),
    'not covered: tokens (bytes / 4 is an estimate), skill references/, a docs retrieval result and the engine-written app brief + glossary (neither exists yet), the desktop builder prompt (not built)',
  ])
  return { ok: true, census, report: '' }
}

const main = (argv: readonly string[]): number => {
  const update = baselineUpdateRequested(argv)
  try {
    const outcome = runAgentContextBudget({ rewriteBaseline: update })
    if (update) console.log(outcome.report)
    else
      console.log(
        formatTable(
          outcome.census,
          readBaseline(BASELINE_PATH, Baseline, { check: CHECK, updateCommand: UPDATE_COMMAND })
        )
      )
    return 0
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
