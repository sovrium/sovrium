#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * File Size Ceilings — the size ceilings of `.claude/rules/layout.md` rule 12,
 * ENFORCED through a baseline that only ever shrinks.
 *
 * ## Why a ratchet and not a flip
 *
 * ESLint's `max-lines` counts code lines only, so it sees far fewer long files
 * than a reviewer counting lines. Failing on all of them at once would block
 * every change; ignoring them lets the list grow. A per-file frozen count does
 * neither: a file over its ceiling is held at its frozen length, and splitting
 * it drains the list.
 *
 * ## What it measures
 *
 * PHYSICAL lines ({@link countPhysicalLines}), the one definition rule 12 uses,
 * against the ceiling {@link ceilingForPath} resolves — the same table
 * `Layout Drift` and the ESLint `max-lines` configs read, so there is one
 * number per path and nobody restates it here. Tests, generated files and
 * pinned paths have no ceiling and are skipped by that function, not by a list
 * of this check's own; barrels are left to `barrel-over-60` (see {@link ceilingOf}).
 *
 * ## The ratchet
 *
 * `scripts/baselines/file-size-ceilings.json` maps every file over its ceiling
 * to its frozen physical line count.
 *
 *   - a baselined file that GROWS past its frozen count fails;
 *   - a file over its ceiling that is NOT in the baseline fails (a new file
 *     born too long, or a file that crossed its ceiling);
 *   - a baselined file that shrank is slack: never a failure, so an edit that
 *     happens to trim one is never punished;
 *   - `--update-baseline` rewrites the file to the tree — lowering entries that
 *     shrank and dropping files now under their ceiling (or deleted) — and
 *     REFUSES to write while any entry would rise or any new file would enter.
 *
 * There is no ignore list and no exemption mechanism: a file that genuinely
 * needs to be long is a `PINNED` row in `eslint/layout-policy.ts` with a written
 * reason, which is where `ceilingForPath` already looks.
 *
 * Usage:
 *   bun run scripts/drift/check-file-size-ceilings.ts                    # check; total overage printed last
 *   bun run scripts/drift/check-file-size-ceilings.ts --update-baseline  # shrink the baseline to the tree
 *
 * Exit codes: 0 no file above its frozen count and no new file over, 1 otherwise.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ceilingForPath, isGeneratedPath } from '../../eslint/layout'
import {
  BASELINE_UPDATE_FLAG,
  baselineUpdateRequested,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { countPhysicalLines } from '../lib/drift/code-lines'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, isAuthored, toRepoRelative, walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

export const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'file-size-ceilings.json')

const CHECK = 'check-file-size-ceilings'
const UPDATE_COMMAND = `bun run scripts/drift/${CHECK}.ts ${BASELINE_UPDATE_FLAG}`

const TEST_PATH = /\.(?:test|spec)\.tsx?$/

// =============================================================================
// Corpus — the same two walks `Layout Drift` takes
// =============================================================================

/**
 * `src/` code and markdown, `scripts/` code: exactly the corpus
 * `scripts/drift/check-layout.ts` audits, so the two gates cannot disagree about
 * which files the law governs. Runtime artefacts a booted preview writes under
 * `src/admin/`, and the console's generated design reference, are excluded for
 * the same reason as there: both go through `isAuthored`.
 */
export const collectSources = (root: string = REPO_ROOT): readonly string[] => {
  const code = ['.ts', '.tsx', '.js']
  return [
    ...walkSync({
      root: join(root, 'src'),
      extensions: [...code, '.md'],
      filter: isAuthored,
    }),
    ...walkSync({ root: join(root, 'scripts'), extensions: code }),
  ]
}

export interface Measured {
  readonly path: string
  readonly lines: number
  readonly ceiling: number
}

/**
 * The ceiling of one repo-relative path, or `undefined` when it has none here.
 *
 * Barrels (`index.ts`/`index.tsx`) are not this gate's: their 60-line cap is a
 * CODE-line cap held by `Layout Drift`'s `barrel-over-60`, enforcing in both
 * trees. Measuring it in physical lines would fail a pure re-export file for its
 * licence header and doc comment, which is not what the cap is about.
 */
export const ceilingOf = (path: string): number | undefined =>
  /(?:^|\/)index\.tsx?$/.test(path)
    ? undefined
    : ceilingForPath(path, { isGenerated: isGeneratedPath(path), isTest: TEST_PATH.test(path) })

/** Every file with a ceiling, measured. */
export const measure = (
  entries: readonly { readonly path: string; readonly text: string }[]
): readonly Measured[] =>
  entries.flatMap(({ path, text }) => {
    const ceiling = ceilingOf(path)
    return ceiling === undefined ? [] : [{ path, lines: countPhysicalLines(text), ceiling }]
  })

// =============================================================================
// Ratchet
// =============================================================================

