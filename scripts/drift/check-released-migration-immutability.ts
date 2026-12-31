#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Released Migration Immutability Check
 *
 * A migration that has shipped in a release is FROZEN. New schema changes are
 * always expressed as brand-new incremental migrations appended after the
 * existing set — for BOTH dialects — never by editing, renaming, re-numbering,
 * squashing or deleting a migration that is already out there.
 *
 * WHY THIS IS LOAD-BEARING
 *   Drizzle's runtime migrator decides what to apply from the migration's
 *   IDENTITY, and under drizzle v1 that identity is the folder NAME:
 *
 *     1. `readMigrationFiles` walks `<dir>/<YYYYMMDDHHMMSS>_<name>/migration.sql`,
 *        deriving `name` from the folder and `folderMillis` from its 14-digit
 *        prefix (UTC, SECOND precision).
 *     2. On first boot against a pre-v1 database it UPGRADES
 *        `__drizzle_migrations`, adding `name` and `applied_at`, and back-fills
 *        the existing rows by matching their `created_at` — truncated to
 *        seconds — against `folderMillis`, falling back to the content HASH
 *        when the timestamp is ambiguous or absent.
 *     3. Thereafter it applies every local migration whose NAME is not already
 *        in the table.
 *
 *   Two consequences, and both are why this check exists:
 *
 *   - RENAMING a released migration re-runs it. The new folder name is not in
 *     `__drizzle_migrations`, so step 3 applies it again →
 *     `CREATE TABLE … already exists` →
 *     `Sovrium failed to start: MigrationError` for every existing install,
 *     while a fresh install boots.
 *   - EDITING a released migration's bytes breaks the step-2 hash fallback. It
 *     is a fallback rather than the primary path, so the damage is narrower
 *     than a rename — but it is still the difference between an upgrade that
 *     completes and one that throws "migrations in the database that do not
 *     match any local migration".
 *
 *   Under drizzle v0 the model is TIMESTAMP-based instead (`meta/_journal.json`
 *   `when` versus the last applied `created_at`, content hash stored but
 *   ignored). A `git bisect` to a pre-v1 tag lands on it, which is why the v0
 *   reader below has to work.
 *
 * WHY NO OTHER GATE CATCHES IT
 *   It is invisible on a fresh install (a new database applies the rewritten
 *   `0000` cleanly) and invisible to prettier, eslint, typecheck, knip and the
 *   unit suite, none of which model "a database that already exists elsewhere".
 *
 * DUAL MODE — THE POINT OF THIS FILE'S DESIGN
 *   A tag can hold the v0 layout
 *   (`<dir>/meta/_journal.json` beside flat `<dir>/<NNNN>_<tag>.sql`) or the v1
 *   layout (`<dir>/<14digits>_<name>/migration.sql`, no journal), reached by a
 *   one-way `drizzle-kit up`. So the RELEASED tag and the WORKING TREE can
 *   legitimately be in DIFFERENT layouts, and the check has to compare across
 *   them without either waving through a real rewrite or flagging the
 *   conversion itself.
 *
 *   Both sides are therefore normalised to the same record —
 *   `{dialectDir, ordinal, name, whenMillis, sha256, path}` — with the layout
 *   detected INDEPENDENTLY per side and per dialect directory. Four assertions
 *   then run against those records, per dialect directory:
 *
 *     (1) every released migration still EXISTS — matched by name within a
 *         mode, by name SUFFIX across the v0→v3 transition (`0000_icy_northstar`
 *         ↔ `20260602205447_icy_northstar`);
 *     (2) its bytes are unchanged — matched pair, different sha256 → `edited`;
 *     (3) its `whenMillis` is preserved — EXACTLY within a mode, and only at
 *         SECOND granularity across the v0→v3 transition, because
 *         `drizzle-kit up` names the folder from `when` truncated to the
 *         second and the sub-second remainder is unrecoverable;
 *     (4) the `localeCompare` order of the current names reproduces the
 *         released ordinal order — a reordering changes what runs first.
 *
 *   Migrations added after the tag are never findings; appending is the whole
 *   point.
 *
 * ANTI-SILENT-PASS
 *   A guard that quietly checks nothing is worse than no guard, and every
 *   condition below is a THROW (which `check-drift.ts`'s `runOne` turns into a
 *   loud failed result), never a clean exit:
 *     1. No release tag is visible — a shallow clone or unfetched tags. CI
 *        fetches the newest tag explicitly for this reason.
 *     2. A dialect directory yields ZERO records from whichever mode was
 *        detected. "0 modified" reads identically whether it compared 14
 *        migrations or none.
 *     3. The layout is UNDECIDABLE at the tag — neither a journal nor a single
 *        `<14digits>_<name>/migration.sql` — so there is nothing to normalise.
 *     4. A record's SQL does not resolve, or a v3 folder's 14-char prefix is
 *        not a real UTC timestamp. Either way the records describe a fiction.
 *     5. A `meta/_journal.json` exists in a v3 WORKING TREE. drizzle v1's
 *        `readMigrationFiles` THROWS on sight of one, so this is a boot
 *        failure that no other gate models.
 *     6. The tag is v3 and the working tree is v0 — a regression to a layout
 *        the shipped migrator can no longer read.
 *
 * Usage:
 *   bun run scripts/drift/check-released-migration-immutability.ts
 *
 * Invoked by:
 *   - standalone (above)
 *   - `bun run quality` → `scripts/quality/check-drift.ts` (Global Drift Check gate)
 *
 * Exit codes: 0 clean, 1 findings, 2 unexpected error (including every
 * anti-silent-pass condition — a tooling failure, not a content violation).
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'
import { RELEASE_TAG_GLOB, RELEASE_TAG_PATTERN } from '../release/analyze-commits'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const ROOT = resolve(import.meta.dir, '..', '..')

