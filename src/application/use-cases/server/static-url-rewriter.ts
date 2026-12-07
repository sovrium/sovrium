/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Console } from 'effect'
import { StaticGenerationError } from '@/application/errors/static-generation-error'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import type { FileSystemLike } from './generate-static-helpers'

/**
 * Check if a URL is a GitHub Pages URL
 * Security: Use proper hostname checking to avoid substring matching vulnerabilities
 */
export const isGitHubPagesUrl = (url: string): boolean => {
  const hostname = parseUrl(url)?.hostname
  return hostname !== undefined && (hostname === 'github.io' || hostname.endsWith('.github.io'))
}

/**
 * Rewrite the JSON-escaped `src=\"/…\"` and `href=\"/…\"` an island's props
 * carry (a dialog's `childrenHtml`), under the rules of the plain attributes:
 * `/assets/` takes the base path without its language segment, everything
 * else the full base path. A protocol-relative `//…` URL and one already under
 * the base path are left as written.
 */
const rewriteEscapedUrls = (html: string, basePath: string, basePathWithoutLang: string): string =>
  html.replace(/\b(src|href)=\\"(\/[^"\\]*)\\"/g, (match, attr: string, url: string) => {
    if (url.startsWith('//')) return match
    if (url === basePathWithoutLang || url.startsWith(`${basePathWithoutLang}/`)) return match
    const prefix = url.startsWith('/assets/') ? basePathWithoutLang : basePath
    return `${attr}=\\"${prefix}${url}\\"`
  })

/**
 * Rewrite URLs in HTML content with base path prefix
 *
 * Rewrites:
 * - href="/..." → href="/basePath/..."
 * - src="/..." → src="/basePath/..."
 * - the JSON-escaped src=\"/...\" / href=\"/...\" inside island props
 * - Adds canonical link if missing (when baseUrl is provided)
 * - Skips URLs that already have base path
 * - Skips external URLs (http://, https://, //, etc.)
 */
export const rewriteUrlsWithBasePath = (
  html: string,
  basePath: string,
  baseUrl?: string,
  pagePath?: string
): string => {
  // Remove trailing slash from basePath if present
  const normalizedBasePath = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath

  // Extract base path without language code for assets
  // If basePath is "/my-project/en", extract "/my-project" for assets
  const basePathWithoutLang = normalizedBasePath.replace(/\/[a-z]{2}$/, '')

  // Rewrite href="/..." to href="/basePath/..."
  // But for /assets/*, use only the base path without language code
  // Also handle hreflang alternate links specially (they should link to other languages)
  const hrefRewritten = html.replace(
    /(hrefLang|hreflang)="([^"]*)"[^>]*href="(\/[^"]*)"/g,
    (_match, _hreflangAttr, langCode, url) => {
      // For hreflang links, extract language from URL and construct correct path
      // Example: href="/en/" → href="https://baseUrl/my-project/en/"
      // Convert hrefLang to lowercase hreflang for standards compliance
      const normalizedAttr = 'hreflang'
      // Extract short code from full locale (e.g., "en-US" → "en")
      const shortCode = langCode.split('-')[0]
      // hreflang URLs should include full base URL
      const fullUrl = baseUrl ? `${baseUrl}${url}` : `${basePathWithoutLang}${url}`
      return `${normalizedAttr}="${shortCode}" href="${fullUrl}"`
    }
  )

  // Now rewrite remaining href attributes (non-hreflang)
  const allHrefRewritten = hrefRewritten.replace(
    /(?<!hreflang=")href="(\/[^"]*)"/g,
    (_match, url) => {
      if (url.startsWith('/assets/')) {
        // Assets are shared across languages - use base path only
        return `href="${basePathWithoutLang}${url}"`
      }
      return `href="${normalizedBasePath}${url}"`
    }
  )

  // Rewrite src="/..." to src="/basePath/..."
  // Assets paths should not include language prefix
  const srcRewritten = allHrefRewritten.replace(/src="(\/[^"]*)"/g, (_match, url) => {
    if (url.startsWith('/assets/')) {
      // Assets are shared across languages - use base path only
      return `src="${basePathWithoutLang}${url}"`
    }
    return `src="${normalizedBasePath}${url}"`
  })

  // A dialog's body travels to the browser as island props JSON inside a
  // single-quoted attribute, where its quotes are the JSON escape `\"`.
  const escapedRewritten = rewriteEscapedUrls(srcRewritten, normalizedBasePath, basePathWithoutLang)

  // Add canonical link if missing and baseUrl is provided
  if (baseUrl && pagePath && !escapedRewritten.includes('rel="canonical"')) {
    // Construct canonical URL from baseUrl + pagePath
    // Remove trailing slash from baseUrl for consistent URLs
    const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl
    const canonicalPath = pagePath === '/' ? '/' : pagePath
    const canonicalUrl = `${normalizedBaseUrl}${canonicalPath}`

    // Insert canonical link in <head> before </head>
    return escapedRewritten.replace(
      '</head>',
      `<link rel="canonical" href="${canonicalUrl}"></head>`
    )
  }

  return escapedRewritten
}

