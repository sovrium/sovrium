/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inlines every component reference of a page BEFORE the page passes run.
 *
 * ─── WHY ONE EXPANSION AND NOT A FIX PER PASS ──────────────────────────────
 *
 * A page names a reusable template by `{ component: 'name' }` or
 * `{ $ref: 'name', vars }`, and until this pass the RENDERER was the only thing
 * that ever looked inside one — long after every page pass had run. Each pass
 * that walks the tree (table of contents, drawer dispatch, data-bound islands,
 * derived breadcrumbs, form pre-fill, the `$query` / `$app` / route-param
 * substitutions) returned a reference untouched, so a template placed by name
 * silently behaved differently from the same markup written inline: a TOC that
 * listed nothing, a list with no island, a drawer the row click could not find.
 * Every new pass would have repeated it. Expanding the references once, at the
 * front of the pipeline, makes "placed by reference" and "written inline" the
 * same tree for every pass that exists and every one still to be written.
 *
 * ─── WHAT A REFERENCE STILL CARRIES ────────────────────────────────────────
 *
 * The template name names the rendered element (`data-component`, the
 * `component-<name>` test id, a template's Open Graph meta), so each expanded
 * root remembers it under {@link EXPANDED_REFERENCE_KEY}, and the renderer reads
 * it back from there rather than from the reference.
 *
 * ─── WHAT IS LEFT A REFERENCE ──────────────────────────────────────────────
 *
 * A reference to a template that does not exist (the renderer draws its error
 * box and lists the available names), and a reference that would recurse into
 * a template already being expanded on the same path. Both reach the renderer
 * exactly as before.
 *
 * ─── THE SLOTS ─────────────────────────────────────────────────────────────
 *
 * A template node may write `children: $children` (the default slot) or
 * `children: $slots.<name>` (a named slot); the placement's own `children`
 * and `slots.<name>` are put there AFTER the template's vars are substituted,
 * so the vars never reach them, and they are expanded on the placement's path
 * — they are the page's components, in the page's position, for every later
 * pass.
 *
 * ─── WHAT IS DESCENDED ─────────────────────────────────────────────────────
 *
 * Every component list the renderer draws: a node's own `children`, each slot
 * its type declares (a card's `footer` and `action`, an item's `header` …, read
 * from the slot table through `walkComponentSlots`, never restated here) and
 * each `responsive` breakpoint's `children`, and a card template's lists (a
 * board's `card.children`, a gallery's `galleryCard.children` and its hover
 * overlay), whose `$record.*` tokens stay for each card and whose data
 * components are left out. A field that happens to hold a
 * `{ component }` shape elsewhere (a specimen's `subject`) is not a child. Every
 * one of those lists is rendered server-side, so a reference left unexpanded in
 * any of them would reach the renderer AFTER the page passes (the visibility
 * gates, the record substitution) and be drawn as none of them saw it.
 */

import { isDataComponent } from '@/domain/models/app/pages/components/component-types/data/card-slot-validation'
import { EXPORT_NODE_ID_KEY, exportNodeIdOf } from '@/domain/models/app/pages/node-identity'
import { extractComponentReference } from '@/presentation/render/registry/component-reference-handler'
import { resolveComponent } from '@/presentation/render/registry/component-resolution'
import { stampAsWritten } from '@/presentation/render/resolve/authored-empty-text'
import {
  EXPANDED_REFERENCE_KEY,
  isComponentReferenceNode,
} from '@/presentation/render/resolve/component-reference'
import {
  entryAsComponent,
  rewriteComponent,
  type ComponentEntry,
} from '@/presentation/render/resolve/component-rewrite'
import {
  rewriteComponentSlots,
  rewriteTemplateLists,
} from '@/presentation/render/resolve/component-slot-walk'
import {
  fillTemplateSlot,
  placementChildrenOf,
  placementSlotsOf,
} from '@/presentation/render/resolve/component-template-slot'
import type { Components } from '@/domain/models/app/components'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

type Item = ComponentEntry

/** Expand one reference, or hand it back when it cannot be expanded. */
function expandReference(
  item: SimpleComponentReference | ComponentReference,
  templates: Components,
  path: ReadonlySet<string>
): Item {
  const { refName, vars } = extractComponentReference(item)
  if (path.has(refName)) return item
  const template = templates.find((candidate) => candidate.name === refName)
  if (template === undefined) return item
  const resolved = resolveComponent(refName, templates, vars)
  if (resolved === undefined) return item
  const expanded = expandComponent(resolved.component, templates, new Set([...path, refName]))
  // The slotted components are the PAGE's: expanded on the placement's own
  // path (not the template's), never given the template's vars.
  const slotted = expandItems(placementChildrenOf(item) as readonly Item[], templates, path)
  const named = Object.fromEntries(
    Object.entries(placementSlotsOf(item)).map(([name, items]) => [
      name,
      expandItems(items as readonly Item[], templates, path),
    ])
  )
  const filled = fillTemplateSlot(expanded, slotted, named)
  // A page export's node id names the PLACEMENT, so the expanded root carries it.
  const exportNodeId = exportNodeIdOf(item)
  return rewriteComponent(filled, {
    [EXPANDED_REFERENCE_KEY]: {
      name: resolved.name,
      vars,
      ...(template.render === 'transparent' && { transparent: true }),
    },
    ...(exportNodeId !== undefined && { [EXPORT_NODE_ID_KEY]: exportNodeId }),
  })
}

/** Expand a node and, recursively, every reference among its `children`. */
function expandNode(item: Item, templates: Components, path: ReadonlySet<string>): Item {
  if (typeof item !== 'object' || item === null) return item
  if (isComponentReferenceNode(item)) {
    return expandReference(item as SimpleComponentReference | ComponentReference, templates, path)
  }
  return expandComponent(entryAsComponent(item), templates, path)
}

/**
 * Expand every reference among a component's own `children`, each of its
 * declared slots and each breakpoint's `children` (`walkComponentSlots`).
 */
function expandComponent(
  component: Component,
  templates: Components,
  path: ReadonlySet<string>
): Component {
  return rewriteComponentSlots(
    expandCards(expandOwnChildren(component, templates, path), templates, path),
    (entries) => expandItems(entries, templates, path)
  )
}

/**
 * The references a board's, a gallery's or a carousel's card template places
 * (`card.children`, `galleryCard.children`, its `hoverOverlay.children`): a
 * template is expanded with its variables, and the `$record.*` tokens they
 * carry stay for the island to fill per card. A specimen's `component` is a
 * subject shown as written, never expanded.
 */
function expandCards(
  component: Component,
  templates: Components,
  path: ReadonlySet<string>
): Component {
  if (component.type === 'specimen') return component
  return rewriteTemplateLists(component, (entries) =>
    withoutDataComponents(expandItems(entries, templates, path))
  )
}

/**
 * A card list with every data component a template brought in left out, at
 * any depth: a card draws components bound to its own record, as earlier
 * releases drew it. One written in the card is refused before it gets here.
 * By reference when nothing was left out.
 */
function withoutDataComponents(entries: readonly Item[]): readonly Item[] {
  const kept = entries.flatMap((entry): readonly Item[] => {
    if (typeof entry !== 'object' || entry === null) return [entry]
    if (isDataComponent(entry)) return []
    const { children } = entry as { readonly children?: unknown }
    if (!Array.isArray(children)) return [entry]
    const inner = withoutDataComponents(children as readonly Item[])
    return [inner === children ? entry : ({ ...entry, children: inner } as Item)]
  })
  return kept.length === entries.length && kept.every((entry, index) => entry === entries[index])
    ? entries
    : kept
}

/** Expand the references among a node's own `children`. */
function expandOwnChildren(
  component: Component,
  templates: Components,
  path: ReadonlySet<string>
): Component {
  const { children } = component
  if (!Array.isArray(children) || children.length === 0) return component
  const expandedChildren = expandItems(children, templates, path)
  return expandedChildren === children
    ? component
    : rewriteComponent(component, { children: expandedChildren })
}

/** Identity-preserving map: an unchanged list comes back by reference. */
function expandItems(
  items: readonly Item[],
  templates: Components,
  path: ReadonlySet<string>
): readonly Item[] {
  const expanded = items.map((item) => expandNode(item, templates, path))
  return expanded.some((item, index) => item !== items[index]) ? expanded : items
}

/**
 * Inline every resolvable component reference in a component list.
 *
 * @param components - A page's component list (or any subtree of one)
 * @param templates - `app.components`, the templates references name
 * @returns The list with each reference replaced by its expanded template; the
 *   same array when there was nothing to expand
 */
function expandComponentReferences(
  components: Page['components'],
  templates: Components | undefined
): Page['components'] {
  if (!components || !templates || templates.length === 0) return components
  return expandItems(
    components as readonly Item[],
    templates,
    new Set<string>()
  ) as Page['components']
}

/**
 * The page with its references expanded — see the module note. Returns the
 * same page object when it names no template.
 */
function expandPageReferences(page: Page, templates: Components | undefined): Page {
  const components = expandComponentReferences(page.components, templates)
  return components === page.components ? page : { ...page, components }
}

/**
 * {@link expandPageReferences} over a route match, passing a miss through —
 * the shape `renderPageByPath` holds at the point the page is first read. The
 * texts written empty and the HTML files named in full are stamped on the
 * expanded tree, the one moment they can still be told from what a reference
 * will resolve to (`authored-empty-text.ts`, `written-html-source.ts`).
 */
export function expandMatchedPageReferences<T extends { readonly page: Page }>(
  match: T | undefined,
  templates: Components | undefined
): T | undefined {
  if (match === undefined) return undefined
  const page = stampAsWritten(expandPageReferences(match.page, templates))
  return page === match.page ? match : { ...match, page }
}
