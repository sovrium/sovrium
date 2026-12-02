/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which records a write moves under a table's `dateDependencies`, with no I/O.
 *
 * The arithmetic is done here on the decoded values, never in SQL, so SQLite
 * and PostgreSQL move the same records by the same amount. A `date` field is a
 * calendar day (`YYYY-MM-DD`, counted on the UTC calendar, which has no
 * daylight saving); a `datetime` field is an instant, moved by whole days of
 * 24 hours.
 */

import { DateTime, Option } from 'effect'
import {
  BusinessRuleViolationError,
  DatabaseError,
  DataProtectionBlockedError,
  FieldFormatViolationError,
  ForeignKeyViolationError,
  StaleWriteError,
  UniqueConstraintViolationError,
  ValidationError,
} from '@/domain/errors'
import { classifyDriverFailure } from '@/domain/errors/driver-failure'

/** The most records one write may move. */
export const MAX_DATE_DEPENDENCY_MOVES = 1000

/** The refusal past {@link MAX_DATE_DEPENDENCY_MOVES}. */
export const DATE_DEPENDENCY_LIMIT_REFUSAL = `This change would move more than ${MAX_DATE_DEPENDENCY_MOVES} dependent records; nothing was saved`

/** The refusal of a write one of whose moves a business rule of the moved record refuses. */
export const DATE_DEPENDENCY_LOCKED_REFUSAL =
  'This change would move a dependent record that cannot be changed; nothing was saved'

/**
 * The failures of a move that are the moved record refusing it: a business
 * rule, a value rule or format, a data-protection rule, a link, a value its
 * unique field already holds, a write that went stale, or a refusal phrased as
 * a validation. Anything else (a failure of the database, of a transaction, of
 * a connection, a timeout, a rule that cannot be compiled) is not a refusal and
 * keeps its own answer.
 */
const isRecordRefusal = (failure: unknown): boolean =>
  failure instanceof ValidationError ||
  failure instanceof BusinessRuleViolationError ||
  failure instanceof FieldFormatViolationError ||
  failure instanceof DataProtectionBlockedError ||
  failure instanceof ForeignKeyViolationError ||
  failure instanceof StaleWriteError ||
  failure instanceof UniqueConstraintViolationError ||
  // A constraint of the moved record (a waiting approval, a value its unique field already holds).
  (failure instanceof DatabaseError && classifyDriverFailure(failure).origin === 'constraint')

/**
 * A move's refusal, as the writer is told it: whatever the moved record
 * refuses the move for (see {@link isRecordRefusal}) becomes the one fixed
 * sentence naming neither the record nor the cause. Every other failure keeps
 * its own answer.
 */
export const asMoveRefusal = <E>(failure: E): Readonly<E | ValidationError> =>
  isRecordRefusal(failure) ? new ValidationError(DATE_DEPENDENCY_LOCKED_REFUSAL) : failure

const DAY_MS = 86_400_000

/** The kind of the two fields a dependency moves. */
export type DateDependencyKind = 'date' | 'datetime'

/** One record as the planner reads it: its dates as milliseconds, its predecessors' ids. */
export interface DependentRow {
  readonly id: string
  readonly start: number | undefined
  readonly end: number | undefined
  readonly predecessors: readonly string[]
}

/** The table's rule, as the planner applies it. */
export interface DateDependencyRule {
  readonly kind: DateDependencyKind
  readonly mode: 'push' | 'keep-gap'
  readonly gap: number
}

/** One planned move: the record's new start and end, in milliseconds. */
export interface DateMove {
  readonly id: string
  readonly start: number
  readonly end: number
}

/** A stored date or datetime value as milliseconds; `undefined` for an empty or unreadable one. */
export const instantOf = (value: unknown, kind: DateDependencyKind): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isNaN(ms) ? undefined : kind === 'date' ? Math.floor(ms / DAY_MS) * DAY_MS : ms
  }
  const text = String(value)
  const parsed = DateTime.make(kind === 'date' ? `${text.slice(0, 10)}T00:00:00Z` : text)
  return Option.isSome(parsed) ? DateTime.toEpochMillis(parsed.value) : undefined
}

