/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `round-trip.ts --mode migrate`: structural G3 between a SOURCE tool's page
 * export and the config a migration produced from it. Types, ranks and counts
 * only — never pixels: a migrated page is drawn by Sovrium's renderer on
 * Sovrium's tokens, so a raster of the source tool's page is not a target it
 * should reach.
 *
 * Both sides are read as a tree of typed components, flattened in document
 * (pre-)order, and joined by the G3 rule `structure-report.ts` applies
 * everywhere: the n-th `<type>` against the n-th `<type>` (`diffSides`). A
 * row compares the number of components nested inside it and its position;
 * geometry is zeroed on both sides, so `delta` is always 0 and a row is clean
 * when its count and its rank agree.
 *
 * - **The migrated side** is the design tree the engine itself exports for the
 *   page (`pages/<name>.tree.json` of `sovrium design-system --format bundle
 *   --pages`): exactly the nodes the config declares, with no server boot.
 * - **The source side** is the tool's exported page, read through a SOURCE
 *   SELECTOR file: which elements are components, the attribute naming each
 *   one's type, and the vocabulary from the tool's type names to Sovrium's.
 *   A source type the vocabulary does not map keeps its own name, so it reads
 *   as a row only the source has — an unmapped component, which is the finding.
 *
 * The converter that writes the migrated config does not exist yet; the mode
 * is held to a hand-made fixture pair (`round-trip/migrate-fixture/`).
 */

import { matchedTreeOf, type TreeNode } from './round-trip-gates'
import { diffSides, type PageDiff, type SideStructure } from './structure-report'

/** How a source tool's page export names its components. */
export interface SourceSelectors {
  /** CSS selector of a component element (`[data-w-type]`). */
  readonly section: string
  /** The attribute holding its type name (`data-w-type`). */
  readonly name: string
  /** Source type → Sovrium component type. Unmapped types keep their name. */
  readonly vocabulary: Readonly<Record<string, string>>
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Decode a source selector file, naming the first key that is wrong. */
export const parseSourceSelectors = (raw: unknown, origin: string): SourceSelectors => {
  if (!isRecord(raw)) throw new Error(`${origin}: expected an object`)
  const { section, name, vocabulary } = raw
  if (typeof section !== 'string' || section === '')
    throw new Error(`${origin}: \`section\` must be a CSS selector`)
  if (typeof name !== 'string' || name === '')
    throw new Error(`${origin}: \`name\` must be an attribute name`)
  if (vocabulary !== undefined && !isRecord(vocabulary))
    throw new Error(`${origin}: \`vocabulary\` must map source types to Sovrium types`)
  const entries = Object.entries(vocabulary ?? {})
  const bad = entries.find(([, value]) => typeof value !== 'string')
  if (bad !== undefined) throw new Error(`${origin}: \`vocabulary.${bad[0]}\` must be a string`)
  return { section, name, vocabulary: Object.fromEntries(entries) as Record<string, string> }
}

/** A typed tree node, ids dropped: what migrate G3 compares. */
export interface TypedNode {
  readonly type: string
  readonly children: readonly TypedNode[]
}

/** The source page's component tree, types mapped through the vocabulary. */
export const sourceTreeOf = (html: string, selectors: SourceSelectors): readonly TypedNode[] => {
  const matched = matchedTreeOf(html, selectors.section, selectors.name)
  const childrenOf = (parent: number | null): readonly TypedNode[] =>
    matched.flatMap((node, index) =>
      node.parentIndex === parent
        ? [{ type: selectors.vocabulary[node.name] ?? node.name, children: childrenOf(index) }]
        : []
    )
  return childrenOf(null)
}

/** The migrated page's design tree (`*.tree.json` nodes), as typed nodes. */
export const designTreeOf = (nodes: readonly TreeNode[]): readonly TypedNode[] =>
  nodes.map((node) => ({ type: node.type ?? '?', children: designTreeOf(node.children ?? []) }))

const descendantsOf = (node: TypedNode): number =>
  node.children.reduce((sum, child) => sum + 1 + descendantsOf(child), 0)

/** One side as G3 rows: pre-order, named by type, counting what is nested inside. */
export const structuralSideOf = (
  slug: string,
  side: 'console' | 'board',
  tree: readonly TypedNode[]
): SideStructure => {
  const flat = (nodes: readonly TypedNode[]): readonly TypedNode[] =>
    nodes.flatMap((node) => [node, ...flat(node.children)])
  return {
    slug,
    side,
    sections: flat(tree).map((node) => ({
      id: null,
      title: node.type,
      top: 0,
      height: 0,
      drawings: descendantsOf(node),
    })),
    totalHeight: 0,
  }
}

/**
 * Migrate G3 for one page: the migrated config (the `console` side of the
 * join) against the source export (the `board` side, the reference).
 */
export const migrateDiffOf = (
  slug: string,
  migrated: readonly TypedNode[],
  source: readonly TypedNode[]
): PageDiff =>
  diffSides(
    structuralSideOf(slug, 'console', migrated),
    structuralSideOf(slug, 'board', source),
    slug
  )
