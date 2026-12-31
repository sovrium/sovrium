#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Dead Option Census — does anything in the engine read this option?
 *
 * An option the schema accepts and no code reads is a promise the engine does
 * not keep: the author sets it, `sovrium validate` says yes, and nothing
 * happens. This census lists the candidates on every run.
 *
 * ## ENFORCING (ADR-039 D2r)
 *
 * A NAME is a weak proof of a read: a common word resolves everywhere, and a
 * name read only through a computed key resolves nowhere. So the census
 * restricts itself to the names where the signal is strong. The options with
 * no reader are each pinned by name in {@link PINNED_UNREAD} with a written
 * reason.
 *
 *   - An unread option that is not pinned FAILS: give it a reader, put it in
 *     the removal table (ADR-039 D2r), or pin it with its reason.
 *   - A pin whose option is now read (or gone) FAILS as stale: delete the row
 *     in the commit that adds the reader. The list only shrinks.
 *   - A pin whose reason is shorter than {@link MIN_PIN_REASON_LENGTH}, or a
 *     name pinned twice, FAILS.
 *
 * ## The contract
 *
 *   - **Candidates**: every property of `AppSchema` (the shared identity walk,
 *     open records entered) whose name is compound camelCase — a lowercase
 *     head, then a capital — and at least {@link MIN_NAME_LENGTH} characters.
 *     `enabled`, `label`, `name` are out: they resolve everywhere.
 *   - **Readers**: every identifier-shaped token of every non-test, non-generated
 *     `.ts`/`.tsx` under `src/`, minus the data trees `src/admin`, `src/templates`,
 *     `src/library`, which USE options rather than read them, and `src/docs`,
 *     `src/skills`, which DESCRIBE them (a manual section's `keywords` list may name
 *     an option nothing reads). A string literal and a comment count as tokens
 *     there: the census errs on the side of calling an option read.
 *   - **The schema tree** (`src/domain/models/app/**`) DECLARES every option,
 *     so a bare token there proves nothing. Its `*-service.ts` and
 *     `*-validation.ts` modules count in full; every other file counts only its
 *     MEMBER READS (`retry?.initialDelay`, `payload.includeMetadata`), with
 *     comments, string literals and `makeFilter(...)` refinements blanked first
 *     (a refinement reading `repliesOnly` keeps the config valid; it does not
 *     make the engine act on it). A declaration file often carries its own
 *     resolver beside the schema (`resolveRetryPolicy` in
 *     `tables/webhooks/retry.ts`, `customizeWebhookData` in
 *     `tables/webhooks/payload.ts`).
 *   - **Finding**: a candidate name with no token anywhere in the readers.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-dead-schema-options.ts` (standalone)
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-dead-schema-options`)
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { astOf, type SchemaNode } from '@/domain/models/app/design/type-introspection'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { walkSchema } from '../lib/drift/app-schema-walk'
import { type Canary, canaryCensus, runCanaries } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-dead-schema-options'

/** A shorter compound name (`maxRows`) is too often a local variable to mean anything. */
export const MIN_NAME_LENGTH = 8

/** Compound camelCase: a lowercase head, then a capital. */
export const isCandidateName = (name: string): boolean =>
  name.length >= MIN_NAME_LENGTH && /^[a-z][a-z0-9]*[A-Z]/.test(name)

/** The `src/` subtrees whose files DECLARE or USE options rather than read them. */
const DATA_TREES: readonly string[] = [
  'src/admin/',
  'src/templates/',
  'src/library/',
  'src/docs/',
  'src/skills/',
]
const SCHEMA_TREE = 'src/domain/models/app/'

/**
 * How a repo-relative `src/` file counts as a reader. Pure.
 *   - `none`: not a reader (tests, generated files, data trees).
 *   - `tokens`: every identifier-shaped token counts.
 *   - `member-reads`: a schema declaration file; only member reads count.
 */
export type ReaderKind = 'none' | 'tokens' | 'member-reads'

