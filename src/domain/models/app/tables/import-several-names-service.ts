/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names one cell of a file gives to a link to several records.
 *
 * A cell is cut at its commas and semicolons, as an export of the app writes
 * it. Three things are never cut: a name some record goes by, whole or among
 * the others (`Durand, Petit & Fils`); a name in quotation marks; and a comma
 * written tight between two digits, which belongs to its name (`Branch 1,5`).
 */

/** Beyond this many pieces a cell is a text, not a list of names: it is read as one. */
const MAX_NAMES_PER_CELL = 1000

/** The most pieces a name standing among others may hold. A name filling its cell may hold more. */
const MAX_PIECES_PER_NAME = 4

const PIECES = /\s*"((?:[^"]|"")*)"\s*(?=[,;]|$)|(?:[^,;]|(?<=\d),(?=\d))+/g

/** What stands between two separators, and where. */
interface Piece {
  readonly name: string
  readonly start: number
  readonly end: number
  readonly quoted: boolean
}

const piecesOf = (cell: string): readonly Piece[] =>
  [...cell.matchAll(PIECES)]
    .map((match): Piece => {
      const [written, quoted] = match
      return {
        name: quoted === undefined ? written.trim() : quoted.replaceAll('""', '"').trim(),
        start: match.index,
        end: match.index + written.length,
        quoted: quoted !== undefined,
      }
    })
    .filter(({ name }) => name !== '')

/** Several pieces of a cell that follow each other, read as one name. */
interface Run {
  readonly name: string
  readonly start: number
  readonly end: number
  readonly pieces: readonly Piece[]
}

/** Whether `next` follows `piece` after one separator, neither of them quoted. */
const follows = (cell: string, piece: Piece, next: Piece): boolean =>
  !piece.quoted && !next.quoted && cell.slice(piece.end, next.start).trim().length === 1

/** The run of `length` pieces from `at`, or `undefined` when they are not one text. */
const runAt = (
  cell: string,
  pieces: readonly Piece[],
  at: number,
  length: number
): Run | undefined => {
  const own = pieces.slice(at, at + length)
  const [first] = own
  const last = own.at(-1)
  if (first === undefined || last === undefined || own.length < length) return undefined
  const whole = own.every((piece, index) => index === 0 || follows(cell, own[index - 1]!, piece))
  if (!whole) return undefined
  const { start } = first
  const { end } = last
  return {
    ...{ start, end, pieces: own },
    name: length === 1 ? first.name : cell.slice(start, end).trim(),
  }
}

/** The runs starting at `at`, the longest first, down to the piece alone. */
const runsAt = (cell: string, pieces: readonly Piece[], at: number): readonly Run[] => {
  const longest = Math.min(MAX_PIECES_PER_NAME, pieces.length - at)
  const lengths = [
    ...(at === 0 && pieces.length > longest ? [pieces.length] : []),
    ...Array.from({ length: longest }, (_, index) => longest - index),
  ]
  return lengths.flatMap((length) => runAt(cell, pieces, at, length) ?? [])
}

const isList = (pieces: readonly Piece[]): boolean =>
  pieces.length > 0 && pieces.length <= MAX_NAMES_PER_CELL

/** Every text of `cell` that may be a name: what to look up before it is read. */
export const possibleNames = (cell: string): readonly string[] => {
  const pieces = piecesOf(cell)
  if (!isList(pieces)) return [cell.trim()]
  return [...new Set(pieces.flatMap((_, at) => runsAt(cell, pieces, at).map((run) => run.name)))]
}

/** How names are compared, and how the one who goes by a name writes it. */
export interface KnownNames {
  readonly keyOf: (text: string) => string
  /** The name as its record writes it, or `undefined` when nobody goes by it. */
  readonly writtenBy: (name: string) => string | undefined
}

const sameCut = ({ keyOf }: KnownNames, one: string, other: string): boolean => {
  const cut = (text: string): string =>
    JSON.stringify(piecesOf(text).map(({ name }) => keyOf(name)))
  return cut(one) === cut(other)
}

/**
 * Whether a run is one name. Signs do not count when names are compared, so
 * `Moreau, Durand` is also how `Moreau Durand` is found: it stays two names
 * when each of the two is somebody's.
 */
const isOneName = (known: KnownNames, { name, pieces }: Run): boolean => {
  if (pieces.length === 1) return true
  const written = known.writtenBy(name)
  if (written === undefined) return false
  return (
    sameCut(known, written, name) ||
    !pieces.every((piece) => known.writtenBy(piece.name) !== undefined)
  )
}

/** The names `cell` gives, each once, in its order. */
export const severalNamesIn = (known: KnownNames, cell: string): readonly string[] => {
  const pieces = piecesOf(cell)
  if (!isList(pieces)) return [cell.trim()]
  const { names } = pieces.reduce<{ readonly names: readonly string[]; readonly next: number }>(
    (read, _, at) => {
      if (at < read.next) return read
      const run = runsAt(cell, pieces, at).find((one) => isOneName(known, one))
      return run === undefined
        ? read
        : { names: [...read.names, run.name], next: at + run.pieces.length }
    },
    { names: [], next: 0 }
  )
  const byKey = Map.groupBy(names, (name) => known.keyOf(name) || name)
  return [...byKey.values()].map((same) => same[0]!)
}

/**
 * `cell` without one of the names it gives, the others left as they are
 * written. The separators stay, so that what stood on each side of the name
 * is not read as one. It is found by its text alone: the browser asks this.
 */
export const cellWithout = (cell: string, name: string, from = 0): string => {
  const at = cell.indexOf(name, from)
  if (at < 0) return cell
  const before = cell.slice(0, at)
  const after = cell.slice(at + name.length)
  return /(^|[,;"])\s*$/.test(before) && /^\s*($|[,;"])/.test(after)
    ? before + after
    : cellWithout(cell, name, at + 1)
}
