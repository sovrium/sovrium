/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the names of a file tie to, row by row, once every record and every
 * other row is in sight: the last word on each cell in the place of a link.
 */

import {
  judgeName,
  loopingRows,
  nameIn,
  namesGiven,
  namingOrder,
  type ImportedLink,
  type NamesFound,
  type NameVerdict,
  type NamingOrder,
} from './import-links-service'

type Row = Readonly<Record<string, unknown>>
type KeyOf = (text: string) => string

/** One name in the place of a link, as written, and what it ties to. */
export interface LinkCell {
  readonly link: ImportedLink
  readonly text: string
  readonly verdict: NameVerdict
}

/** A record to add takes this place while rows are compared: no stored value is equal to it. */
const NOT_THERE_YET = 'a record not there yet: '

/** Whether a link of a {@link comparableRow} names a record the import has yet to add. */
export const isNotThereYet = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith(NOT_THERE_YET)

const NOTHING_FOUND: NamesFound = {
  holders: new Map(),
  ids: new Map(),
  writtenAsId: () => false,
  refused: new Map(),
}

const heldBy = (found: ReadonlyMap<string, NamesFound>, link: ImportedLink): NamesFound =>
  found.get(link.field) ?? NOTHING_FOUND

/** What a link is compared by: the records its names tie to, or a text no stored value is equal to. */
const comparedLink = (link: ImportedLink, verdicts: readonly NameVerdict[]): unknown => {
  const ids = verdicts.flatMap((verdict) => (verdict.kind === 'record' ? [verdict.id] : []))
  const added = verdicts.flatMap((verdict) => (verdict.kind === 'new' ? [verdict.key] : []))
  if (added.length > 0) return `${NOT_THERE_YET}${[...ids, ...added].join(', ')}`
  return link.many && ids.length > 0 ? [...new Set(ids)] : ids[0]
}

/**
 * `row` with each link holding the records its names tie to among those the
 * app holds, so that it can be compared with them. A cell that ties to
 * nothing gives no value.
 */
export const comparableRow = (
  keyOf: KeyOf,
  links: readonly ImportedLink[],
  found: ReadonlyMap<string, NamesFound>,
  row: Row
): Row => {
  const read = links
    .filter((link) => typeof row[link.field] === 'string')
    .map((link) => {
      const cell = nameIn(row, link.field)
      const names = heldBy(found, link)
      const texts = cell === undefined ? [] : namesGiven(keyOf, link, cell, names)
      const verdicts = texts.map((text) => judgeName(keyOf, text, names))
      return [link.field, comparedLink(link, verdicts)]
    })
  return { ...row, ...Object.fromEntries(read) }
}

/** The name a row goes by for a link to its own table: the first shown field it fills. */
const ownNameOf = (keyOf: KeyOf, link: ImportedLink, row: Row): string =>
  link.shownFields
    .map((field) => nameIn(row, field))
    .find((name) => name !== undefined && keyOf(name) !== '') ?? ''

/** What the cells of a file are judged from. */
export interface LinkedRows {
  readonly keyOf: KeyOf
  readonly tableName: string
  readonly links: readonly ImportedLink[]
  readonly found: ReadonlyMap<string, NamesFound>
  readonly rows: readonly Row[]
  /** The rows that will be records of their own. */
  readonly added: readonly number[]
  /** Whether a row naming one of the app's records is that record: a file that overwrites. */
  readonly rowsAreRecords: boolean
  /** The links each row writes: every one it names, unless the row only completes a record. */
  readonly writes: (row: number, field: string) => boolean
}

const cellsBeforeOrder = (input: LinkedRows): readonly (readonly LinkCell[])[] => {
  const { keyOf, links, found, rows } = input
  const namedRows = new Map(
    links
      .filter((link) => link.relatedTable === input.tableName)
      .map((link) => [
        link.field,
        Map.groupBy(input.added, (row) => keyOf(ownNameOf(keyOf, link, rows[row] ?? {}))),
      ])
  )
  return rows.map((row, index) =>
    links.flatMap((link): readonly LinkCell[] => {
      const cell = nameIn(row, link.field)
      if (cell === undefined || !input.writes(index, link.field)) return []
      const names = heldBy(found, link)
      const rowsOf = (key: string): readonly number[] => namedRows.get(link.field)?.get(key) ?? []
      const rowNamed = (key: string): string | undefined => {
        const [named] = rowsOf(key)
        return named === undefined ? undefined : ownNameOf(keyOf, link, rows[named] ?? {})
      }
      return namesGiven(keyOf, link, cell, { ...names, rowNamed }).map((text) => {
        const key = keyOf(text)
        const inApp = input.rowsAreRecords && names.holders.has(key)
        return { link, text, verdict: judgeName(keyOf, text, names, inApp ? [] : rowsOf(key)) }
      })
    })
  )
}

const NOT_TIED: NameVerdict = { kind: 'untied', why: { reason: 'not-tied' } }

const rowsNamedIn = (cells: readonly LinkCell[] | undefined): readonly number[] =>
  (cells ?? []).flatMap(({ verdict }) => (verdict.kind === 'row' ? [verdict.row] : []))

/** The rows caught in a loop through one single link: nobody is above herself. */
const loopsBy = (
  links: readonly ImportedLink[],
  cells: readonly (readonly LinkCell[])[]
): ReadonlyMap<string, ReadonlySet<number>> =>
  new Map(
    links
      .filter((link) => !link.many)
      .map((link) => [
        link.field,
        loopingRows(
          new Map(
            cells.flatMap((row, index) =>
              row.flatMap(({ link: { field }, verdict }) =>
                field === link.field && verdict.kind === 'row'
                  ? [[index, verdict.row] as const]
                  : []
              )
            )
          )
        ),
      ])
  )

/** The cells of every row, and the order the new records are written in. */
export interface JudgedCells {
  readonly cells: readonly (readonly LinkCell[])[]
  readonly order: NamingOrder
}

/** Judge every cell of the file, the names that no order of writing can satisfy left untied. */
export const judgeCells = (input: LinkedRows): JudgedCells => {
  const first = cellsBeforeOrder(input)
  const loops = loopsBy(input.links, first)
  const unlooped = first.map((row, index) =>
    row.map((cell) =>
      cell.verdict.kind === 'row' && loops.get(cell.link.field)?.has(index) === true
        ? { ...cell, verdict: NOT_TIED }
        : cell
    )
  )
  const order = namingOrder(input.added, (row) => rowsNamedIn(unlooped[row]))
  const cells = unlooped.map((row, index) =>
    row.map((cell) =>
      cell.verdict.kind === 'row' && order.closing.get(index)?.has(cell.verdict.row) === true
        ? { ...cell, verdict: NOT_TIED }
        : cell
    )
  )
  return { cells, order }
}
