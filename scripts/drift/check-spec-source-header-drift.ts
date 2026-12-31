#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spec Source Header Drift — a spec's `Source:` pointer names a file that is gone.
 *
 * ONE ASSERTION
 * -------------
 * Every repository path named in a spec header's `Source:` field resolves — as a
 * file, as a directory, or, when it contains `*`, as a glob matching at least one
 * thing. Nothing else. Not that the path is the RIGHT one for the spec, not that
 * the module still does what the spec says: only that the thing pointed at
 * exists.
 *
 * This is deliberately the opposite shape to its neighbour
 * `check-spec-count-header-drift.ts`, and the distinction is the whole reason
 * this field is repaired rather than banned. A `Spec Count:` header is a COPY of
 * a value derivable from the same file. A `Source:` header is a REFERENCE to a
 * different artifact. It is not derivable from the spec, nothing else records
 * it, and it is genuinely useful — it is how a reader gets from a failing test
 * to the code under test. A reference that can rot wants a link check; a
 * duplicated value wants deletion. Do not "simplify" this field away by analogy
 * with that one.
 *
 * WHY IT NEEDS A MECHANISM
 * ------------------------
 * Because the rot is invisible at the moment it happens. A refactor that moves
 * `src/presentation/islands/auth-form-island.tsx` into
 * `src/presentation/islands/auth-form/` breaks every header pointing at the old
 * path, and nothing anywhere notices: the specs still pass, typecheck says
 * nothing (a comment has no types), eslint says nothing, and the person doing
 * the move has no reason to grep `specs/` for prose mentioning a filename. The
 * pointer just quietly starts lying, and the next reader either follows it into
 * a 404 or — worse — finds a same-named file somewhere else and reads the wrong
 * module.
 *
 * WHY A BASELINE RATHER THAN A CLEAN GATE OR A REPORT
 * ---------------------------------------------------
 * Known breakages are recorded in {@link BASELINE_PATH} and do not fail the
 * build; a new one does. A report alone would not catch the NEXT refactor's
 * orphaned pointer: one more line in a standing list catches nothing.
 *
 * The baseline is therefore a drain list, not a permanent exemption. It shrinks
 * as headers are repaired, and a run that finds a baselined path has been FIXED
 * says so and asks for the entry to be pruned (`--write-baseline` rewrites the
 * file). Its size is reported and never floored: its healthy value is zero.
 *
 * WHAT IS DELIBERATELY NOT CHECKED
 * --------------------------------
 * `specs/` paths. In that class the field is a note about where the spec
 * belongs, not a pointer to another artifact, so a link check over it would
 * report false positives.
 *
 * Line-number suffixes (`buckets.ts:78-122`) and backticked symbol annotations
 * (`` (`createHandleGetBucketFile`) ``) are stripped, not validated. A line range
 * goes stale on the first edit above it, and gating on it would fail constantly
 * for no defect; a symbol could be checked but needs a parse of the target file
 * that this check deliberately does not do. Both are noted in the scope line.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO FIND
 * ----------------------------------------
 * Two floors on populations that do NOT shrink on success, and canaries.
 *
 * The floors sit on the spec files walked and on the path references extracted.
 * Neither moves when this check succeeds: repairing a header rewrites a path, it
 * never removes one, and it never deletes a spec file. They exist because the
 * expensive failure here is not a missed finding but a parser that quietly stops
 * matching — a changed header convention, a regex that no longer sees
 * continuation lines — after which every run is vacuously green over a corpus it
 * is not reading. The BROKEN count and the BASELINE size are reported and never
 * floored, for the opposite reason: their healthy value is zero, and flooring a
 * population a check exists to shrink makes the gate fail exactly when the
 * repository improves. See `check-stale-red-claims.ts`.
 *
 * Usage:
 *   bun run scripts/drift/check-spec-source-header-drift.ts
 *   bun run scripts/drift/check-spec-source-header-drift.ts --write-baseline
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Glob } from 'bun'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  baselineUpdateRequested,
  readBaseline as readCommittedBaseline,
  writeBaseline as writeCommittedBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const SPECS_DIR = join(REPO_ROOT, 'specs')
