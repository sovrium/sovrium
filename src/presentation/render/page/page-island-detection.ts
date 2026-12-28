/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { stampedRecordFields } from '@/presentation/render/elements/crud-form/endpoint-form-with-record'
import { drawsMediaPlayer } from '@/presentation/render/elements/media-renderers'
import { isMenuBreadcrumb } from '@/presentation/render/registry/breadcrumb-menu-mode'
import { pageFoldsDocsNav } from '@/presentation/render/registry/docs-nav-drawer-mode'
import {
  ISLAND_COMPONENT_TYPES,
  embedsIslandMarkup,
  endpointFormDrawsSelect,
  zeroJsDialogNeedsNoRuntime,
} from '@/presentation/render/registry/island-component-types'
import { isListIslandMode } from '@/presentation/render/registry/list-island-mode'
import { isSearchPalette } from '@/presentation/render/registry/search-palette-mode'
import { isSourcedSidebar } from '@/presentation/render/registry/sourced-sidebar-mode'
import { isRecordFieldSystemMode } from '@/presentation/render/registry/system-detail-mode'
import {
  componentField,
  componentFields,
  keyOf,
} from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { openAiAction } from '@/presentation/render/resolve/open-ai-action-gate'
import { openEmailExportAction } from '@/presentation/render/resolve/open-email-export-gate'
import { openImportTable } from '@/presentation/render/resolve/open-import-gate'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * Island-runtime detection for DynamicPage: decides whether a page needs the
 * React island entry bundle injected. Extracted from dynamic-page.tsx (which
 * sits at its max-lines cap) — consumed solely by its body renderer.
 *
 * Checks if a single component (or any of its descendants) requires the
 * React island runtime. Recursively descends into `children` so nested
 * data-tables and other islands are detected when wrapped in containers.
 */
const ISLAND_ACTION_TYPES = new Set(['auth', 'crud', 'automation', 'openOrganization'])

/**
 * PG-04: a `form` bound to a single-record dataSource has a
 * synthesized CRUD update action injected at render time
 * (`maybeSynthesizeCrudUpdateAction` in `interactive-renderers.tsx`).
 * The `<script src="/assets/islands/...">` tag must be emitted so the
 * hydrated `crud-form` island intercepts Save submissions.
 */
function isSingleRecordBoundForm(item: Component): boolean {
  return (
    item.type === 'form' &&
    item.dataSource?.mode === 'single' &&
    typeof item.dataSource.table === 'string'
  )
}

/**
 * True when a component carries an explicit `data-island="<type>"` marker in its
 * `props` — the render-time island-injection pattern used by surfaces that mount
 * an island onto a generic `container` rather than authoring a dedicated island
 * component-type (e.g. the admin console's `admin-spa-nav`). The marker only
 * hydrates if the page-level island runtime script is injected, so its presence
 * must make `hasIslandComponents()` true.
 */
function hasDataIslandProp(item: Component): boolean {
  return typeof item.props?.['data-island'] === 'string'
}

/**
 * The shapes that mount an island through their BINDING rather than their type,
 * so none of them can be listed in `ISLAND_COMPONENT_TYPES`. Each mirrors a
 * branch of `render-page.tsx#selfNeedsIslands`, which must agree with this file:
 * a bundle built with no script tag leaves a dead skeleton, a script tag with no
 * bundle 404s.
 *
 *  - CAP-1 a client-fetching data-bound list → the `list` island;
 *  - CAP-2 a record-field self-bound to a system detail endpoint →
 *    `record-field-system`;
 *  - P2 a sidebar with a FETCHED group → `sidebar-groups`;
 *  - W a `command-palette` in SEARCH mode → `command-palette`;
 *  - a button whose action is `openImport` → `open-import`;
 *  - a button whose action is `openEmailExport` → `open-email-export`;
 *  - a button whose action is `openAiSummary` or `openAiDrafts` → `ai-chat`, in
 *    its summary panel or its drafts panel;
 *  - a form embedded through `formRef` whose markup holds a `form-field` marker;
 *  - a form bound to a custom endpoint that draws a `select` → `form-field`;
 *  - a form opening an organisation that asks for its record → `crud-form`;
 *  - a self-hosted `audio` or `video` with `controls` → `media-player`.
 */
export function bindsToIsland(item: Component): boolean {
  return (
    isDrawnMediaPlayer(item) ||
    opensActionIsland(item) ||
    isListIslandMode(item) ||
    isRecordFieldSystemMode(item) ||
    isSourcedSidebar(item) ||
    isSearchPalette(item) ||
    isMenuBreadcrumb(item) ||
    embedsIslandMarkup(item) ||
    endpointFormDrawsSelect(item) ||
    stampedRecordFields(item).length > 0
  )
}

/** A button whose action opens an island: an import, an email export, an AI panel. */
function opensActionIsland(item: Component): boolean {
  return (
    openImportTable(item) !== undefined ||
    openEmailExportAction(item) !== undefined ||
    openAiAction(item) !== undefined
  )
}

/** An `audio` or `video` whose controls Sovrium draws (`media-player-renderer.tsx`). */
function isDrawnMediaPlayer(item: Component): boolean {
  return (item.type === 'audio' || item.type === 'video') && drawsMediaPlayer(item.props)
}

/** A component bound in `search` mode, which mounts the search-list island. */
function isSearchBound(item: Component): boolean {
  return keyOf(componentField(item, 'dataSource'), 'mode') === 'search'
}

function itemSelfNeedsIslands(item: Component): boolean {
  // Checked BEFORE the type set: a `collapsible` without `hydrate: true` is
  // the browser's own `<details>` and mounts nothing.
  if (zeroJsDialogNeedsNoRuntime(item)) return false
  if (ISLAND_COMPONENT_TYPES.has(item.type)) return true
  if (hasDataIslandProp(item)) return true
  if (isSearchBound(item)) return true
  if (bindsToIsland(item)) return true
  if (isSingleRecordBoundForm(item)) return true
  const action = componentFields(item)['action'] as { readonly type?: string } | undefined
  return action?.type !== undefined && ISLAND_ACTION_TYPES.has(action.type)
}

/**
 * Checks if a page has components that require the React island runtime.
 *
 * Island components are rendered as placeholders on the server and
 * hydrated with interactive React components on the client.
 * Also detects list components in search mode, which use the search-list island.
 *
 * Descends into referenced `app.components` templates (via `someComponentInTree`)
 * so a shared site-header template hosting islands (e.g. a `dropdown-menu` CTA)
 * triggers the same script injection as page-direct authoring — the walker also
 * handles child recursion, replacing the former hand-rolled `itemNeedsIslands`.
 *
 * A page with `presence: true` always needs the runtime so the
 * page-level `presence-indicator` island can hydrate, even when the page has
 * no other island components.
 */
export function hasIslandComponents(page: Page, components?: Components): boolean {
  if (page.presence === true) return true
  if (pageFoldsDocsNav(page)) return true
  return someComponentInTree(page.components, components, itemSelfNeedsIslands)
}