// A line count: an integer, so a hand-edited `1.5` fails at the boundary.
const BaselineShape = Schema.Record(Schema.String, Schema.Int)

type Baseline = Readonly<Record<string, number>>

export interface Rise {
  readonly path: string
  readonly frozen: number
  readonly now: number
  readonly ceiling: number
}

export interface NewOver {
  readonly path: string
  readonly now: number
  readonly ceiling: number
}

export interface Comparison {
  readonly rises: readonly Rise[]
  readonly added: readonly NewOver[]
  /** Baselined files now at or under their ceiling, or gone — drained. */
  readonly drained: readonly string[]
  /** Lines baselined files have shed while still over, summed. */
  readonly slack: number
  /** The files over their ceiling now, path → physical lines: the next baseline. */
  readonly over: Readonly<Record<string, number>>
  /** Sum of (lines - ceiling) over every file over its ceiling. */
  readonly overage: number
}

const byPath = (a: { readonly path: string }, b: { readonly path: string }): number =>
  a.path.localeCompare(b.path)

export const compareToBaseline = (
  measured: readonly Measured[],
  baseline: Baseline
): Comparison => {
  const overList = measured.filter((m) => m.lines > m.ceiling)
  const over = Object.fromEntries(overList.map((m) => [m.path, m.lines]))
  const rises = overList
    .flatMap((m) => {
      const frozen = baseline[m.path]
      return frozen !== undefined && m.lines > frozen
        ? [{ path: m.path, frozen, now: m.lines, ceiling: m.ceiling }]
        : []
    })
    .toSorted(byPath)
  const added = overList
    .filter((m) => baseline[m.path] === undefined)
    .map((m) => ({ path: m.path, now: m.lines, ceiling: m.ceiling }))
    .toSorted(byPath)
  const drained = Object.keys(baseline)
    .filter((path) => over[path] === undefined)
    .toSorted()
  const slack = overList.reduce((total, m) => {
    const frozen = baseline[m.path]
    return frozen !== undefined && m.lines < frozen ? total + (frozen - m.lines) : total
  }, 0)
  const overage = overList.reduce((total, m) => total + (m.lines - m.ceiling), 0)
  return { rises, added, drained, slack, over, overage }
}

const SPLIT_ADVICE = [
  '',
  '  Split the file along a seam (one job per file), or move the growth into a sibling.',
  '  The baseline only ever goes down: it is never raised to admit a longer file, and a',
  '  file that genuinely must be long is a PINNED row with a written reason',
  '  (eslint/layout-policy.ts), not a baseline entry.',
  `  After a file shrinks, record it with \`${UPDATE_COMMAND}\`.`,
]

export const formatFailures = (comparison: Comparison): string =>
  [
    ...(comparison.rises.length > 0
      ? [
          `${comparison.rises.length} file(s) over their ceiling grew past their frozen length:`,
          ...comparison.rises.map(
            (r) => `  ${r.path}: ${r.frozen} -> ${r.now} physical lines (ceiling ${r.ceiling})`
          ),
        ]
      : []),
    ...(comparison.added.length > 0
      ? [
          `${comparison.added.length} file(s) are over their ceiling and not in the baseline:`,
          ...comparison.added.map(
            (a) => `  ${a.path}: ${a.now} physical lines (ceiling ${a.ceiling})`
          ),
        ]
      : []),
    ...SPLIT_ADVICE,
  ].join('\n')

// =============================================================================
// Canaries
// =============================================================================

const line = (n: number): string => 'x\n'.repeat(n)

interface Probe {
  readonly path: string
  readonly text: string
  readonly baseline: Baseline
}

const CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'a new src/ file over 400 physical lines',
    input: { path: 'src/infrastructure/server/probe.ts', text: line(401), baseline: {} },
    expect: 'flag',
    why: 'the src/ default ceiling stopped resolving, so every new file is unbounded.',
  },
  {
    name: 'an island over 250 physical lines',
    input: {
      path: 'src/presentation/islands/probe/probe-island.tsx',
      text: line(251),
      baseline: {},
    },
    expect: 'flag',
    why: 'the island ceiling stopped resolving, so browser payload growth stops being visible.',
  },
  {
    name: 'comment lines count',
    input: { path: 'src/infrastructure/server/probe.ts', text: '// c\n'.repeat(401), baseline: {} },
    expect: 'flag',
    why: 'the measure fell back to code lines, which hides most of the backlog behind comments.',
  },
  {
    name: 'a baselined file one line longer',
    input: {
      path: 'src/infrastructure/server/probe.ts',
      text: line(501),
      baseline: { 'src/infrastructure/server/probe.ts': 500 },
    },
    expect: 'flag',
    why: 'the frozen count stopped binding, so a baselined file can grow forever.',
  },
  {
    name: 'a baselined file that shrank',
    input: {
      path: 'src/infrastructure/server/probe.ts',
      text: line(450),
      baseline: { 'src/infrastructure/server/probe.ts': 500 },
    },
    expect: 'silent',
    why: 'shrinking is punished, which makes the ratchet fail the exact work it exists for.',
  },
  {
    name: 'a test file of any length',
    input: { path: 'src/infrastructure/server/probe.test.ts', text: line(5000), baseline: {} },
    expect: 'silent',
    why: 'tests picked up a ceiling the law never gave them.',
  },
  {
    name: 'a generated file of any length',
    input: {
      path: 'src/infrastructure/assets/probe.generated.ts',
      text: line(90_000),
      baseline: {},
    },
    expect: 'silent',
    why: 'the generated exemption broke and every regeneration now fails the gate.',
  },
]

