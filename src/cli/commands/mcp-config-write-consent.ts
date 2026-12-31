/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bound 6 of ADR-022 A8 surface 10: the loss of data is the person's decision.
 *
 * Three questions, all asked of the `$ref`-resolved documents as written, and of
 * the tables the app's database last took:
 *
 * - does the candidate INTRODUCE `allowDestructive: true` on a table?
 * - does it remove a field from a table that carries the flag, new or settled?
 * - does it change the choices or the kind of a field of such a table, and
 *   records hold values the new shape does not fit, or fits only in part? They
 *   are counted in the app's database: a change every value fits loses none.
 *
 * Any needs `acknowledgeDataLoss: true`. An edit that loses nothing on a
 * table that already carries the flag is never asked about: the question comes
 * when data would go, not on every unrelated edit. Once asked, it names every
 * detail the next start lets go of values of, those an earlier change did so to
 * included. A going back asks nothing of a detail worked out from others: the
 * version it leaves is saved, and works it out again. This module never sets the
 * flag, nor the acknowledgement.
 *
 * One change is refused rather than asked about: a list that adds a choice and
 * leaves out one records hold. Adding a choice is no reason to empty a record,
 * so taking one out is a write of its own, and the question is asked there.
 */

import { inBoth, lostInPart } from '@/domain/models/app/edit-operation-loss-words-service'
import { listWords } from '@/domain/models/app/edit-operation-plan-service'
import {
  choicesSwappedBy,
  findDetailsLetGo,
  findIntroducedDestructiveTables,
  letGoNames,
  removalsOf,
  type ChoicesSwapped,
  type DetailLetGo,
} from '@/domain/models/app/tables/destructive-change-validation'
import { isWorkedOut } from '@/domain/models/app/tables/identity-pairing-service'
import { countAppRecords } from './app-prelude-record-counts'
import { plainText, type HeldLoss } from './mcp-config-write-hold-words'
import { lossTargets } from './mcp-config-write-last-taken'
import type { ConfigWriteContext } from './mcp-config-write'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

/** The two configs a change is judged on, `$ref` resolved, as parsed. */
interface ParsedSides {
  /** The config as it stands on disk; nothing when it does not load. */
  readonly before: { readonly parsed: unknown } | undefined
  /** The config the write would leave behind. */
  readonly candidateParsed: unknown
}

/**
 * A detail whose values a change clears, or keeps only in part, in how many
 * records; `null` when they could not be counted.
 */
export interface ClearedValues {
  readonly table: string
  readonly column: string
  readonly count: number | null
  /** Set when each record keeps the nearest value the new kind holds. */
  readonly inPart?: boolean | undefined
  /** Set when the change adds choices to the detail's list and leaves others out of it. */
  readonly swapped?: ChoicesSwapped | undefined
  readonly lost: DetailLetGo
}

/**
 * The details whose values a candidate would clear, and those an earlier change
 * cleared that the database still holds, each counted; those that lose none left out.
 */
export const clearedValues = async (
  context: Readonly<ConfigWriteContext>,
  { before, candidateParsed }: ParsedSides,
  taken: LastTakenTables
): Promise<readonly ClearedValues[]> => {
  const changes = findDetailsLetGo(before?.parsed, candidateParsed, taken).flatMap((lost) =>
    lost.after === undefined
      ? []
      : lossTargets(lost).map((each) => ({ ...each, lost, after: lost.after ?? {} }))
  )
  const counts = await countAppRecords(
    context.projectDir,
    context.env ?? process.env,
    changes.map(({ target }) => target)
  )
  return changes.flatMap(({ lost, after, inPart }, index) =>
    counts[index] === 0
      ? []
      : [
          {
            table: String(lost.from['name']),
            column: lost.label,
            count: counts[index] ?? null,
            inPart,
            swapped: lost.earlier
              ? undefined
              : choicesSwappedBy({ before: lost.current ?? lost.detail, after }),
            lost,
          },
        ]
  )
}

/** At most three choices, and how many more. */
const namedChoices = (choices: readonly string[]): string =>
  listWords([
    ...choices.slice(0, 3).map((choice) => plainText(choice)),
    ...(choices.length > 3 ? [`${String(choices.length - 3)} more`] : []),
  ])

/** "which 1 record holds", or how many hold one of several. */
const heldBy = (count: number | null, dropped: readonly string[]): string => {
  const records = count === null ? 'an unknown number of records' : `${count} records`
  const holders = count === 1 ? '1 record holds' : `${records} hold`
  return dropped.length === 1 ? `which ${holders}` : `and ${holders} at least one of them`
}

/**
 * The refusal of a write that adds a choice to a list and leaves out one that
 * records hold, naming each such list; `undefined` when there is none. No
 * acknowledgement lifts it, so it never asks for one.
 *
 * @param cleared - What {@link clearedValues} counted: a choice nothing holds is not in it
 */
