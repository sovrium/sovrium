/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Context, type Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import {
  detectLanguageIfEnabled,
  validateLanguageSubdirectory,
} from '@/domain/models/app/languages/language-detection'
import { applyCredentialedPageIpCeiling } from '@/presentation/api/middleware/api-ip-ceiling'
import { rememberPageReadApp } from '@/presentation/api/runtime/page-endpoint-readers'
import { answerRenderFailure } from '@/presentation/api/runtime/render-failure-answer'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import { varyOnAcceptLanguage } from '@/presentation/api/runtime/vary'
import { callerTableReaders } from './caller-table-reader'
import { setupContentDirIndexRedirectRoutes } from './content-dir-index-redirect-routes'
import { applyFormFlash } from './form-flash-middleware'
import {
  negotiatedPageAddress,
  notFoundLanguage,
  preferredAddressFor,
  preferredLanguageFor,
} from './language-negotiation'
import { answerLanguageRemainder, answerNotFound } from './language-remainder-route'
import { setupMarkdownExportRoutes } from './markdown-export-routes'
import { renderInLanguage } from './page-language-request'
import { keepRegionsAnswersPrivate } from './page-regions-answer'
import { renderTracedPage } from './page-render-pipeline'
import { extractSession, resolvePreviewMode } from './page-request-session'
import { setupRssFeedRoute } from './rss-feed-routes'
import { setupUrlCanonicalizationRoutes } from './url-canonicalization-routes'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'

/**
 * Setup homepage route
 */
export function setupHomepageRoute(honoApp: Readonly<Hono>, config: HonoAppConfig): Readonly<Hono> {
  const { app, renderErrorPage } = config

  return honoApp.get('/', async (c) => {
    try {
      const session = await extractSession(config, c.req.raw.headers)
      const cookies = getCookie(c)
      const previewMode = resolvePreviewMode(c, session)
      const urlLanguage = preferredLanguageFor(config, cookies, c, session)
      const reqCtx = {
        session,
        cookies,
        previewMode,
        requestQuery: readRequestQuery(c),
        ...(urlLanguage ? { urlLanguage } : {}),
      }
      // Both non-redirecting exits below are the same one; naming it once keeps
      // them from drifting apart and keeps this handler inside its complexity
      // budget now that a third branch shares it. A root that renders nothing —
      // a declared homepage whose own record this caller cannot read — is the
      // ordinary 404, exactly as any other path that renders nothing.
      const renderRoot = async (): Promise<Response> =>
        (await renderTracedPage(c, config, '/', reqCtx)) ??
        answerNotFound(config, c, urlLanguage, session)

      // A remembered choice names its own address, whatever detection is doing.
      // This sits ABOVE the guard below on purpose: that guard is a statement
      // about DETECTION, and a preference is not a guess — an app that turned
      // browser sniffing off has not asked to forget what its reader chose.
      // `Vary: Cookie` is already declared by `preferredLanguageFor`, which
      // must run before any response helper builds the headers.
      const preferredAddress = preferredAddressFor(app.languages, urlLanguage)
      if (preferredAddress !== undefined) {
        return c.redirect(`/${preferredAddress}/`, 302)
      }

      if (!app.languages || app.languages.detectBrowser === false) {
        return await renderRoot()
      }

      // Placed AFTER the guard above and BEFORE the
      // branch below so it covers BOTH outcomes. A monolingual app (or
      // `detectBrowser: false`) never reaches here and emits no `Vary`, which is
      // correct: neither of its branches reads the header.
      //
      // The 200 branch matters as much as the 302. It ships
      // `Cache-Control: public, max-age=300`, so a shared cache stores the
      // English `/` under the bare `/` key and serves it to a French visitor
      // whose redirect then never runs at all.
      varyOnAcceptLanguage(c)

      const detectedLanguage = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
      const targetLanguage = detectedLanguage || app.languages.default

      // A CHOICE outranks a GUESS. The redirect below is browser detection, and
      // sending a visitor who has explicitly picked a language to the locale
      // their browser happens to advertise would overrule that pick with a
      // header they never set — and do it through a URL, which then wins over
      // the preference for good.
      if (targetLanguage !== app.languages.default && urlLanguage === undefined) {
        return c.redirect(`/${targetLanguage}/`, 302)
      }

      return await renderRoot()
    } catch (error) {
      return answerRenderFailure(c, error, (requestId) =>
        renderErrorPage(app, undefined, requestId)
      )
    }
  })
}

