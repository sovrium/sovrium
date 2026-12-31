#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Layout Scorecard — how far the tree is from its layout law, as a PRINTED
 * NUMBER.
 *
 * ## Why a scorecard and not just the two gates
 *
 * `check-layout.ts` reports findings and `check-path-references.ts` reports
 * breakages, but neither says **how far the tree is from the law**, rule by
 * rule.
 *
 * So this gate owns exactly one thing: the table. It imports the PURE detectors
 * from its two neighbours rather than re-deriving anything — a scorecard that
 * counted findings its own way would eventually disagree with the gate it
 * scores, and the disagreement would be invisible because both would be green.
 *
 * ## Report-only, with one switch
 *
 * It prints and returns `ok`. `--strict` fails on any row above its target.
 *
 * ## The canary
 *
 * One synthetic corpus with exactly one banned directory in it, pushed through
 * the real detector, asserting the table reads `1` in that row. It catches the
 * failure this file is most exposed to: a neighbour's detector changing shape,
 * the scorecard silently counting nothing, and every row reading a triumphant
 * zero.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-layout-scorecard.ts [--strict]`
 *   - `bun run quality` → `check-drift.ts` (skip with `--skip-layout-scorecard`)
 *
 * Exit codes: 0, or 1 under `--strict` with any row off target.
 */

import { readFileSync } from 'node:fs'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { ALL_RULES, RULE_ROOTS } from '../../eslint/layout'
import { CanaryFailure } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { toRepoRelative } from '../lib/drift/walk'
import { auditLayout, collectEntries, collectFindings } from './check-layout'
import { collectDocs, findPathRefs, isSuperseded, pathResolves } from './check-path-references'
import type { LayoutRoot } from '../../eslint/layout'
import type { DriftOutcome } from '../lib/drift-types'
import type { LayoutEntry, LayoutFinding } from './check-layout'

// =============================================================================
// Rows
// =============================================================================

/** One scorecard row: a measurement, its target, the tree it scores, and who holds it. */
export interface ScoreRow {
  readonly metric: string
  /** Which section the row prints in — and, under `--strict`, whether it gates. */
  readonly section: LayoutRoot | 'documentation'
  readonly live: number
  readonly target: number
  readonly heldBy: string
  /** Why a row stays off target. Printed, never silent. */
  readonly deferredTo?: string
}

/**
 * Rows left off target on purpose, with why each one is.
 *
 * Every section is gated by `--strict`, so an entry here is the only way a row
 * above target explains itself rather than reading as neglect. An entry names
 * what is left and what closes it, and is deleted the day the row reaches zero.
 */
const DEFERRED: Readonly<Record<string, string>> = {
  'singleton-dir':
    'in src/: grouping directories inside mostly-flat parents and thin infrastructure ' +
    'sub-areas, each its own placement call',
  'slug-alias':
    'in src/: genuine spelling variants (ai-compute, attachments, user-views, css/theme/), ' +
    'each closed by a rename',
  'file-over-ceiling':
    'in scripts/: check-progress.ts, whose validation logic changes only on the ' +
    "maintainer's decision; in src/: a file that does several jobs and is to be split",
  'capability-outside-home': 'in src/: one route registered in the infrastructure layer',
  // Rules PENDING_FLIPS (`eslint/layout-policy.ts`) names; the change that flips one
  // deletes its line here.
  'pure-logic-in-application': 'drained by moving import-graph leaves to the domain, in batches',
}

/**
 * The metric each rule id measures, in reading order.
 *
 * Keyed by rule id rather than re-described, so a rule added to
 * `check-layout.ts` without a row here is caught by the coverage assertion in
 * {@link buildScorecard} rather than being silently unscored.
 */
const RULE_METRICS: Readonly<Record<string, string>> = {
  'banned-dir-name': 'dirs named utils/helpers/shared/_shared/common/misc/lib/core/internal',
  'singleton-dir': 'singleton directories (outside the schema mirror)',
  'depth-over-7': 'paths deeper than 7 segments (outside the schema mirror)',
  'non-kebab': 'non-kebab directory or file names',
  'layer-child-not-in-manifest': 'layer children outside the manifest',
  'loose-file-in-slug-parent': 'loose files at a layer root',
  'unknown-slug': 'unknown kernel topics',
  'slug-alias': 'feature-slug spelling variants',
  'foreign-suffix': 'file shapes their directory does not accept',
  'barrel-declares': 'index files holding declarations',
  'barrel-over-60': 'index files over 60 lines',
  'file-over-ceiling': 'non-generated files over their ceiling',
  'schema-only-mirror-holds-logic': 'schema-only mirrors holding logic',
  'manifest-reexports-logic': 'schema manifests re-exporting logic',
  'capability-outside-home': 'capabilities living outside their one home',
  'scripts-root-ts': 'scripts/ root .ts files',
  'lib-has-main': 'scripts/lib modules with a main shim',
  'registered-check-without-test': 'registered checks with no sibling test',
  'orchestrator-not-on-steps': 'orchestrators off the shared step runner',
  // A missing row is invisible while its rule is at zero: `buildScorecard`
  // throws only for a rule that PRODUCES findings, and `RULE_METRICS[rule] ??
  // rule` prints the id as the metric.
  'api-cross-slug-edge': 'undeclared api slug-to-slug import edges',
  // Each is report-only until its PENDING_FLIPS row flips it, and is scored
  // meanwhile so its drain is visible.
  'models-child-not-in-manifest': 'domain/models children outside the manifest',
  'import-subarea': 'models/import files outside their sub-area',
  'unknown-api-slug': 'models/api directories that are not a canonical slug',
  'loose-use-case': 'loose files at the use-cases root',
  'pure-logic-in-application': 'use-cases importing no Effect, port or infrastructure',
}

