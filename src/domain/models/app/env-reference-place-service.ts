/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A place in the configuration, read back from the words `sovrium validate`
 * and the Environment read give it (`Table 'orders' webhook 'relay' auth.token`,
 * see `envReferenceLocations`), and counted the way an operator reads them:
 * « 2 webhooks », « 1 automation, 1 connection ».
 *
 * A place is named by its innermost named entry — the webhook, not the table
 * holding it — since that is the thing that uses the value. The kind is the
 * entry's list key made singular, so it is English, as the place words are.
 */

/** One configuration place, by the kind and name of the entry it sits in. */
export interface ReferencePlace {
  /** The entry's kind in words, singular and lower case: `webhook`, `action template`. */
  readonly kind: string
  /** The entry's name as the configuration writes it. */
  readonly name: string
}

/** A named entry in place words: a word (the list key made singular) and a quoted name. */
const NAMED_ENTRY = /(?:^|\s)([A-Za-z][A-Za-z0-9]*) '([^']+)'/g

/** `actionTemplate` → `action template`, `Connection` → `connection`. */
const kindWords = (key: string): string => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

/**
 * The place a location names, or `undefined` when the text names no entry —
 * a top-level setting, or text that is not a place at all.
 */
export const readReferencePlace = (location: string): ReferencePlace | undefined => {
  const last = [...location.matchAll(NAMED_ENTRY)].at(-1)
  const [, key, name] = last ?? []
  if (key === undefined || name === undefined) return undefined
  return { kind: kindWords(key), name }
}

/** `webhook` → `webhooks`, `property` → `properties`, `bus` → `buses`. */
const plural = (noun: string): string => {
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/.test(noun)) return `${noun}es`
  return `${noun}s`
}

/** How many times each entry appears, entries in the order they first appear. */
const tally = (entries: readonly string[]): ReadonlyMap<string, number> =>
  entries.reduce<ReadonlyMap<string, number>>(
    (counts, entry) => new Map([...counts, [entry, (counts.get(entry) ?? 0) + 1]]),
    new Map()
  )

/**
 * How many places use a value, counted by kind in plain English nouns, kinds
 * in the order they first appear: « 2 webhooks », « 1 automation, 1 connection ».
 * `undefined` when the list is empty or any entry is not a place, so a reader
 * that cannot count every entry shows the entries themselves.
 */
export const countReferencePlaces = (locations: readonly string[]): string | undefined => {
  const places = locations.map(readReferencePlace)
  if (places.some((place) => place === undefined)) return undefined
  return countPlacesByKind(places.flatMap((place) => (place === undefined ? [] : [place.kind])))
}

/**
 * How many places there are of each kind, kinds in the order they first
 * appear: « 2 actions », « 1 automation, 1 connection ». Counted by `kind`,
 * the stable singular key; each count prints the noun `nounOf` gives that kind
 * (the Environment read's `noun`, in the reader's language and already
 * inflected), else the kind in English, made plural past one. `undefined` for
 * no place at all.
 */
export const countPlacesByKind = (
  kinds: readonly string[],
  nounOf?: (kind: string) => string | undefined
): string | undefined => {
  if (kinds.length === 0) return undefined
  return [...tally(kinds)]
    .map(([kind, count]) => {
      const noun = nounOf?.(kind) ?? (count === 1 ? kind : plural(kind))
      return `${String(count)} ${noun}`
    })
    .join(', ')
}
