/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-island closure CHUNK COUNTS, held by `Island Payload Budget` as a
 * ratchet that only goes down (ADR-059, "Gates first").
 *
 * WHY A COUNT AND NOT ONLY BYTES
 * ------------------------------
 * The gate already budgets the bytes each lazy island costs to mount
 * ({@link ISLAND_MOUNT_CEILINGS}). It never counted files, which is how a page
 * with two islands (`navigation-menu` + `dropdown-menu`) could fetch 85 island
 * modules and pass: Bun's `splitting: true` emits one chunk per distinct set
 * of importers, so Base UI, floating-ui and React spread across dozens of
 * files, and each one is a request discovered only when the module before it
 * evaluates. The count is also the depth of that import waterfall.
 *
 * WHAT IS COUNTED
 * ---------------
 * `fileCount` from `measureIslandClosures`: the files in the island's whole
 * static closure, walked with `collectEagerClosure` from the island's own chunk
 * on the MINIFIED production build (`buildRuntimeAssets`), shared eager chunks
 * included. That is the figure ADR-059 froze (`nav-menu-island` 44,
 * `menu-island` 73). Islands are keyed and paired exactly as the mount-cost
 * ceilings are: `islandCeilingKey` strips the hash, and a key several chunks
 * share (`index`) holds one count per chunk, compared largest to largest.
 *
 * THE RATCHET
 * -----------
 * - An island whose count exceeds its frozen value FAILS. Nothing in this repo
 *   raises a row: `--freeze-chunk-counts` refuses to write while any row would
 *   rise. A raise accepted in review is a hand edit of the row, with why the
 *   count is what it is under `reasons`. A row holds ONE reason, of its current
 *   count: it replaces the one before, and `--freeze-chunk-counts` drops it when
 *   the row goes down. Earlier raises are what git keeps.
 * - An island with no row FAILS (unbudgeted), and so does a row whose island is
 *   no longer built (it would slide onto another member of its key).
 *   `--freeze-chunk-counts` adds the first and drops the second.
 * - An island that got SMALLER is slack, never a failure, and is printed so the
 *   win can be banked with `--freeze-chunk-counts`. Chunk partitioning moves
 *   with unrelated importers, so failing on a drop would fail commits that did
 *   nothing to the island; the freeze lowers the row in the commit that wants
 *   the win recorded, which is what the ADR asks ("a drop is recorded by
 *   lowering the ceiling, never by widening it").
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatText } from '../format'

/** Where the frozen counts live. */
export const CHUNK_COUNT_BASELINE_PATH = join(
  import.meta.dir,
  '..',
  '..',
  'baselines',
  'island-chunk-counts.json'
)

/** Frozen counts per ceiling key, each list sorted largest first. */
export type ChunkCounts = Readonly<Record<string, readonly number[]>>

/** The baseline file's shape. */
export interface ChunkCountBaseline {
  readonly $comment: string
  /** Why a raised row stands where it does, by ceiling key. One per row, in the present tense. */
  readonly reasons?: Readonly<Record<string, string>>
  readonly counts: ChunkCounts
}

/** One measured island: its emitted chunk name and the files in its closure. */
export interface CountedIsland {
  readonly name: string
  readonly fileCount: number
}

/** The verdict of {@link compareChunkCounts}. */
export interface ChunkCountVerdict {
  /** Rows over their frozen value, unbudgeted islands, stale rows. Each fails the gate. */
  readonly failures: readonly string[]
  /** Rows that measured below their frozen value. Slack, printed, never failing. */
  readonly drops: readonly string[]
}

/** The result of {@link ratchetChunkCounts}: the lowered counts, or why it refused. */
export type ChunkCountRatchet =
  | { readonly ok: true; readonly counts: ChunkCounts }
  | { readonly ok: false; readonly refusals: readonly string[] }

const descending = (values: readonly number[]): readonly number[] =>
  [...values].sort((a, b) => b - a)

/**
 * Group measured islands by ceiling key, counts sorted largest first.
 *
 * `keyOf` is passed in rather than imported so this module never imports the
 * gate that imports it; the gate hands it `islandCeilingKey`.
 */
export const groupChunkCounts = (
  islands: readonly CountedIsland[],
  keyOf: (chunkName: string) => string
): ChunkCounts => {
  const grouped = new Map<string, number[]>()
  for (const island of islands) {
    const key = keyOf(island.name)
    grouped.set(key, [...(grouped.get(key) ?? []), island.fileCount])
  }
  return Object.fromEntries(
    [...grouped.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, counts]) => [key, descending(counts)])
  )
}

const FREEZE_HINT = 'bun run scripts/drift/check-island-payload-budget.ts --freeze-chunk-counts'

/**
 * Compare measured counts against the frozen ones. Pure, so the ratchet is
 * unit-tested rather than described.
 */
