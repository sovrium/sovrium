/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a page places its signature pads, and the part of the page each needs
 * to be drawn on its own.
 *
 * A pad is drawn for the record its innermost data source reads, and whether it
 * is drawn depends on what holds it: the blocks around it, the data source of
 * each, and, in a dialog, the button that opens it. {@link padChainsOf} names
 * the pads that share those data sources, and {@link pageAround} is the page
 * left with nothing else, so drawing it reads what the pads need and no more.
 */

import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import {
  ownFieldsOf,
  placesBesideChildrenOf,
  renderedChildLists,
  rewritePlaces,
} from '@/domain/models/app/pages/component-places-service'
import {
  collectOverlayTargets,
  overlayIdOf,
  withoutUnopenedOverlays,
} from '@/domain/models/app/pages/overlay-trigger-service'
import type { Page } from '@/domain/models/app/pages'

/** Pads bound by the same data sources, and the components on the way to them. */
export interface PadChain {
  readonly statements: readonly string[]
  /** Every component from the page down to each pad, the pads included. */
  readonly path: ReadonlySet<Raw>
  /** The components on the way that declare a `dataSource`, outermost first. */
  readonly bound: readonly Raw[]
}

/** One component of a page, with what holds it. */
interface Placed {
  readonly node: Raw
  /** From the page down to the component, itself included. */
  readonly line: readonly Raw[]
}

const placedIn = (entries: readonly unknown[], above: readonly Raw[] = []): readonly Placed[] =>
  entries.filter(isRecord).flatMap((node) => {
    const line = [...above, node]
    return [{ node, line }, ...placedIn(renderedChildLists(node).flat(), line)]
  })

/** The components of `line` that declare a data source of their own. */
const boundOf = (line: readonly Raw[]): readonly Raw[] =>
  line.filter((node) => isRecord(node['dataSource']))

const sameNodes = (some: readonly Raw[], others: readonly Raw[]): boolean =>
  some.length === others.length && some.every((node, index) => node === others[index])

/**
 * The pads of `field` that `components` place, `keeps` said of each statement
 * as declared, one chain for those bound by the same data sources.
 */
export const padChainsOf = (
  components: Page['components'],
  field: string,
  keeps: (statement: string) => boolean
): readonly PadChain[] =>
  placedIn(components).reduce<readonly PadChain[]>((chains, { node, line }) => {
    if (node['type'] !== 'signature-pad' || node['field'] !== field) return chains
    const statement = typeof node['statement'] === 'string' ? node['statement'] : ''
    if (!keeps(statement)) return chains
    const bound = boundOf(line)
    const known = chains.find((chain) => sameNodes(chain.bound, bound))
    const chain = {
      statements: [...(known?.statements ?? []), statement],
      path: new Set([...(known?.path ?? []), ...line]),
      bound,
    }
    return known === undefined
      ? [...chains, chain]
      : chains.map((entry) => (entry === known ? chain : entry))
  }, [])

/** What holds the place of a component the pads do not need. */
const PLACEHOLDER = { type: 'container', children: [] } as const

/** `node` without its condition on the page's address, which a signature does not carry. */
const withoutAddressGate = (node: Raw): Raw => {
  const strip = (holder: Raw): Raw => {
    const { visibility } = holder
    if (!isRecord(visibility) || visibility['query'] === undefined) return holder
    const { query: _query, ...others } = visibility
    return { ...holder, visibility: others }
  }
  const own = strip(node)
  return isRecord(own['props']) ? { ...own, props: strip(own['props']) } : own
}

/** The buttons, rows and menus opening an overlay, when one of `path` is an overlay. */
const openersFor = (placed: readonly Placed[], path: ReadonlySet<Raw>): readonly Placed[] =>
  [...path].some((node) => overlayIdOf(node) !== undefined)
    ? placed.filter(({ node }) => collectOverlayTargets([ownFieldsOf(node)]).size > 0)
    : []

/**
 * The sections, bound to nothing around them, whose missing record is the
 * page's own not-found: those reading ONE record by a segment of the address.
 */
const deciders = (
  placed: readonly Placed[],
  decides: (binding: Raw) => boolean
): readonly Placed[] =>
  placed.filter(
    ({ node, line }) =>
      isRecord(node['dataSource']) && boundOf(line).length === 1 && decides(node['dataSource'])
  )