/**
 * Handle the bare `/:lang` route (no trailing slash).
 *
 * A language-prefixed root requested WITHOUT a trailing
 * slash (e.g. `/en`) permanently redirects (301) to its canonical
 * trailing-slash form (`/en/`), which is the surface the language homepage
 * route serves. This keeps a single canonical URL per language root for SEO
 * and avoids the language homepage being reachable under two distinct paths.
 *
 * The redirect fires ONLY when the single path segment is a
 * configured app language. A non-language single segment (e.g. `/about`) is
 * passed through to the catch-all via `next()` so ordinary top-level pages are
 * untouched by the trailing-slash rule.
 */
function handleBareLanguageRoute(config: HonoAppConfig) {
  const { app } = config
  return async (c: Context, next: () => Promise<void>) => {
    const urlLanguage = validateLanguageSubdirectory(app, c.req.path)
    if (urlLanguage === undefined) {
      return next()
    }
    return c.redirect(`/${urlLanguage}/`, 301)
  }
}

/**
 * Handle /:lang/ route (homepage in specific language)
 */
function handleLanguageHomepageRoute(config: HonoAppConfig) {
  const { app, renderErrorPage } = config
  return async (c: Context) => {
    try {
      const { path } = c.req
      const session = await extractSession(config, c.req.raw.headers)
      const cookies = getCookie(c)
      const detectedLanguage = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
      // On exact `/:lang/` matches, the URL prefix is authoritative for locale —
      // it must beat the browser Accept-Language so `/en/` never renders French,
      // and it is passed on as `urlLanguage` so it also beats a page's own
      // `meta.lang`.
      const urlLanguage = validateLanguageSubdirectory(app, path)
      const base = {
        session,
        cookies,
        previewMode: resolvePreviewMode(c, session),
        requestQuery: readRequestQuery(c),
        urlLanguage,
      }
      const exact = await renderInLanguage(
        config,
        path,
        { ...base, detectedLanguage: urlLanguage ?? detectedLanguage },
        c
      )
      if (exact) return exact
      if (!urlLanguage) {
        return answerNotFound(config, c, notFoundLanguage(config, c, base), session)
      }
      const lang = await renderInLanguage(
        config,
        '/',
        { ...base, detectedLanguage: urlLanguage },
        c
      )
      return lang ?? answerNotFound(config, c, urlLanguage, session)
    } catch (error) {
      const detectedLang = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
      return answerRenderFailure(c, error, (id) => renderErrorPage(app, detectedLang, id))
    }
  }
}

/**
 * Handle /:lang/* route (pages in specific language)
 */
