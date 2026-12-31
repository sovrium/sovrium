#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Spec Count Header Drift — a hand-maintained copy of a derivable number.
 *
 * ONE ASSERTION
 * -------------
 * No spec file declares a `Spec Count:` header field. Not "the declared number
 * is right" — the field must not exist at all. The count of `@spec` tests in a
 * file is derivable FROM that file, so any written copy is a second source of
 * truth whose only possible states are "agrees" and "lies".
 *
 * This is deliberately the inverse of every other check in the drift gate. The
 * others bind a declaration to reality and fail when the two diverge; this one
 * refuses the declaration. It therefore has no number of its own to maintain and
 * cannot drift.
 *
 * WHY THE FIELD IS BANNED RATHER THAN POLICED
 * ---------------------------------------------
 * Nothing consumes it. A written count checked against the thing it copies is
 * resolved by editing the number, never by restoring a deleted test; unpoliced
 * it rots; and it is the one line two disjoint branches both edit, so it makes
 * merge conflicts.
 *
 * The derived count lives in `SPEC-PROGRESS.md`, which is generated.
 *
 * WHY A GATE
 * ---------------------------------------
 * An absence is not self-enforcing: a header is copied from the spec next door.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It is anchored to the FIELD form — `* Spec Count: <digits>` in a block
 * comment. Prose that discusses a count in passing is untouched and must stay
 * that way: four spec files legitimately reason about `@spec` counts in a
 * sentence (a per-file test budget, an id-allocation note). Those are arguments,
 * not declarations, and a text scan that swallowed them would make this check
 * unusable. The `prose mention` canary below pins that boundary.
 *
 * WHAT FAILS WHEN THERE IS NOTHING TO FIND
 * ----------------------------------------
 * A floor on the WALK, and six canaries.
 *
 * The floor sits on the number of spec files scanned — a population that does
 * NOT move when this check succeeds, because fixing a finding deletes a line,
 * never a file. The findings themselves are NOT floored and never may be: their
 * healthy value is zero, and flooring a population the check exists to shrink
 * makes the gate fail precisely when the repository gets better. See
 * `check-stale-red-claims.ts`.
 *
 * The canaries prove the detector still matches on every run, against fixtures
 * this file ships. Two of them pin the blind spots of a header detector:
 * `lowercase spelling` (a case-sensitive regex) and
 * `far from the top of the file` (a window on the first lines).
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const SPECS_DIR = join(REPO_ROOT, 'specs')
const CHECK = 'check-spec-count-header-drift'
const TAG = 'spec-count-header-drift'

// =============================================================================
// Floor — a broken WALK must never read as a clean corpus
// =============================================================================

/**
 * Well under the number of spec files, so ordinary churn does not trip it but
 * a walk that returns nothing does.
 *
 * This is the ONLY floor. Re-measure before changing it; a floor invented rather
 * than observed cannot catch anything.
 */
const MIN_SPEC_FILES = 700

/** Printed on EVERY run, pass or fail. A limit nobody reads is not a limit. */
const SCOPE_NOTES: readonly string[] = [
  'this catches ONE shape (a `Spec Count:` FIELD in a block comment) not hand-maintained counts in general; a sentence stating a count in prose is deliberately invisible here, because four spec files legitimately argue about `@spec` counts and flagging them would make the check unusable',
  'only `specs/**/*.spec.ts` is walked: the same shape in `docs/`, or in a user-story Coverage-Summary table is out of scope and stays hand-maintained',
  'absence of the field is not correctness — it proves only that no stale count is DECLARED, never that the file tests the right things',
]

// =============================================================================
// Detector
// =============================================================================

/**
 * The field form, line-anchored, case-insensitive, unwindowed.
 *
 * All three properties are deliberate: a header may be spelled `Spec count:`, may
 * sit below the first 50 lines, and an unanchored `\*\s*` cannot tell a comment
 * field from the middle of a sentence.
 */
const SPEC_COUNT_FIELD = /^[ \t]*\*[ \t]*spec[ \t]+count[ \t]*:[ \t]*\d/i

