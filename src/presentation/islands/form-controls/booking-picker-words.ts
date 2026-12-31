/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The picker's words and dates: placeholders filled, days named as the page's language writes them. */

/** One free slot, as the slots route answers it. */
export interface PickerSlot {
  readonly start: string
  readonly end: string
  readonly date: string
  readonly time: string
  readonly offset: string
}

export type Words = Readonly<Record<string, string>>

/** A word with its placeholders filled. */
export const say = (words: Words, key: string, values: Readonly<Record<string, string>> = {}) =>
  Object.entries(values).reduce(
    (out, [name, value]) => out.split(`{${name}}`).join(value),
    words[key] ?? key
  )

/** The locale dates are written in: English as `en-GB` writes them. */
export const localeOf = (lang: string): string => (lang.startsWith('en') ? 'en-GB' : lang)

/** A full date, « Monday 26 October 2026 », its parts apart by spaces only. */
export const dateLabel = (date: string, lang: string): string => {
  const parts = new Intl.DateTimeFormat(localeOf(lang), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date(`${date}T12:00:00Z`))
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? ''
  return [part('weekday'), part('day'), part('month'), part('year')].join(' ')
}

/** A local date as `YYYY-MM-DD`. */
export const isoOf = (date: Date): string =>
  [
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')

/** The calendar date of an instant in a zone, as `YYYY-MM-DD`. */
export const zoneDateOf = (instant: string, zone: string): string =>
  new Date(instant).toLocaleDateString('sv', { timeZone: zone })

/**
 * A zone's offset from UTC at the first date of `month`, as the slots route
 * writes it (`+01:00`, `-04:00`, `+05:30`).
 */
export const offsetAt = (zone: string, month: Date): string => {
  const at = new Date(Date.UTC(month.getFullYear(), month.getMonth(), 1, 12))
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? ''
  const parts = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name)
  if (parts === null) return '+00:00'
  return `${parts[1]}${(parts[2] ?? '0').padStart(2, '0')}:${parts[3] ?? '00'}`
}

/** A `YYYY-MM-DD` as a local date. */
export const dateOf = (iso: string): Date => {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1)
}

/** A slot's length in words. */
export const durationOf = (words: Words, slot: PickerSlot): string => {
  const minutes = Math.round((Date.parse(slot.end) - Date.parse(slot.start)) / 60_000)
  const hours = Math.floor(minutes / 60)
  const rest = String(minutes % 60)
  if (hours === 0) return say(words, 'booking.minutes', { minutes: rest })
  if (minutes % 60 === 0)
    return hours === 1
      ? say(words, 'booking.oneHour')
      : say(words, 'booking.hours', { hours: String(hours) })
  return hours === 1
    ? say(words, 'booking.oneHourMinutes', { minutes: rest })
    : say(words, 'booking.hoursMinutes', { hours: String(hours), minutes: rest })
}
