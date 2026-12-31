#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Public JSON Schema Drift Check
 *
 * Enforces the invariant: the committed public JSON Schema snapshot
 * `schemas/app.json` is IN SYNC with `AppSchema`.
 *
 * It is the contract config authors point their editor at (YAML/JSON
 * language-server `$schema` mapping) for autocompletion + validation of
 * `app.yaml` / `app.json`, served at https://sovrium.com/schema/app.json.
 *
 * WHERE IT LIVES, AND WHY IT IS COMMITTED. The SERVED copy is produced from a
 * released binary (`sovrium schema --output …`). This repository keeps a snapshot, at
 * `schemas/app.json`, because the snapshot is what makes a schema change a REVIEWABLE
 * DIFF: every commit that changes what `AppSchema` publishes carries the contract
 * delta a config author's editor will see, in the same change-set. Comparing the
 * generator against a fresh render of itself would keep the gate and delete its
 * purpose — it could never fail.
 *
 * Unlike the embedded-runtime assets, it is a STATIC committed asset with no
 * build step, so it rots silently: every new schema definition (llms, palette,
 * systemSources, row-level predicates, contentDir.editUrl, …) that lands in
 * `src/domain/models/app/` leaves the snapshot a little more stale until authors
 * get validation errors on perfectly valid config. This sentinel catches that.
 *
 * The check regenerates the schema IN MEMORY (via the same pure
 * `generateAppJsonSchema()` the CLI uses) and byte-compares it against the
 * committed snapshot. It NEVER writes to the working tree — there is no
 * save/restore dance, because the committed file is never touched.
 *
 * Serialization matches the CLI's `handleSchemaCommand` exactly
 * (`JSON.stringify(schema, null, 2) + '\n'`), so the printed fix command
 * regenerates a byte-identical file that resolves the drift.
 *
 * THE SPLIT COMPANIONS. The same command writes, beside the full file,
 * `schemas/app.index.json` and one `schemas/app/<key>.json` per top-level key
 * plus `schemas/app/_defs.json` (`splitAppJsonSchema`). They are compared byte
 * for byte like the full file, an unexpected file under `schemas/app/` counts as
 * drift, and `.prettierignore` names them so the generator is their one writer.
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-schema-drift.ts`
 *   - `bun run quality` (via scripts/quality/check-quality.ts; skip with --skip-schema-drift)
 *
 * Exit codes: 0 in sync, 1 stale (or snapshot missing).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { generateAppJsonSchema, splitAppJsonSchema } from '@/domain/models/app/app-json-schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { DriftOutcome } from '../lib/drift-types'

const ROOT = resolve(import.meta.dir, '..', '..')

/** Repo-relative path to the committed public JSON Schema snapshot. */
export const SNAPSHOT_PATH = 'schemas/app.json'

/** The exact command a human runs to regenerate + commit the snapshot. */
export const FIX_COMMAND = `bun run src/cli/index.ts schema --output ${SNAPSHOT_PATH}`

/** Repo-relative directory holding the full snapshot and its split companions. */
const SNAPSHOT_DIR = 'schemas'

/** The split companions' base name, the full snapshot's own (`app`). */
const SPLIT_NAME = 'app'

/** Serialize one document exactly as the CLI's `schema` command writes it. */
const toJsonText = (document: unknown): string => JSON.stringify(document, null, 2) + '\n'

/**
 * Render the freshly-generated JSON Schema EXACTLY as the CLI writes it
 * (`handleSchemaCommand`): pretty-printed, 2-space indent, trailing newline.
 * The byte-for-byte match with the CLI output is what makes the fix command
 * ("regenerate the snapshot") resolve the drift.
 */
export const renderExpectedSchema = (): string => {
  return toJsonText(generateAppJsonSchema())
}

/**
 * Render the split companions EXACTLY as `sovrium schema --output schemas/app.json`
 * writes them: repo-relative path → bytes.
 */
export const renderExpectedSplit = (
  schema: Readonly<Record<string, unknown>> = generateAppJsonSchema()
): ReadonlyMap<string, string> =>
  new Map(
    splitAppJsonSchema(schema, SPLIT_NAME).map((file) => [
      `${SNAPSHOT_DIR}/${file.path}`,
      toJsonText(file.document),
    ])
  )

/** The split comparison: each list holds repo-relative paths, sorted. */
export interface SplitDriftResult {
  readonly inSync: boolean
  /** Generated, committed, and different. */
  readonly stale: readonly string[]
  /** Generated but not committed. */
  readonly missing: readonly string[]
  /** Committed under the split directory but no longer generated. */
  readonly orphaned: readonly string[]
}

/**
 * Compare the committed split files against the expected ones. `committed` maps
 * every path that exists on disk (expected paths and whatever sits in the split
 * directory) to its bytes. Pure.
 */
export const detectSplitDrift = (
  committed: ReadonlyMap<string, string>,
  expected: ReadonlyMap<string, string>
): SplitDriftResult => {
  const expectedPaths = [...expected.keys()].toSorted()
  const stale = expectedPaths.filter(
    (path) => committed.has(path) && committed.get(path) !== expected.get(path)
  )
  const missing = expectedPaths.filter((path) => !committed.has(path))
  const orphaned = [...committed.keys()].filter((path) => !expected.has(path)).toSorted()
  return {
    inSync: stale.length === 0 && missing.length === 0 && orphaned.length === 0,
    stale,
    missing,
    orphaned,
  }
}

/** One report line naming `paths`, or none when there are none. */
const section = (label: string, paths: readonly string[]): readonly string[] =>
  paths.length === 0 ? [] : [`  ${label} (${paths.length}): ${paths.join(', ')}`]

/** Render the split part of the report; empty when in sync. */
export const formatSplitDriftReport = (result: SplitDriftResult): string => {
  if (result.inSync) return ''
  return [
    'Split JSON Schema companions are STALE.',
    '',
    ...section('stale', result.stale),
    ...section('missing', result.missing),
    ...section('no longer generated', result.orphaned),
    '',
    '  Regenerate and commit them (the same command writes the full snapshot and its companions):',
    `    ${FIX_COMMAND}`,
    ...(result.orphaned.length > 0 ? ['  then delete the files no longer generated.'] : []),
  ].join('\n')
}

/** Read every committed split file: the expected paths plus anything in the split directory. */
const readCommittedSplit = (expected: ReadonlyMap<string, string>): ReadonlyMap<string, string> => {
  const splitDir = `${SNAPSHOT_DIR}/${SPLIT_NAME}`
  const listed = existsSync(resolve(ROOT, splitDir))
    ? readdirSync(resolve(ROOT, splitDir)).map((entry) => `${splitDir}/${entry}`)
    : []
  const paths = new Set([...expected.keys(), ...listed])
  return new Map(
    [...paths]
      .filter((path) => existsSync(resolve(ROOT, path)))
      .map((path) => [path, readFileSync(resolve(ROOT, path), 'utf8')])
  )
}

/** Structural summary of a drift comparison — pure, side-effect free. */
export interface DriftResult {
  readonly inSync: boolean
  readonly committedBytes: number
  readonly expectedBytes: number
  readonly committedLines: number
  readonly expectedLines: number
  /** Top-level `$defs` present in the fresh schema but not the committed one. */
  readonly addedDefs: readonly string[]
  /** Top-level `$defs` present in the committed snapshot but no longer generated. */
  readonly removedDefs: readonly string[]
}

/** Extract top-level `$defs` keys; returns [] if the text is not parseable JSON. */
const topLevelDefs = (json: string): readonly string[] => {
  try {
    const parsed = JSON.parse(json) as { readonly $defs?: Record<string, unknown> }
    return Object.keys(parsed.$defs ?? {})
  } catch {
    return []
  }
}

/**
 * Compare committed snapshot bytes against the freshly-rendered schema.
 * Pure: no file I/O, no process side effects — the unit test drives it directly.
 */
export const detectSchemaDrift = (committed: string, expected: string): DriftResult => {
  const committedDefs = new Set(topLevelDefs(committed))
  const expectedDefs = topLevelDefs(expected)
  const expectedSet = new Set(expectedDefs)
  return {
    inSync: committed === expected,
    committedBytes: Buffer.byteLength(committed),
    expectedBytes: Buffer.byteLength(expected),
    committedLines: committed.split('\n').length,
    expectedLines: expected.split('\n').length,
    addedDefs: expectedDefs.filter((d) => !committedDefs.has(d)),
    removedDefs: [...committedDefs].filter((d) => !expectedSet.has(d)),
  }
}

/** Render a human-readable report for a drift result. */
export const formatDriftReport = (result: DriftResult): string => {
  if (result.inSync) {
    return 'Public JSON Schema snapshot is in sync with AppSchema.'
  }

  const lines: string[] = [
    'Public JSON Schema snapshot is STALE.',
    '',
    `  Snapshot: ${SNAPSHOT_PATH}`,
    '  The engine-side snapshot of the contract served at https://sovrium.com/schema/app.json',
    '  (editor autocompletion + validation). It has drifted from AppSchema.',
    '',
    `  committed: ${result.committedLines} lines / ${result.committedBytes} bytes`,
    `  expected:  ${result.expectedLines} lines / ${result.expectedBytes} bytes`,
  ]

  if (result.addedDefs.length > 0) {
    lines.push(`  new definitions (${result.addedDefs.length}): ${result.addedDefs.join(', ')}`)
  }
  if (result.removedDefs.length > 0) {
    lines.push(
      `  removed definitions (${result.removedDefs.length}): ${result.removedDefs.join(', ')}`
    )
  }

  lines.push('', '  Regenerate and commit the snapshot:', `    ${FIX_COMMAND}`)
  return lines.join('\n')
}

/**
 * Run the schema-drift check and return a structured outcome (no I/O side
 * effects beyond the read). Consumed by the `check-drift.ts` orchestrator; the
 * standalone CLI shim below prints the report + maps to an exit code.
 */
export const runSchemaDrift = (): DriftOutcome => {
  const snapshotFull = resolve(ROOT, SNAPSHOT_PATH)

  let committed: string
  try {
    committed = readFileSync(snapshotFull, 'utf8')
  } catch {
    return {
      ok: false,
      report: `Public JSON Schema snapshot not found at ${SNAPSHOT_PATH}.\n  Generate it: ${FIX_COMMAND}`,
    }
  }

  const schema = generateAppJsonSchema()
  const result = detectSchemaDrift(committed, toJsonText(schema))
  const expectedSplit = renderExpectedSplit(schema)
  const split = detectSplitDrift(readCommittedSplit(expectedSplit), expectedSplit)
  const report = split.inSync
    ? `${formatDriftReport(result)}\nSplit JSON Schema companions (${expectedSplit.size} files) are in sync.`
    : [formatDriftReport(result), formatSplitDriftReport(split)].join('\n\n')
  return { ok: result.inSync && split.inSync, report }
}

const main = (): number => {
  const outcome = runSchemaDrift()
  if (outcome.ok) {
    console.log(outcome.report)
    return 0
  }
  printStderr(outcome.report)
  return 1
}

// Only run when executed directly (not when imported by the unit test or the
// check-drift.ts orchestrator).
if (import.meta.main) {
  process.exit(main())
}
