/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Collection prev/next adjacency resolution.
 *
 * Lives in its own module so `page-collection-resolver.ts` stays below the
 * line cap. Two responsibilities:
 *
 *   1. Walk the same filtered + sorted record list the collection page
 *      uses to determine the previous / next record relative to the
 *      currently-resolved record (matched by `slugField`).
 *   2. Provide a substitution + filter pass that:
 *        - replaces `$collection.previous.<field>` and
 *          `$collection.next.<field>` tokens in component props/content
 *          and in `meta` strings, and
 *        - drops link/text components whose tokens reference a `null`
 *          previous/next so the rendered DOM contains no prev/next link
 *          for boundary records (first record has `previous` null; last
 *          record has `next` null).
 *
 * Because the schema doesn't expose a `collection.sort` knob yet, we use
 * the same default `id ASC` order PostgreSQL gives when no `ORDER BY` is
 * supplied — matched by passing `[{ field: 'id', direction: 'asc' }]` as
 * an explicit sort to `db.fetchRecords`. This keeps the order
 * deterministic across runs without requiring a schema change.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  componentField,
  entryAsComponent,
  rewriteComponent,
  type ComponentContent,
  type ComponentEntry,
  type RenderProps,
} from './component-rewrite'
import { encoderForTemplate, startsAsMarkup, type ValueEncoder } from './html-template-values'
import { fillTagAddresses, holdAddresses, type HeldNamespace } from './record-address-attributes'
import { hasPlainTextPin, withPlainTextPin } from './record-substitution'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * Adjacent records relative to the resolved collection record.
 *
 * Either side is `undefined` for boundary records:
 *   - `previous` is undefined when the resolved record is the first in
 *     the filtered + sorted list.
 *   - `next` is undefined when the resolved record is the last.
 */
export interface CollectionAdjacency {
  readonly previous: Readonly<Record<string, unknown>> | undefined
  readonly next: Readonly<Record<string, unknown>> | undefined
  /** With `collection.resume`: the first record of the scope the reader has no row for. */
  readonly resume?: Readonly<Record<string, unknown>> | undefined
}

/** The three `$collection.<side>` records a page may name. */
type CollectionSide = 'previous' | 'next' | 'resume'

/**
 * How the reader's own rows of a `collection.resume` table are read, supplied
 * by the caller holding the session: the item each points at, to its row.
 */
export type CollectionViewerRowsReader = (
  lookup: NonNullable<NonNullable<Page['collection']>['resume']>
) => Promise<ReadonlyMap<string, unknown>>

/** The records sharing the current record's `scope` value — every record without one. */
const withinScope = (
  records: readonly Readonly<Record<string, unknown>>[],
  scope: string | undefined,
  current: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] =>
  scope === undefined
    ? records
    : records.filter((record) => String(record[scope] ?? '') === String(current[scope] ?? ''))

/** The first record, in order, the reader has no row of `resume.table` for. */
async function firstWithoutRow(
  collection: NonNullable<Page['collection']>,
  records: readonly Readonly<Record<string, unknown>>[],
  readViewerRows: CollectionViewerRowsReader | undefined
): Promise<Readonly<Record<string, unknown>> | undefined> {
  if (collection.resume === undefined || readViewerRows === undefined) return undefined
  const own = await readViewerRows(collection.resume)
  return records.find((record) => !own.has(String(record['id'])))
}

/**
 * How the collection's rows are read for the visitor, supplied by the caller
 * that holds the session: the records gate (`readRowsForCaller`), which skips
 * a row the table's row-level rule hides from her and hands each row back less
 * the columns she may not read. A prev/next link carries the neighbour's slug
 * and title, so linking to a row the visitor may not read would enumerate it;
 * through the gate the neighbours are the ones the records API's own list
 * shows the same visitor. Absent (a render with no caller), the rows are read
 * as they are.
 */
export type CollectionRowsReader = (query: {
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  readonly liveOnly?: boolean
}) => Promise<readonly Readonly<Record<string, unknown>>[]>

/**
 * Reads all live records that match the collection filter, sorted by `id`
 * ascending, through `readRows`, then locates the currently-resolved record by
 * its `id` (its slug when it carries none). Returns the rows either side of it
 * — the visitor's nearest readable neighbours, projected to the columns she
 * may read — or undefined at a boundary.
 *
 * The row list is read `liveOnly`: a soft-deleted row is gone from its own page
 * (`resolveCollectionRecord`), so it must not survive as somebody's neighbour
 * either — a link to it would print a removed row's title and lead to a 404.
 *
 * Returns `{ previous: undefined, next: undefined }` when the resolved
 * record can't be located in the list (defensive — should not happen in
 * practice because the caller already fetched the same record via
 * `fetchSingleRecord`).
 */
