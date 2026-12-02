/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { fillRoutePattern, type RouteParams } from '@/domain/kernel/matching/route-matcher'
import { resolveDensityStep } from '@/domain/models/app/design/density-service'
import { placeFooterBadge } from '@/presentation/render/page/badge-shell-inset'
import { PageAccessibilityChrome } from '@/presentation/render/page/page-accessibility-chrome'
import { PageBodyScripts } from '@/presentation/render/page/page-body-scripts'
import { pageClockAttributes } from '@/presentation/render/page/page-clock-attributes'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import { PageMain } from '@/presentation/render/page/page-main'
import { usePageMetadata } from '@/presentation/render/page/page-metadata'
import { groupScriptsByPosition } from '@/presentation/render/page/page-scripts'
import { PageSidebar } from '@/presentation/render/page/page-sidebar'
import { pageToastAttributes } from '@/presentation/render/page/page-toast-attributes'
import { PageToastContainer } from '@/presentation/render/page/page-toast-container'
import { PlatformChrome } from '@/presentation/render/page/platform-chrome'
import { PresenceIndicatorMount } from '@/presentation/render/page/presence-indicator-mount'
import { DynamicPageHead, type DynamicPageHeadProps } from './dynamic-page-head'
import { mergeComponentMetaIntoPage } from './page-interactivity'
import { navigationAttributes } from './page-navigation-attributes'
import { buildDataAttributes } from './page-route-data-attributes'
import { PageRuntimeScripts } from './page-runtime-scripts'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Components } from '@/domain/models/app/components'
import type { Design } from '@/domain/models/app/design'
import type { Languages } from '@/domain/models/app/languages'
import type { Page } from '@/domain/models/app/pages'
import type { Tables } from '@/domain/models/app/tables'
import type { ResolvedMarkdownPage } from '@/presentation/render/markdown/markdown-page-resolver'
import type { BadgePlacement } from '@/presentation/render/page/badge-placement'
import type { ResolvedSidebarSection } from '@/presentation/render/resolve/sidebar-resolver'

type DynamicPageProps = {
  readonly page: Page
  readonly components?: Components
  /**
   * App-level `design` key, threaded on the same
   * channel as `design` so `design.components` reaches every rendered component.
   */
  readonly design?: Design
  readonly languages?: Languages
  readonly tables?: Tables
  readonly buckets?: Buckets
  /** App-level `auth.landingPath`. */
  readonly landingPath?: string
  readonly detectedLanguage?: string
  /**
   * The `/:lang/` URL-prefix locale, when the request carried one. Outranks
   * `page.meta.lang` — see `resolvePageLanguage`.
   */
  readonly urlLanguage?: string
  readonly routeParams?: RouteParams
  readonly builtInAnalyticsEnabled?: boolean
  readonly builtInAnalyticsSettings?: DynamicPageHeadProps['builtInAnalyticsSettings']
  /** Hashed filename of the island entry bundle (e.g., "island-client-a7f3b2.js") */
  readonly islandEntryFile?: string
  /** Island `modulepreload` hrefs — see {@link IslandPreloadLinks}. */
  readonly islandPreloadHrefs?: readonly string[]
  /** Pre-resolved sidebar sections. */
  readonly resolvedSidebar?: readonly ResolvedSidebarSection[]
  /** Pre-rendered markdown payload. */
  readonly markdownPayload?: ResolvedMarkdownPage
  /**
   * Request session. Forwarded to
   * the component-renderer pipeline so island prop-builders can gate
   * user-specific UI affordances (own-comment edit/delete, admin overrides).
   */
  readonly session?: SessionInfo
  /** Content-versioned stylesheet URL — see `PageHeadProps.cssHref`. */
  readonly cssHref?: string
  /** The feed this page announces — see `PageHeadProps.feed`. */
  readonly feed?: DynamicPageHeadProps['feed']
  /**
   * "Built with Sovrium" badge — callers pass `resolveBadge(app.badge)`, which
   * yields where it sits. Undefined renders no badge.
   */
  readonly badgePlacement?: BadgePlacement
  /**
   * Dev-mode notice toggle. INVERSE default to `badgePlacement`: undefined
   * means "render if the env enables it", because whether the notice appears at
   * all is decided by `SOVRIUM_DEV_*` inside `DevNotice`, not by the caller.
   * Callers pass `false` only to SUPPRESS it on a surface that must stay free of
   * end-user chrome — today just the `/_admin` operator console.
   */
  readonly devNoticeEnabled?: boolean
  /** The app's in-page navigation marker, when its pages take part (never the console's). */
  readonly navigation?: string
}

