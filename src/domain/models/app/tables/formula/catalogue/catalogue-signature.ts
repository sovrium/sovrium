/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shape of one catalogue entry's signature:
 * its spellings, its family, how many arguments it takes and of what type,
 * and what it answers. The reference implementation and the golden cases sit
 * beside it ({@link CatalogueImplementation}); the SQL each dialect lowers it
 * to lives in infrastructure.
 */

/** The value types of the language; `any` accepts every one. */
export type ValueType = 'number' | 'text' | 'boolean' | 'date' | 'datetime' | 'list' | 'any'

/** The ten families of the catalogue; the SQL spellings a formula uses today sit in them. */
export type CatalogueFamily =
  | 'logical'
  | 'type-checks'
  | 'text'
  | 'number'
  | 'date-and-time'
  | 'lists'
  | 'regular-expressions'
  | 'record-and-people'
  | 'attachments'
  | 'random'

/** How many arguments a call takes; `max` is `Infinity` for a variadic entry. */
export interface Arity {
  readonly min: number
  readonly max: number
}

export interface CatalogueSignature {
  /** The entry's own spelling, the one the catalogue writes first. */
  readonly name: string
  /** The other spellings of the same entry, in any tool's letter case. */
  readonly aliases: readonly string[]
  readonly family: CatalogueFamily
  readonly arity: Arity
  /** The type of each argument; the last one repeats for a variadic entry. */
  readonly params: readonly ValueType[]
  readonly result: ValueType
  /** Arguments after the first are expressions over `current` (a list function). */
  readonly listFunction?: boolean
  /** The arguments that are regular expression patterns (sentence S7), by position. */
  readonly patternArguments?: readonly number[]
  /** The argument that is a locale (sentence S8), by position. */
  readonly localeArgument?: number
  /** The argument that is an IANA time zone (sentence S8b), by position. */
  readonly zoneArgument?: number
  /** A spelling today's translator accepts; its meaning and its DDL stay. */
  readonly today?: boolean
  /** Runs on PostgreSQL only today; SQLite keeps today's refusal. */
  readonly postgresOnly?: boolean
}

/** `1`, `1 or 2`, `2 to 4`, `at least 1`: how sentence S2 reads an arity. */
export const arityText = ({ min, max }: Arity): string => {
  if (max === Number.POSITIVE_INFINITY) return `at least ${min}`
  if (min === max) return String(min)
  if (max === min + 1) return `${min} or ${max}`
  return `${min} to ${max}`
}

/** Whether `count` arguments fit `arity`. */
export const fitsArity = ({ min, max }: Arity, count: number): boolean =>
  count >= min && count <= max

/** The type an argument at `index` takes, the last parameter repeating. */
export const parameterType = (signature: CatalogueSignature, index: number): ValueType =>
  signature.params[Math.min(index, signature.params.length - 1)] ?? 'any'
