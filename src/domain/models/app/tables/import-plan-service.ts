/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import does with a file: the rows it adds, completes, leaves as they
 * are or leaves out, what each name ties to, and what it says of what it did
 * not do. Pure: the names and the records are looked up beforehand.
 *
 * One plan serves the check, which judges a whole file and writes nothing, and
 * the import, which judges the rows of its call and writes them.
 */

import {
  judgeCells,
  type JudgedCells,
  type LinkCell,
  type LinkedRows,
} from './import-cells-service'
import { fieldOfCompared } from './import-comparison-service'
import type { ImportedLink, RecordKey, Untied } from './import-links-service'
import type { RowRefusal } from './import-refusal-service'
import type { RowVerdict } from './import-verdict-service'

type Row = Readonly<Record<string, unknown>>

export type ImportStrategy = 'match' | 'create' | 'overwrite'

export interface PlannedOutcomes {
  readonly added: number
  readonly alreadyHere: number
  readonly completed: number
  readonly kept: number
  readonly leftOut: number
}

/** What the names given in one link became. */
export interface PlannedLink {
  readonly field: string
  readonly tied: number
  readonly added: readonly string[]
}

/** One thing the import does not do as the file says. */
export interface PlannedNote {
  readonly row: number
  readonly reason:
    | Untied['reason']
    | 'differs'
    | 'several-records'
    | 'several-rows'
    | 'not-changed'
    | RowRefusal['reason']
  readonly field?: string
  readonly value?: string
  readonly count?: number
  readonly missing?: readonly string[]
}

/** A record to add by its name alone. */
export interface NewName {
  readonly link: ImportedLink
  readonly key: string
  /** The name as the file first writes it. */
  readonly name: string
}

/** A link whose record is written by this same import. */
export interface PendingLink {
  readonly field: string
  readonly many: boolean
  readonly to:
    { readonly kind: 'row'; readonly row: number } | { readonly kind: 'new'; readonly name: string }
}

/** One row to write. */
export interface PlannedRow {
  readonly row: number
  /** The record to complete; absent for a row written as a record of its own. */
  readonly id?: string
  readonly fields: Row
  readonly pending: readonly PendingLink[]
}

export interface ImportPlan {
  readonly outcomes: PlannedOutcomes
  readonly links: readonly PlannedLink[]
  readonly notes: readonly PlannedNote[]
  readonly newNames: readonly NewName[]
  /** The rows written as records of their own, each after the rows it names. */
  readonly added: readonly PlannedRow[]
  readonly depth: ReadonlyMap<number, number>
  readonly completed: readonly PlannedRow[]
}

export interface ImportToPlan extends Omit<LinkedRows, 'added' | 'writes' | 'rowsAreRecords'> {
  readonly strategy: ImportStrategy
  readonly verdicts: readonly RowVerdict[]
  readonly recogniser?: string | undefined
  /** The rows as the file writes them, when `rows` were read otherwise: what the notes repeat. */
  readonly written?: readonly Row[] | undefined
  /** The rows whose completion the reader may not make. */
  readonly refused: ReadonlySet<number>
  /** The fields stored per language. */
  readonly translatable: ReadonlySet<string>
}

/** The identity of a name to add: two links showing the same field of a table share it. */
export const newNameId = (link: ImportedLink, key: string): string =>
  JSON.stringify([link.relatedTable, link.shownFields[0], key])

const textOf = (value: unknown): string =>
  Array.isArray(value) ? value.map(textOf).join(', ') : String(value ?? '')

/** What the file gives for a compared name: `name`, or `name.fr` of a field stored per language. */
const givenFor = (row: Row, compared: string, translatable: ReadonlySet<string>): unknown => {
  const field = fieldOfCompared(compared, translatable)
  const value = row[field]
  return field === compared || typeof value !== 'object' || value === null
    ? value
    : (value as Row)[compared.slice(field.length + 1)]
}

