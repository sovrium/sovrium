/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  csvReadOptions,
  parseCsvText,
} from '@/domain/models/app/automations/actions/data/csv-service'
import {
  DEFAULT_SPLIT_OUT_MAX_ITEMS,
  MAX_SPLIT_OUT_MAX_ITEMS,
  splitOutItems,
  zipLineItems,
  type SplitOutOptions,
} from '@/domain/models/app/automations/actions/data/list-service'
import { resolveAutomationMaxStepOutputBytes } from '@/domain/models/process-env/automation-run-ceilings'
import { asArray, authoredActionProps, resolveOwnProp } from './run-context-resolution'
import { runEnvOf } from './shared'
import type { ActionHandler, ActionOutcome } from './shared'

/**
 * `data/parseCsv`, `data/splitOut` and `data/lineItems` — CSV text read into
 * rows, an item holding a list fanned out into one item per element, and
 * parallel lists zipped into line items (`csv-service.ts` and `list-service.ts`
 * hold the rules and the refusals). A refusal fails the step, naming it and
 * the bound or the position it hit, and keeps nothing of the input in its
 * output. `parseCsv` and `splitOut` hold what they build to the step output
 * bound (`SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`) WHILE they build it, so
 * a few kilobytes of input never build more than the bound before being
 * refused; the dispatcher then holds every step's output to it again.
 */

/** The step output bound of the run, as the dispatcher reads it. */
const outputBoundOf = (runContext: Parameters<ActionHandler>[3]): Effect.Effect<number> =>
  Effect.map(runEnvOf(runContext), resolveAutomationMaxStepOutputBytes)

/** The step's props as written, each resolved against the run: whole templates keep their type. */
const resolvedProps = (
  action: Readonly<Record<string, unknown>>,
  runContext: Parameters<ActionHandler>[3]
): ((key: string) => unknown) => {
  if (runContext === undefined) {
    const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
    return (key) => props[key]
  }
  const props = authoredActionProps(runContext)
  return (key) => resolveOwnProp(runContext, props[key])
}

const failed = (operator: string, action: Readonly<Record<string, unknown>>, reason: string) =>
  ({
    status: 'failure',
    error: `data/${operator} '${String(action['name'] ?? '')}': ${reason}`,
  }) as const satisfies ActionOutcome

export const handleDataParseCsv: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.flatMap(outputBoundOf(runContext), (maxOutputBytes) =>
    Effect.sync((): ActionOutcome => {
      const prop = resolvedProps(action, runContext)
      const options = csvReadOptions({
        header: prop('header'),
        delimiter: prop('delimiter'),
        maxBytes: prop('maxBytes'),
        maxRows: prop('maxRows'),
      })
      if (!options.ok) return failed('parseCsv', action, options.reason)
      const csv = prop('csv')
      if (typeof csv !== 'string') return failed('parseCsv', action, 'the CSV is not text')
      const read = parseCsvText(csv, { ...options.value, maxOutputBytes })
      return read.ok
        ? { status: 'success', output: { ...read.value } }
        : failed('parseCsv', action, read.reason)
    })
  ).pipe(Effect.withSpan('automations.handle-data-parse-csv'))

/** A key `as` or `keep` may name: never a built-in object property. */
const ITEM_KEY = /^(?!(?:__proto__|constructor|prototype)$)[A-Za-z_][A-Za-z0-9_]{0,63}$/

const DOT_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/** `keep` as the step may give it: all, none, or a list of field names. */
const isKeep = (keep: unknown): keep is SplitOutOptions['keep'] =>
  keep === 'all' ||
  keep === 'none' ||
  (Array.isArray(keep) && keep.every((name) => typeof name === 'string' && ITEM_KEY.test(name)))

/** `maxItems` as the step may give it: a whole number from 1 to the largest bound. */
const isMaxItems = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_SPLIT_OUT_MAX_ITEMS

/**
 * The split-out options from the step's props, checked here as well as by
 * the schema, since a script's `context.actions` call reaches the step
 * undecoded: the options, or why they are refused.
 */
const splitOutOptions = (
  prop: (key: string) => unknown
): { readonly options: SplitOutOptions } | { readonly reason: string } => {
  const field = prop('field')
  if (typeof field !== 'string' || !DOT_PATH.test(field)) return { reason: 'field is a dot path' }
  const as = prop('as') ?? field.split('.').at(-1)
  if (typeof as !== 'string' || !ITEM_KEY.test(as)) {
    return { reason: 'as is not a name a step may write' }
  }
  const keep = prop('keep') ?? 'all'
  if (!isKeep(keep)) return { reason: 'keep is all, none or a list of field names' }
  const maxItems = prop('maxItems') ?? DEFAULT_SPLIT_OUT_MAX_ITEMS
  if (!isMaxItems(maxItems)) {
    return { reason: `maxItems is a whole number from 1 to ${String(MAX_SPLIT_OUT_MAX_ITEMS)}` }
  }
  return { options: { field, as, keep, maxItems } }
}

export const handleDataSplitOut: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.flatMap(outputBoundOf(runContext), (maxOutputBytes) =>
    Effect.sync((): ActionOutcome => {
      const prop = resolvedProps(action, runContext)
      const checked = splitOutOptions(prop)
      if ('reason' in checked) return failed('splitOut', action, checked.reason)
      const split = splitOutItems(asArray(prop('input')), { ...checked.options, maxOutputBytes })
      return split.ok
        ? { status: 'success', output: { result: split.value, count: split.value.length } }
        : failed('splitOut', action, split.reason)
    })
  ).pipe(Effect.withSpan('automations.handle-data-split-out'))

export const handleDataLineItems: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.sync((): ActionOutcome => {
    const prop = resolvedProps(action, runContext)
    const fields = prop('fields')
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
      return failed('lineItems', action, 'fields is a map of names to lists')
    }
    const separator = prop('separator') ?? ','
    if (typeof separator !== 'string' || separator.length < 1 || separator.length > 4) {
      return failed('lineItems', action, 'separator is 1 to 4 characters')
    }
    const zipped = zipLineItems(fields as Readonly<Record<string, unknown>>, separator)
    return zipped.ok
      ? { status: 'success', output: { result: zipped.value, count: zipped.value.length } }
      : failed('lineItems', action, zipped.reason)
  }).pipe(Effect.withSpan('automations.handle-data-line-items'))