/**
 * Sections come from {@link RULE_ROOTS} in `eslint/layout.ts` and the count
 * comes from each finding's own path, never from the rule id alone: a rule that
 * fires in both trees would print its combined count under one of them.
 */

// =============================================================================
// Pure build
// =============================================================================

/**
 * Turn a corpus and a reference count into the table. PURE.
 *
 * Every target is 0 — which is why the table needs no per-row policy. A metric
 * whose target is not zero is a metric someone has decided to live with, and
 * that decision belongs in the rulebook as a pinned exception, not in a
 * scorecard as a tolerance.
 */
export const buildScorecard = (
  findings: readonly LayoutFinding[],
  deadReferences: number
): readonly ScoreRow[] => {
  const counts = new Map<string, number>()
  for (const finding of findings) {
    const root = finding.path.startsWith('scripts/') ? 'scripts' : 'src'
    counts.set(
      `${finding.rule}\u0000${root}`,
      (counts.get(`${finding.rule}\u0000${root}`) ?? 0) + 1
    )
  }

  const unscored = [...new Set(findings.map((finding) => finding.rule))].filter(
    (rule) => RULE_METRICS[rule] === undefined
  )
  if (unscored.length > 0) {
    throw new CanaryFailure(
      `check-layout-scorecard: ${unscored.join(', ')} produce findings that no row scores. ` +
        'A rule with no row is a rule whose progress nobody can read — add it to ' +
        'RULE_METRICS in scripts/drift/check-layout-scorecard.ts.'
    )
  }

  // The same assertion one axis over: a finding in a tree its rule does not
  // declare would be counted into a section nobody reads.
  const misrooted = findings.filter((finding) => {
    const root = finding.path.startsWith('scripts/') ? 'scripts' : 'src'
    return !(RULE_ROOTS[finding.rule] ?? []).includes(root)
  })
  if (misrooted.length > 0) {
    const first = misrooted[0]
    throw new CanaryFailure(
      `check-layout-scorecard: ${misrooted.length} finding(s) landed in a tree their rule does ` +
        `not declare — e.g. \`${first?.rule}\` at \`${first?.path}\`. RULE_ROOTS in ` +
        'eslint/layout.ts decides which section scores a rule; a finding outside it would be ' +
        'counted into a section nobody is reading.'
    )
  }

  return [
    ...ALL_RULES.flatMap((rule) =>
      (RULE_ROOTS[rule] ?? []).map((root) => ({
        metric: RULE_METRICS[rule] ?? rule,
        section: root,
        live: counts.get(`${rule}\u0000${root}`) ?? 0,
        target: 0,
        heldBy: root === 'scripts' ? `Layout Drift (scripts) ${rule}` : `Layout Drift ${rule}`,
        ...(DEFERRED[rule] === undefined ? {} : { deferredTo: DEFERRED[rule] }),
      }))
    ),
    {
      metric: 'dead src/ and scripts/ paths in live documentation',
      section: 'documentation' as const,
      live: deadReferences,
      target: 0,
      heldBy: 'Path Reference Drift',
    },
  ]
}

/**
 * Which sections `--strict` FAILS on.
 *
 * All three: a section `--strict` does NOT gate is a section whose numbers
 * nobody has to answer for.
 *
 * It fails while any row is above target, and each deferred row says why — see
 * {@link DEFERRED} and the `SRC_DEFERRED` table in `eslint/layout-policy.ts`.
 * `bun run quality` does not run it.
 */
const GATED_SECTIONS: ReadonlySet<ScoreRow['section']> = new Set([
  'src',
  'scripts',
  'documentation',
])

/** Whether a row is both off target and in a gated section. */
export const gatesStrict = (row: ScoreRow): boolean =>
  row.live > row.target && GATED_SECTIONS.has(row.section)

