/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  collectValues,
  mergeLists,
  type MergeOptions,
} from '@/domain/models/app/automations/actions/data/list-service'
import { resolveAutomationMaxStepOutputBytes } from '@/domain/models/process-env/automation-run-ceilings'
import { asArray, authoredActionProps, resolveOwnProp } from './run-context-resolution'
import { runEnvOf } from './shared'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'

/**
 * `data/*` handlers — pure run-context transforms (set, aggregate, sort,
 * limit, deduplicate, merge, split, compare, lookup). The n8n "Set / Edit
 * Fields" + "Item Lists" family. These reshape intermediate run data so
 * downstream steps don't need a `code` action just to `.map`/`.filter`.
 *
 * Spec: [internal ref]-{AGGREGATE,COMPARE,DEDUPLICATE,LIMIT,
 * LOOKUP,MERGE,SET,SORT,SPLIT}-NNN + REGRESSION.
 *
 * Why these resolve templates themselves instead of relying on the run
 * loop's `resolveTriggerInValue`: that resolver stringifies non-scalar
 * values (`String([{...}])` → `"[object Object]"`), which would destroy
 * the array a `data:aggregate`/`sort`/… needs. So each handler reads the
 * action's props as AUTHORED (`authoredActionProps`) and resolves
 * `{{...}}` itself against a context built from the trigger payload +
 * prior step outputs — returning the actual array/object for
 * whole-string references, falling back to string substitution otherwise.
 * The raw-props/`{{path}}`-or-raw resolution machinery is shared with
 * `loop.ts` via `./run-context-resolution` (the #63 audit flagged
 * extracting it once a second handler family needed it — `loop` is here).
 *
 * Each handler returns `{ status: 'success', output: { result: <value> } }`
 * (or `{ value }` / the named fields for `data:set`, mirroring how a `code` action's return
 * value surfaces under `steps.<name>`). The run loop shallow-merges every
 * step's `output` into `lastOutput`, which the manual-trigger response
 * exposes as `output` (a webhook's default answer carries none of it).
 */

/** Fill in one of the action's own prop values against the run context
 *  (whole-string `{{path}}` → raw value; interpolated → substitution;
 *  structured → recurse; scalar → verbatim) — or return it as given when the
 *  props are final. See `resolveOwnProp`. */
type Resolve = (value: unknown) => unknown
const toArray = asArray

const ok = (output: Readonly<Record<string, unknown>>): ActionOutcome =>
  ({ status: 'success', output }) as const satisfies ActionOutcome

const fail = (error: string): ActionOutcome =>
  ({ status: 'failure', error }) as const satisfies ActionOutcome

const fieldOf = (item: unknown, field: string): unknown =>
  item !== null && typeof item === 'object' ? (item as Record<string, unknown>)[field] : undefined

const strProp = (props: Readonly<Record<string, unknown>>, resolve: Resolve, key: string): string =>
  String(resolve(props[key]))

const optStrProp = (
  props: Readonly<Record<string, unknown>>,
  resolve: Resolve,
  key: string
): string | undefined => (props[key] !== undefined ? String(resolve(props[key])) : undefined)

const numProp = (props: Readonly<Record<string, unknown>>, resolve: Resolve, key: string): number =>
  Number(resolve(props[key]))

// ── aggregation helpers ─────────────────────────────────────────────────────

const numericFieldValues = (items: readonly unknown[], field: string): readonly number[] =>
  items.map((item) => Number(fieldOf(item, field))).filter((n) => Number.isFinite(n))

const aggregateNumbers = (fn: string, values: readonly number[]): number => {
  if (values.length === 0) return 0
  if (fn === 'sum') return values.reduce((a, b) => a + b, 0)
  if (fn === 'avg') return values.reduce((a, b) => a + b, 0) / values.length
  if (fn === 'min') return Math.min(...values)
  if (fn === 'max') return Math.max(...values)
  return values.length
}

const groupItems = (
  items: readonly unknown[],
  groupBy: string
): Readonly<Record<string, readonly unknown[]>> =>
  // One pass: copying the group map per item made a large input quadratic.
  Object.groupBy(items, (item) => String(fieldOf(item, groupBy))) as Readonly<
    Record<string, readonly unknown[]>
  >

