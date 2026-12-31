#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Migration Snapshot Chain
 *
 * Every drizzle-kit snapshot names its parent(s) in `prevIds`. A dialect's
 * migration set is generatable only while those links close into ONE head:
 * the snapshot no other snapshot names as a parent. Two heads mean two
 * branches nobody merged, and `drizzle-kit generate` then has to reconcile
 * them before it can diff the schema. On SQLite (full-state snapshots) the
 * reconciliation compares each branch's state against the fork parent, finds
 * the same table created on both sides, and REFUSES: "Conflicting migrations
 * detected", exit 1. Nobody can generate the next migration until the chain
 * is repaired by hand.
 *
 * WHY A GATE. PostgreSQL's footprint engine can find two branches commutative
 *   and stay quiet while SQLite's full-state engine refuses. Nothing else
 *   reports it: the runtime migrator reads folders by NAME (ADR-030), never
 *   `prevIds`, so boot, the upgrade-path test and Released Migration
 *   Immutability all pass.
 *
 * CONTRACT, per dialect directory (`drizzle/`, `drizzle/sqlite/`):
 *   - every snapshot has an id, and no id is used twice;
 *   - every `prevIds` entry is another snapshot's id, or the origin id;
 *   - exactly ONE head.
 *
 * FIX
 *   Re-link, never touch `migration.sql` (those are frozen once released):
 *   point the later head's `prevIds` at the other head (a merge edge), then
 *   make that snapshot describe the merged state. A PostgreSQL snapshot is a
 *   `diff` and needs nothing more. A SQLite snapshot holds the full `ddl`:
 *   run `bun run db:generate:sqlite`, copy the emitted snapshot's `ddl` into
 *   the re-linked one, delete the emitted folder, and re-run until it prints
 *   `No schema changes`. `bun run db:generate` must say the same for
 *   PostgreSQL. Recipe: docs/infrastructure/database/drizzle.md.
 *
 * Snapshots never ship in the binary and are never read at runtime, so this
 * check guards the developer tooling only. ENFORCING, no baseline.
 *
 * Skip flag: `--skip-migration-snapshot-chain`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import type { DriftOutcome } from '../lib/drift-types'

/** The parent drizzle-kit writes into the first snapshot of a set. */
export const ORIGIN_SNAPSHOT_ID = '00000000-0000-0000-0000-000000000000'

/** The two dialect sets, relative to the repository root. */
export const DIALECT_DIRS = ['drizzle', 'drizzle/sqlite'] as const

export interface SnapshotLink {
  readonly folder: string
  readonly id: string
  readonly prevIds: readonly string[]
}

export interface ChainReport {
  readonly dir: string
  readonly snapshots: number
  readonly heads: readonly SnapshotLink[]
  readonly problems: readonly string[]
}

const readLink = (folder: string, path: string): SnapshotLink => {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  const record = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const id = typeof record['id'] === 'string' ? record['id'] : ''
  const prevIds = Array.isArray(record['prevIds'])
    ? record['prevIds'].filter((it): it is string => typeof it === 'string')
    : []
  return { folder, id, prevIds }
}

/** The snapshots of one dialect directory, in folder-name order. */
export const readDialectLinks = (absDir: string): readonly SnapshotLink[] =>
  readdirSync(absDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b))
    .filter((name) => existsSync(join(absDir, name, 'snapshot.json')))
    .map((name) => readLink(name, join(absDir, name, 'snapshot.json')))

/** Pure: the heads and every broken link of one dialect's snapshot graph. */
export const analyseChain = (dir: string, links: readonly SnapshotLink[]): ChainReport => {
  const ids = new Set(links.map((link) => link.id))
  const parents = new Set(links.flatMap((link) => link.prevIds))
  const duplicates = links.flatMap((link, index) => {
    const first = links.findIndex((other) => other.id === link.id)
    return first === index || link.id.length === 0
      ? []
      : [`${dir}/${link.folder}: id ${link.id} is also the id of ${links[first]?.folder}`]
  })
  const missingIds = links
    .filter((link) => link.id.length === 0)
    .map((link) => `${dir}/${link.folder}: snapshot has no id`)
  const dangling = links.flatMap((link) =>
    link.prevIds
      .filter((prev) => prev !== ORIGIN_SNAPSHOT_ID && !ids.has(prev))
      .map((prev) => `${dir}/${link.folder}: prevIds names ${prev}, which no snapshot carries`)
  )
  const heads = links.filter((link) => link.id.length > 0 && !parents.has(link.id))
  const headProblems =
    heads.length === 1
      ? []
      : [
          `${dir}: ${heads.length} heads, expected exactly one${
            heads.length === 0 ? ' (the graph is a cycle)' : ''
          }`,
          ...heads.map((head) => `    head ${dir}/${head.folder} (${head.id})`),
        ]
  return {
    dir,
    snapshots: links.length,
    heads,
    problems: [...missingIds, ...duplicates, ...dangling, ...headProblems],
  }
}

export const evaluateChains = (reports: readonly ChainReport[]): DriftOutcome => {
  const summary = reports
    .map(
      (report) => `${report.dir}: ${report.snapshots} snapshot(s), ${report.heads.length} head(s)`
    )
    .join('; ')
  const problems = reports.flatMap((report) => report.problems)
  if (problems.length === 0) {
    return { ok: true, report: `Migration snapshot chain: ${summary}.` }
  }
  return {
    ok: false,
    report: [
      `Migration snapshot chain drift: ${summary}.`,
      '',
      ...problems.map((problem) => `  ${problem}`),
      '',
      '  drizzle-kit generate needs one head per dialect. Point the later head',
      "  `prevIds` at the other head; for SQLite, re-sync that snapshot's `ddl`",
      '  until `bun run db:generate:sqlite` prints `No schema changes`. Never edit',
      '  a migration.sql. Recipe: docs/infrastructure/database/drizzle.md.',
    ].join('\n'),
  }
}

export const runMigrationSnapshotChain = (root: string = REPO_ROOT): DriftOutcome => {
  const reports = DIALECT_DIRS.map((dir) => {
    const links = readDialectLinks(join(root, dir))
    assertFloor({
      check: 'check-migration-snapshot-chain',
      name: `snapshot.json file(s) under ${dir}/`,
      actual: links.length,
      min: 50,
      why: 'The migration walk collapsed (the directory or the folder layout moved).',
    })
    return analyseChain(dir, links)
  })
  const outcome = evaluateChains(reports)
  censusLine('Migration Snapshot Chain', [
    reports.map((report) => `${report.dir}: ${report.snapshots} snapshot(s)`).join(', '),
    'one head per dialect, every prevIds resolved, ids unique',
    'not covered: whether the head snapshot matches the schema (that is `db:generate` itself)',
  ])
  return outcome
}

if (import.meta.main) {
  const outcome = runMigrationSnapshotChain()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