export const readerKindOf = (rel: string): ReaderKind => {
  if (/\.(test|spec)\.tsx?$/.test(rel) || /\.generated\.tsx?$/.test(rel)) return 'none'
  if (DATA_TREES.some((tree) => rel.startsWith(tree))) return 'none'
  if (rel.startsWith(SCHEMA_TREE) && !/-(service|validation)\.ts$/.test(rel)) {
    return 'member-reads'
  }
  return 'tokens'
}

/** Whether a repo-relative `src/` file counts as a reader at all. Pure. */
export const isReaderFile = (rel: string): boolean => readerKindOf(rel) !== 'none'

/** Every identifier-shaped token of one source text. */
export const tokensOf = (text: string): readonly string[] => text.match(/[A-Za-z_$][\w$]*/g) ?? []

/**
 * The source with every comment and string literal blanked to spaces, so an
 * annotation that NAMES an option (`description: '... retry.maxDelay ...'`)
 * is not taken for a read. A lexer, not a parser: a regex literal holding a
 * quote can desynchronise it, which errs toward blanking code, never toward
 * inventing a read. Pure.
 */
export const codeOnly = (text: string): string => {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    const char = text[i] ?? ''
    const next = text[i + 1] ?? ''
    const end =
      char === '/' && next === '/'
        ? text.indexOf('\n', i)
        : char === '/' && next === '*'
          ? blockCommentEnd(text, i)
          : char === "'" || char === '"' || char === '`'
            ? closingQuote(text, i)
            : -2
    if (end === -2) {
      out.push(char)
      i += 1
      continue
    }
    const stop = end < 0 ? text.length - 1 : end
    out.push(' '.repeat(stop - i + 1))
    i = stop + 1
  }
  return out.join('')
}

const blockCommentEnd = (text: string, start: number): number => {
  const close = text.indexOf('*/', start + 2)
  return close < 0 ? -1 : close + 1
}

const closingQuote = (text: string, start: number): number => {
  const quote = text[start]
  let i = start + 1
  while (i < text.length) {
    if (text[i] === '\\') i += 2
    else if (text[i] === quote) return i
    else i += 1
  }
  return -1
}

/**
 * The code with every `makeFilter(...)` argument blanked. A schema refinement
 * reads the options it checks (`filter.topLevelOnly && filter.repliesOnly`),
 * and that read keeps the config valid; it does not make the engine act on
 * the option. Paren-balanced over {@link codeOnly} output. Pure.
 */
