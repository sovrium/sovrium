/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values a going back brings back, and those it cannot: what the changes it
 * goes over took from the app's records, against the copy kept beside the line
 * of each. Worked out before anything is asked, so the card says what will not
 * come back while the person can still say no.
 *
 * What the app's database has not let go is there already, as it is now: a
 * change the app has not taken yet took nothing from the records, so going back
 * on it writes none of its copy and says nothing of it.
 *
 * Only a detail the app put back has counts. Its number may have served another
 * detail since it went: what a later change took from that one is not its own.
 */

import {
  heldIn,
  holdsValues,
  partNamed,
  sameDetails,
  valuesWords,
} from '@/domain/models/app/edit-operation-leaving-values-service'
import { lostInPart } from '@/domain/models/app/edit-operation-loss-words-service'
import { pairKinds } from '@/domain/models/app/tables/identity-pairing-service'
import {
  hasEffect,
  valueChangeOf,
  type FieldShape,
} from '@/domain/models/app/tables/value-change-service'
import {
  isWritten,
  type KeptValue,
  type TakenDetail,
  type ValuesCopy,
  type ValuesToPutBack,
} from './app-prelude-dropped-data'
import type { Loss } from './assist-history-losses'
import type { EntityPart, FieldPart } from '@/domain/models/app/edit-operation-app-parts-service'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

/** One line a going back goes over, with what its change took and where the copy is read. */
export interface LineGoneOver {
  readonly id: string
  readonly took: readonly TakenDetail[]
  readonly copies: () => Promise<readonly ValuesCopy[]>
}

/** What one line says its change took from one detail the app put back has. */
export interface TakenOfLine {
  readonly line: string
  readonly taken: TakenDetail
}

/** What becomes of the values the changes gone over took. */
export interface ReturningValues {
  /** Those that come back, in the order they are written: the last change's first. */
  readonly values: ReadonlyArray<ValuesToPutBack & TakenOfLine>
  /** What each line said it took and is not to write: no copy holds it, or the records still do. */
  readonly told: readonly TakenOfLine[]
  /** Those that cannot come back, or only in part, by detail; `null` where not counted. */
  readonly missing: readonly Loss[]
}

interface Place {
  readonly entity: EntityPart
  readonly field: FieldPart
}

/** The detail a line's values left, among `entities`. */
const placeOf = (entities: readonly EntityPart[], taken: TakenDetail): Place | undefined => {
  const entity = partNamed(entities, { id: taken.tableId, name: taken.table })
  const field = entity && partNamed(entity.fields, { id: taken.columnId, name: taken.column })
  return entity === undefined || field === undefined ? undefined : { entity, field }
}

/** A kept value as text, as a change of kind reads it: a list as a JSON array. */
const textOf = (value: unknown, shape: FieldShape): string => {
  if (typeof value !== 'string')
    return typeof value === 'object' ? JSON.stringify(value) : String(value)
  // A day comes out of a database as its first moment in UTC; what no day reads stays as typed.
  return shape['type'] === 'date' ? value.replace(/T00:00:00(?:\.0+)?Z$/, '') : value
}

/** A copy as a detail can hold it, and how many of its values that detail holds only in part. */
interface FittingCopy {
  readonly copy: ValuesCopy
  readonly inPart: number
}

/**
 * A copy as the detail put back can hold it: the values that do not fit left
 * out, the nearest it can hold in the place of those it holds only in part.
 */
const fitting = (copy: ValuesCopy, from: FieldShape, to: FieldShape): FittingCopy => {
  const change = valueChangeOf(from, to)
  if (change === undefined) return { copy, inPart: 0 }
  const read = copy.rows.flatMap((row) => {
    const outcome = change.outcomeOf(textOf(row.value, from))
    const { becomes } = outcome
    return becomes === undefined || hasEffect(outcome, 'cleared')
      ? []
      : [{ row: { ...row, value: becomes } satisfies KeptValue, outcome }]
  })
  return {
    copy: { ...copy, asText: true, rows: read.map(({ row }) => row) },
    inPart: read.filter(({ outcome }) => hasEffect(outcome, 'inPart')).length,
  }
}

/** Each thing a line took, oldest line first, with its place in the app put back. */
const placedOf = (then: readonly EntityPart[], lines: readonly LineGoneOver[]) => {
  const all = lines.flatMap((line) => line.took.map((taken) => ({ line, taken })))
  return all.flatMap(({ line, taken }, index) => {
    const place = placeOf(then, taken)
    if (place === undefined) return []
    const wentBefore = all.slice(0, index).some((earlier) => {
      const other = earlier.taken.goes ? placeOf(then, earlier.taken) : undefined
      return other?.entity === place.entity && other.field === place.field
    })
    return wentBefore ? [] : [{ line, taken, place }]
  })
}

/**
 * Whether the app `now` has no detail at a place of `then`, by name or by
 * number: one worked out from others is not one that holds values.
 */
const goneNow = (then: readonly EntityPart[], now: readonly EntityPart[]) => {
  const kinds = pairKinds(then, now)
  return ({ entity, field }: Place): boolean => {
    const current = kinds.get(entity)
    return current === undefined || !sameDetails(entity, current).has(field)
  }
}

