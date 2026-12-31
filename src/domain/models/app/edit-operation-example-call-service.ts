/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The example call a refusal of the arguments shows, made of the names the call
 * sent: every key the operation takes, at the level it takes it, with the value
 * sent (a word outside its closed list left out; an object sent where a name
 * goes read as its name, its keys the operation takes moved where it takes
 * them), and only the keys still missing filled from the operation's own
 * example on the app's names. A key naming a new thing is filled only when
 * the call named it and a whole call needs it. The example shown is always a
 * whole call the operation accepts: a candidate that does not decode falls
 * back, one sent value at a time, to the app's own names. A schedule that
 * cannot be read gives way to the nearest one that can. A call already whole was
 * refused for a value: an example would repeat it, so none is shown. A long value is
 * never echoed, and an example that would still be long is the operation's
 * own, so the reason beside it always fits in the answer. Pure.
 */

import { nearestSchedule } from './automations/trigger/schedule-phrase-service'
import type { ArgumentLevel } from './edit-operation-argument-repair-service'

type ArgumentObject = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is ArgumentObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value as the examples are written: JSON with a space after each colon and comma. */
export const spacedJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(spacedJson).join(', ')}]`
  if (isRecord(value))
    return `{${Object.entries(value)
      .map(([key, inner]) => `${JSON.stringify(key)}: ${spacedJson(inner)}`)
      .join(', ')}}`
  return JSON.stringify(value) ?? 'null'
}

/** The longest value an example echoes, in bytes: a longer one is the example's own. */
export const MAX_ECHOED_VALUE_BYTES = 60

/** The longest example keeping the call, in bytes: past it, the operation's own example is shown. */
export const MAX_EXAMPLE_BYTES = 240

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

/**
 * What an example keeps of one value sent: nothing when it is empty, a word
 * outside its list, or a text longer than an example echoes.
 */
const keptValue = (
  key: string,
  value: unknown,
  wordsOf: (key: string) => readonly string[] | undefined
): unknown => {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'string') {
    const words = wordsOf(key)
    if (value.trim() === '' || (words !== undefined && !words.includes(value))) return undefined
    if (bytesOf(value) > MAX_ECHOED_VALUE_BYTES) return undefined
  }
  return value
}

/** The name an object sent for `key` holds: its own `key`, or its `name`. */
const nameIn = (key: string, value: ArgumentObject): unknown =>
  typeof value[key] === 'string' ? value[key] : value['name']

/**
 * `object` with each object sent where a name goes read as that name, and the
 * keys inside it that the level takes moved up beside it, unless sent there.
 */
const flattened = (
  keys: readonly string[],
  via: string | undefined,
  object: ArgumentObject
): ArgumentObject => {
  const lifted = Object.values(object)
    .filter(isRecord)
    .flatMap((inner) =>
      Object.entries(inner).filter(([key]) => keys.includes(key) && !(key in object))
    )
  const named = Object.entries(object).map(([key, value]) =>
    key !== via && isRecord(value) ? [key, nameIn(key, value)] : [key, value]
  )
  return { ...Object.fromEntries(lifted), ...Object.fromEntries(named) }
}

/**
 * `object` kept to the keys its level takes, a list reaching the next level
 * kept the same way; `flat` reads an object sent where a name goes as its name.
 */
const keptAt = (
  levels: readonly ArgumentLevel[],
  at: number,
  sent: ArgumentObject,
  how: { readonly wordsOf: (key: string) => readonly string[] | undefined; readonly flat: boolean }
): ArgumentObject => {
  const next = levels[at + 1]
  const object = how.flat ? flattened(levels[at]?.keys ?? [], next?.via, sent) : sent
  return Object.fromEntries(
    (levels[at]?.keys ?? []).flatMap((key) => {
      const value = object[key]
      if (next !== undefined && next.via === key && Array.isArray(value)) {
        const items = value
          .filter(isRecord)
          .map((item) => keptAt(levels, at + 1, item, how))
          .filter((item) => Object.keys(item).length > 0)
        return items.length === 0 ? [] : [[key, items]]
      }
      const kept = keptValue(key, value, how.wordsOf)
      return kept === undefined ? [] : [[key, kept]]
    })
  )
}

/** What the example call of an operation is made from. */
export interface ExampleFromCall {
  /** The operation's levels of arguments, the top first. */
  readonly levels: readonly ArgumentLevel[]
  /** The operation's own example on the app's names, as JSON text. */
  readonly example: string
  /** The top keys naming a new thing, filled only when the call named it. */
  readonly fresh: readonly string[]
  /** The closed list of words a key takes, when it has one. */
  readonly wordsOf: (key: string) => readonly string[] | undefined
  /** Whether a candidate is a whole call the operation accepts, as it would be sent back. */
  readonly fits: (candidate: ArgumentObject) => boolean
}

/** `kept` with the keys it lacks filled from `example`, a new thing's only when `fresh` is filled too, in the example's order. */
const filledFrom = (
  example: ArgumentObject,
  kept: ArgumentObject,
  fresh: readonly string[]
): ArgumentObject => {
  const filled = Object.entries(example).filter(([key]) => !(key in kept) && !fresh.includes(key))
  const order = Object.keys(example)
  const rank = (key: string): number => (order.includes(key) ? order.indexOf(key) : order.length)
  return Object.fromEntries(
    [...Object.entries(kept), ...filled].toSorted(([a], [b]) => rank(a) - rank(b))
  )
}

/** `object` without `key`. */
const without = (object: ArgumentObject, key: string): ArgumentObject =>
  Object.fromEntries(Object.entries(object).filter(([each]) => each !== key))

/** `sent` with a schedule the operation takes in place of one it cannot read. */
const withReadSchedule = (sent: ArgumentObject): ArgumentObject => {
  const key = sent['setting'] === 'schedule' ? 'value' : 'schedule'
  const said = sent[key]
  return typeof said === 'string' ? { ...sent, [key]: nearestSchedule(said) } : sent
}

/**
 * Whether an example would only repeat the value `given` was refused for: it is
 * a whole call as sent, and holds no schedule to read better. An operation that
 * takes an empty call never says what a call lacks, so its example still does.
 */
export const wouldRepeatRefusal = (given: unknown, fits: ExampleFromCall['fits']): boolean =>
  isRecord(given) &&
  fits(given) &&
  !fits({}) &&
  spacedJson(withReadSchedule(given)) === spacedJson(given)

/**
 * The whole call keeping the names `given` holds, the rest filled from the
 * operation's example: the first candidate the operation accepts, from the
 * values as sent, to objects read as names, to a new thing's keys filled, to
 * one sent value at a time given back to the example. `undefined` when the
 * call sent nothing the operation takes, or nothing kept fits, which the
 * operation's own example answers.
 */
export const exampleKeepingCall = (from: ExampleFromCall, given: unknown): string | undefined => {
  if (!isRecord(given)) return undefined
  const sent = withReadSchedule(given)
  const asSent = keptAt(from.levels, 0, sent, { wordsOf: from.wordsOf, flat: false })
  if (Object.keys(asSent).length === 0) return undefined
  const flat = keptAt(from.levels, 0, sent, { wordsOf: from.wordsOf, flat: true })
  const parsed: unknown = JSON.parse(from.example)
  const example = isRecord(parsed) ? parsed : {}
  const candidates = [
    filledFrom(example, asSent, from.fresh),
    filledFrom(example, flat, from.fresh),
    filledFrom(example, flat, []),
    ...Object.keys(flat).map((key) => filledFrom(example, without(flat, key), [])),
  ]
  const fit = candidates.find(from.fits)
  const shown = fit === undefined ? undefined : spacedJson(fit)
  return shown === undefined || bytesOf(shown) > MAX_EXAMPLE_BYTES ? undefined : shown
}
