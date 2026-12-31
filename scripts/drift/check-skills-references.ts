#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Skills Reference Drift — the Agent Skills Sovrium ships (ADR-035 A2) point
 * only at things the binary has.
 *
 * A skill is prose an agent ACTS on. When it names a manual address that no
 * longer exists, a config tool the MCP server does not publish, or a reference
 * file that moved, the agent does not see a broken link: it runs the command,
 * gets a refusal, and improvises — which is the failure the skills exist to
 * prevent. Hand-kept skill text drifts from the product it describes, so every
 * checkable claim here is checked on every run.
 *
 * ─── WHAT IT CHECKS, OVER `SKILL.md` AND `references/*.md` ─────────────────
 *
 *  1. The skill directories on disk are exactly `LAYER_CHILDREN.skills`, both
 *     ways.
 *  2. Each `SKILL.md` frontmatter parses (`Bun.YAML.parse`): `name` is kebab,
 *     at most 64 characters and equal to its directory; `description` is 1 to
 *     1024 characters; NO `metadata.product-version` — the source carries no
 *     version, the `skills` verb stamps it from the running binary.
 *  3. Every `sovrium docs <args>` invocation — an inline code span, or a line
 *     inside a fence — resolves through the REAL `renderDocsRequest`, the
 *     function `sovrium docs` itself calls. `search` is skipped (it answers
 *     anything), and so is a SYNOPSIS: a span whose argument is a placeholder
 *     (`<path>`, `[address]`, `components/<category>-components`).
 *  4. Every backticked config tool name (`crm_config_validate`,
 *     `sovrium:bookshop_config_read`) ends in a suffix the config MCP
 *     publishes: `CONFIG_TOOL_SUFFIXES ∪ CONFIG_WRITE_TOOL_SUFFIXES`.
 *  5. Every relative link from a `SKILL.md` into `references/` names a file
 *     that exists, exactly one level deep.
 *  6. Every `*.generated.md` carries the generator marker, and a fresh render
 *     of the catalogue references equals the committed files.
 *  7. Every loose agent file `src/skills/<kebab>.agent.md` (ADR-035 A2.9), a
 *     Claude Code subagent: `name` is its stem; `description` is 1 to 1024
 *     characters opening "Use when" (enforcing here — the description is how
 *     Claude Code decides to delegate at all); `model` is exactly `inherit`
 *     (no shipped file pins a model);
 *     every `skills:` entry is a declared skill; the body is at most
 *     {@link AGENT_BODY_MAX} lines. Its `sovrium docs` spans and tool names
 *     go through checks 3 and 4 with the skills, since the corpus holds it.
 *  8. Every `sovrium <verb>` invocation — an inline code span, or a line inside
 *     a fence — names a command the CLI dispatches: the keys of the dispatch
 *     tables in `src/cli/index.ts`, read with the compiler API, resolved with
 *     the CLI's own `parseArgs`. For a command whose second word is a closed
 *     verb set (`SUBVERB_HANDLERS`: `admin`, `secret`, `library`, `env`) the
 *     second word must be one of the verbs read out of that handler's source. A
 *     synopsis (`sovrium <command>`, `sovrium library [subcommand]`) is skipped
 *     at the word it leaves open. Flags are not checked. A finding names the
 *     file, the line and the span: the skill tells an agent to run a command
 *     that answers "Unknown command", which is how a payload written from
 *     unreleased code can describe a verb the user's binary lacks.
 *
 * Report-only, printed and never failing: a frontmatter key outside the
 * portable subset, and a description that does not open "Use when".
 *
 * ENFORCING, with NO ignore list: a finding is a prose fix in the skill, or a
 * real gap in the product the skill found.
 *
 * Canaries run first and throw if they go silent: a dead address, a name that
 * is not its directory, a 1025-character description, `x_config_delete`,
 * `sovrium nosuchverb`, `sovrium library nosuchverb` — each with its silent
 * twin, so a check that flags everything fails as loudly as one that flags
 * nothing.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  CONFIG_TOOL_SUFFIXES,
  CONFIG_WRITE_TOOL_SUFFIXES,
} from '@/application/use-cases/config/config-mcp-tools'
import { renderDocsRequest, type DocsRenderRequest } from '@/cli/commands/docs-render'
import { parseArgs } from '@/cli/runtime/dispatch'
import { SKILL_FRONTMATTER_BLOCK } from '@/domain/kernel/markdown/skill-frontmatter'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { LAYER_CHILDREN } from '../../eslint/layout'
import { renderSkillReferences } from '../build/generate-skill-references'
import { SUBVERB_HANDLERS, extractSubverbs } from '../lib/cli-dispatch-table'
import { collectSkillsCorpus } from '../lib/docs-corpus'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { SKILL_REFERENCE_FILES } from '../lib/skill-references'
import {
  extractCandidateLines,
  extractInvocationArgv,
  isPlaceholderCommand,
  loadDispatchCommands,
} from './check-docs-cli-commands'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-skills-references'
const SUBVERB_HANDLER_COUNT = Object.keys(SUBVERB_HANDLERS).length
const TAG = 'skills-refs'