/** Milliseconds written back in the field's own form: a calendar day, or an ISO instant. */
export const storedValueOf = (ms: number, kind: DateDependencyKind): string => {
  const iso = DateTime.formatIso(DateTime.makeUnsafe(ms))
  return kind === 'date' ? iso.slice(0, 10) : iso
}

/**
 * The earliest start a record may have after a predecessor ending at `end`:
 * the next day plus `gap` days on a calendar day, the end itself plus `gap`
 * days of 24 hours on an instant.
 */
const boundAfter = (end: number, rule: DateDependencyRule): number =>
  end + (rule.kind === 'date' ? DAY_MS : 0) + rule.gap * DAY_MS

/** The bound of `row` from its predecessors' ends, `undefined` when none of them has an end. */
const boundOf = (
  row: DependentRow,
  ends: ReadonlyMap<string, number | undefined>,
  rule: DateDependencyRule
): number | undefined => {
  // A record naming itself as a predecessor is read as if it did not.
  const bounds = row.predecessors.flatMap((id) => {
    if (id === row.id) return []
    const end = ends.get(id)
    return end === undefined ? [] : [boundAfter(end, rule)]
  })
  return bounds.length === 0 ? undefined : Math.max(...bounds)
}

/** How far `row` moves now that its predecessors end at `after`, or 0. */
const shiftOf = (
  row: DependentRow,
  ends: {
    readonly before: ReadonlyMap<string, number | undefined>
    readonly after: ReadonlyMap<string, number | undefined>
  },
  rule: DateDependencyRule
): number => {
  if (row.start === undefined || row.end === undefined) return 0
  const bound = boundOf(row, ends.after, rule)
  if (bound === undefined) return 0
  if (rule.mode === 'push') return row.start < bound ? bound - row.start : 0
  const previous = boundOf(row, ends.before, rule)
  return previous === undefined ? 0 : bound - previous
}

/** What a write changed on the record it wrote: its end before and after. */
export interface WrittenRecord {
  readonly id: string
  readonly endBefore: number | undefined
  readonly endAfter: number | undefined
}

/** The plan: the moves in the order they are made, or the ceiling passed. */
export type DateMovePlan =
  { readonly kind: 'moves'; readonly moves: readonly DateMove[] } | { readonly kind: 'too-many' }

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- one linear pass over a table of up to tens of thousands of rows: copying the sets and maps per record, as a fold would, made planning quadratic; every collection below is local to one call */

/** The records that follow each record, each list sorted, so no order depends on storage. */
const successorsOf = (rows: readonly DependentRow[]): ReadonlyMap<string, readonly string[]> => {
  const successors = new Map<string, string[]>()
  for (const row of rows) {
    for (const predecessor of new Set(row.predecessors)) {
      if (predecessor === row.id) continue
      const list = successors.get(predecessor)
      if (list === undefined) successors.set(predecessor, [row.id])
      else list.push(row.id)
    }
  }
  for (const list of successors.values()) list.sort()
  return successors
}

/** Every record the written ones reach through the links, the written ones left out. */
const reachedFrom = (
  successors: ReadonlyMap<string, readonly string[]>,
  writtenIds: ReadonlySet<string>
): ReadonlySet<string> => {
  const reached = new Set<string>()
  const stack = [...writtenIds]
  while (stack.length > 0) {
    const id = stack.pop() as string
    for (const next of successors.get(id) ?? []) {
      if (writtenIds.has(next) || reached.has(next)) continue
      reached.add(next)
      stack.push(next)
    }
  }
  return reached
}

/** For each reached record, how many of its predecessors are reached too. */
const waitingOn = (
  rowsById: ReadonlyMap<string, DependentRow>,
  reached: ReadonlySet<string>
): Map<string, number> =>
  new Map(
    [...reached].map((id) => {
      const predecessors = new Set(rowsById.get(id)?.predecessors ?? [])
      return [id, [...predecessors].filter((p) => p !== id && reached.has(p)).length] as const
    })
  )

/**
 * The record a loop is entered by, once only loops are left: among the
 * unplaced reached records with a predecessor already placed or written (where
 * the cascade reaches the loop), the one whose id sorts first; when none has,
 * the unplaced record whose id sorts first.
 */