/**
 * Rewrite URLs in HTML files with base path
 */
export const rewriteBasePathInHtml = (
  generatedFiles: readonly string[],
  outputDir: string,
  basePath: string,
  baseUrl: string | undefined,
  fsModule: FileSystemLike
): Effect.Effect<void, StaticGenerationError, never> =>
  Effect.gen(function* () {
    yield* Console.log(`🔗 Rewriting URLs with base path: ${basePath}...`)
    // Only rewrite page HTML files, never anything under assets/
    const htmlFiles = generatedFiles.filter(
      (f) => f.endsWith('.html') && !f.startsWith('assets/') && !f.includes('/assets/')
    )

    // eslint-disable-next-line sovrium/no-unbounded-promise-fanout -- build-time static generation: filesystem/SSG work on a dedicated process, no shared database pool connection is held.
    yield* Effect.forEach(
      htmlFiles,
      (file) =>
        Effect.gen(function* () {
          // file might be absolute or relative - handle both cases
          const filePath =
            file.startsWith('/') || file.startsWith(outputDir) ? file : `${outputDir}/${file}`

          const content = yield* fsModule.readFile(filePath).pipe(
            Effect.mapError(
              ({ cause: error }) =>
                new StaticGenerationError({
                  message: `Failed to read HTML file: ${file}`,
                  cause: error,
                })
            )
          )

          // Determine page path from filename (index.html → /, about.html → /about)
          const relativeFile = file.startsWith(outputDir) ? file.slice(outputDir.length + 1) : file

          // Check if this file is in a language subdirectory (e.g., en/index.html, fr/about.html)
          const langMatch = relativeFile.match(/^([a-z]{2})\//)
          const langPrefix = langMatch ? `/${langMatch[1]}` : ''

          // Extract page path without language prefix
          const fileWithoutLang = langPrefix ? relativeFile.slice(3) : relativeFile // Skip "en/"
          const basePagePath =
            fileWithoutLang === 'index.html' ? '/' : `/${fileWithoutLang.replace('.html', '')}`

          // Full page path includes basePath + language prefix
          const fullBasePath = `${basePath}${langPrefix}`

          // For canonical URL, use the page path relative to baseUrl
          // If baseUrl includes the basePath (e.g., https://example.com/myapp),
          // we should use basePagePath directly
          const canonicalPagePath =
            basePagePath === '/'
              ? langPrefix === ''
                ? '/'
                : langPrefix
              : `${langPrefix}${basePagePath}`

          const rewrittenContent = rewriteUrlsWithBasePath(
            content,
            fullBasePath,
            baseUrl,
            canonicalPagePath
          )

          yield* fsModule.writeFile(filePath, rewrittenContent).pipe(
            Effect.mapError(
              ({ cause: error }) =>
                new StaticGenerationError({
                  message: `Failed to write rewritten HTML file: ${file}`,
                  cause: error,
                })
            )
          )
        }),
      { concurrency: 'unbounded' }
    )
  }).pipe(Effect.withSpan('server.rewrite-base-path-in-html'))