/** Subtree holding every generated migration, both dialects. */
const MIGRATIONS_ROOT = 'drizzle'

/**
 * The migration directories the runtime migrator reads — one per dialect.
 *
 * Enumerated rather than discovered: a dialect directory that MOVED must fail
 * loudly, not silently drop out of the checked set. If a third dialect ships,
 * add it here in the same change that adds its migrator.
 *
 * `drizzle/sqlite` is NESTED inside `drizzle`, so every walk over the pg
 * directory must exclude it — see `pathsUnder`.
 */
const DIALECT_DIRS: readonly string[] = ['drizzle', 'drizzle/sqlite']

/** v0: the journal that made a directory's layout self-describing. */
const JOURNAL_SUFFIX = 'meta/_journal.json'

/** v1: a migration is a directory holding exactly this file. */
const MIGRATION_FILENAME = 'migration.sql'

/** v1 folder identity: `<YYYYMMDDHHMMSS>_<name>`. */
const V3_FOLDER_PATTERN = /^(\d{14})_(.+)$/

/** v0 file identity: `<NNNN>_<name>.sql`. */
const V0_TAG_PATTERN = /^(\d+)_(.+)$/

const RERUN_COMMAND = 'bun run scripts/drift/check-released-migration-immutability.ts'

/** Findings listed verbatim per class before the report switches to a count. */
const MAX_LISTED = 10

const SCOPE_NOTES: readonly string[] = [
  'snapshots (`meta/*_snapshot.json` under v0, `<folder>/snapshot.json` under v1) are NOT ' +
    'compared — they are drizzle-kit’s generation state and are never read by the runtime ' +
    'migrator, so rewriting one cannot break an upgrade (only the NEXT generated diff)',
  'migrations added after the tag are not checked at all — they are not released yet, ' +
    'and are still free to be amended',
  'SQL SEMANTICS are not analysed — this compares bytes, so a released migration that ' +
    'was always wrong stays passing here',
  'a rewrite that is committed AND released under a new tag becomes the new baseline ' +
    'on the next run — the anchor moves with the tag by design',
  'across a v0→v1 layout transition `whenMillis` is compared at SECOND granularity only, ' +
    'because `drizzle-kit up` truncates it when naming the folder; a sub-second edit made ' +
    'IN that same commit is therefore invisible',
]

// =============================================================================
// Types
// =============================================================================

/** Which on-disk layout a dialect directory is in. */
export type LayoutMode = 'v0' | 'v3'

export interface JournalEntry {
  readonly idx: number
  readonly version: string
  readonly when: number
  readonly tag: string
  readonly breakpoints: boolean
}

/** Tri-state journal read; `absent` is a VERIFIED "the file is gone". */
export type JournalRead =
  | { readonly kind: 'parsed'; readonly entries: readonly JournalEntry[] }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unparseable'; readonly reason: string }

/**
 * One migration, normalised so a v0 and a v1 record are directly comparable.
 *
 * `name` is the migration's IDENTITY in its own layout — the journal `tag` under
 * v0, the folder name under v1 — and therefore differs across the transition.
 * `suffix` is the part they share, and is what matches a pair across it.
 */
export interface MigrationRecord {
  readonly dialectDir: string
  /** Position in the released sequence: journal `idx` under v0, sort index under v1. */
  readonly ordinal: number
  readonly name: string
  /** `name` with its numeric prefix stripped — stable across the layout change. */
  readonly suffix: string
  /** Journal `when` under v0; the folder prefix decoded as UTC under v1. */
  readonly whenMillis: number
  readonly sha256: string
  /** Repo-relative path of the SQL this record describes. */
  readonly path: string
}

export interface DialectSnapshot {
  readonly dialectDir: string
  readonly mode: LayoutMode
  readonly records: readonly MigrationRecord[]
}

export type ImmutabilityFindingKind =
  'edited' | 'renamed' | 'deleted' | 'when-changed' | 'order-changed'

export interface ImmutabilityFinding {
  readonly kind: ImmutabilityFindingKind
  readonly path: string
  readonly message: string
}

// =============================================================================
// Pure helpers
// =============================================================================

/**
 * The newest release tag present in the repository, or `undefined` when none is.
 *
 * Deliberately NOT `git describe --tags`: in a shallow CI checkout the tag
 * commits are not reachable from HEAD, so `describe` answers "no tags can
 * describe" even when the tag's tree is fully fetched and readable. Highest
 * semver is also the semantically correct anchor here — a migration released in
 * v0.22.2 is released whether or not the current branch descends from it. Pure.
 */