const flags = (probe: Probe): boolean => {
  const { rises, added } = compareToBaseline(
    measure([{ path: probe.path, text: probe.text }]),
    probe.baseline
  )
  return rises.length + added.length > 0
}

/** A floor on the files of `src/` and `scripts/` with a ceiling. */
const MIN_FILES = 3000

// =============================================================================
// Run
// =============================================================================

export interface RunOptions {
  readonly rewriteBaseline?: boolean
  readonly entries?: readonly { readonly path: string; readonly text: string }[]
  readonly baselinePath?: string
}

export interface RunResult extends DriftOutcome {
  readonly overFiles: number
  readonly overage: number
}

const readEntries = (): readonly { path: string; text: string }[] =>
  collectSources().map((absolute) => ({
    path: toRepoRelative(absolute),
    text: readFileSync(absolute, 'utf8'),
  }))

const summaryOf = (comparison: Comparison): string => {
  const count = Object.keys(comparison.over).length
  return `${count} file(s) over their ceiling, ${comparison.overage} physical line(s) of overage`
}

export const runFileSizeCeilings = (options: RunOptions = {}): RunResult => {
  runCanaries(CHECK, CANARIES, flags)

  const entries = options.entries ?? readEntries()
  if (options.entries === undefined) {
    assertFloor({
      check: CHECK,
      name: 'file(s) under src/ and scripts/',
      actual: entries.length,
      min: MIN_FILES,
      why: 'the walk lost the tree, and an empty corpus has nothing over any ceiling.',
    })
  }

  const measured = measure(entries)
  const baselinePath = options.baselinePath ?? BASELINE_PATH

  if (options.rewriteBaseline === true) {
    const existing = existsSync(baselinePath)
      ? readBaseline(baselinePath, BaselineShape, { check: CHECK, updateCommand: UPDATE_COMMAND })
      : undefined
    const comparison = compareToBaseline(measured, existing ?? {})
    if (existing !== undefined && comparison.rises.length + comparison.added.length > 0) {
      return {
        ok: false,
        overFiles: Object.keys(comparison.over).length,
        overage: comparison.overage,
        report: `Refusing to write the baseline: it only ever goes down.\n${formatFailures(comparison)}`,
      }
    }
    writeBaseline(baselinePath, comparison.over)
    return {
      ok: true,
      overFiles: Object.keys(comparison.over).length,
      overage: comparison.overage,
      report:
        `Wrote the baseline: ${summaryOf(comparison)}` +
        (comparison.drained.length > 0
          ? `; dropped ${comparison.drained.length} drained file(s)`
          : '') +
        '.',
    }
  }

  const baseline = readBaseline(baselinePath, BaselineShape, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const comparison = compareToBaseline(measured, baseline)

  censusLine('ceilings', [
    `measured ${measured.length} file(s) with a ceiling in src/ and scripts/ (physical lines)`,
    summaryOf(comparison),
    `baseline holds ${Object.keys(baseline).length}; ${comparison.drained.length} drained, slack ${comparison.slack}`,
    'not covered: tests, *.generated.*, PINNED paths (no ceiling); barrels (barrel-over-60, code lines); specs/',
  ])

  const ok = comparison.rises.length === 0 && comparison.added.length === 0
  const drainedNote =
    comparison.drained.length > 0 || comparison.slack > 0
      ? `\n  ${comparison.drained.length} file(s) drained and ${comparison.slack} line(s) of slack — ` +
        `lower the baseline with \`${UPDATE_COMMAND}\`.`
      : ''
  return {
    ok,
    overFiles: Object.keys(comparison.over).length,
    overage: comparison.overage,
    report: ok ? '' : `${formatFailures(comparison)}${drainedNote}\n\n${summaryOf(comparison)}`,
  }
}

const main = (argv: readonly string[]): number => {
  const outcome = runFileSizeCeilings({ rewriteBaseline: baselineUpdateRequested(argv) })
  if (outcome.report !== '') printStderr(outcome.report)
  // LAST, on stdout, in one fixed shape, so a caller can read this line.
  console.log(
    `File size ceilings: ${outcome.overFiles} file(s) over, ${outcome.overage} line(s) of overage`
  )
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