function handleLanguagePageRoute(config: HonoAppConfig) {
  const { app, renderErrorPage } = config
  return async (c: Context) => {
    const { path } = c.req
    const session = await extractSession(config, c.req.raw.headers)
    const cookies = getCookie(c)
    const detectedLanguage = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
    // A `/:lang/` prefix beats Accept-Language and `meta.lang`. `/:lang/*` also
    // matches a prefix-less `/archive`: there the remembered choice takes its rank.
    const urlLanguage = validateLanguageSubdirectory(app, path)
    const ranked = urlLanguage ?? preferredLanguageFor(config, cookies, c, session)
    // A bare address the browser's language chooses: Vary, and its language's address.
    const negotiated = urlLanguage ? undefined : negotiatedPageAddress(config, c, ranked)
    if (negotiated !== undefined) return c.redirect(negotiated, 302)
    const base = {
      session,
      cookies,
      previewMode: resolvePreviewMode(c, session),
      requestQuery: readRequestQuery(c),
      urlLanguage,
    }
    try {
      const exact = await renderInLanguage(
        config,
        path,
        { ...base, urlLanguage: ranked, detectedLanguage: urlLanguage ?? detectedLanguage },
        c
      )
      if (exact) return exact
      if (!urlLanguage) {
        return answerNotFound(config, c, ranked ?? detectedLanguage, session)
      }
      return await answerLanguageRemainder(config, c, base, urlLanguage)
    } catch (error) {
      return answerRenderFailure(c, error, (id) => renderErrorPage(app, detectedLanguage, id))
    }
  }
}

/**
 * Setup language subdirectory routes
 */
export function setupLanguageRoutes(
  honoApp: Readonly<Hono>,
  config: HonoAppConfig
): Readonly<Hono> {
  return honoApp
    .get('/:lang', handleBareLanguageRoute(config))
    .get('/:lang/', handleLanguageHomepageRoute(config))
    .get('/:lang/*', handleLanguagePageRoute(config))
}

/**
 * Setup dynamic page routes
 */
export function setupDynamicPageRoutes(
  honoApp: Readonly<Hono>,
  config: HonoAppConfig
): Readonly<Hono> {
  const { app } = config

  return honoApp.get('*', async (c) => {
    const { path } = c.req
    const session = await extractSession(config, c.req.raw.headers)
    const cookies = getCookie(c)
    const detectedLanguage = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
    const previewMode = resolvePreviewMode(c, session)
    const requestQuery = readRequestQuery(c)
    const urlLanguage = preferredLanguageFor(config, cookies, c, session)
    // A bare address the browser's language chooses: Vary, and its language's address.
    const negotiated = negotiatedPageAddress(config, c, urlLanguage)
    if (negotiated !== undefined) return c.redirect(negotiated, 302)
    const response = await renderInLanguage(
      config,
      path,
      {
        detectedLanguage,
        session,
        cookies,
        previewMode,
        requestQuery,
        ...(urlLanguage ? { urlLanguage } : {}),
      },
      c
    )
    // A path that names no page is still read by someone: the not-found page
    // speaks the reader's remembered language before the browser's guess, the
    // same rank every declared page applies.
    return response ?? answerNotFound(config, c, urlLanguage ?? detectedLanguage, session)
  })
}

/**
 * Chains the embedded console's mount onto a Hono instance, or returns it
 * untouched when the console is not served.
 *
 * INJECTED rather than imported (W5c). The registrar lives in
 * `presentation/api/admin/mount-routes.ts`, beside the handlers it chains, and
 * this module is still in `infrastructure/`; importing it directly would be the
 * reverse-arrow edge the wave exists to remove. The same inversion closed
 * `register-agent-schedules.ts` in W5b — the callback is supplied by
 * `compose-hono-app.ts`, a pinned composition root that may already reach
 * presentation, so the EDGE moves instead of the file.
 *
 * It stays injected after `page-routes.ts` itself moves: `admin` is a different
 * slug from `pages`, so a direct import would be a cross-slug edge there too.
 */
type MountRegistrar = (
  honoApp: Readonly<Hono>,
  config: HonoAppConfig,
  callerReaders: typeof callerTableReaders
) => Readonly<Hono>

/**
 * The other routes the composition root splices into the chain, each at a
 * fixed position. Injected for the reason {@link MountRegistrar} is: the
 * developer routes live in `api/server/`, a different slug, and the password
 * lock in `api/forms/`. Absent, each is a no-op.
 */