/** How the data sources of one chain are asked for the record a pad is for. */
export interface ChainBindings {
  /** The data source of each bound component of the chain, as asked. */
  readonly of: ReadonlyMap<Raw, Raw>
  /** The page's own data source or collection, as asked. */
  readonly page: Pick<Page, 'dataSource' | 'collection'>
  /** The page's own record read among the rows it may be, when the address alone names it. */
  readonly pageRows?: Raw | undefined
}

/**
 * `page` left with `chain`, its data sources asked as `bindings` says: the
 * components on the way to the pads, the openers of a dialog holding one and
 * the sections `decides` names, every other one an empty container in the same
 * place, so a tab or a step keeps its own.
 */
export const pageAround = (
  page: Page,
  chain: PadChain,
  bindings: ChainBindings,
  decides: (binding: Raw) => boolean
): Page => {
  const placed = placedIn(page.components)
  const kept = new Set([
    ...chain.path,
    ...[...openersFor(placed, chain.path), ...deciders(placed, decides)].flatMap(
      ({ line }) => line
    ),
  ])
  const keep = (entry: unknown): unknown => {
    if (!isRecord(entry)) return entry
    if (!kept.has(entry)) return PLACEHOLDER
    const dataSource = bindings.of.get(entry)
    const node = withoutAddressGate(dataSource === undefined ? entry : { ...entry, dataSource })
    return rewritePlaces(node, [['children'], ...placesBesideChildrenOf(node)], (entries) =>
      entries.map(keep)
    )
  }
  const components = page.components.map(keep)
  const { name, path, languages, meta, access, vars } = page
  const lang = meta?.lang
  return {
    ...{ name, path, languages, access, vars, ...bindings.page },
    ...(lang === undefined ? {} : { meta: { title: '', lang } }),
    components:
      bindings.pageRows === undefined
        ? components
        : [{ type: 'container', dataSource: bindings.pageRows, children: components }],
  } as Page
}

/** The ids `template` names once its references are filled: `sign-$record.id` names `sign-7`. */
const namedBy = (template: string): RegExp =>
  new RegExp(
    `^${template
      .split(/\$[\w.]+/)
      .map((text) => text.replace(/[^\w\s]/g, '\\$&'))
      .join('.*')}$`
  )

/**
 * `drawn` less every dialog the record's own conditions left no button to open:
 * the page's rule ({@link withoutUnopenedOverlays}), a dialog and its button
 * naming the record in their id included, as those of a list's rows do.
 */
export const withinReach = (
  written: Page['components'],
  drawn: Page['components']
): Page['components'] => {
  const templates = [...collectOverlayTargets(written)].filter((id) => id.includes('$'))
  const patterns = templates.map(namedBy)
  const opened = placedIn(drawn)
    .map(({ node }) => overlayIdOf(node))
    .filter((id) => id !== undefined && patterns.some((pattern) => pattern.test(id)))
  const openers = opened.map((component) => ({
    ...{ type: 'button', action: { action: 'openDialog', component } },
  }))
  return withoutUnopenedOverlays<readonly unknown[]>(
    [...written, ...openers],
    drawn
  ) as Page['components']
}

/** One pad as a page drew it. */
export interface DrawnPad {
  readonly table: string
  readonly recordId: string
  readonly statement: string
}

/** The pads of `field` in a drawn tree, each with the record it is drawn for. */
export const padsDrawnIn = (tree: unknown, field: string): readonly DrawnPad[] => {
  if (Array.isArray(tree)) return tree.flatMap((entry: unknown) => padsDrawnIn(entry, field))
  if (!isRecord(tree)) return []
  const { type, props, statement } = tree
  if (type !== 'signature-pad') {
    return Object.values(tree).flatMap((value) => padsDrawnIn(value, field))
  }
  if (tree['field'] !== field || !isRecord(props)) return []
  const { _recordTable: table, _recordId: recordId } = props
  if (typeof table !== 'string' || recordId === undefined || recordId === null) return []
  return [
    {
      ...{ table, recordId: String(recordId) },
      statement: typeof statement === 'string' ? statement : '',
    },
  ]
}
