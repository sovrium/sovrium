/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Context, type Hono } from 'hono'
import { analyticsConsentHold } from '@/domain/models/app/consent/consent-version-service'
import { hasPageSearchComponent } from '@/domain/models/app/pages/has-page-search'
import { searchIndexDir } from '@/domain/models/process-env/data-dir'
import { generateTrackingScript } from '@/infrastructure/analytics/tracking-script'
import {
  clientScriptSource,
  HASHED_TOP_LEVEL_ENTRIES,
  readClientEntry,
  readScript,
  resolveClientScriptPaths,
  serveHashedTopLevelEntry,
  servesPrebuiltEntries,
} from '@/infrastructure/assets/client-entries'
import { hashedEntryPattern, stableEntryResponse } from '@/infrastructure/assets/client-entry-hash'
import { compileCSS } from '@/infrastructure/css/compiler'
import {
  consoleCssHash,
  getVersionedCssHash,
  parseVersionedCssHash,
  VERSIONED_CSS_FILE_PATTERN,
} from '@/infrastructure/css/versioned-css-path'
import { logError } from '@/infrastructure/logging/logger'
import { adminMountsFor, scopedAppForMount } from '../admin-mounts'
import { runRequestEffect } from '../run-request-effect'
import {
  ENTRY_CACHE_CONTROL,
  assetCacheControl,
  getCacheControlHeader,
  isProduction,
} from './asset-cache-control'
import { setupClientChunkRoutes } from './client-chunk-routes'
import { setupDefaultFaviconRoute } from './default-favicon-route'
import {
  setupBrandMarkRoute,
  setupDesignSystemSampleRoute,
  setupEngineGlyphRoute,
  setupWebFontRoutes,
} from './embedded-asset-routes'
import { setupIslandRoutes } from './island-assets'
import { setupPublicDirRoute } from './public-dir-route'
import type { App } from '@/domain/models/app'

/**
 * Resolve WHICH app a versioned stylesheet request is asking for.
 *
 * The server hosts two apps, not one: the operator's, and Sovrium's own
 * `/_admin` console (a separate embedded config). Each links its own hash, so
 * the hash is the request's statement of which stylesheet it wants.
 *
 * Both stylesheets carry the SAME operator tokens — the operator's `design`
 * cascades onto the console chrome — and differ because the console's is
 * compiled from its own pages, its own single-zone map, its own preset classes,
 * and the scoped design-system layer no operator page carries. The hash selects
 * genuinely different content, not "themed" against "unthemed".
 *
 * Anything else — an unknown hash, or HTML cached from a previous deploy —
 * falls back to the operator app. That fallback is load-bearing: resolving by
 * hash makes "no app matches" a natural 404, and a 404 here leaves every
 * visitor still holding old HTML staring at an unstyled page. Serving working
 * CSS under a short cache header is always the better answer.
 */
const resolveCssApp = (requestedHash: string, operatorApp: App): App => {
  // Rebuilt rather than compared against a constant: the console's stylesheet
  // stopped being theme-independent when the design-system section began
  // drawing the operator's system FLAT in the console document. Its hash now
  // folds in that scoped layer, so recognising it means reconstructing the same
  // console app the rendered page linked — which is exactly what
  // `resolveScopedMountApp` memoizes, from the operator app this route
  // already holds.
  const consoleApp = adminMountsFor(operatorApp)
    .map((mount) => scopedAppForMount(mount, operatorApp))
    .find((candidate) => requestedHash === consoleCssHash(candidate))
  return consoleApp ?? operatorApp
}

/**
 * Setup CSS compilation route
 *
 * Serves dynamically compiled CSS with theme tokens at /assets/output.css
 *
 * The compile runs through {@link runRequestEffect}, as every request program
 * does, so it is traced under the request's own span and logged with it.
 *
 * @param honoApp - Hono application instance
 * @param app - Application configuration
 * @returns Hono app with CSS route configured
 */