/** One thing a skill says that the binary does not back. */
export interface SkillFinding {
  readonly path: string
  readonly detail: string
}

// =============================================================================
// 2. Frontmatter
// =============================================================================

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const NAME_MAX = 64
const DESCRIPTION_MAX = 1024

/** The portable subset the skill-format contract allows; anything else is reported. */
const PORTABLE_KEYS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
])

/**
 * What a frontmatter block says, parsed; `undefined` when there is no block.
 *
 * The block is found with the runtime's own `SKILL_FRONTMATTER_BLOCK`, so this
 * gate and the loaders (`sovrium skills`, an app's agent skills) agree on which
 * file has a frontmatter at all. The mapping is parsed here rather than through
 * `parseSkillFrontmatter`: that parser keeps only `name`, `description` and
 * `metadata` and folds every lack into one `missing`, while this audit needs
 * every key (the portable-subset note) and a finding per field.
 */
export const parseFrontmatter = (text: string): Readonly<Record<string, unknown>> | undefined => {
  const match = SKILL_FRONTMATTER_BLOCK.exec(text)
  if (match === null) return undefined
  const parsed: unknown = Bun.YAML.parse(match[1] ?? '')
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : {}
}

/** Findings (enforcing) and notes (report-only) for one skill's frontmatter. */
export const auditFrontmatter = (
  directory: string,
  frontmatter: Readonly<Record<string, unknown>> | undefined
): { readonly findings: readonly string[]; readonly notes: readonly string[] } => {
  if (frontmatter === undefined) {
    return { findings: ['SKILL.md opens with no `---` frontmatter block'], notes: [] }
  }
  const { name, description, metadata } = frontmatter
  const findings = [
    ...(typeof name !== 'string' || !KEBAB.test(name) || name.length > NAME_MAX
      ? [`\`name\` must be kebab-case and at most ${NAME_MAX} characters`]
      : []),
    ...(name !== directory
      ? [`\`name\` is ${JSON.stringify(name)}, not its directory ${JSON.stringify(directory)}`]
      : []),
    ...(typeof description !== 'string' ||
    description.trim().length === 0 ||
    description.length > DESCRIPTION_MAX
      ? [`\`description\` must be 1 to ${DESCRIPTION_MAX} characters`]
      : []),
    ...(typeof metadata === 'object' && metadata !== null && 'product-version' in metadata
      ? ['`metadata.product-version` in the SOURCE — the `skills` verb stamps it from the binary']
      : []),
  ]
  const notes = [
    ...Object.keys(frontmatter)
      .filter((key) => !PORTABLE_KEYS.has(key))
      .map((key) => `frontmatter key \`${key}\` is outside the portable subset`),
    ...(typeof description === 'string' && !description.startsWith('Use when')
      ? ['`description` does not open "Use when"']
      : []),
  ]
  return { findings, notes }
}

