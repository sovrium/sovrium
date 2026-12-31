/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The days a condition is said with, in English or in French, read once for
 * every place that compares a date: a page, a figure and an automation write
 * the same tokens (`relative-date-filter.ts`), so they find the same records.
 *
 * A week is seven days and a month thirty: the tokens count days, and the
 * words handed back say the days counted ("30 days ago" for "1 month ago").
 * "The last 7 days" and "the next 7 days" hold today, as the filter bar's do.
 * What is not read here is not a day: it is refused, never written. Pure.
 */

import { columnHoldsText } from './tables/filter-value-fit-service'

/** One day or a run of days, as the two bounds a filter compares with. */
export interface SaidDays {
  /** How the days are said back: "30 days ago", "the next 7 days". */
  readonly words: string
  /** The first day, a relative date token or a day as written. */
  readonly first: string
  /** The day after the last one. */
  readonly next: string
  /** Whether it is one day rather than a run of them. */
  readonly isOne: boolean
  /** Whether it is a day gone by, said by how long ago it was: "30 days ago". */
  readonly isAgo: boolean
}

/** The ways a day is said, as a refusal lists them. */
export const WAYS_TO_SAY_A_DAY =
  '"today", "in 2 days", "30 days ago", "next 7 days", "last 7 days", "this month" or a date as 2026-01-31'

/** The days in each unit a distance is said in. */
const UNITS: readonly (readonly [RegExp, number])[] = [
  [/^(?:days?|jours?)$/, 1],
  [/^(?:weeks?|semaines?)$/, 7],
  [/^(?:months?|mois)$/, 30],
]

const COUNT = String.raw`(\d{1,4}|an?|one|une?)`
const UNIT = String.raw`(\p{L}+)`

/** The phrases of a distance, each with what it names: a day before or after today, or a run up to it. */
const DISTANCES: readonly (readonly [RegExp, 'ago' | 'ahead' | 'last' | 'next'])[] = [
  [new RegExp(`^${COUNT} ${UNIT} ago$`, 'u'), 'ago'],
  [new RegExp(`^il y a ${COUNT} ${UNIT}$`, 'u'), 'ago'],
  [new RegExp(`^(?:in|dans) ${COUNT} ${UNIT}$`, 'u'), 'ahead'],
  [new RegExp(`^${COUNT} ${UNIT} from (?:now|today)$`, 'u'), 'ahead'],
  [new RegExp(`^(?:last|past) ${COUNT} ${UNIT}$`, 'u'), 'last'],
  [new RegExp(`^${COUNT} derni(?:ers|\u00e8res|eres) ${UNIT}$`, 'u'), 'last'],
  [new RegExp(`^(?:next|coming) ${COUNT} ${UNIT}$`, 'u'), 'next'],
  [new RegExp(`^${COUNT} prochain(?:s|es) ${UNIT}$`, 'u'), 'next'],
]

/** The days said in one word, as days after today. */
const ONE_WORD: Readonly<Record<string, number>> = {
  today: 0,
  "aujourd'hui": 0,
  yesterday: -1,
  hier: -1,
  tomorrow: 1,
  demain: 1,
}

const THIS_MONTH: ReadonlySet<string> = new Set(['this month', 'ce mois-ci', 'ce mois'])

/** The furthest a token counts, one day kept for the bound after it. */
const FURTHEST = 9998

const tokenOf = (days: number): string =>
  days === 0 ? '$today' : `$today${days < 0 ? '-' : '+'}${String(Math.abs(days))}d`

/** The words of the day `days` after today. */
const wordsOf = (days: number): string => {
  if (days === 0) return 'today'
  if (Math.abs(days) === 1) return days < 0 ? 'yesterday' : 'tomorrow'
  return days < 0 ? `${String(-days)} days ago` : `in ${String(days)} days`
}

const oneDay = (days: number, isAgo = false): SaidDays => ({
  words: wordsOf(days),
  first: tokenOf(days),
  next: tokenOf(days + 1),
  isOne: true,
  isAgo,
})

/** The last or the next `days` days, today among them. */
const runOf = (days: number, side: 'last' | 'next'): SaidDays => ({
  words: `the ${side} ${String(days)} ${days === 1 ? 'day' : 'days'}`,
  first: tokenOf(side === 'last' ? -days : 0),
  next: tokenOf(side === 'last' ? 1 : days + 1),
  isOne: false,
  isAgo: false,
})

/** The days `count` units make: "2 weeks" is 14, and NaN for a unit that is not days. */
const daysIn = (count: string, unit: string): number =>
  (UNITS.find(([name]) => name.test(unit))?.[1] ?? Number.NaN) *
  (/^\d/.test(count) ? Number(count) : 1)

/** A distance phrase as the days it names, or `undefined` when it is none. */
const distanceSaid = (said: string): SaidDays | undefined =>
  DISTANCES.flatMap(([pattern, kind]) => {
    const [, count, unit] = pattern.exec(said) ?? []
    if (count === undefined || unit === undefined) return []
    const days = daysIn(count, unit)
    if (!(days <= FURTHEST)) return []
    if (kind === 'ago') return [oneDay(days === 0 ? 0 : -days, true)]
    if (kind === 'ahead') return [oneDay(days)]
    return days === 0 ? [] : [runOf(days, kind)]
  })[0]

/** A calendar day as written, year first: itself, and the day after it. */
const writtenDay = (said: string): SaidDays | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(said) || !columnHoldsText('date', said)) return undefined
  const [year, month, day] = said.split('-').map(Number)
  const next = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + 1))
  return {
    words: said,
    first: said,
    next: next.toISOString().slice(0, 10),
    isOne: true,
    isAgo: false,
  }
}

/** The day or the run of days `said` names, or `undefined` when it names none. */
export const daysSaid = (said: string): SaidDays | undefined => {
  const text = said
    .trim()
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^(?:the|les) /, '')
  if (Object.hasOwn(ONE_WORD, text)) return oneDay(ONE_WORD[text] ?? 0)
  if (THIS_MONTH.has(text))
    return {
      words: 'this month',
      first: '$startOfMonth',
      next: '$startOfNextMonth',
      isOne: false,
      isAgo: false,
    }
  return writtenDay(text) ?? distanceSaid(text)
}
