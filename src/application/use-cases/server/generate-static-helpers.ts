/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import path from 'node:path'
import { Effect } from 'effect'
import { StaticGenerationError } from '@/application/errors/static-generation-error'
import { StaticOutputWriter } from '@/application/ports/services/static-output-writer'
import { StaticSiteGenerator } from '@/application/ports/services/static-site-generator'
import { composePublishedOrigin } from '@/domain/kernel/url/published-origin'
import { logDebug } from '@/infrastructure/logging'
import { generateRobotsContent } from './robots-content'
import { generateSitemapDocuments } from './sitemap-content'
import { formatHtmlWithPrettier, type HreflangConfig } from './static-content-generators'
import { rewriteBasePathInHtml } from './static-url-rewriter'
import * as translationReplacer from './translation-replacer'
import type { GenerateStaticOptions } from './generate-static'
import type { CollectionRecordIndex } from './sitemap-record-fan-out'
import type { ServerFactory } from '@/application/ports/services/server-factory'
import type { App } from '@/domain/models/app'

// Re-export static modules for callers that previously used the import helpers
export { path, translationReplacer }

/**
 * The filesystem the static generation steps write through: the
 * `StaticOutputWriter` port's service, handed to each step by value so a test
 * can pass a fake one.
 */
export type FileSystemLike = StaticOutputWriter['Service']

/**
 * Minimal path module interface for static generation
 *
 * Compatible with Node.js path module, Bun's path APIs, and test mocks.
 */
export interface PathModuleLike {
  readonly join: (...paths: readonly string[]) => string
}

/**
 * Write CSS file to output directory
 *
 * @param outputDir - Output directory path
 * @param css - Compiled CSS content
 * @param fs - The static output writer (the `StaticOutputWriter` service)
 * @param versionedFileName - Optional content-versioned twin filename
 *   (`output-<hash8>.css`). Rendered HTML links the versioned URL, so the
 *   static export must ship that filename too — same bytes, hashed name.
 */
export function writeCssFile(
  outputDir: string,
  css: string,
  fs: FileSystemLike,
  versionedFileName?: string
) {
  return Effect.gen(function* () {
    logDebug('Writing compiled CSS...')

    yield* fs.makeDirectory(`${outputDir}/assets`).pipe(
      Effect.mapError(
        ({ cause: error }) =>
          new StaticGenerationError({
            message: `Failed to create assets directory`,
            cause: error,
          })
      )
    )

    yield* fs.writeFile(`${outputDir}/assets/output.css`, css).pipe(
      Effect.mapError(
        ({ cause: error }) =>
          new StaticGenerationError({
            message: 'Failed to write CSS file',
            cause: error,
          })
      )
    )

    if (versionedFileName !== undefined) {
      yield* fs.writeFile(`${outputDir}/assets/${versionedFileName}`, css).pipe(
        Effect.mapError(
          ({ cause: error }) =>
            new StaticGenerationError({
              message: 'Failed to write versioned CSS file',
              cause: error,
            })
        )
      )
    }

    return 'assets/output.css'
  }).pipe(
    Effect.withSpan('server.write-css-file', { attributes: { outputDir, file: versionedFileName } })
  )
}

/**
 * Resolve whether `publicDir` is a real directory on disk.
 *
 * Mirrors `collectPublicDirPhases` (server mode): a missing or non-directory
 * `publicDir` is NOT an error — it is silently skipped. The anchored `./public`
 * default (resolved by `resolveBuildPublicDir`) frequently points at a path
 * that does not exist (e.g. a config file with no sibling `public/`), so the
 * copy step must degrade gracefully rather than abort the whole build.
 */
const publicDirExists = (publicDir: string): Effect.Effect<boolean, never, StaticOutputWriter> =>
  // A missing `./public` is the documented no-op, not an error: `isDirectory` answers `false`.
  StaticOutputWriter.use((fs) => fs.isDirectory(publicDir))

/**
 * A factory whose render apps read the public directory, so a page drawn from a
 * file of it is drawn in the static build as a running server draws it.
 */
export const renderingWithPublicDir = (
  serverFactory: ServerFactory['Service'],
  { publicDir }: Pick<GenerateStaticOptions, 'publicDir'>
): ServerFactory['Service'] =>
  publicDir === undefined
    ? serverFactory
    : {
        ...serverFactory,
        buildRenderApp: (config) => serverFactory.buildRenderApp({ ...config, publicDir }),
      }

