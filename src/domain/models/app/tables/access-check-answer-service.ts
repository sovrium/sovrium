/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answer of `sovrium check`, sized for the smallest assistant: one
 * sentence of at most 500 bytes first, then a window of kinds of thing that
 * keeps the whole answer, in its JSON form and in its text form alike, within
 * 4,096 bytes, beside the true total.
 */

import {
  ACCESS_CHECK_ANSWER_MAX_BYTES,
  ACCESS_CHECK_ANYONE,
  ACCESS_CHECK_SUMMARY_MAX_BYTES,
  type AccessCheckAnswer,
  type AccessCheckTable,
} from '@/domain/models/api/tables/access-check'
import { wordList } from './access-check-service'

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

/** How the answer names the person: "A member", "An admin", "A visitor who is not signed in". */
export const whoWords = (as: string): string =>
  as === ACCESS_CHECK_ANYONE
    ? 'A visitor who is not signed in'
    : `${/^[aeiou]/i.test(as) ? 'An' : 'A'} ${as}`

/** At most `shown` names, then "and N more". */
const someNames = (names: readonly string[], shown = 4): string =>
  names.length <= shown
    ? wordList(names)
    : `${names.slice(0, shown).join(', ')} and ${String(names.length - shown)} more`

/** The operations a visible kind of thing allows and refuses, as verbs. */
const verbsOf = (table: AccessCheckTable) => {
  const pairs = [
    ['see', table.read],
    ['add', table.create],
    ['change', table.update],
    ['delete', table.delete],
  ] as const
  return {
    can: pairs.filter(([, allowed]) => allowed).map(([verb]) => verb),
    cannot: pairs.filter(([, allowed]) => !allowed).map(([verb]) => verb),
  }
}

/** The sentence about one kind of thing. */
const tableSentence = (who: string, table: AccessCheckTable): string => {
  if (table.hidden)
    return `${who} cannot see ${table.name}: asking for them, they are told they are not found.`
  const { can, cannot } = verbsOf(table)
  const refused = cannot.length === 0 ? '' : `, but cannot ${wordList(cannot, 'or')} them`
  const hidden =
    table.hiddenDetails.length === 0
      ? ''
      : `; ${someNames(table.hiddenDetails)} ${table.hiddenDetails.length === 1 ? 'is' : 'are'} hidden from them`
  const some = table.someRecords === undefined ? '' : `; they see ${table.someRecords}`
  return `${who} can ${wordList(can)} ${table.name}${refused}${hidden}${some}.`
}

/** The sentence about one detail of one kind of thing. */
const detailSentence = (who: string, table: AccessCheckTable, detail: string): string => {
  if (table.hidden)
    return `${who} cannot see ${table.name}, so not their ${detail} either: asking, they are told it is not found.`
  if (table.hiddenDetails.includes(detail))
    return `${who} can see ${table.name}, but not their ${detail}: it is hidden from them.`
  return table.update && !table.readOnlyDetails.includes(detail)
    ? `${who} can see and change the ${detail} of ${table.name}.`
    : `${who} can see the ${detail} of ${table.name}, but cannot change it.`
}

/** The sentence about the whole app, with names when they fit and counts when they do not. */
const appSentence = (who: string, tables: readonly AccessCheckTable[], named: boolean): string => {
  const visible = tables.filter((table) => !table.hidden)
  const hidden = tables.filter((table) => table.hidden)
  const sees =
    visible.length === tables.length
      ? `${who} can see all ${String(tables.length)} kinds of thing`
      : visible.length === 0
        ? `${who} cannot see any of the ${String(tables.length)} kinds of thing`
        : `${who} can see ${String(visible.length)} of the ${String(tables.length)} kinds of thing`
  const hiddenNames = hidden.map((table) => table.name)
  const hiddenClause =
    hidden.length === 0 || visible.length === 0
      ? ''
      : `; hidden from them, and not found when asked: ${named ? someNames(hiddenNames) : String(hidden.length)}`
  const details = visible.flatMap((table) =>
    table.hiddenDetails.map((detail) => `the ${detail} of ${table.name}`)
  )
  const detailClause =
    details.length === 0
      ? ''
      : named
        ? `; they cannot read ${someNames(details, 3)}`
        : `; they cannot read ${String(details.length)} details`
  return `${sees}${hiddenClause}${detailClause}.`
}

