/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { componentFields } from './component-rewrite'

/**
 * Whether a page node NAMES a component template rather than being a component.
 *
 * ─── WHY THE VALUE AND NOT THE KEY ─────────────────────────────────────────
 *
 * Every pass over a page's component list has to skip the two reference forms,
 * `{ component: 'name' }` and `{ $ref: 'name' }`. Testing `'component' in node`
 * is not enough: `specimen` draws the component held in its `component` field,
 * and that field holds a COMPONENT, not a name. Under the key test every specimen
 * would read as a reference to a template called `[object Object]`, and render a
 * red "Component not found" box.
 *
 * The discriminant is therefore the VALUE's type. Both reference schemas type
 * their field as `Schema.String`, so a string means a name and anything else
 * means a component — decidable from the node alone, with no schema lookup.
 *
 * ─── WHERE THIS IS USED, AND WHERE IT IS DELIBERATELY NOT ──────────────────
 *
 * At the sites where a wrong answer is user-visible: the renderer's own dispatch,
 * the `componentName` / `data-testid` derivation, the visibility filter, the Open
 * Graph meta extraction, and the data-source resolver's island-stamping walk,
 * since a specimen may draw a client-fetching `list`.
 *
 * The remaining `'component' in item` tests — in the TOC, collection and
 * record-binding resolvers — all RETURN THE ITEM UNCHANGED on a match, so a
 * specimen is merely skipped by passes it has no use for. Narrowing one of them
 * changes what that pass descends into: narrow it when a spec needs the descent.
 */

/** The two shapes that name a template. */
interface ReferenceShape {
  readonly component?: unknown
  readonly $ref?: unknown
}

/**
 * Whether this node is a component REFERENCE.
 *
 * @param node - Any page-component-list entry.
 * @returns `true` when it names a template, `false` when it is a component.
 */
export const isComponentReferenceNode = (node: unknown): boolean => {
  if (typeof node !== 'object' || node === null) return false
  const candidate = node as ReferenceShape
  return typeof candidate.component === 'string' || typeof candidate.$ref === 'string'
}

/**
 * The render-time field an EXPANDED reference carries: the template name and
 * the variables it was placed with.
 *
 * `expandPageReferences` inlines every `{ component: name }` / `{ $ref: name }`
 * of a page before the page passes run, so the node the renderer finally draws
 * is no longer a reference — but the template name is still what the rendered
 * element is NAMED by (`data-component`, the `component-<name>` test id, the
 * Open Graph meta a template declares). It travels here, beside `props`, where
 * nothing is spread into the DOM.
 */
export const EXPANDED_REFERENCE_KEY = '_expandedReference'

/** What an expanded reference remembers about the reference it replaced. */
export interface ExpandedReference {
  readonly name: string
  readonly vars: Readonly<Record<string, unknown>> | undefined
  /** Set when the template declares `render: transparent`: nothing on the page is named by it. */
  readonly transparent?: true
}

/**
 * The template an expanded node was placed from, or `undefined` for a node
 * that was written inline.
 */
export const expandedReferenceOf = (node: unknown): ExpandedReference | undefined => {
  if (typeof node !== 'object' || node === null) return undefined
  const marker = componentFields(node)[EXPANDED_REFERENCE_KEY]
  if (typeof marker !== 'object' || marker === null) return undefined
  const { name } = marker as { readonly name?: unknown }
  return typeof name === 'string' ? (marker as ExpandedReference) : undefined
}

/**
 * The expanded reference a node is NAMED by: {@link expandedReferenceOf},
 * except for a transparent template, whose root draws exactly what its tree
 * draws inline — no template name, no template type, and the test id its
 * position gives it.
 */
export const namingReferenceOf = (node: unknown): ExpandedReference | undefined => {
  const expanded = expandedReferenceOf(node)
  return expanded?.transparent === true ? undefined : expanded
}

/**
 * The template name a node stands for — a reference's own name, or the name
 * an expanded reference remembers. `undefined` for an inline component, and
 * for a transparent template's root, which is neither named nor counted.
 */
export const referenceNameOf = (node: unknown): string | undefined => {
  if (isComponentReferenceNode(node)) {
    const candidate = node as { readonly component?: unknown; readonly $ref?: unknown }
    return typeof candidate.component === 'string'
      ? candidate.component
      : (candidate.$ref as string)
  }
  return namingReferenceOf(node)?.name
}
