/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  isFillAction,
  isSeekAction,
} from '@/presentation/render/elements/button-page-action-builders'
import { extractComponentMetaFromSections } from '@/presentation/render/page/extract-component-meta'
// Island-runtime detection lives in page-island-detection.ts (extracted on main);
// this file keeps only interactive-runtime detection, which shares the same
// reference-aware walker so a template-hosted action button also ships client.js.
import { rowListChannel } from '@/presentation/render/resolve/channel-row-lists'
import { componentFields, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { LIST_WINDOW_DRAWN } from '@/presentation/render/resolve/list-window-read'
import { ROWS_PENDING_ATTRIBUTE } from '@/presentation/render/resolve/system-rows-template-resolver'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

/**
 * Component types whose mere presence makes a page need `/assets/client.js`.
 *
 * Two plausible entries are deliberately absent, and neither is a rename
 * waiting to happen.
 *
 * `modal` is not a type (`retired-types.ts`), so a config naming it is refused
 * at decode; every dialog is an island, mounted by the island gate, and this
 * bundle carries no dialog lifecycle at all.
 *
 * `dropdown` names no component type at all. The real type is `dropdown-menu`,
 * and writing THAT here would be a regression rather than a repair:
 * `dropdown-menu` is already in `ISLAND_COMPONENT_TYPES`, so it gets the
 * runtime it needs from the island gate. The two gates emit DIFFERENT scripts,
 * and this bundle carries toasts, filter/sort submission,
 * fetch-button dispatch, native-select publishers and session text — nothing a
 * menu uses. Adding it would ship a second bundle to every page holding a
 * dropdown for zero behaviour, against the ecoconception default.
 * A pages dropdown menu spec fails the moment it is written back in.
 */
const INTERACTIVE_COMPONENT_TYPES = new Set(['form', 'table'])

/**
 * True for a component that binds to the caller's session: a `session` field, or a `$session.<field>` token in `content`.
 * Such a `text` carries no `action`, so without this it would never emit
 * `/assets/client.js` and the global session-text enhancer (which fills it from
 * `GET /api/auth/get-session`) would never run.
 */
function componentIsSessionBound(record: Record<string, unknown>): boolean {
  if (typeof record['session'] === 'string') return true
  const { content } = record
  return typeof content === 'string' && content.includes('$session.')
}

/**
 * True for a native select — `select.native` or the `native-select` type —
 * that also PUBLISHES on a shared-filter channel. The platform control mounts
 * no island, so its `change` → dispatch is bound by the global vanilla runtime
 * — and without this the declaration would be inert on any page whose only
 * other components are static or islands, which is precisely a facet over a
 * read endpoint.
 */
function componentIsNativeSelectPublisher(record: Record<string, unknown>): boolean {
  if (!record['publishes']) return false
  return (
    record['type'] === 'native-select' || (record['type'] === 'select' && record['native'] === true)
  )
}

/**
 * True for a control whose shared-filter publishing is the vanilla runtime's:
 * a publishing `select.native`, or a `search-input` that publishes on a
 * channel — the box mounts no island either, so its `input` → dispatch is the
 * runtime's too.
 */
function componentIsVanillaPublisher(record: Record<string, unknown>): boolean {
  if (componentIsNativeSelectPublisher(record)) return true
  return record['type'] === 'search-input' && Boolean(record['publishes'])
}

/**
 * True for an island that hands a `fill` or a `seek` to the vanilla runtime —
 * a list item click (`onRowClick`), a card click (`card.onClick`,
 * `galleryCard.onClick`) or a board drop hook (`drag.onDrop[].action`). The
 * island resolves the value and dispatches `sovrium:fill` / `sovrium:seek`;
 * without the runtime on the page nothing listens, and the target may be a
 * bare `textarea` or a `video`.
 */
function componentDispatchesFill(record: Record<string, unknown>): boolean {
  if (isFillAction(record['onRowClick']) || isSeekAction(record['onRowClick'])) return true
  const cardClick = (key: string): unknown =>
    (record[key] as { readonly onClick?: unknown } | undefined)?.onClick
  if (isSeekAction(cardClick('card')) || isSeekAction(cardClick('galleryCard'))) return true
  const onDrop = (record['drag'] as Record<string, unknown> | undefined)?.['onDrop']
  return (
    Array.isArray(onDrop) &&
    onDrop.some((hook) => isFillAction((hook as { action?: unknown })?.action))
  )
}

/**
 * True for a component the vanilla runtime serves with no action of its own:
 * a session-bound text, a publishing control, an island handing it a `fill`,
 * a list the server draws on a channel, redrawn when the channel changes, a
 * section drawn loading, drawn again once the page has loaded, or a paged
 * list whose window controls are followed in place.
 */
function componentLeansOnRuntime(record: Record<string, unknown>): boolean {
  return (
    componentIsSessionBound(record) ||
    componentIsVanillaPublisher(record) ||
    componentDispatchesFill(record) ||
    rowListChannel(record) !== undefined ||
    keyOf(record['props'], ROWS_PENDING_ATTRIBUTE) !== undefined ||
    drawsWindowControls(keyOf(record['props'], LIST_WINDOW_DRAWN))
  )
}

/** True for a paged list's drawn window with controls, which the runtime follows in place. */
const drawsWindowControls = (drawn: unknown): boolean =>
  typeof keyOf(drawn, 'pages') === 'number' && (keyOf(drawn, 'pages') as number) > 1

/** True if THIS component (ignoring children) is interactive. */
function componentSelfIsInteractive(record: Record<string, unknown>): boolean {
  const { type } = record
  if (typeof type === 'string' && INTERACTIVE_COMPONENT_TYPES.has(type)) return true
  if (record['action']) return true
  if (componentLeansOnRuntime(record)) return true
  const props = record['props'] as Record<string, unknown> | undefined
  return Boolean(props?.['action'] || props?.['interactions'])
}

/**
 * Checks if a page has interactive features that require the client runtime
 *
 * Returns true if the page has components with action types (auth, crud, filter),
 * a `form` or a `table`, a session-bound component, or a publishing native
 * `select` — at any nesting depth. It said "modal components ... and dropdowns"
 * for as long as {@link INTERACTIVE_COMPONENT_TYPES} carried those two dead
 * entries; see the note there for why neither came back.
 *
 * Action buttons are frequently nested inside layout containers
 * (header → section → card → button) OR hosted inside a referenced
 * `app.components` template, so detection walks children AND resolves
 * references (via `someComponentInTree`) — otherwise a deeply-nested or
 * template-hosted logout/automation button would never emit
 * `/assets/client.js` and the button would be inert.
 */
export function hasInteractiveFeatures(page: Page, components?: Components): boolean {
  return someComponentInTree(page.components, components, (item) =>
    componentSelfIsInteractive(componentFields(item))
  )
}

/**
 * The client runtime features an interactive page loads; the loader
 * (`islands/client.ts`) imports one chunk per feature.
 */
export const CORE_RUNTIME_FEATURES: readonly string[] = ['core']

/** The client runtime feature of in-page navigation: its click interceptor. */
export const NAVIGATION_RUNTIME_FEATURE = 'navigation'

/** The client runtime features a page loads: `core` when interactive, `navigation` when taking part. */
export const runtimeFeaturesOf = (interactive: boolean, navigation: boolean): readonly string[] => [
  ...(interactive ? CORE_RUNTIME_FEATURES : []),
  ...(navigation ? [NAVIGATION_RUNTIME_FEATURE] : []),
]

/**
 * Merges component metadata with page metadata
 *
 * @param page - Page configuration
 * @param components - Available component templates
 * @returns Page with merged metadata
 */
export function mergeComponentMetaIntoPage(page: Page, components?: Components): Page {
  const componentOpenGraph = extractComponentMetaFromSections(page.components, components)

  if (!componentOpenGraph || !page.meta) return page

  return {
    ...page,
    meta: {
      ...page.meta,
      openGraph: {
        ...page.meta.openGraph,
        ...componentOpenGraph,
      },
    },
  }
}
