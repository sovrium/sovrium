/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The time zones an iCalendar feed names, recognised and read: whether a
 * name is a zone, and its offset from UTC at an instant (`icalendar-reader.ts`
 * reads every local time of a feed through these).
 *
 * A name is a zone when the runtime lists it (`Intl.supportedValuesOf`), read
 * once per process. Only zones are remembered: one offset formatter per
 * canonical zone, a set the IANA database bounds. A name the list does not
 * hold (an alias such as `US/Eastern` or `Asia/Calcutta`) is probed once, only
 * when it is shaped like a zone name; an accepted one resolves to its
 * canonical zone and is remembered in a second map of at most
 * {@link MAX_KEPT_ALIASES} names. A rejected name is remembered for the read
 * that met it only ({@link ZoneReading}), never process-wide, so a feed of
 * names that are not zones can never fill a memo or switch it off.
 */

/** The most aliases one process remembers; past them an alias is probed again for each read. */
const MAX_KEPT_ALIASES = 256

/** A name worth probing: at most 64 characters of letters, digits, `/`, `_`, `+` and `-`. */
const ZONE_NAME_SHAPE = /^[A-Za-z0-9/_+-]{1,64}$/

/** The zones the runtime lists, read once. */
const LISTED_ZONES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('timeZone'))

/** One offset formatter per canonical zone. */
const ZONE_FORMATTERS = new Map<string, Intl.DateTimeFormat>()

/** Accepted aliases, each with its canonical zone. */
const ZONE_ALIASES = new Map<string, string>()

/** What one read remembers of the names it met, and what it reports. */
export interface ZoneReading {
  /** The names this read probed and rejected. */
  readonly rejected: Set<string>
  /** Told of each offset formatter built, for the tests that bound them. */
  readonly onFormatterBuilt?: ((zone: string) => void) | undefined
}

/** A fresh reading: nothing rejected yet. */
export const zoneReading = (onFormatterBuilt?: (zone: string) => void): ZoneReading => ({
  rejected: new Set(),
  onFormatterBuilt,
})

/** The canonical zone a name the runtime does not list stands for, by one probe; none when it is not one. */
const probedZone = (name: string): string | undefined => {
  try {
    const zone = new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone
    return zone === '' ? undefined : zone
  } catch {
    return undefined
  }
}

/** The canonical zone `name` stands for, or `undefined` when it is not a zone. */
export const canonicalZoneOf = (
  name: string,
  reading: ZoneReading = zoneReading()
): string | undefined => {
  if (LISTED_ZONES.has(name)) return name
  const alias = ZONE_ALIASES.get(name)
  if (alias !== undefined) return alias
  if (reading.rejected.has(name) || !ZONE_NAME_SHAPE.test(name)) return undefined
  const zone = probedZone(name)
  if (zone === undefined) {
    // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- the read's own memory of a rejected name, gone with the read
    reading.rejected.add(name)
    return undefined
  }
  // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- the alias memo IS the state this cache holds, bounded by MAX_KEPT_ALIASES
  if (ZONE_ALIASES.size < MAX_KEPT_ALIASES) ZONE_ALIASES.set(name, zone)
  return zone
}

/** Whether `name` is a time zone. */
export const isKnownZone = (name: string, reading: ZoneReading = zoneReading()): boolean =>
  canonicalZoneOf(name, reading) !== undefined

/** The formatter that reads a canonical zone's wall clock, built once per process. */
const formatterOf = (zone: string, reading: ZoneReading): Intl.DateTimeFormat => {
  const kept = ZONE_FORMATTERS.get(zone)
  if (kept !== undefined) return kept
  const built = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  // eslint-disable-next-line functional/no-expression-statements -- a test's own counter, absent in production
  reading.onFormatterBuilt?.(zone)
  // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- the memo write IS the state this cache holds; a formatter is a pure function of its zone
  ZONE_FORMATTERS.set(zone, built)
  return built
}

/** The offset of `zone` from UTC at `epochMs`, in milliseconds; a name that is not a zone reads as UTC. */
export const zoneOffsetMs = (
  epochMs: number,
  zone: string,
  reading: ZoneReading = zoneReading()
): number => {
  const canonical = canonicalZoneOf(zone, reading)
  if (canonical === undefined) return 0
  const parts = formatterOf(canonical, reading).formatToParts(epochMs)
  const read = (type: string): number => Number(parts.find((part) => part.type === type)?.value)
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second')
  )
  return asUtc - Math.floor(epochMs / 1000) * 1000
}

/** The instant a wall-clock time names in `zone`. */
export const wallClockToEpoch = (
  wallUtcMs: number,
  zone: string,
  reading: ZoneReading = zoneReading()
): number => {
  const first = wallUtcMs - zoneOffsetMs(wallUtcMs, zone, reading)
  return wallUtcMs - zoneOffsetMs(first, zone, reading)
}

/** The day (`YYYY-MM-DD`) an instant falls on at the wall clock of `zone`; a name that is not a zone reads as UTC. */
export const dayInZone = (epochMs: number, zone: string): string =>
  new Date(epochMs + zoneOffsetMs(epochMs, zone)).toISOString().slice(0, 10)
