/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A day of the week as a day grid counts it: 0 Sunday to 6 Saturday. */
export type WeekDay = 0 | 1 | 2 | 3 | 4 | 5 | 6

type WeekInfoLocale = Intl.Locale & {
  readonly getWeekInfo?: () => { readonly firstDay: number }
  readonly weekInfo?: { readonly firstDay: number }
}

const firstDayOf = (locale: string): number | undefined => {
  try {
    const tag = new Intl.Locale(locale) as WeekInfoLocale
    return (tag.getWeekInfo?.() ?? tag.weekInfo)?.firstDay
  } catch {
    return undefined
  }
}

/**
 * The day a picker's week starts on: the author's `weekStartsOn`, else the
 * first day of the page language's week (Monday in French, Sunday in American
 * English), worked out on the server so an island never reads `Intl` week data.
 * Undefined when neither is known, and the grid keeps its own Sunday.
 */
export const pageWeekStartOf = (
  declared: number | undefined,
  locale: string | undefined
): WeekDay | undefined => {
  if (declared !== undefined) return declared as WeekDay
  const firstDay = locale === undefined ? undefined : firstDayOf(locale)
  return firstDay === undefined ? undefined : ((firstDay % 7) as WeekDay)
}