/** One aggregate over `items`: a number, or the list of `field`'s values for `collect`. */
const aggregateOne = (
  fn: string,
  items: readonly unknown[],
  field: string | undefined
): unknown => {
  if (fn === 'collect') return collectValues(items, field ?? '')
  return fn === 'count'
    ? items.length
    : aggregateNumbers(fn, numericFieldValues(items, field ?? ''))
}

const aggregateGrouped = (
  fn: string,
  items: readonly unknown[],
  field: string | undefined,
  groupBy: string
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(groupItems(items, groupBy)).map(
      ([key, bucket]) => [key, aggregateOne(fn, bucket, field)] as const
    )
  )

const chunk = (items: readonly unknown[], size: number): readonly (readonly unknown[])[] => {
  const safeSize = Number.isFinite(size) && size > 0 ? Math.floor(size) : items.length || 1
  return Array.from({ length: Math.ceil(items.length / safeSize) }, (_v, i) =>
    items.slice(i * safeSize, i * safeSize + safeSize)
  )
}

const compareByKey = (fn: string): ((a: unknown, b: unknown) => number) => {
  const dir = fn === 'desc' ? -1 : 1
  return (a, b) => {
    if (a === b) return 0
    const lt = (a as never) < (b as never)
    return (lt ? -1 : 1) * dir
  }
}

// ── handler wrapper ─────────────────────────────────────────────────────────

const withRunContext = (
  runContext: ActionRunContext | undefined,
  body: (props: Readonly<Record<string, unknown>>, resolve: Resolve) => ActionOutcome
): ActionOutcome => {
  if (runContext === undefined) return { status: 'success' } as const satisfies ActionOutcome
  return body(authoredActionProps(runContext), (value) => resolveOwnProp(runContext, value))
}

// ── handlers ─────────────────────────────────────────────────────────────────

export const handleDataSet: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) =>
      // `fields`: the resolved map IS the output, read back as `<name>.result.<field>`;
      // `value`: one value, read back as `steps.<name>.value`. Validation admits exactly one.
      props['fields'] !== undefined
        ? ok(resolve(props['fields']) as Readonly<Record<string, unknown>>)
        : ok({ value: resolve(props['value']) })
    )
  ).pipe(Effect.withSpan('automations.handle-data-set'))

export const handleDataAggregate: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      const fn = String(props['function'] ?? 'count')
      const field = optStrProp(props, resolve, 'field')
      const groupBy = optStrProp(props, resolve, 'groupBy')
      return ok({
        result:
          groupBy !== undefined
            ? aggregateGrouped(fn, items, field, groupBy)
            : aggregateOne(fn, items, field),
      })
    })
  ).pipe(Effect.withSpan('automations.handle-data-aggregate'))

export const handleDataSort: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      const field = strProp(props, resolve, 'field')
      const cmp = compareByKey(String(props['direction'] ?? 'asc'))
      return ok({ result: items.toSorted((a, b) => cmp(fieldOf(a, field), fieldOf(b, field))) })
    })
  ).pipe(Effect.withSpan('automations.handle-data-sort'))

export const handleDataLimit: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      const count = numProp(props, resolve, 'count')
      return ok({ result: items.slice(0, Number.isFinite(count) ? count : items.length) })
    })
  ).pipe(Effect.withSpan('automations.handle-data-limit'))

export const handleDataDeduplicate: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      const key = strProp(props, resolve, 'key')
      const deduped = items.reduce<{
        readonly seen: ReadonlyArray<unknown>
        readonly out: ReadonlyArray<unknown>
      }>(
        (acc, item) => {
          const k = fieldOf(item, key)
          return acc.seen.includes(k) ? acc : { seen: [...acc.seen, k], out: [...acc.out, item] }
        },
        { seen: [], out: [] }
      )
      return ok({ result: deduped.out })
    })
  ).pipe(Effect.withSpan('automations.handle-data-deduplicate'))

/** A merge option as the step gives it, when it is one of `allowed`; else `undefined`. */
const literalProp = <T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T
): T | undefined => {
  if (value === undefined) return fallback
  return allowed.find((option) => option === value)
}