// =============================================================================
// 7. Agent files
// =============================================================================

/**
 * The body ceiling of an agent file, in lines after the frontmatter. A pinned
 * file is exempt from the layout's file-size ceiling, so this is its only one.
 * 350 rather than the planned 300: the decisions-register section (read before
 * planning, propose after verifying) needed the room, and the cap stays well
 * under a skill's 500 because the whole body loads on every delegation.
 */
export const AGENT_BODY_MAX = 350

/** Findings for one agent file, given its stem, its text and the declared skills. */
export const auditAgentFile = (
  stem: string,
  text: string,
  declared: readonly string[]
): readonly string[] => {
  const frontmatter = parseFrontmatter(text)
  if (frontmatter === undefined) return ['opens with no `---` frontmatter block']
  const { name, description, model, skills } = frontmatter
  const body = text.slice(SKILL_FRONTMATTER_BLOCK.exec(text)?.[0].length ?? 0)
  const bodyLines = body
    .replace(/^\r?\n/, '')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/).length
  const skillList = Array.isArray(skills) ? (skills as readonly unknown[]) : undefined
  return [
    ...(name !== stem
      ? [`\`name\` is ${JSON.stringify(name)}, not its file stem ${JSON.stringify(stem)}`]
      : []),
    ...(typeof description !== 'string' ||
    description.trim().length === 0 ||
    description.length > DESCRIPTION_MAX ||
    !description.startsWith('Use when')
      ? [`\`description\` must be 1 to ${DESCRIPTION_MAX} characters opening "Use when"`]
      : []),
    ...(model !== 'inherit'
      ? [`\`model\` is ${JSON.stringify(model)} — a shipped agent file must say \`inherit\``]
      : []),
    ...(skillList === undefined || skillList.length === 0
      ? ['`skills:` must list at least one shipped skill']
      : skillList
          .filter((entry) => typeof entry !== 'string' || !declared.includes(entry))
          .map((entry) => `\`skills:\` names ${JSON.stringify(entry)}, not a declared skill`)),
    ...(bodyLines > AGENT_BODY_MAX
      ? [`the body is ${bodyLines} lines, over the ${AGENT_BODY_MAX}-line ceiling`]
      : []),
  ]
}

/** Every loose agent file under `src/skills/`, by stem. */
const AGENT_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.agent\.md$/

// =============================================================================
// 3. `sovrium docs` invocations
// =============================================================================

/** A synopsis argument, not an address: `<path>`, `[address]`, `components/<category>-components`. */
const PLACEHOLDER = /<[^>]*>|^\[.*\]$/

/** A line carrying a synopsis placeholder: `<path>`, `pages[].meta.<key>`, ` [options]`. */
const SYNOPSIS = /<[^<>\s]+>|\s\[[a-z][^\]]*\]/i

/** Flags that take a value. */
const VALUED_FLAGS: ReadonlySet<string> = new Set(['--format', '--section', '--lang', '--output'])

/**
 * The request one `sovrium docs …` argv makes, or `undefined` for one this
 * check does not resolve: `search`, a synopsis, or an export.
 */
export const docsRequestOf = (argv: readonly string[]): DocsRenderRequest | undefined => {
  if (argv[0] !== 'docs') return undefined
  const rest = argv.slice(1)
  const valued = (flag: string): readonly string[] =>
    rest.flatMap((token, at) =>
      token === flag && rest[at + 1] !== undefined ? [rest[at + 1] ?? ''] : []
    )
  const positionals = rest.filter(
    (token, at) => !token.startsWith('-') && !VALUED_FLAGS.has(rest[at - 1] ?? '')
  )
  if (positionals[0] === 'search' || rest.includes('--export')) return undefined
  if (positionals.some((token) => PLACEHOLDER.test(token))) return undefined
  const format = valued('--format')[0]
  return {
    args: positionals,
    format: format === 'json' || format === 'llms' ? format : 'md',
    full: rest.includes('--full'),
    listSections: rest.includes('--list-sections'),
    sections: valued('--section'),
  }
}

