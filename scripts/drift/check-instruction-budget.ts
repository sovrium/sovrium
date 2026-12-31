/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Instruction Budget: what Claude Code pays to load this repository's own
 * instructions (`CLAUDE.md`, the `AGENTS.md` it imports, `.claude/rules/`,
 * agents, skills), held against `scripts/baselines/instruction-budget.json`.
 *
 * The keys, budgets and harness facts are decided in
 * `docs/architecture/patterns/harness-context.md` §1 and §3; the contract (what
 * is measured, how the ratchet moves, what is a note rather than a failure) is
 * the `Instruction Budget` paragraph of `docs/architecture/quality-gates.md`.
 * In short: ceilings are shrink-only and `--update-baseline` only lowers; hard
 * caps are the harness's and never raised; a hard cap already broken is a dated
 * `exceptions` entry naming what clears it; anything stale in the SAFE
 * direction is printed as a note, never failed, because other worktrees may
 * shrink these files. It also holds the skill registry: every
 * `.claude/skills/<name>/` has exactly one `.claude/SKILLS.md` row repeating
 * its invocation mode, and every row names a skill that exists (harness-context
 * §4).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { baselineUpdateRequested, readBaseline, writeBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import {
  IMPORT_CANARIES,
  SCOPE_CANARIES,
  bareImports,
  chars,
  frontmatterOf,
  lines,
  ruleScope,
  type RuleScope,
} from '../lib/drift/instruction-text'
import {
  REGISTRY_CANARIES,
  REGISTRY_PATH,
  invocationOf,
  registryFindings,
  registryRows,
  type Invocation,
  type RegistryRow,
} from '../lib/drift/skill-registry'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { posixRelative } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-instruction-budget'
export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'instruction-budget.json')
const UPDATE_COMMAND = 'bun run scripts/drift/check-instruction-budget.ts --update-baseline'
const CONTRACT = 'docs/architecture/patterns/harness-context.md §3, §7'

/**
 * The harness limits, from harness-context §1. The baseline restates them so the
 * file is the one place to read every budget; it may never exceed these.
 */
export const HARNESS_MAXIMA = {
  'pathRule.maxChars': 40_000,
  'skill.listing.maxChars': 1024,
  'skill.body.maxLines': 500,
  'atImport.count': 0,
  // Codex stops reading project instructions at `project_doc_max_bytes`, 32 KiB
  // by default.
  'agentsMd.maxBytes': 32_768,
} as const
export type HardKey = keyof typeof HARNESS_MAXIMA

/**
 * The one import the harness is built on: `CLAUDE.md` loads the tool-neutral
 * `AGENTS.md` with a real `@` import, so it is always-loaded text and is counted
 * as such. Every other bare `@path`, in any of these files, stays a failure.
 */
export const AGENTS_IMPORT = { file: 'CLAUDE.md', token: '@AGENTS.md' } as const

// =============================================================================
// Baseline
// =============================================================================

const Limit = Schema.Struct({
  ceiling: Schema.optional(Schema.Finite),
  target: Schema.optional(Schema.Finite),
  hard: Schema.optional(Schema.Finite),
})
export type Limit = typeof Limit.Type
const Ceilings = Schema.Record(Schema.String, Schema.Finite)
const Exception = Schema.Struct({
  key: Schema.Literals(Object.keys(HARNESS_MAXIMA) as HardKey[]),
  subject: Schema.String,
  ceiling: Schema.Finite,
  since: Schema.String,
  clearedBy: Schema.String,
  reason: Schema.String,
})

