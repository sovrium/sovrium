/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQLite Dual-Dialect Coverage Drift Checker (standalone)
 *
 * Keeps the hand-maintained coverage doc
 * (`docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`)
 * honest against the actual `specs/` tree.
 *
 * Two cross-dialect mechanisms exist in `specs/`:
 *
 * 1. `eachDialect(...)` wrappers (from `specs/fixtures/dialect-parameterize.ts`) —
 *    a spec FILE that runs a `@regression` workflow on both `[postgres]` and
 *    `[sqlite]`.
 * 2. `*-SQLITE-*` `@spec` probe IDs (e.g. `APP-RECORDS-CRUD-SQLITE-001`) —
 *    single-dialect SQLite parity probes.
 *
 * The coverage doc tracks both by hand, so its classification can drift from the
 * specs. This check detects two kinds of drift and exits non-zero when found:
 *
 * - UNDER-DOCUMENTED: a spec file using `eachDialect`, or a `*-SQLITE-*` probe ID,
 *   that is NOT recorded in the coverage doc.
 * - STALE CLAIM: the coverage doc records a spec path as `[parameterized]`, or
 *   lists a `*-SQLITE-*` probe ID, that no longer exists in `specs/`.
 *
 * Wiring: this IS a step in `bun run quality`, and is NOT a step in
 * `bun run progress`.
 *
 * `runSqliteCoverageDrift` is registered in the Global Drift Check gate as
 * "SQLite Coverage Drift" (`scripts/quality/check-drift.ts`, imported and listed in the
 * registry there), which `scripts/quality/check-quality.ts` spawns as its `Drift Checks`
 * step. It is skippable with `--skip-sqlite-coverage-drift`, which `quality`
 * forwards. It also remains runnable standalone via `bun run
 * check:sqlite-coverage`.
 *
 * Usage:
 *   bun run scripts/drift/check-sqlite-coverage-drift.ts [--quiet]
 *   bun run check:sqlite-coverage
 *
 * Options:
 *   --quiet   Suppress the "no drift" success line (still prints drift on failure)
 *
 * Exit codes:
 *   0  coverage doc and specs are consistent
 *   1  drift detected (details printed to stderr)
 *   2  unexpected error (missing doc, unreadable specs dir, etc.)
 */

import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SPECS_DIR = join(REPO_ROOT, 'specs')
const COVERAGE_DOC = join(
  REPO_ROOT,
  'docs/architecture/testing-strategy/sqlite-parameterization-coverage.md'
)

/**
 * Matches a spec ID carrying a `-SQLITE-<n>` segment, e.g.
 * `APP-RECORDS-AGGREGATE-SUM-SQLITE-001`. Anchored to start on a word boundary so
 * we do not partial-match a longer token.
 */
const SQLITE_PROBE_ID_RE = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-SQLITE-\d+\b/g

