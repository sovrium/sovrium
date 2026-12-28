/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Turning a fully-resolved page into a document: which island bundle it needs,
 * which chunks to preload, and the `renderToString` call itself.
 *
 * The island half and the render half are one file because they are one
 * decision seen twice — `resolveIslandAssets` decides whether a bundle is
 * BUILT and `DynamicPage` decides whether the hydration script is INJECTED, and
 * the two must agree (a bundle with no script leaves a dead skeleton; a script
 * with no bundle 404s). Keeping the detection predicates beside the document
 * assembly that consumes them is what makes that agreement checkable in one
 * place.
 */

import { renderToString } from 'react-dom/server'
import { isOperatorConsoleApp } from '@/domain/models/app/admin/admin-data-nav'
import { isEngineOrganizationPage } from '@/domain/models/app/pages/engine-built-page-service'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import { logError } from '@/infrastructure/logging/logger'
import {
  extractBeaconSettings,
  shouldInjectAnalyticsOnPage,
} from '@/presentation/render/page/analytics-helpers'
import { resolveBadge } from '@/presentation/render/page/badge-placement'
import { ClientScriptPathsContext } from '@/presentation/render/page/client-script-paths'
import { hasCommandPaletteHost } from '@/presentation/render/page/command-palette-capture'
import { DynamicPage } from '@/presentation/render/page/dynamic-page'
import {
  HeadReferencesContext,
  type HeadReferences,
} from '@/presentation/render/page/head-references'
import {
  withIslandPreloadLinks,
  type IslandPreloadRequest,
} from '@/presentation/render/page/island-preload-head'
import {
  languagesOnPage,
  PageLanguagesProvider,
  pageLanguagesOf,
  resolveFeedAnnouncement,
  type PageAlternatesRequest,
} from '@/presentation/render/page/page-alternates'
import { resolveClientRuntimePreloadHrefs } from '@/presentation/render/page/page-client-runtime-assets'
import { PageDrawingContexts } from '@/presentation/render/page/page-drawing-contexts'
import { bindsToIsland } from '@/presentation/render/page/page-island-detection'
import { renderEnv } from '@/presentation/render/page/render-env'
import { pageFoldsDocsNav } from '@/presentation/render/registry/docs-nav-drawer-mode'
import {
  ISLAND_COMPONENT_TYPES,
  zeroJsDialogNeedsNoRuntime,
} from '@/presentation/render/registry/island-component-types'
import { stampAuthFormFacts } from '@/presentation/render/resolve/auth-form-facts-stamp'
import { componentField, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import { resolveRuntimeCapabilities } from '@/presentation/render/resolve/runtime-capability-resolver'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { ResolvedMarkdownPage } from '@/presentation/render/markdown/markdown-page-resolver'
import type { ResolvedSidebarSection } from '@/presentation/render/resolve/sidebar-resolver'

/**
 * Island builder interface — injected by the infrastructure layer
 * to keep presentation free of infrastructure imports.
 */
export interface IslandBuilder {
  readonly buildIslands: () => Promise<{
    readonly entryFile: string
    /** Island types -> the chunk paths declared as `modulepreload` (`island-preload-links.tsx`). */
    readonly preloadsFor?: IslandPreloadRequest['resolve']
  }>
  /**
   * Stable client-script path → the content-hashed path the document should
   * reference instead (`/assets/client.js` → `/assets/client-<hash>.js`). A path
   * absent from the map is emitted under its stable name.
   */
  readonly clientScriptPaths?: () => Promise<Readonly<Record<string, string>>>
  /**
   * Client runtime feature → the `/assets/client-chunks/…` hrefs a page loading
   * that feature declares as `modulepreload`.
   */
  readonly clientRuntimePreloads?: () => Promise<Readonly<Record<string, readonly string[]>>>
}

/**
 * Checks whether a single component (or any of its descendants) needs the
 * island runtime. Matches explicit island component types (see
 * `ISLAND_COMPONENT_TYPES`), search-mode sections, and form sections with
 * auth/crud actions. Recursively descends into `children` so nested
 * data-tables (e.g. inside a container's children array) are detected.
 */
const ISLAND_ACTION_TYPES = new Set(['auth', 'crud', 'automation', 'openOrganization'])

/**
 * PG-04: a `form` bound to a single-record dataSource has a
 * synthesized CRUD update action injected by `renderForm` at render time
 * (see `maybeSynthesizeCrudUpdateAction`). The hydrated `crud-form` island
 * must still mount so the synthesized Save submission goes through the
 * Records API mutation pipeline instead of falling through as a static
 * SSR form post.
 */
function isSingleRecordBoundForm(s: Component): boolean {
  return (
    s.type === 'form' && s.dataSource?.mode === 'single' && typeof s.dataSource.table === 'string'
  )
}

/**
 * True when a component carries an explicit `data-island="<type>"` marker in its
 * `props` (the render-time island-injection pattern — e.g. the admin console's
 * `admin-spa-nav` mounted onto a generic `container`). The island bundle must be
 * BUILT when such a marker is present, or the injected hydration script 404s.
 * Mirrors `hasDataIslandProp` in `dynamic-page.tsx` (both sites must agree).
 */
function hasDataIslandProp(s: Component): boolean {
  return typeof s.props?.['data-island'] === 'string'
}

/** A component's action type, read by name: `undefined` with no action or no type. */
function actionTypeOf(s: Component): unknown {
  return keyOf(componentField(s, 'action'), 'type')
}

/** The binding shapes that mount an island: one list, shared with the script injection (`page-island-detection.ts`). */
function selfNeedsIslands(s: Component): boolean {
  // Checked BEFORE the type set: `collapsible` is a member of it, but one
  // without `hydrate: true` is a native `<details>` and mounts nothing.
  if (zeroJsDialogNeedsNoRuntime(s)) return false
  if (ISLAND_COMPONENT_TYPES.has(s.type)) return true
  if (hasDataIslandProp(s)) return true
  if (keyOf(componentField(s, 'dataSource'), 'mode') === 'search') return true
  if (bindsToIsland(s)) return true
  if (isSingleRecordBoundForm(s)) return true
  const actionType = actionTypeOf(s)
  return typeof actionType === 'string' && ISLAND_ACTION_TYPES.has(actionType)
}

/**
 * Checks whether a resolved page needs the island runtime by walking each
 * component (children AND referenced `app.components` templates, via
 * `someComponentInTree`) against `selfNeedsIslands`. A page with
 * `presence: true` always needs the runtime so the page-level
 * `presence-indicator` island bundle is built.
 *
 * Mirrors `hasIslandComponents` in `dynamic-page.tsx` (both sites must agree:
 * bundle built but no script tag → gray skeleton; script tag but no bundle →
 * 404 on the script).
 */
function pageNeedsIslands(page: Page, components: App['components']): boolean {
  if (page.presence === true) return true
  if (pageFoldsDocsNav(page)) return true
  return someComponentInTree(page.components, components, selfNeedsIslands)
}

/**
 * True when this component mounts the `crud-form` island.
 *
 * Deliberately OVER-inclusive: a `button` with a `crud` delete action reaches
 * the same island as a `form` does, and the two are indistinguishable here
 * without duplicating the renderer's dispatch. The cost of a false positive is
 * one unused `modulepreload` hint; the cost of a false negative is the race in
 * `@/infrastructure/assets/island-preload-manifest` coming back — a form that
 * renders perfectly and silently drops an uploaded file.
 */
function selfMountsCrudForm(s: Component): boolean {
  // `isSingleRecordBoundForm` covers PG-04's synthesized crud update, which
  // carries no authored `action` at all.
  return actionTypeOf(s) === 'crud' || isSingleRecordBoundForm(s)
}

/** True when this component mounts the `auth-form` island. */
function selfMountsAuthForm(s: Component): boolean {
  return actionTypeOf(s) === 'auth'
}

/**
 * The form islands this page's config mounts, preloaded even where an island draws them later.
 * Two short-circuiting walks: each yes/no question stays cheap.
 */
function pagePreloadIslandTypes(page: Page, components: App['components']): readonly string[] {
  const crud = someComponentInTree(page.components, components, selfMountsCrudForm)
  const auth = someComponentInTree(page.components, components, selfMountsAuthForm)
  return [...(auth ? ['auth-form'] : []), ...(crud ? ['crud-form'] : [])]
}

/** A page's island entry, its pre-render preloads, and the step declaring its island modules. */
interface PageIslandAssets {
  readonly entryFile: string | undefined
  readonly preloadHrefs: readonly string[]
  readonly withIslandPreloads: (html: string) => Promise<string>
}

/**
 * Island assets this page needs: the entry filename, the client runtime's
 * feature chunks as `modulepreload` hrefs ({@link resolveClientRuntimePreloadHrefs}),
 * and the step that declares the island modules once the page is rendered.
 *
 * The island preloads are scoped to the island types the page renders, read off
 * the rendered document plus the form islands the config is known to mount.
 * That scoping is the point: the unscoped shape would put every island's
 * sub-graph into the `<head>` of every island-bearing page.
 */
export async function resolveIslandAssets(
  page: Page,
  components: App['components'],
  islandBuilder?: IslandBuilder,
  appNavigates = false
): Promise<PageIslandAssets> {
  // Every page of the app takes part in in-page navigation (never the console's).
  const navigation = appNavigates
  const [islands, preloadHrefs] = await Promise.all([
    resolveIslandBundle(page, components, navigation, islandBuilder),
    resolveClientRuntimePreloadHrefs(page, components, navigation, islandBuilder),
  ])
  return {
    entryFile: islands.entryFile,
    preloadHrefs,
    withIslandPreloads: (html) => withIslandPreloadLinks(html, islands.preloads),
  }
}

/** The island entry and its preload request, when the page mounts islands. */
async function resolveIslandBundle(
  page: Page,
  components: App['components'],
  navigation: boolean,
  islandBuilder?: IslandBuilder
): Promise<{ readonly entryFile?: string; readonly preloads?: IslandPreloadRequest }> {
  const needs = pageNeedsIslands(page, components)
  // A page whose only island is the built-in ⌘K palette still needs the entry's
  // NAME, so the capture script can load it on the first open, and so does a
  // page taking part in in-page navigation, whose swap may bring an island in;
  // it preloads nothing, since nothing is mounted until then.
  const deferred = !needs && (navigation || hasCommandPaletteHost(page.components))
  if ((!needs && !deferred) || !islandBuilder) return {}
  try {
    const { entryFile, preloadsFor: resolve } = await islandBuilder.buildIslands()
    if (deferred || resolve === undefined) return { entryFile }
    const types = pagePreloadIslandTypes(page, components)
    return { entryFile, preloads: { types, resolve } }
  } catch (error) {
    logError('[RENDER] Failed to build island bundle', error)
    return {}
  }
}

/**
 * Builds the React-rendered HTML output for a fully-resolved page.
 * Extracted so `renderPageByPath` stays under its statement/complexity
 * limits — the post-login landing resolver added enough state to push
 * it over otherwise.
 */
interface RenderPageHtmlInput extends PageAlternatesRequest {
  readonly app: App
  readonly page: Page
  readonly routeParams: Readonly<Record<string, string>>
  readonly detectedLanguage: string | undefined
  /** The `/:lang/` URL-prefix locale, when present. */
  readonly urlLanguage: string | undefined
  readonly islandEntryFile: string | undefined
  /** Stable client-script path → hashed path (see `IslandBuilder.clientScriptPaths`). */
  readonly clientScriptPaths: Readonly<Record<string, string>>
  /** `<link rel="modulepreload">` hrefs for the islands this page mounts. */
  readonly islandPreloadHrefs: readonly string[]
  readonly resolvedSidebar: readonly ResolvedSidebarSection[] | undefined
  readonly markdownPayload: ResolvedMarkdownPage | undefined
  readonly session: SessionInfo | undefined
  /**
   * `app.components` after the async code-highlight pre-pass. `app.components`
   * is passed to `DynamicPage` BY VALUE, so a resolver that only rewrote
   * `page.components` would leave every `code` block reached through a
   * `{ component: 'name' }` reference unhighlighted — hence the explicit
   * override.
   */
  readonly appComponents: App['components']
  /**
   * The app whose accounts this page signs in or changes — the operator's own
   * app on a mounted surface (the console), absent on an app's own page. Its
   * password policy is the one the server enforces, so it is the number a
   * new-password field states.
   */
  readonly hostApp?: App
  /** This request's `$app.*` / `$param.*` substitution for the head (`head-references.ts`). */
  readonly headReferences?: HeadReferences
  /**
   * `false` draws no dev-mode notice whatever the environment says: a design-system
   * frame pictures the operator's template, and a panel the hosting instance
   * pins over it would hide the very component a reader came to review.
   */
  readonly devNotice?: false | undefined
  /** Whether the app's pages take part in in-page navigation (never the console's). */
  readonly navigation?: boolean
}

export function renderPageHtml(input: RenderPageHtmlInput): string {
  const {
    app,
    page,
    routeParams,
    detectedLanguage,
    urlLanguage,
    islandEntryFile,
    clientScriptPaths,
    islandPreloadHrefs,
    resolvedSidebar,
    markdownPayload,
    session,
    appComponents,
  } = input
  const policyApp = input.hostApp ?? app
  // The pages to choose or open an organisation count nobody, so they ask nobody's consent to.
  const isEngines = isEngineOrganizationPage(page)
  const injectAnalytics =
    !isEngines && shouldInjectAnalyticsOnPage(app, page.path, urlLanguage, routeParams)
  const beaconSettings = extractBeaconSettings(isEngines ? undefined : app.consent, app.languages)
  const head = input.headReferences ?? ((text: string) => text)
  const canSendMail = resolveRuntimeCapabilities(policyApp, renderEnv()).includes('email')
  const html = renderToString(
    <ClientScriptPathsContext.Provider value={clientScriptPaths}>
      <HeadReferencesContext.Provider value={head}>
        <PageLanguagesProvider value={pageLanguagesOf(app, page, input)}>
          <PageDrawingContexts input={input}>
            <DynamicPage
              page={stampAuthFormFacts(page, policyApp, app, canSendMail)}
              badgePlacement={resolveBadge(app.badge)}
              devNoticeEnabled={input.devNotice !== false && !isOperatorConsoleApp(app)}
              components={stampAuthFormFacts(appComponents, policyApp, app, canSendMail)}
              // One position, `app.design`, with no fallback to an alias: the no-FOUC
              // colour-scheme bootstrap reads its tokens from here, and without them
              // the dark cascade — a class on `<html>`, not a media query — would be
              // unreachable.
              design={app.design}
              languages={languagesOnPage(app, page, input)}
              tables={app.tables}
              // The buckets of the app whose files the page shows: on a mounted
              // console, the operator's, so an upload states what its bucket takes.
              buckets={policyApp.buckets}
              landingPath={app.auth?.landingPath}
              detectedLanguage={detectedLanguage}
              urlLanguage={urlLanguage}
              routeParams={routeParams}
              builtInAnalyticsEnabled={injectAnalytics}
              builtInAnalyticsSettings={beaconSettings}
              islandEntryFile={islandEntryFile}
              islandPreloadHrefs={islandPreloadHrefs}
              resolvedSidebar={resolvedSidebar}
              markdownPayload={markdownPayload}
              session={session}
              cssHref={getVersionedCssPath(app)}
              feed={resolveFeedAnnouncement(app, page)}
              navigation={input.navigation === true ? app.name : undefined}
            />
          </PageDrawingContexts>
        </PageLanguagesProvider>
      </HeadReferencesContext.Provider>
    </ClientScriptPathsContext.Provider>
  )
  return `<!DOCTYPE html>\n${html}`
}
