/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * From a page whose components are resolved to its document: the passes that
 * need the request's path, the document's own assets, the draw, and the passes
 * over the drawn HTML. The second half of `renderDeclaredPage`
 * (`render-page.tsx`), which a page sent in parts runs once for the page and
 * once for each section drawn on its own (`page-sections.ts`).
 */

import { openerOf } from '@/domain/models/app/auth/organization-record-service'
import { frontmatterAccess, isArticleReadable } from '@/domain/models/app/pages/content-dir-access'
import { isEngineOrganizationPage } from '@/domain/models/app/pages/engine-built-page-service'
import {
  isContentDirSlugNotFound,
  resolveMarkdownPage,
} from '@/presentation/render/markdown/markdown-page-resolver'
import { stampAccountDeletion } from '@/presentation/render/resolve/account-deletion-stamp'
import { resolvePageBacklinks } from '@/presentation/render/resolve/backlinks-resolver'
import {
  codeContentLanguageOf,
  resolveComponentsCodeHighlights,
  resolvePageCodeHighlights,
} from '@/presentation/render/resolve/code-highlight-resolver'
import { highlightComponentCodeBlocks } from '@/presentation/render/resolve/component-code-highlighter'
import { stampTemplateIslands } from '@/presentation/render/resolve/data-source-rows'
import { resolveDerivedBreadcrumbs } from '@/presentation/render/resolve/derived-breadcrumb-resolver'
import { stampOpeningForms } from '@/presentation/render/resolve/opening-form-stamp'
import {
  stampOrganizationBlocks,
  organizationFactsForPage,
} from '@/presentation/render/resolve/organization-blocks-stamp'
import { stampPasskeyAsk } from '@/presentation/render/resolve/passkey-ask-stamp'
import { gatePresenceChoices } from '@/presentation/render/resolve/presence-choice-resolver'
import { stampChannelControls } from '@/presentation/render/resolve/shared-channel-controls'
import { resolveSidebarCurrentEntries } from '@/presentation/render/resolve/sidebar-current-resolver'
import { resolvePageSidebar } from '@/presentation/render/resolve/sidebar-resolver'
import { withAppConnectionScript } from '@/presentation/render/scripts/app-connection-script'
import { withDrawnPageScript } from '@/presentation/render/scripts/drawn-page-script'
import { withInstallTags } from '@/presentation/render/scripts/install-tags'
import { resolveSidebarScopedEntries } from '../resolve/sidebar-scope-resolver'
import { rootRelativeFavicons, servedBelowRoot } from './favicon-address'
import { documentRequestFacts } from './head-references'
import { noopDb } from './page-access-gating'
import { resolveClientScriptPaths } from './page-client-runtime-assets'
import { renderPageHtml, resolveIslandAssets, type IslandBuilder } from './page-document-assembly'
import { resolvePageLanguage } from './page-lang-resolver'
import { appNavigates } from './page-navigation-attributes'
import { pagePayloadForReader } from './page-payload-for-reader'
import { pageWithHeldSections } from './page-sections'
import { absolutizeSharingImage } from './sharing-image-address'
import type { PageRenderResult } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { CallerCapability } from '@/domain/models/app/pages/components/visibility'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'
import type { RequestPage } from '@/presentation/render/resolve/page-collection-resolver'

/** Whether an article gated by its front matter admits the reader (after the page access). */
const articleAdmits = (
  markdownPayload: { readonly frontmatter: Readonly<Record<string, string>> } | undefined,
  app: App,
  session: SessionInfo | undefined
): boolean =>
  markdownPayload === undefined ||
  isArticleReadable(undefined, frontmatterAccess(markdownPayload.frontmatter), app, session)

/** What the request and the head phase settled, for every document drawn from the page. */
export interface PageDocumentContext {
  readonly app: App
  readonly path: string
  readonly session: SessionInfo | undefined
  readonly routeParams: Readonly<Record<string, string>>
  readonly indexBasePathPattern: string | undefined
  readonly readsBegan: number
  readonly options:
    | (Parameters<typeof documentRequestFacts>[3] & {
        readonly detectedLanguage?: string
        readonly cookies?: Readonly<Record<string, string>>
        readonly db?: DataSourceDb
        readonly islandBuilder?: IslandBuilder
        readonly requestQuery?: Readonly<Record<string, string>>
        readonly requestOrigin?: string
        readonly basePath?: string
        readonly engineVersion?: string
        readonly urlLanguage?: string
        readonly callerCapabilities?: readonly CallerCapability[]
        readonly devNotice?: false
      })
    | undefined
}

/**
 * The page and the app's templates with what a form opening an organisation and
 * a button asking for a passkey read, both in the language of the page.
 */
const withStaffStamps = (
  { page }: RequestPage,
  { app, session, options }: PageDocumentContext,
  lang: string
) => {
  const kept = options?.hostApp ?? app
  const opener = session === undefined ? options?.db?.callerFieldReader : openerOf(kept, session)
  const opening = [kept, opener, lang] as const
  const ending = [kept, lang, app.languages] as const
  return {
    templates: stampPasskeyAsk(stampOpeningForms(app.components, ...opening), ...ending),
    drawn: stampPasskeyAsk(stampOpeningForms(page, ...opening), ...ending),
  }
}

/**
 * The document of a resolved page: `undefined` for a 404 and the 401 of a
 * guarded data source as they are. `bound` is the page as its head phase left
 * it, when this document is drawn around sections sent after it: what the
 * document loads is decided with them, though they are not drawn in it.
 */