export const BaselineShape = Schema.Struct({
  $comment: Schema.optional(Schema.String),
  alwaysLoaded: Schema.Struct({
    total: Limit,
    file: Schema.Record(Schema.String, Limit),
  }),
  pathRule: Schema.Struct({ maxChars: Limit, file: Ceilings }),
  pathTrigger: Schema.Struct({ maxChars: Limit }),
  agent: Schema.Struct({
    description: Schema.Struct({ maxChars: Limit, total: Limit, file: Ceilings }),
    prompt: Schema.Struct({ total: Limit, file: Ceilings }),
  }),
  skill: Schema.Struct({
    listing: Schema.Struct({ maxChars: Limit }),
    body: Schema.Struct({ maxLines: Limit }),
    exempt: Schema.Record(Schema.String, Schema.String),
  }),
  atImport: Schema.Struct({ count: Limit }),
  agentsMd: Schema.Struct({ maxBytes: Limit }),
  exceptions: Schema.Array(Exception),
})
export type Baseline = typeof BaselineShape.Type

// =============================================================================
// Measuring
// =============================================================================

export interface RuleFile {
  readonly path: string
  readonly chars: number
  readonly scope: RuleScope
}
export interface AgentFile {
  readonly name: string
  readonly descriptionChars: number
  readonly promptChars: number
  readonly parses: boolean
}
export interface SkillFile {
  readonly name: string
  readonly listingChars: number
  readonly bodyLines: number
  readonly parses: boolean
  readonly invocation: Invocation
}
export interface Census {
  readonly claudeMd: number
  readonly agentsMd: { readonly chars: number; readonly bytes: number }
  /** How many times `CLAUDE.md` imports `AGENTS.md`; it must be exactly one. */
  readonly agentsImports: number
  readonly rules: readonly RuleFile[]
  readonly agents: readonly AgentFile[]
  readonly skills: readonly SkillFile[]
  /** `.claude/SKILLS.md`'s rows; `undefined` when the file is missing. */
  readonly registry: readonly RegistryRow[] | undefined
  readonly imports: readonly {
    readonly file: string
    readonly line: number
    readonly token: string
  }[]
  readonly worstTrigger: {
    readonly file: string
    readonly chars: number
    readonly rules: readonly string[]
  }
  readonly triggerFiles: number
}

const isAgentsImport = (hit: { readonly file: string; readonly token: string }): boolean =>
  hit.file === AGENTS_IMPORT.file && hit.token === AGENTS_IMPORT.token

const read = (root: string, path: string): string => readFileSync(join(root, path), 'utf8')
const listDir = (root: string, dir: string): readonly string[] =>
  readdirSync(join(root, dir)).toSorted()