interface PageRouteHooks {
  /** The `pages[].access.password` lock, ahead of every route drawing a page. */
  readonly lockPasswordPages?: (routes: Readonly<Hono>, config: HonoAppConfig) => Readonly<Hono>
  /** The developer-only `/test/*` routes, behind the per-address ceiling and the form flash. */
  readonly developerRoutes?: (routes: Readonly<Hono>) => Readonly<Hono>
}

const unchanged = (routes: Readonly<Hono>): Readonly<Hono> => routes

/**
 * Setup page routes (homepage, RSS feed, language subdirectories, dynamic pages)
 *
 * Order is significant — Hono dispatches in registration order and the
 * `/:lang/*` route from `setupLanguageRoutes` matches `/feed.xml` (with
 * `:lang = feed.xml`, `* = empty`). `setupRssFeedRoute` therefore has to
 * be registered BEFORE language routes (and before the catch-all `*` in
 * `setupDynamicPageRoutes`) so the RSS handler wins the match.
 */
export function setupPageRoutes(
  honoApp: Readonly<Hono>,
  config: HonoAppConfig,
  setupAdminMountRoutes: MountRegistrar,
  hooks: PageRouteHooks = {}
): Readonly<Hono> {
  const { lockPasswordPages = unchanged, developerRoutes = unchanged } = hooks
  return setupDynamicPageRoutes(
    setupLanguageRoutes(
      // trailing-slash normalization + the unprefixed-path language fallback.
      // AFTER the `contentDir.index` 301 and BEFORE the language
      // routes: `/:lang/*` is terminal — it 404s rather than calling `next()` —
      // so a canonicalizing catch-all mounted after it would be dead code for
      // every two-plus-segment path, and `/manifesto/` matches it with
      // `lang = 'manifesto'` so single-segment paths would be missed too.
      // Mounted here rather than at the `server.ts` redirect position because
      // `/_admin` is registered INSIDE this function and would be shadowed.
      setupUrlCanonicalizationRoutes(
        // The pages layout markdown pages requirement: the server-mode 301 that
        // sends a `contentDir.index` article's slugged URL (`/docs/introduction`)
        // to the collection base path (`/docs`). Registered AFTER the `.md` export
        // route (so the index article's `.md`/`Accept` twins still serve raw
        // markdown 200) and BEFORE the language + catch-all routes. Falls through
        // (`next()`) for every non-index request.
        setupContentDirIndexRedirectRoutes(
          // The per-page `.md` export twin is registered BEFORE the language routes and
          // the catch-all (`*`), where a `.md` path matches no page and would 404. It
          // falls through (`next()`) for every other request.
          setupMarkdownExportRoutes(
            // The `pages[].access.password` lock, injected as the console's mount is: AFTER
            // the engine's own addresses (the console, the feed, and everything mounted before
            // this function), BEFORE every route drawing a page (the homepage, the `.md` twin,
            // the language routes, the catch-all), so a `/:slug` password page hides no asset.
            setupHomepageRoute(
              lockPasswordPages(
                // [internal ref] / founder decision D1: the embedded-console mount
                // (`/_admin`, unless `admin: false` or `SOVRIUM_ADMIN=off` take it
                // away) is registered BEFORE the language routes and the
                // dynamic-page catch-all (`*`), so the mount wins over the
                // operator's own page resolution and a `/{lang}/*` route cannot
                // swallow it. The mount is independent of, and never shadowed by,
                // the operator's config.
                setupAdminMountRoutes(
                  setupRssFeedRoute(
                    developerRoutes(
                      // The per-address ceiling for requests that carry a credential,
                      // ahead of every route that looks a session up; then a form's
                      // carried toast, drawn on the page its POST lands on.
                      applyFormFlash(
                        applyCredentialedPageIpCeiling(
                          keepRegionsAnswersPrivate(rememberPageReadApp(honoApp as Hono))
                        )
                      )
                    ),
                    config
                  ),
                  config,
                  callerTableReaders
                ),
                config
              ),
              config
            ),
            config
          ),
          config
        ),
        config
      ),
      config
    ),
    config
  )
}