/** Every `sovrium docs` request a markdown file makes, with the text that made it. */
export const docsRequestsIn = (
  markdown: string
): readonly { readonly span: string; readonly request: DocsRenderRequest }[] =>
  extractCandidateLines(markdown).flatMap((line) => {
    // A synopsis is judged on the RAW line: the shared tokenizer treats `>` as a
    // redirect, so `config <path>` would reach the argv as a truncated `<path`.
    if (SYNOPSIS.test(line)) return []
    const argv = extractInvocationArgv(line)
    const request = argv === null ? undefined : docsRequestOf(argv)
    return request === undefined ? [] : [{ span: line.trim(), request }]
  })

/** Whether the manual answers the request, rather than refusing it. */
const resolves = async (request: DocsRenderRequest): Promise<boolean> =>
  (await renderDocsRequest(request)).refusal === undefined

// =============================================================================
// 4. Config tool names
// =============================================================================

const TOOL_SUFFIXES: ReadonlySet<string> = new Set([
  ...CONFIG_TOOL_SUFFIXES,
  ...CONFIG_WRITE_TOOL_SUFFIXES,
])
/**
 * `crm_config_validate`, `sovrium:<app>_config_read`, or a bare `config_status`.
 * The `<app>` placeholder is how a skill writes a name that depends on the
 * user's app; only the SUFFIX is the contract, and only the suffix is checked.
 */
const TOOL_NAME = /(?<![a-z0-9_])(?:(?:[a-z0-9-]+|<[a-z-]+>)_)?config_([a-z_]+)\b/g
const INLINE_CODE = /``([^`]+)``|`([^`\n]+)`/g

/** Every backticked config tool name in the text, and whether its suffix is published. */
export const toolNamesIn = (
  markdown: string
): readonly { readonly name: string; readonly published: boolean }[] =>
  [...markdown.matchAll(INLINE_CODE)].flatMap((code) =>
    [...(code[1] ?? code[2] ?? '').matchAll(TOOL_NAME)].map((match) => ({
      name: match[0],
      published: TOOL_SUFFIXES.has(match[1] ?? ''),
    }))
  )

// =============================================================================
// 5. Links into references/
// =============================================================================

const REFERENCE_LINK = /\]\((?:\.\/)?(references\/[^)#\s]+)(?:#[^)]*)?\)/g

/** Every `references/…` link target in a SKILL.md, and why it is wrong, if it is. */
export const brokenReferenceLinks = (
  skillDir: string,
  markdown: string,
  exists: (path: string) => boolean
): readonly string[] =>
  [...markdown.matchAll(REFERENCE_LINK)].flatMap((match) => {
    const target = match[1] ?? ''
    if (target.split('/').length !== 2)
      return [`\`${target}\` is not exactly one level under references/`]
    return exists(join(skillDir, target)) ? [] : [`\`${target}\` does not exist`]
  })

// =============================================================================
// 8. `sovrium <verb>` invocations
// =============================================================================

/** The CLI's verbs: the dispatched commands, and the closed second words of some. */
export interface CliVocabulary {
  readonly commands: ReadonlySet<string>
  readonly subverbs: ReadonlyMap<string, ReadonlySet<string>>
}

/** One `sovrium …` invocation in a markdown file, with the line it sits on. */
export interface VerbSpan {
  readonly line: number
  readonly span: string
  readonly command: string
  readonly subverb: string | undefined
}

const FENCE_LINE = /^\s*(```|~~~)/
const LINE_INLINE_CODE = /``([^`]+)``|`([^`\n]+)`/g

/**
 * Every `sovrium …` invocation in the text, line-numbered: each line inside a
 * fence, and each inline code span outside one. The argv goes through the
 * CLI's own `parseArgs`, so `sovrium app.yaml` is the implicit `start` and a
 * noun-verb command yields its verb exactly as the CLI reads it.
 */
export const verbSpansIn = (markdown: string): readonly VerbSpan[] => {
  const lines = markdown.split(/\r?\n/)
  const candidates = lines.reduce<{
    readonly fence: string | undefined
    readonly found: readonly { readonly line: number; readonly text: string }[]
  }>(
    (state, text, index) => {
      const fence = FENCE_LINE.exec(text)?.[1]
      if (fence !== undefined && (state.fence === undefined || state.fence === fence)) {
        return { fence: state.fence === undefined ? fence : undefined, found: state.found }
      }
      if (state.fence !== undefined) {
        return { fence: state.fence, found: [...state.found, { line: index + 1, text }] }
      }
      const spans = [...text.matchAll(LINE_INLINE_CODE)].map((match) => ({
        line: index + 1,
        text: match[1] ?? match[2] ?? '',
      }))
      return { fence: undefined, found: [...state.found, ...spans] }
    },
    { fence: undefined, found: [] }
  ).found
  return candidates.flatMap(({ line, text }) => {
    const argv = extractInvocationArgv(text)
    if (argv === null) return []
    const parsed = parseArgs(argv)
    return [
      {
        line,
        span: text.trim(),
        command: parsed.command,
        subverb: parsed.subcommand ?? parsed.positionalArgs?.[0],
      },
    ]
  })
}

/** Why one invocation does not dispatch, or `undefined` when it does or is a synopsis. */
export const verbFinding = (span: VerbSpan, vocabulary: CliVocabulary): string | undefined => {
  if (isPlaceholderCommand(span.command)) return undefined
  if (!vocabulary.commands.has(span.command)) {
    return `\`sovrium ${span.command}\` is not a command the CLI dispatches`
  }
  const verbs = vocabulary.subverbs.get(span.command)
  const { subverb } = span
  if (verbs === undefined || subverb === undefined || isPlaceholderCommand(subverb)) {
    return undefined
  }
  return verbs.has(subverb)
    ? undefined
    : `\`sovrium ${span.command} ${subverb}\` is not a verb of \`${span.command}\` ` +
        `(it has: ${[...verbs].join(', ')})`
}

