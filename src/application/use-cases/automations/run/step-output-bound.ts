/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bound on what one step keeps (`SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`).
 *
 * A step's output is measured as the UTF-8 length of its JSON text, when its
 * handler returns, at every depth: a top-level step, an action a loop or a
 * path body runs, a call a script makes through `context.actions`. Past the
 * bound the step FAILS, naming itself, the size, the bound and the variable,
 * and its output is dropped there, so no later step reads it and nothing
 * stores it; `continueOnError` and `continueOnItemError` treat it as any
 * failure. It is never cut down with a marker instead: a later step would read
 * a value the history does not show.
 *
 * A loop is measured as its `results` grow (`loop.ts`), so the iteration that
 * passes the bound stops it before the next one runs.
 *
 * Cost: one `JSON.stringify` per measured value. Each measured object's size
 * is remembered (a `WeakMap`, so nothing is held past the value itself), and a
 * value whose children were measured already is measured from their sizes:
 * a loop's `results` array is sized as it grows, item by item, and the loop's
 * whole output, its last iteration's item and the step that produced that item
 * are each serialised once, never again by the loop.
 */

import { stepOutputBoundError } from '@/domain/models/process-env/automation-run-ceilings'
import type { ActionOutcome } from '../action-handlers/shared'

/** The JSON size of every object measured so far, while it lives. */
const measured = new WeakMap<object, number>()

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** The UTF-8 length of a JSON text. */
const utf8Length = (text: string | undefined): number =>
  text === undefined ? 0 : Buffer.byteLength(text, 'utf8')

/**
 * Serialise `value` with every child already measured written as `0`, a
 * one-byte stand-in at the child's place: answers the text's length and what
 * the stand-ins replace.
 */
const measureFromChildren = (value: object): number | undefined => {
  const entries = Array.isArray(value)
    ? (value as readonly unknown[]).map((child, index) => [index, child] as const)
    : Object.entries(value)
  const known = entries.filter(([, child]) => isObject(child) && measured.has(child))
  if (known.length === 0) return undefined
  const replaced = new Set(known.map(([key]) => key))
  const standIn = Array.isArray(value)
    ? (value as readonly unknown[]).map((child, index) => (replaced.has(index) ? 0 : child))
    : Object.fromEntries(entries.map(([key, child]) => [key, replaced.has(key) ? 0 : child]))
  const saved = known.reduce((sum, [, child]) => sum + (measured.get(child as object) ?? 0) - 1, 0)
  return utf8Length(JSON.stringify(standIn)) + saved
}

/**
 * The UTF-8 length of `value` written out as JSON: remembered for an object
 * measured before, built from its children's sizes when they were, else
 * serialised once. `undefined` (nothing to write) measures 0.
 */
export const jsonByteLength = (value: unknown): number => {
  if (!isObject(value)) return utf8Length(JSON.stringify(value))
  const known = measured.get(value)
  if (known !== undefined) return known
  // `toJSON` decides its own text: measured whole, never from its fields.
  const fromChildren = 'toJSON' in value ? undefined : measureFromChildren(value)
  const bytes = fromChildren ?? utf8Length(JSON.stringify(value))
  // eslint-disable-next-line functional/no-expression-statements -- the memo IS the mutation
  measured.set(value, bytes)
  return bytes
}

/**
 * The JSON size of `next`, an array equal to `prior` with one item appended:
 * the prior size plus the item's and a comma, remembered for `next`.
 */
const appendedJsonBytes = (prior: readonly unknown[], next: readonly unknown[]): number => {
  const item = next.at(-1)
  // An array writes `undefined` as `null`.
  const itemBytes = item === undefined ? 4 : jsonByteLength(item)
  const bytes = jsonByteLength(prior) + itemBytes + (prior.length === 0 ? 0 : 1)
  // eslint-disable-next-line functional/no-expression-statements -- the memo IS the mutation
  measured.set(next, bytes)
  return bytes
}

/**
 * The JSON size of `value`, which holds `next`: `prior` with at most one item
 * appended. A loop's `results` are sized this way as they grow, from the prior
 * size and the new item's, never serialised again whole.
 */
export const jsonByteLengthAfterAppend = (
  value: unknown,
  prior: readonly unknown[],
  next: readonly unknown[]
): number => {
  const appended = next === prior ? undefined : appendedJsonBytes(prior, next)
  return value === next && appended !== undefined ? appended : jsonByteLength(value)
}

/**
 * The outcome of a step that has returned: unchanged when its output is within
 * `bound`, else the step's failure naming it, the size, the bound and the
 * variable, with its output dropped (and any pause or park it asked for, since
 * a failed step resumes nothing).
 */
export const withinOutputBound = (
  bound: number,
  stepName: string,
  outcome: ActionOutcome
): ActionOutcome => {
  if (outcome.output === undefined) return outcome
  const bytes = jsonByteLength(outcome.output)
  if (bytes <= bound) return outcome
  const { output: _dropped, pause: _pause, park: _park, ...rest } = outcome
  return { ...rest, status: 'failure', error: stepOutputBoundError(stepName, bytes, bound) }
}