/** The values that fill a record's empty fields, one language at a time where a field has several. */
export const fillsOf = (
  row: Row,
  fills: readonly string[],
  translatable: ReadonlySet<string>
): Row =>
  fills.reduce<Row>((filled, compared) => {
    const field = fieldOfCompared(compared, translatable)
    const value = givenFor(row, compared, translatable)
    if (field === compared) return { ...filled, [field]: value }
    const others = (filled[field] ?? {}) as Row
    return { ...filled, [field]: { ...others, [compared.slice(field.length + 1)]: value } }
  }, {})

const pendingOf = ({ link, verdict }: LinkCell): readonly PendingLink[] => {
  const { field, many } = link
  if (verdict.kind === 'row') return [{ field, many, to: { kind: 'row', row: verdict.row } }]
  if (verdict.kind !== 'new') return []
  return [{ field, many, to: { kind: 'new', name: newNameId(link, verdict.key) } }]
}

/** `fields` with the records its links hold: one, or a list in which each stands once. */
const withLinks = (
  fields: Row,
  links: readonly { readonly field: string; readonly many: boolean; readonly id: RecordKey }[]
): Row => ({
  ...fields,
  ...Object.fromEntries(
    [...Map.groupBy(links, ({ field }) => field)].map(([field, same]) => {
      const before = fields[field]
      const ids = same.map(({ id }) => id)
      const list = [...new Set([...(Array.isArray(before) ? before : []), ...ids])]
      return [field, same[0]?.many === true ? list : ids[0]]
    })
  ),
})

/** `row` as it is written: its names replaced by the records they tie to, or left out. */
const writtenRow = (
  input: ImportToPlan,
  row: Row,
  cells: readonly LinkCell[]
): Pick<PlannedRow, 'fields' | 'pending'> => {
  const texts = new Set(
    input.links.map(({ field }) => field).filter((field) => typeof row[field] === 'string')
  )
  const tied = cells.flatMap(({ link: { field, many }, verdict }) =>
    verdict.kind === 'record' ? [{ field, many, id: verdict.id }] : []
  )
  const plain = Object.entries(row).filter(([field]) => !texts.has(field))
  return {
    fields: withLinks(Object.fromEntries(plain), tied),
    pending: cells.flatMap(pendingOf),
  }
}

const untiedNotes = (row: number, cells: readonly LinkCell[]): readonly PlannedNote[] =>
  cells.flatMap(({ link, text, verdict }) =>
    verdict.kind === 'untied' ? [{ row, field: link.field, value: text, ...verdict.why }] : []
  )

const writtenAt = ({ written, rows }: ImportToPlan, row: number): Row =>
  (written ?? rows)[row] ?? {}

/** Why a row is refused, each reason with the value the file gives the field it names. */
const refusalNotes = (
  why: readonly RowRefusal[],
  about: (field: string) => Pick<PlannedNote, 'row' | 'field' | 'value'>
): readonly PlannedNote[] =>
  why.map(({ row, field, reason, message }) => ({
    ...(field === undefined ? { row } : about(field)),
    reason,
    ...(message === undefined ? {} : { message }),
  }))

/** What the plan says of a recognised or a refused row it does not write, or `undefined` for any other row. */
const verdictNotes = (input: ImportToPlan, row: number): readonly PlannedNote[] | undefined => {
  const verdict = input.verdicts[row]
  const about = (compared = '') => ({
    row,
    field: compared,
    value: textOf(givenFor(writtenAt(input, row), compared, input.translatable)),
  })
  switch (verdict?.kind) {
    case 'left-out':
      return [{ ...about(input.recogniser), reason: verdict.reason, count: verdict.count }]
    case 'kept':
      return verdict.differs.map((field) => ({ ...about(field), reason: 'differs' }))
    case 'completed':
      return input.refused.has(row)
        ? verdict.fills.map((field) => ({ ...about(field), reason: 'not-changed' }))
        : undefined
    case 'refused':
      return refusalNotes(verdict.why, about)
    case 'added':
    case 'already-here':
    case undefined:
      return undefined
  }
}

