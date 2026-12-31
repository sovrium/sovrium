#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Domain Header Drift — a hand-maintained copy of a machine-readable tag.
 *
 * ONE ASSERTION
 * -------------
 * No spec file declares a `Domain:` header field. Not "the declared domain is
 * right" — the field must not exist at all. Every `@spec` and `@regression`
 * test already carries a machine-readable `@domain:*` tag that `check-progress.ts`
 * requires and enforces, so a written header is a second source of truth whose
 * only possible states are "agrees" and "disagrees".
 *
 * Like `check-spec-count-header-drift.ts`, and unlike every other check in the
 * drift gate, this one refuses a declaration rather than binding one to reality.
 * It therefore has no value of its own to maintain and cannot itself drift.
 *
 * WHY THE FIELD IS BANNED RATHER THAN POLICED
 * ---------------------------------------------
 * It has NO reader at all. The `- Domain: ...` line `check-progress.ts` PRINTS
 * into `SPEC-PROGRESS.md` comes from `specDomainBucket(file.relativePath)` —
 * the file PATH, never the header. Test-level domain comes from
 * `DOMAIN_TAG_PATTERN = /@domain:([a-z][-a-z]*)/`, which reads the tag array.
 *
 *   REDUNDANT  678 spec files carried the header. All 678 also carried
 *              `@domain:*` tags — the coverage of the header was a strict
 *              SUBSET of the coverage of the tags, which reached 997 files.
 *              The header never described a file the tags did not.
 *
 *   DIVERGENT  Comparing the two per file: 475 agreed exactly (70%), 63
 *              overlapped partially (9%), and 140 shared no token at all (21%).
 *              A fifth of a hand-maintained field disagreeing with the machine
 *              -readable one beside it is the `Spec Count:` failure mode again.
 *
 *   ORTHOGONAL The 140 were inspected before deletion, because a divergence
 *              can mean the HEADER is right and the tag wrong — in which case
 *              deleting discards a correct classification. It did not. The
 *              divergences were a different AXIS, not a stale value: the header
 *              named a LAYER (`app`, `api`, `infrastructure/rendering`) where
 *              the tag named a FEATURE (`tables`, `records`, `security`).
 *              `header="app" tags={tables}` across the 55 field-type specs, and
 *              `header="api" tags={user-mgmt}` across the 12 admin-user specs,
 *              are the two dominant shapes. Neither is wrong; the layer is
 *              already recoverable from the path (`specs/records-api/...`) and
 *              from the spec-ID prefix, so nothing was lost by removing it.
 *
 * So the cheapest correct fix to a second source of truth was removing the
 * second one. 677 headers deleted, one preserved and converted to a plain note
 * (`specs/infrastructure/page-render-cache.spec.ts`, whose value was real prose
 * naming four implementation sites rather than a taxonomy label).
 *
 * WHY A GATE
 * ---------------------------------------
 * An absence is not self-enforcing: a new spec copied from a template that
 * carries the field would bring it back file by file.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It is anchored to the FIELD form — `* Domain: <text>` in a block comment.
 * Prose that mentions a domain in passing is untouched and must stay that way,
 * as is a `@domain:` TAG, which is the thing this field duplicated and the
 * thing that must keep working. The `tag, not a field` and `prose mention`
 * canaries pin both boundaries.
 *
 * It also says nothing about whether the tags are RIGHT, nor about the tag
 * reader (`DOMAIN_TAG_PATTERN`'s `[a-z][-a-z]*` matches no digits, so
 * `@domain:i18n` captures as `i`).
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
 * this file ships. Two of them pin two blind spots a header detector can have:
 * case sensitivity and a line window.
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
const CHECK = 'check-domain-header-drift'
const TAG = 'domain-header-drift'

// =============================================================================
// Floor — a broken WALK must never read as a clean corpus
// =============================================================================

/**
 * Well under the number of spec files, so ordinary churn does not trip it but
 * a walk that returns nothing does. Matches the floor in
 * `check-spec-count-header-drift.ts`, which walks the same corpus.
 *
 * This is the ONLY floor. Re-measure before changing it; a floor invented rather
 * than observed cannot catch anything.
 */
const MIN_SPEC_FILES = 700

/** Printed on EVERY run, pass or fail. A limit nobody reads is not a limit. */
const SCOPE_NOTES: readonly string[] = [
  'this catches ONE shape (a `Domain:` FIELD in a block comment) never a `@domain:` tag, which is the machine-readable value the field duplicated and which `check-progress.ts` requires on every `@spec` and `@regression`',
  'only `specs/**/*.spec.ts` is walked: the same shape in `docs/`, in `src/`, or in an agent-authoring template is out of scope and stays hand-maintained',
  'absence of the field is not correctness — it proves only that no duplicate taxonomy is DECLARED, never that the surviving `@domain:*` tag on each test is the right one',
]

// =============================================================================
// Detector
// =============================================================================

