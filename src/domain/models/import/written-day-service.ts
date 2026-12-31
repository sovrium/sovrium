/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The day a spreadsheet writes in figures, `24/09/2026` or `09/24/2026`, with
 * the clock beside it when there is one. Which figure is the day is not in the
 * text when both could be a month: the column it stands in says so, or nothing
 * does.
 */

import { isoDayOf } from '@/domain/models/app/tables/date-text-service'
import { writtenPatternOf } from '@/domain/models/app/tables/fields/field-types/date-time/moment-default-service'

/** Which figure of a written day comes first. */
export type DayOrder = 'day-first' | 'month-first'

/** The day a text writes in figures, by what its first figure is read as. */
export interface DayText {
  /** The order this text shows: a figure over 12 is no month. */
  readonly shows?: DayOrder
  /** The day in ISO form, its clock kept, when the first figure is the day; absent for no real day. */
  readonly dayFirst?: string
  readonly monthFirst?: string
}

/** Two figures and a year of four, one separator throughout, then a clock. */
const DAY_IN_FIGURES = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?:(?:T|,?\s+)(\d.*))?$/i

const orderShown = (first: number, second: number): DayOrder | undefined => {
  if (first > 12 === second > 12) return undefined
  return first > 12 ? 'day-first' : 'month-first'
}

/** What a text writing a day in figures can be, or `undefined` for any other text. */
export const readDayText = (text: string): DayText | undefined => {
  const match = DAY_IN_FIGURES.exec(text.trim())
  if (match === null) return undefined
  const [, first = '', , second = '', year = '', clock] = match
  const [one, two] = [Number(first), Number(second)]
  const at = (day: string | undefined): string | undefined =>
    day === undefined || clock === undefined ? day : `${day} ${clock.replace(/^\d(?=:)/, '0$&')}`
  const shows = orderShown(one, two)
  const dayFirst = at(isoDayOf(Number(year), two, one))
  const monthFirst = at(isoDayOf(Number(year), one, two))
  return {
    ...(shows === undefined ? {} : { shows }),
    ...(dayFirst === undefined ? {} : { dayFirst }),
    ...(monthFirst === undefined ? {} : { monthFirst }),
  }
}

/** A pattern writing the month, or the day, in figures and before the year. */
const DAY_THEN_MONTH = /^[^yYM]*[dD]{1,2}[^yYMdD]*M{1,2}(?!M)[^yY]*[yY]/
const MONTH_THEN_DAY = /^[^yYdD]*M{1,2}(?!M)[^yYMdD]*[dD]{1,2}[^yY]*[yY]/

/** The order a date field writes its own days in, when its format says one. */
export const orderOfField = (
  field: Parameters<typeof writtenPatternOf>[0]
): DayOrder | undefined => {
  const pattern = writtenPatternOf(field)?.replace(/'[^']*'/g, '') ?? ''
  if (DAY_THEN_MONTH.test(pattern)) return 'day-first'
  return MONTH_THEN_DAY.test(pattern) ? 'month-first' : undefined
}
