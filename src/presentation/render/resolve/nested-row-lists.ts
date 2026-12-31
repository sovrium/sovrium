/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A data-bound list inside the ROW of another list.
 *
 * An outer list expands its `children` template once per record. One of those
 * children may be a list of its own — "the members of this team" — whose
 * `children` are a second template, waiting for ITS rows. Two things keep that
 * inner list its own:
 *
 *  - **Substitution stops at it** (`'stop-at-nested-rows'`). The outer record
 *    still fills the inner list's own binding (`filter: [{ value: '$record.id' }]`
 *    is how a row narrows its children), its props and its content, but never
 *    its row template: an inner `$record.email` consumed by the outer record —
 *    which has no such field — would draw one row with nothing in it.
 *  - **It is read after the outer rows are drawn** ({@link resolveRowNestedLists}).
 *    Each copy is resolved by the same resolver a list at the top of the page
 *    goes through, so its own filter, its reader's grants and its empty message
 *    apply in every outer row; the copies' rows come from one read for the
 *    whole page (`nested-list-batch.ts`), never one read per row.
 *
 * Only a list that draws rows on the server from a `children` template stops
 * the walk. A binding reading ONE record by a filter (`mode: single`, an edit
 * form bound to its row by `filter: [{ field: id, value: $record.id }]`) is
 * read after the rows too, by the same resolver a single-record form at the
 * top of the page goes through, and its copies share one read like a nested
 * list's. A row whose record it does not find draws without it, never a 404 of
 * the page. Any other binding under a row (an island that fetches for itself,
 * a single binding with no filter, which names no row) is substituted and left as
 * it is.
 */

import { isListIslandMode } from '@/presentation/render/registry/list-island-mode'
import { isComponentReferenceNode } from './component-reference'
import {
  componentField,
  entryAsComponent,
  rewriteComponent,
  type ComponentEntry,
} from './component-rewrite'
import {
  componentEntryLists,
  rewriteComponentSlots,
  type ComponentListEntry,
} from './component-slot-walk'
import { SINGLE_RECORD_NOT_FOUND, UNAUTHORIZED } from './data-source-contracts'
import { planNestedListBatch, type NestedListBatch } from './nested-list-batch'
import { resolvePlacedLists } from './nested-placements'
import type { DataSourceSectionResult } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * A node that draws rows of its own, on the server, from its `children`
 * template — a container of cards bound to a table. A grid, a drawer and an
 * island binding (whose island owns the fetch) do not. The one predicate both
 * the nested walk (`data-source-resolver.ts`) and a row's substitution depth ask.
 */
export function drawsOwnRows(node: Component): boolean {
  const binding = componentField(node, 'dataSource') as
    { readonly mode?: string; readonly table?: unknown } | undefined
  const { children } = node
  return (
    binding !== undefined &&
    node.type !== 'table' &&
    node.type !== 'sheet' &&
    (binding.mode === undefined || binding.mode === 'list') &&
    typeof binding.table === 'string' &&
    children !== undefined &&
    children.length > 0 &&
    !isListIslandMode(node)
  )
}

/**
 * A binding inside a row that reads ONE record its own filter names: the
 * filter the row filled, so each copy reads its own row.
 */
export function readsRowRecord(node: Component): boolean {
  const binding = componentField(node, 'dataSource') as
    { readonly mode?: string; readonly table?: unknown; readonly filter?: unknown } | undefined
  return (
    binding?.mode === 'single' &&
    typeof binding.table === 'string' &&
    Array.isArray(binding.filter) &&
    binding.filter.length > 0
  )
}

/**
 * A node inside a row that reads rows of its own once the row is drawn: a list
 * drawing them from its `children` template, or an avatar group naming one
 * person per row it reads (`dataSource` + `userField`). The copies of either
 * share one read for the page ({@link planNestedListBatch}).
 */
export function readsRowsInRow(node: Component): boolean {
  if (drawsOwnRows(node)) return true
  const binding = componentField(node, 'dataSource') as { readonly table?: unknown } | undefined
  return (
    node.type === 'avatar' &&
    typeof binding?.table === 'string' &&
    typeof componentField(node, 'userField') === 'string'
  )
}

/** A nested node read after its row is drawn: rows of its own, or one row's record. */
const readsAfterRow = (node: Component): boolean => readsRowsInRow(node) || readsRowRecord(node)

/** Resolve one nested list, its rows read from `batch` when it is one of a batched group's copies. */
type Resolve = (node: Component, batch?: NestedListBatch) => Promise<DataSourceSectionResult>
type ResolveCopy = (node: Component) => Promise<DataSourceSectionResult>
type Entry = ComponentEntry
type Sentinel = typeof UNAUTHORIZED | typeof SINGLE_RECORD_NOT_FOUND

const isSentinel = (value: unknown): value is Sentinel =>
  value === UNAUTHORIZED || value === SINGLE_RECORD_NOT_FOUND