/** The CLI's vocabulary, read from source; throws when a handler stops yielding verbs. */
export const loadCliVocabulary = async (root: string = REPO_ROOT): Promise<CliVocabulary> => {
  const commands = await loadDispatchCommands()
  const subverbs = new Map(
    Object.entries(SUBVERB_HANDLERS).map(([command, file]): [string, ReadonlySet<string>] => {
      const verbs = extractSubverbs(file, readFileSync(join(root, file), 'utf8'))
      if (!commands.has(command) || verbs.length === 0) {
        throw new Error(
          `${CHECK}: SUBVERB_HANDLERS names \`${command}\` → ${file}, but ` +
            (commands.has(command)
              ? 'no verb could be read out of it. The handler changed shape; update ' +
                'extractSubverbs in scripts/lib/cli-dispatch-table.ts.'
              : 'the CLI no longer dispatches that command. Remove the row.')
        )
      }
      return [command, new Set(verbs)]
    })
  )
  return { commands, subverbs }
}

// =============================================================================
// Canaries
// =============================================================================

const FRONTMATTER_CANARIES: readonly Canary<{
  readonly dir: string
  readonly frontmatter: Readonly<Record<string, unknown>>
}>[] = [
  {
    name: 'a name that is not its directory',
    input: { dir: 'a-skill', frontmatter: { name: 'b-skill', description: 'Use when x.' } },
    expect: 'flag',
    why: 'the name/directory comparison stopped running, so a renamed skill ships under a name no host looks for',
  },
  {
    name: 'a 1025-character description',
    input: { dir: 'a-skill', frontmatter: { name: 'a-skill', description: 'x'.repeat(1025) } },
    expect: 'flag',
    why: 'the length ceiling stopped running, so a description hosts truncate or refuse passes',
  },
  {
    name: 'a well-formed skill',
    input: { dir: 'a-skill', frontmatter: { name: 'a-skill', description: 'Use when x.' } },
    expect: 'silent',
    why: 'the frontmatter audit flags everything, so its findings say nothing',
  },
]