export async function fetchCollectionAdjacency(
  collection: NonNullable<Page['collection']>,
  resolvedRecord: Readonly<Record<string, unknown>>,
  db: DataSourceDb,
  readers: {
    readonly readRows?: CollectionRowsReader | undefined
    readonly readViewerRows?: CollectionViewerRowsReader | undefined
    /** The field the record was found by: the slug field of the language it is read in. */
    readonly slugField?: string | undefined
  } = {}
): Promise<CollectionAdjacency> {
  const readRows = readers.readRows ?? ((query) => db.fetchRecords(collection.table, query))
  const read = await readRows({
    filter: collection.filter as readonly DataFilter[] | undefined,
    sort: [{ field: 'id', direction: 'asc' }],
    liveOnly: true,
  })
  // `scope` keeps the neighbours (and the resume) among the records sharing
  // the current record's value — a lesson's course.
  const records = withinScope(read, collection.scope, resolvedRecord)
  const resume = await firstWithoutRow(collection, records, readers.readViewerRows)

  // The `id` is a system column no field grant strips, where the slug may be
  // a field the visitor may not read.
  const key = resolvedRecord['id'] !== undefined ? 'id' : readers.slugField
  if (key === undefined) return { previous: undefined, next: undefined, resume }
  const index = records.findIndex((r) => r[key] === resolvedRecord[key])
  if (index < 0) return { previous: undefined, next: undefined, resume }

  return { previous: records[index - 1], next: records[index + 1], resume }
}

/**
 * Replaces `$collection.previous.<field>` and `$collection.next.<field>`
 * placeholders in a string with the matching column values from the
 * adjacent records. Tokens whose target record is `undefined` resolve to
 * empty strings — but the component containing them is removed
 * altogether by `substituteCollectionInComponent`, so a stray empty
 * string never reaches the rendered DOM.
 */
export function substituteCollectionVars(
  text: string,
  adjacency: CollectionAdjacency,
  encode?: ValueEncoder
): string {
  return text.replace(
    /\$collection\.(previous|next|resume)\.([a-zA-Z0-9_]+)/g,
    (_, side: CollectionSide, fieldName: string) => {
      const record = adjacency[side]
      if (record === undefined) return ''
      const value = record[fieldName]
      const written = value !== undefined ? String(value) : ''
      return encode === undefined ? written : encode(written)
    }
  )
}

/** The namespace whose values this pass fills, held when one begins an address. */
const COLLECTION_NAMESPACE: HeldNamespace = (namespace) => namespace === 'collection'

/**
 * A component's `content` with its neighbours' values written as TEXT — the
 * `$record` rule. The template decides, never the value: an HTML template
 * (`<p>Up next: <strong>$collection.next.title</strong></p>`) keeps the
 * author's markup and takes each value written for the place it lands in
 * (`fillTagAddresses`): HTML-escaped in text and quoted attributes, its spaces
 * as references in an unquoted one, empty where it is not text (a handler, a
 * style, a script), and held to a web address or a site path when it begins an
 * address. A text template takes it verbatim, and is pinned to text when the
 * result would read as markup, so a stored title cannot flip the element onto
 * the raw-HTML branch.
 */
function substituteCollectionContent(
  component: Component,
  adjacency: CollectionAdjacency,
  props: RenderProps | undefined
): { readonly content: ComponentContent; readonly props: RenderProps | undefined } {
  const template = componentField(component, 'content')
  if (typeof template !== 'string') return { content: template, props }
  const encode = hasPlainTextPin(props) ? undefined : encoderForTemplate(template)
  if (encode !== undefined) {
    const fill = (text: string, encodeValue?: ValueEncoder): string =>
      substituteCollectionVars(text, adjacency, encodeValue)
    return {
      content: fillTagAddresses(template, { fill, held: COLLECTION_NAMESPACE }, encode),
      props,
    }
  }
  const content = substituteCollectionVars(template, adjacency)
  const flipped = !startsAsMarkup(template) && startsAsMarkup(content)
  return { content, props: withPlainTextPin(props, flipped) }
}

/**
 * Detects which `$collection.<side>.<field>` tokens appear in a string.
 * Returns the set of sides referenced (`'previous'` and/or `'next'`) so
 * the caller can decide whether the component must be dropped because
 * the corresponding record is null.
 */
function detectCollectionSides(text: string): ReadonlySet<CollectionSide> {
  const matches = [...text.matchAll(/\$collection\.(previous|next|resume)\./g)]
  return new Set(matches.map((m) => m[1] as CollectionSide))
}

/**
 * Walks a component's content and prop string values to gather every
 * `$collection.<side>.<field>` reference. Used to decide whether the
 * component should be filtered out (when the referenced side is null).
 */
