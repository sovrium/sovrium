#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Docs Readability: a REPORT-ONLY ratchet on how well the in-binary manual
 * serves an AI that retrieves it.
 *
 * The manual is written for AI readers only, and the weakest supported reader
 * is a small model holding 8K to 32K tokens of context. What decides whether
 * such a reader can use an article is not how a paragraph reads to a person
 * but whether one retrieval fits its budget, holds a config it can copy, and
 * says up front which requests it answers. This gate measures retrieval. The
 * contract it holds the manual to is
 * `docs/architecture/patterns/reference-prose.md` §2 (the article shape) and
 * §8 (the targets).
 *
 * ## What it reports, per file
 *
 * Every number is taken on the SOURCE file, every byte of it: a `:::details`
 * block is printed in full by `sovrium docs`, so an AI reads it like any other
 * line.
 *
 *   - `bytes`: the file's size in UTF-8 bytes;
 *   - `largestSection`: the size of its largest section, a section being the
 *     text from one `## ` heading (outside a fence) to the next, the text before
 *     the first one counting as a section of its own;
 *   - `noExample`: 1 when the file holds no example fence (a fence tagged with
 *     one of {@link EXAMPLE_LANGUAGES}: a config or a command), 0 otherwise;
 *   - `noIntent`: 1 when the file's first prose line (after the title, the
 *     `> description` and any HTML comment) is not the intent line, which opens
 *     with "Use when" (bold or not), 0 otherwise.
 *
 * ## Targets
 *
 * {@link ARTICLE_MAX_BYTES} for a fragment or an article, {@link USE_CASE_MAX_BYTES}
 * for a use case under `src/docs/use-cases/`, {@link SECTION_MAX_BYTES} for any
 * section, and an example and an intent line in every file. The cross-model evals
 * confirm or move these numbers.
 *
 * ## The ratchet
 *
 * `scripts/baselines/docs-readability.json` holds one record per file that
 * MISSES a target, with its numbers. A file absent from it must meet every
 * target; a baselined file may not get worse than its record on any metric
 * that is over target (the ceiling of a metric is the larger of its target and
 * its frozen value). A file that meets every target leaves the baseline on the
 * next `--update-baseline`, which refuses to write while anything rose, so the
 * record only ever goes down.
 *
 * REPORT-ONLY: a rise is printed as a WOULD-FAIL line and the gate returns
 * `ok: true`. The canaries and the two floors (the files walked, and the share
 * of them in which the section reader finds a `## ` heading) are not
 * report-only: a broken instrument throws.
 *
 * Not covered: what the renderer ADDS at read time (the option tables a
 * `sovrium:options` directive expands, the Behaviour block rendered from the
 * user stories), which is what one `sovrium docs <address>` really returns;
 * the schema annotations; the Agent Skills; and whether the intent line names
 * the phrasings people actually use.
 *
 * Usage:
 *   bun run scripts/drift/check-docs-readability.ts                    # report against the baseline
 *   bun run scripts/drift/check-docs-readability.ts --explain <path>   # one file's numbers and sections
 *   bun run scripts/drift/check-docs-readability.ts --update-baseline  # lower the baseline to the tree
 *
 * Exit codes: 0 always for the report, 1 when `--update-baseline` refuses.
 *
 * Wiring: registered in the Global Drift Check gate as "Docs Readability"
 * (`scripts/quality/check-drift.ts`). Skip flag: `--skip-docs-readability`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { isManualPath } from '../lib/docs-corpus'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine, type FloorAssertion } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { posixRelative } from '../lib/posix-path'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-docs-readability'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'docs-readability.json')

const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

const EXPLAIN_COMMAND = `bun run scripts/drift/${CHECK}.ts --explain <path>`

// =============================================================================
// Targets
// =============================================================================

/** A fragment or an article: one retrieval result of the per-change context budget. */
export const ARTICLE_MAX_BYTES = 4096

/** A use case: half a retrieval result, so one fits beside the article it points at. */
export const USE_CASE_MAX_BYTES = 2048