const BASELINE_PATH = join(import.meta.dir, '..', 'baselines', 'spec-source-baseline.json')
const CHECK = 'check-spec-source-header-drift'
const TAG = 'spec-source-header-drift'

// =============================================================================
// Floors — a broken WALK must never read as a clean corpus
// =============================================================================

/**
 * Well under the number of spec files. Ordinary churn does not trip it; a walk
 * that returns nothing does.
 */
const MIN_SPEC_FILES = 700

/**
 * Well under the number of path references the `Source:` headers carry.
 *
 * This is the floor that matters most, and it guards a different failure than
 * the one above: the file walk can be perfectly healthy while the FIELD parser
 * has gone blind — a header convention that stops spelling it `Source:`, a
 * continuation-line indent that changes, a path charset that stops matching.
 * Every one of those makes this check green forever over a corpus it can no
 * longer read.
 *
 * Re-measure before changing either floor. A floor invented rather than observed
 * cannot catch anything.
 */
const MIN_PATH_REFS = 460

/** Printed on EVERY run, pass or fail. A limit nobody reads is not a limit. */
const SCOPE_NOTES: readonly string[] = [
  'EXISTENCE only — that the path resolves, never that it is the right module for the spec or that the module still behaves as the header claims',
  '`specs/` paths are excluded by design: in that class the field records where a spec was meant to live rather than pointing at another artifact, and checking it measured 78% false positives',
  'line-number suffixes (`foo.ts:78-122`) are stripped and never validated — a line range goes stale on the first edit above it',
  'backticked symbol annotations are stripped and never validated — that would need a parse of the target file this check does not do',
  'other header fields are not read: a path named under `Domain:`, `Decision:` or in the body prose is invisible here',
]

// =============================================================================
// Detector
// =============================================================================

/** The field opener, and any subsequent `Field:` that ends its continuation. */
const SOURCE_FIELD = /^Source:/
const ANY_FIELD = /^[A-Z][A-Za-z -]*:/

/**
 * Repository paths, anchored on a real top-level directory.
 *
 * Anchoring rather than matching "anything with a slash" is what keeps prose out:
 * `and/or`, `read/write`, a URL path and a date all contain slashes and none of
 * them start with a directory this repository has. `specs` is absent on purpose —
 * see the header.
 *
 * The charset stops at `:`, which is what strips a `:78-122` line suffix for
 * free, and includes `*` so a legitimate glob (`use-cases/analytics/query-*.ts`)
 * is captured whole instead of being truncated at the wildcard into a path that
 * cannot exist. That truncation was a real false positive in the first draft.
 */
const REPO_PATH = /(?:src|docs|apps|scripts|drizzle|packages|eslint)\/[A-Za-z0-9_@*./-]*/g

export interface PathRef {
  readonly file: string
  readonly line: number
  readonly path: string
}

/** Every repository path named in the `Source:` field(s) of one source file. */
export const findSourcePaths = (file: string, source: string): readonly PathRef[] => {
  const refs: PathRef[] = []
  let inSource = false
  source.split('\n').forEach((raw, i) => {
    if (!raw.startsWith(' *')) {
      inSource = false
      return
    }
    const body = raw.replace(/^ \*\s?/, '')
    if (SOURCE_FIELD.test(body)) inSource = true
    else if (inSource && (ANY_FIELD.test(body) || body.trim() === '')) inSource = false
    if (!inSource) return
    for (const match of body.matchAll(REPO_PATH)) {
      const path = match[0].replace(/[.,)]+$/, '')
      // A bare directory name with nothing after it is prose, not a pointer.
      if (!path.includes('/') || path.length < 5) continue
      refs.push({ file, line: i + 1, path })
    }
  })
  return refs
}

/** A path resolves if it is a file, a directory, or a glob matching anything. */
export const pathResolves = (path: string): boolean => {
  if (path.includes('*')) {
    for (const _ of new Glob(path).scanSync({ cwd: REPO_ROOT, onlyFiles: false })) return true
    return false
  }
  return existsSync(join(REPO_ROOT, path))
}

// =============================================================================
// Canaries — proved on every run, independent of what the tree holds
// =============================================================================