export function setupCSSRoute(honoApp: Readonly<Hono>, app: App): Readonly<Hono> {
  return (
    honoApp
      .get('/assets/output.css', async (c) => {
        try {
          const result = await runRequestEffect(c, compileCSS(app))

          return c.text(result.css, 200, {
            'Content-Type': 'text/css',
            'Cache-Control': getCacheControlHeader(),
          })
        } catch (error) {
          logError('[CSS] Compilation failed', error)
          return c.text('/* CSS compilation failed */', 500, {
            'Content-Type': 'text/css',
          })
        }
      })
      // The param MUST span the WHOLE path segment. Hono's router does not match
      // a param embedded mid-segment between a literal prefix and suffix
      // (`/assets/output-:hash{…}.css` compiles but never matches — every
      // rendered page then links a 404ing stylesheet and renders unstyled), so
      // the regex carries the `output-`/`.css` literals and the hash is sliced
      // back out of the matched filename.
      .get(`/assets/:file{${VERSIONED_CSS_FILE_PATTERN}}`, async (c) => {
        // Content-versioned stylesheet URL (linked by rendered HTML). The hash
        // is derived from the theme + candidate inputs that determine the CSS
        // and from the engine compiling them (`versioned-css-path.ts`), so an
        // upgrade moves the URL too. It both SELECTS the app to compile (see
        // `resolveCssApp` — the operator's pages and Sovrium's console link
        // different hashes and must get different stylesheets) and decides how
        // long the answer may be cached. The CURRENT hash may be cached
        // forever; a STALE hash (HTML cached from a previous deploy) still gets
        // working CSS under the short header — never a 404 and never an
        // unstyled page.
        try {
          const requestedHash = parseVersionedCssHash(c.req.param('file'))
          const cssApp = resolveCssApp(requestedHash, app)
          const result = await runRequestEffect(c, compileCSS(cssApp))
          const isCurrent = requestedHash === getVersionedCssHash(cssApp)
          return c.text(result.css, 200, {
            'Content-Type': 'text/css',
            'Cache-Control':
              isCurrent && isProduction
                ? 'public, max-age=31536000, immutable'
                : getCacheControlHeader(),
          })
        } catch (error) {
          logError('[CSS] Compilation failed', error)
          return c.text('/* CSS compilation failed */', 500, {
            'Content-Type': 'text/css',
          })
        }
      })
  )
}

/**
 * Create handler for serving a stable-named JavaScript file (served `no-cache`
 * with an `ETag` — see {@link ENTRY_CACHE_CONTROL}).
 *
 * @param scriptName - Display name for error logging
 * @param scriptPath - File path to JavaScript file
 * @returns Hono route handler function
 */
export function createJavaScriptHandler(
  scriptName: string,
  scriptPath: string | (() => Promise<string>)
) {
  return async (c: Readonly<Context>) => {
    try {
      return stableEntryResponse(
        c.req.raw,
        await readScript(scriptPath),
        ENTRY_CACHE_CONTROL.stable
      )
    } catch (error) {
      logError('[assets] failed to load script', error, { script: scriptName })
      return c.text(`/* ${scriptName} failed to load */`, 500, {
        'Content-Type': 'application/javascript',
      })
    }
  }
}

/**
 * Setup built-in analytics tracking script route
 *
 * Serves dynamically generated analytics tracking script at /assets/analytics.js
 * Template variables are replaced at serve time with app-specific values.
 * Only serves the script when built-in analytics is enabled.
 *
 * @param honoApp - Hono application instance
 * @param app - Application configuration
 * @returns Hono app with analytics script route configured
 */
export function setupAnalyticsScriptRoute(honoApp: Readonly<Hono>, app: App): Readonly<Hono> {
  const analyticsEnabled = app.analytics !== undefined && app.analytics !== false

  if (!analyticsEnabled) return honoApp

  const scriptContent = generateTrackingScript(
    '/api/analytics/collect',
    app.name,
    analyticsConsentHold(app.consent)
  )

  return honoApp.get('/assets/analytics.js', (c) => {
    return c.text(scriptContent, 200, {
      'Content-Type': 'application/javascript',
      'Cache-Control': getCacheControlHeader(),
    })
  })
}

/**
 * Setup client runtime bundle route
 *
 * Serves the loader entry at /assets/client.js; {@link setupClientChunkRoutes} serves its chunks.
 *
 * @param honoApp - Hono application instance
 * @returns Hono app with client bundle route configured
 */
export function setupClientBundleRoute(honoApp: Readonly<Hono>): Readonly<Hono> {
  return honoApp.get('/assets/client.js', async (c) => {
    try {
      return stableEntryResponse(c.req.raw, await readClientEntry(), ENTRY_CACHE_CONTROL.stable)
    } catch (error) {
      logError('[assets] failed to build client bundle', error)
      return c.text('/* client bundle build failed */', 500, {
        'Content-Type': 'application/javascript',
      })
    }
  })
}