export const withoutRefinements = (code: string): string => {
  const out = code.split('')
  for (const match of code.matchAll(/\bmakeFilter\s*\(/g)) {
    const open = (match.index ?? 0) + match[0].length - 1
    let depth = 0
    for (let i = open; i < code.length; i += 1) {
      depth += code[i] === '(' ? 1 : code[i] === ')' ? -1 : 0
      out[i] = code[i] === '\n' ? '\n' : ' '
      if (depth === 0) break
    }
  }
  return out.join('')
}

/**
 * The names a schema declaration file reads as a member (`a.name`, `a?.name`):
 * code only, refinements excluded. Pure.
 */
export const memberReadsOf = (text: string): readonly string[] =>
  [...withoutRefinements(codeOnly(text)).matchAll(/\??\.\s*([A-Za-z_$][\w$]*)/g)].map(
    (match) => match[1] ?? ''
  )

/** The reader names of one file, by its kind. Pure. */
export const readerNamesOf = (kind: ReaderKind, text: string): readonly string[] =>
  kind === 'tokens' ? tokensOf(text) : kind === 'member-reads' ? memberReadsOf(text) : []

/** A candidate with no reader, and the first path the walk met it at. */
export interface DeadOption {
  readonly name: string
  readonly path: string
}

/** Every candidate name of a schema root, with its first path. Sorted by name. */
export const candidatesOf = (root: SchemaNode | undefined): readonly DeadOption[] => {
  const first = new Map<string, string>()
  walkSchema(
    root,
    {
      onProperty: ({ name, path }) => {
        if (isCandidateName(name) && !first.has(name)) first.set(name, path)
      },
    },
    { indexSignatures: true }
  )
  return [...first]
    .map(([name, path]) => ({ name, path }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** The candidates no reader token names. Pure. */
export const unreadOf = (
  candidates: readonly DeadOption[],
  tokens: ReadonlySet<string>
): readonly DeadOption[] => candidates.filter((candidate) => !tokens.has(candidate.name))

/** An option accepted with no reader yet, kept by a recorded decision. */
export interface PinnedUnread {
  readonly name: string
  readonly reason: string
}

/** The shortest pin reason accepted: a reason is a sentence, not a label. */
export const MIN_PIN_REASON_LENGTH = 20

/**
 * The options the schema accepts and no engine file reads yet, each kept on
 * purpose. A row leaves in the commit that gives the option a reader (the gate
 * then fails on it as stale); a row is never added to make a new option pass.
 */
export const PINNED_UNREAD: readonly PinnedUnread[] = [
  {
    name: 'expectedData',
    reason:
      'delay/webhook `props.expectedData` is validated but never checked against the callback payload: needs a reader, recorded follow-up',
  },
  {
    name: 'repliesOnly',
    reason:
      'comment trigger `filter.repliesOnly` is read only by the refinement refusing it beside topLevelOnly; the trigger never filters on it: needs a reader, recorded follow-up',
  },
  {
    name: 'topLevelOnly',
    reason:
      'comment trigger `filter.topLevelOnly` is read only by the refinement refusing it beside repliesOnly; the trigger never filters on it: needs a reader, recorded follow-up',
  },
]

/** How the unread options compare with the pins. */
export interface DeadVerdict {
  /** Unread and not pinned: each FAILS. */
  readonly unpinned: readonly DeadOption[]
  /** Pinned but read (or no longer a candidate): each FAILS until its row is deleted. */
  readonly stalePins: readonly PinnedUnread[]
  /** Pins whose reason is too short to be one. */
  readonly thinPins: readonly PinnedUnread[]
  /** Names pinned more than once. */
  readonly duplicatePins: readonly string[]
}

/** Judge the unread options against the pins. Pure. */
export const judgeDead = (
  dead: readonly DeadOption[],
  pins: readonly PinnedUnread[] = PINNED_UNREAD
): DeadVerdict => {
  const pinned = new Set(pins.map((pin) => pin.name))
  const unread = new Set(dead.map((option) => option.name))
  return {
    unpinned: dead.filter((option) => !pinned.has(option.name)),
    stalePins: pins.filter((pin) => !unread.has(pin.name)),
    thinPins: pins.filter((pin) => pin.reason.trim().length < MIN_PIN_REASON_LENGTH),
    duplicatePins: [
      ...new Set(
        pins.map((pin) => pin.name).filter((name, index, all) => all.indexOf(name) !== index)
      ),
    ],
  }
}

/** Whether a verdict passes the gate. */
export const deadVerdictPasses = (verdict: DeadVerdict): boolean =>
  verdict.unpinned.length === 0 &&
  verdict.stalePins.length === 0 &&
  verdict.thinPins.length === 0 &&
  verdict.duplicatePins.length === 0

/**
 * Canaries on the classifier: a name a reader holds is read, one it does not
 * is unread, and a short or single-word name is never a candidate. Input is
 * `[option name, reader source]`; `true` means "reported as dead".
 */
const CANARIES: readonly Canary<readonly [string, string]>[] = [
  {
    name: 'unread compound option',
    input: ['retiredKnobOption', 'const x = config.otherOption'],
    expect: 'flag',
    why: 'an option no reader names is no longer reported, so every dead option reads as read.',
  },
  {
    name: 'read through a property access',
    input: ['readKnobOption', 'const x = config.readKnobOption ?? 1'],
    expect: 'silent',
    why: 'the tokenizer no longer sees a property access, so every option reads as dead.',
  },
  {
    name: 'single word is no candidate',
    input: ['enabledness', ''],
    expect: 'silent',
    why: 'a single-word name is a candidate, and the list drowns in common words.',
  },
]

const flagsInFixture = ([name, source]: readonly [string, string]): boolean =>
  unreadOf(
    candidatesOf(astOf(Schema.Struct({ [name]: Schema.optional(Schema.String) }))),
    new Set(tokensOf(source))
  ).length > 0

/**
 * Floors on the reader files and the candidate names, ~20 % below their
 * counts; the finding count is never floored (it shrinks on success).
 */
const MIN_READER_FILES = 5400
const MIN_CANDIDATES = 560

export const runDeadSchemaOptions = (): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flagsInFixture)

  const files = walkSync({
    root: join(REPO_ROOT, 'src'),
    extensions: ['.ts', '.tsx'],
    filter: (absolute) => isReaderFile(toPosixPath(relative(REPO_ROOT, absolute))),
  })
  const tokens = new Set<string>()
  for (const file of files) {
    const kind = readerKindOf(toPosixPath(relative(REPO_ROOT, file)))
    for (const token of readerNamesOf(kind, readFileSync(file, 'utf8'))) tokens.add(token)
  }
  const candidates = candidatesOf(astOf(AppSchema))
  const dead = unreadOf(candidates, tokens)
  const verdict = judgeDead(dead)
  const ok = deadVerdictPasses(verdict)

  assertFloor({
    check: CHECK,
    name: 'reader file(s) tokenized under src/',
    actual: files.length,
    min: MIN_READER_FILES,
    why: 'an empty reader walk reports every option as dead.',
  })
  assertFloor({
    check: CHECK,
    name: 'candidate option name(s) in AppSchema',
    actual: candidates.length,
    min: MIN_CANDIDATES,
    why: 'a walk that reads no properties reports a schema with no dead option.',
  })

  censusLine('dead-options', [
    `${candidates.length} compound option name(s) of ${MIN_NAME_LENGTH}+ characters, read against ` +
      `the tokens of ${files.length} src/ file(s) (data trees, tests and generated files excluded; ` +
      'schema declaration files count member reads only)',
    `${dead.length} with no reader token (${dead.length - verdict.unpinned.length} pinned, ` +
      `${verdict.unpinned.length} unpinned); ${verdict.stalePins.length} stale pin(s)`,
    canaryCensus(CANARIES),
    'ENFORCING — an unpinned unread option, a stale pin or a reasonless pin fails',
    'not covered: single-word names; an option read only through a computed key or, inside the ' +
      'schema tree, only by destructuring; a token in a comment or string outside the schema tree ' +
      'that is not a real read (counted as read)',
  ])

  const lines = [
    `Dead Option Census — ${dead.length} option name(s) with no reader in src/, ` +
      `${PINNED_UNREAD.length} pinned (ENFORCING).`,
  ]
  if (verdict.unpinned.length > 0) {
    lines.push(
      '',
      '  Each is accepted by `sovrium validate` and named by no engine file. Give it a reader,',
      '  put it in the removal table (ADR-039 D2r), or pin it in PINNED_UNREAD with its reason',
      '  (a decision for product-specs-architect):'
    )
    for (const option of verdict.unpinned) lines.push(`    ${option.name}    (at ${option.path})`)
  }
  for (const pin of verdict.stalePins) {
    lines.push(`  \`${pin.name}\` is pinned but now read (or gone): delete its PINNED_UNREAD row`)
  }
  for (const pin of verdict.thinPins) {
    lines.push(`  \`${pin.name}\` has a pin reason under ${MIN_PIN_REASON_LENGTH} characters`)
  }
  for (const name of verdict.duplicatePins) lines.push(`  \`${name}\` is pinned twice`)
  return { ok, report: lines.join('\n') }
}

if (import.meta.main) {
  const outcome = runDeadSchemaOptions()
  printStderr(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