/** Every nested row list in `entries`, at any depth of layout below them: the copies to batch. */
const rowListsIn = (entries: readonly Entry[]): readonly Component[] =>
  entries.flatMap((entry) => {
    if (typeof entry === 'string' || isComponentReferenceNode(entry)) return []
    const node = entryAsComponent(entry)
    if (readsAfterRow(node)) return [node]
    if (componentField(node, 'dataSource') !== undefined) return []
    return componentEntryLists(node).flatMap(rowListsIn)
  })

/** A row's record binding that found no record: the row draws without it. */
const LEFT_OUT = Symbol('left out of its row')

/** One entry of an expanded row: a nested row list or record read, a layout node walked. */
async function resolveEntry(
  entry: Entry,
  resolve: ResolveCopy
): Promise<Entry | Sentinel | typeof LEFT_OUT> {
  if (typeof entry === 'string' || isComponentReferenceNode(entry)) return entry
  const node = entryAsComponent(entry)
  if (readsRowRecord(node)) {
    const read = await resolve(node)
    return read === SINGLE_RECORD_NOT_FOUND ? LEFT_OUT : (read as Entry | Sentinel)
  }
  if (readsRowsInRow(node)) return (await resolve(node)) as Entry | Sentinel
  if (componentField(node, 'dataSource') !== undefined) return entry
  return (await resolveEntries(node, resolve)) as Entry | Sentinel
}

/** `host` with each of its entries resolved; by reference when none changed. */
async function resolveEntries(
  host: DataSourceSectionResult,
  resolve: ResolveCopy
): Promise<DataSourceSectionResult> {
  if (isSentinel(host) || isComponentReferenceNode(host)) return host
  const component = entryAsComponent(host)
  const { children } = component
  const own = children === undefined ? children : await resolveList(children, resolve)
  if (isSentinel(own)) return own
  const withOwn = own === children ? component : rewriteComponent(component, { children: own })
  // A list in a slot of a row (a card's `footer`) or in a breakpoint is read as among children.
  return resolvePlacedLists(withOwn, (entries) => resolveList(entries, resolve))
}

/** One list of a row's entries resolved; the same array when none changed. */
async function resolveList(
  entries: readonly Entry[],
  resolve: ResolveCopy
): Promise<readonly Entry[] | Sentinel> {
  const resolved = await Promise.all(entries.map((entry) => resolveEntry(entry, resolve)))
  const sentinel = resolved.find(isSentinel)
  if (sentinel !== undefined) return sentinel
  return resolved.every((entry, index) => entry === entries[index])
    ? entries
    : (resolved.filter((entry) => entry !== LEFT_OUT) as readonly Entry[])
}

/**
 * The host with every data-bound list in its expanded rows read for itself,
 * at any depth below the rows. The copies of one nested list are read once for
 * every row ({@link planNestedListBatch}), each still drawing what its own read
 * would. The host comes back by reference when it holds none; a page-level
 * answer (`UNAUTHORIZED`, a missing record) wins.
 */
export async function resolveRowNestedLists(
  host: DataSourceSectionResult,
  resolve: Resolve,
  app: App,
  gate: GateEntries
): Promise<DataSourceSectionResult> {
  if (isSentinel(host) || isComponentReferenceNode(host)) return host
  const batch = planNestedListBatch(rowListsIn(entryAsComponent(host).children ?? []), app)
  return withGatedEntries(await resolveEntries(host, (node) => resolve(node, batch)), gate)
}

/** The read gate over a list of entries: each bound component kept, emptied or left out. */
type GateEntries = (entries: readonly ComponentListEntry[]) => readonly unknown[]

/** `entries` through `gate`, the same array when it changed nothing. */
const gatedList = (
  entries: readonly ComponentListEntry[],
  gate: GateEntries
): readonly ComponentListEntry[] => {
  const kept = gate(entries) as readonly ComponentListEntry[]
  return kept.length === entries.length && kept.every((entry, i) => entry === entries[i])
    ? entries
    : kept
}

/**
 * The host's drawn rows, and its slots and breakpoints, with every bound
 * component in them answering the read gate (`gateBoundComponents`): a
 * component in a row template is placed like one among children, so one over a
 * table its reader may not read leaves, or keeps the frame its type keeps.
 */
function withGatedEntries(
  host: DataSourceSectionResult,
  gate: GateEntries
): DataSourceSectionResult {
  if (isSentinel(host) || isComponentReferenceNode(host)) return host
  const component = entryAsComponent(host)
  const { children } = component
  const gatedChildren = children === undefined ? children : gatedList(children, gate)
  const withChildren =
    gatedChildren === children
      ? component
      : rewriteComponent(component, { children: gatedChildren })
  return rewriteComponentSlots(withChildren, (entries) => gatedList(entries, gate))
}
