/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LIST_FILTER_MAX_VALUE_LENGTH } from '@/domain/models/api/tables/list-parameter-bounds'
import type { ReadModelParam } from './read-model'

/**
 * The params a caller gave a read model, checked against what it declares: a
 * value of the declared type for each param given, every required one given,
 * and no param it does not take. Each value comes back typed, to be bound as a
 * value by the query, never spliced into one.
 *
 * The API's own words (`limit`, `offset`, `sort`) are not params and are never
 * judged here.
 */

/** A param value, as the query binds it. */
export type ReadModelParamValue = string | number | boolean

/** The params once checked: each given or defaulted one, by name. */
export interface CheckedReadModelParams {
  readonly values: ReadonlyMap<string, ReadModelParamValue>
}

/** The refusal of one param: its name, and what is wrong with it in a sentence naming it. */
export interface ReadModelParamRefusal {
  readonly param: string
  readonly error: string
}

const RESERVED: ReadonlySet<string> = new Set(['limit', 'offset', 'sort'])

const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/
const RECORD_ID =
  /^(?:[1-9]\d{0,15}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i

/** What each type expects, in the words a refusal uses. */
const EXPECTED: Readonly<Record<ReadModelParam['type'], string>> = {
  text: `text of at most ${String(LIST_FILTER_MAX_VALUE_LENGTH)} characters`,
  number: 'a number, such as 42',
  date: 'a date, such as 2026-01-31',
  boolean: 'true or false',
  id: 'a record id, such as 12',
}

/** How each type reads a raw value: the value, or `undefined` when it is not one. */
const READERS: Readonly<
  Record<ReadModelParam['type'], (raw: string) => ReadModelParamValue | undefined>
> = {
  // A compared value, held to the length a list's filter compares.
  text: (raw) => (raw.length <= LIST_FILTER_MAX_VALUE_LENGTH ? raw : undefined),
  // A number the engines cannot hold exactly (1e400 is Infinity) is not one.
  number: (raw) => {
    const value = NUMBER.test(raw.trim()) ? Number(raw) : Number.NaN
    return Number.isFinite(value) ? value : undefined
  },
  boolean: (raw) => (raw === 'true' ? true : raw === 'false' ? false : undefined),
  date: (raw) => (ISO_DATE.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : undefined),
  id: (raw) => {
    if (!RECORD_ID.test(raw)) return undefined
    if (!/^\d+$/.test(raw)) return raw
    // A key past 2^53 would be compared as a neighbouring number: refused, never rounded.
    return Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined
  },
}

/** `raw` read as a value of `type`, or `undefined` when it is not one. */
const typed = (type: ReadModelParam['type'], raw: string): ReadModelParamValue | undefined =>
  READERS[type](raw)

const refuse = (param: string, error: string): ReadModelParamRefusal => ({ param, error })

/** The first refusal of the param names: one it does not take, or a required one missing. */
const nameRefusal = (
  params: readonly ReadModelParam[],
  query: Readonly<Record<string, string>>
): ReadModelParamRefusal | undefined => {
  const known = new Set(params.map((param) => param.name))
  const undeclared = Object.keys(query).find((name) => !RESERVED.has(name) && !known.has(name))
  if (undeclared !== undefined) {
    return refuse(undeclared, `This read model takes no param "${undeclared}"`)
  }
  const missing = params.find((param) => param.required === true && query[param.name] === undefined)
  return missing === undefined
    ? undefined
    : refuse(missing.name, `The param "${missing.name}" is required`)
}

/** One param's value: given and typed, defaulted, absent, or refused for its type. */
const valueOf = (
  param: ReadModelParam,
  query: Readonly<Record<string, string>>
): ReadModelParamValue | undefined | ReadModelParamRefusal => {
  const raw = query[param.name]
  if (raw === undefined) return param.default
  return (
    typed(param.type, raw) ??
    refuse(param.name, `The param "${param.name}" must be ${EXPECTED[param.type]}`)
  )
}

/**
 * Check the query a read model was asked with. The first refusal wins, in
 * this order: a param it does not take, a required param missing, a value of
 * the wrong type.
 */
export const checkReadModelParams = (
  declared: readonly ReadModelParam[] | undefined,
  query: Readonly<Record<string, string>>
): CheckedReadModelParams | ReadModelParamRefusal => {
  const params = declared ?? []
  const refused = nameRefusal(params, query)
  if (refused !== undefined) return refused
  const checked = params.map((param) => [param.name, valueOf(param, query)] as const)
  const wrong = checked.find(([, value]) => typeof value === 'object')
  if (wrong !== undefined) return wrong[1] as ReadModelParamRefusal
  return {
    values: new Map(
      checked.flatMap(([name, value]) =>
        value === undefined || typeof value === 'object' ? [] : [[name, value] as const]
      )
    ),
  }
}

/** Whether a check refused the params. */
export const isParamRefusal = (
  checked: CheckedReadModelParams | ReadModelParamRefusal
): checked is ReadModelParamRefusal => 'param' in checked
