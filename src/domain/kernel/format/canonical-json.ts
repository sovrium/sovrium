/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One stable spelling of a JSON value, so that two parties hashing the same
 * value hash the same bytes.
 *
 * The rules follow the JSON Canonicalization Scheme (RFC 8785) for the values
 * a document of ours holds: no whitespace, object members sorted by key in
 * UTF-16 code-unit order, strings and numbers spelled as `JSON.stringify`
 * spells them (ECMAScript's own number serialisation, which is the one the
 * RFC adopts). An object member whose value is `undefined` is left out, as
 * `JSON.stringify` leaves it out, so an optional field that is absent and one
 * that was never declared spell the same.
 *
 * Pure: no clock, no randomness, no I/O.
 */

/** A value canonical JSON spells: what `JSON.parse` can produce. */
export type CanonicalJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalJsonValue[]
  | { readonly [key: string]: CanonicalJsonValue | undefined }

/** Keys in UTF-16 code-unit order: the comparison `<` makes on strings. */
const byCodeUnits = (left: string, right: string): number => {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
 * The canonical spelling of `value`. A non-finite number spells `null`, as in
 * `JSON.stringify`.
 *
 * It takes any value, so a caller holding an `unknown` (a decoded config, a
 * session state) needs no cast. A value JSON cannot spell is spelled as
 * `JSON.stringify` spells it inside an array: `undefined`, a function or a
 * symbol spell `null`, at the top as in an array (an object member holding one
 * is left out, as above). An object that is not a plain one (a `Date`, a `Map`)
 * spells its own enumerable members, so a `Date` spells `{}`.
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) {
    const items = value as readonly unknown[]
    return `[${items.map(canonicalJson).join(',')}]`
  }
  const record = value as { readonly [key: string]: unknown }
  const members = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .toSorted(byCodeUnits)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
  return `{${members.join(',')}}`
}

/** The UTF-8 bytes of the canonical spelling of `value`: what a hash is taken over. */
export const canonicalJsonBytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(canonicalJson(value))
