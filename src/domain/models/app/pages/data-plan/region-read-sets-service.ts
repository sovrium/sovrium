/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { canonicalJson, type CanonicalJsonValue } from '@/domain/kernel/format/canonical-json'

/**
 * The regions of a page: each component the server draws from a read, with
 * everything inside it, named by an id that says nothing, and the tables its
 * drawing reads. Compiled from the page's config alone, so the same config
 * always yields the same regions, for every reader.
 *
 * - **A region is the bound component itself**, never a container around it.
 *   Regions do not nest: a bound component inside a region belongs to it, and
 *   what it reads is added to the region's own reads.
 * - **The id** is a digest of the page's path pattern, the component's place in
 *   the page's tree and its config: 16 base64url characters. It changes when
 *   the component, its config or its place changes.
 * - **The reads** stay where they are compiled. Only the id is written on the
 *   drawn element ({@link REGION_ATTRIBUTE}).
 */

/** The attribute a region's element carries: its id. */
export const REGION_ATTRIBUTE = 'data-sovrium-region'

/** How many characters a region id holds. */
const REGION_ID_LENGTH = 16

/** One region of a page. */
export interface CompiledRegion {
  readonly id: string
  /** The tables its drawing reads; `undefined` when they are not known, so every write concerns it. */
  readonly reads: readonly string[] | undefined
}

/** One component of a page's tree, as far as regions go. */
type RegionNode = Readonly<Record<string, unknown>>

/**
 * What a component's own binding reads: `undefined` for a component bound to
 * nothing, the tables of a table binding, `'unknown'` for any other binding.
 */
export type BindingReads = readonly string[] | 'unknown' | undefined

/** How a page's components are read into regions. */
export interface RegionRules {
  /** Whether the server draws this component from a read: it is then a region. */
  readonly isRegion: (node: RegionNode) => boolean
  /** What this component's own binding reads. */
  readonly readsOf: (node: RegionNode) => BindingReads
}

const isNode = (value: unknown): value is RegionNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const childrenOf = (node: RegionNode): readonly unknown[] =>
  Array.isArray(node['children']) ? (node['children'] as readonly unknown[]) : []

/** The id of the region at `position` of the page at `pathPattern`, drawn from `config`. */
export const regionIdOf = (
  pathPattern: string,
  position: readonly number[],
  config: unknown
): string =>
  createHash('sha256')
    .update(canonicalJson([pathPattern, [...position], config as CanonicalJsonValue]))
    .digest('base64url')
    .slice(0, REGION_ID_LENGTH)

/** Everything a region's drawing reads: its own binding and every binding inside it. */
const readsWithin = (node: RegionNode, rules: RegionRules): CompiledRegion['reads'] => {
  const own = rules.readsOf(node)
  const inner = childrenOf(node)
    .filter(isNode)
    .map((child) => readsWithin(child, rules))
  if (own === 'unknown' || inner.includes(undefined)) return undefined
  return [...new Set([...(own ?? []), ...inner.flatMap((reads) => reads ?? [])])]
}

/** A page's components, each region stamped with its id, and the regions in page order. */
export interface StampedRegions<T> {
  readonly components: readonly T[]
  readonly regions: readonly CompiledRegion[]
}

const stampIn = (
  nodes: readonly unknown[],
  at: { readonly pathPattern: string; readonly position: readonly number[] },
  rules: RegionRules
): StampedRegions<unknown> => {
  const walked = nodes.map((node, index): StampedRegions<unknown> => {
    if (!isNode(node)) return { components: [node], regions: [] }
    const position = [...at.position, index]
    if (rules.isRegion(node)) {
      const id = regionIdOf(at.pathPattern, position, node)
      const props = isNode(node['props']) ? node['props'] : {}
      return {
        components: [{ ...node, props: { ...props, [REGION_ATTRIBUTE]: id } }],
        regions: [{ id, reads: readsWithin(node, rules) }],
      }
    }
    const children = childrenOf(node)
    if (children.length === 0) return { components: [node], regions: [] }
    const inner = stampIn(children, { ...at, position }, rules)
    return inner.regions.length === 0
      ? { components: [node], regions: [] }
      : { components: [{ ...node, children: inner.components }], regions: inner.regions }
  })
  return {
    components: walked.flatMap((entry) => entry.components),
    regions: walked.flatMap((entry) => entry.regions),
  }
}

/**
 * `components` with each region stamped ({@link REGION_ATTRIBUTE} among its
 * `props`), and the page's regions in page order. A tree holding no region
 * comes back by reference.
 */
export function stampRegions<T>(
  pathPattern: string,
  components: readonly T[] | undefined,
  rules: RegionRules
): StampedRegions<T> {
  const stamped = stampIn(components ?? [], { pathPattern, position: [] }, rules)
  return stamped.regions.length === 0
    ? { components: components ?? [], regions: [] }
    : (stamped as StampedRegions<T>)
}

/**
 * What a regions request asks for: the tables a write changed, and regions by
 * id. The tables are those its reader may read: whoever builds this drops any
 * other name first, so a name that is no table she reads concerns no region.
 */
export interface RegionsAsked {
  readonly tables: readonly string[]
  readonly ids: readonly string[]
}

const sameTable = (left: string, right: string): boolean =>
  left.toLowerCase() === right.toLowerCase()

/**
 * The regions of a page a request concerns, in page order: each one whose
 * reads meet one of the tables asked (a region whose reads are not known is
 * concerned by any table asked, and by none when no table is), and each one
 * asked for by its id. `missing` are the ids asked for that the page does not
 * compile. A table no region reads is ignored.
 */
export function regionsConcerned(
  regions: readonly CompiledRegion[],
  asked: RegionsAsked
): { readonly ids: readonly string[]; readonly missing: readonly string[] } {
  const known = new Set(regions.map((region) => region.id))
  const named = new Set(asked.ids)
  const written = (region: CompiledRegion): boolean =>
    asked.tables.length > 0 &&
    (region.reads === undefined ||
      region.reads.some((table) => asked.tables.some((name) => sameTable(name, table))))
  return {
    ids: regions
      .filter((region) => named.has(region.id) || written(region))
      .map((region) => region.id),
    missing: [...named].filter((id) => !known.has(id)),
  }
}
