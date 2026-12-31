#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Superseded Files Drift (ADR-045).
 *
 * Every port leaves something behind: a recipe its shadcn twin replaced, an
 * island a library now renders, a `--sv-*` alias of a shadcn variable. Each is
 * recorded in one of two ledgers under `scripts/baselines/`:
 *
 *   superseded-files.json   [{ "path": "<repo-relative file>", "replacement": "<what replaces it>",
 *                              "deleteBy": "<x.y.z release>", "reason": "<why>" }]
 *   superseded-tokens.json  [{ "token": "--sv-<role>", "replacement": "--<shadcn>",
 *                              "deleteBy": "<x.y.z release>", "reason": "<why>" }]
 *
 * Two assertions, both enforcing:
 *
 *   (a) OVERDUE — a listed file or token is still present once its `deleteBy`
 *       release has been cut (`package.json` `version` ≥ `deleteBy`).
 *   (b) STALE   — a row whose file or token no longer exists anywhere. The row
 *       is spent; deleting it keeps the ledger a list of debts rather than a
 *       history.
 *
 * A token is "present" when its exact spelling appears in a non-test source
 * under `src/`, `specs/`, `scripts/` or `desktop/`, the ledger itself
 * excluded.
 *
 * Also refused: a malformed row (missing field, a `deleteBy` that is not a
 * version) — a ledger nothing can read is not an empty one.
 *
 * Skip flag: `--skip-superseded-files`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { censusLine } from '../lib/drift/floors'
import { REPO_ROOT, excludeConsoleDesignReference, walkSync } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

export const FILES_LEDGER = 'scripts/baselines/superseded-files.json'
export const TOKENS_LEDGER = 'scripts/baselines/superseded-tokens.json'

/** The trees a superseded token must leave. */
const TOKEN_TREES: readonly string[] = ['src', 'specs', 'scripts', 'desktop']

export interface SupersededRow {
  readonly subject: string
  readonly kind: 'file' | 'token'
  readonly replacement: string
  readonly deleteBy: string
  readonly reason: string
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/

/** `a ≥ b` for plain `x.y.z` versions. Pure. */
export const versionAtLeast = (a: string, b: string): boolean => {
  const pa = SEMVER.exec(a)?.slice(1).map(Number) ?? []
  const pb = SEMVER.exec(b)?.slice(1).map(Number) ?? []
  for (let i = 0; i < 3; i += 1) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x > y
  }
  return true
}

/** Parse one ledger. Returns the rows and one problem per malformed row. Pure. */
export const parseLedger = (
  raw: string,
  kind: 'file' | 'token',
  label: string
): { readonly rows: readonly SupersededRow[]; readonly problems: readonly string[] } => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return { rows: [], problems: [`${label} is not JSON: ${String(error)}`] }
  }
  if (!Array.isArray(parsed)) return { rows: [], problems: [`${label} is not a JSON array`] }
  const key = kind === 'file' ? 'path' : 'token'
  const rows: SupersededRow[] = []
  const problems: string[] = []
  parsed.forEach((entry: unknown, index) => {
    const row = (entry ?? {}) as Record<string, unknown>
    const fields = [key, 'replacement', 'deleteBy', 'reason'].map((f) => row[f])
    const [subject, replacement, deleteBy, reason] = fields
    if (
      typeof subject !== 'string' ||
      typeof replacement !== 'string' ||
      typeof deleteBy !== 'string' ||
      typeof reason !== 'string' ||
      !SEMVER.test(deleteBy) ||
      reason.trim().length === 0
    ) {
      problems.push(
        `${label}[${index}] needs string \`${key}\`, \`replacement\`, \`reason\` and an x.y.z \`deleteBy\``
      )
      return
    }
    rows.push({ subject, kind, replacement, deleteBy, reason })
  })
  return { rows, problems }
}

export interface SupersededInput {
  readonly version: string
  readonly rows: readonly SupersededRow[]
  readonly problems: readonly string[]
  /** Is the row's subject still present? */
  readonly present: (row: SupersededRow) => boolean
}

export const evaluateSuperseded = (input: SupersededInput): DriftOutcome => {
  const findings = [...input.problems.map((p) => `  MALFORMED: ${p}`)]
  for (const row of input.rows) {
    const present = input.present(row)
    if (present && versionAtLeast(input.version, row.deleteBy)) {
      findings.push(
        `  OVERDUE: ${row.kind} ${row.subject} was due for deletion by ${row.deleteBy} ` +
          `(current ${input.version}); replace its readers with ${row.replacement} and delete it.`
      )
    }
    if (!present) {
      findings.push(`  STALE: ${row.kind} ${row.subject} no longer exists; delete its ledger row.`)
    }
  }
  if (findings.length === 0) {
    return {
      ok: true,
      report: `Superseded ledgers agree: ${input.rows.length} row(s), none overdue or stale.`,
    }
  }
  return {
    ok: false,
    report: [`Superseded files drift: ${findings.length} finding(s).`, '', ...findings].join('\n'),
  }
}

const readOrEmpty = (relativePath: string): string =>
  existsSync(join(REPO_ROOT, relativePath))
    ? readFileSync(join(REPO_ROOT, relativePath), 'utf8')
    : '[]'

/** Lazily built corpus for token presence: read only when a token row exists. */
const tokenCorpus = (): readonly string[] =>
  TOKEN_TREES.flatMap((tree) =>
    existsSync(join(REPO_ROOT, tree))
      ? walkSync({
          root: join(REPO_ROOT, tree),
          extensions: ['.ts', '.tsx', '.css', '.md', '.yaml', '.json'],
          excludeTests: true,
          // The console's design reference is an export of the CURRENT config, and a
          // two-way sync may hold an older one: neither is a live use of a token.
          filter: (path) => !path.endsWith(TOKENS_LEDGER) && excludeConsoleDesignReference(path),
        }).map((path) => readFileSync(path, 'utf8'))
      : []
  )

export const runSupersededFiles = (): DriftOutcome => {
  const files = parseLedger(readOrEmpty(FILES_LEDGER), 'file', FILES_LEDGER)
  const tokens = parseLedger(readOrEmpty(TOKENS_LEDGER), 'token', TOKENS_LEDGER)
  const rows = [...files.rows, ...tokens.rows]
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
    readonly version: string
  }
  let corpus: readonly string[] | undefined
  const present = (row: SupersededRow): boolean => {
    if (row.kind === 'file') return existsSync(join(REPO_ROOT, row.subject))
    corpus ??= tokenCorpus()
    return corpus.some((text) => text.includes(row.subject))
  }
  censusLine('Superseded Files', [
    `${files.rows.length} superseded file row(s), ${tokens.rows.length} superseded token row(s)`,
    `release ${pkg.version}`,
    "a file row lives from its port's adopt commit to its deletion commit; enforcing on every population, the empty one included",
    'not covered: a superseded file nobody listed',
  ])
  return evaluateSuperseded({
    version: pkg.version,
    rows,
    problems: [...files.problems, ...tokens.problems],
    present,
  })
}

if (import.meta.main) {
  const outcome = runSupersededFiles()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
