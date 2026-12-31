/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values the history of a run replaced with `***`: where each stood.
 *
 * What a run keeps of a step is a masked copy of what it answered. Which of
 * its `***` the engine put there is recorded beside the copy, as the PLACE of
 * each replaced value, and never guessed from the three stars: a name or a
 * password that contains them is a value like any other.
 *
 * A place is a JSON pointer (`/rows/0/code`), the empty one being the whole.
 * Where a run goes on, the real value goes back to its place. Where no copy of
 * it was kept, {@link UNKEPT_VALUE} stands there in memory: a mark no text an
 * app holds can equal, so that a step which would read it is stopped
 * (`readsUnkeptValue`) instead of sending three stars.
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { isPlainObject } from '@/domain/kernel/config-parsing/plain-object'

/** What the history shows in place of a value it replaced. */
export const REPLACED_MARK = '***'

/**
 * Stands, in memory only, for a replaced value nothing kept. Drawn once per
 * process: it is never stored, and every text shown or recorded reads `***`
 * in its place ({@link withoutUnkeptMarks}).
 */
export const UNKEPT_VALUE = `unkept:${crypto.randomUUID()}`

/** The values the history replaced in one value, by the place each stood at. */
export type ReplacedValues = ReadonlyMap<string, unknown>

const childPlace = (place: string, key: string | number): string =>
  `${place}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`

const keysOf = (place: string): readonly string[] =>
  place === ''
    ? []
    : place
        .slice(1)
        .split('/')
        .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))

/** The entries of a list or a plain object; none for any other value. */
const childrenOf = (value: unknown): readonly (readonly [string | number, unknown])[] => {
  if (Array.isArray(value)) return value.map((item: unknown, index) => [index, item] as const)
  return isPlainObject(value) ? Object.entries(value) : []
}

const childAt = (value: unknown, key: string | number): unknown => {
  if (Array.isArray(value)) return (value as readonly unknown[])[Number(key)]
  return isPlainObject(value) && Object.hasOwn(value, key) ? value[key] : undefined
}

/** The places where `shown` holds a text that contains `***`, whoever wrote it. */
export const starredPlaces = (shown: unknown, place = ''): readonly string[] =>
  typeof shown === 'string'
    ? shown.includes(REPLACED_MARK)
      ? [place]
      : []
    : childrenOf(shown).flatMap(([key, item]) => starredPlaces(item, childPlace(place, key)))

/**
 * What masking replaced between `live`, a value as the run holds it, and
 * `shown`, its masked copy: each place whose text now reads `***`, with the
 * real value. A text that reads the same in both was left as it is.
 */
export const replacedBetween = (live: unknown, shown: unknown): ReplacedValues => {
  const entriesAt = (
    held: unknown,
    copy: unknown,
    place: string
  ): readonly (readonly [string, unknown])[] => {
    if (typeof copy === 'string') {
      return copy.includes(REPLACED_MARK) && copy !== held ? [[place, held]] : []
    }
    return childrenOf(copy).flatMap(([key, item]) =>
      entriesAt(childAt(held, key), item, childPlace(place, key))
    )
  }
  return new Map(entriesAt(live, shown, ''))
}

/** `value` with `held` standing at the end of `keys`; untouched where the way there is gone. */
const putAt = (value: unknown, keys: readonly string[], held: unknown): unknown => {
  const [key, ...rest] = keys
  if (key === undefined) return held
  if (Array.isArray(value)) {
    const at = Number(key)
    return value.map((item: unknown, index) => (index === at ? putAt(item, rest, held) : item))
  }
  if (!isPlainObject(value) || !Object.hasOwn(value, key)) return value
  return { ...value, [key]: putAt(value[key], rest, held) }
}

/** `shown` with each value of `replaced` back at its place. */
export const withReplacedValues = (shown: unknown, replaced: ReplacedValues): unknown =>
  [...replaced].reduce<unknown>((value, [place, held]) => putAt(value, keysOf(place), held), shown)

/**
 * The values replaced in a stored copy: at each place the engine recorded, or,
 * for a copy an earlier version stored without its places (`places` absent), at
 * each text that contains `***`. A value `kept` holds is the real one; any
 * other is {@link UNKEPT_VALUE}.
 */
export const replacedInStored = (
  shown: unknown,
  places: readonly string[] | undefined,
  kept: ReplacedValues = new Map()
): ReplacedValues =>
  new Map(
    (places ?? starredPlaces(shown)).map((place) => [
      place,
      kept.has(place) ? kept.get(place) : UNKEPT_VALUE,
    ])
  )

/**
 * `shown`, the masked copy of `live`, for a run to go on from: in each text masking
 * changed, the mark stands where `***` does. The sentence around it is kept, so
 * that text is shown and recorded as it was, and a step that would read it is stopped.
 */
export const withReplacedMarked = <T>(live: unknown, shown: T): T => {
  const places = [...replacedBetween(live, shown).keys()]
  const marked = places.map((place) => {
    const text = keysOf(place).reduce<unknown>(childAt, shown)
    return [place, String(text).replaceAll(REPLACED_MARK, UNKEPT_VALUE)] as const
  })
  return withReplacedValues(shown, new Map(marked)) as T
}

/** Whether `value` holds, at any depth, a replaced value nothing kept. */
export const holdsUnkeptValue = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.includes(UNKEPT_VALUE)
    : childrenOf(value).some(([, item]) => holdsUnkeptValue(item))

/** `value` as it may be shown or stored: `***` where a value nothing kept stands. */
export const withoutUnkeptMarks = <T>(value: T): T =>
  holdsUnkeptValue(value)
    ? (mapStringsDeep(value, (text) => text.replaceAll(UNKEPT_VALUE, REPLACED_MARK)) as T)
    : value

/**
 * `value` with every place a value nothing kept stands at made to call
 * `onRead` when it is read; everything else is the same object. A text that
 * merely quotes the mark counts as the mark.
 */
export const watchingUnkeptValues = (value: unknown, onRead: () => void): unknown => {
  if (!holdsUnkeptValue(value) || typeof value === 'string') return value
  const watched = Object.fromEntries(
    childrenOf(value).map(([key, item]) => [
      key,
      typeof item === 'string' && item.includes(UNKEPT_VALUE)
        ? {
            enumerable: true,
            get: () => {
              onRead()
              return item
            },
          }
        : { enumerable: true, value: watchingUnkeptValues(item, onRead) },
    ])
  )
  return Array.isArray(value)
    ? Object.defineProperties([], watched)
    : Object.create(Object.prototype, watched)
}
