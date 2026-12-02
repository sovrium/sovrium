/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page asked for in a language it is not published in: a draft language.
 *
 * A page listing `languages` is published in those alone. Asked for in another
 * declared language, it is answered in one of three ways:
 *
 *  - on an instance that previews drafts (`PAGES_PREVIEW_DRAFT_LANGUAGES=true`,
 *    read once at start and handed in as `config.draftLanguagesServed`), it is drawn for the one reader asking: never stored
 *    in the page cache, never shared (`Cache-Control: private, no-store`), and
 *    marked not to be indexed (`X-Robots-Tag: noindex, nofollow`, and the robots
 *    meta tag the renderer writes);
 *  - asked at an address naming the language (`/fr/about`), it answers as an
 *    address that does not exist: the caller's ordinary not-found answer;
 *  - asked at an address naming no language, in a language the reader's
 *    remembered choice or browser chose, it is drawn in the default language,
 *    which every page is published in.
 *
 * The renderer refuses a draft on its own too (`page-draft-language.ts`), so a
 * route reaching the pipeline another way never draws one.
 */

import { validateLanguageSubdirectory } from '@/domain/models/app/languages/language-detection'
import {
  DRAFT_ROBOTS_DIRECTIVE,
  declaresDraftAddresses,
  isPagePublishedIn,
  withPublishedAddresses,
} from '@/domain/models/app/pages/page-languages-service'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import { decidePageCache } from './page-cache-decision'
import { renderWithCache, type PageRequestContext } from './page-render-pipeline'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** Whether this request asks for the page at `path` in a language it is not published in. */
const isDraftRequest = (
  { app }: HonoAppConfig,
  path: string,
  { detectedLanguage, urlLanguage, session, previewMode }: PageRequestContext
): boolean => {
  const { page } = decidePageCache(app, path, { session, previewMode }).classification
  if (page === undefined || page.languages === undefined) return false
  const { lang } = resolvePageLanguage(page, app.languages, detectedLanguage, urlLanguage)
  return !isPagePublishedIn(page, app.languages, lang)
}

/**
 * Whether this server serves draft languages: the value its start decoded and
 * the composition root handed in, never the environment read again.
 */
const draftLanguagesServed = (config: Pick<HonoAppConfig, 'draftLanguagesServed'>): boolean =>
  config.draftLanguagesServed === true

/** Each app as routes see it outside a preview, built once per app. */
const publishedRoutingApps = new WeakMap<App, App>()

/** {@link routingAppFor} outside a preview: the app with its draft addresses removed. */
const publishedRoutingAppOf = (app: App): App => {
  const known = publishedRoutingApps.get(app)
  if (known !== undefined) return known
  const pages = app.pages ?? []
  const routing = declaresDraftAddresses(pages)
    ? { ...app, pages: pages.map(withPublishedAddresses) }
    : app
  publishedRoutingApps.set(app, routing)
  return routing
}

/**
 * The app as the routes answering `c` match and redirect against. Outside a
 * preview, an address in a language a page is not published in (a path per
 * language whose language is a draft) is matched by no route and is the
 * source or target of no redirect, so it answers exactly as an address that
 * does not exist. On a preview instance every address is kept.
 */
export const routingAppFor = (config: Pick<HonoAppConfig, 'app' | 'draftLanguagesServed'>): App =>
  draftLanguagesServed(config) ? config.app : publishedRoutingAppOf(config.app)

/**
 * {@link renderWithCache}, for a page in the language it is asked for: a draft
 * language is previewed, refused, or drawn in the default language (see the
 * module note). `undefined` is the caller's not-found answer.
 */
export const renderInLanguage = (
  config: HonoAppConfig,
  path: string,
  reqCtx: PageRequestContext,
  c: Context
): Promise<Response | undefined> => {
  if (!isDraftRequest(config, path, reqCtx)) return renderWithCache(config, path, reqCtx, c)
  if (draftLanguagesServed(config)) {
    // Set before the page is sent: the response keeps the headers its context holds.
    c.header('X-Robots-Tag', DRAFT_ROBOTS_DIRECTIVE)
    const preview: PageRequestContext = Object.assign({}, reqCtx, { servesDraftLanguages: true })
    return renderWithCache(config, path, preview, c)
  }
  if (validateLanguageSubdirectory(config.app, c.req.path) !== undefined) {
    return Promise.resolve(undefined)
  }
  const fallback = config.app.languages?.default ?? ''
  return renderWithCache(
    config,
    path,
    { ...reqCtx, urlLanguage: fallback, detectedLanguage: fallback },
    c
  )
}