export const pickLatestReleaseTag = (tags: readonly string[]): string | undefined => {
  const parsed = tags
    .map((tag) => tag.trim())
    .filter((tag) => RELEASE_TAG_PATTERN.test(tag))
    .map((tag) => {
      const [major = 0, minor = 0, patch = 0] = tag.slice(1).split('.').map(Number)
      return { tag, major, minor, patch }
    })
    .sort((a, b) => a.major - b.major || a.minor - b.minor || a.patch - b.patch)
  return parsed.at(-1)?.tag
}

/**
 * Parse a v0 `_journal.json` payload into entries.
 *
 * KEPT PERMANENTLY even though the working tree is v1: a `git bisect` or a
 * `git checkout` to any tag at or before v0.24.0 lands on the v0 layout, and a
 * check that could not read it there would be inert exactly when someone is
 * hunting a migration bug.
 *
 * Every field is validated: a journal whose shape drifted must read as
 * `unparseable` (a hard failure) rather than as an empty entry list, which
 * would make every assertion vacuously pass. Pure.
 */
export const parseJournal = (raw: string | undefined, where: string): JournalRead => {
  if (raw === undefined) return { kind: 'absent' }

  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { kind: 'unparseable', reason: `${where} is not valid JSON: ${message}` }
  }
  if (payload === null || typeof payload !== 'object') {
    return { kind: 'unparseable', reason: `${where} did not parse to an object.` }
  }
  const { entries } = payload as Record<string, unknown>
  if (!Array.isArray(entries)) {
    return { kind: 'unparseable', reason: `${where} has no \`entries\` array.` }
  }

  const out: JournalEntry[] = []
  for (const [index, entry] of entries.entries()) {
    if (entry === null || typeof entry !== 'object') {
      return { kind: 'unparseable', reason: `${where} entry ${index} is not an object.` }
    }
    const record = entry as Record<string, unknown>
    const { idx, version, when, tag, breakpoints } = record
    if (
      typeof idx !== 'number' ||
      typeof version !== 'string' ||
      typeof when !== 'number' ||
      typeof tag !== 'string' ||
      typeof breakpoints !== 'boolean'
    ) {
      return {
        kind: 'unparseable',
        reason:
          `${where} entry ${index} does not carry the expected ` +
          `{idx, version, when, tag, breakpoints} shape.`,
      }
    }
    out.push({ idx, version, when, tag, breakpoints })
  }
  return { kind: 'parsed', entries: out }
}

/**
 * Paths belonging to `dialectDir`, excluding any nested dialect directory.
 *
 * `drizzle/sqlite` lives INSIDE `drizzle`, so a naive prefix match folds the
 * SQLite set into the PostgreSQL one — which would compare SQLite DDL against
 * PostgreSQL records and report every one of them as a rename. Pure.
 */
export const pathsUnder = (paths: readonly string[], dialectDir: string): readonly string[] => {
  const nested = DIALECT_DIRS.filter(
    (dir) => dir !== dialectDir && dir.startsWith(`${dialectDir}/`)
  )
  return paths.filter(
    (path) => path.startsWith(`${dialectDir}/`) && !nested.some((dir) => path.startsWith(`${dir}/`))
  )
}

/**
 * A migration name minus its numeric prefix — `0000_icy_northstar` and
 * `20260602205447_icy_northstar` both yield `icy_northstar`.
 *
 * This is the ONLY thing a v0 record and its v1 successor share, so it is what
 * pairs them across the one-way `drizzle-kit up` conversion. Pure.
 */
export const suffixOfName = (name: string): string => {
  const v3 = V3_FOLDER_PATTERN.exec(name)
  if (v3?.[2] !== undefined) return v3[2]
  const v0 = V0_TAG_PATTERN.exec(name)
  return v0?.[2] ?? name
}

/**
 * Decode a v1 folder's 14-digit `YYYYMMDDHHMMSS` prefix as UTC milliseconds,
 * exactly as drizzle's `readMigrationFiles` does.
 *
 * Returns `undefined` for a prefix that is not a real calendar instant — a
 * folder named `99999999999999_x` parses as digits but is not a timestamp, and
 * silently treating it as one would put a fiction into every comparison. Pure.
 */