const AGENT_TEXT = (model: string): string =>
  `---\nname: an-editor\ndescription: Use when x.\nmodel: ${model}\nskills:\n  - a-skill\n---\nBody.\n`

const AGENT_CANARIES: readonly Canary<string>[] = [
  {
    name: 'an agent file pinning a model',
    input: AGENT_TEXT('haiku'),
    expect: 'flag',
    why: 'the `model: inherit` check stopped running, so a shipped agent file can pin a model',
  },
  {
    name: 'a well-formed agent file',
    input: AGENT_TEXT('inherit'),
    expect: 'silent',
    why: 'the agent audit flags everything, so its findings say nothing',
  },
]

const TOOL_CANARIES: readonly Canary<string>[] = [
  {
    name: '`x_config_delete`',
    input: 'Call `x_config_delete` to remove it.',
    expect: 'flag',
    why: 'the tool-suffix check stopped reading spans, so a skill can name a tool the MCP server never publishes',
  },
  {
    name: '`crm_config_validate`',
    input: 'Then call `crm_config_validate`.',
    expect: 'silent',
    why: 'a published suffix is flagged, so the check cannot tell a real tool from a dead one',
  },
]

const VERB_CANARIES: readonly Canary<string>[] = [
  {
    name: '`sovrium nosuchverb`',
    input: 'Run `sovrium nosuchverb` first.',
    expect: 'flag',
    why: 'the verb check stopped reading spans, so a skill can name a command the binary lacks',
  },
  {
    name: '`sovrium library nosuchverb`',
    input: '```bash\nsovrium library nosuchverb\n```',
    expect: 'flag',
    why: 'the second-word check stopped running, so a skill can name a verb its command lacks',
  },
  {
    name: '`sovrium validate` and `sovrium library search forms`',
    input: 'Run `sovrium validate`, then `sovrium library search forms`.',
    expect: 'silent',
    why: 'a dispatched command is flagged, so the check cannot tell a real verb from a dead one',
  },
  {
    name: 'a synopsis `sovrium <command>` and `sovrium library [subcommand]`',
    input: 'Usage: `sovrium <command>`, `sovrium library [subcommand]`.',
    expect: 'silent',
    why: 'a synopsis placeholder is read as a verb, so every usage line fails',
  },
]

const runAllCanaries = async (vocabulary: CliVocabulary): Promise<void> => {
  runCanaries(CHECK, VERB_CANARIES, (text) =>
    verbSpansIn(text).some((span) => verbFinding(span, vocabulary) !== undefined)
  )
  runCanaries(
    CHECK,
    FRONTMATTER_CANARIES,
    ({ dir, frontmatter }) => auditFrontmatter(dir, frontmatter).findings.length > 0
  )
  runCanaries(CHECK, TOOL_CANARIES, (text) => toolNamesIn(text).some((tool) => !tool.published))
  runCanaries(
    CHECK,
    AGENT_CANARIES,
    (text) => auditAgentFile('an-editor', text, ['a-skill']).length > 0
  )
  // The address canary is async — the resolver is the real renderer — so it is
  // run by hand rather than through the synchronous runner, with the same rule:
  // a dead address that resolves means the resolver stopped refusing.
  const [dead] = docsRequestsIn('Read `sovrium docs no-such-section/no-such-article`.')
  if (dead === undefined || (await resolves(dead.request))) {
    throw new Error(
      `${CHECK}: canary 'a dead manual address' went silent — the docs resolver no longer ` +
        'refuses an address the manual does not carry, so every skill address reads as live.'
    )
  }
}

// =============================================================================
// The run
// =============================================================================

/** Everything the check found, and what it walked. */
export interface SkillsReferenceAudit {
  readonly findings: readonly SkillFinding[]
  readonly notes: readonly SkillFinding[]
  readonly skills: number
  readonly agents: number
  readonly files: number
  readonly addresses: number
  readonly tools: number
  readonly verbs: number
}