/** The literal directory (or file) a glob starts from, so the trigger walk reads only what can match. */
export const globRoot = (pattern: string): string => {
  const segments = pattern.split('/')
  const literal = segments.findIndex((s) => /[*?[{]/.test(s))
  return (literal === -1 ? segments : segments.slice(0, literal)).join('/')
}

/** The file whose matching rules weigh most, at full size (harness-context §3, `pathTrigger`). */
export const worstTrigger = (
  root: string,
  rules: readonly RuleFile[]
): { readonly worst: Census['worstTrigger']; readonly files: number } => {
  const scoped = rules.flatMap((r) =>
    r.scope.kind === 'scoped'
      ? [{ rule: r, globs: r.scope.paths.map((p) => new Bun.Glob(p)), paths: r.scope.paths }]
      : []
  )
  const candidates = new Set<string>()
  for (const start of new Set(scoped.flatMap((s) => s.paths.map(globRoot)))) {
    const absolute = join(root, start)
    if (!existsSync(absolute)) continue
    if (statSync(absolute).isFile()) candidates.add(start)
    else for (const file of walkSync({ root: absolute })) candidates.add(posixRelative(root, file))
  }
  let worst: Census['worstTrigger'] = { file: '(none)', chars: 0, rules: [] }
  for (const file of candidates) {
    const hit = scoped.filter((s) => s.globs.some((g) => g.match(file)))
    const total = hit.reduce((sum, s) => sum + s.rule.chars, 0)
    if (total > worst.chars || (total === worst.chars && total > 0 && file < worst.file))
      worst = { file, chars: total, rules: hit.map((s) => s.rule.path) }
  }
  return { worst, files: candidates.size }
}

export const takeCensus = (root: string = REPO_ROOT): Census => {
  const claudeText = read(root, 'CLAUDE.md')
  const agentsText = read(root, 'AGENTS.md')
  const ruleDir = '.claude/rules'
  const rulePaths = (readdirSync(join(root, ruleDir), { recursive: true }) as string[])
    .map((p) => p.split('\\').join('/'))
    .filter((p) => p.endsWith('.md'))
    .toSorted()
    .map((p) => `${ruleDir}/${p}`)
  const ruleTexts = rulePaths.map((path) => ({ path, text: read(root, path) }))
  const rules = ruleTexts.map(({ path, text }) => ({
    path,
    chars: chars(text),
    scope: ruleScope(text),
  }))
  const allImports = [
    { path: 'CLAUDE.md', text: claudeText },
    { path: 'AGENTS.md', text: agentsText },
    ...ruleTexts,
  ].flatMap(({ path, text }) => bareImports(text).map((hit) => ({ file: path, ...hit })))
  const imports = allImports.filter((hit) => !isAgentsImport(hit))
  const agents = listDir(root, '.claude/agents')
    .filter((f) => f.endsWith('.md'))
    .map((file) => {
      const text = read(root, `.claude/agents/${file}`)
      const data = frontmatterOf(text)
      const description = typeof data === 'object' ? data['description'] : undefined
      return {
        name: file.replace(/\.md$/, ''),
        descriptionChars: typeof description === 'string' ? chars(description) : 0,
        promptChars: chars(text),
        parses: typeof data === 'object' && typeof description === 'string',
      }
    })
  const skills = listDir(root, '.claude/skills')
    .filter((name) => existsSync(join(root, '.claude/skills', name, 'SKILL.md')))
    .map((name) => {
      const text = read(root, `.claude/skills/${name}/SKILL.md`)
      const data = frontmatterOf(text)
      const field = (key: string): string =>
        typeof data === 'object' && typeof data[key] === 'string' ? (data[key] as string) : ''
      return {
        name,
        listingChars: chars(field('description')) + chars(field('when_to_use')),
        bodyLines: lines(text),
        parses: typeof data === 'object' && field('description') !== '',
        invocation: invocationOf(typeof data === 'object' ? data : undefined),
      }
    })
  const registry = existsSync(join(root, REGISTRY_PATH))
    ? registryRows(read(root, REGISTRY_PATH))
    : undefined
  const trigger = worstTrigger(root, rules)
  return {
    claudeMd: chars(claudeText),
    agentsMd: { chars: chars(agentsText), bytes: Buffer.byteLength(agentsText) },
    agentsImports: allImports.length - imports.length,
    rules,
    agents,
    skills,
    registry,
    imports,
    worstTrigger: trigger.worst,
    triggerFiles: trigger.files,
  }
}

// =============================================================================
// Judging
// =============================================================================

export interface Finding {
  readonly fail: boolean
  readonly text: string
}

/** Every measured value with the limit that judges it. `subject` is a path or a name. */
interface Reading {
  readonly key: string
  readonly subject?: string
  readonly value: number
  readonly ceiling?: number
  readonly hard?: number
  readonly hardKey?: HardKey
  readonly target?: number
}

const isAlways = (r: RuleFile): boolean => r.scope.kind !== 'scoped'
export const alwaysLoadedFiles = (census: Census): readonly { path: string; chars: number }[] => [
  { path: 'CLAUDE.md', chars: census.claudeMd },
  { path: 'AGENTS.md', chars: census.agentsMd.chars },
  ...census.rules.filter(isAlways).map((r) => ({ path: r.path, chars: r.chars })),
]
const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)
const maxOf = (values: readonly number[]): number => values.reduce((a, b) => Math.max(a, b), 0)

const hardOf = (
  limit: Limit,
  key: HardKey
): { readonly hard: number; readonly hardKey: HardKey } => ({
  hard: limit.hard ?? HARNESS_MAXIMA[key],
  hardKey: key,
})

export const readingsOf = (census: Census, baseline: Baseline): readonly Reading[] => {
  const always = alwaysLoadedFiles(census)
  const exempt = new Set(Object.keys(baseline.skill.exempt))
  const skills = census.skills.filter((s) => !exempt.has(s.name))
  return [
    {
      key: 'atImport.count',
      value: census.imports.length,
      ...hardOf(baseline.atImport.count, 'atImport.count'),
    },
    {
      key: 'agentsMd.bytes',
      subject: 'AGENTS.md',
      value: census.agentsMd.bytes,
      ...hardOf(baseline.agentsMd.maxBytes, 'agentsMd.maxBytes'),
    },
    {
      key: 'alwaysLoaded.total',
      value: sum(always.map((f) => f.chars)),
      ...baseline.alwaysLoaded.total,
    },
    ...always.map((f) => ({
      key: 'alwaysLoaded.file',
      subject: f.path,
      value: f.chars,
      ...baseline.alwaysLoaded.file[f.path],
    })),
    ...census.rules
      .filter((r) => !isAlways(r))
      .map((r) => ({
        key: 'pathRule.file',
        subject: r.path,
        value: r.chars,
        ceiling: baseline.pathRule.file[r.path],
        target: baseline.pathRule.maxChars.target,
        ...hardOf(baseline.pathRule.maxChars, 'pathRule.maxChars'),
      })),
    {
      key: 'pathTrigger.maxChars',
      subject: census.worstTrigger.file,
      value: census.worstTrigger.chars,
      ...baseline.pathTrigger.maxChars,
    },
    {
      key: 'agent.description.maxChars',
      value: maxOf(census.agents.map((a) => a.descriptionChars)),
      ...baseline.agent.description.maxChars,
    },
    {
      key: 'agent.description.total',
      value: sum(census.agents.map((a) => a.descriptionChars)),
      ...baseline.agent.description.total,
    },
    ...census.agents.map((a) => ({
      key: 'agent.description.file',
      subject: a.name,
      value: a.descriptionChars,
      ceiling: baseline.agent.description.file[a.name],
    })),
    {
      key: 'agent.prompt.total',
      value: sum(census.agents.map((a) => a.promptChars)),
      ...baseline.agent.prompt.total,
    },
    ...census.agents.map((a) => ({
      key: 'agent.prompt.file',
      subject: a.name,
      value: a.promptChars,
      ceiling: baseline.agent.prompt.file[a.name],
    })),
    ...skills.flatMap((s) => [
      {
        key: 'skill.listing',
        subject: s.name,
        value: s.listingChars,
        ...hardOf(baseline.skill.listing.maxChars, 'skill.listing.maxChars'),
      },
      {
        key: 'skill.body',
        subject: s.name,
        value: s.bodyLines,
        ...hardOf(baseline.skill.body.maxLines, 'skill.body.maxLines'),
      },
    ]),
  ]
}

const goneRows = (key: string, rows: object, present: readonly string[]): readonly string[] =>
  Object.keys(rows)
    .filter((row) => !present.includes(row))
    .map((row) => `${key} ${row}`)
const fmt = (n: number): string => n.toLocaleString('en-US')

const label = (r: Reading): string => (r.subject === undefined ? r.key : `${r.key} ${r.subject}`)

/** Judge every reading: hard caps (with their exceptions), then ceilings, then the safe-direction notes. */
export const judge = (census: Census, baseline: Baseline): readonly Finding[] => {
  const findings: Finding[] = []
  const fail = (text: string): void => void findings.push({ fail: true, text })
  const info = (text: string): void => void findings.push({ fail: false, text })
  const exceptionFor = (key: HardKey | undefined, subject: string | undefined) =>
    baseline.exceptions.find((e) => e.key === key && e.subject === subject)

  for (const [key, max] of Object.entries(HARNESS_MAXIMA) as [HardKey, number][]) {
    const [group, ...rest] = key.split('.')
    const limit = rest.reduce<unknown>(
      (node, part) => (node as Record<string, unknown>)?.[part],
      (baseline as Record<string, unknown>)[group ?? '']
    )
    const hard = (limit as Limit | undefined)?.hard
    if (hard !== undefined && hard > max)
      fail(
        `${key}: the baseline sets the hard cap to ${fmt(hard)}, above the harness limit of ${fmt(max)}. A hard cap is never raised (${CONTRACT}).`
      )
  }
  for (const hit of census.imports)
    fail(
      `atImport.count ${hit.file}:${hit.line}: bare ${hit.token} outside backticks imports the whole file (F5); put it in backticks.`
    )
  if (census.agentsImports !== 1)
    fail(
      `CLAUDE.md imports AGENTS.md ${census.agentsImports} time(s): it must hold exactly one line \`@AGENTS.md\` outside backticks, or Claude Code loads none of the shared instructions (harness-context.md F5).`
    )
  for (const rule of census.rules.filter((r) => r.scope.kind === 'unparseable'))
    fail(
      `${rule.path}: its frontmatter does not parse, so the harness loads it on EVERY turn (F6). Fix the YAML.`
    )
  for (const agent of census.agents.filter((a) => !a.parses))
    fail(`.claude/agents/${agent.name}.md: no parseable \`description:\` in its frontmatter.`)
  for (const skill of census.skills.filter((s) => !s.parses))
    fail(`.claude/skills/${skill.name}/SKILL.md: no parseable \`description\` in its frontmatter.`)

  for (const text of registryFindings(census.skills, census.registry)) fail(text)

  for (const r of readingsOf(census, baseline)) {
    if (r.hard !== undefined && r.value > r.hard && r.hardKey !== 'atImport.count') {
      const exception = exceptionFor(r.hardKey, r.subject)
      if (exception === undefined)
        fail(
          `${label(r)}: ${fmt(r.value)} is over the hard cap of ${fmt(r.hard)}. Shrink it; a hard cap is never raised.`
        )
      else if (r.value > exception.ceiling)
        fail(
          `${label(r)}: ${fmt(r.value)} grew past its exception's ceiling of ${fmt(exception.ceiling)} (hard cap ${fmt(r.hard)}).`
        )
    }
    if (r.ceiling !== undefined && r.value > r.ceiling)
      fail(
        `${label(r)}: ${fmt(r.value)} grew past its ceiling of ${fmt(r.ceiling)}. Shrink it, or raise the ceiling in its own commit with the reason (${CONTRACT}).`
      )
    else if (r.ceiling !== undefined && r.value < r.ceiling)
      info(
        `${label(r)}: baseline can be lowered, ${fmt(r.ceiling)} → ${fmt(r.value)} (\`${UPDATE_COMMAND}\`).`
      )
    if (r.ceiling === undefined && /\.file$/.test(r.key))
      info(
        `${label(r)}: not in the baseline yet (${fmt(r.value)}); \`${UPDATE_COMMAND}\` records it.`
      )
  }

  const live = new Map<string, number>(
    readingsOf(census, baseline)
      .filter((r) => r.hardKey !== undefined && r.subject !== undefined)
      .map((r) => [`${r.hardKey} ${r.subject}`, r.value])
  )
  for (const e of baseline.exceptions) {
    const value = live.get(`${e.key} ${e.subject}`)
    const hard = HARNESS_MAXIMA[e.key]
    if (value === undefined)
      info(`exception ${e.key} ${e.subject}: the subject is gone; the exception can be removed.`)
    else if (value <= hard)
      info(
        `exception ${e.key} ${e.subject}: now ${fmt(value)}, under the cap of ${fmt(hard)}; the exception can be removed.`
      )
  }
  const gone = [
    ...goneRows(
      'alwaysLoaded.file',
      baseline.alwaysLoaded.file,
      alwaysLoadedFiles(census).map((f) => f.path)
    ),
    ...goneRows(
      'pathRule.file',
      baseline.pathRule.file,
      census.rules.map((r) => r.path)
    ),
    ...goneRows(
      'agent.*.file',
      baseline.agent.description.file,
      census.agents.map((a) => a.name)
    ),
  ]
  for (const row of gone) info(`${row}: no such file any more; the baseline row can be removed.`)
  return findings
}

// =============================================================================
// Rewriting the baseline (lowering only)
// =============================================================================

const lowered = (limit: Limit | undefined, value: number): Limit => ({
  ...limit,
  ceiling: limit?.ceiling === undefined ? value : Math.min(limit.ceiling, value),
})
const loweredMap = (old: Readonly<Record<string, number>>, now: readonly [string, number][]) =>
  Object.fromEntries(now.map(([k, v]) => [k, Math.min(old[k] ?? v, v)]))

/** The baseline lowered to today's sizes; rows for gone files and needless exceptions dropped. */
export const loweredBaseline = (census: Census, baseline: Baseline): Baseline => {
  const always = alwaysLoadedFiles(census)
  const live = new Map(
    readingsOf(census, baseline)
      .filter((r) => r.hardKey !== undefined && r.subject !== undefined)
      .map((r) => [`${r.hardKey} ${r.subject}`, r.value])
  )
  return {
    ...baseline,
    alwaysLoaded: {
      total: lowered(baseline.alwaysLoaded.total, sum(always.map((f) => f.chars))),
      file: Object.fromEntries(
        always.map((f) => [f.path, lowered(baseline.alwaysLoaded.file[f.path], f.chars)])
      ),
    },
    pathRule: {
      maxChars: baseline.pathRule.maxChars,
      file: loweredMap(
        baseline.pathRule.file,
        census.rules.filter((r) => !isAlways(r)).map((r) => [r.path, r.chars])
      ),
    },
    pathTrigger: { maxChars: lowered(baseline.pathTrigger.maxChars, census.worstTrigger.chars) },
    agent: {
      description: {
        maxChars: lowered(
          baseline.agent.description.maxChars,
          maxOf(census.agents.map((a) => a.descriptionChars))
        ),
        total: lowered(
          baseline.agent.description.total,
          sum(census.agents.map((a) => a.descriptionChars))
        ),
        file: loweredMap(
          baseline.agent.description.file,
          census.agents.map((a) => [a.name, a.descriptionChars])
        ),
      },
      prompt: {
        total: lowered(baseline.agent.prompt.total, sum(census.agents.map((a) => a.promptChars))),
        file: loweredMap(
          baseline.agent.prompt.file,
          census.agents.map((a) => [a.name, a.promptChars])
        ),
      },
    },
    exceptions: baseline.exceptions.flatMap((e) => {
      const value = live.get(`${e.key} ${e.subject}`)
      return value === undefined || value <= HARNESS_MAXIMA[e.key]
        ? []
        : [{ ...e, ceiling: Math.min(e.ceiling, value) }]
    }),
  }
}

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly root?: string
  readonly baselinePath?: string
  readonly rewriteBaseline?: boolean
  readonly census?: Census
}
export interface RunResult extends DriftOutcome {
  readonly census: Census
  readonly findings: readonly Finding[]
}

