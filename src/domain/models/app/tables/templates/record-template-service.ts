/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record template does, with no I/O: which template a create starts
 * from, the values its tokens stand for, and whether a repeating one is due at
 * a minute.
 */

import { Cron, DateTime, Option, Result } from 'effect'
import type { RecordTemplate } from './record-template'

/** The tokens a template value may hold, replaced when the record is created. */
export const TEMPLATE_TOKENS = {
  currentUser: '$currentUser',
  today: '$today',
  now: '$now',
} as const

/** A table, as far as its templates go. */
interface TemplatedTable {
  readonly name: string
  readonly templates?: readonly RecordTemplate[] | undefined
}

/** The template a create starts from, as its body asked. */
export type TemplateChoice =
  | { readonly kind: 'none' }
  | { readonly kind: 'template'; readonly template: RecordTemplate }
  | { readonly kind: 'unknown' }

/**
 * The template a create through the records API starts from. A table that
 * declares no template ignores the key, as before templates existed; `null`
 * creates without one; an absent key takes the table's default, if any.
 */
export const templateChoiceOf = (
  table: TemplatedTable | undefined,
  requested: string | null | undefined
): TemplateChoice => {
  const templates = table?.templates ?? []
  if (templates.length === 0 || requested === null) return { kind: 'none' }
  if (requested === undefined) {
    const fallback = templates.find((template) => template.default === true)
    return fallback === undefined ? { kind: 'none' } : { kind: 'template', template: fallback }
  }
  const named = templates.find((template) => template.name === requested)
  return named === undefined ? { kind: 'unknown' } : { kind: 'template', template: named }
}

/** What the tokens of a template stand for, at the moment a record is created. */
export interface TemplateMoment {
  /** The creator's user id; absent for a create no person made (a repeat, a visitor). */
  readonly userId: string | undefined
  /** The instant of the create. */
  readonly now: Readonly<Date>
  /** The app's time zone, which decides the day `$today` names. */
  readonly timeZone: string
}

/** A number written on `width` digits. */
const pad = (value: number, width: number): string => String(value).padStart(width, '0')

/** `YYYY-MM-DD` of `at` in `timeZone`. */
export const calendarDayIn = (at: Readonly<Date>, timeZone: string): string => {
  const zone = DateTime.zoneMakeNamed(timeZone)
  const zoned = DateTime.makeZonedUnsafe(at, {
    timeZone: Option.isSome(zone) ? zone.value : DateTime.zoneMakeOffset(0),
  })
  const parts = DateTime.toParts(zoned)
  return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}`
}

/** One value with its token replaced; `undefined` when the token writes nothing. */
const resolveToken = (value: unknown, moment: TemplateMoment): unknown => {
  if (value === TEMPLATE_TOKENS.currentUser) return moment.userId
  if (value === TEMPLATE_TOKENS.today) return calendarDayIn(moment.now, moment.timeZone)
  if (value === TEMPLATE_TOKENS.now) return moment.now.toISOString()
  return value
}

/**
 * A template's values with their tokens replaced. `$currentUser` with no
 * person behind the create writes nothing: the key is left out, as a create
 * omitting it leaves the field.
 */
export const resolveTemplateValues = (
  values: Readonly<Record<string, unknown>> | undefined,
  moment: TemplateMoment
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(values ?? {}).flatMap(([name, value]) => {
      const resolved = resolveToken(value, moment)
      return resolved === undefined ? [] : [[name, resolved] as const]
    })
  )

/** One repeating template of the app, with the table it creates in. */
export interface RepeatingTemplate {
  readonly tableName: string
  readonly template: RecordTemplate
}

/** Every template of the app that declares a `repeat`, in table then template order. */
export const repeatingTemplatesOf = (app: {
  readonly tables?: readonly TemplatedTable[] | undefined
}): readonly RepeatingTemplate[] =>
  (app.tables ?? []).flatMap((table) =>
    (table.templates ?? [])
      .filter((template) => template.repeat !== undefined)
      .map((template) => ({ tableName: table.name, template }))
  )

/** `at` with its seconds and milliseconds dropped: the minute a run is keyed by. */
export const minuteOf = (at: Readonly<Date>): Readonly<Date> =>
  new Date(Math.floor(at.getTime() / 60_000) * 60_000)

const MINUTE_MS = 60_000

/** How far back a change of the clocks is looked for: three hours covers every zone's. */
const CLOCK_CHANGE_WINDOW_MINUTES = 180

/** The wall-clock minute `ms` shows in `zone`, written as the UTC instant with the same parts. */
const wallMinuteOf = (ms: number, zone: DateTime.TimeZone): number => {
  const parts = DateTime.toParts(DateTime.makeZonedUnsafe(ms, { timeZone: zone }))
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
}

/** How far `zone`'s wall clock stands from UTC at the minute `ms`. */
const offsetAt = (ms: number, zone: DateTime.TimeZone): number => wallMinuteOf(ms, zone) - ms

/**
 * The latest wall-clock minute shown before the minute `t`: the minute just
 * before, or, after the clocks went back, the last minute shown before they
 * did, so a local time shown a second time is never shown "anew".
 */
const highWaterBefore = (t: number, zone: DateTime.TimeZone): number => {
  const previous = t - MINUTE_MS
  const earliest = t - CLOCK_CHANGE_WINDOW_MINUTES * MINUTE_MS
  if (offsetAt(previous, zone) === offsetAt(earliest, zone)) return wallMinuteOf(previous, zone)
  return Math.max(
    ...Array.from({ length: CLOCK_CHANGE_WINDOW_MINUTES }, (_, k) =>
      wallMinuteOf(t - (k + 1) * MINUTE_MS, zone)
    )
  )
}

/**
 * The local minute a repeating template is due for at the minute of `at`, in
 * its own time zone or, absent one, `fallbackZone` (the app's), written as the
 * UTC instant with the same wall-clock parts; `undefined` when none is due.
 *
 * The cron is read on the local wall clock: each local minute is run once. A
 * local time shown twice when the clocks go back is due at its first
 * occurrence only, and a local time skipped when they go forward is due at
 * the first minute after the gap. The minute answered keys the run in the
 * repeat ledger, so a second tick of the same local minute finds it taken. A
 * cron that does not parse is never due (the schema refuses one when the
 * config is read).
 */
export const scheduledMinuteAt = (
  template: RecordTemplate,
  at: Readonly<Date>,
  fallbackZone: string
): Readonly<Date> | undefined => {
  if (template.repeat === undefined) return undefined
  const zone = DateTime.zoneMakeNamed(template.repeat.timezone ?? fallbackZone)
  if (Option.isNone(zone)) return undefined
  // Matched against wall-clock minutes written as UTC instants.
  const parsed = Cron.parse(template.repeat.cron, DateTime.zoneMakeOffset(0))
  if (!Result.isSuccess(parsed)) return undefined
  const t = minuteOf(at).getTime()
  const from = highWaterBefore(t, zone.value) + MINUTE_MS
  const shown = Math.max(0, (wallMinuteOf(t, zone.value) - from) / MINUTE_MS + 1)
  const due = Array.from({ length: shown }, (_, k) => from + k * MINUTE_MS).find((minute) =>
    Cron.match(parsed.success, new Date(minute))
  )
  return due === undefined ? undefined : new Date(due)
}