/** One `## ` section: answers one question, so it never takes more than half an article. */
export const SECTION_MAX_BYTES = 2048

/** Fence languages that hold an example a reader can copy: a config or a command. */
export const EXAMPLE_LANGUAGES: ReadonlySet<string> = new Set([
  'yaml',
  'yml',
  'json',
  'jsonc',
  'bash',
  'sh',
  'shell',
  'console',
])

/** The tree the use cases live in (ADR-035 placement, `docs` layer child `use-cases`). */
export const USE_CASE_PREFIX = 'src/docs/use-cases/'

export const isUseCase = (path: string): boolean => path.startsWith(USE_CASE_PREFIX)

/** The intent line opens the article body: "Use when the person asks: …", bold or not. */
const INTENT = /^\s*(?:\*\*|__)?use when\b/i

// =============================================================================
// Measuring one file
// =============================================================================

export interface Section {
  /** 1-based line the section starts on (the heading, or line 1 for the preamble). */
  readonly line: number
  /** The heading text, or `(preamble)`. */
  readonly heading: string
  readonly bytes: number
}

export interface Measure {
  readonly bytes: number
  readonly sections: readonly Section[]
  /** Example fences found (see {@link EXAMPLE_LANGUAGES}). */
  readonly examples: number
  readonly hasIntent: boolean
  /** Whether at least one `## ` heading was found outside a fence. */
  readonly hasHeading: boolean
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/
const H2 = /^ {0,3}##\s+(.*)$/
const HEADING = /^\s{0,3}#{1,6}(\s|$)/
const BLOCKQUOTE = /^\s{0,3}>/

const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8')

/** Read one markdown file into its sections, examples and intent line. */
export const measure = (text: string): Measure => {
  const lines = text.split('\n')
  const sections: Section[] = []
  let start = { line: 1, heading: '(preamble)', bytes: 0 }
  let fence: string | undefined
  let examples = 0
  let hasHeading = false
  let inComment = false
  let firstProse: string | undefined

  for (const [index, line] of lines.entries()) {
    // Every line counts toward its section, newline included (none after the last).
    const size = byteLength(line) + (index < lines.length - 1 ? 1 : 0)

    if (fence !== undefined) {
      const marker = FENCE.exec(line)?.[1]
      if (
        marker !== undefined &&
        marker[0] === fence[0] &&
        marker.length >= fence.length &&
        line.trim() === marker
      )
        fence = undefined
      start = { ...start, bytes: start.bytes + size }
      continue
    }

    const opening = FENCE.exec(line)
    if (opening?.[1] !== undefined) {
      fence = opening[1]
      if (EXAMPLE_LANGUAGES.has((opening[2] ?? '').toLowerCase())) examples += 1
      firstProse ??= ''
      start = { ...start, bytes: start.bytes + size }
      continue
    }

    const heading = H2.exec(line)
    if (heading !== null) {
      sections.push(start)
      hasHeading = true
      firstProse ??= ''
      start = { line: index + 1, heading: (heading[1] ?? '').trim(), bytes: size }
      continue
    }
    start = { ...start, bytes: start.bytes + size }

    if (firstProse !== undefined) continue
    if (inComment) {
      if (line.includes('-->')) inComment = false
      continue
    }
    if (/^\s*<!--/.test(line)) {
      if (!line.includes('-->')) inComment = true
      continue
    }
    if (line.trim() === '' || HEADING.test(line) || BLOCKQUOTE.test(line)) continue
    firstProse = line
  }
  sections.push(start)

  return {
    bytes: byteLength(text),
    sections: sections.filter((s) => s.bytes > 0),
    examples,
    hasIntent: firstProse !== undefined && INTENT.test(firstProse),
    hasHeading,
  }
}

// =============================================================================
// The record a file is held to
// =============================================================================

export interface Readability {
  readonly bytes: number
  readonly largestSection: number
  readonly noExample: number
  readonly noIntent: number
}

export const readabilityOf = (m: Measure): Readability => ({
  bytes: m.bytes,
  largestSection: m.sections.reduce((max, s) => Math.max(max, s.bytes), 0),
  noExample: m.examples === 0 ? 1 : 0,
  noIntent: m.hasIntent ? 0 : 1,
})

type Metric = keyof Readability

const METRICS: readonly Metric[] = ['bytes', 'largestSection', 'noExample', 'noIntent']

/** The target of each metric for a path. */
export const targetOf = (metric: Metric, path: string): number => {
  if (metric === 'bytes') return isUseCase(path) ? USE_CASE_MAX_BYTES : ARTICLE_MAX_BYTES
  if (metric === 'largestSection') return SECTION_MAX_BYTES
  return 0
}

/** The targets a file misses, by metric name. */
export const missedTargets = (path: string, r: Readability): readonly Metric[] =>
  METRICS.filter((metric) => r[metric] > targetOf(metric, path))

// =============================================================================
// Corpus and census
// =============================================================================

export interface FileReport {
  readonly file: string
  readonly measure: Measure
  readonly readability: Readability
  readonly missed: readonly Metric[]
}

/** Every manual markdown file under `<root>/src`, repo-relative and sorted. */
export const collectManual = (root: string = REPO_ROOT): readonly string[] =>
  walkSync({ root: join(root, 'src'), extensions: ['.md'] })
    .map((absolute) => posixRelative(root, absolute))
    .filter(isManualPath)
    .toSorted((a, b) => a.localeCompare(b))

export const reportFile = (file: string, text: string): FileReport => {
  const m = measure(text)
  const readability = readabilityOf(m)
  return { file, measure: m, readability, missed: missedTargets(file, readability) }
}

export const takeCensus = (root: string = REPO_ROOT): readonly FileReport[] =>
  collectManual(root).map((file) => reportFile(file, readFileSync(join(root, file), 'utf8')))

// =============================================================================
// Ratchet
// =============================================================================

const BaselineEntry = Schema.Struct({
  bytes: Schema.Int,
  largestSection: Schema.Int,
  noExample: Schema.Int,
  noIntent: Schema.Int,
})

const BaselineShape = Schema.Record(Schema.String, BaselineEntry)

export type Baseline = Readonly<Record<string, Readability>>

export interface Rise {
  readonly file: string
  readonly metric: Metric
  /** The ceiling the file was held to: the larger of the target and its record. */
  readonly ceiling: number
  readonly now: number
}

/** Every metric of every file above its ceiling. A file absent from the baseline is held to the targets. */
export const compareToBaseline = (
  reports: readonly FileReport[],
  baseline: Baseline
): readonly Rise[] =>
  reports.flatMap((report) => {
    const frozen = baseline[report.file]
    return METRICS.flatMap((metric) => {
      const target = targetOf(metric, report.file)
      const ceiling = frozen === undefined ? target : Math.max(target, frozen[metric])
      const now = report.readability[metric]
      return now > ceiling ? [{ file: report.file, metric, ceiling, now }] : []
    })
  })

/** The record `--update-baseline` writes: every file that misses a target. */
export const recordOf = (reports: readonly FileReport[]): Baseline =>
  Object.fromEntries(reports.filter((r) => r.missed.length > 0).map((r) => [r.file, r.readability]))

export const formatRises = (rises: readonly Rise[]): string =>
  [
    `WOULD-FAIL: ${rises.length} readability metric(s) above the ceiling the baseline allows:`,
    ...rises.map((rise) => `  ${rise.file}: ${rise.metric} ${rise.now} (ceiling ${rise.ceiling})`),
    '',
    `  An article fits ${ARTICLE_MAX_BYTES} bytes (a use case ${USE_CASE_MAX_BYTES}), no section passes`,
    `  ${SECTION_MAX_BYTES}, and each opens with its "Use when" line and holds a copyable example`,
    '  (reference-prose.md §2). Split the article or cut what no request needs.',
    `  One file: ${EXPLAIN_COMMAND}`,
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

export interface CanaryInput {
  readonly path: string
  readonly text: string
  readonly probe: Metric
}

export const classify = (input: CanaryInput): boolean =>
  missedTargets(input.path, readabilityOf(measure(input.text))).includes(input.probe)

/** `n` bytes of filler prose, on lines of 80. */
const filler = (n: number): string =>
  Array.from({ length: Math.ceil(n / 81) }, () => 'x'.repeat(80)).join('\n')

const FRAGMENT = 'src/x/canary.docs.md'
const USE_CASE = `${USE_CASE_PREFIX}canary.md`
const INTENT_LINE = 'Use when the person asks: "send a reminder when an invoice is overdue".'
const EXAMPLE = '```yaml\nname: app\n```'

const page = (...blocks: readonly string[]): string =>
  ['# Canary', '', '> The description line.', '', ...blocks.flatMap((b) => [b, ''])].join('\n')

export const CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'a 5 KB fragment',
    input: { path: FRAGMENT, probe: 'bytes', text: page(INTENT_LINE, EXAMPLE, filler(5000)) },
    expect: 'flag',
    why: 'the file is no longer measured, so every article reads as fitting one retrieval.',
  },
  {
    name: 'a 3 KB fragment',
    input: { path: FRAGMENT, probe: 'bytes', text: page(INTENT_LINE, EXAMPLE, filler(3000)) },
    expect: 'silent',
    why: 'the article target is read as the use-case one, or bytes are counted twice.',
  },
  {
    name: 'a 3 KB use case',
    input: { path: USE_CASE, probe: 'bytes', text: page(INTENT_LINE, EXAMPLE, filler(3000)) },
    expect: 'flag',
    why: 'a use case is held to the article target, so it can grow to crowd out its article.',
  },
  {
    name: 'one 3 KB section',
    input: {
      path: FRAGMENT,
      probe: 'largestSection',
      text: page(INTENT_LINE, EXAMPLE, '## Constraints', filler(3000)),
    },
    expect: 'flag',
    why: 'sections are no longer split or sized, so one oversized answer hides in a short article.',
  },
  {
    name: 'two 1.5 KB sections',
    input: {
      path: FRAGMENT,
      probe: 'largestSection',
      text: page(INTENT_LINE, EXAMPLE, '## One', filler(1500), '## Two', filler(1500)),
    },
    expect: 'silent',
    why: 'a `## ` heading no longer ends a section, so the whole file reads as one.',
  },
  {
    name: 'a `## ` line inside a fence splits nothing',
    input: {
      path: FRAGMENT,
      probe: 'largestSection',
      text: page(
        INTENT_LINE,
        '## Config',
        '```yaml',
        filler(1500),
        '## not a heading',
        filler(1500),
        '```'
      ),
    },
    expect: 'flag',
    why: 'a heading inside a code fence ends a section, so a long config reads as two short ones.',
  },
  {
    name: 'a file with no fence at all',
    input: { path: FRAGMENT, probe: 'noExample', text: page(INTENT_LINE, 'Prose only.') },
    expect: 'flag',
    why: 'every file reads as holding an example.',
  },
  {
    name: 'a yaml example inside :::details',
    input: {
      path: FRAGMENT,
      probe: 'noExample',
      text: page(INTENT_LINE, `:::details More\n${EXAMPLE}\n:::`),
    },
    expect: 'silent',
    why: 'a details block is skipped, though `sovrium docs` prints it to the AI in full.',
  },
  {
    name: 'only a `text` fence',
    input: { path: FRAGMENT, probe: 'noExample', text: page(INTENT_LINE, '```text\nhello\n```') },
    expect: 'flag',
    why: 'any fence counts as an example, so an output sample passes for a config to copy.',
  },
  {
    name: 'the intent line in bold, after a comment',
    input: {
      path: FRAGMENT,
      probe: 'noIntent',
      text: page('<!-- note -->', `**Use when** the person asks: "x".`, EXAMPLE),
    },
    expect: 'silent',
    why: 'the bold form or a leading comment hides the intent line.',
  },
  {
    name: 'the intent line after another paragraph',
    input: { path: FRAGMENT, probe: 'noIntent', text: page('A lede first.', INTENT_LINE, EXAMPLE) },
    expect: 'flag',
    why: 'the line is searched anywhere, so a reader that reads only the opening misses it.',
  },
  {
    name: 'no intent line',
    input: { path: FRAGMENT, probe: 'noIntent', text: page(EXAMPLE) },
    expect: 'flag',
    why: 'a missing intent line is no longer detected.',
  },
]