/** `text` cut to `max` bytes at a word, when it is longer. */
const clampBytes = (text: string, max: number): string => {
  if (bytesOf(text) <= max) return text
  const words = text.split(' ')
  const kept = words.reduce<string>(
    (acc, word) =>
      bytesOf(`${acc} ${word}…`) <= max ? (acc === '' ? word : `${acc} ${word}`) : acc,
    ''
  )
  return `${kept}…`
}

/**
 * The one sentence that answers the question, at most 500 bytes: about one
 * detail when `detail` is named, one kind of thing when only one was asked
 * about, the whole app otherwise.
 */
export const accessCheckSummary = (
  as: string,
  tables: readonly AccessCheckTable[],
  detail?: string
): string => {
  const who = whoWords(as)
  const [first] = tables
  if (first === undefined) return `This app has no kinds of thing yet, so there is nothing to see.`
  if (detail !== undefined)
    return clampBytes(detailSentence(who, first, detail), ACCESS_CHECK_SUMMARY_MAX_BYTES)
  if (tables.length === 1)
    return clampBytes(tableSentence(who, first), ACCESS_CHECK_SUMMARY_MAX_BYTES)
  const named = appSentence(who, tables, true)
  return clampBytes(
    bytesOf(named) <= ACCESS_CHECK_SUMMARY_MAX_BYTES ? named : appSentence(who, tables, false),
    ACCESS_CHECK_SUMMARY_MAX_BYTES
  )
}

/** The answer printed for a tool. */
export const accessCheckJson = (answer: AccessCheckAnswer): string =>
  JSON.stringify(answer, undefined, 2)

/** One line per kind of thing, for a person. */
const tableLine = (table: AccessCheckTable): string => {
  if (table.hidden)
    return `- ${table.name}: hidden, not found when asked (${table.because.join('; ')})`
  const { can, cannot } = verbsOf(table)
  const parts = [
    `can ${wordList(can)}`,
    ...(cannot.length === 0 ? [] : [`cannot ${wordList(cannot, 'or')}`]),
    ...(table.hiddenDetails.length === 0 ? [] : [`hidden: ${table.hiddenDetails.join(', ')}`]),
    ...(table.readOnlyDetails.length === 0
      ? []
      : [`read-only: ${table.readOnlyDetails.join(', ')}`]),
    ...(table.someRecords === undefined ? [] : [table.someRecords]),
  ]
  return `- ${table.name}: ${parts.join('; ')} (${table.because.join('; ')})`
}

/** The answer printed for a person: the summary, one line per kind of thing, and what was left out. */
export const accessCheckText = (answer: AccessCheckAnswer): string => {
  const leftOut = answer.total - answer.tables.length
  return [
    answer.summary,
    ...answer.tables.map(tableLine),
    ...(leftOut > 0
      ? [
          `${String(leftOut)} more kinds of thing were left out to keep this answer short: ask about one with --about <name>.`,
        ]
      : []),
  ].join('\n')
}

/** Whether an answer fits in both of its printed forms. */
const fits = (answer: AccessCheckAnswer): boolean =>
  bytesOf(accessCheckJson(answer)) <= ACCESS_CHECK_ANSWER_MAX_BYTES &&
  bytesOf(accessCheckText(answer)) <= ACCESS_CHECK_ANSWER_MAX_BYTES

/**
 * The answer with as many kinds of thing as fit within 4,096 bytes in both
 * printed forms, in the app's order, and the true `total` beside them.
 */
export const fitAccessCheckAnswer = (
  as: string,
  summary: string,
  tables: readonly AccessCheckTable[]
): AccessCheckAnswer => {
  const answerOf = (count: number): AccessCheckAnswer => ({
    as,
    summary,
    tables: tables.slice(0, count),
    total: tables.length,
  })
  const count = tables.reduce(
    (kept, _, index) => (kept === index && fits(answerOf(index + 1)) ? index + 1 : kept),
    0
  )
  return answerOf(count)
}
