/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { entryNumbers, holdsValues, pairDetails, pairKinds } from './identity-pairing-service'
import { tablesOfConfig, type LastTakenTables } from './last-taken-service'
import { offeredChoices, sameChoice, valueChangeOf, type FieldShape } from './value-change-service'

/**
 * Which tables a config change would newly authorise to drop data.
 *
 * `allowDestructive: true` is the operator's standing consent for one table:
 * with it set, the migration engine drops a column whose field disappeared
 * instead of refusing. Setting it is therefore a decision about the rows behind
 * the config, and nothing in `AppSchema` knows anything about those rows — a
 * document that turns it on decodes exactly as cleanly as one that does not.
 *
 * ### Why INTRODUCED rather than merely present
 *
 * A config that has carried the flag for months is the operator's own settled
 * choice, and re-asking about it on every unrelated edit teaches its reader to
 * wave the question through — which is the failure mode a confirmation exists to
 * prevent. What needs consent is the MOMENT the answer changes.
 *
 * ### And whenever a field LEAVES such a table
 *
 * A flag granted once is not consent to every later loss. A candidate that
 * removes a field from a table carrying the flag is asked about too,
 * whether the flag is new or settled; an edit that removes nothing is never
 * asked about, so the question arrives at the moment data would go rather than
 * on every unrelated edit. See {@link findFieldRemovalsOnDestructiveTables}.
 *
 * ### Why this is asked of the RAW config
 *
 * `applySchemaDefaults` may fill the flag in for a decoded table, so the decoded
 * view cannot tell a default apart from something the author wrote. The question
 * is only answerable of the two documents as they are written.
 */

const tableName = (table: Readonly<Record<string, unknown>>): string =>
  typeof table.name === 'string' ? table.name : ''

const allowsDestructive = (table: Readonly<Record<string, unknown>>): boolean =>
  table.allowDestructive === true

/**
 * Tables the candidate would newly mark `allowDestructive: true`.
 *
 * A table the candidate INTRODUCES with the flag already set counts: nobody has
 * consented to it either, and a new table carrying it is the same decision made
 * in one step rather than two.
 *
 * Both arguments are the `$ref`-RESOLVED configs as PARSED — see the header.
 *
 * @param currentParsed - The config as it stands on disk
 * @param candidateParsed - The config the write would leave behind
 * @returns The names of the newly-destructive tables, in candidate order
 * @public
 */
export const findIntroducedDestructiveTables = (
  currentParsed: unknown,
  candidateParsed: unknown
): readonly string[] => {
  const before = new Set(
    tablesOfConfig(currentParsed)
      .filter((table) => allowsDestructive(table))
      .map((table) => tableName(table))
  )

  return tablesOfConfig(candidateParsed)
    .filter((table) => allowsDestructive(table) && !before.has(tableName(table)))
    .map((table) => tableName(table))
}

/** One table carrying the flag, and the fields a candidate would take out of it. */
export interface DestructiveFieldRemoval {
  /** The table's name, in the candidate unless said otherwise. */
  readonly table: string
  /** Each leaving field, by name (or `#<id>` when it has none), in current order. */
  readonly fields: readonly string[]
}

/** The `fields[]` entries of one table, or an empty list. */
const fieldsOf = (
  table: Readonly<Record<string, unknown>>
): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Array.isArray(table.fields)
    ? table.fields.map((field: unknown) => (isRecord(field) ? field : {}))
    : []

const fieldLabel = (field: Readonly<Record<string, unknown>>, number: unknown): string =>
  typeof field.name === 'string' && field.name.length > 0 ? field.name : `#${String(number)}`

type Entry = Readonly<Record<string, unknown>>

/** One detail the candidate lets go of values of, once the app takes it: all of them, or some. */
export interface DetailLetGo {
  /** The kind of thing that loses them, as the candidate writes it. */
  readonly from: Entry
  /** The version of that kind of thing that holds the detail, and the detail there. */
  readonly was: Entry
  readonly detail: Entry
  /** The detail as the current config writes it; absent when an earlier change took it out. */
  readonly current: Entry | undefined
  /**
   * The detail as the candidate writes it, with other choices or another kind of
   * value: the values that do not fit go. Absent when the detail goes whole.
   */
  readonly after: Entry | undefined
  /** The detail by the name the current config gives it, else its last one (or `#<id>`). */
  readonly label: string
  /** The kind of thing and the detail under the names their values are kept under. */
  readonly kept: { readonly table: string; readonly column: string }
  /** An earlier change did it to the config, and the app has not taken that change. */
  readonly earlier: boolean
  /** That earlier change was allowed to let its values go. */
  readonly allowed: boolean
}