/** The manual only grows. */
export const MIN_FILES = 330

/**
 * The share of manual files in which the section reader finds a `## ` heading.
 *
 * A floor on what the reader SEES, not on what it finds wrong: a floor on a
 * population the work shrinks fails the day the work succeeds. The AI article
 * shape (reference-prose §2) is built of `## ` sections, so the share holds
 * while the reader works and collapses toward zero when the heading pattern
 * stops matching, which would turn every file into one section.
 */
export const MIN_FILES_WITH_HEADING_SHARE = 0.8

/** The floor on files holding a `## ` section, derived from the walk. */
export const headingFloor = (reports: readonly FileReport[]): FloorAssertion => ({
  check: CHECK,
  name: 'manual file(s) holding a `## ` section',
  actual: reports.filter((r) => r.measure.hasHeading).length,
  min: Math.ceil(reports.length * MIN_FILES_WITH_HEADING_SHARE),
  why:
    `fewer than ${MIN_FILES_WITH_HEADING_SHARE * 100}% of the ${reports.length} file(s) walked ` +
    'hold a `## ` heading, so the section reader stopped matching and no section can be over target.',
})

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly reports?: readonly FileReport[]
  readonly baselinePath?: string
}

export interface Totals {
  readonly files: number
  readonly overTarget: number
  readonly overBytes: number
  readonly overSection: number
  readonly withExample: number
  readonly withIntent: number
  readonly medianBytes: number
}