export const compareChunkCounts = (
  measured: ChunkCounts,
  frozen: ChunkCounts
): ChunkCountVerdict => {
  const failures: string[] = []
  const drops: string[] = []

  for (const [key, counts] of Object.entries(measured)) {
    const allowed = descending(frozen[key] ?? [])
    if (allowed.length === 0) {
      failures.push(
        `NO CHUNK COUNT for lazy island \`${key}\` (${counts.join(', ')} chunk(s)). Record it ` +
          `with \`${FREEZE_HINT}\`; an island with no count is unbudgeted.`
      )
      continue
    }
    for (const [index, count] of counts.entries()) {
      const ceiling = allowed[index]
      if (ceiling === undefined) {
        failures.push(
          `NO CHUNK COUNT for chunk ${index + 1} of \`${key}\` (${count} chunk(s)). The group ` +
            `grew; record it with \`${FREEZE_HINT}\`.`
        )
      } else if (count > ceiling) {
        failures.push(
          `CHUNK COUNT EXCEEDED for \`${key}\`: its closure is ${count} chunk(s), frozen at ` +
            `${ceiling}. Every chunk is one more request in the island's import waterfall. ` +
            `The count only goes down: find what split the closure further, or raise the ` +
            `row by hand in scripts/baselines/island-chunk-counts.json, with its reason ` +
            `under \`reasons\`, for the review to accept.`
        )
      } else if (count < ceiling) {
        drops.push(`${key} ${ceiling} -> ${count}`)
      }
    }
    if (allowed.length > counts.length) {
      failures.push(
        `STALE CHUNK COUNT(S) for \`${key}\`: ${allowed.length} frozen, ${counts.length} built. ` +
          `Drop the extra with \`${FREEZE_HINT}\`.`
      )
    }
  }

  for (const key of Object.keys(frozen)) {
    if (measured[key] !== undefined) continue
    failures.push(
      `STALE CHUNK COUNT for \`${key}\`: no such lazy island is built any more. Drop it with ` +
        `\`${FREEZE_HINT}\`.`
    )
  }

  return { failures, drops }
}

/**
 * The counts `--freeze-chunk-counts` would write: every row at its measured
 * value, new islands added, vanished ones dropped. REFUSES when any row would
 * rise, so the command can bank a drop and can never stamp a regression.
 */
export const ratchetChunkCounts = (
  measured: ChunkCounts,
  frozen: ChunkCounts
): ChunkCountRatchet => {
  const refusals: string[] = []
  for (const [key, counts] of Object.entries(measured)) {
    const allowed = descending(frozen[key] ?? [])
    for (const [index, count] of counts.entries()) {
      const ceiling = allowed[index]
      if (ceiling !== undefined && count > ceiling) {
        refusals.push(`\`${key}\` would rise from ${ceiling} to ${count} chunk(s)`)
      }
    }
  }
  return refusals.length > 0 ? { ok: false, refusals } : { ok: true, counts: measured }
}

const isCounts = (value: unknown): value is ChunkCounts =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every(
    (row) =>
      Array.isArray(row) &&
      row.length > 0 &&
      row.every((n) => Number.isInteger(n) && (n as number) > 0)
  )

const isReasons = (value: unknown): value is Readonly<Record<string, string>> =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value).every((reason) => typeof reason === 'string' && reason.trim().length > 0)

/**
 * Read and validate the baseline. Throws on a malformed file: a bad baseline
 * budgets nothing. A reason that names no row throws too: it explains nothing.
 */
export const readChunkCountBaseline = (
  path: string = CHUNK_COUNT_BASELINE_PATH
): ChunkCountBaseline => {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'))
  const { counts } = parsed as { counts?: unknown }
  const comment = (parsed as { $comment?: unknown }).$comment
  if (typeof comment !== 'string' || !isCounts(counts) || Object.keys(counts).length === 0) {
    throw new Error(
      `${path} is not a chunk-count baseline: expected { "$comment": string, "counts": ` +
        `{ "<island>": [positive integers] } } with at least one island.`
    )
  }
  const { reasons } = parsed as { reasons?: unknown }
  if (reasons === undefined) return { $comment: comment, counts }
  if (!isReasons(reasons)) {
    throw new Error(`${path}: \`reasons\` must be { "<island>": "why its count is what it is" }.`)
  }
  const orphans = Object.keys(reasons).filter((key) => counts[key] === undefined)
  if (orphans.length > 0) {
    throw new Error(`${path}: \`reasons\` names no row of \`counts\`: ${orphans.join(', ')}.`)
  }
  return { $comment: comment, reasons, counts }
}

/** The reasons that still hold: their row is present and did not go down. */
const reasonsStillHeld = (
  reasons: Readonly<Record<string, string>>,
  before: ChunkCounts,
  after: ChunkCounts
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(reasons).filter(
      ([key]) => JSON.stringify(descending(after[key] ?? [])) === JSON.stringify(before[key])
    )
  )

/** Write the baseline, formatted as `bun fmt` would, keeping its `$comment`. */
export const writeChunkCountBaseline = (
  baseline: ChunkCountBaseline,
  path: string = CHUNK_COUNT_BASELINE_PATH
): void => {
  writeFileSync(path, formatText(`${JSON.stringify(baseline, null, 2)}\n`, path))
}

/**
 * `--freeze-chunk-counts`: write the measured counts over the baseline, or
 * throw naming every row that would rise. Returns the line to print.
 */
export const freezeChunkCounts = (
  measured: ChunkCounts,
  baseline: ChunkCountBaseline,
  path: string = CHUNK_COUNT_BASELINE_PATH
): string => {
  const ratchet = ratchetChunkCounts(measured, baseline.counts)
  if (!ratchet.ok) {
    throw new Error(
      `refusing to freeze island chunk counts: ${ratchet.refusals.join('; ')}. The freeze only ` +
        `lowers rows; a raise is a hand edit with its reason under \`reasons\`.`
    )
  }
  const { $comment, reasons } = baseline
  const kept = reasons && reasonsStillHeld(reasons, baseline.counts, ratchet.counts)
  writeChunkCountBaseline(
    { $comment, ...(kept && { reasons: kept }), counts: ratchet.counts },
    path
  )
  return `Froze ${Object.keys(ratchet.counts).length} island chunk count row(s) into ${path}.`
}