const countsOf = (
  { verdicts }: ImportToPlan,
  completed: readonly PlannedRow[]
): PlannedOutcomes => {
  const count = (kind: RowVerdict['kind']): number =>
    verdicts.filter((verdict) => verdict.kind === kind).length
  return {
    added: count('added'),
    // A completion she may not make, or that ties to nothing, leaves a record already here.
    alreadyHere: count('already-here') + count('completed') - completed.length,
    completed: completed.length,
    kept: count('kept'),
    leftOut: count('left-out'),
  }
}

/** The distinct names to add, in the order the file first writes them. */
const newNamesOf = (cells: readonly LinkCell[]): readonly NewName[] => {
  const named = cells.flatMap(({ link, text, verdict }) =>
    verdict.kind === 'new' ? [{ link, key: verdict.key, name: text }] : []
  )
  const first = Map.groupBy(named, ({ link, key }) => newNameId(link, key))
  return [...first.values()].map((same) => same[0]!)
}

/** What each link's names became, from the names of each row: a row naming several is tied once. */
const linkSummaries = (
  input: ImportToPlan,
  rows: readonly (readonly LinkCell[])[]
): readonly PlannedLink[] =>
  input.links.flatMap(({ field }) => {
    const own = rows.map((cells) => cells.filter(({ link }) => link.field === field))
    const tied = own.filter((cells) => cells.some(({ verdict }) => verdict.kind !== 'untied'))
    const names = own.flat()
    return names.length === 0
      ? []
      : [{ field, tied: tied.length, added: newNamesOf(names).map(({ name }) => name) }]
  })

/** The links a row is judged on: all of a new record's, and only the empty ones it completes. */
const writesOf =
  (input: ImportToPlan) =>
  (row: number, field: string): boolean => {
    const verdict = input.verdicts[row]
    if (verdict?.kind === 'completed') {
      return !input.refused.has(row) && verdict.fills.includes(field)
    }
    return verdict?.kind === 'added' || verdict?.kind === 'already-here'
  }

const judgedCells = (input: ImportToPlan, added: readonly number[]): JudgedCells =>
  judgeCells({
    ...input,
    added,
    rowsAreRecords: input.strategy === 'overwrite',
    writes: writesOf(input),
  })

/** Plan an import from what was looked up. */
export const planImport = (input: ImportToPlan): ImportPlan => {
  const added = input.verdicts.flatMap(({ kind }, row) => (kind === 'added' ? [row] : []))
  const { cells, order } = judgedCells(input, added)
  const completed = input.verdicts.flatMap((verdict, row): readonly PlannedRow[] => {
    if (verdict.kind !== 'completed' || input.refused.has(row)) return []
    const filled = fillsOf(input.rows[row] ?? {}, verdict.fills, input.translatable)
    const planned = writtenRow(input, filled, cells[row] ?? [])
    // A record whose only new value is a name that ties to nothing has nothing to receive.
    const empty = Object.keys(planned.fields).length === 0 && planned.pending.length === 0
    return empty ? [] : [{ row, id: verdict.id, ...planned }]
  })
  const written = [...added, ...completed.map(({ row }) => row)].toSorted((a, b) => a - b)
  const writtenCells = written.map((row) => cells[row] ?? [])
  return {
    outcomes: countsOf(input, completed),
    links: linkSummaries(input, writtenCells),
    notes: input.rows.flatMap(
      (_, row) => verdictNotes(input, row) ?? untiedNotes(row, cells[row] ?? [])
    ),
    newNames: newNamesOf(writtenCells.flat()),
    added: order.ordered.map((row) => ({
      row,
      ...writtenRow(input, input.rows[row] ?? {}, cells[row] ?? []),
    })),
    depth: order.depth,
    completed,
  }
}

/** `fields` with the records its pending links tie to, once they are written. */
export const settledFields = (
  { fields, pending }: PlannedRow,
  ids: {
    readonly rows: ReadonlyMap<number, RecordKey>
    readonly names: ReadonlyMap<string, RecordKey>
  }
): Row =>
  withLinks(
    fields,
    pending.flatMap(({ field, many, to }) => {
      const id = to.kind === 'row' ? ids.rows.get(to.row) : ids.names.get(to.name)
      return id === undefined ? [] : [{ field, many, id }]
    })
  )