/** What each candidate table carrying the flag loses of the tables `held`, in candidate order. */
const lostOf = (
  held: readonly Entry[],
  candidates: readonly Entry[]
): ReadonlyArray<
  Pick<DetailLetGo, 'was' | 'detail' | 'after'> & { readonly now: Entry; readonly number: unknown }
> => {
  const pairs = [...pairKinds(held, candidates)]
  return candidates.filter(allowsDestructive).flatMap((now) =>
    pairs
      .filter(([, kept]) => kept === now)
      .flatMap(([was]) => {
        const fields = fieldsOf(was)
        const kept = pairDetails(fields, fieldsOf(now))
        const numbers = entryNumbers(fields)
        return fields.flatMap((detail, index) => {
          const after = kept.get(detail)
          return after !== undefined && valueChangeOf(detail, after) === undefined
            ? []
            : [{ was, now, detail, after, number: numbers[index] }]
        })
      })
  )
}

/** Whether an earlier change did to a detail what the candidate leaves as it is. */
const wasDoneEarlier = (current: Entry | undefined, after: Entry | undefined): boolean =>
  after === undefined
    ? current === undefined
    : current !== undefined && valueChangeOf(current, after) === undefined

/** What the candidate lets go of the tables `held`, as the current config knows each detail. */
const letGoOf = (
  held: readonly Entry[],
  current: readonly Entry[],
  candidates: readonly Entry[]
): readonly DetailLetGo[] => {
  const pairs = pairKinds(held, current)
  return lostOf(held, candidates).flatMap(
    ({ was, now, detail, after, number }): readonly DetailLetGo[] => {
      const table = pairs.get(was)
      const still = table && pairDetails(fieldsOf(was), fieldsOf(table)).get(detail)
      // One worked out from others that already left takes no value with it.
      if (still === undefined && !holdsValues(detail)) return []
      const earlier = wasDoneEarlier(still, after)
      return [
        {
          from: now,
          was,
          detail,
          current: still,
          after,
          label: fieldLabel(still ?? detail, number),
          kept: { table: tableName(was), column: fieldLabel(detail, number) },
          earlier,
          allowed: earlier && table !== undefined && allowsDestructive(table),
        },
      ]
    }
  )
}

/** Whether `older` is the detail `newer` is, as an older version held it. */
const isSameDetail = (older: DetailLetGo, newer: DetailLetGo): boolean =>
  older.from === newer.from &&
  pairDetails(fieldsOf(older.was), fieldsOf(newer.was)).get(older.detail) === newer.detail

/**
 * What the saved versions, newest first, say an earlier change let go, each
 * detail once: only of a table that does not carry the flag yet, as nothing says
 * when the values of another one went.
 */
const letGoBySaved = (
  versions: readonly unknown[],
  current: readonly Entry[],
  candidates: readonly Entry[]
): readonly DetailLetGo[] =>
  versions.reduce<readonly DetailLetGo[]>((named, version) => {
    const lost = letGoOf(tablesOfConfig(version), current, candidates)
    return [
      ...named,
      ...lost.filter(
        (one) => one.earlier && !one.allowed && !named.some((newer) => isSameDetail(one, newer))
      ),
    ]
  }, [])

/**
 * Every detail the app lets go of values of, once it takes the candidate: what
 * the candidate removes from the current config, or gives other choices or
 * another kind, then what an earlier change did so to and the database still
 * holds as it was. Each is named once, by the name the current config gives it,
 * and placed under the names its values are kept under: a detail the current
 * config works out from others under the name of one that holds values is that
 * one. A worked-out one the database has not taken takes nothing with it, nor
 * does a choice it has not taken. `lastTaken` says what the database holds; when
 * it cannot be read, the saved versions do.
 */
