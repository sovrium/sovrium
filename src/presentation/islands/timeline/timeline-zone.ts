/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The calendar of the one zone a timeline is drawn in (`timeZone`, decided on
 * the server by `timelineTimeZone` and `knownTimeZone` in
 * `render/props/timeline-gantt-props.ts`): which calendar day an instant
 * falls on there, and the instant a calendar day begins there. A day is a
 * day number, days since 1970-01-01. `undefined` is the reader's own zone. In
 * the Gantt extras' chunk, with the summary and the milestones that read it,
 * beside the one fold of extents its planners share.
 */

const DAY = 86_400_000

/** The calendar fields of an instant in a zone, read once per call through one formatter. */
const partsReader = (zone: string | undefined) => {
  const format = new Intl.DateTimeFormat('en-US', {
    ...(zone === undefined ? {} : { timeZone: zone }),
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  })
  return (ms: number): Readonly<Record<string, number>> =>
    Object.fromEntries(
      format
        .formatToParts(ms)
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)])
    )
}

/** The calendar day each instant falls on in `zone`. */
export const zonedDayOf = (zone: string | undefined): ((ms: number) => number) => {
  if (zone === 'UTC') return (ms) => Math.floor(ms / DAY)
  const partsOf = partsReader(zone)
  return (ms) => {
    const parts = partsOf(ms)
    return Date.UTC(parts['year'] ?? 1970, (parts['month'] ?? 1) - 1, parts['day'] ?? 1) / DAY
  }
}

/** The instant each calendar day begins in `zone`: its midnight, after any change of offset. */
export const zonedDayStart = (zone: string | undefined): ((day: number) => number) => {
  if (zone === 'UTC') return (day) => day * DAY
  const partsOf = partsReader(zone)
  // How far the zone's wall clock runs ahead of UTC at an instant.
  const offsetAt = (ms: number): number => {
    const p = partsOf(ms)
    const wall = Date.UTC(
      p['year'] ?? 1970,
      (p['month'] ?? 1) - 1,
      p['day'] ?? 1,
      p['hour'] ?? 0,
      p['minute'] ?? 0,
      p['second'] ?? 0
    )
    return wall - Math.floor(ms / 1000) * 1000
  }
  return (day) => {
    const midnight = day * DAY
    // Twice: the first guess may sit across the day's change of offset.
    return midnight - offsetAt(midnight - offsetAt(midnight))
  }
}

/**
 * The least and greatest of `values`, folded one by one: spreading a long list
 * into `Math.min`/`Math.max` passes every value as an argument and throws past
 * the engine's argument limit. `Infinity`/`-Infinity` for no value.
 */
export const extentOf = (
  values: readonly number[]
): { readonly min: number; readonly max: number } =>
  values.reduce(
    (extent, value) => ({ min: Math.min(extent.min, value), max: Math.max(extent.max, value) }),
    { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY }
  )
