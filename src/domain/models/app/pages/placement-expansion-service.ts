/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page's components with every placement of a template replaced by what it
 * draws, for a press of one of the page's buttons to be judged on.
 *
 * The page renderer inlines the same placements before its own passes
 * (`component-reference-expansion.ts`), and the two share what decides the
 * outcome: the values a placement gives its template
 * (`placed-template-service.ts`), what fills the template's slots
 * (`template-slot-service.ts`), the places a component keeps others in
 * (`component-places-service.ts`) and what a card leaves out
 * ({@link withoutDataComponents}). A placement that names no template, or one
 * already being drawn on the same path, draws nothing.
 *
 * ─── WHAT A PLACEMENT'S VALUES NEVER SUPPLY ────────────────────────────────
 *
 * WHICH automation, summary or export a button starts is read off the config
 * as written: an action whose target only a placement's values name is left out
 * ({@link withoutSuppliedTargets}), so no press reaches it. Everything else —
 * who a component is shown to, which dialog a button opens — reads as drawn.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  cardListsOf,
  placesBesideChildrenOf,
  referencedTemplateName,
  rewritePlaces,
} from './component-places-service'
import { findTemplate, type Templates } from './component-tree-has-type'
import { isDataComponent } from './components/component-types/data/card-slot-validation'
import { filledTemplate, placementValuesOf } from './placed-template-service'
import { fillTemplateSlot, placementChildrenOf, placementSlotsOf } from './template-slot-service'

type Node = Readonly<Record<string, unknown>>

/**
 * A card list with every data component left out, at any depth: a card draws
 * components bound to its own record. By reference when nothing was left out.
 */
export function withoutDataComponents<T>(entries: readonly T[]): readonly T[] {
  const kept = entries.flatMap((entry): readonly T[] => {
    if (typeof entry !== 'object' || entry === null) return [entry]
    if (isDataComponent(entry)) return []
    const { children } = entry as { readonly children?: unknown }
    if (!Array.isArray(children)) return [entry]
    const inner = withoutDataComponents(children as readonly unknown[])
    return [inner === children ? entry : { ...entry, children: inner }]
  })
  return kept.length === entries.length && kept.every((entry, index) => entry === entries[index])
    ? entries
    : kept
}

/** The page actions a press names a target of, and the keys that name it. */
const PAGE_ACTIONS: ReadonlySet<unknown> = new Set([
  'openAiSummary',
  'openAiDrafts',
  'openEmailExport',
])
const TARGET_KEYS = ['name', 'table', 'view', 'agent'] as const

const isPressedAction = (value: Node): boolean =>
  value['type'] === 'automation' || PAGE_ACTIONS.has(value['action'])

const namesPlaceholder = (action: Node): boolean =>
  TARGET_KEYS.some((key) => typeof action[key] === 'string' && action[key].includes('$'))

/** `value` with each pressed action `refuses` replaced by one that starts nothing. */
const withoutActions = (value: unknown, refuses: (action: Node) => boolean): unknown => {
  if (Array.isArray(value)) return value.map((entry) => withoutActions(entry, refuses))
  if (!isRecord(value)) return value
  if (isPressedAction(value) && refuses(value)) return {}
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => [key, withoutActions(held, refuses)])
  )
}

/** A template and the values one placement gives it, less the targets those values supply. */
const withoutSuppliedTargets = (template: Node, values: Node | undefined): Node =>
  filledTemplate(
    withoutActions(template, namesPlaceholder) as Node,
    values === undefined ? undefined : (withoutActions(values, () => true) as Node)
  )

/** What one placement draws. */
const drawnFrom = (
  placement: Node,
  name: string,
  templates: Templates,
  path: ReadonlySet<string>
): readonly unknown[] => {
  const template = path.has(name) ? undefined : findTemplate(templates, name)
  if (!isRecord(template)) return []
  const body = withoutSuppliedTargets(template, placementValuesOf(placement))
  const inside = new Set([...path, name])
  // What the page passes is the page's own: drawn on the placement's path, and
  // never given the template's values.
  const slotted = drawnItems(placementChildrenOf(placement), templates, path)
  const named = Object.fromEntries(
    Object.entries(placementSlotsOf(placement)).map(([slot, items]) => [
      slot,
      drawnItems(items, templates, path),
    ])
  )
  return drawnItems([body], templates, inside).map((node) => fillTemplateSlot(node, slotted, named))
}

/** One inline node with the placements it keeps drawn. */
const drawnNode = (node: Node, templates: Templates, path: ReadonlySet<string>): Node => {
  const type = typeof node['type'] === 'string' ? node['type'] : ''
  const cards = new Set(cardListsOf(type).map((place) => place.join('.')))
  const places = [['children'], ...placesBesideChildrenOf(node)]
  return rewritePlaces(node, places, (entries, position) => {
    const drawn = drawnItems(entries, templates, path)
    return cards.has(position) ? withoutDataComponents(drawn) : drawn
  })
}

/**
 * `items` with every placement replaced by what it draws, at any depth.
 *
 * @param items - A page's components, or any list of them
 * @param templates - `app.components`, the templates a placement names
 * @param path - The templates being drawn on the way here, never entered again
 */
export const drawnItems = (
  items: readonly unknown[],
  templates: Templates,
  path: ReadonlySet<string> = new Set()
): readonly unknown[] =>
  items.flatMap((item) => {
    if (!isRecord(item)) return [item]
    const name = referencedTemplateName(item)
    return name === undefined
      ? [drawnNode(item, templates, path)]
      : drawnFrom(item, name, templates, path)
  })