export const findDetailsLetGo = (
  currentParsed: unknown,
  candidateParsed: unknown,
  lastTaken: LastTakenTables = { kind: 'none' }
): readonly DetailLetGo[] => {
  const current = tablesOfConfig(currentParsed)
  const candidates = tablesOfConfig(candidateParsed)
  const own = letGoOf(current, current, candidates)
  if (lastTaken.kind === 'none') return own
  const held =
    lastTaken.kind === 'unread'
      ? letGoBySaved(lastTaken.versions, current, candidates)
      : letGoOf(tablesOfConfig(lastTaken), current, candidates)
  const heldAs = (one: DetailLetGo): DetailLetGo | undefined => {
    const named = held.filter((other) => other.from === one.from && other.label === one.label)
    return named.find((other) => !other.earlier) ?? named[0]
  }
  const placed = own
    .map((one) => ({ one, as: heldAs(one) }))
    .filter(
      ({ one, as }) =>
        as !== undefined ||
        lastTaken.kind === 'unread' ||
        (one.after === undefined && holdsValues(one.detail))
    )
  const taken = new Set(placed.map(({ as }) => as))
  return [
    ...placed.map(({ one, as }) => ({ ...(as ?? one), earlier: false, allowed: false })),
    ...held.filter((one) => one.earlier && !taken.has(one)),
  ]
}

/** The details that go whole, by table, as the candidate names it and the current config names them. */
export const removalsOf = (lost: readonly DetailLetGo[]): readonly DestructiveFieldRemoval[] =>
  [
    ...Map.groupBy(
      lost.filter(({ after }) => after === undefined),
      ({ from }) => tableName(from)
    ),
  ].map(([table, details]) => ({ table, fields: details.map(({ label }) => label) }))

/** One name per detail, to tell whether a question named it. */
export const letGoNames = (lost: readonly DetailLetGo[]): readonly string[] =>
  lost.map(({ from, label, after }) =>
    JSON.stringify([tableName(from), label, ...(after === undefined ? [] : ['some of its values'])])
  )

/**
 * Fields the candidate would remove from a table that carries
 * `allowDestructive: true` in the candidate — the columns, and the values in
 * them, a migration would then drop.
 *
 * Asked whether the flag is new or long settled: the flag is what lets the drop
 * happen, so a removal from such a table is the loss itself. An edit that
 * removes nothing (an added field, a rename keeping its id, a new label) yields
 * nothing, so it is never asked about. A field that holds values, replaced by one
 * worked out under its name or its number, is removed, and so is one worked out,
 * replaced by one that holds values.
 *
 * Tables and fields are matched as the migration matches their rows and their
 * columns, by name first (`identity-pairing-service.ts`): a rename keeping its
 * `id` keeps its column, and fields numbered again keep theirs. A table the
 * candidate drops whole, or introduces, yields nothing here.
 *
 * The database may have taken an older config than the current one: `lastTaken`
 * adds what it would lose that no earlier change was asked about, each field once.
 *
 * The first two arguments are the `$ref`-RESOLVED configs as PARSED — see the header.
 *
 * @param currentParsed - The config as it stands on disk
 * @param candidateParsed - The config the write would leave behind
 * @param lastTaken - The tables the database last took
 * @returns One entry per such table that loses at least one field, in candidate order
 * @public
 */
export const findFieldRemovalsOnDestructiveTables = (
  currentParsed: unknown,
  candidateParsed: unknown,
  lastTaken?: LastTakenTables
): readonly DestructiveFieldRemoval[] =>
  removalsOf(
    findDetailsLetGo(currentParsed, candidateParsed, lastTaken).filter((one) => !one.allowed)
  )

/** The choices a change adds to a detail's list, and those it leaves out of it. */
export interface ChoicesSwapped {
  readonly added: readonly string[]
  readonly dropped: readonly string[]
}

/**
 * What a change adds to and leaves out of a list of choices, or `undefined`
 * unless it does both: a list that only grows or only shrinks says what it is
 * for, and a change of kind is no change of the list. Another spelling of a
 * known choice is neither added nor left out.
 *
 * @public
 */
export const choicesSwappedBy = ({
  before,
  after,
}: Readonly<Record<'before' | 'after', FieldShape>>): ChoicesSwapped | undefined => {
  if (valueChangeOf(before, after)?.kind !== 'options') return undefined
  const [offered, said] = [offeredChoices(before), offeredChoices(after)]
  const added = said.filter((choice) => sameChoice(offered, choice) === undefined)
  const dropped = offered.filter((choice) => sameChoice(said, choice) === undefined)
  return added.length > 0 && dropped.length > 0 ? { added, dropped } : undefined
}