/**
 * The table, rendered. `src/` rows first, then `scripts/`, then the docs row.
 *
 * Each section header says whether `--strict` gates it, because a reader looking
 * at a row above target needs to know in one glance whether they are looking at
 * a regression or at declared work. A row with a named owner
 * prints that owner beside it for the same reason: a number off target with no
 * name attached is indistinguishable from one nobody has noticed.
 */
export const formatScorecard = (rows: readonly ScoreRow[]): string => {
  const width = Math.max(...rows.map((row) => row.metric.length))
  const render = (row: ScoreRow): string =>
    `  ${row.metric.padEnd(width)}  ${String(row.live).padStart(6)}  / ${row.target}   ${row.heldBy}` +
    (row.deferredTo === undefined || row.live <= row.target ? '' : `  → ${row.deferredTo}`)

  const section = (name: ScoreRow['section'], label: string): readonly string[] => {
    const members = rows.filter((row) => row.section === name)
    const off = members.filter((row) => row.live > row.target).length
    const gate = GATED_SECTIONS.has(name) ? 'GATED by --strict' : 'report-only'
    return [
      '',
      `  ${label}  (${gate}; ${members.length - off} of ${members.length} at target)`,
      ...members.map(render),
    ]
  }

  const off = rows.filter((row) => row.live > row.target).length
  return [
    `Layout Scorecard — ${rows.length - off} of ${rows.length} row(s) at target.`,
    '',
    `  ${'METRIC'.padEnd(width)}    LIVE  / TGT  HELD BY`,
    ...section('src', 'src/'),
    ...section('scripts', 'scripts/'),
    ...section('documentation', 'documentation'),
  ].join('\n')
}

// =============================================================================
// Canary
// =============================================================================

const SYNTHETIC: readonly LayoutEntry[] = [
  {
    path: 'src/domain/utils/thing.ts',
    kind: 'source',
    lines: 10,
    physicalLines: 10,
    isTest: false,
    isGenerated: false,
    reexportedFromIndex: false,
    declaresInBarrel: false,
    reexports: [],
    hasImportMetaMain: false,
    capabilities: [],
  },
]

/**
 * One banned directory, through the real detector, scored.
 *
 * If a neighbour's detector changes shape and this scorecard starts counting
 * nothing, every row reads zero — which is indistinguishable from success. This
 * is the probe that tells the two apart.
 */
const runCanary = (): void => {
  const row = buildScorecard(auditLayout(SYNTHETIC), 0).find(
    (entry) => entry.heldBy.endsWith('banned-dir-name') && entry.section === 'src'
  )
  if (row?.live === 1) return
  throw new CanaryFailure(
    'check-layout-scorecard canary FAILED: a corpus with exactly one banned directory scored ' +
      `${row?.live ?? 'no'} in that row. The scorecard is no longer counting what the gate ` +
      'finds, so every row it prints, the zeros included, is unearned.'
  )
}

// =============================================================================
// Orchestrator entry point
// =============================================================================

const MIN_SCORED_ROWS = 25

export const runLayoutScorecard = (options: { readonly strict?: boolean } = {}): DriftOutcome => {
  runCanary()

  const entries = collectEntries()
  // The gate's OWN collector, not a local re-assembly. An earlier version built
  // its own list and left out the scripts-kit detector, so two rows read `0 / 0`
  // — indistinguishable from two rows at target.
  const findings = collectFindings(entries)

  // The docs row counts DEAD references, not baselined ones: the scorecard
  // measures the tree, and a baseline is a schedule for fixing it rather than a
  // change to what is true. Path Reference Drift is where the baseline decides
  // a verdict; here it would flatter the number.
  const deadReferences = collectDocs()
    .map((absolute) => [absolute, readFileSync(absolute, 'utf8')] as const)
    .filter(([, text]) => !isSuperseded(text))
    .flatMap(([absolute, text]) => findPathRefs(toRepoRelative(absolute), text))
    .filter((ref) => !pathResolves(ref.path, ref.file)).length

  const rows = buildScorecard(findings, deadReferences)
  assertFloor({
    check: 'check-layout-scorecard',
    name: 'scored row(s)',
    actual: rows.length,
    min: MIN_SCORED_ROWS,
    why: 'a table with no rows reports a finished tree on its first day.',
  })

  const off = rows.filter((row) => row.live > row.target)
  const gating = rows.filter(gatesStrict)
  censusLine('scorecard', [
    `scored ${rows.length} row(s) over ${entries.length} file(s)`,
    `${rows.length - off.length} at target, ${off.length} off`,
    options.strict === true
      ? `strict: every section FAILS off target (${gating.length} row(s) doing so), each with a named owner`
      : 'report-only (pass --strict to gate)',
  ])

  return {
    ok: options.strict !== true || gating.length === 0,
    report: formatScorecard(rows),
  }
}

const main = (argv: readonly string[]): number => {
  const outcome = runLayoutScorecard({ strict: argv.includes('--strict') })
  printStderr(outcome.report)
  return outcome.ok ? 0 : 1
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)))
}