const loopEntry = (
  rowsById: ReadonlyMap<string, DependentRow>,
  reached: ReadonlySet<string>,
  placed: ReadonlySet<string>,
  writtenIds: ReadonlySet<string>
): string => {
  const unplaced = [...reached].filter((id) => !placed.has(id)).sort()
  const entered = unplaced.find((id) =>
    (rowsById.get(id)?.predecessors ?? []).some((p) => placed.has(p) || writtenIds.has(p))
  )
  return entered ?? (unplaced[0] as string)
}

/**
 * The records the planner reaches from the written ones, each listed after every
 * reached predecessor of it (dependency order). A loop is entered where the
 * cascade reaches it ({@link loopEntry}), ties going to the id that sorts first,
 * so the order never depends on how the records are stored.
 */
const dependencyOrder = (
  rowsById: ReadonlyMap<string, DependentRow>,
  successors: ReadonlyMap<string, readonly string[]>,
  writtenIds: ReadonlySet<string>
): readonly string[] => {
  const reached = reachedFrom(successors, writtenIds)
  const waiting = waitingOn(rowsById, reached)
  const ready = [...reached].filter((id) => waiting.get(id) === 0).sort()
  const order: string[] = []
  const placed = new Set<string>()
  const place = (id: string): void => {
    placed.add(id)
    order.push(id)
    for (const next of successors.get(id) ?? []) {
      if (!reached.has(next) || placed.has(next)) continue
      const left = (waiting.get(next) ?? 0) - 1
      waiting.set(next, left)
      if (left === 0) ready.push(next)
    }
  }
  let head = 0
  while (order.length < reached.size) {
    const next = head < ready.length ? ready[head] : undefined
    head += 1
    if (next === undefined) {
      // Only loops are left: enter one where the cascade reaches it.
      head = ready.length
      place(loopEntry(rowsById, reached, placed, writtenIds))
    } else if (!placed.has(next)) place(next)
  }
  return order
}

/** The ends of the records before and after the write, the written ones' included. */
const endsAround = (rows: readonly DependentRow[], written: readonly WrittenRecord[]) => {
  const before = new Map(rows.map((row) => [row.id, row.end] as const))
  const after = new Map(before)
  for (const record of written) {
    before.set(record.id, record.endBefore)
    after.set(record.id, record.endAfter)
  }
  return { before, after }
}

/** The move of `row`, if one of its predecessors changed and its rule moves it. */
const moveOf = (
  row: DependentRow | undefined,
  changed: ReadonlySet<string>,
  ends: Parameters<typeof shiftOf>[1],
  rule: DateDependencyRule
): DateMove | undefined => {
  if (row?.start === undefined || row.end === undefined) return undefined
  if (!row.predecessors.some((p) => p !== row.id && changed.has(p))) return undefined
  const shift = shiftOf(row, ends, rule)
  return shift === 0 ? undefined : { id: row.id, start: row.start + shift, end: row.end + shift }
}

/**
 * The records a write moves: every record the written ones reach through the
 * links, judged in dependency order, so a record is judged only once every
 * reached predecessor of it has moved. A record moves when one of its
 * predecessors moved and its rule moves it; a written record is never moved,
 * and each record moves at most once, so a loop of records waiting on each
 * other ends where it began. Past {@link MAX_DATE_DEPENDENCY_MOVES} moves the
 * plan is `too-many` and nothing is to be moved.
 *
 * `rows` are the table's records as they stand after the write; their storage
 * order changes nothing.
 */
export const planDateMoves = (
  rows: readonly DependentRow[],
  written: readonly WrittenRecord[],
  rule: DateDependencyRule
): DateMovePlan => {
  const rowsById = new Map(rows.map((row) => [row.id, row] as const))
  const ends = endsAround(rows, written)
  const changed = new Set(
    written.filter((record) => record.endBefore !== record.endAfter).map((record) => record.id)
  )
  const writtenIds = new Set(written.map((record) => record.id))
  const moves: DateMove[] = []
  for (const id of dependencyOrder(rowsById, successorsOf(rows), writtenIds)) {
    const move = moveOf(rowsById.get(id), changed, ends, rule)
    if (move === undefined) continue
    moves.push(move)
    if (moves.length > MAX_DATE_DEPENDENCY_MOVES) return { kind: 'too-many' }
    ends.after.set(id, move.end)
    changed.add(id)
  }
  return { kind: 'moves', moves }
}
/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- end of the linear pass */