/**
 * Setup JavaScript asset routes
 *
 * Serves client-side JavaScript files at /assets/*.js
 *
 * @param honoApp - Hono application instance
 * @returns Hono app with JavaScript routes configured
 */
export function setupJavaScriptRoutes(honoApp: Readonly<Hono>): Readonly<Hono> {
  return honoApp
    .get(
      '/assets/language-switcher.js',
      createJavaScriptHandler('language-switcher.js', clientScriptSource('language-switcher.js'))
    )
    .get(
      '/assets/scroll-animation.js',
      createJavaScriptHandler('scroll-animation.js', clientScriptSource('scroll-animation.js'))
    )
}

/**
 * Mount the hashed top-level entry routes (prebuilt modes only).
 *
 * The current names are registered as LITERAL routes as well as through the
 * pattern: static generation (`sovrium build`) only writes literal routes, and
 * a static site whose pages reference `/assets/client-<hash>.js` must contain
 * that file.
 */
export async function setupHashedEntryRoutes(honoApp: Readonly<Hono>): Promise<Readonly<Hono>> {
  if (!servesPrebuiltEntries) return honoApp
  const paths = Object.values(await resolveClientScriptPaths())
  const withCurrent = paths.reduce<Readonly<Hono>>(
    (app, path) =>
      app.get(
        path,
        async (c) =>
          (await serveHashedTopLevelEntry(
            c.req.raw,
            path.slice('/assets/'.length),
            ENTRY_CACHE_CONTROL
          )) ?? c.notFound()
      ),
    honoApp
  )
  return withCurrent.get(
    `/assets/:file{${hashedEntryPattern(Object.keys(HASHED_TOP_LEVEL_ENTRIES))}}`,
    async (c) =>
      (await serveHashedTopLevelEntry(c.req.raw, c.req.param('file'), ENTRY_CACHE_CONTROL)) ??
      c.notFound()
  )
}

/**
 * Mount the static asset routes: CSS, JavaScript, islands, and optionally a public directory.
 *
 * The page-search index (`/sovrium-search/*`) is served from the data
 * directory the boot wrote it into (`searchIndexDir`), mounted BEFORE the
 * app's own `public/` folder so a stale copy an older version left there can
 * never shadow the current index. That directory holds nothing but
 * `sovrium-search/`, so mounting it exposes nothing else of the data dir.
 *
 * @param honoApp - Hono application instance
 * @param app - Application configuration
 * @param publicDir - Optional directory to serve static files from
 * @param mounts - The private assets' real paths, and the shared `public/` folders
 * @returns Hono app with static asset routes configured
 */
export async function setupStaticAssets(
  honoApp: Readonly<Hono>,
  app: App,
  publicDir?: string,
  mounts: {
    /** Real paths of the private assets, never served from a public folder. */
    readonly privateRealpaths?: ReadonlySet<string>
    /** Listed shared folders' `public/`, served after `publicDir`. */
    readonly sharedPublicDirs?: readonly string[]
  } = {}
): Promise<Readonly<Hono>> {
  const { privateRealpaths, sharedPublicDirs = [] } = mounts
  const withHashed = await setupHashedEntryRoutes(
    setupClientBundleRoute(setupJavaScriptRoutes(setupCSSRoute(honoApp, app)))
  )
  const withEntries = await setupClientChunkRoutes(withHashed, assetCacheControl)
  const withAssets = setupWebFontRoutes(
    setupEngineGlyphRoute(
      setupBrandMarkRoute(
        setupDesignSystemSampleRoute(setupIslandRoutes(setupAnalyticsScriptRoute(withEntries, app)))
      )
    )
  )
  // `setupPublicDirRoute` is async: it realpath()s the directory once at mount
  // (see its docstring); a missing directory returns the app unchanged.
  const withSearch = hasPageSearchComponent(app)
    ? await setupPublicDirRoute(withAssets, searchIndexDir(process.env, process.pid))
    : withAssets
  const withPublic = publicDir
    ? await setupPublicDirRoute(withSearch, publicDir, privateRealpaths)
    : withSearch
  // A listed shared folder's `public/` answers only what the app's own did
  // not: each root is mounted after it, each with its own link rule.
  const withShared = await sharedPublicDirs.reduce<Promise<Readonly<Hono>>>(
    async (mounted, directory) => setupPublicDirRoute(await mounted, directory, privateRealpaths),
    Promise.resolve(withPublic)
  )
  return setupDefaultFaviconRoute(withShared, app)
}
