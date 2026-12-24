/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `datetime` column read as a wall-clock reading in its declared `timeZone`,
 * and written back as an ISO instant.
 *
 * Shared by the data table's cell editor, the form's control and the route a
 * form posts to without a script, so the surfaces that edit the same column
 * cannot disagree about which instant a reading means. The zone is the column's `timeZone` (capital Z) — the same
 * spelling the read-only formatter reads.
 */

/** The zone used when the field declares none: the reader's own. */
export const LOCAL_ZONE = 'local'

/**
 * Format an instant as the `YYYY-MM-DDTHH:mm` a `datetime-local` input holds,
 * with the wall-clock reading taken in `zone`.
 *
 * `Intl` is what does the zone arithmetic. Hand-rolling an offset would be
 * wrong twice a year for every zone that observes DST.
 */
export function toLocalInputValue(value: unknown, zone: string): string {
  if (value === null || value === undefined || value === '') return ''
  const instant = new Date(String(value))
  if (Number.isNaN(instant.getTime())) return ''

  const parts = new Intl.DateTimeFormat('en-CA', {
    ...(zone !== LOCAL_ZONE && { timeZone: zone }),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(instant)

  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? ''
  // `hour12: false` can render midnight as `24` in some ICU builds.
  const hour = part('hour') === '24' ? '00' : part('hour')
  return `${part('year')}-${part('month')}-${part('day')}T${hour}:${part('minute')}`
}

const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

/** How far `zone`'s wall clock runs ahead of UTC at `instantMs`, to the minute. */
const offsetAt = (instantMs: number, zone: string): number => {
  const wall = new Date(toLocalInputValue(new Date(instantMs).toISOString(), zone) + 'Z')
  return Math.round((wall.getTime() - instantMs) / MINUTE_MS) * MINUTE_MS
}

/**
 * Read a `datetime-local` wall-clock reading back as an instant in `zone`.
 *
 * The reading is tried at the offset in force a day before and a day after it:
 * the inverse of {@link toLocalInputValue}, right on both sides of a clock
 * change. A reading the change repeats is the earlier of its two instants; a
 * reading it skips is taken at the offset before the change, so it moves
 * forward by the skipped hour.
 */
export function fromLocalInputValue(local: string, zone: string): string | undefined {
  if (local.trim() === '') return undefined
  const naive = new Date(`${local}Z`)
  if (Number.isNaN(naive.getTime())) return undefined
  if (zone === LOCAL_ZONE) {
    const asLocal = new Date(local)
    return Number.isNaN(asLocal.getTime()) ? undefined : asLocal.toISOString()
  }
  const naiveMs = naive.getTime()
  const before = naiveMs - offsetAt(naiveMs - DAY_MS, zone)
  const after = naiveMs - offsetAt(naiveMs + DAY_MS, zone)
  const reading = toLocalInputValue(naive.toISOString(), 'UTC')
  const readsBack = (ms: number): boolean =>
    toLocalInputValue(new Date(ms).toISOString(), zone) === reading
  const valid = [before, after].filter(readsBack)
  return new Date(valid.length === 0 ? before : Math.min(...valid)).toISOString()
}