/**
 * The field form, line-anchored, case-insensitive, unwindowed.
 *
 * All three properties are deliberate. The `Spec Count:` validator this family
 * replaces was case-sensitive (36 files invisible) and windowed to the first 50
 * lines (6 more invisible); anchoring to the start of a comment line is what
 * separates a declared field from `@domain:` inside a tag array or the word
 * "domain" inside a sentence.
 */
const DOMAIN_FIELD = /^[ \t]*\*[ \t]*domain[ \t]*:[ \t]*\S/i

export interface DomainHeader {
  readonly file: string
  readonly line: number
  readonly text: string
}

/** Every `Domain:` field declaration in one source file. */
export const findDomainHeaders = (file: string, source: string): readonly DomainHeader[] =>
  source
    .split('\n')
    .flatMap((text, i) =>
      DOMAIN_FIELD.test(text) ? [{ file, line: i + 1, text: text.trim() }] : []
    )

// =============================================================================
// Canaries — proved on every run, independent of what the tree holds
// =============================================================================

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'the field, as the deleted headers spelled it',
    expect: 'flag',
    why: 'the detector no longer recognises the field it exists to refuse; every clean result is meaningless',
    input: ['/**', ' * E2E Tests for X', ' *', ' * Domain: TABLES', ' */'].join('\n'),
  },
  {
    name: 'lowercase spelling',
    expect: 'flag',
    why: 'case sensitivity has crept in — the exact hole that left 36 `Spec count:` files unchecked in the sibling validator',
    input: ['/**', ' * domain: records-api', ' */'].join('\n'),
  },
  {
    name: 'far from the top of the file',
    expect: 'flag',
    why: 'a line window has crept in — the exact hole that hid 6 further declarations from the sibling validator',
    input: [...Array(80).fill(' * padding'), ' * Domain: pages', ' */'].join('\n'),
  },
  {
    name: 'a `@domain:` tag, not a field',
    expect: 'silent',
    why: 'the detector is now flagging the machine-readable tag this field duplicated — the one value that MUST survive, and which check-progress.ts requires on every @spec',
    input: [
      "test('TABLES-FIELD-001: creates a row', { tag: ['@spec', '@domain:tables'] }, async () => {",
      '  expect(1).toBe(1)',
      '})',
    ].join('\n'),
  },
  {
    name: 'prose mention, not a field',
    expect: 'silent',
    why: 'the detector has degraded into a text scan and is now flagging sentences that merely discuss a domain',
    input: [
      '/**',
      ' * These specs cross the tables domain: a lookup field reads through a',
      ' * relationship, so the domain boundary is exercised on both sides.',
      ' */',
    ].join('\n'),
  },
  {
    name: 'a different header field',
    expect: 'silent',
    why: 'the anchor is no longer field-specific and every spec header is now a finding',
    input: [
      '/**',
      ' * Source: specs/api/analytics/pages.spec.ts',
      ' * User Story: US-X-001',
      ' */',
    ].join('\n'),
  },
]

/** The predicate `runCanaries` proves against every fixture above. */
export const classify = (source: string): boolean =>
  findDomainHeaders('canary.spec.ts', source).length > 0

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

const formatReport = (findings: readonly DomainHeader[]): string => {
  const lines: string[] = [
    'Domain Header Drift — a spec file declares a hand-maintained `Domain:` header.',
    '',
    '  Nothing reads the field, and it duplicates the machine-readable `@domain:*` tag every',
    '  spec file carries, so the two drift apart. Delete the line — do not correct the value.',
    '',
  ]
  for (const f of findings) {
    lines.push(`  ${relative(REPO_ROOT, f.file)}:${f.line}`)
    lines.push(`    ${f.text}`)
  }
  lines.push('')
  lines.push("  The domain of a test lives in its `{ tag: ['@spec', '@domain:x'] }` array, which")
  lines.push('  check-progress.ts requires and enforces. The domain of a FILE is its path.')
  return lines.join('\n')
}

export function runDomainHeaderDrift(): DriftOutcome {
  runCanaries(CHECK, CANARIES, classify)

  const files = walkSpecFiles()
  assertFloor({
    check: CHECK,
    name: 'spec file(s) walked from specs/',
    actual: files.length,
    min: MIN_SPEC_FILES,
    why: 'The specs/ walk is broken — a zero-finding run over an empty corpus reads as success and must not.',
  })

  const findings = files.flatMap((file) => findDomainHeaders(file, readFileSync(file, 'utf8')))

  censusLine(TAG, [
    `walked ${files.length} spec file(s)`,
    `${findings.length} declared \`Domain:\` header(s), which must be 0`,
    `emptiness guarantee: the walk is floored at ${MIN_SPEC_FILES} files, and the detector is ` +
      `proved on every run by ${canaryCensus(CANARIES)} — including a \`@domain:\` tag that must ` +
      `NOT flag, since that tag is the machine-readable value the deleted field copied`,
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
    const outcome = runDomainHeaderDrift()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log('✓ Domain Header Drift — no declared domain headers')
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-domain-header-drift failed: ${message}`)
    process.exit(2)
  }
}