/** The whole audit over a repository root. */
export const auditSkillsReferences = async (
  root: string = REPO_ROOT,
  declared: readonly string[] = LAYER_CHILDREN['skills'] ?? [],
  vocabulary?: CliVocabulary
): Promise<SkillsReferenceAudit> => {
  const cli = vocabulary ?? (await loadCliVocabulary(root))
  const skillsRoot = join(root, 'src', 'skills')
  const entries = readdirSync(skillsRoot, { withFileTypes: true })
  const onDisk = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
  const agentStems = entries
    .filter((entry) => entry.isFile())
    .flatMap((entry) => {
      const stem = AGENT_FILE.exec(entry.name)?.[1]
      return stem === undefined ? [] : [stem]
    })
    .toSorted()
  const treeFindings: readonly SkillFinding[] = [
    ...onDisk
      .filter((name) => !declared.includes(name))
      .map((name) => ({
        path: `src/skills/${name}`,
        detail: 'not declared in LAYER_CHILDREN.skills',
      })),
    ...declared
      .filter((name) => !onDisk.includes(name))
      .map((name) => ({
        path: `src/skills/${name}`,
        detail: 'declared in LAYER_CHILDREN.skills but absent',
      })),
  ]

  const files = collectSkillsCorpus(root)
  const texts = new Map(files.map((path) => [path, readFileSync(join(root, path), 'utf8')]))

  const frontmatter = onDisk.map((name) => {
    const path = `src/skills/${name}/SKILL.md`
    const text = texts.get(path)
    const audit =
      text === undefined
        ? { findings: ['no SKILL.md'], notes: [] }
        : auditFrontmatter(name, parseFrontmatter(text))
    return {
      findings: audit.findings.map((detail) => ({ path, detail })),
      notes: audit.notes.map((detail) => ({ path, detail })),
    }
  })

  // Resolve each distinct request ONCE: the same address appears in several
  // skills, and the renderer is the expensive half of this check.
  const requests = files.flatMap((path) =>
    docsRequestsIn(texts.get(path) ?? '').map((found) => ({ path, ...found }))
  )
  const verdicts = new Map<string, boolean>()
  for (const { request } of requests) {
    const key = JSON.stringify(request)
    if (!verdicts.has(key)) verdicts.set(key, await resolves(request))
  }
  const addressFindings = requests
    .filter(({ request }) => verdicts.get(JSON.stringify(request)) === false)
    .map(({ path, span }) => ({ path, detail: `\`${span}\` — the manual refuses this address` }))

  const tools = files.flatMap((path) =>
    toolNamesIn(texts.get(path) ?? '').map((tool) => ({ path, ...tool }))
  )
  const toolFindings = tools
    .filter((tool) => !tool.published)
    .map(({ path, name }) => ({
      path,
      detail: `\`${name}\` — no config MCP tool ends in that suffix (published: ${[...TOOL_SUFFIXES].join(', ')})`,
    }))

  const verbSpans = files.flatMap((path) =>
    verbSpansIn(texts.get(path) ?? '').map((span) => ({ path, span }))
  )
  const verbFindings = verbSpans.flatMap(({ path, span }) => {
    const detail = verbFinding(span, cli)
    return detail === undefined
      ? []
      : [{ path: `${path}:${span.line}`, detail: `\`${span.span}\` — ${detail}` }]
  })

  const linkFindings = onDisk.flatMap((name) => {
    const path = `src/skills/${name}/SKILL.md`
    return brokenReferenceLinks(
      join(root, 'src', 'skills', name),
      texts.get(path) ?? '',
      existsSync
    ).map((detail) => ({ path, detail }))
  })

  const agentFindings = agentStems.flatMap((stem) => {
    const path = `src/skills/${stem}.agent.md`
    return auditAgentFile(stem, texts.get(path) ?? '', declared).map((detail) => ({ path, detail }))
  })

  const rendered = await renderSkillReferences(root)
  const generatedFindings = SKILL_REFERENCE_FILES.flatMap((path) => {
    const committed = existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : ''
    return [
      ...(committed.startsWith('<!-- generated by scripts/build/generate-skill-references.ts')
        ? []
        : [{ path, detail: 'missing the generator marker on line 1' }]),
      ...(committed === rendered.get(path)
        ? []
        : [{ path, detail: 'stale — run `bun run build:skill-references` and commit the result' }]),
    ]
  })

  return {
    findings: [
      ...treeFindings,
      ...frontmatter.flatMap((entry) => entry.findings),
      ...addressFindings,
      ...toolFindings,
      ...verbFindings,
      ...linkFindings,
      ...agentFindings,
      ...generatedFindings,
    ],
    notes: frontmatter.flatMap((entry) => entry.notes),
    skills: onDisk.length,
    agents: agentStems.length,
    files: files.length,
    addresses: verdicts.size,
    tools: tools.length,
    verbs: verbSpans.length,
  }
}

