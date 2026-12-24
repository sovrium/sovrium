/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { toSSG } from '@hono/bun'
import { Effect, Data } from 'effect'
import { defaultExtensionMap, defaultPlugin } from 'hono/ssg'
import {
  SELF_DISPATCH_ENV_KEY,
  STATIC_BUILD_MARK,
} from '@/application/ports/services/app-self-dispatch'
import { islandFilesReachedBy } from '@/infrastructure/server/route-setup/island-assets'
import type { HttpApp } from '@/application/ports/contracts/http-app'
import type { Hono } from 'hono'
import type { BeforeRequestHook } from 'hono/ssg'

/**
 * SSG Generation Error - infrastructure layer error
 */
export class SSGGenerationError extends Data.TaggedError('SSGGenerationError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * Options for static site generation (infrastructure layer)
 */
export interface SSGOptions {
  readonly outputDir?: string
  readonly baseUrl?: string
  readonly basePath?: string
  readonly deployment?: 'github-pages' | 'generic'
  readonly languages?: readonly string[]
  readonly defaultLanguage?: string
  readonly generateSitemap?: boolean
  readonly generateRobotsTxt?: boolean
  readonly bundleOptimization?: 'split' | 'none'
  readonly pagePaths?: readonly string[] // Explicit list of page paths to generate
  readonly publicDir?: string // Directory containing static assets to copy
}

/**
 * Register explicit page paths in Hono app for SSG discovery
 */
function registerPagePaths(app: Hono, pagePaths: readonly string[]): void {
  const mutableApp = app as Hono

  for (const path of pagePaths) {
    if (path !== '/') {
      mutableApp.get(path, (c) => c.text(''))
    }
  }
}

/**
 * The form runtime's route, `/assets/form-runtime-<8 hex>.js`. Its path is
 * literal, so the crawl would write it into every build, a site with no form
 * included; it is left out of the crawl and written only when a page names it
 * (`writeReachedFormRuntime`).
 */
const FORM_RUNTIME_ROUTE = /^\/assets\/form-runtime-[0-9a-f]{8}\.js$/

/** The runtime's file name as a page names it: in a `src`, or escaped in an island's props. */
const FORM_RUNTIME_REFERENCE = /form-runtime-[0-9a-f]{8}\.js/g

/**
 * Check if a route should be excluded from SSG
 *
 * A static build emits the pages the configuration declares, and the assets
 * those pages reference. It never emits — and never requests — a route the
 * engine mounts for its own HTTP API: an API response is a live readback of a
 * server that is not running, and freezing one into a deployable site ships a
 * value that was true once.
 *
 * The rule is about WHO serves a route, not about how its path is spelled, so
 * the app's own declarations win over the prefix. A configuration is free to
 * declare a page at `/api/v1/users/profile`, and that page is still emitted —
 * which is why `declaredPages` is consulted before the prefix and a bare
 * `startsWith('/api/')` would be wrong.
 *
 * `/__sovrium_dev/` and `/test/` stay as separate literals because their
 * reason is different: they are not API routes, and the dev live-reload SSE
 * stream only ends at SSE_STREAM_MAX_LIFETIME_MS (25s) — toSSG awaits every
 * response body, so crawling it stalls each build for the full lifetime.
 */
function shouldExcludeRoute(pathname: string, declaredPages: ReadonlySet<string>): boolean {
  if (declaredPages.has(pathname)) {
    return false
  }

  return (
    FORM_RUNTIME_ROUTE.test(pathname) ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/__sovrium_dev/') ||
    pathname.startsWith('/test/')
  )
}

/**
 * The file extension `toSSG` gives each response, by its `Content-Type`.
 *
 * Hono's default map, plus `application/javascript`. The engine serves its
 * scripts under that type, and Hono resolves an unmapped type through a MIME
 * table that knows JavaScript only as `text/javascript` — so every script fell
 * through to the `html` fallback and was written as `assets/client.js.html`,
 * while each page still asked for `/assets/client.js`, which a static host
 * then answered 404. Mapped here, a script's route already ends in `.js`, so
 * it is written under its own name.
 */
const SSG_EXTENSION_MAP: Readonly<Record<string, string>> = {
  ...defaultExtensionMap,
  'application/javascript': 'js',
}

/**
 * Normalize file path to be relative to output directory
 */
function normalizeFilePath(file: string, outputDir: string): string {
  const normalizedOutputDir = outputDir.startsWith('./') ? outputDir.substring(2) : outputDir
  const normalizedFile = file.startsWith('./') ? file.substring(2) : file

  if (normalizedFile.startsWith(normalizedOutputDir + '/')) {
    return normalizedFile.substring(normalizedOutputDir.length + 1)
  }
  if (normalizedFile.startsWith(normalizedOutputDir)) {
    return normalizedFile.substring(normalizedOutputDir.length)
  }
  return normalizedFile
}

/** The generated HTML pages' text, which the reached-asset writers below read. */
const readPages = (outputDir: string, files: readonly string[]): Promise<readonly string[]> =>
  Promise.all(
    files
      .filter((file) => file.endsWith('.html'))
      .map((file) => Bun.file(join(outputDir, file)).text())
  )

/**
 * Write the part of the island bundle the generated pages reach, each file as
 * the app serves it, under `assets/islands/`; the paths written, relative to
 * the output directory. A literal route per file would have the crawl request
 * the whole bundle, which no page of the build can fetch from a static host.
 */
async function writeReachedIslandFiles(
  app: Hono | Readonly<Hono>,
  outputDir: string,
  pages: readonly string[]
): Promise<readonly string[]> {
  const islands = await islandFilesReachedBy(app, pages)
  return writeServedFiles(
    app,
    outputDir,
    islands.map((island) => `assets/islands/${island}`)
  )
}

/**
 * Write the form runtime under `assets/` when a generated page names it, and
 * only then: a site whose pages draw no form carries no copy of it.
 */
function writeReachedFormRuntime(
  app: Hono | Readonly<Hono>,
  outputDir: string,
  pages: readonly string[]
): Promise<readonly string[]> {
  const names = new Set(pages.flatMap((page) => page.match(FORM_RUNTIME_REFERENCE) ?? []))
  return writeServedFiles(
    app,
    outputDir,
    [...names].map((name) => `assets/${name}`)
  )
}

/** Write each file as the app serves it at `/<file>`; the files written, a refused one left out. */
async function writeServedFiles(
  app: Hono | Readonly<Hono>,
  outputDir: string,
  files: readonly string[]
): Promise<readonly string[]> {
  const written = await Promise.all(
    files.map(async (file) => {
      const response = await app.request(`/${file}`)
      if (!response.ok) return []
      await Bun.write(join(outputDir, file), await response.arrayBuffer())
      return [file]
    })
  )
  return written.flat()
}

/** `env` with the build's own in-process mark. */
const marked = (env?: object) => ({ ...env, [SELF_DISPATCH_ENV_KEY]: STATIC_BUILD_MARK })

/**
 * `hono` as the build dispatches its pages: every request it answers carries
 * the build's in-process mark on its `env` (`STATIC_BUILD_MARK`), which no
 * header, query or body can claim, so the pages it writes are neither counted
 * at the per-address ceiling nor spend a read budget, however many there are.
 */
export const asStaticBuild = <T extends Hono>(hono: T): T =>
  Object.create(hono, {
    fetch: {
      value: (request: Request, env?: object, context?: Parameters<T['fetch']>[2]) =>
        hono.fetch(request, marked(env), context),
    },
    request: {
      value: (
        input: Parameters<T['request']>[0],
        init?: RequestInit,
        env?: object,
        context?: Parameters<T['request']>[3]
      ) => hono.request(input, init, marked(env), context),
    },
  }) as T

/**
 * Generate static site using Hono's SSG functionality
 *
 * This adapter wraps Hono's toSSG function with Effect.ts patterns
 * and Sovrium-specific logic.
 *
 * @param app - Hono application instance
 * @param options - Static generation options
 * @returns Effect with output directory and generated files
 */
export const generateStaticSite = (
  // The port names only `fetch` (`HttpApp`); every app reaching it is the Hono
  // app `ServerFactory.buildRenderApp` built, which the two casts below restore.
  app: HttpApp,
  options: Readonly<SSGOptions>
): Effect.Effect<
  { readonly outputDir: string; readonly files: readonly string[] },
  SSGGenerationError,
  never
> =>
  Effect.tryPromise({
    try: async () => {
      const outputDir = options.outputDir || './static'
      const hono = app as Hono

      // Register explicit page paths for SSG discovery
      if (options.pagePaths && options.pagePaths.length > 0) {
        registerPagePaths(hono, options.pagePaths)
      }

      // The pages the configuration declares, already filtered for access by
      // `getPublicPagePaths`. They win over the API prefix in the exclusion
      // check below, so a page declared under `/api/` is still emitted.
      const declaredPages = new Set(options.pagePaths ?? [])

      const excludeUndeclaredRoutes: BeforeRequestHook = (req) =>
        shouldExcludeRoute(new URL(req.url).pathname, declaredPages) ? false : req

      // Use Hono's toSSG to generate static files. Passing `plugins` replaces
      // Hono's default plugin (which skips every non-200 answer), so it is
      // listed explicitly after the exclusion hook to keep both behaviours.
      const result = await toSSG(asStaticBuild(hono), {
        dir: outputDir,
        extensionMap: SSG_EXTENSION_MAP,
        plugins: [{ beforeRequestHook: excludeUndeclaredRoutes }, defaultPlugin()],
      })

      // Check if SSG generation was successful
      if (!result.success) {
        throw new Error(
          `Static site generation failed: ${result.error?.message || 'Unknown error'}`
        )
      }

      // Normalize file paths to be relative to outputDir
      const pageFiles = (result.files as readonly string[]).map((file) =>
        normalizeFilePath(file, outputDir)
      )
      const pages = await readPages(outputDir, pageFiles)
      const normalizedFiles = [
        ...pageFiles,
        ...(await writeReachedIslandFiles(hono, outputDir, pages)),
        ...(await writeReachedFormRuntime(hono, outputDir, pages)),
      ]

      // Return output directory and generated files from toSSG
      return {
        outputDir,
        files: normalizedFiles,
      } as const
    },
    catch: (error) =>
      new SSGGenerationError({
        message: `Static site generation failed: ${error instanceof Error ? error.message : String(error)}`,
        cause: error,
      }),
  })