// eslint-disable-next-line complexity, max-lines-per-function -- the request-path passes, the document's assets, the draw and the passes over its HTML: one sequence
export async function finishPageDocument(
  resolved: RequestPage | { readonly unauthorized: true } | undefined,
  context: PageDocumentContext,
  bound?: Page
): Promise<PageRenderResult> {
  const { app, path, session, routeParams, indexBasePathPattern, readsBegan, options } = context
  const {
    detectedLanguage,
    cookies,
    db,
    islandBuilder,
    requestQuery,
    requestOrigin,
    basePath,
    engineVersion,
    urlLanguage,
    callerCapabilities,
  } = options ?? {}
  if (resolved === undefined) return undefined
  if ('unauthorized' in resolved) return { unauthorized: true }
  // These passes need the REQUEST path, which no renderer is handed. The one that can
  // DELETE its input runs BEFORE the current-page mark: a mark on a row it then removes
  // would be an `aria-current` nobody can reach; both island call-sites get this same
  // `page`. The mark takes the RAW request query (`?category=…` is current only when the
  // reader carries it). A filter bar's Online / Offline choice is kept only for a reader
  // shown presence.
  const { lang } = resolvePageLanguage(resolved.page, app.languages, detectedLanguage, urlLanguage)
  const { templates, drawn } = withStaffStamps(resolved, context, lang)
  const page: Page = rootRelativeFavicons(
    resolveSidebarCurrentEntries(
      resolveSidebarScopedEntries(
        resolveDerivedBreadcrumbs(
          resolvePageBacklinks(gatePresenceChoices(drawn, app, session), {
            app,
            session,
            path,
            basePath,
            detectedLanguage,
            urlLanguage,
          }),
          path,
          basePath
        ),
        path,
        basePath,
        { session, app, granted: callerCapabilities }
      ),
      path,
      basePath,
      { requestQuery, languages: app.languages, detectedLanguage, urlLanguage }
    ),
    basePath ?? '',
    servedBelowRoot({ path, urlLanguage, basePath })
  )

  // What the document loads is decided with the sections sent after it, though it draws none.
  const loaded = pageWithHeldSections(page, bound)
  const navigation = appNavigates(app, basePath) && !isEngineOrganizationPage(page)
  // Highlight `code` blocks before `renderToString` (a `tabs` panel serialises early), in-language.
  const codeLanguage = codeContentLanguageOf(app, lang)
  const [
    resolvedSidebar,
    islandAssets,
    clientScriptPaths,
    markdownPayload,
    highlightedComponents,
    highlightedTemplates,
    organizationFacts,
  ] = await Promise.all([
    resolvePageSidebar(page.layout?.sidebar, app, { session, cookies, db: db ?? noopDb }),
    resolveIslandAssets(loaded, templates, islandBuilder, navigation),
    resolveClientScriptPaths(islandBuilder),
    resolveMarkdownPage(page, routeParams, app, detectedLanguage, indexBasePathPattern, (fm) =>
      isArticleReadable(undefined, frontmatterAccess(fm), app, session)
    ),
    resolvePageCodeHighlights(page.components, codeLanguage),
    // A `{ component: name }` list is stamped in its TEMPLATE, which the renderer expands.
    resolveComponentsCodeHighlights(
      stampTemplateIslands(templates, { app, routeParams }),
      codeLanguage
    ),
    organizationFactsForPage(page.components, app, session, db),
  ])

  // A contentDir slug with no markdown file is a 404, not an empty article shell.
  if (
    (markdownPayload === undefined && (await isContentDirSlugNotFound(page, routeParams))) ||
    !articleAdmits(markdownPayload, app, session)
  )
    return undefined
  const inOrganizations = <T extends Page['components'] | App['components']>(drawn: T): T =>
    stampAccountDeletion(stampOrganizationBlocks(drawn, organizationFacts), {
      app,
      lang,
      urlLanguage,
    })
  const pageHtml = await islandAssets.withIslandPreloads(
    renderPageHtml({
      app,
      page: pageWithHeldSections(
        stampChannelControls({
          ...page,
          components: inOrganizations(highlightedComponents),
        }),
        bound
      ),
      appComponents: inOrganizations(highlightedTemplates),
      routeParams,
      detectedLanguage,
      urlLanguage,
      islandEntryFile: islandAssets.entryFile,
      clientScriptPaths,
      islandPreloadHrefs: islandAssets.preloadHrefs,
      resolvedSidebar,
      markdownPayload,
      session,
      devNotice: options?.devNotice,
      navigation,
      languageAddresses: resolved.languageAddresses,
      ...documentRequestFacts(app, routeParams, path, options),
    })
  )
  // Shiki splices its markup into each standalone `code` placeholder (a no-op without one), after
  // the one filter over every island payload: nothing names a field the reader may not read.
  const readerHtml = await pagePayloadForReader(pageHtml, { app, session, db })
  const connected = withAppConnectionScript(
    await highlightComponentCodeBlocks(absolutizeSharingImage(readerHtml, requestOrigin)),
    { app, session, page: loaded, drawnAt: readsBegan }
  )
  // An app serving several organisations: what the page sends names the one it was drawn in.
  return withInstallTags(withDrawnPageScript(connected, app), { app, engine: engineVersion ?? '' })
}