/** Copy one public folder into the output when it is a directory; a missing one is skipped. */
const copyPublicFolder = (publicDir: string, outputDir: string) =>
  Effect.gen(function* () {
    const exists = yield* publicDirExists(publicDir)
    if (!exists) {
      logDebug(`Public directory ${publicDir} not found — skipping asset copy`)
      return [] as readonly string[]
    }
    logDebug(`Copying assets from ${publicDir}...`)
    return yield* (yield* StaticSiteGenerator).copyDirectory(publicDir, outputDir)
  })

/**
 * Copy the public directory and each listed shared folder's `public/` into
 * the output: shared folders first, in list order, the app's own last, so the
 * app's file wins a path, as `sovrium start` serves it. A missing folder is
 * skipped, as `sovrium start` skips a missing `./public`.
 */
export const copyPublicAssets = Effect.fn('server.copy-public-assets')(function* (
  {
    publicDir,
    sharedPublicDirs = [],
  }: Pick<GenerateStaticOptions, 'publicDir' | 'sharedPublicDirs'>,
  outputDir: string
) {
  const folders = publicDir === undefined ? sharedPublicDirs : [...sharedPublicDirs, publicDir]
  const copied = yield* Effect.forEach(folders, (folder) => copyPublicFolder(folder, outputDir))
  return [...new Set(copied.flat())] as readonly string[]
})

/**
 * Format HTML files with Prettier
 *
 * @param generatedFiles - List of generated file paths
 * @param outputDir - Output directory path
 * @param fs - The static output writer (the `StaticOutputWriter` service)
 * @param path - Path module (Node.js path or Bun's equivalent)
 */
export function formatHtmlFiles(
  generatedFiles: readonly string[],
  outputDir: string,
  fs: FileSystemLike,
  path: PathModuleLike
) {
  return Effect.gen(function* () {
    logDebug('Formatting HTML files with Prettier...')

    // eslint-disable-next-line sovrium/no-unbounded-promise-fanout -- build-time static generation: filesystem/SSG work on a dedicated process, no shared database pool connection is held.
    yield* Effect.forEach(
      generatedFiles.filter((f) => f.endsWith('.html')),
      (file) =>
        Effect.gen(function* () {
          const filePath = file.startsWith('/') ? file : path.join(outputDir, file)
          const content = yield* fs.readFile(filePath).pipe(
            Effect.mapError(
              ({ cause: error }) =>
                new StaticGenerationError({
                  message: `Failed to read HTML file for formatting: ${file}`,
                  cause: error,
                })
            )
          )
          const formatted = yield* Effect.tryPromise({
            try: () => formatHtmlWithPrettier(content),
            catch: (error) =>
              new StaticGenerationError({
                message: `Failed to format HTML with Prettier: ${file}`,
                cause: error,
              }),
          })
          yield* fs.writeFile(filePath, formatted).pipe(
            Effect.mapError(
              ({ cause: error }) =>
                new StaticGenerationError({
                  message: `Failed to write formatted HTML file: ${file}`,
                  cause: error,
                })
            )
          )
        }),
      { concurrency: 'unbounded' }
    )
  }).pipe(
    Effect.withSpan('server.format-html-files', {
      attributes: { outputDir, files: String(generatedFiles.length) },
    })
  )
}

/**
 * Apply optimizations to generated HTML files
 *
 * @param config - Configuration object
 * @param config.generatedFiles - List of generated file paths
 * @param config.outputDir - Output directory path
 * @param config.options - Static generation options
 * @param config.fs - The static output writer (the `StaticOutputWriter` service)
 */
export function applyHtmlOptimizations(config: {
  readonly generatedFiles: readonly string[]
  readonly outputDir: string
  readonly options: GenerateStaticOptions
  readonly fs: FileSystemLike
}) {
  // Base-path rewriting is the only HTML transformation left; it runs when basePath is set.
  return Effect.suspend(() =>
    config.options.basePath !== undefined && config.options.basePath !== ''
      ? rewriteBasePathInHtml(
          config.generatedFiles,
          config.outputDir,
          config.options.basePath!,
          config.options.baseUrl,
          config.fs
        )
      : Effect.void
  ).pipe(
    Effect.withSpan('server.apply-html-optimizations', {
      attributes: { outputDir: config.outputDir },
    })
  )
}

/**
 * The options with `baseUrl` replaced by the address the site is published at:
 * the base URL followed by `basePath`, unless the URL already ends with it.
 * Every absolute address the build writes — the canonical links the rewriter
 * adds, the sitemap, `robots.txt`, `llms.txt` — is built from `baseUrl`, so
 * composing it once here keeps a host-only base URL from dropping the sub-path.
 */
export const withPublishedOrigin = (options: GenerateStaticOptions): GenerateStaticOptions =>
  options.baseUrl === undefined || options.baseUrl === ''
    ? options
    : { ...options, baseUrl: composePublishedOrigin(options.baseUrl, options.basePath) }

