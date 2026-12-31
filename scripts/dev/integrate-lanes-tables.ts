/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hand-written files with GENERATED columns that `integrate:lanes` may merge by
 * itself: a conflict that comes only from the generated cells, or from the
 * formatter re-padding a table, resolves; a conflict in the hand-written text
 * still stops the merge.
 *
 * Why: `docs/user-stories/FEATURES.md` is a contract written by hand, but
 * `bun run progress` rewrites two of its columns (Priority and Progress) and
 * the formatter re-pads every row of a table when one cell grows. Two lanes
 * that each touch one row therefore conflict on the counters of other rows, or
 * on the padding of two hundred, though neither changed the other's words.
 *
 * The resolution never reads conflict markers. It takes the three versions git
 * holds (base, ours, theirs) and NORMALISES each: every table row loses its
 * padding (cells trimmed, a separator cell written `---`, escaped pipes kept),
 * and on a row the file's generator owns, the generated cells are replaced by
 * a mask. It then runs `git merge-file` on the three normalised texts:
 *
 * - a clean merge means the sides changed different hand-written lines: the
 *   masks are filled back, row by row, the way git takes a one-sided change
 *   (ours if ours moved from the base, else theirs, else the base), and the
 *   text is formatted again, so the table is padded as the formatter wants;
 * - any conflict left is a real text clash, and it refuses, naming the count.
 *
 * The filled numbers are provisional: the caller runs the file's regenerator
 * (`bun run progress --no-error`) after concluding the merge, and commits what
 * it rewrites, so the counters are the generator's, never arithmetic.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Effect from 'effect/Effect'
import { formatText } from '../lib/format'
import { gitExit, gitStrict } from '../lib/lane-gates'
import { parseFeatureTableRow } from '../progress/features-parser'

/** A file with generated columns: which rows the generator owns, which cells, and its regenerator. */
export interface GeneratedColumnsFile {
  readonly file: string
  /** True for a row whose `columns` the generator rewrites. */
  readonly ownsRow: (line: string) => boolean
  /** Cell indexes in `line.split('|')` (cell 0 is the empty string before the first pipe). */
  readonly columns: readonly number[]
  /** The value a mask takes when no version holds the row (a row new on one side has one). */
  readonly fallback: string
  readonly regenerate: string
}

export const GENERATED_COLUMN_FILES: readonly GeneratedColumnsFile[] = [
  {
    file: 'docs/user-stories/FEATURES.md',
    ownsRow: (line) => parseFeatureTableRow(line) !== null,
    // Priority (compile-priorities) and Progress (check-progress), as `updateFeaturesMd` writes them.
    columns: [4, 6],
    fallback: '-',
    regenerate: 'bun run progress --no-error',
  },
]

/** The declaration for a path, if any. */
export const generatedColumnsOf = (file: string): GeneratedColumnsFile | undefined =>
  GENERATED_COLUMN_FILES.find((entry) => entry.file === file)

/** Printable on purpose: a NUL byte makes `git merge-file` read the text as binary and exit 255. */
const MASK = '⟪generated⟫'
/** Split a row on its unescaped pipes, so a `\|` inside a cell stays in the cell. */
const cellsOf = (line: string): string[] => line.split(/(?<!\\)\|/)
const isSeparator = (cell: string): boolean => /^:?-+:?$/.test(cell)

const normaliseLine = (line: string, spec: GeneratedColumnsFile): string => {
  if (!line.startsWith('|')) return line
  const owned = spec.ownsRow(line)
  const cells = cellsOf(line).map((cell, index) => {
    const trimmed = cell.trim()
    if (owned && spec.columns.includes(index)) return MASK
    if (isSeparator(trimmed))
      return `${trimmed.startsWith(':') ? ':' : ''}---${trimmed.endsWith(':') && trimmed.length > 1 ? ':' : ''}`
    return trimmed
  })
  return cells.join(' | ').trim()
}

/** The text with table padding removed and the generated cells masked. Pure. */
export const normaliseGenerated = (text: string, spec: GeneratedColumnsFile): string =>
  text
    .split('\n')
    .map((line) => normaliseLine(line, spec))
    .join('\n')