/** The first of `keys` the step sets, when it sets one without `joinKey`. */
const keylessOption = (
  props: Readonly<Record<string, unknown>>,
  keys: readonly string[]
): string | undefined => keys.find((key) => props[key] !== undefined)

/** Why the merge's chosen options do not go together, or `undefined`. */
const mergeOptionsProblem = (options: Partial<MergeOptions>): string | undefined => {
  if (options.by === undefined) return 'by is key or position'
  if (options.keep === undefined) return 'keep is left, matches or all'
  if (options.multiple === undefined) return 'multiple is first or all'
  if (options.by === 'position' && options.joinKey !== undefined) {
    return 'by: position takes no joinKey'
  }
  return undefined
}

/**
 * The merge's options from its props, checked here as well as by the schema,
 * since a script's `context.actions` call reaches the step undecoded: the
 * options, `'concatenate'` when there is nothing to join on, or why they are refused.
 */
const mergeOptionsOf = (
  props: Readonly<Record<string, unknown>>,
  resolve: Resolve
): MergeOptions | 'concatenate' | { readonly refused: string } => {
  const joinKey = optStrProp(props, resolve, 'joinKey')
  const rightKey = optStrProp(props, resolve, 'rightKey')
  const options: Partial<MergeOptions> = {
    by: literalProp(resolve(props['by']), ['key', 'position'], 'key'),
    keep: literalProp(resolve(props['keep']), ['left', 'matches', 'all'], 'left'),
    multiple: literalProp(resolve(props['multiple']), ['first', 'all'], 'first'),
    ...(joinKey === undefined ? {} : { joinKey }),
    ...(rightKey === undefined ? {} : { rightKey }),
  }
  const problem = mergeOptionsProblem(options)
  if (problem !== undefined) return { refused: problem }
  if (options.by === 'key' && joinKey === undefined) {
    const keyless = keylessOption(props, ['keep', 'rightKey', 'multiple', 'by'])
    return keyless === undefined ? 'concatenate' : { refused: `${keyless} needs joinKey` }
  }
  return options as MergeOptions
}

export const handleDataMerge: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.map(runEnvOf(runContext), (env) =>
    withRunContext(runContext, (props, resolve) => {
      const left = toArray(resolve(props['left']))
      const right = toArray(resolve(props['right']))
      const options = mergeOptionsOf(props, resolve)
      if (options === 'concatenate') return ok({ result: [...left, ...right] })
      const maxOutputBytes = resolveAutomationMaxStepOutputBytes(env)
      const merged =
        'refused' in options
          ? { ok: false as const, reason: options.refused }
          : mergeLists(left, right, { ...options, maxOutputBytes })
      return merged.ok
        ? ok({ result: merged.value })
        : fail(`data/merge '${String(action['name'] ?? '')}': ${merged.reason}`)
    })
  ).pipe(Effect.withSpan('automations.handle-data-merge'))

export const handleDataSplit: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      return ok({ result: chunk(items, numProp(props, resolve, 'size')) })
    })
  ).pipe(Effect.withSpan('automations.handle-data-split'))

export const handleDataCompare: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const left = toArray(resolve(props['left']))
      const right = toArray(resolve(props['right']))
      const key = strProp(props, resolve, 'key')
      const leftKeys = new Set(left.map((item) => fieldOf(item, key)))
      const rightKeys = new Set(right.map((item) => fieldOf(item, key)))
      return ok({
        result: {
          added: right.filter((item) => !leftKeys.has(fieldOf(item, key))),
          removed: left.filter((item) => !rightKeys.has(fieldOf(item, key))),
          unchanged: right.filter((item) => leftKeys.has(fieldOf(item, key))),
        },
      })
    })
  ).pipe(Effect.withSpan('automations.handle-data-compare'))

export const handleDataLookup: ActionHandler = (_action, _app, _automation, runContext) =>
  Effect.succeed(
    withRunContext(runContext, (props, resolve) => {
      const items = toArray(resolve(props['input']))
      const key = strProp(props, resolve, 'key')
      const value = resolve(props['value'])
      return ok({ result: items.find((item) => fieldOf(item, key) === value) })
    })
  ).pipe(Effect.withSpan('automations.handle-data-lookup'))
