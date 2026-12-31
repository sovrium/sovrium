#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Comment Internal-Id Drift — a ratchet on the internal references written into
 * `src/` COMMENTS.
 *
 * A comment in `src/` is read by a contributor who opens the file a year later,
 * or for the first time. To them a sentence that leans on a spec id, a story id,
 * a wave label or a dated history note says less than it appears to. This gate
 * stops the count from growing, and holds each file at its baseline.
 *
 * ## What counts
 *
 * Three families, each counted per occurrence, in comments only (line and
 * block, read off the PARSED file so a string or a regex literal that looks
 * like a comment is never one):
 *
 *   - `internal-id` — {@link RECORD_ID}, the release canary's id grammar
 *     minus ADR ids (decision records, user stories, spec ids), which a
 *     comment may cite. Not a second list.
 *   - `planning-label` — the labels a work programme gives its steps: `W4`,
 *     `E-T12`, `batch 2`, or a numbered wave or round. They name a plan, not the code.
 *   - `history` — narration of how the code got here rather than what it does:
 *     an ISO date, `used to` (not the passive `is used to`), `formerly`,
 *     `historically`, `until recently`, and `was renamed/moved/removed/…`.
 *     `no longer` and `previously` are deliberately absent — most of their
 *     occurrences describe present behaviour ("the token is no longer valid").
 *
 * ## The ratchet
 *
 * `scripts/baselines/comment-internal-ids.json` holds a count per file. A file
 * whose count RISES fails, and so does a file absent from the baseline that
 * gains its first one. A count that FALLS is slack, reported and never a
 * failure, so an edit that happens to drop a reference is never punished;
 * lower the baseline with `--update-baseline`, which refuses to write while
 * any file is above its frozen count. There is no ignore list.
 *
 * Usage:
 *   bun run scripts/drift/check-comment-internal-ids.ts                    # check, print the total
 *   bun run scripts/drift/check-comment-internal-ids.ts --update-baseline  # lower the baseline to the tree
 *
 * Exit codes: 0 no file above its baseline, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { RECORD_ID } from '../lib/internal-reference'
import { collectComments, parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'comment-internal-ids.json')

const UPDATE_COMMAND = `bun run scripts/drift/check-comment-internal-ids.ts ${BASELINE_UPDATE_FLAG}`

// =============================================================================
// Patterns
// =============================================================================

export type Family = 'internal-id' | 'planning-label' | 'history'

export interface CommentPattern {
  readonly family: Family
  readonly regex: RegExp
}