/** Matches an `eachDialect(` call site (the wrapper, not its import). */
const EACH_DIALECT_CALL_RE = /\beachDialect\s*\(/

/** Matches a `specs/....spec.ts` repo-relative path token inside the doc. */
const SPEC_PATH_RE = /specs\/[A-Za-z0-9./_-]+\.spec\.ts/g

// =============================================================================
// Types
// =============================================================================

/** What the `specs/` tree actually contains. */
export interface SpecScanResult {
  /** Repo-relative paths of spec files that call `eachDialect(`. */
  readonly eachDialectSpecs: ReadonlySet<string>
  /** Every `*-SQLITE-*` probe ID found across all spec files. */
  readonly sqliteProbeIds: ReadonlySet<string>
}

/** What the coverage doc claims, parsed from its markdown. */
export interface DocClaims {
  /** Spec paths recorded on a line that also carries the `[parameterized]` tag. */
  readonly parameterizedSpecs: ReadonlySet<string>
  /** Every `*-SQLITE-*` probe ID mentioned anywhere in the doc. */
  readonly sqliteProbeIds: ReadonlySet<string>
}

/** A single drift finding. */
export interface DriftFinding {
  readonly kind:
    | 'undocumented-eachDialect'
    | 'undocumented-sqlite-probe'
    | 'stale-parameterized-claim'
    | 'stale-sqlite-probe-claim'
  readonly subject: string
  readonly message: string
}

// =============================================================================
// Pure parsing helpers (unit-tested)
// =============================================================================

/**
 * Extract the set of `eachDialect`-using spec paths and the set of `*-SQLITE-*`
 * probe IDs from an in-memory map of `{ relativePath -> fileContents }`.
 *
 * Pure: no filesystem access, so unit tests feed fixtures directly.
 */
export const scanSpecSources = (files: ReadonlyMap<string, string>): SpecScanResult => {
  const eachDialectSpecs = new Set<string>()
  const sqliteProbeIds = new Set<string>()

  for (const [path, contents] of files) {
    if (EACH_DIALECT_CALL_RE.test(contents)) {
      eachDialectSpecs.add(path)
    }
    for (const match of contents.matchAll(SQLITE_PROBE_ID_RE)) {
      sqliteProbeIds.add(match[0])
    }
  }

  return { eachDialectSpecs, sqliteProbeIds }
}

/**
 * Parse the coverage doc markdown into the claims it makes.
 *
 * - A spec path is "documented as parameterized" when it appears on a line that
 *   ALSO contains the literal `[parameterized]` tag. This is intentionally forgiving:
 *   a path mentioned only on a "Not parameterized" line (e.g. `filtering-sorting`)
 *   is NOT treated as a parameterized claim.
 * - A `*-SQLITE-*` probe ID is "documented" when it appears anywhere in the doc.
 *
 * Pure: takes the doc text, returns the parsed claims.
 */
export const parseDocClaims = (docText: string): DocClaims => {
  const parameterizedSpecs = new Set<string>()
  const sqliteProbeIds = new Set<string>()

  for (const line of docText.split('\n')) {
    if (line.includes('[parameterized]')) {
      for (const match of line.matchAll(SPEC_PATH_RE)) {
        parameterizedSpecs.add(match[0])
      }
    }
  }

  for (const match of docText.matchAll(SQLITE_PROBE_ID_RE)) {
    sqliteProbeIds.add(match[0])
  }

  return { parameterizedSpecs, sqliteProbeIds }
}

// =============================================================================
// Pure drift detection (unit-tested)
// =============================================================================

const sortedDiff = (have: ReadonlySet<string>, documented: ReadonlySet<string>): string[] =>
  [...have].filter((item) => !documented.has(item)).sort()

/**
 * Compare what the specs contain against what the doc claims, in both directions,
 * and return all drift findings. Empty array = consistent.
 *
 * Pure: takes the two parsed structures, returns findings.
 */
export const detectDrift = (specs: SpecScanResult, doc: DocClaims): DriftFinding[] => {
  const findings: DriftFinding[] = []

  // Direction 1: specs that are cross-dialect but undocumented.
  for (const path of sortedDiff(specs.eachDialectSpecs, doc.parameterizedSpecs)) {
    findings.push({
      kind: 'undocumented-eachDialect',
      subject: path,
      message: `Spec uses eachDialect() but is not recorded as [parameterized] in the coverage doc`,
    })
  }
  for (const id of sortedDiff(specs.sqliteProbeIds, doc.sqliteProbeIds)) {
    findings.push({
      kind: 'undocumented-sqlite-probe',
      subject: id,
      message: `SQLite probe ID is present in specs/ but not listed in the coverage doc`,
    })
  }

  // Direction 2: doc claims that no longer hold in specs.
  for (const path of sortedDiff(doc.parameterizedSpecs, specs.eachDialectSpecs)) {
    findings.push({
      kind: 'stale-parameterized-claim',
      subject: path,
      message: `Coverage doc records this path as [parameterized] but it no longer uses eachDialect()`,
    })
  }
  for (const id of sortedDiff(doc.sqliteProbeIds, specs.sqliteProbeIds)) {
    findings.push({
      kind: 'stale-sqlite-probe-claim',
      subject: id,
      message: `Coverage doc lists this SQLite probe ID but no spec in specs/ carries it`,
    })
  }

  return findings
}

/** Human-readable report grouped by drift kind. Pure: returns the string. */
export const formatFindings = (findings: readonly DriftFinding[]): string => {
  if (findings.length === 0) {
    return 'SQLite coverage doc is consistent with specs/ (no drift).'
  }

  const groups: Record<DriftFinding['kind'], string> = {
    'undocumented-eachDialect':
      'UNDER-DOCUMENTED — eachDialect specs missing from the coverage doc',
    'undocumented-sqlite-probe':
      'UNDER-DOCUMENTED — *-SQLITE-* probe IDs missing from the coverage doc',
    'stale-parameterized-claim':
      'STALE CLAIM — coverage doc marks a path [parameterized] that no longer uses eachDialect',
    'stale-sqlite-probe-claim':
      'STALE CLAIM — coverage doc lists a *-SQLITE-* probe ID absent from specs/',
  }

  const lines: string[] = [
    `SQLite coverage drift detected (${findings.length} finding(s)):`,
    '',
    'Fix: update docs/architecture/testing-strategy/sqlite-parameterization-coverage.md',
    'to match the specs (add missing entries, or remove stale ones).',
    '',
  ]

  for (const kind of Object.keys(groups) as DriftFinding['kind'][]) {
    const inGroup = findings.filter((f) => f.kind === kind)
    if (inGroup.length === 0) continue
    lines.push(`  ${groups[kind]}:`)
    for (const finding of inGroup) {
      lines.push(`    - ${finding.subject}`)
    }
    lines.push('')
  }

  return lines.join('\n').trimEnd()
}

// =============================================================================
// Filesystem-backed scan (impure shell)
// =============================================================================

const collectSpecFiles = async (dir: string): Promise<Map<string, string>> => {
  const out = new Map<string, string>()

  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true })
    await Promise.all(
      entries.map(async (entry) => {
        const full = join(current, entry.name)
        if (entry.isDirectory()) {
          await walk(full)
          return
        }
        if (entry.isFile() && entry.name.endsWith('.spec.ts')) {
          const contents = await readFile(full, 'utf8')
          out.set(relative(REPO_ROOT, full), contents)
        }
      })
    )
  }

  await walk(dir)
  return out
}

// =============================================================================
// CLI entry
// =============================================================================

/**
 * Run the SQLite-coverage drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator. Rejects (rather than exiting)
 * on an unexpected filesystem error so the caller decides how to surface it —
 * the standalone CLI shim maps that rejection to exit code 2.
 */
export const runSqliteCoverageDrift = async (): Promise<DriftOutcome> => {
  const [specFiles, docText] = await Promise.all([
    collectSpecFiles(SPECS_DIR),
    readFile(COVERAGE_DOC, 'utf8'),
  ])

  const findings = detectDrift(scanSpecSources(specFiles), parseDocClaims(docText))
  return { ok: findings.length === 0, report: formatFindings(findings) }
}

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const outcome = await runSqliteCoverageDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }

  if (!quiet) {
    console.log(outcome.report)
  }
}

// Only run when executed directly (not when imported by the unit test or the
// check-drift.ts orchestrator).
if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-sqlite-coverage-drift failed: ${message}`)
    process.exit(2)
  })
}