type DynamicPageBodyProps = {
  readonly page: Page
  readonly components?: Components
  /**
   * App-level `design` key, threaded on the same
   * channel as `design` so `design.components` reaches every rendered component.
   */
  readonly design?: Design
  readonly languages?: Languages
  readonly tables?: Tables
  readonly buckets?: Buckets
  /** App-level `auth.landingPath`. */
  readonly landingPath?: string
  readonly direction: 'ltr' | 'rtl'
  readonly scripts: ReturnType<typeof groupScriptsByPosition>
  readonly lang: string
  readonly bodyStyle:
    | {
        readonly fontFamily?: string
        readonly fontSize?: string
        readonly lineHeight?: string
        readonly fontStyle?: 'normal' | 'italic' | 'oblique'
        readonly letterSpacing?: string
        readonly textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize'
      }
    | undefined
  readonly routeParams?: RouteParams
  readonly islandEntryFile?: string
  readonly resolvedSidebar?: readonly ResolvedSidebarSection[]
  readonly markdownPayload?: ResolvedMarkdownPage
  readonly session?: SessionInfo
  readonly badgePlacement?: BadgePlacement
  readonly devNoticeEnabled?: boolean
  readonly navigation: boolean
}

/**
 * Returns the resolved sidebar sections only when the page actually
 * declares a sidebar AND the resolver produced at least one section.
 *
 * Extracted to keep `DynamicPageBody`'s cyclomatic complexity under
 * the project limit (`[internal ref]`: complexity 10).
 */
function selectSidebarSections(
  resolvedSidebar: readonly ResolvedSidebarSection[] | undefined,
  page: Page
): readonly ResolvedSidebarSection[] | undefined {
  if (resolvedSidebar === undefined || resolvedSidebar.length === 0) return undefined
  if (page.layout?.sidebar === undefined) return undefined
  return resolvedSidebar
}

/**
 * Renders the <body> section of DynamicPage
 * Extracted to satisfy max-lines-per-function ESLint rule
 */
function DynamicPageBody({
  page,
  components,
  design,
  languages,
  tables,
  buckets,
  landingPath,
  direction,
  scripts,
  lang,
  bodyStyle,
  routeParams,
  islandEntryFile,
  resolvedSidebar,
  markdownPayload,
  session,
  badgePlacement,
  devNoticeEnabled,
  navigation,
}: DynamicPageBodyProps): Readonly<ReactElement> {
  const dataAttributes = buildDataAttributes(routeParams, primaryPagePath(page.path))
  const sidebarSections = selectSidebarSections(resolvedSidebar, page)

  return (
    <body
      {...(bodyStyle && { style: bodyStyle })}
      {...dataAttributes}
    >
      <PageAccessibilityChrome
        lang={lang}
        languages={languages}
      />
      <PageBodyScripts
        page={page}
        design={design}
        languages={languages}
        direction={direction}
        scripts={scripts}
        position="start"
      />
      {sidebarSections && <PageSidebar sections={sidebarSections} />}
      <PageMain
        page={page}
        pageComponents={page.components}
        design={design}
        components={components}
        languages={languages}
        currentLang={lang}
        tables={tables}
        buckets={buckets}
        landingPath={landingPath}
        routeParams={routeParams}
        session={session}
        markdownPayload={markdownPayload}
      />
      {page.presence === true && (
        <PresenceIndicatorMount
          pagePath={fillRoutePattern(primaryPagePath(page.path), routeParams ?? {})}
          lang={lang}
          languages={languages}
        />
      )}
      {page.toasts && (
        <PageToastContainer
          toasts={page.toasts}
          lang={lang}
          languages={languages}
        />
      )}
      <PlatformChrome
        lang={lang}
        badgePlacement={badgePlacement}
        devNoticeEnabled={devNoticeEnabled}
      />

      <PageBodyScripts
        page={page}
        design={design}
        languages={languages}
        direction={direction}
        scripts={scripts}
        position="end"
        lang={lang}
        frontmatter={markdownPayload?.frontmatter}
      />
      <PageRuntimeScripts
        page={page}
        components={components}
        islandEntryFile={islandEntryFile}
        navigation={navigation}
      />
    </body>
  )
}