function gatherCollectionSides(component: Component): ReadonlySet<CollectionSide> {
  const content = componentField(component, 'content')
  const contentSides = typeof content === 'string' ? [...detectCollectionSides(content)] : []
  const propSides = component.props
    ? Object.values(component.props).flatMap((value) =>
        typeof value === 'string' ? [...detectCollectionSides(value)] : []
      )
    : []
  return new Set([...contentSides, ...propSides])
}

/**
 * Returns `true` when the component (or any string descendant) references
 * a side whose record is null — meaning the component should not be
 * rendered.
 */
function componentRefsNullSide(component: Component, adjacency: CollectionAdjacency): boolean {
  return [...gatherCollectionSides(component)].some((side) => adjacency[side] === undefined)
}

/**
 * A component's props with its neighbours' values filled in. An address a
 * value BEGINS (`href: $collection.next.website`, a click's `navigate`) is
 * held to a web address or a site path, as a record's is (`holdAddresses`),
 * and left out when the check refuses it: React escapes an attribute, but a
 * `data:` address, an address React does not check, or one a script follows
 * would still open what the value chose. After the author's own path
 * (`/lessons/$collection.next.slug`) the value is filled as written.
 */
function substituteCollectionInProps(
  props: Record<string, unknown>,
  adjacency: CollectionAdjacency
): Record<string, unknown> {
  const fill = (text: string): string => substituteCollectionVars(text, adjacency)
  const filled = Object.fromEntries(
    Object.entries(props).map(([key, value]) => [
      key,
      typeof value === 'string' ? fill(value) : value,
    ])
  )
  const held = holdAddresses(props, filled, fill, COLLECTION_NAMESPACE)
  return isRecord(held) ? held : filled
}

/**
 * Recursively substitutes `$collection.previous.*` and
 * `$collection.next.*` tokens in a component's props, content, and
 * children. Returns `undefined` when the component (at any descendant
 * level relevant to the side it references) has a null adjacent record —
 * the caller filters out undefined entries from the parent's `children`
 * list.
 *
 * The children of a component with its own `dataSource` are LEFT AS WRITTEN,
 * as the `$record` pass leaves them (`substituteRecordInCollectionTemplate`):
 * they are a row template filled later against each row it reads, so a
 * neighbour's value written into it would be read again as a template, and a
 * stored title holding `$record.<field>` would print that field of every row.
 */
export function substituteCollectionInComponent(
  component: Component,
  adjacency: CollectionAdjacency
): Component | undefined {
  if (componentRefsNullSide(component, adjacency)) return undefined

  const rowTemplate = componentField(component, 'dataSource') !== undefined
  const filteredChildren = (rowTemplate ? undefined : component.children)
    ?.map((child): ComponentEntry | undefined =>
      typeof child === 'string'
        ? substituteCollectionVars(child, adjacency)
        : substituteCollectionInComponent(entryAsComponent(child), adjacency)
    )
    .filter((child): child is ComponentEntry => child !== undefined)

  // Props are attributes React escapes; a string child is a React text node.
  // Both take the values verbatim. Only `content` can reach the raw-HTML sink.
  const props = component.props
    ? substituteCollectionInProps(component.props, adjacency)
    : component.props
  return rewriteComponent(component, {
    ...substituteCollectionContent(component, adjacency, props),
    ...(filteredChildren !== undefined ? { children: filteredChildren } : {}),
  })
}

/**
 * Substitutes `$collection.<side>.<field>` tokens in every top-level
 * page component, dropping any component that references a null side.
 */
export function substituteCollectionInPageComponents(
  components: Page['components'],
  adjacency: CollectionAdjacency
): Page['components'] {
  if (!components) return components
  return components
    .map((item) => {
      if ('component' in item || '$ref' in item) return item
      return substituteCollectionInComponent(item, adjacency)
    })
    .filter((item): item is NonNullable<typeof item> => item !== undefined)
}

/**
 * Substitutes `$collection.<side>.<field>` tokens in the page-level meta
 * strings (title, description, keywords). Mirrors
 * `substituteRecordInMeta` in `page-collection-resolver.ts`.
 */
export function substituteCollectionInMeta(
  meta: Page['meta'],
  adjacency: CollectionAdjacency
): Page['meta'] {
  if (meta === undefined) return meta
  return {
    ...meta,
    ...(meta.title !== undefined ? { title: substituteCollectionVars(meta.title, adjacency) } : {}),
    ...(meta.description !== undefined
      ? { description: substituteCollectionVars(meta.description, adjacency) }
      : {}),
    ...(meta.keywords !== undefined
      ? { keywords: substituteCollectionVars(meta.keywords, adjacency) }
      : {}),
  }
}