/**
 * The languages a generated sitemap lists each page in: `SOVRIUM_LANGUAGES`
 * when given, else every `languages.supported` code — the set the build writes
 * files for and the served sitemap lists. `undefined` for a one-language app.
 */
const sitemapLanguages = (
  app: App,
  options: GenerateStaticOptions
): readonly string[] | undefined =>
  app.languages
    ? (options.languages ?? app.languages.supported.map((lang) => lang.code))
    : undefined

/**
 * Build HreflangConfig from app languages when multi-language mode is active
 */
const buildHreflangConfig = (
  app: App,
  options: GenerateStaticOptions
): HreflangConfig | undefined => {
  if (!app.languages) return undefined
  return {
    localeMap: Object.fromEntries(
      app.languages.supported.map((lang) => [lang.code, lang.locale ?? lang.code])
    ),
    defaultLanguage: options.defaultLanguage ?? app.languages.default,
  }
}

/** Write one sitemap document into the output directory. */
const writeSitemapDocument = (fs: FileSystemLike, outputDir: string, file: string, xml: string) =>
  fs.writeFile(`${outputDir}/${file}`, xml).pipe(
    Effect.mapError(
      ({ cause: error }) =>
        new StaticGenerationError({
          message: `Failed to write ${file}`,
          cause: error,
        })
    )
  )

/**
 * Generate sitemap.xml if enabled — plus `sitemap-1.xml`, `sitemap-2.xml`, …
 * beside it when it is split into an index.
 *
 * `collectionRecords` is the build's one enumeration of the listed records, the
 * same one its record pages were rendered from, so every record address this
 * sitemap lists is a page the build wrote.
 */
export function generateSitemapFile(
  site: { readonly app: App; readonly collectionRecords: CollectionRecordIndex },
  outputDir: string,
  options: GenerateStaticOptions,
  fs: FileSystemLike
) {
  const { app, collectionRecords } = site
  return Effect.suspend(() =>
    (options.generateSitemap ?? false)
      ? Effect.gen(function* () {
          logDebug('Generating sitemap.xml...')
          const pages = app.pages || []
          const languages = sitemapLanguages(app, options)
          const hreflangConfig = buildHreflangConfig(app, options)

          const documents = yield* generateSitemapDocuments(
            pages,
            options.baseUrl || 'https://example.com',
            {
              ...(languages !== undefined ? { languages } : {}),
              ...(hreflangConfig !== undefined ? { hreflangConfig } : {}),
              collectionRecords,
            }
          ).pipe(
            Effect.mapError(
              (error) =>
                new StaticGenerationError({
                  message: 'Failed to generate sitemap.xml',
                  cause: error,
                })
            )
          )
          yield* writeSitemapDocument(fs, outputDir, 'sitemap.xml', documents.sitemap)
          const childFiles = documents.children.map((_, index) => `sitemap-${index + 1}.xml`)
          // eslint-disable-next-line sovrium/no-unbounded-promise-fanout -- build-time static generation: filesystem writes on a dedicated process, no shared database pool connection is held.
          yield* Effect.forEach(
            documents.children,
            (xml, index) => writeSitemapDocument(fs, outputDir, `sitemap-${index + 1}.xml`, xml),
            { concurrency: 'unbounded' }
          )
          return ['sitemap.xml', ...childFiles] as readonly string[]
        })
      : Effect.succeed([] as readonly string[])
  ).pipe(Effect.withSpan('server.generate-sitemap-file'))
}

/**
 * Generate robots.txt if enabled
 *
 * @param app - Application configuration
 * @param outputDir - Output directory path
 * @param options - Static generation options
 * @param fs - The static output writer (the `StaticOutputWriter` service)
 */
export function generateRobotsFile(
  app: App,
  outputDir: string,
  options: GenerateStaticOptions,
  fs: FileSystemLike
) {
  return Effect.suspend(() =>
    (options.generateRobotsTxt ?? false)
      ? Effect.gen(function* () {
          logDebug('Generating robots.txt...')
          const pages = app.pages || []
          const robots = generateRobotsContent(
            pages,
            options.baseUrl || 'https://example.com',
            options.generateSitemap
          )
          yield* fs.writeFile(`${outputDir}/robots.txt`, robots).pipe(
            Effect.mapError(
              ({ cause: error }) =>
                new StaticGenerationError({
                  message: 'Failed to write robots.txt',
                  cause: error,
                })
            )
          )
          return ['robots.txt'] as const
        })
      : Effect.succeed([] as readonly string[])
  ).pipe(Effect.withSpan('server.generate-robots-file'))
}

export { generateGitHubPagesFiles } from './generate-github-pages-files'