export const totalsOf = (reports: readonly FileReport[]): Totals => {
  const sizes = reports.map((r) => r.readability.bytes).toSorted((a, b) => a - b)
  return {
    files: reports.length,
    overTarget: reports.filter((r) => r.missed.length > 0).length,
    overBytes: reports.filter((r) => r.missed.includes('bytes')).length,
    overSection: reports.filter((r) => r.missed.includes('largestSection')).length,
    withExample: reports.filter((r) => r.readability.noExample === 0).length,
    withIntent: reports.filter((r) => r.readability.noIntent === 0).length,
    medianBytes: sizes[Math.floor(sizes.length / 2)] ?? 0,
  }
}

/** The files that read worst: the largest first. */
export const worstOffenders = (reports: readonly FileReport[], n = 20): readonly FileReport[] =>
  reports
    .filter((r) => r.missed.length > 0)
    .toSorted(
      (a, b) =>
        b.readability.bytes - a.readability.bytes ||
        b.readability.largestSection - a.readability.largestSection ||
        a.file.localeCompare(b.file)
    )
    .slice(0, n)

const describeReadability = (r: Readability): string =>
  `${r.bytes} B, largest section ${r.largestSection} B, ` +
  `example ${r.noExample === 0 ? 'yes' : 'no'}, intent line ${r.noIntent === 0 ? 'yes' : 'no'}`

