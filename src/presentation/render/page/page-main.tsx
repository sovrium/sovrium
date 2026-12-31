/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { toSlug } from '@/presentation/design/string-utils'
import { loadsInFull, MAIN_REGION_ID } from '@/presentation/render/page/main-region'
import { MarkdownArticle } from '@/presentation/render/page/markdown-article'
import { stampOwnRegion } from '@/presentation/render/page/own-region-stamp'
import {
  declaresMainRegion,
  leadingBannerCount,
  splitTrailingFooter,
  type PageSections,
} from '@/presentation/render/page/page-main-layout'
import { drawnSections } from '@/presentation/render/page/page-sections'
import { SectionRenderer } from '@/presentation/render/page/section-renderer'
import { sheetTabMarker } from '@/presentation/render/page/sheet-tab-marker'
import { resolveFrontmatterInComponents } from '@/presentation/render/resolve/frontmatter-components-resolver'
import { withSigningPage } from '@/presentation/render/resolve/signing-page-stamp'
import type { RouteParams } from '@/domain/kernel/matching/route-matcher'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Components } from '@/domain/models/app/components'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { Design } from '@/domain/models/app/design'
import type { Languages } from '@/domain/models/app/languages'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'
import type { ResolvedMarkdownPage } from '@/presentation/render/markdown/markdown-page-resolver'

/** Stable identity for `<main>` minimum height to satisfy react-perf. */
const MAIN_STYLE = { minHeight: '1px' } as const

/** The banner and footer wrappers draw no box of their own. */
const CHROME_STYLE = { display: 'contents' } as const

/**
 * The table a record page draws its own record from (`page.dataSource.table`):
 * a write to it draws the page again in place (`islands/runtime/page-refresh.ts`).
 */
const recordTableOf = (page: Page): string | undefined => {
  const source = page.dataSource as { readonly table?: unknown } | undefined
  return typeof source?.table === 'string' ? source.table : undefined
}

/**
 * What a record page's main region says it reads: its record's table, then the
 * tables behind the values that record computes, as this reader is shown them
 * (`withRecordReads`, `page-data-reads.ts`). The first is always the record's
 * own: a write to it concerns the page by the record's id, a write to one of
 * the others whatever record it names.
 */
const readsOf = (page: Page): string | undefined => {
  const table = recordTableOf(page)
  if (table === undefined) return undefined
  const { reads = [] } = page.dataSource as { readonly reads?: readonly string[] }
  return [table, ...reads].join(',')
}

/**
 * The id of the record a record page shows (its `dataSource.param` route
 * parameter): deleting that record moves the reader away from the page.
 */
const recordIdOf = (page: Page, routeParams: RouteParams | undefined): string | undefined => {
  const source = page.dataSource as { readonly param?: unknown } | undefined
  return typeof source?.param === 'string' && recordTableOf(page) !== undefined
    ? routeParams?.[source.param]
    : undefined
}

/**
 * The page's main landmark. `id="main-content"` + `tabIndex={-1}` make it the
 * skip-link target — activating the chrome skip link
 * moves focus here. Shared by both the component-only and markdown branches.
 *
 * When the page declares its own main region (`declaresMainRegion`), the
 * wrapper keeps its page markers but is drawn as a plain `div`: the page's
 * region is then the one landmark and the one skip target.
 */
function MainShell({
  page,
  ownRegion,
  record,
  children,
}: {
  readonly page: Page
  readonly ownRegion: boolean
  readonly record: string | undefined
  readonly children: React.ReactNode
}): Readonly<ReactElement> {
  const markers = {
    'data-testid': `page-${toSlug(page.name ?? page.path)}`,
    'data-page-name': page.name,
    'data-page-id': page.id,
    'data-sovrium-search-body': true,
    // A page owning `tab` names the tab its record sheets write `drawerTab`.
    ...sheetTabMarker(page),
    // A page only a whole document load can show (the server never answers it
    // as a partial, `page-partial.ts`): in-page navigation never keeps it to
    // show again from memory, not even when a document opened on it.
    ...(loadsInFull(page) && { 'data-loads-in-full': true }),
    style: MAIN_STYLE,
  }
  if (ownRegion) return <div {...markers}>{children}</div>
  return (
    <main
      id={MAIN_REGION_ID}
      tabIndex={-1}
      {...markers}
      data-reads={readsOf(page)}
      data-record={record}
    >
      {children}
    </main>
  )
}

/**
 * The page's chrome drawn outside its main landmark: the leading header
 * components before it (`banner`), the closing footer after it (`footer`).
 * `display: contents` keeps their own layout (a sticky header sticks to the
 * page) while the marker tells a content swap that the page holds chrome
 * outside its main region.
 */
function PageChrome({
  edge,
  children,
}: {
  readonly edge: 'banner' | 'footer'
  readonly children: React.ReactNode
}): Readonly<ReactElement> {
  const marker = edge === 'banner' ? { 'data-page-banner': '' } : { 'data-page-footer': '' }
  return (
    <div
      {...marker}
      style={CHROME_STYLE}
    >
      {children}
    </div>
  )
}