/** How the database holds the detail at a place of `then`; nothing when it cannot say, or let it go. */
const detailHeld = (then: readonly EntityPart[], lastTaken: LastTakenTables) => {
  const heldOf = heldIn(lastTaken, then)
  return ({ entity, field }: Place) =>
    lastTaken.kind === 'read' ? heldOf(entity, field) : undefined
}

/**
 * Whether the database is sure never to have let go what a change took: it took
 * no version of the app since. In doubt it is not, and the copy fills what is empty.
 */
const isNotLetGo = ({ mark }: TakenDetail, lastTaken: LastTakenTables): boolean =>
  lastTaken.kind === 'read' && mark !== undefined && mark === lastTaken.mark

/** The kinds of detail that repeat what each record keeps by itself: they come back filled. */
const REPEATED: ReadonlySet<string> = new Set(['created-at', 'updated-at', 'deleted-at'])

/** The details the app put back has and the app has no more, which no line says it took. */
const untold = (
  now: readonly EntityPart[],
  then: readonly EntityPart[],
  placed: ReadonlyArray<{ readonly place: Place }>,
  heldAt: ReturnType<typeof detailHeld>
): readonly Loss[] => {
  const kinds = pairKinds(then, now)
  return then.flatMap((entity) => {
    const current = kinds.get(entity)
    if (current === undefined) return []
    const details = sameDetails(entity, current)
    return entity.fields
      .filter(
        (field) =>
          holdsValues(field) &&
          !REPEATED.has(field.type) &&
          !details.has(field) &&
          heldAt({ entity, field }) === undefined &&
          !placed.some(({ place }) => place.field === field)
      )
      .map((field) => ({ what: valuesWords(entity, field, then), count: null }))
  })
}

/** The values of `values` that did not go back, by detail: blank text is not said. */
export const notReturned = (
  values: ReturningValues['values'],
  returned: ReturningValues['values']
): readonly Loss[] =>
  summed(
    values
      .filter((each) => !returned.includes(each))
      // As the app lists them: they are written the last change's first.
      .toReversed()
      .map(({ taken, rows }) => ({
        what: taken.what,
        count: rows.filter(({ value }) => isWritten(value)).length,
      }))
  )

/** One line per detail, its numbers added; those with nothing missing left out. */
const summed = (missing: readonly Loss[]): readonly Loss[] =>
  [...Map.groupBy(missing, ({ what }) => what)]
    .map(([what, all]): Loss => ({
      // Its French words and what it says of itself are those of every one of them.
      ...(all[0] ?? { what }),
      count: all.reduce<number | null>(
        (sum, { count }) => (sum === null || count === null ? null : sum + count),
        0
      ),
    }))
    .filter(({ count }) => count !== 0)

/** What does not come back of what `taken` counted: the values no copy brings, and the parts. */
const missingOf = (taken: TakenDetail, { copy, inPart }: FittingCopy): readonly Loss[] => {
  const copied = copy.rows.filter(({ value }) => isWritten(value)).length
  return [
    { what: taken.what, count: taken.count === null ? null : Math.max(0, taken.count - copied) },
    { ...lostInPart(taken), count: inPart, inPart: true },
  ]
}

/** The copies kept beside each of `lines`, by the line's id. */
const copiesOf = async (lines: ReadonlySet<LineGoneOver>) =>
  new Map(
    await Promise.all([...lines].map(async (line) => [line.id, await line.copies()] as const))
  )

/**
 * What becomes, once the app `now` is put back as `then`, of the values the
 * changes of `lines` took: the line gone back on first, then each later one.
 * `lastTaken` is what its database holds.
 */
export const returningValues = async (
  now: readonly EntityPart[],
  then: readonly EntityPart[],
  lines: readonly LineGoneOver[],
  lastTaken: LastTakenTables = { kind: 'none' }
): Promise<ReturningValues> => {
  const heldAt = detailHeld(then, lastTaken)
  const all = placedOf(then, lines)
  const placed = all.filter(({ taken }) => !isNotLetGo(taken, lastTaken))
  const there = all.filter((one) => !placed.includes(one))
  const copies = await copiesOf(new Set(placed.map(({ line }) => line)))
  const read = placed.map(({ line, taken, place }) => {
    const { entity, field } = place
    const kept = copies
      .get(line.id)
      ?.find(({ table, column }) => table === taken.table && column === taken.column)
    const back = fitting(
      kept ?? { table: taken.table, column: taken.column, rows: [] },
      taken.shape,
      field.raw
    )
    return {
      line: line.id,
      taken,
      ...back.copy,
      table: entity.name,
      column: field.name,
      // A database that cannot say what it holds may hold values entered since.
      wasGone:
        lastTaken.kind !== 'unread' && heldAt(place) === undefined && goneNow(then, now)(place),
      missing: missingOf(taken, back),
    }
  })
  return {
    values: read
      .filter(({ rows }) => rows.length > 0)
      .map(({ missing: _missing, ...values }) => values)
      .toReversed(),
    told: [
      ...read.filter(({ rows }) => rows.length === 0).map(({ line, taken }) => ({ line, taken })),
      ...there.map(({ line, taken }) => ({ line: line.id, taken })),
    ],
    missing: summed([...read.flatMap(({ missing }) => missing), ...untold(now, then, all, heldAt)]),
  }
}