const floor = (name: string, actual: number, min: number, why: string) =>
  ({ check: CHECK, name, actual, min, why }) as const
const readThe = (path: string): Baseline =>
  readBaseline(path, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })

export const runInstructionBudget = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, IMPORT_CANARIES, (text) => bareImports(text).length > 0)
  runCanaries(CHECK, SCOPE_CANARIES, (text) => ruleScope(text).kind !== 'scoped')
  runCanaries(CHECK, REGISTRY_CANARIES, (text) => registryRows(text).length > 0)

  const census = options.census ?? takeCensus(options.root)
  if (options.census === undefined) {
    assertFloors([
      floor('agent file(s)', census.agents.length, 4, 'the agent directory was not read.'),
      floor('rule file(s)', census.rules.length, 2, 'the rules directory was not read.'),
      floor(
        'file(s) a scoped rule can match',
        census.triggerFiles,
        2000,
        'the trigger walk lost the tree.'
      ),
    ])
  }
  const baselinePath = options.baselinePath ?? BASELINE_PATH
  const baseline = readThe(baselinePath)
  const findings = judge(census, baseline)
  const failures = findings.filter((f) => f.fail)

  if (options.rewriteBaseline === true) {
    const raises = failures.filter((f) => /grew past/.test(f.text))
    if (raises.length > 0)
      return {
        ok: false,
        census,
        findings,
        report: [
          'Refusing to write the baseline: it only ever goes down.',
          ...raises.map((f) => `  ${f.text}`),
        ].join('\n'),
      }
    writeBaseline(baselinePath, loweredBaseline(census, baseline))
    return {
      ok: true,
      census,
      findings,
      report: `Lowered ${baselinePath.replace(`${REPO_ROOT}/`, '')} to today's sizes.`,
    }
  }

  const always = sum(alwaysLoadedFiles(census).map((f) => f.chars))
  censusLine('instruction-budget', [
    `always-loaded ${fmt(always)} char(s) in ${alwaysLoadedFiles(census).length} file(s)`,
    `${census.rules.filter((r) => !isAlways(r)).length} scoped rule(s); worst trigger ${census.worstTrigger.file} pulls ${fmt(census.worstTrigger.chars)} over ${fmt(census.triggerFiles)} file(s)`,
    `${census.agents.length} agent(s), ${census.skills.length} skill(s) with ${census.registry?.length ?? 0} registry row(s)`,
    `${baseline.exceptions.length} dated exception(s)`,
    canaryCensus([...IMPORT_CANARIES, ...SCOPE_CANARIES, ...REGISTRY_CANARIES]),
    'not covered: files outside the repository, nested CLAUDE.md, an invoked skill body',
  ])
  for (const e of baseline.exceptions)
    console.log(
      `  Instruction Budget exception: ${e.key} ${e.subject} held at ${fmt(e.ceiling)} since ${e.since}, cleared by ${e.clearedBy}. ${e.reason}`
    )
  const notes = findings.filter((f) => !f.fail)
  if (notes.length > 0)
    console.log(
      `  Instruction Budget: ${notes.length} note(s), none failing:\n${notes.map((f) => `    ${f.text}`).join('\n')}`
    )

  return {
    ok: failures.length === 0,
    census,
    findings,
    report:
      failures.length === 0
        ? ''
        : [
            `Instruction Budget: ${failures.length} finding(s).`,
            ...failures.map((f) => `  ${f.text}`),
            `  Budgets: ${CONTRACT}; baseline: scripts/baselines/instruction-budget.json.`,
          ].join('\n'),
  }
}

/** The census table a standalone run prints: value, ceiling, hard cap, distance to target. */
export const formatTable = (census: Census, baseline: Baseline): string =>
  readingsOf(census, baseline)
    .map((r) => {
      const parts = [`${label(r)}: ${fmt(r.value)}`]
      if (r.ceiling !== undefined) parts.push(`ceiling ${fmt(r.ceiling)}`)
      if (r.hard !== undefined) parts.push(`hard ${fmt(r.hard)}`)
      if (r.target !== undefined)
        parts.push(
          r.value > r.target
            ? `target ${fmt(r.target)} (${fmt(r.value - r.target)} to go)`
            : `target ${fmt(r.target)} met`
        )
      return `  ${parts.join(', ')}`
    })
    .join('\n')

const main = (argv: readonly string[]): number => {
  const update = baselineUpdateRequested(argv)
  const outcome = runInstructionBudget({ rewriteBaseline: update })
  if (!update) console.log(formatTable(outcome.census, readThe(BASELINE_PATH)))
  if (outcome.ok) {
    if (outcome.report !== '') console.log(outcome.report)
    return 0
  }
  printStderr(`Error: ${outcome.report}`)
  return 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