export const parseFolderMillis = (prefix: string): number | undefined => {
  if (!/^\d{14}$/.test(prefix)) return undefined
  const year = Number(prefix.slice(0, 4))
  const month = Number(prefix.slice(4, 6))
  const day = Number(prefix.slice(6, 8))
  const hour = Number(prefix.slice(8, 10))
  const minute = Number(prefix.slice(10, 12))
  const second = Number(prefix.slice(12, 14))
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  if (hour > 23 || minute > 59 || second > 59) return undefined
  const millis = Date.UTC(year, month - 1, day, hour, minute, second)
  // Round-trip guard: Date.UTC rolls e.g. Feb 31 forward silently.
  const back = new Date(millis)
  if (back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return undefined
  return millis
}

/**
 * Which layout a dialect directory is in, from its file list alone.
 *
 * `undefined` means UNDECIDABLE — neither a journal nor a single
 * `<14digits>_<name>/migration.sql` — which is FLOOR 3 rather than a default. A
 * default here would silently pick a mode and compare against nothing. Pure.
 */
export const hasJournal = (paths: readonly string[], dialectDir: string): boolean =>
  pathsUnder(paths, dialectDir).includes(`${dialectDir}/${JOURNAL_SUFFIX}`)

/** Whether the directory holds at least one `<14digits>_<name>/migration.sql`. Pure. */
export const hasV3Folders = (paths: readonly string[], dialectDir: string): boolean =>
  pathsUnder(paths, dialectDir).some((path) => {
    const rest = path.slice(dialectDir.length + 1).split('/')
    return (
      rest.length === 2 && rest[1] === MIGRATION_FILENAME && V3_FOLDER_PATTERN.test(rest[0] ?? '')
    )
  })

export const detectMode = (
  paths: readonly string[],
  dialectDir: string
): LayoutMode | undefined => {
  // v1 folders WIN when both signals are present. A journal sitting beside a
  // converted folder set is not a v0 tree — it is a v1 tree carrying a file
  // that makes drizzle throw, which FLOOR 5 reports with an actionable
  // message. Reading it as v0 instead sent the run into FLOOR 2 ("zero
  // migrations in v0 mode"), which is loud but misdiagnoses the cause.
  if (hasV3Folders(paths, dialectDir)) return 'v3'
  return hasJournal(paths, dialectDir) ? 'v0' : undefined
}

/**
 * Normalise a dialect directory into records, in whichever layout it is in.
 *
 * `readSql` returns the SQL for a repo-relative path, or `undefined` when it
 * does not resolve — which is FLOOR 4 and throws rather than dropping the
 * record, because a silently short record list is a silently weaker check.
 *
 * `hash` is injected so the pure branch stays testable without a crypto import
 * in the test. Pure with respect to those two callbacks.
 */
export const buildRecords = (
  dialectDir: string,
  mode: LayoutMode,
  paths: readonly string[],
  readSql: (path: string) => string | undefined,
  hash: (content: string) => string,
  where: string
): readonly MigrationRecord[] => {
  const scoped = pathsUnder(paths, dialectDir)

  const require_ = (path: string): string => {
    const content = readSql(path)
    if (content === undefined) {
      throw new Error(
        `${where}: ${path} is listed in the ${dialectDir} tree but its content could not be ` +
          `read. The tree is only partially present, so every immutability assertion over ` +
          `${dialectDir} would be built on an incomplete record set.`
      )
    }
    return content
  }

  if (mode === 'v0') {
    const journalPath = `${dialectDir}/${JOURNAL_SUFFIX}`
    const read = parseJournal(readSql(journalPath), `${where}:${journalPath}`)
    if (read.kind !== 'parsed') {
      throw new Error(
        read.kind === 'absent'
          ? `${where}: ${journalPath} was detected as present but could not be read.`
          : read.reason
      )
    }
    return read.entries.map((entry) => {
      const path = `${dialectDir}/${entry.tag}.sql`
      const content = require_(path)
      return {
        dialectDir,
        ordinal: entry.idx,
        name: entry.tag,
        suffix: suffixOfName(entry.tag),
        whenMillis: entry.when,
        sha256: hash(content),
        path,
      }
    })
  }

  const folders = scoped
    .filter((path) => path.endsWith(`/${MIGRATION_FILENAME}`))
    .map((path) => path.slice(dialectDir.length + 1, -(MIGRATION_FILENAME.length + 1)))
    .filter((folder) => !folder.includes('/'))
    .toSorted((a, b) => a.localeCompare(b))

  return folders.map((folder, index) => {
    const match = V3_FOLDER_PATTERN.exec(folder)
    const prefix = match?.[1]
    const whenMillis = prefix === undefined ? undefined : parseFolderMillis(prefix)
    if (whenMillis === undefined) {
      throw new Error(
        `${where}: ${dialectDir}/${folder} does not carry a decodable ` +
          `<YYYYMMDDHHMMSS>_<name> prefix. drizzle derives a migration's timestamp from that ` +
          `prefix, so a folder it cannot decode is one the runtime migrator cannot order.`
      )
    }
    const path = `${dialectDir}/${folder}/${MIGRATION_FILENAME}`
    return {
      dialectDir,
      ordinal: index,
      name: folder,
      suffix: suffixOfName(folder),
      whenMillis,
      sha256: hash(require_(path)),
      path,
    }
  })
}

/**
 * Compare one dialect directory's released records against its current ones.
 *
 * Pure: both sides are already materialised, so this is the whole verdict with
 * no filesystem and no subprocess.
 *
 * Pairing is by `name` within a mode and by `suffix` across the v0→v3
 * transition. Suffix pairing is deliberately confined to the transition: within
 * a mode a name change IS the violation, and pairing by suffix there would
 * silently forgive the exact rename that re-runs a migration on every install.
 */
export const evaluateDialect = (
  released: DialectSnapshot,
  current: DialectSnapshot,
  tag: string
): readonly ImmutabilityFinding[] => {
  const findings: ImmutabilityFinding[] = []
  const transition = released.mode === 'v0' && current.mode === 'v3'
  const key = (record: MigrationRecord): string => (transition ? record.suffix : record.name)

  const currentByKey = new Map(current.records.map((record) => [key(record), record]))
  const currentByHash = new Map(current.records.map((record) => [record.sha256, record]))

  const matched: Array<{ released: MigrationRecord; current: MigrationRecord }> = []

  for (const rec of released.records) {
    const found = currentByKey.get(key(rec))

    if (found === undefined) {
      // Bytes that reappeared under another identity are a RENAME, which is the
      // failure mode that re-runs a released migration — worth naming exactly.
      const moved = currentByHash.get(rec.sha256)
      findings.push(
        moved === undefined
          ? {
              kind: 'deleted',
              path: rec.path,
              message: `${rec.path} shipped in ${tag} and is GONE from the working tree.`,
            }
          : {
              kind: 'renamed',
              path: rec.path,
              message:
                `${rec.path} shipped in ${tag} and was RENAMED to ${moved.path}. ` +
                `drizzle identifies an applied migration by NAME, so the new name is absent from ` +
                `\`__drizzle_migrations\` and the migration RE-RUNS on every existing install.`,
            }
      )
      continue
    }

    matched.push({ released: rec, current: found })

    if (rec.sha256 !== found.sha256) {
      findings.push({
        kind: 'edited',
        path: rec.path,
        message:
          `${rec.path} shipped in ${tag} and its contents were CHANGED ` + `(now ${found.path}).`,
      })
    }

    // ASSERTION 3. Exact within a mode; second-granularity ONLY across the
    // transition, where `drizzle-kit up` truncated `when` to name the folder
    // and the sub-second remainder is not recoverable from the new layout.
    const expected = transition ? Math.floor(rec.whenMillis / 1000) * 1000 : rec.whenMillis
    if (found.whenMillis !== expected) {
      findings.push({
        kind: 'when-changed',
        path: rec.path,
        message:
          `${rec.path} shipped in ${tag} with timestamp ${rec.whenMillis}; the ` +
          `working tree now says ${found.whenMillis}` +
          (transition ? ` (expected ${expected} at second granularity).` : '.'),
      })
    }
  }

  // ASSERTION 4. Order is what decides which migration runs first, and it is
  // `localeCompare` over names — not the ordinal, which v1 does not store.
  const releasedOrder = [...matched].sort((a, b) => a.released.ordinal - b.released.ordinal)
  const currentOrder = [...matched].sort((a, b) => a.current.name.localeCompare(b.current.name))
  for (const [index, pair] of releasedOrder.entries()) {
    const actual = currentOrder[index]
    if (actual !== undefined && actual.current.name !== pair.current.name) {
      findings.push({
        kind: 'order-changed',
        path: pair.current.path,
        message:
          `${released.dialectDir}: released position ${index} was ${pair.released.name} but the ` +
          `working tree sorts ${actual.current.name} there. Reordering released migrations ` +
          `changes what the migrator runs first.`,
      })
      break
    }
  }

  return findings
}

/** Render the report. Consumed verbatim by `check-drift.ts`. Pure. */
export const formatImmutabilityReport = (
  tag: string,
  checkedRecords: number,
  modeSummary: string,
  findings: readonly ImmutabilityFinding[]
): string => {
  if (findings.length === 0) {
    return `All ${checkedRecords} migration(s) released in ${tag} are unchanged (${modeSummary}).`
  }

  const order: readonly ImmutabilityFindingKind[] = [
    'edited',
    'renamed',
    'deleted',
    'when-changed',
    'order-changed',
  ]
  const labels: Record<ImmutabilityFindingKind, string> = {
    edited: 'EDITED (a released migration’s bytes changed)',
    renamed: 'RENAMED (a released migration moved to a new identity)',
    deleted: 'DELETED (a released migration is gone)',
    'when-changed': 'TIMESTAMP CHANGED (a released migration’s instant moved)',
    'order-changed': 'ORDER CHANGED (released migrations no longer sort the same way)',
  }

  const lines: string[] = [
    `Released migration immutability: ${findings.length} finding(s) against ${tag}.`,
    '',
    'A migration that shipped in a release is FROZEN. drizzle identifies an applied',
    'migration by its NAME (the `<YYYYMMDDHHMMSS>_<name>` folder), so renaming one makes',
    'the migrator re-run it; editing one breaks the content-hash fallback that back-fills',
    '`__drizzle_migrations` on the first boot after an upgrade.',
    '',
    'So every change listed below breaks EVERY EXISTING INSTALL on its next upgrade —',
    '`CREATE TABLE … already exists` → `Sovrium failed to start: MigrationError` —',
    'while a fresh install stays perfectly green. This is the v0.12.0 incident.',
    '',
  ]

  for (const kind of order) {
    const group = findings.filter((f) => f.kind === kind)
    if (group.length === 0) continue
    lines.push(`  ${labels[kind]}`)
    for (const finding of group.slice(0, MAX_LISTED)) lines.push(`    ${finding.message}`)
    if (group.length > MAX_LISTED) lines.push(`    … and ${group.length - MAX_LISTED} more`)
    lines.push('')
  }

  lines.push(
    '  How to fix:',
    `    Restore every migration above to its ${tag} identity and bytes:`,
    `      git checkout ${tag} -- ${MIGRATIONS_ROOT}/`,
    '    then express your schema change as a NEW migration instead:',
    '      bun run db:generate                              # PostgreSQL',
    '      bun run scripts/dev/generate-sqlite-migrations.ts    # SQLite (same change)',
    '',
    '    Appending is always allowed — this check only ever objects to rewriting',
    '    history. Deleting a table means a new `DROP TABLE` migration, never editing',
    '    the `CREATE TABLE` out of an old one.',
    '',
    '    See docs/infrastructure/database/drizzle.md → "Migration Immutability".',
    '',
    '  Re-run just this check:',
    `    ${RERUN_COMMAND}`
  )
  return lines.join('\n').trimEnd()
}

// =============================================================================
// Git / filesystem shell
// =============================================================================

/**
 * The repository reads this check needs. Injected so every pure branch above is
 * testable against an in-memory fake, and so the real adapter can be pinned
 * against a throwaway git repository.
 */
export interface MigrationGitAdapter {
  /** Every release-shaped tag in the repository, reachable or not. */
  readonly listReleaseTags: () => readonly string[]
  /** Repo-relative paths under `drizzle/` present at `tag`. */
  readonly listPathsAtTag: (tag: string) => readonly string[]
  /** File content at `tag`, or `undefined` when the path is absent there. */
  readonly readAtTag: (tag: string, path: string) => string | undefined
  /** Repo-relative paths under `drizzle/` in the WORKING TREE. */
  readonly listWorkingPaths: () => readonly string[]
  /** Working-tree file content, or `undefined` when it does not exist. */
  readonly readWorking: (path: string) => string | undefined
}

/**
 * One command via {@link spawn} (SC2), never `execFileSync`, which blocks the event loop with no
 * deadline: a contended `.git` once hung this whole GATE. A failure reads as `undefined`.
 */
const commandOrUndefined = (argv: readonly string[]): Effect.Effect<string | undefined> =>
  spawn(argv, { cwd: ROOT, timeout: 30_000, throwOnError: false }).pipe(
    Effect.map((result) => (result.exitCode === 0 ? result.stdout : undefined)),
    // Read by every caller as "not resolvable"; the floors then fail an empty corpus.
    // effect-swallow: an unresolvable git read is already `undefined` to every caller
    Effect.orElseSucceed(() => undefined),
    Effect.provide(CommandServiceLive)
  )

const gitOrUndefined = (args: readonly string[]): Effect.Effect<string | undefined> =>
  commandOrUndefined(['git', ...args])

const splitLines = (text: string): readonly string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/** `[oid, path]` of each blob in `git ls-tree -r` output (`<mode> blob <oid>\t<path>`). Pure. */
export const parseLsTree = (raw: string): ReadonlyArray<readonly [string, string]> =>
  [...raw.matchAll(/^\d+ blob ([0-9a-f]+)\t(.+)$/gm)].map((m) => [m[1] ?? '', m[2] ?? ''] as const)

/** drizzle-kit generation state, never read here (see the scope line). */
export const isSnapshotPath = (path: string): boolean => /(?:^|\/|_)snapshot\.json$/.test(path)

/**
 * Each wanted path's content from `git cat-file --batch` output (`<oid> blob <size>\n<bytes>\n`,
 * size in BYTES, walked over the UTF-8 re-encoding of the captured string, exact for valid UTF-8).
 * Anything that does not line up THROWS: a misparse never passes as an unchanged migration. Pure.
 */
export const parseCatFileBatch = (
  raw: string,
  wanted: ReadonlyArray<readonly [string, string]>
): ReadonlyMap<string, string> => {
  const bytes = Buffer.from(raw, 'utf-8')
  const result = new Map<string, string>()
  let offset = 0
  for (const [oid, path] of wanted) {
    const newline = bytes.indexOf(0x0a, offset)
    const header = newline === -1 ? '' : bytes.subarray(offset, newline).toString('utf-8')
    const match = /^([0-9a-f]+) blob (\d+)$/.exec(header)
    const end = newline + 1 + Number(match?.[2] ?? -1)
    if (match?.[1] !== oid || end >= bytes.length || bytes[end] !== 0x0a) {
      throw new Error(`git cat-file --batch: no clean answer for ${path} (${oid}): "${header}"`)
    }
    result.set(path, bytes.subarray(newline + 1, end).toString('utf-8'))
    offset = end + 1
  }
  return result
}

/**
 * Build the real adapter by prefetching every git read it could need (safe: `listPathsAtTag` is
 * the FULL listing under `drizzle/`, so every file `readAtTag` is asked for is in it) and handing
 * `runReleasedMigrationImmutability` a synchronous view. ONE `git cat-file --batch`, never a
 * `git show` per file: each git process pays to open the object store, and a partial clone's lazy
 * fetches inflate that. On a checkout with many packs that is minutes against seconds for the
 * batch.
 */
export const realMigrationGitAdapter: Effect.Effect<MigrationGitAdapter> = Effect.gen(function* () {
  const tagsRaw = yield* gitOrUndefined(['tag', '--list', RELEASE_TAG_GLOB])
  const tags = tagsRaw === undefined ? [] : splitLines(tagsRaw)
  const tag = pickLatestReleaseTag(tags)

  let releasedPaths: readonly string[] = []
  let releasedContentByPath: ReadonlyMap<string, string> = new Map()

  if (tag !== undefined) {
    const lsTreeRaw = yield* gitOrUndefined(['ls-tree', '-r', tag, '--', `${MIGRATIONS_ROOT}/`])
    const entries = lsTreeRaw === undefined ? [] : parseLsTree(lsTreeRaw)
    releasedPaths = entries.map(([, path]) => path)
    const wanted = entries.filter(([, path]) => !isSnapshotPath(path))
    const oids = wanted.map(([oid]) => oid).join(' ')
    const batch = `printf '%s\\n' ${oids} | git cat-file --batch`
    const batchRaw = yield* commandOrUndefined(['sh', '-c', batch])
    // An unreadable batch leaves the map empty; `buildRecords` then throws on the first read.
    if (batchRaw !== undefined) releasedContentByPath = parseCatFileBatch(batchRaw, wanted)
  }

  // Tracked ∪ untracked-but-not-ignored (a restored or NEW untracked migration must be seen,
  // so a rename reads as one), then filtered by ACTUAL EXISTENCE: `--cached` still lists a file
  // deleted but not staged, which mid-conversion would report a v0 journal no longer on disk.
  const lsFiles = ['ls-files', '--cached', '--others', '--exclude-standard', '--']
  const workingRaw = yield* gitOrUndefined([...lsFiles, `${MIGRATIONS_ROOT}/`])
  const workingPaths = (workingRaw === undefined ? [] : splitLines(workingRaw)).filter((path) =>
    existsSync(resolve(ROOT, path))
  )

  return {
    listReleaseTags: () => tags,
    listPathsAtTag: () => releasedPaths,
    readAtTag: (_tag, path) => releasedContentByPath.get(path),
    listWorkingPaths: () => workingPaths,
    readWorking: (path) => {
      try {
        return readFileSync(resolve(ROOT, path), 'utf-8')
      } catch {
        return undefined
      }
    },
  }
})

/** Content hash. Matches what drizzle stores in `__drizzle_migrations.hash`. */
const sha256 = (content: string): string =>
  new Bun.CryptoHasher('sha256').update(content).digest('hex')

/**
 * Materialise both snapshots and evaluate them.
 *
 * Every anti-silent-pass condition THROWS: `check-drift.ts`'s `runOne` turns a
 * throw into a loud failed result, and the standalone shim exits 2. None of them
 * can be reached by a legitimate schema change — they all mean this check has
 * stopped being able to see what it claims to check.
 */
export const runReleasedMigrationImmutability = (
  adapter: MigrationGitAdapter,
  /**
   * Where the scope narration goes. Injected so the unit tests can ASSERT it
   * instead of drowning in it — a check that narrates itself is only useful if
   * the narration is itself covered.
   */
  log: (line: string) => void = console.log,
  hash: (content: string) => string = sha256
): DriftOutcome => {
  const tags = adapter.listReleaseTags()
  const tag = pickLatestReleaseTag(tags)

  // FLOOR 1: no anchor. A shallow clone, or tags that were never fetched.
  if (tag === undefined) {
    throw new Error(
      `no release tag matching ${RELEASE_TAG_PATTERN} is visible (saw ${tags.length} tag(s) ` +
        `matching '${RELEASE_TAG_GLOB}'). Without a released baseline this check compares ` +
        `nothing and would score green having verified nothing. In a shallow CI checkout, ` +
        `fetch the newest release tag first — see .github/workflows/ci.yml, step ` +
        `"Fetch newest release tag"; locally, run \`git fetch --tags\`.`
    )
  }

  const releasedPaths = adapter.listPathsAtTag(tag)
  const workingPaths = adapter.listWorkingPaths()

  const findings: ImmutabilityFinding[] = []
  const modeSummaries: string[] = []
  let checkedRecords = 0
  let unreleased = 0

  for (const dialectDir of DIALECT_DIRS) {
    const releasedMode = detectMode(releasedPaths, dialectDir)
    const currentMode = detectMode(workingPaths, dialectDir)

    // FLOOR 3: undecidable layout — neither a journal nor a v1 folder.
    if (releasedMode === undefined) {
      throw new Error(
        `${tag} has no recognisable migration layout under ${dialectDir}/ — neither ` +
          `${dialectDir}/${JOURNAL_SUFFIX} (v0) nor any ` +
          `${dialectDir}/<YYYYMMDDHHMMSS>_<name>/${MIGRATION_FILENAME} (v1). There is nothing ` +
          `to freeze, and every assertion over ${dialectDir} would pass vacuously.`
      )
    }
    if (currentMode === undefined) {
      throw new Error(
        `the working tree has no recognisable migration layout under ${dialectDir}/ — neither ` +
          `${dialectDir}/${JOURNAL_SUFFIX} (v0) nor any ` +
          `${dialectDir}/<YYYYMMDDHHMMSS>_<name>/${MIGRATION_FILENAME} (v1). ${tag} froze ` +
          `migrations there, so they cannot all simply be absent.`
      )
    }

    // FLOOR 6: a regression to a layout the shipped migrator can no longer
    // read. `drizzle-kit up` is one-way and there is no "down".
    if (releasedMode === 'v3' && currentMode === 'v0') {
      throw new Error(
        `${dialectDir}: ${tag} shipped the v1 folder layout but the working tree is back on ` +
          `the v0 journal layout. drizzle v1's readMigrationFiles THROWS on a ` +
          `meta/_journal.json, so this tree cannot boot — and the conversion is one-way ` +
          `(drizzle-kit has no "down"), so this is a revert, not a downgrade path.`
      )
    }

    // FLOOR 5: a journal inside a v1 tree is a guaranteed boot failure. Keyed
    // off `hasV3Folders` rather than the resolved mode so it stays independent
    // of how `detectMode` breaks the tie.
    if (hasV3Folders(workingPaths, dialectDir)) {
      const strayJournals = pathsUnder(workingPaths, dialectDir).filter((path) =>
        path.endsWith(`/${JOURNAL_SUFFIX}`)
      )
      if (strayJournals.length > 0) {
        throw new Error(
          `${dialectDir} is in the v1 folder layout but still contains ` +
            `${strayJournals.join(', ')}. drizzle v1's readMigrationFiles THROWS the moment it ` +
            `sees a meta/_journal.json ("We detected that you have old drizzle-kit migration ` +
            `folders"), so every boot from this tree fails. Delete the journal.`
        )
      }
    }

    const released = buildRecords(
      dialectDir,
      releasedMode,
      releasedPaths,
      (path) => adapter.readAtTag(tag, path),
      hash,
      tag
    )
    const current = buildRecords(
      dialectDir,
      currentMode,
      workingPaths,
      adapter.readWorking,
      hash,
      'the working tree'
    )

    // FLOOR 2: nothing to compare. "0 modified" reads identically whether this
    // walked 14 migrations or none.
    if (released.length === 0) {
      throw new Error(
        `${tag} yielded ZERO migrations under ${dialectDir}/ in ${releasedMode} mode. A ` +
          `released dialect directory always holds at least the baseline migration; an empty ` +
          `one means the reader is wrong, not that nothing shipped.`
      )
    }
    if (current.length === 0) {
      throw new Error(
        `the working tree yielded ZERO migrations under ${dialectDir}/ in ${currentMode} mode, ` +
          `while ${tag} froze ${released.length}. Every assertion over ${dialectDir} would ` +
          `report them all as deleted, or pass vacuously.`
      )
    }

    findings.push(
      ...evaluateDialect(
        { dialectDir, mode: releasedMode, records: released },
        { dialectDir, mode: currentMode, records: current },
        tag
      )
    )

    checkedRecords += released.length
    unreleased += current.length - released.length > 0 ? current.length - released.length : 0
    modeSummaries.push(
      `${dialectDir}: ${releasedMode}→${currentMode}, ${released.length} released` +
        (releasedMode !== currentMode ? ' — LAYOUT TRANSITION' : '')
    )
  }

  const modeSummary = modeSummaries.join('; ')

  log(
    `  Released Migration Immutability scope — baseline ${tag} (newest of ${tags.length} ` +
      `release tag(s)); froze ${checkedRecords} migration(s) across ${DIALECT_DIRS.length} ` +
      `dialect dir(s) [${modeSummary}]; ${unreleased} unreleased migration(s) in the working ` +
      `tree are deliberately unchecked; not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  return {
    ok: findings.length === 0,
    report: formatImmutabilityReport(tag, checkedRecords, modeSummary, findings),
  }
}

/**
 * The production entry point: build the real adapter (the only part of this
 * check that shells out) and run the synchronous classification over it.
 * Consumed by `check-drift.ts`, whose `DriftCheck.run` already accepts
 * `DriftOutcome | Promise<DriftOutcome>` — same shape as
 * `runDocVersionDriftAsync` in `check-doc-version-drift.ts`.
 */
export const runReleasedMigrationImmutabilityAsync = async (): Promise<DriftOutcome> => {
  const adapter = await Effect.runPromise(realMigrationGitAdapter)
  return runReleasedMigrationImmutability(adapter)
}

const main = async (): Promise<void> => {
  const outcome = await runReleasedMigrationImmutabilityAsync()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}

if (import.meta.main) {
  try {
    await main()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-released-migration-immutability failed: ${message}`)
    process.exit(2)
  }
}