/** Each owned row's generated values, keyed by its masked line and its occurrence. */
const generatedValues = (
  text: string,
  spec: GeneratedColumnsFile
): ReadonlyMap<string, readonly string[]> => {
  const values = new Map<string, readonly string[]>()
  const seen = new Map<string, number>()
  for (const line of text.split('\n')) {
    if (!line.startsWith('|') || !spec.ownsRow(line)) continue
    const key = normaliseLine(line, spec)
    const occurrence = seen.get(key) ?? 0
    seen.set(key, occurrence + 1)
    const cells = cellsOf(line)
    values.set(
      `${key}#${String(occurrence)}`,
      spec.columns.map((column) => (cells[column] ?? '').trim())
    )
  }
  return values
}

/**
 * Put generated values back into a merged normalised text: per row and per
 * column, ours if it moved from the base, else theirs, else the base, else the
 * fallback. Pure; the caller formats the result.
 */
export const fillGenerated = (
  merged: string,
  [base, ours, theirs]: readonly [string, string, string],
  spec: GeneratedColumnsFile
): string => {
  const [b, o, t] = [base, ours, theirs].map((text) => generatedValues(text, spec)) as [
    ReadonlyMap<string, readonly string[]>,
    ReadonlyMap<string, readonly string[]>,
    ReadonlyMap<string, readonly string[]>,
  ]
  const seen = new Map<string, number>()
  return merged
    .split('\n')
    .map((line) => {
      if (!line.includes(MASK)) return line
      const occurrence = seen.get(line) ?? 0
      seen.set(line, occurrence + 1)
      const key = `${line}#${String(occurrence)}`
      const pick = (index: number): string => {
        const [inBase, inOurs, inTheirs] = [b, o, t].map((map) => map.get(key)?.[index])
        if (inOurs !== undefined && (inTheirs === undefined || inOurs !== inBase)) return inOurs
        return inTheirs ?? inBase ?? spec.fallback
      }
      let column = 0
      return line
        .split(MASK)
        .reduce((acc, part, index) => (index === 0 ? part : `${acc}${pick(column++)}${part}`), '')
    })
    .join('\n')
}

export type TableOutcome =
  | { readonly kind: 'resolved'; readonly text: string }
  | { readonly kind: 'refused'; readonly reason: string }

/**
 * Merge a generated-columns file's three versions, read off git: the merge's
 * index stages (`:1:`, `:2:`, `:3:`) during a merge, or three revisions for a
 * dry run. A version git does not hold is a refusal (`gitStrict`), never an
 * empty file.
 */
export const mergeGeneratedColumns = (
  cwd: string,
  file: string,
  [baseRev, oursRev, theirsRev]: readonly [string, string, string]
) =>
  Effect.gen(function* () {
    const spec = generatedColumnsOf(file)
    if (spec === undefined)
      return { kind: 'refused', reason: 'no generated columns declared' } as TableOutcome
    const read = (rev: string) => gitStrict(['show', `${rev}${file}`], cwd)
    const versions = [yield* read(baseRev), yield* read(oursRev), yield* read(theirsRev)] as const
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-integrate-tables-'))
    const merged = yield* Effect.gen(function* () {
      const paths = ['ours', 'base', 'theirs'].map((name) => join(scratch, name))
      const [base, ours, theirs] = versions.map((text) => normaliseGenerated(text, spec))
      writeFileSync(paths[0] ?? '', ours ?? '')
      writeFileSync(paths[1] ?? '', base ?? '')
      writeFileSync(paths[2] ?? '', theirs ?? '')
      // Exit 0: clean; 1..127: that many conflicts; anything else is an error (gitExit refuses it).
      const conflictCodes = Array.from({ length: 128 }, (_, code) => code)
      return yield* gitExit(['merge-file', '-p', '--quiet', ...paths], cwd, conflictCodes)
    }).pipe(Effect.ensuring(Effect.sync(() => rmSync(scratch, { recursive: true, force: true }))))
    if (merged.exitCode !== 0)
      return {
        kind: 'refused',
        reason: `${String(merged.exitCode)} hand-written hunk(s) changed on both sides`,
      } as TableOutcome
    const filled = fillGenerated(merged.stdout, versions, spec)
    return { kind: 'resolved', text: formatText(filled, file) } as TableOutcome
  })
