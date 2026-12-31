/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many whole numbers several JSON values leave out together, whether each
 * came as a text still to be parsed or as the structure one parsed to.
 *
 * The rule is {@link createLeftOutNumbersCounter}'s: for each object, the whole
 * numbers missing below its highest whole-number key, looking only at keys
 * under 1,000. A text is counted over its bytes, before anything parses it; a
 * structure over its own keys, the strings it holds left alone. One count runs
 * over every value taken, so ten values each under the limit can pass it.
 *
 * No recursion: a structure is walked one depth at a time, and an object met
 * twice is counted once, so one that holds itself ends too.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements -- a count that goes on over every value of a write, its state in one call's closure */

import { createLeftOutNumbersCounter, LEFT_OUT_NUMBERS_LIMIT } from './json-left-out-numbers'

/** A whole number under a thousand, as an object's key spells it. */
const COUNTED_KEY = /^(?:0|[1-9]\d{0,2})$/

const isNested = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)

/** What one object leaves out below its highest whole-number key; a list leaves out nothing. */
const leftOutByObject = (held: Readonly<Record<string, unknown>>): number => {
  if (Array.isArray(held)) return 0
  // JSON writes no key whose value is undefined.
  const keys = Object.keys(held).filter((key) => COUNTED_KEY.test(key) && held[key] !== undefined)
  // An object lists its whole-number keys first, in ascending order.
  return keys.length === 0 ? 0 : Number(keys.at(-1)) + 1 - keys.length
}

/** How many whole numbers the objects of one structure leave out; the walk stops once past `limit`. */
const leftOutByStructure = (structure: unknown, limit: number): number => {
  const met = new Set<object>()
  let leftOut = 0
  let level = [structure].filter(isNested)
  while (level.length > 0 && leftOut <= limit) {
    const fresh = level.filter((held) => !met.has(held) && met.add(held))
    leftOut += fresh.reduce((sum, held) => sum + leftOutByObject(held), 0)
    level = fresh.flatMap((held) => Object.values(held).filter(isNested))
  }
  return leftOut
}

/** One count over several values. */
export interface ValuesLeftOutCount {
  /** Count a JSON text: whether the values taken so far leave out more than the limit. */
  readonly takeText: (text: string) => boolean
  /** Count a structure: whether the values taken so far leave out more than the limit. */
  readonly takeStructure: (structure: unknown) => boolean
}

/** A count at nothing. */
export const createValuesLeftOutCount = (
  limit: number = LEFT_OUT_NUMBERS_LIMIT
): ValuesLeftOutCount => {
  let leftOut = 0
  return {
    takeText: (text) => {
      // A text with no brace opens no object.
      if (leftOut <= limit && text.includes('{')) {
        const counter = createLeftOutNumbersCounter(limit - leftOut)
        counter.takeText(text)
        leftOut += counter.leftOut()
      }
      return leftOut > limit
    },
    takeStructure: (structure) => {
      if (leftOut <= limit) leftOut += leftOutByStructure(structure, limit - leftOut)
      return leftOut > limit
    },
  }
}