type PageMainProps = {
  readonly page: Page
  readonly pageComponents: ReadonlyArray<Component | SimpleComponentReference | ComponentReference>
  /**
   * App-level `design` key, threaded on the same
   * channel as `design` so `design.components` reaches every rendered component.
   */
  readonly design?: Design
  readonly components?: Components
  readonly languages?: Languages
  readonly currentLang: string
  readonly tables?: Tables
  readonly buckets?: Buckets
  /** App-level `auth.landingPath`. */
  readonly landingPath?: string
  readonly routeParams?: RouteParams
  readonly session?: SessionInfo
  /**
   * Resolved markdown payload for pages declaring `page.markdown`. When set, the article is rendered alongside
   * the regular component tree so the page composes both sources.
   */
  readonly markdownPayload?: ResolvedMarkdownPage
}

/**
 * Renders the main content area with page components.
 *
 * Composition: when a page declares both
 * `markdown` AND a `components:` array (the docs-site pattern), the markdown
 * article must sit BETWEEN the header chrome and the footer chrome — otherwise
 * a sticky navbar declared first in `components` would render after the
 * article (lands at the page bottom). To achieve `header → article → footer`
 * generically without per-app heuristics, we render the FIRST page component
 * (the header/navbar by convention) first, then the markdown article in the
 * main content slot, then the remaining components (overlays + footer). Pages
 * with no `components` array fall back to article-then-(empty) and
 * component-only pages (no markdown) render every component in order, so the
 * landing page and all non-markdown pages are unaffected.
 */
/** The renderer of a run of the page's components, with everything the page threads to them. */
function sectionsRenderer(
  props: PageMainProps
): (sections: PageSections, placeOffset: number) => Readonly<ReactElement> {
  const { page, components } = props
  // A pad inside a component template is stamped too: it is drawn on this page once placed.
  const templates = components === undefined ? undefined : withSigningPage(components, page.name)
  const renderSections = (sections: PageSections, placeOffset: number): Readonly<ReactElement> => (
    <SectionRenderer
      sections={withSigningPage(sections, page.name)}
      placeOffset={placeOffset}
      pageVars={page.vars}
      design={props.design}
      components={templates}
      languages={props.languages}
      currentLang={props.currentLang}
      tables={props.tables}
      buckets={props.buckets}
      landingPath={props.landingPath}
      routeParams={props.routeParams}
      session={props.session}
    />
  )
  return renderSections
}

export function PageMain(input: PageMainProps): Readonly<ReactElement> {
  const { page, languages, markdownPayload } = input
  // An article's page shows its front matter: `$frontmatter.<key>` in its components.
  // A section sent after the page leaves its mark here, empty (`page-sections.ts`).
  const declared = drawnSections(input.pageComponents)
  const authored =
    markdownPayload === undefined
      ? declared
      : resolveFrontmatterInComponents(declared, markdownPayload.frontmatter)
  const ownRegion = declaresMainRegion(authored, input.components)
  const record = recordIdOf(page, input.routeParams)
  // A page drawing its own main region stamps what it reads on that region.
  const stamped = ownRegion
    ? stampOwnRegion(authored, input.components, {
        'data-reads': readsOf(page),
        'data-record': record,
      })
    : { pageComponents: authored, components: input.components }
  const props = { ...input, ...stamped }
  const { components, pageComponents } = props
  const renderSections = sectionsRenderer(props)

  // A leading run of `header` components is the page's banner: it is drawn
  // BEFORE the main landmark, so the skip link lands past it and its navigation.
  // A closing run of `footer` components is drawn AFTER it, as the page's
  // contentinfo — unless the page names its own main region and keeps its order.
  const bannerCount = leadingBannerCount(pageComponents, components)
  const banner = pageComponents.slice(0, bannerCount)
  const shell = { page, ownRegion, record }
  const chrome = (edge: 'banner' | 'footer', sections: PageSections, placeOffset: number) =>
    sections.length > 0 ? (
      <PageChrome edge={edge}>{renderSections(sections, placeOffset)}</PageChrome>
    ) : undefined
  const split = ownRegion
    ? { content: pageComponents.slice(bannerCount), footer: [] }
    : splitTrailingFooter(pageComponents.slice(bannerCount), components)
  const body = split.content

  // No markdown: render every component in declared order (landing + all
  // component-only pages).
  if (!markdownPayload) {
    return (
      <>
        {chrome('banner', banner, 0)}
        <MainShell {...shell}>{renderSections(body, bannerCount)}</MainShell>
        {chrome('footer', split.footer, bannerCount + body.length)}
      </>
    )
  }

  // Markdown page: the header chrome (the banner, or else the first component,
  // by convention the navbar), then the article, then the trailing components
  // (overlays, and a footer followed by content).
  const headerSections = banner.length > 0 ? [] : body.slice(0, 1)
  const trailingSections = banner.length > 0 ? body : body.slice(1)
  return (
    <>
      {chrome('banner', banner, 0)}
      <MainShell {...shell}>
        {headerSections.length > 0 && renderSections(headerSections, bannerCount)}
        <MarkdownArticle
          markdown={markdownPayload}
          languages={languages}
        />
        {trailingSections.length > 0 &&
          renderSections(trailingSections, bannerCount + headerSections.length)}
      </MainShell>
      {chrome('footer', split.footer, bannerCount + body.length)}
    </>
  )
}
