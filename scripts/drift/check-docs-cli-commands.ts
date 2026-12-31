#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Docs CLI-Command Drift Checker
 *
 * Source of truth: the CLI's own dispatch table in `src/cli/index.ts`. Every
 * `sovrium <command>` invocation shown in the published docs must resolve to a
 * command the CLI actually dispatches. Derive the command set from the source,
 * derive the invocations from the markdown, compare, fail with the offenders.
 *
 * Runs as the 9th check inside the `scripts/quality/check-drift.ts` orchestrator (and
 * standalone via `bun run scripts/drift/check-docs-cli-commands.ts`).
 *
 * WHY THIS EXISTS
 *   Removal commits reliably clean up code and specs but not published prose.
 *   Three separate cases surfaced in one day: `sovrium agents install` and
 *   `sovrium agents list` stayed documented as working commands after the
 *   feature was removed, and
 *   a page linked into the section being deleted. A reader following the docs
 *   got "Unknown command". This gate makes that class fail at commit time.
 *
 * HOW THE COMMAND SET IS DERIVED
 *   `src/cli/index.ts` cannot be imported: it is a script whose module body
 *   reads `Bun.argv`, dispatches, and calls `process.exit` — importing it would
 *   RUN the CLI (and `start` boots a server and opens a database). So the two
 *   dispatch tables (`exitCommands`, `persistentCommands`) are read with the
 *   TypeScript compiler API: parse to an AST, take the object-literal keys. No
 *   execution, no database, deterministic, and far less brittle than a regex.
 *
 *   Invoking the built binary was rejected for a different reason: `sovrium
 *   --help` prints the curated HELP_TEXT, which is *documentation*, so
 *   validating docs against it is circular — and it is incomplete (HELP_TEXT
 *   lists 11 commands; the dispatch table has 15 keys, omitting the bare-word
 *   `help` and `version` aliases).
 *
 *   Argument RESOLUTION, by contrast, reuses the real `parseArgs` from
 *   `src/cli/runtime/dispatch.ts` — that module is pure (no top-level side effects), so
 *   importing it is safe and keeps this check from re-implementing the CLI's
 *   own rules. That is what makes `sovrium app.yaml` correctly resolve to the
 *   implicit `start` command rather than reading as a bogus `app.yaml` command.
 *
 * WHAT IT CHECKS
 *   `sovrium` invocations inside fenced code blocks AND inline code spans,
 *   where `sovrium` is the command being invoked (start of a fence line or of
 *   an inline span, after an optional `$ ` prompt and optional `VAR=value`
 *   environment prefixes).
 *
 *   Both surfaces are scanned deliberately. The one live violation this check
 *   found (`sovrium install`, in `automation-code-actions.md`) sits in an
 *   inline table cell, not a fence — scanning only fenced blocks would have
 *   missed it. The removed `agents` command, conversely, was documented as a
 *   fenced example, an inline-code heading, AND prose.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed by `log()` on every run, so a
 * green result is never mistaken for "the whole CLI surface is verified"):
 *   1. **Flags are not validated.** Deliberate, not an oversight. The CLI's
 *      only flag source of truth is the flat global allowlist in
 *      `src/cli/runtime/dispatch.ts` (`KNOWN_BOOLEAN_FLAGS` + `KNOWN_VALUE_FLAGS`),
 *      which is *permissive*, not *functional* — it says a token is accepted
 *      anywhere, not that it does anything for a given command. Both real
 *      historical flag-doc bugs sit in that blind spot: `sovrium reload
 *      --force` documented a flag that is real but `init`-only, and
 *      the `--target <dir>` row documented a flag that is still in
 *      the allowlist and still parsed into `ParsedArgs.targetPath` but is
 *      consumed by nothing. An allowlist-derived check ACCEPTS both. Catching
 *      them needs a per-command applicability table, which does not exist in
 *      the source — inventing one here would make this script its own source of
 *      truth and give it its own drift. Attribution is a second problem: the
 *      docs mix non-Sovrium flags into the same prose (`curl --header/--data`,
 *      CSS custom properties like `--color-primary`), so a flag scan needs to
 *      know which command a flag belongs to before it can judge it.
 *   2. **Subcommand verbs are not validated.** `sovrium admin create` is
 *      checked only as far as `admin`. The verbs are not tabulated anywhere —
 *      they are inline string comparisons inside the handlers
 *      (`subcommand !== 'create'` in `src/cli/admin.ts`,
 *      `subcommand !== 'generate'` in `src/cli/secret.ts`). The surface is two
 *      commands with one verb each, and both handlers already print correct
 *      usage on a wrong verb.
 *   3. **Prose mentions outside code markup are not scanned.** A command named
 *      in plain prose without backticks is not a copy-pasteable instruction.
 *   4. **Only the in-binary manual is scanned** (fragments and `src/docs/`); the
 *      website generated from it is outside this repository (ADR-038). Internal
 *      `docs/`, the READMEs, and `src/templates/` are not.
 *   5. **Exit codes, output, and behavior are not checked** — only that the
 *      command name dispatches. A documented command that exists but behaves
 *      differently than described is out of scope.
 *
 * IGNORE LIST
 *   `.docs-cli-ignore` (repo root), mirroring `.docs-links-ignore` and
 *   `.audit-ignore`: `source|command` pairs, one per line, each preceded by a
 *   `#` justification. It exists for the case where naming a NON-existent
 *   command is the whole point of the sentence — e.g. openapi.md's "There is no
 *   `sovrium openapi` CLI subcommand", which is useful prose that this check
 *   would otherwise flag forever.
 *
 * Usage:
 *   bun run scripts/drift/check-docs-cli-commands.ts [--quiet] [--list]
 *
 * Options:
 *   --quiet   suppress the success line (drift still prints)
 *   --list    print every unknown-command pair in `source|command` form, ready
 *             to paste into `.docs-cli-ignore` after adding a justification
 *
 * Exit codes: 0 every documented command dispatches (or is ignored), 1 drift,
 * 2 unexpected error (including: the dispatch table could not be located).
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adminRouteInventory } from '@/application/use-cases/admin/docs-lookup'
import { parseArgs } from '@/cli/runtime/dispatch'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { DISPATCH_TABLES, extractDispatchCommands } from '../lib/cli-dispatch-table'
import { DOCS_ROOTS, collectPublicProseCorpus } from '../lib/docs-corpus'
import { assertFloor } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import { posixRelative } from '../lib/posix-path'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const IGNORE_FILE = join(REPO_ROOT, '.docs-cli-ignore')
const CLI_ENTRY = join(REPO_ROOT, 'src/cli/index.ts')
/**
 * The documentation trees this gate walks.
 *
 * A LIST since ADR-035: the manual now lives beside the code as well as on the
 * website — `*.docs.md` fragments and the cross-cutting articles under
 * `src/docs/`. The roots are declared once in `scripts/lib/docs-corpus.ts`,
 * because a gate that silently stopped walking half the corpus would report
 * exactly what a clean corpus reports. Internal `docs/` stays out of scope.
 */