export const formatOffenders = (reports: readonly FileReport[]): string =>
  [
    `Largest ${reports.length} file(s) missing a target:`,
    ...reports.map((r) => `  ${r.file}: ${describeReadability(r.readability)}`),
  ].join('\n')

export const summaryLine = (totals: Totals, rises: number): string =>
  `  Docs Readability (REPORT-ONLY) — ${totals.overTarget} of ${totals.files} manual file(s) ` +
  `miss a target; ${totals.overBytes} over their byte target (median ${totals.medianBytes} B); ` +
  `${totals.overSection} with a section over ${SECTION_MAX_BYTES} B; example in ` +
  `${totals.withExample}, intent line in ${totals.withIntent}; ` +
  `${rises} would-fail metric(s) against the baseline.`

export interface RunResult extends DriftOutcome {
  readonly reports: readonly FileReport[]
}

export const runDocsReadability = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, CANARIES, classify)

  const reports = options.reports ?? takeCensus()
  const totals = totalsOf(reports)
  if (options.reports === undefined) {
    assertFloors([
      {
        check: CHECK,
        name: 'manual markdown file(s) (src/docs/**/*.md and src/**/*.docs.md)',
        actual: totals.files,
        min: MIN_FILES,
        why: 'the walk lost the manual, and an empty corpus reads as perfectly retrievable.',
      },
      headingFloor(reports),
    ])
  }

  const baselinePath = options.baselinePath ?? BASELINE_PATH

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })
      : undefined
    const rises = existing === undefined ? [] : compareToBaseline(reports, existing)
    if (rises.length > 0) {
      return {
        ok: false,
        reports,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatRises(rises)}`,
      }
    }
    const record = recordOf(reports)
    writeBaseline(baselinePath, record)
    return {
      ok: true,
      reports,
      report: `Wrote the baseline: ${Object.keys(record).length} file(s) missing a target.`,
    }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const rises = compareToBaseline(reports, baseline)
  const leaving = Object.keys(baseline).filter(
    (file) => !reports.some((r) => r.file === file && r.missed.length > 0)
  ).length

  censusLine('docs-readability', [
    `read ${totals.files} manual markdown file(s), every byte (a :::details block is printed to the AI)`,
    `targets: article <= ${ARTICLE_MAX_BYTES} B, use case <= ${USE_CASE_MAX_BYTES} B, section <= ` +
      `${SECTION_MAX_BYTES} B, an example fence (${[...EXAMPLE_LANGUAGES].join('/')}), a "Use when" line`,
    `baseline holds ${Object.keys(baseline).length} file(s), ${leaving} could leave it`,
    canaryCensus(CANARIES),
    `one file: ${EXPLAIN_COMMAND}`,
    'not covered: what the renderer adds (option tables, Behaviour block), schema annotations, the Agent Skills',
  ])

  // The orchestrator surfaces `report` only on failure, and this check never
  // fails, so the summary and the would-fail lines go to stdout here.
  console.log(summaryLine(totals, rises.length))
  if (rises.length > 0) console.log(formatRises(rises))

  return { ok: true, reports, report: rises.length > 0 ? formatRises(rises) : '' }
}

/** `--explain <path>`: one file's numbers and every section over target, by line. */
export const explain = (report: FileReport): string =>
  [
    `${report.file}: ${describeReadability(report.readability)}`,
    `  ${report.measure.sections.length} section(s), ${report.measure.examples} example fence(s)`,
    `  misses: ${report.missed.length === 0 ? 'nothing' : report.missed.join(', ')}`,
    ...report.measure.sections
      .filter((s) => s.bytes > SECTION_MAX_BYTES)
      .map((s) => `  ${report.file}:${s.line}: ${s.heading} (${s.bytes} B)`),
  ].join('\n')

const main = (argv: readonly string[]): number => {
  const explainAt = argv.indexOf('--explain')
  if (explainAt !== -1) {
    const paths = argv.slice(explainAt + 1).filter((arg) => !arg.startsWith('--'))
    if (paths.length === 0) {
      printStderr(`Error: --explain needs a path. Usage: ${EXPLAIN_COMMAND}`)
      return 1
    }
    for (const path of paths)
      console.log(explain(reportFile(path, readFileSync(join(REPO_ROOT, path), 'utf8'))))
    return 0
  }
  const update = baselineUpdateRequested(argv)
  const outcome = runDocsReadability({ rewriteBaseline: update })
  if (update) {
    if (outcome.ok) console.log(outcome.report)
    else printStderr(outcome.report)
    return outcome.ok ? 0 : 1
  }
  console.log('')
  console.log(formatOffenders(worstOffenders(outcome.reports)))
  return 0
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