export const heldChoicesRefusal = (
  cleared: ReadonlyArray<Omit<ClearedValues, 'lost'>>
): string | undefined => {
  const lists = cleared.flatMap(({ swapped, ...detail }) =>
    swapped === undefined ? [] : [{ ...detail, ...swapped }]
  )
  if (lists.length === 0) return undefined
  const what = lists
    .map(
      ({ table, column, count, added, dropped }) =>
        `adds ${namedChoices(added)} to \`${table}.${column}\` and leaves out ` +
        `${namedChoices(dropped)}, ${heldBy(count, dropped)}`
    )
    .join('; it also ')
  const dropped = lists.flatMap((list) => list.dropped)
  const [keep, takeOut] =
    dropped.length === 1
      ? [`${namedChoices(dropped)} in the list`, 'it']
      : [`every one of them in ${lists.length === 1 ? 'the list' : 'its list'}`, 'one']
  return (
    `Refused: this write ${what}. Keep ${keep}. To take ${takeOut} out, send a write of its own ` +
    `that adds nothing to that list. Nothing was written.`
  )
}

/** What a data-losing change would lose: details taken off, and values cleared. */
const lossesOf = (
  removals: ReturnType<typeof removalsOf>,
  cleared: readonly ClearedValues[]
): readonly HeldLoss[] => {
  const losses = [
    ...removals.map(({ table, fields }) => ({
      ...inBoth(`${fields.join(', ')} in ${table}`, `${fields.join(', ')} (${table})`),
      count: fields.length,
    })),
    ...cleared.map(({ table, column, count, inPart }) => {
      const words = inBoth(`${column} in ${table}`, `${column} (${table})`)
      return { ...(inPart === true ? lostInPart(words) : words), count }
    }),
  ]
  return losses.length > 0
    ? losses
    : [
        {
          ...inBoth(
            'the data of a kind of thing that would allow it to be dropped',
            'les données d’une liste, que l’app pourrait alors supprimer'
          ),
          count: 0,
        },
      ]
}

const listRemovals = (
  removals: ReadonlyArray<{ readonly table: string; readonly fields: readonly string[] }>
): string => removals.map(({ table, fields }) => `${fields.join(', ')} from ${table}`).join('; ')

const listCleared = (cleared: readonly ClearedValues[]): string =>
  cleared
    .map(({ table, column, count }) => {
      const records = count === null ? 'an unknown number of' : String(count)
      return `${column} in ${records} ${count === 1 ? 'record' : 'records'} of ${table}`
    })
    .join('; ')

/** What a change would lose, and the refusal sentence it meets; no sentence when it loses nothing. */
export interface DataLoss {
  readonly message: string | undefined
  readonly losses: readonly HeldLoss[]
  /** Each detail it names, as `letGoNames` spells it. */
  readonly names: readonly string[]
}

const NO_LOSS: DataLoss = { message: undefined, losses: [], names: [] }

/** Whether every detail a change lets go was in the question a yes answered; `covered` spells them. */
export const isCovered = ({ names }: DataLoss, covered: readonly string[] | undefined): boolean =>
  covered === undefined || names.every((name) => covered.includes(name))

/** The sentence that asks for the person's consent, naming what the change does. */
const askingFor = (
  removals: ReturnType<typeof removalsOf>,
  cleared: readonly ClearedValues[],
  introduced: readonly string[]
): string => {
  const whole = cleared.filter(({ inPart }) => inPart !== true)
  const cut = cleared.filter(({ inPart }) => inPart === true)
  const what = [
    ...(removals.length > 0
      ? [`removes ${listRemovals(removals)}, and their values leave the app`]
      : []),
    ...(whole.length > 0 ? [`clears ${listCleared(whole)}, whose values no longer fit`] : []),
    ...(cut.length > 0
      ? [`keeps only part of ${listCleared(cut)}: the nearest value the new kind can hold`]
      : []),
    ...(introduced.length > 0
      ? [
          `introduces \`allowDestructive: true\` on ${introduced.join(', ')}, so the values of ` +
            `a field removed from it leave the app`,
        ]
      : []),
  ].join('; it also ')
  return (
    `Refused: this change ${what}. What it takes is lost: writing the file back does not bring it back. ` +
    `It is the person's call: ask them, and re-send with ` +
    `\`acknowledgeDataLoss: true\` only if they say yes.`
  )
}

/**
 * What the candidate would lose, with the refusal sentence that asks the person.
 *
 * @param sides - The config on disk, and the one the write would leave behind
 * @param taken - The tables the app's database last took
 * @param cleared - What {@link clearedValues} counted between the two
 * @param puttingBack - The candidate puts an earlier version back: a going back
 */
export const findDataLoss = (
  sides: ParsedSides,
  taken: LastTakenTables,
  cleared: readonly ClearedValues[] = [],
  puttingBack = false
): DataLoss => {
  const [before, candidate] = [sides.before?.parsed, sides.candidateParsed]
  const introduced = findIntroducedDestructiveTables(before, candidate)
  const removed = findDetailsLetGo(before, candidate, taken).filter(
    ({ detail, after }) => after === undefined && !(puttingBack && isWorkedOut(detail))
  )
  const lost = [...removed, ...cleared.map((each) => each.lost)]
  if (introduced.length === 0 && lost.every((one) => one.allowed)) return NO_LOSS
  const removals = removalsOf(removed)
  return {
    message: askingFor(removals, cleared, introduced),
    losses: lossesOf(removals, cleared),
    names: letGoNames(lost),
  }
}