/**
 * Renders a page from configuration as a complete HTML document
 * Theme CSS is compiled globally at server startup via /assets/output.css
 * Theme is still passed for font URLs, animation flags, and debugging
 */
export function DynamicPage({
  page,
  components,
  design,
  languages,
  tables,
  buckets,
  landingPath,
  detectedLanguage,
  urlLanguage,
  routeParams,
  builtInAnalyticsEnabled,
  builtInAnalyticsSettings,
  islandEntryFile,
  islandPreloadHrefs,
  resolvedSidebar,
  markdownPayload,
  session,
  cssHref,
  badgePlacement,
  devNoticeEnabled,
  feed,
  navigation,
}: DynamicPageProps): Readonly<ReactElement> {
  // Resolve the locale ONCE, then hand it to the metadata extractor. Both used
  // to derive it independently, which is how `<html lang>` and `<title>` drifted
  // into different languages on the same document.
  const langConfig = resolvePageLanguage(page, languages, detectedLanguage, urlLanguage)
  const metadata = usePageMetadata(page, design, languages, {
    lang: langConfig.lang,
    frontmatter: markdownPayload?.frontmatter,
  })
  const scripts = groupScriptsByPosition(page, components, builtInAnalyticsSettings, tables)
  const pageWithMeta = mergeComponentMetaIntoPage(page, components)
  // On a window-high shell, a footer badge closes its scrolling inset instead.
  const placed = placeFooterBadge(page, badgePlacement)
  const navigationMarker = navigation

  return (
    <html
      lang={langConfig.lang}
      dir={langConfig.direction}
      // The operator timezone and the date-time glue, stamped for the islands:
      // they format dates with them without ever reading the environment.
      {...pageClockAttributes(langConfig.lang)}
      // The toast close button's name and `design.components.toast`, read back
      // by every toast renderer in the browser.
      {...pageToastAttributes(design, langConfig.lang, languages)}
      // The density step this page runs at — its zone's, else the app's, else compact,
      // written for compact too; the ladder's `[data-density]` blocks make it paint.
      data-density={resolveDensityStep(
        design,
        primaryPagePath(page.path),
        languages?.supported.map((language) => language.code)
      )}
      {...(page.scripts && { 'data-features': JSON.stringify(page.scripts.features || {}) })}
      // Every app page taking part in in-page navigation says so (never the console's).
      {...navigationAttributes(navigationMarker, langConfig.lang, languages)}
    >
      <DynamicPageHead
        mergedPage={pageWithMeta}
        design={design}
        directionStyles={langConfig.directionStyles}
        cssHref={cssHref}
        islandPreloadHrefs={islandPreloadHrefs}
        islandEntryFile={islandEntryFile}
        title={metadata.title}
        description={metadata.description}
        keywords={metadata.keywords}
        canonical={metadata.canonical}
        lang={langConfig.lang}
        languages={languages}
        scripts={scripts}
        builtInAnalyticsEnabled={builtInAnalyticsEnabled}
        builtInAnalyticsSettings={builtInAnalyticsSettings}
        markdownPayload={markdownPayload}
        feed={feed}
      />
      <DynamicPageBody
        page={placed.page}
        components={components}
        design={design}
        languages={languages}
        tables={tables}
        buckets={buckets}
        landingPath={landingPath}
        direction={langConfig.direction}
        scripts={scripts}
        lang={langConfig.lang}
        bodyStyle={metadata.bodyStyle}
        routeParams={routeParams}
        islandEntryFile={islandEntryFile}
        resolvedSidebar={resolvedSidebar}
        markdownPayload={markdownPayload}
        session={session}
        badgePlacement={placed.badgePlacement}
        devNoticeEnabled={devNoticeEnabled}
        navigation={navigationMarker !== undefined}
      />
    </html>
  )
}