const header = (...lines: readonly string[]): string =>
  ['/**', ' * E2E Tests for X', ' *', ...lines, ' */'].join('\n')

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a path that does not exist',
    expect: 'flag',
    why: 'the detector no longer finds broken pointers at all; every clean result is meaningless',
    input: header(' * Source: src/does/not/exist-at-all.ts'),
  },
  {
    name: 'a path that exists',
    expect: 'silent',
    why: 'existence resolution is broken and every header in the repository is now a finding',
    input: header(' * Source: src/index.ts'),
  },
  {
    name: 'a broken path on a CONTINUATION line',
    expect: 'flag',
    why: 'multi-line `Source:` parsing has regressed — headers naming several modules would go unchecked below their first line, which is where most of them name most of their modules',
    input: header(' * Source: src/index.ts,', ' *         src/does/not/exist-at-all.ts'),
  },
  {
    name: 'a glob with at least one match',
    expect: 'silent',
    why: 'globs are being read as literal paths again, which fails every header that legitimately names a family of modules',
    input: header(' * Source: src/domain/models/app/*.ts'),
  },
  {
    name: 'a glob matching nothing',
    expect: 'flag',
    why: 'glob resolution now passes anything containing a wildcard, so a whole class of pointer can rot invisibly',
    input: header(' * Source: src/domain/no-such-family-*.ts'),
  },
  {
    name: 'an existing path with a line-range suffix',
    expect: 'silent',
    why: 'the `:NN-NN` suffix is being read as part of the path, which fails every header precise enough to cite lines',
    input: header(' * Source: src/index.ts:12-40 (`start`)'),
  },
  {
    name: 'a broken path under a DIFFERENT field',
    expect: 'silent',
    why: 'field scoping is gone, so the check now reads paths out of prose and unrelated header fields',
    input: header(' * Source: src/index.ts', ' * Decision: see src/does/not/exist-at-all.ts'),
  },
  {
    name: 'a broken `specs/` path',
    expect: 'silent',
    why: 'the `specs/` exclusion has been dropped — that class records where a spec was meant to live, not a pointer, and checking it measured 78% false positives',
    input: header(' * Source: specs/app/analytics/no-such-file.spec.ts'),
  },
]

/** The predicate `runCanaries` proves against every fixture above. */
export const classify = (source: string): boolean =>
  findSourcePaths('canary.spec.ts', source).some((ref) => !pathResolves(ref.path))

// =============================================================================
// Baseline
// =============================================================================

/** `{ "specs/x.spec.ts": ["src/gone.ts"] }` — exact paths, not counts. */
type Baseline = Readonly<Record<string, readonly string[]>>

/**
 * The shape, DECODED rather than cast.
 *
 * A hand-edit that changes the shape is an error at the boundary rather than an
 * `undefined` deep inside the comparison. `lib/drift/baseline.ts` owns the
 * read.
 */
const BaselineShape = Schema.Record(Schema.String, Schema.Array(Schema.String))

const readBaseline = (): Baseline =>
  readCommittedBaseline(BASELINE_PATH, BaselineShape, {
    check: 'check-spec-source-header-drift',
    updateCommand: 'bun run scripts/drift/check-spec-source-header-drift.ts --write-baseline',
  })

const toBaseline = (broken: readonly PathRef[]): Baseline =>
  Object.fromEntries(
    [...new Set(broken.map((b) => b.file))]
      .sort()
      .map((file) => [
        file,
        [...new Set(broken.filter((b) => b.file === file).map((b) => b.path))].sort(),
      ])
  )

// =============================================================================
// Walk
// =============================================================================

/**
 * Exported so a unit test can point the walk at a root that does not exist —
 * the shared {@link walkSync} throws rather than returning `[]`, and that is
 * the behaviour this check's floor depends on.
 */
export const walkSpecFiles = (dir: string = SPECS_DIR): readonly string[] =>
  walkSync({ root: dir, extensions: ['.spec.ts'] })

// =============================================================================
// Orchestrator entry point
// =============================================================================