export interface SpecCountHeader {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** Every `Spec Count:` field declaration in one source file. */
export const findSpecCountHeaders = (file: string, source: string): readonly SpecCountHeader[] =>
  source
    .split('\n')
    .flatMap((text, i) =>
      SPEC_COUNT_FIELD.test(text) ? [{ file, line: i + 1, text: text.trim() }] : []
    )

// =============================================================================
// Canaries — proved on every run, independent of what the tree holds
// =============================================================================

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'the field, as the deleted headers spelled it',
    expect: 'flag',
    why: 'the detector no longer recognises the field it exists to refuse; every clean result is meaningless',
    input: ['/**', ' * E2E Tests for X', ' *', ' * Spec Count: 3', ' */'].join('\n'),
  },
  {
    name: 'lowercase spelling',
    expect: 'flag',
    why: 'case sensitivity has come back — the exact hole that left 36 files unchecked and 13 of them drifted',
    input: ['/**', ' * Spec count: 9 (@spec) + 1 (@regression)', ' */'].join('\n'),
  },
  {
    name: 'far from the top of the file',
    expect: 'flag',
    why: 'a line window has come back, and a declaration below it is not seen',
    input: [...Array(80).fill(' * padding'), ' * Spec Count: 18', ' */'].join('\n'),
  },
  {
    name: 'prose mention, not a field',
    expect: 'silent',
    why: 'the detector has degraded into a text scan and is now flagging sentences that merely reason about counts, which four spec files legitimately do',
    input: [
      '/**',
      ' *   run (K=1 chosen because total @spec count is 10, well within the',
      ' *   budget). Net: no change to the spec count of any sibling file.',
      ' */',
    ].join('\n'),
  },
  {
    name: 'a different header field',
    expect: 'silent',
    why: 'the anchor is no longer field-specific and every spec header is now a finding',
    input: ['/**', ' * Source: specs/api/records.spec.ts', ' * User Story: US-X-001', ' */'].join(
      '\n'
    ),
  },
  {
    name: 'string literal in a test body',
    expect: 'silent',
    why: 'the comment-field anchor is gone, so assertions about the words are read as declarations of them',
    input: [
      "test('ADMIN-X-001: reports the header', async () => {",
      "  expect(banner).toBe('* Spec Count: 4')",
      '})',
    ].join('\n'),
  },
]

/** The predicate `runCanaries` proves against every fixture above. */
export const classify = (source: string): boolean =>
  findSpecCountHeaders('canary.spec.ts', source).length > 0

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

const formatReport = (findings: readonly SpecCountHeader[]): string => {
  const lines: string[] = [
    'Spec Count Header Drift — a spec file declares a hand-maintained `Spec Count:` header.',
    '',
    '  The count is derivable from the file and nothing reads a declared copy, which',
    '  drifts as soon as a test is added. Delete the line — do not correct the number.',
    '',
  ]
  for (const f of findings) {
    lines.push(`  ${relative(REPO_ROOT, f.file)}:${f.line}`)
    lines.push(`    ${f.text}`)
  }
  lines.push('')
  lines.push('  The derived count lives in the generated SPEC-PROGRESS.md.')
  return lines.join('\n')
}

export function runSpecCountHeaderDrift(): DriftOutcome {
  runCanaries(CHECK, CANARIES, classify)

  const files = walkSpecFiles()
  assertFloor({
    check: CHECK,
    name: 'spec file(s) walked from specs/',
    actual: files.length,
    min: MIN_SPEC_FILES,
    why: 'The specs/ walk is broken — a zero-finding run over an empty corpus reads as success and must not.',
  })

  const findings = files.flatMap((file) => findSpecCountHeaders(file, readFileSync(file, 'utf8')))

  censusLine(TAG, [
    `walked ${files.length} spec file(s)`,
    `${findings.length} declared \`Spec Count:\` header(s), which must be 0`,
    `emptiness guarantee: the walk is floored at ${MIN_SPEC_FILES} files, and the detector is ` +
      `proved on every run by ${canaryCensus(CANARIES)} — including the case-sensitivity and ` +
      `line-window holes that left 42 declarations unchecked under the validator this replaces`,
    `the finding count is REPORTED and never floored: its healthy value is zero`,
    `not covered: ${SCOPE_NOTES.join('; ')}`,
  ])

  return { ok: findings.length === 0, report: findings.length === 0 ? '' : formatReport(findings) }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

if (import.meta.main) {
  try {
    const outcome = runSpecCountHeaderDrift()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Spec Count Header Drift — no declared spec-count headers')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-spec-count-header-drift failed: ${message}`)
    process.exit(2)
  }
}