/** The one line a run prints first. */
export const summaryLine = (audit: SkillsReferenceAudit): string =>
  `Skills Reference Drift — walked ${audit.skills} skills and ${audit.agents} agent file(s) ` +
  `(${audit.files} files), resolved ` +
  `${audit.addresses} docs addresses, ${audit.tools} tool names, ${audit.verbs} sovrium invocations; ` +
  `${audit.findings.length} findings`

/** Entry point for `check-drift.ts`. */
export const runSkillsReferences = async (): Promise<DriftOutcome> => {
  const vocabulary = await loadCliVocabulary()
  await runAllCanaries(vocabulary)
  const audit = await auditSkillsReferences(undefined, undefined, vocabulary)
  assertFloor({
    check: CHECK,
    name: 'skill(s) walked',
    actual: audit.skills,
    min: 1,
    why: 'src/skills/ holds no skill, so every other assertion here passed over nothing.',
  })
  assertFloor({
    check: CHECK,
    name: 'docs address(es) resolved',
    actual: audit.addresses,
    min: 10,
    why: 'the span extractor stopped finding `sovrium docs` invocations the skills are full of.',
  })
  assertFloor({
    check: CHECK,
    name: '`sovrium` invocation(s) checked',
    actual: audit.verbs,
    min: 50,
    why: 'the verb extractor stopped finding the `sovrium <verb>` spans the skills are full of.',
  })
  censusLine(TAG, [
    `walked ${audit.skills} skill(s), ${audit.agents} agent file(s), ${audit.files} file(s)`,
    `resolved ${audit.addresses} distinct docs address(es)`,
    `checked ${audit.tools} tool name(s)`,
    `checked ${audit.verbs} \`sovrium\` invocation(s) against the dispatch tables ` +
      `and ${SUBVERB_HANDLER_COUNT} closed verb set(s)`,
    'not covered: evals/ (never shipped), flags, the second word of an open command ' +
      '(design-system, import, docs), prose claims beyond addresses, verbs, tool names and links',
  ])
  const notes =
    audit.notes.length === 0
      ? ''
      : `\n\nReport-only (${audit.notes.length}):\n${audit.notes.map((n) => `  ${n.path} — ${n.detail}`).join('\n')}`
  if (audit.findings.length === 0) {
    return { ok: true, report: `${summaryLine(audit)}${notes}` }
  }
  return {
    ok: false,
    report:
      `${summaryLine(audit)}\n\n` +
      'A skill tells an agent to do something the binary does not back. Fix the skill prose, ' +
      'or the product when the skill is right. There is no ignore list.\n\n' +
      audit.findings.map((f) => `  ${f.path} — ${f.detail}`).join('\n') +
      notes,
  }
}

if (import.meta.main) {
  const started = performance.now()
  const outcome = await runSkillsReferences()
  const report = `${outcome.report}\n(${Math.round(performance.now() - started)} ms)`
  if (outcome.ok) console.log(report)
  else printStderr(report)
  process.exit(outcome.ok ? 0 : 1)
}
