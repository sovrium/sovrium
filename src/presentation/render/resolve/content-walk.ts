/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The walk over content the resolver does not resolve component by component:
 * the rows a section draws (`row-caller-stamp.ts`) and what a drawer bound to a
 * record holds (`drawn-for-reader.ts`). It reaches every component standing on
 * a table at any depth of layout — among children, in a slot, in a breakpoint,
 * in a specimen — and hands it to the rule of that content, which answers with
 * the component as its reader may see it, or leaves it out.
 */

import { labelsFollowingChildren } from '@/domain/models/app/pages/component-prune-service'
import { isComponentReferenceNode } from './component-reference'
import { componentField, entryAsComponent, rewriteComponent } from './component-rewrite'
import { resolvePlacedLists } from './nested-placements'
import { isDroppedWithheld, isReadWithheld } from './withheld-component'
import type { ComponentListEntry } from './component-slot-walk'
import type { Component } from '@/domain/models/app/pages/components'

/** The answer that a component leaves the content it is in. */
export const LEFT_OUT: unique symbol = Symbol('left out for its reader')

/** What a component standing on a table becomes for its reader, its own content included. */
export type ContentRule = (node: Component) => Promise<Component | typeof LEFT_OUT>

type Walked = ComponentListEntry | typeof LEFT_OUT

/** Whether a component reads a table, or writes to one it names: a form with no binding does. */
const standsOnTable = (node: Component): boolean =>
  componentField(node, 'dataSource') !== undefined || node.type === 'form'

async function walkEntry(entry: ComponentListEntry, rule: ContentRule): Promise<Walked> {
  if (typeof entry === 'string' || isComponentReferenceNode(entry)) return entry
  const node = entryAsComponent(entry)
  if (isDroppedWithheld(node)) return LEFT_OUT
  if (isReadWithheld(node)) return entry
  return (standsOnTable(node) ? rule(node) : walkContent(node, rule)) as Promise<Walked>
}

const isKept = (walked: Walked): walked is ComponentListEntry => walked !== LEFT_OUT

/** One list of entries walked, less those left out; the same array when nothing changed. */
async function walkList(
  entries: readonly ComponentListEntry[],
  rule: ContentRule
): Promise<readonly ComponentListEntry[]> {
  const walked = await Promise.all(entries.map((entry) => walkEntry(entry, rule)))
  return walked.every((entry, index) => entry === entries[index]) ? entries : walked.filter(isKept)
}

/** `host` with its children walked, a tab or a step left out taking its label with it. */
async function walkChildren(host: Component, rule: ContentRule): Promise<Component> {
  const { children } = host
  if (children === undefined) return host
  const walked = await Promise.all(children.map((entry) => walkEntry(entry, rule)))
  if (walked.every((entry, index) => entry === children[index])) return host
  return rewriteComponent(host, {
    children: walked.filter(isKept),
    ...labelsFollowingChildren(host, walked, isKept),
  })
}

/** `host` with every component standing on a table in it answered by `rule`; itself when none changed. */
export async function walkContent(host: Component, rule: ContentRule): Promise<Component> {
  const walked = await resolvePlacedLists(await walkChildren(host, rule), (entries) =>
    walkList(entries, rule)
  )
  // The walk answers for lists alone, never for the page.
  return walked as Component
}