const formatReport = (unbaselined: readonly PathRef[]): string => {
  const lines: string[] = [
    'Spec Source Header Drift — a spec `Source:` header points at a file that does not exist.',
    '',
    '  The module was almost certainly moved or renamed and the pointer did not follow.',
    '  Find where it went and update the header; do not delete the field — it is how a',
    '  reader gets from a failing test to the code under test.',
    '',
  ]
  for (const ref of unbaselined) {
    lines.push(`  ${relative(REPO_ROOT, ref.file)}:${ref.line}`)
    lines.push(`    Source: ${ref.path}   <- does not exist`)
  }
  lines.push('')
  lines.push(
    '  If this path is legitimately unresolvable and must stay, add it to ' +
      `${relative(REPO_ROOT, BASELINE_PATH)} with --write-baseline and say why in the commit.`
  )
  return lines.join('\n')
}

export function runSpecSourceHeaderDrift(writeBaseline = false): DriftOutcome {
  runCanaries(CHECK, CANARIES, classify)

  const files = walkSpecFiles()
  assertFloor({
    check: CHECK,
    name: 'spec file(s) walked from specs/',
    actual: files.length,
    min: MIN_SPEC_FILES,
    why: 'The specs/ walk is broken — a zero-finding run over an empty corpus reads as success and must not.',
  })

  const refs = files.flatMap((file) =>
    findSourcePaths(relative(REPO_ROOT, file), readFileSync(file, 'utf8'))
  )
  assertFloor({
    check: CHECK,
    name: '`Source:` path reference(s) extracted',
    actual: refs.length,
    min: MIN_PATH_REFS,
    why: 'The FIELD parser is broken even though the file walk is healthy — every subsequent run would be vacuously green over a corpus it cannot read.',
  })

  const broken = refs.filter((ref) => !pathResolves(ref.path))

  if (writeBaseline) {
    writeCommittedBaseline(BASELINE_PATH, toBaseline(broken))
    console.log(
      `  Wrote ${relative(REPO_ROOT, BASELINE_PATH)}: ${broken.length} broken reference(s) ` +
        `across ${new Set(broken.map((b) => b.file)).size} file(s).`
    )
    return { ok: true, report: '' }
  }

  const baseline = readBaseline()
  const baselineSize = Object.values(baseline).reduce((n, paths) => n + paths.length, 0)
  const isBaselined = (ref: PathRef): boolean => (baseline[ref.file] ?? []).includes(ref.path)
  const unbaselined = broken.filter((ref) => !isBaselined(ref))

  // Entries the tree has outgrown. Reported, never fatal: a stale entry is the
  // residue of somebody FIXING a header, and failing the build for that would
  // punish exactly the work this check exists to provoke.
  const stillBroken = new Set(broken.map((ref) => `${ref.file}\0${ref.path}`))
  const stale = Object.entries(baseline).flatMap(([file, paths]) =>
    paths.filter((path) => !stillBroken.has(`${file}\0${path}`)).map((path) => `${file} ${path}`)
  )

  censusLine(TAG, [
    `walked ${files.length} spec file(s), extracted ${refs.length} \`Source:\` path reference(s)`,
    `${broken.length} do not resolve, of which ${unbaselined.length} ` +
      `${unbaselined.length === 1 ? 'is' : 'are'} NEW (not in the baseline) and must be 0`,
    `baseline holds ${baselineSize} known breakage(s) awaiting repair by product-specs-architect` +
      `${stale.length > 0 ? `, ${stale.length} of which ${stale.length === 1 ? 'is' : 'are'} now FIXED — prune with --write-baseline` : ''}`,
    `emptiness guarantee: the walk is floored at ${MIN_SPEC_FILES} files and the field parser at ` +
      `${MIN_PATH_REFS} references, and the detector is proved on every run by ${canaryCensus(CANARIES)}`,
    'neither the broken count nor the baseline size is floored: the healthy value of both is zero',
    `not covered: ${SCOPE_NOTES.join('; ')}`,
  ])

  if (stale.length > 0) {
    console.log(
      `  ${stale.length} baseline entr${stale.length === 1 ? 'y is' : 'ies are'} stale (the header was repaired). ` +
        `Prune with: bun run scripts/drift/check-spec-source-header-drift.ts --write-baseline`
    )
  }

  return {
    ok: unbaselined.length === 0,
    report: unbaselined.length === 0 ? '' : formatReport(unbaselined),
  }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runSpecSourceHeaderDrift(baselineUpdateRequested(process.argv))
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Spec Source Header Drift — no new unresolvable `Source:` pointers')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-spec-source-header-drift failed: ${message}`)
    process.exit(2)
  }
}
