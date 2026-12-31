/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { CalendarProps } from './day-picker'

/**
 * A calendar's words in the page language, read from the browser's `Intl`:
 * the caption, the weekday names, and each day's accessible name.
 *
 * Every calendar the engine draws takes them from here, so a day is named the
 * same way wherever it is pressed. Left to itself, react-day-picker names a day
 * in English with an ordinal ("Sunday, November 1st, 2026"), which does not
 * contain the "1" the button shows: a speech user who says what she sees
 * misses it (WCAG 2.5.3), and a French page hears English. `dateStyle: 'full'`
 * keeps the number as a word of the name ("dimanche 1 novembre 2026").
 *
 * The two month buttons are named by `words`, the page language's
 * `datePicker.previousMonth` and `datePicker.nextMonth` the server sends where
 * they differ from English; without them they keep react-day-picker's English.
 */
export const calendarLocaleText = (
  locale: string,
  words?: Readonly<Record<string, string>>
): Pick<CalendarProps, 'formatters' | 'labels'> => {
  const caption = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
  const weekdayShort = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long' })
  const day = new Intl.DateTimeFormat(locale, { dateStyle: 'full' })
  const previous = words?.['datePicker.previousMonth']
  const next = words?.['datePicker.nextMonth']
  return {
    formatters: {
      formatCaption: (date: Date) => caption.format(date),
      formatWeekdayName: (date: Date) => weekdayShort.format(date),
    },
    labels: {
      labelWeekday: (date: Date) => weekdayLong.format(date),
      labelDayButton: (date: Date) => day.format(date),
      ...(previous !== undefined && { labelPrevious: () => previous }),
      ...(next !== undefined && { labelNext: () => next }),
    },
  }
}
