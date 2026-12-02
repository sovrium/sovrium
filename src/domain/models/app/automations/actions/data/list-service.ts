/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The list reshapes of the `data` family: `splitOut` (one item per element of
 * a list each item holds), `lineItems` (parallel lists zipped by position),
 * the `merge` join (two lists joined on a key) and the `collect` aggregate (a
 * field's values as a list).
 *
 * Each bound is checked before the list it bounds is built: `splitOut` sums
 * the lengths of the lists it would fan out, then sizes the JSON text of every
 * item it would build against the step output bound
 * (`SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`), each item's kept fields counted
 * once per element; `lineItems` splits text with a limit one past its bound. So
 * an input from trigger data never makes the step allocate more than the bound
 * allows. Values are read by own key only, so an
 * inherited member (`constructor`, `toString`) is never a value, and every
 * object written is built from own data properties. A refusal names the bound
 * or the field's position, never a value.
 */

import { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR } from '@/domain/models/process-env/automation-run-ceilings'
import { jsonStringBytes, jsonValueBytes } from './json-size-service'

/** The most line items one zip may produce. */
export const MAX_LINE_ITEMS = 10_000

/** The default bound on the items `splitOut` produces. */
export const DEFAULT_SPLIT_OUT_MAX_ITEMS = 10_000

/** The largest bound a `splitOut` step may set. */
export const MAX_SPLIT_OUT_MAX_ITEMS = 100_000

/** What a reshape gives: the value, or why it was refused. */
export type ListResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

type Refusal = { readonly ok: false; readonly reason: string }

const refused = (reason: string): Refusal => ({ ok: false, reason })

type Item = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is Item =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The value at `segments` inside `value`, own keys only. */
const ownPath = (value: unknown, segments: readonly string[]): unknown =>
  segments.reduce<unknown>(
    (acc, segment) => (isObject(acc) && Object.hasOwn(acc, segment) ? acc[segment] : undefined),
    value
  )

/** `item` without the key at `segments`; a nested key is removed in a rebuilt parent. */
const withoutPath = (item: Item, segments: readonly string[]): Item => {
  const [head, ...rest] = segments
  if (head === undefined || !Object.hasOwn(item, head)) return item
  const child = item[head]
  if (rest.length > 0) {
    return isObject(child) ? { ...item, [head]: withoutPath(child, rest) } : item
  }
  return Object.fromEntries(Object.entries(item).filter(([key]) => key !== head))
}

/** The fields `keep` carries from `item` into each item split out of it. */
const carried = (
  item: unknown,
  segments: readonly string[],
  keep: SplitOutOptions['keep']
): Item => {
  if (!isObject(item) || keep === 'none') return {}
  if (keep === 'all') return withoutPath(item, segments)
  return Object.fromEntries(
    keep.filter((name) => Object.hasOwn(item, name)).map((name) => [name, item[name]])
  )
}

/** The list at a path, read as one: absent or null is none, a single value one. */
const listAt = (item: unknown, segments: readonly string[]): readonly unknown[] => {
  const found = ownPath(item, segments)
  if (found === undefined || found === null) return []
  return Array.isArray(found) ? found : [found]
}

/** How `splitOut` reads its items. */
export interface SplitOutOptions {
  /** The dot path of the list inside each item. */
  readonly field: string
  /** The key each element is written under. */
  readonly as: string
  readonly keep: 'all' | 'none' | readonly string[]
  readonly maxItems: number
  /** The step output bound the items' JSON text is held to; absent, the dispatcher's alone. */
  readonly maxOutputBytes?: number
}

/** `item` without its own key `key`: the element written under it replaces that value. */
const withoutKey = (item: Item, key: string): Item =>
  Object.hasOwn(item, key)
    ? Object.fromEntries(Object.entries(item).filter(([name]) => name !== key))
    : item

/**
 * The JSON text the items split out of one input item would add: per element,
 * the kept fields once more and the element under `as`, a comma between items.
 */
const fannedOutBytes = (base: Item, as: string, list: readonly unknown[]): number => {
  const baseBytes = jsonValueBytes(withoutKey(base, as))
  // `{"as":element}` alone, or `{…kept,"as":element}`.
  const perItem = (baseBytes === 2 ? 2 : baseBytes + 1) + jsonStringBytes(as) + 1
  return list.reduce<number>((sum, element) => sum + perItem + jsonValueBytes(element) + 1, 0)
}

/**
 * The 1-based position of the input item at which the items split out would
 * take the output (`{"result":[…],"count":n}`) past `bound`, or `undefined`.
 */
const itemPassingBound = (
  bases: readonly Item[],
  lists: readonly (readonly unknown[])[],
  as: string,
  bound: number
): number | undefined => {
  const total = lists.reduce((sum, list) => sum + list.length, 0)
  const frame = '{"result":[],"count":}'.length + String(total).length - 1
  const passed = bases.reduce<{ readonly bytes: number; readonly at?: number }>(
    (acc, base, index) => {
      if (acc.at !== undefined) return acc
      const bytes = acc.bytes + fannedOutBytes(base, as, lists[index] ?? [])
      return bytes > bound ? { bytes, at: index + 1 } : { bytes }
    },
    { bytes: frame }
  )
  return passed.at
}

/** One item per element of the list each item holds at `field`, or the bound it would pass. */
export const splitOutItems = (
  items: readonly unknown[],
  options: SplitOutOptions
): ListResult<readonly unknown[]> => {
  const segments = options.field.split('.')
  const lists = items.map((item) => listAt(item, segments))
  const total = lists.reduce((sum, list) => sum + list.length, 0)
  if (total > options.maxItems) {
    return refused(`more than ${String(options.maxItems)} items would come out (maxItems)`)
  }
  const bases = items.map((item) => carried(item, segments, options.keep))
  const bound = options.maxOutputBytes
  const at = bound === undefined ? undefined : itemPassingBound(bases, lists, options.as, bound)
  if (at !== undefined && bound !== undefined) {
    return refused(
      `item ${String(at)} would take the output past ${String(bound)} bytes, more than one step may keep (${SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR})`
    )
  }
  return {
    ok: true,
    value: bases.flatMap((base, index) =>
      (lists[index] ?? []).map((element) => ({ ...base, [options.as]: element }))
    ),
  }
}

/** A field's values as a list: itself, text split on `separator`, or a single value. */
const valuesOf = (value: unknown, separator: string): readonly unknown[] => {
  if (Array.isArray(value)) return value
  if (value === undefined || value === null || value === '') return []
  // One past the bound: a longer text is refused without splitting all of it.
  return typeof value === 'string' ? value.split(separator, MAX_LINE_ITEMS + 1) : [value]
}

/** A line-item key: a letter or an underscore, then letters, digits or underscores. */
const LINE_ITEM_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const RESERVED_LINE_ITEM_KEYS: ReadonlySet<string> = new Set([
  'result',
  '__proto__',
  'constructor',
  'prototype',
])

/** Zip `fields` into one object per position, as long as the longest list. */
export const zipLineItems = (
  fields: Item,
  separator: string
): ListResult<readonly Readonly<Record<string, unknown>>[]> => {
  const names = Object.keys(fields)
  const invalid = names.findIndex(
    (name) => !LINE_ITEM_KEY.test(name) || RESERVED_LINE_ITEM_KEYS.has(name)
  )
  if (invalid !== -1) return refused(`the name of field ${String(invalid + 1)} is refused`)
  const lists = names.map((name) => valuesOf(fields[name], separator))
  const longest = lists.reduce((max, list) => Math.max(max, list.length), 0)
  if (longest > MAX_LINE_ITEMS) {
    return refused(`more than ${String(MAX_LINE_ITEMS)} line items would come out`)
  }
  return {
    ok: true,
    value: Array.from({ length: longest }, (_unused, position) =>
      Object.fromEntries(
        names.map((name, index) => {
          const list = lists[index] ?? []
          return [name, position < list.length ? list[position] : ''] as const
        })
      )
    ),
  }
}

/** The values of `field` across `items`, in order; an item without one adds nothing. */
export const collectValues = (items: readonly unknown[], field: string): readonly unknown[] =>
  items
    .map((item) => (isObject(item) && Object.hasOwn(item, field) ? item[field] : undefined))
    .filter((value) => value !== undefined && value !== null)

// ─── merge: a join on a key, or a pairing by position ───────────────────────

/** How `merge` joins or pairs its two lists. */
export interface MergeOptions {
  /** The field of each left record the lists are joined on; absent when pairing by position. */
  readonly joinKey?: string
  /** The right list's own name for the joined field; `joinKey` when absent. */
  readonly rightKey?: string
  /** `key` joins on `joinKey`; `position` pairs the records at the same place. */
  readonly by: 'key' | 'position'
  /** Which records stay: every left one, only the pairs, or everything. */
  readonly keep: 'left' | 'matches' | 'all'
  /** What several matches make: the first one's pair, or one record per pair. */
  readonly multiple: 'first' | 'all'
  /** The step output bound the merged records' JSON text is held to; absent, the dispatcher's alone. */
  readonly maxOutputBytes?: number
}

/** `{"result":[]}`: the output around the merged records. */
const MERGE_FRAME_BYTES = '{"result":[]}'.length

/**
 * A record's join value, read by own key only: `undefined` when the record is
 * not an object, lacks the field, or holds `null` or empty text there. Such a
 * record matches nothing.
 */
const joinValueOf = (record: unknown, key: string): unknown => {
  if (!isObject(record) || !Object.hasOwn(record, key)) return undefined
  const value = record[key]
  return value === null || value === '' ? undefined : value
}

/**
 * One group of output records, sized and built as a unit: a left record with
 * the right records it pairs with (none: it stays as it is, unless `keep` is
 * `matches`), a right record nothing paired with, or the two records at one
 * position. Matches are positions in the right list, read from the index
 * without copying, so planning a join builds no pair.
 */
type MergeGroup =
  | {
      readonly kind: 'left'
      readonly record: unknown
      readonly matches: readonly number[]
      readonly at: number
    }
  | { readonly kind: 'right'; readonly record: unknown; readonly at: number }
  | { readonly kind: 'pair'; readonly at: number }

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-let, functional/no-loop-statements, no-restricted-syntax -- an index built once over the right list, and a count that stops at the bound: a functional fold would copy the index per record, or walk every pair of a fan-out past the bound, which are the costs these remove */

/**
 * The positions of the right records under each join value, in order: built
 * once, one entry per distinct value, so a join reads its matches without
 * comparing every pair. Values are compared as they are (`SameValueZero`).
 */
const indexByJoinValue = (
  records: readonly unknown[],
  key: string
): ReadonlyMap<unknown, readonly number[]> => {
  const index = new Map<unknown, number[]>()
  records.forEach((record, position) => {
    const value = joinValueOf(record, key)
    if (value === undefined || !isObject(record)) return
    const positions = index.get(value)
    if (positions === undefined) index.set(value, [position])
    else positions.push(position)
  })
  return index
}

/**
 * The 1-based position (and list) of the group whose records would take the
 * output past `bound`, or `undefined`. Every record is sized before any is
 * built, and the count stops at the record that passes: a fan-out of
 * `multiple: all` is never walked past the bound.
 */
const groupPassingBound = (
  groups: readonly MergeGroup[],
  sizes: (group: MergeGroup) => Iterable<number>,
  bound: number
): MergeGroup | undefined => {
  let bytes = MERGE_FRAME_BYTES
  let count = 0
  for (const group of groups) {
    for (const size of sizes(group)) {
      bytes += size + (count === 0 ? 0 : 1)
      count += 1
      if (bytes > bound) return group
    }
  }
  return undefined
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-let, functional/no-loop-statements, no-restricted-syntax -- end of the index and the count */

/** The JSON bytes of one own entry, `"key":value`; 0 for a value JSON writes as nothing. */
const entryBytes = (key: string, value: unknown): number =>
  value === undefined || typeof value === 'function'
    ? 0
    : jsonStringBytes(key) + 1 + jsonValueBytes(value)

/** A record's own entries with their JSON bytes, measured once. */
const sizedEntries = (record: Item): readonly (readonly [string, number])[] =>
  Object.entries(record).map(([key, value]) => [key, entryBytes(key, value)] as const)

/** The JSON bytes of `{...left, ...right}`, counted from the two records without building it. */
const mergedBytes = (left: readonly (readonly [string, number])[], right: Item): number => {
  const kept = left.filter(([key]) => !Object.hasOwn(right, key)).map(([, bytes]) => bytes)
  const entries = [...kept, ...sizedEntries(right).map(([, bytes]) => bytes)].filter((b) => b > 0)
  return 2 + entries.reduce((sum, bytes) => sum + bytes, 0) + Math.max(0, entries.length - 1)
}

/** Two records merged, the right one's value winning a field both hold. */
const mergedRecord = (left: Item, right: Item): Item => ({ ...left, ...right })

/** The record at `at` of `list`, present or not. */
const at = (list: readonly unknown[], position: number): { readonly record?: unknown } =>
  position < list.length ? { record: list[position] } : {}

/** The plan of a join on a key: the left records with their matches, then any unpaired right one. */
const keyGroups = (
  left: readonly unknown[],
  right: readonly unknown[],
  options: MergeOptions & { readonly joinKey: string }
): readonly MergeGroup[] => {
  const index = indexByJoinValue(right, options.rightKey ?? options.joinKey)
  const matchesOf = (record: unknown): readonly number[] => {
    const value = joinValueOf(record, options.joinKey)
    const found = value === undefined ? undefined : index.get(value)
    if (found === undefined) return []
    return options.multiple === 'all' ? found : found.slice(0, 1)
  }
  const ofLeft = left
    .map((record, position): MergeGroup => ({
      kind: 'left',
      record,
      matches: matchesOf(record),
      at: position + 1,
    }))
    .filter(
      (group) => options.keep !== 'matches' || (group.kind === 'left' && group.matches.length > 0)
    )
  if (options.keep !== 'all') return ofLeft
  const paired = new Set(
    left.map((record) => joinValueOf(record, options.joinKey)).filter((value) => index.has(value))
  )
  const rightKey = options.rightKey ?? options.joinKey
  const unpaired = right
    .map((record, position): MergeGroup => ({ kind: 'right', record, at: position + 1 }))
    .filter((group) => group.kind === 'right' && !paired.has(joinValueOf(group.record, rightKey)))
  return [...ofLeft, ...unpaired]
}

/** How many positions a pairing by position has under `keep`. */
const pairedLength = (
  left: readonly unknown[],
  right: readonly unknown[],
  keep: MergeOptions['keep']
) => {
  if (keep === 'left') return left.length
  return keep === 'matches'
    ? Math.min(left.length, right.length)
    : Math.max(left.length, right.length)
}

/** Why a pairing by position meets a record that is not an object, or `undefined`. */
const nonRecordAt = (
  lists: readonly (readonly [string, readonly unknown[]])[],
  length: number
): string | undefined => {
  const found = lists
    .map(([name, list]) => [name, list.slice(0, length).findIndex((r) => !isObject(r))] as const)
    .find(([, position]) => position !== -1)
  return found === undefined
    ? undefined
    : `item ${String(found[1] + 1)} of the ${found[0]} list is not a record`
}

/** Why the output passes the bound at a group, naming its position and the variable. */
const mergeBoundReason = (group: MergeGroup, bound: number): string =>
  `${group.kind === 'right' ? 'right ' : ''}item ${String(group.at)} would take the output past ${String(bound)} bytes, more than one step may keep (${SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR})`

/**
 * Merge two lists, joined on a key or paired by position (`MergeOptions`). A
 * record with no key, or a `null` or empty one, matches nothing; values are
 * compared as they are, by own key only. Linear: the right list is indexed
 * once by its key, and the output is sized before any record is built,
 * refused at the left record (or the right one `keep: all` adds) whose
 * records would take it past `maxOutputBytes`.
 */
export const mergeLists = (
  left: readonly unknown[],
  right: readonly unknown[],
  options: MergeOptions
): ListResult<readonly unknown[]> => {
  if (options.by === 'position') return pairByPosition(left, right, options)
  if (options.joinKey === undefined) return refused('a join on a key needs joinKey')
  const groups = keyGroups(left, right, { ...options, joinKey: options.joinKey })
  const records = (group: MergeGroup): readonly unknown[] => {
    if (group.kind !== 'left' || group.matches.length === 0 || !isObject(group.record)) {
      return [group.kind === 'pair' ? undefined : group.record]
    }
    const base = group.record
    return group.matches.map((position) => mergedRecord(base, right[position] as Item))
  }
  const sizes = function* (group: MergeGroup): Iterable<number> {
    if (group.kind !== 'left' || group.matches.length === 0 || !isObject(group.record)) {
      yield jsonValueBytes(group.kind === 'pair' ? undefined : group.record)
      return
    }
    const base = sizedEntries(group.record)
    // eslint-disable-next-line functional/no-loop-statements -- stops at the bound, mid fan-out
    for (const position of group.matches) yield mergedBytes(base, right[position] as Item)
  }
  return boundedMerge(groups, { sizes, records }, options.maxOutputBytes)
}

/** The records at each position of the two lists, merged, as long as `keep` says. */
const pairByPosition = (
  left: readonly unknown[],
  right: readonly unknown[],
  options: MergeOptions
): ListResult<readonly unknown[]> => {
  const length = pairedLength(left, right, options.keep)
  const notRecord = nonRecordAt(
    [
      ['left', left],
      ['right', right],
    ],
    length
  )
  if (notRecord !== undefined) return refused(notRecord)
  const groups = Array.from({ length }, (_unused, position): MergeGroup => ({
    kind: 'pair',
    at: position + 1,
  }))
  const pairOf = (group: MergeGroup): unknown => {
    const l = at(left, group.at - 1)
    const r = at(right, group.at - 1)
    if (!('record' in l)) return r.record
    if (!('record' in r)) return l.record
    return mergedRecord(l.record as Item, r.record as Item)
  }
  const sizes = function* (group: MergeGroup): Iterable<number> {
    const l = at(left, group.at - 1)
    const r = at(right, group.at - 1)
    if ('record' in l && 'record' in r) {
      yield mergedBytes(sizedEntries(l.record as Item), r.record as Item)
      return
    }
    yield jsonValueBytes('record' in l ? l.record : r.record)
  }
  return boundedMerge(
    groups,
    { sizes, records: (group) => [pairOf(group)] },
    options.maxOutputBytes
  )
}

/** The merged records, once every one was sized within `bound`. */
const boundedMerge = (
  groups: readonly MergeGroup[],
  build: {
    readonly sizes: (group: MergeGroup) => Iterable<number>
    readonly records: (group: MergeGroup) => readonly unknown[]
  },
  bound: number | undefined
): ListResult<readonly unknown[]> => {
  const passing = bound === undefined ? undefined : groupPassingBound(groups, build.sizes, bound)
  if (passing !== undefined && bound !== undefined) {
    return refused(mergeBoundReason(passing, bound))
  }
  return { ok: true, value: groups.flatMap(build.records) }
}