export const COMMENT_PATTERNS: readonly CommentPattern[] = [
  { family: 'internal-id', regex: new RegExp(RECORD_ID.source, 'g') },
  { family: 'planning-label', regex: /\bW\d{1,2}\b|\bE-T\d+\b/g },
  { family: 'planning-label', regex: /\b(?:round|wave|batch)\s+\d+\b/gi },
  { family: 'history', regex: /\b20\d\d-[01]\d-[0-3]\d\b/g },
  {
    family: 'history',
    // A SUBJECT must precede it (`this route used to`), so the purpose clause
    // (`— used to enforce`, `(used to synthesise`) and the passive
    // (`is used to sign`) are not history.
    regex: /(?<=[\w`)]\s)(?<!\b(?:is|are|be|been|being|was|were|get|gets|got)\s)\bused to\b/gi,
  },
  { family: 'history', regex: /\b(?:formerly|historically|until recently)\b/gi },
  {
    family: 'history',
    regex: /\b(?:was|were) (?:renamed|moved|removed|replaced|extracted|deleted|retired)\b/gi,
  },
]

export type FamilyCounts = Readonly<Record<Family, number>>

const ZERO: FamilyCounts = { 'internal-id': 0, 'planning-label': 0, history: 0 }

const add = (a: FamilyCounts, b: FamilyCounts): FamilyCounts => ({
  'internal-id': a['internal-id'] + b['internal-id'],
  'planning-label': a['planning-label'] + b['planning-label'],
  history: a.history + b.history,
})

const totalOf = (counts: FamilyCounts): number =>
  counts['internal-id'] + counts['planning-label'] + counts.history

/** Per-family occurrence counts in one piece of COMMENT text. */
export const countCommentText = (comment: string): FamilyCounts =>
  COMMENT_PATTERNS.reduce<FamilyCounts>(
    (counts, pattern) => ({
      ...counts,
      [pattern.family]: counts[pattern.family] + [...comment.matchAll(pattern.regex)].length,
    }),
    ZERO
  )

/** Per-family counts over every comment of one source file. */
export const countSourceComments = (path: string, text: string): FamilyCounts => {
  const sourceFile = parseModule(path, text)
  return collectComments(sourceFile, text)
    .map((range) => countCommentText(text.slice(range.pos, range.end)))
    .reduce(add, ZERO)
}

// =============================================================================
// Corpus
// =============================================================================

/** Every `src/**` `.ts`/`.tsx` the gate reads: generated payloads excluded. */
export const collectSources = (root: string = REPO_ROOT): readonly string[] =>
  walkSync({ root: join(root, 'src'), extensions: ['.ts', '.tsx'] }).filter(
    (absolute) => !absolute.endsWith('.generated.ts')
  )

export interface Census {
  /** Repo-relative path → total count, files with zero omitted. */
  readonly byFile: Readonly<Record<string, number>>
  readonly byFamily: FamilyCounts
  readonly filesRead: number
}

export const takeCensus = (files: readonly string[] = collectSources()): Census => {
  const perFile = files.map((absolute) => {
    const counts = countSourceComments(absolute, readFileSync(absolute, 'utf8'))
    return [toRepoRelative(absolute), counts] as const
  })
  return {
    byFile: Object.fromEntries(
      perFile.flatMap(([file, counts]) => (totalOf(counts) > 0 ? [[file, totalOf(counts)]] : []))
    ),
    byFamily: perFile.map(([, counts]) => counts).reduce(add, ZERO),
    filesRead: files.length,
  }
}

// =============================================================================
// Ratchet
// =============================================================================

// A count: an integer, so a hand-edited `1.5` or `NaN` fails at the boundary.
const BaselineShape = Schema.Record(Schema.String, Schema.Int)

type Baseline = Readonly<Record<string, number>>

export interface Rise {
  readonly file: string
  readonly frozen: number
  readonly now: number
}

export interface Comparison {
  readonly rises: readonly Rise[]
  /** How far the tree sits below the baseline, summed over files that fell. */
  readonly slack: number
}

export const compareToBaseline = (
  current: Readonly<Record<string, number>>,
  baseline: Baseline
): Comparison => {
  const rises = Object.entries(current)
    .flatMap(([file, now]) => {
      const frozen = baseline[file] ?? 0
      return now > frozen ? [{ file, frozen, now }] : []
    })
    .toSorted((a, b) => a.file.localeCompare(b.file))
  const slack = Object.entries(baseline).reduce(
    (total, [file, frozen]) => total + Math.max(0, frozen - (current[file] ?? 0)),
    0
  )
  return { rises, slack }
}

export const formatRises = (rises: readonly Rise[]): string =>
  [
    `${rises.length} file(s) carry more internal references in their comments than the baseline allows:`,
    ...rises.map((rise) => `  ${rise.file}: ${rise.frozen} -> ${rise.now}`),
    '',
    '  Say what the code does and why, in words a reader outside the repository can follow:',
    '  drop the spec or story id, the wave/round/batch label, and the dated history note.',
    '  The baseline only ever goes down; it is never raised to admit a new reference.',
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a spec id in a line comment',
    input: '// asserted by APP-FORMS-209\nexport const a = 1\n',
    expect: 'flag',
    why: 'the shared id grammar no longer matches inside comments, so every count reads zero.',
  },
  {
    name: 'a wave label in a block comment',
    input: '/** Moved here in W6. */\nexport const a = 1\n',
    expect: 'flag',
    why: 'planning labels stopped matching, so the sweep cannot see them return.',
  },
  {
    name: 'a dated history note',
    input: '// Maintainer ruling, 2026-09-16: keep the moon.\nexport const a = 1\n',
    expect: 'flag',
    why: 'the history family stopped matching ISO dates.',
  },
  {
    name: 'an id inside a STRING, not a comment',
    input: "export const a = '// APP-FORMS-209 W6 batch 8 2026-09-16'\n",
    expect: 'silent',
    why: 'the scan is reading code as comments, so every literal that looks like one is counted.',
  },
  {
    name: 'passive "is used to" and a cipher suite',
    input:
      '// The key is used to sign AES-256-GCM payloads per W3C rules — used to verify.\nexport const a = 1\n',
    expect: 'silent',
    why: 'the patterns over-match ordinary prose, which inflates the baseline with noise the sweep cannot remove.',
  },
]

/** A floor on the `.ts`/`.tsx` files of `src/`. */
const MIN_FILES = 3000

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly files?: readonly string[]
  readonly baselinePath?: string
}

export interface RunResult extends DriftOutcome {
  readonly total: number
}

export const runCommentInternalIds = (options: RunOptions = {}): RunResult => {
  runCanaries(
    'check-comment-internal-ids',
    CANARIES,
    (input) => totalOf(countSourceComments('canary.ts', input)) > 0
  )

  const files = options.files ?? collectSources()
  if (options.files === undefined) {
    assertFloor({
      check: 'check-comment-internal-ids',
      name: '`.ts`/`.tsx` file(s) under src/',
      actual: files.length,
      min: MIN_FILES,
      why: 'the walk lost the tree, and an empty corpus has no references to count.',
    })
  }

  const census = takeCensus(files)
  const total = totalOf(census.byFamily)
  const baselinePath = options.baselinePath ?? BASELINE_PATH
  const counted =
    `${total} internal reference(s) in src/ comments across ${Object.keys(census.byFile).length} file(s) ` +
    `(${census.byFamily['internal-id']} id, ${census.byFamily['planning-label']} planning label, ` +
    `${census.byFamily.history} history)`

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, {
          check: 'check-comment-internal-ids',
          updateCommand: UPDATE_COMMAND,
        })
      : undefined
    const rises = existing === undefined ? [] : compareToBaseline(census.byFile, existing).rises
    if (rises.length > 0) {
      return {
        ok: false,
        total,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatRises(rises)}`,
      }
    }
    writeBaseline(baselinePath, census.byFile)
    return { ok: true, total, report: `Wrote the baseline: ${counted}.` }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: 'check-comment-internal-ids',
    updateCommand: UPDATE_COMMAND,
  })
  const frozen = Object.values(baseline).reduce((sum, count) => sum + count, 0)
  const { rises, slack } = compareToBaseline(census.byFile, baseline)

  censusLine('comment-ids', [
    `read the comments of ${census.filesRead} src/ file(s)`,
    counted,
    `baseline holds ${frozen}, slack ${slack}`,
    'not covered: *.generated.ts, string literals, markdown fragments (the release canary reads those)',
  ])

  const ok = rises.length === 0
  return { ok, total, report: ok ? '' : formatRises(rises) }
}

const main = (argv: readonly string[]): number => {
  const outcome = runCommentInternalIds({ rewriteBaseline: baselineUpdateRequested(argv) })
  if (outcome.report !== '') printStderr(outcome.report)
  console.log(`Comment internal references in src/: ${outcome.total}`)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
