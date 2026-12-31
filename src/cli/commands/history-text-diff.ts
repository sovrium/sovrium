/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Comparing two versions of a TypeScript config, which is never run to be
 * read. Its modules are compared as stored text, file by file, and their lines
 * are never printed: a literal secret written in a module cannot be masked by
 * structure the way a YAML or JSON graph is. One line per file says what
 * changed and how many lines, nothing more.
 */

import { join } from 'node:path'
import { readRegularFile } from './config-history-copy'
import { bytesEqual } from './config-history-versions'

/** What closes a text comparison. */
export const TEXT_DIFF_NOTE =
  'This config is TypeScript, so it is compared as text and its lines are not shown. Compare the two version directories to read them.'

/** Whether a version's root is a TypeScript module, read as text and never run. */
export const isTypeScriptRoot = (root: string | undefined): boolean =>
  root !== undefined && /\.(?:m?ts)$/.test(root)

/** The lines of a file's bytes, read byte for byte (latin1), so no byte is lost or merged. */
const linesOf = (bytes: Uint8Array): readonly string[] =>
  Buffer.from(bytes).toString('latin1').split('\n')

/** Above this many differing lines, the count stops aligning lines. */
const MAX_ALIGNED_DIFFERENCES = 10_000

/** Counts the comparisons a difference made, to prove its cost. */
export interface StepCounter {
  steps: number
}

/** Where diagonal `k` starts on round `d`: below the best neighbour. */
const startOf = (furthest: Int32Array, at: number, k: number, d: number): number =>
  k === -d || (k !== d && furthest[at - 1]! < furthest[at + 1]!)
    ? furthest[at + 1]!
    : furthest[at - 1]! + 1

/** Follow equal lines along diagonal `k` from `x`, counting each comparison. */
const slide = (
  sides: { readonly a: readonly string[]; readonly b: readonly string[] },
  start: number,
  k: number,
  counter: StepCounter
): number => {
  const { a, b } = sides
  let x = start
  counter.steps += 1
  while (x < a.length && x - k < b.length && a[x] === b[x - k]) {
    x += 1
    counter.steps += 1
  }
  return x
}

/**
 * Myers' O(ND) difference: the number of lines removed plus added between `a`
 * and `b`, or `undefined` once it exceeds `max`. Its cost grows with the size
 * of the files times the size of the change, not with the square of the files.
 */
const myersDistance = (
  a: readonly string[],
  b: readonly string[],
  max: number,
  counter: StepCounter
): number | undefined => {
  const offset = max + 1
  const furthest = new Int32Array(2 * max + 3)
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      const x = slide({ a, b }, startOf(furthest, offset + k, k, d), k, counter)
      furthest[offset + k] = x
      if (x >= a.length && x - k >= b.length) return d
    }
  }
  return undefined
}

/** How many of each line a list holds, in one pass, for files of any size. */
const tally = (lines: readonly string[]): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
  return counts
}

/** The lines `from` holds more of than `other`. */
const excess = (from: ReadonlyMap<string, number>, other: ReadonlyMap<string, number>): number =>
  [...from].reduce((total, [line, count]) => total + Math.max(0, count - (other.get(line) ?? 0)), 0)

/** How many lines `b` removes from `a`, how many it adds, and whether they were aligned. */
export const textLineCounts = (
  a: Uint8Array,
  b: Uint8Array,
  counter: StepCounter = { steps: 0 }
): { readonly removed: number; readonly added: number; readonly aligned: boolean } => {
  const before = linesOf(a)
  const after = linesOf(b)
  const distance = myersDistance(before, after, MAX_ALIGNED_DIFFERENCES, counter)
  if (distance === undefined) {
    // Too large a change to align: counted by line multiset, and said so.
    const [left, right] = [tally(before), tally(after)]
    return { removed: excess(left, right), added: excess(right, left), aligned: false }
  }
  const shared = (before.length + after.length - distance) / 2
  return { removed: before.length - shared, added: after.length - shared, aligned: true }
}

/** One side of a text comparison: a version's directory and its plain files. */
interface TextSide {
  readonly directory: string
  readonly files: readonly string[]
}

/** The line one file earns, or none when it is the same on both sides. */
const fileLine = async (
  older: TextSide,
  newer: TextSide,
  path: string
): Promise<readonly string[]> => {
  const [a, b] = await Promise.all([
    older.files.includes(path) ? readRegularFile(join(older.directory, path)) : undefined,
    newer.files.includes(path) ? readRegularFile(join(newer.directory, path)) : undefined,
  ])
  if (a === undefined && b !== undefined) return [`+${path}: new file`]
  if (b === undefined && a !== undefined) return [`-${path}: no longer in the version`]
  if (a === undefined || b === undefined || bytesEqual(a, b)) return []
  return [changeLine(path, a, b)]
}

/** The line a file changed on both sides earns: its line counts, and how they were taken. */
const changeLine = (path: string, a: Uint8Array, b: Uint8Array): string => {
  const { removed, added, aligned } = textLineCounts(a, b)
  return aligned
    ? `~${path}: ${String(removed)} lines removed, ${String(added)} lines added`
    : `~${path}: about ${String(removed)} lines removed, ${String(added)} lines added (counted without aligning lines)`
}

/**
 * The text comparison of two versions, sorted by path, closed by
 * {@link TEXT_DIFF_NOTE}; empty when no file differs. Nothing is run.
 *
 * @public
 */
export const textDiffLines = async (
  older: TextSide,
  newer: TextSide
): Promise<readonly string[]> => {
  const paths = [...new Set([...older.files, ...newer.files])].toSorted()
  const lines = (await Promise.all(paths.map((path) => fileLine(older, newer, path)))).flat()
  return lines.length === 0 ? [] : [...lines, TEXT_DIFF_NOTE]
}