/**
 * Minimum plausible command count. If the AST walk finds both tables but comes
 * back with fewer keys than this, the table shape changed in a way the
 * extractor no longer understands — fail loudly rather than silently accept a
 * shrunken command set (which would flag every documented command at once and
 * read as a docs problem instead of a tooling problem).
 */
const MIN_EXPECTED_COMMANDS = 8

/** The binary name whose invocations this check validates. */
const CLI_NAME = 'sovrium'

/** Fenced code block; group 1 is the block body. */
const FENCE_RE = /```[^\n]*\n([\s\S]*?)```/g

/** Inline code span (single or double backtick); group 1/2 is the body. */
const INLINE_CODE_RE = /``([^`]+)``|`([^`\n]+)`/g

/** A leading shell prompt, stripped before the command is read. */
const PROMPT_RE = /^[$>]\s+/

/**
 * Leading `VAR=value` environment assignments, stripped so the command token
 * that follows is reachable — the docs show `APP_SCHEMA='…' sovrium start`.
 */
const ENV_PREFIX_RE = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s+)+/

/** Shell operators that end the current command; everything after is dropped. */
const SHELL_BREAK_RE = /\s(?:\|\||&&|[|;&#])|[|;#]|>>?/

/** Shell-aware-enough tokenizer: quoted runs stay whole, then quotes come off. */
const TOKEN_RE = /'[^']*'|"[^"]*"|\S+/g

/**
 * A usage-synopsis placeholder rather than a command: `sovrium [command]
 * [config] [flags]` in cli.md, or an angle-bracket metavariable. Handled
 * structurally instead of by ignore entry — the `[x]`/`<x>` convention is
 * universal in usage lines, so a rule generalizes where an ignore pair would
 * have to be re-added for every new synopsis.
 */
const PLACEHOLDER_RE = /^[[<]/

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  'flags NOT validated (allowlist is permissive, not per-command — see header)',
  'subcommand verbs NOT validated (admin create / secret generate)',
  'prose mentions outside code markup not scanned',
  'only the public prose scanned — src/**/*.docs.md, src/docs/** and the Agent Skills under ' +
    'src/skills/ (never their evals/; not internal docs/, ' +
    'README, src/templates/; the published website is generated from this manual in its own repository)',
  'command behavior/exit codes not checked, only that the name dispatches',
]

/**
 * Re-exported from `scripts/lib/cli-dispatch-table.ts`, which owns it since the
 * skill-reference generator became its second reader.
 */
export { extractDispatchCommands } from '../lib/cli-dispatch-table'

// =============================================================================
// Types
// =============================================================================

/** One documented invocation whose command the CLI does not dispatch. */
export interface CommandFinding {
  /** Repo-relative path of the markdown file containing the invocation. */
  readonly source: string
  /** The unresolved command name, as the CLI's own parser resolved it. */
  readonly command: string
  /** The invocation exactly as written, for the report. */
  readonly invocation: string
}

// =============================================================================
// Pure helpers (unit-tested)
// =============================================================================

/** Serialize a finding to its `.docs-cli-ignore` key. */
export const findingKey = (finding: CommandFinding): string =>
  `${finding.source}|${finding.command}`

/**
 * True when the resolved command is a usage-synopsis metavariable (`[command]`,
 * `<command>`) rather than a literal command name. Pure.
 */
export const isPlaceholderCommand = (command: string): boolean => PLACEHOLDER_RE.test(command)

/**
 * Parse `.docs-cli-ignore` into a set of `source|command` keys.
 * `#` comments and blank lines are dropped. Pure.
 */
export const parseIgnoreList = (text: string): ReadonlySet<string> => {
  const keys = new Set<string>()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    keys.add(line)
  }
  return keys
}

/**
 * Strip surrounding single/double quotes from one token. Pure.
 */
const unquote = (token: string): string =>
  (token.startsWith("'") && token.endsWith("'")) || (token.startsWith('"') && token.endsWith('"'))
    ? token.slice(1, -1)
    : token

/**
 * Reduce one candidate command line to the argv the CLI would receive, or
 * `null` when the line is not a `sovrium` invocation at all.
 *
 * Requires `sovrium` to be the command being invoked — at the start (after an
 * optional prompt and optional env assignments) and followed by whitespace or
 * end of string. That boundary is what keeps `scoop bucket add sovrium
 * https://…`, `brew install sovrium/tap/sovrium`, and a bare `sovrium.com` out
 * of the results without needing ignore entries. Pure.
 */
export const extractInvocationArgv = (line: string): readonly string[] | null => {
  const withoutPrompt = line.trim().replace(PROMPT_RE, '')
  const withoutEnv = withoutPrompt.replace(ENV_PREFIX_RE, '')

  if (!withoutEnv.startsWith(CLI_NAME)) return null
  const rest = withoutEnv.slice(CLI_NAME.length)
  // `sovrium` must be a whole token: end of line, or whitespace before args.
  if (rest !== '' && !/^\s/.test(rest)) return null

  // Drop anything after a shell operator — `sovrium schema | jq` invokes only
  // `sovrium schema`.
  const breakMatch = SHELL_BREAK_RE.exec(rest)
  const argsPart = breakMatch === null ? rest : rest.slice(0, breakMatch.index)

  return [...(argsPart.match(TOKEN_RE) ?? [])].map(unquote)
}

/**
 * Collect every candidate command line from one markdown document: the lines of
 * each fenced code block, plus each inline code span outside those fences. Pure.
 */
export const extractCandidateLines = (markdown: string): readonly string[] => {
  const candidates: string[] = []

  // Fenced blocks: every line is a potential invocation.
  for (const match of markdown.matchAll(FENCE_RE)) {
    const body = match[1] ?? ''
    for (const line of body.split('\n')) {
      if (line.trim() !== '') candidates.push(line)
    }
  }

  // Inline spans, from markdown with the fences blanked so fenced content is
  // not re-read as inline code (backtick runs inside a fence would confuse it).
  const withoutFences = markdown.replace(FENCE_RE, (block) => block.replace(/[^\n]/g, ' '))
  for (const match of withoutFences.matchAll(INLINE_CODE_RE)) {
    const body = match[1] ?? match[2] ?? ''
    if (body.trim() !== '') candidates.push(body)
  }

  return candidates
}

/**
 * Format the failure report. Groups findings by source file and prints the
 * remediation verbatim, because `check-drift.ts` surfaces this text. Pure.
 */
export const formatFindings = (findings: readonly CommandFinding[]): string => {
  if (findings.length === 0) {
    return 'Every documented sovrium command dispatches (no drift).'
  }

  const bySource = new Map<string, CommandFinding[]>()
  for (const finding of findings) {
    const list = bySource.get(finding.source) ?? []
    list.push(finding)
    bySource.set(finding.source, list)
  }

  const lines: string[] = [
    `Documented CLI commands that do not exist: ${findings.length} in ${bySource.size} file(s).`,
    '',
    'Each of these tells a reader to run a command the CLI does not dispatch;',
    'following the docs produces "Unknown command". Fix the docs to name a real',
    'command (the dispatch tables are exitCommands + persistentCommands in',
    'src/cli/index.ts), or delete the instruction if the feature is gone.',
    '',
    'If naming a NON-existent command is the point of the sentence (e.g. "there',
    'is no `sovrium openapi` subcommand"), add the pair to .docs-cli-ignore',
    'WITH a # justification line above it.',
    '',
    'List the pairs in ignore-file form:',
    '  bun run scripts/drift/check-docs-cli-commands.ts --list',
    '',
  ]

  for (const source of [...bySource.keys()].sort()) {
    lines.push(`  ${source}`)
    const seen = new Set<string>()
    for (const finding of bySource.get(source)!) {
      const label = `    -> ${finding.command}   (as written: "${finding.invocation}")`
      if (seen.has(label)) continue
      seen.add(label)
      lines.push(label)
    }
  }

  return lines.join('\n').trimEnd()
}

// =============================================================================
// Filesystem shell
// =============================================================================

/**
 * Collect every public-prose `.md` file across {@link DOCS_ROOTS}, repo-relative —
 * the manual AND the Agent Skills (ADR-035 A2), which make the same claims.
 */
const collectDocFiles = async (roots: readonly string[] = DOCS_ROOTS): Promise<readonly string[]> =>
  collectPublicProseCorpus(roots)

/**
 * Read the CLI's dispatch tables. Throws when the tables cannot be located —
 * that is a tooling failure, not a docs failure, and must not be reported as
 * "every documented command is broken".
 */
export const loadDispatchCommands = async (): Promise<ReadonlySet<string>> => {
  const source = await readFile(CLI_ENTRY, 'utf8')
  const { commands, tablesFound } = extractDispatchCommands(source)

  const missing = DISPATCH_TABLES.filter((table) => !tablesFound.includes(table))
  if (missing.length > 0) {
    throw new Error(
      `could not locate dispatch table(s) [${missing.join(', ')}] as object literals in ` +
        `src/cli/index.ts. The command dispatch shape changed; update ` +
        `DISPATCH_TABLES / extractDispatchCommands in scripts/lib/cli-dispatch-table.ts.`
    )
  }
  assertFloor({
    check: 'check-docs-cli-commands',
    name: 'command(s) extracted from src/cli/index.ts',
    actual: commands.length,
    min: MIN_EXPECTED_COMMANDS,
    why:
      'The dispatch table shape likely changed; update extractDispatchCommands in ' +
      'scripts/lib/cli-dispatch-table.ts.',
  })

  return new Set(commands)
}

/** Scan the published docs and return every unknown, non-ignored command. */
export const findUnknownCommands = async (
  files: readonly string[],
  known: ReadonlySet<string>,
  ignore: ReadonlySet<string>
): Promise<readonly CommandFinding[]> => {
  const findings: CommandFinding[] = []

  for (const rel of files) {
    const markdown = await readFile(join(REPO_ROOT, rel), 'utf8')
    const seen = new Set<string>()

    for (const line of extractCandidateLines(markdown)) {
      const argv = extractInvocationArgv(line)
      if (argv === null) continue

      // Resolve exactly as the CLI does — implicit `start`, config-file
      // positionals, noun-verb dispatch, and the --help/--version early exit.
      const { command } = parseArgs(argv)
      if (known.has(command)) continue
      if (isPlaceholderCommand(command)) continue

      const finding: CommandFinding = {
        source: rel,
        command,
        invocation: line.trim(),
      }
      const key = findingKey(finding)
      if (ignore.has(key)) continue
      if (seen.has(key)) continue
      seen.add(key)
      findings.push(finding)
    }
  }

  return findings
}

// =============================================================================
// The console route tables `sovrium docs admin <page>` reads
// =============================================================================

/**
 * The fewest console route rows a healthy read finds. Each console fragment
 * has one row per served `/_admin` page, plus the design-system overview row.
 * The console only gains pages.
 */
export const MIN_ADMIN_ROUTE_ROWS = 35

/**
 * `sovrium docs admin <page>` answers from the console fragments' own TABLE
 * ROWS, ``| `/_admin/…` | what the page is |`` (`adminRouteInventory`,
 * `ADMIN_ROUTE_ROW` in `src/application/use-cases/admin/docs-lookup.ts`), not
 * from the preset, so the command stays offline and off the boot graph. Nothing
 * on the manual's side says so: a rewrite of those tables into lists keeps every
 * prose gate green and leaves the command refusing every page. This is the
 * check that says it, with the fix, on the run that breaks it. Pure over the
 * texts it is given.
 */
export const adminRouteTableFinding = (
  fragments: readonly { readonly path: string; readonly body: string }[]
): string | undefined => {
  const rows = adminRouteInventory(
    fragments.map(({ path, body }) => ({ address: path, title: '', body, documents: [] }))
  )
  if (rows.length >= MIN_ADMIN_ROUTE_ROWS) return undefined
  const holders = [...new Set(rows.map((row) => row.article))]
  return [
    `Console route tables: ${rows.length} \`| \`/_admin/…\` | summary |\` row(s) across ` +
      `${fragments.length} console fragment(s), floor ${MIN_ADMIN_ROUTE_ROWS}` +
      (holders.length > 0 ? ` (found in ${holders.join(', ')})` : '') +
      '.',
    '  `sovrium docs admin <page>` reads these TABLE ROWS (ADMIN_ROUTE_ROW in',
    '  src/application/use-cases/admin/docs-lookup.ts): one row per served console page,',
    '  the route in a code span in the first cell, what the page is in the second.',
    '  Keep the route inventory of admin-console-pages.docs.md and',
    '  design-system-console.docs.md as such a table, or change the reader in the same commit.',
  ].join('\n')
}

const readConsoleFragments = async (): Promise<
  readonly { readonly path: string; readonly body: string }[]
> =>
  Promise.all(
    walkSync({ root: join(REPO_ROOT, 'src', 'admin'), extensions: ['.docs.md'] }).map(
      async (path) => ({ path: posixRelative(REPO_ROOT, path), body: await readFile(path, 'utf8') })
    )
  )

// =============================================================================
// Entry points
// =============================================================================

/**
 * Run the docs CLI-command drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runDocsCliCommandsDrift = async (): Promise<DriftOutcome> => {
  const ignoreText = existsSync(IGNORE_FILE) ? await readFile(IGNORE_FILE, 'utf8') : ''
  const ignore = parseIgnoreList(ignoreText)
  const known = await loadDispatchCommands()
  const files = await collectDocFiles()
  const findings = await findUnknownCommands(files, known, ignore)

  // Announce the scope limits on EVERY run, pass or fail. The orchestrator only
  // surfaces `report` on failure, so a silent pass here would read as "the
  // documented CLI surface is fully verified" — which is not what this checks.
  scopeNote(
    'docs-cli-commands',
    `  Docs CLI Command Drift scope — ${known.size} dispatched command(s) vs ` +
      `${files.length} published doc(s); not covered: ${SCOPE_NOTES.join('; ')} ` +
      `(${ignore.size} ignored pair(s) in .docs-cli-ignore).`
  )

  const routeTables = adminRouteTableFinding(await readConsoleFragments())
  const report = formatFindings(findings)
  return {
    ok: findings.length === 0 && routeTables === undefined,
    report: routeTables === undefined ? report : `${report}\n\n${routeTables}`,
  }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const list = process.argv.includes('--list')

  const ignoreText = existsSync(IGNORE_FILE) ? await readFile(IGNORE_FILE, 'utf8') : ''
  const ignore = parseIgnoreList(ignoreText)
  const known = await loadDispatchCommands()
  const files = await collectDocFiles()
  const findings = await findUnknownCommands(files, known, ignore)

  if (list) {
    for (const finding of findings) console.log(findingKey(finding))
    process.exit(findings.length === 0 ? 0 : 1)
  }

  if (findings.length > 0) {
    printStderr(formatFindings(findings))
    process.exit(1)
  }

  if (!quiet) {
    console.log(formatFindings(findings))
    console.log(`Dispatched commands (${known.size}): ${[...known].sort().join(', ')}`)
    scopeNote('docs-cli-commands', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
    console.log(`Ignored pairs: ${ignore.size} (see .docs-cli-ignore).`)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-docs-cli-commands failed: ${message}`)
    process.exit(2)
  })
}
