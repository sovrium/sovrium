/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { requireExecutableBinary, spawnBinaryInTempDir } from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'

/**
 * E2E Tests for Binary Packaging Tier — Embedded client bundles and island chunks served over HTTP
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-003
 *
 * Asserts the binary serves its EMBEDDED client-side payloads (client runtime,
 * island bundle, language-switcher script) over their real asset routes from a
 * clean working directory with no repo `dist/` present — proving the `isCompiled`
 * embedded-asset path, not a disk fallback. Routes exercised:
 *   - GET /assets/client.js                  (a loader)
 *   - GET /assets/client-chunks/*            (every feature chunk the loader imports)
 *   - GET /assets/islands/island-entry.js   (stable compiled entry name)
 *   - GET /assets/language-switcher.js
 *   - GET /assets/islands/does-not-exist.js  (must fail closed → 404)
 *   - GET /assets/islands/*                  (every chunk reachable from the entry's import graph)
 *
 * ASSET-005/006 cover zero-byte island split chunks: a Response over a zero-length Bun.file
 * collapses to a bodiless 204 that browsers reject as an ES module, which aborts island-entry.js
 * evaluation and with it ALL hydration. ASSET-005 crawls the served import graph (entry-only checks
 * cannot see broken shared chunks); ASSET-006 proves an island actually hydrates in a real browser
 * against the compiled binary.
 *
 * ASSET-007..011 lock the cache contract that keeps a deploy from stranding returning visitors.
 * Four entries have a stable name (`island-entry.js`, `client.js`, `language-switcher.js`,
 * `scroll-animation.js`), while the content-hashed island chunks they import are served `immutable`
 * and replaced on every release. A browser holding release N's entry would import chunks release
 * N+1 does not serve: `Failed to fetch dynamically imported module`, and on `/_admin/login` a
 * sign-in card with no fields. The contract:
 *   - ASSET-008 — rendered HTML references every entry by a content-hashed name
 *   - ASSET-009 — hashed entries are `immutable` and carry the alias's bytes
 *   - ASSET-007 — the unhashed name stays as an alias: `no-cache` + `ETag`, 304
 *   - ASSET-010/011 — the island loader reloads the page ONCE on a failed chunk
 *     import, and never loops when the chunk keeps failing
 *
 * The shared `spawnBinaryInTempDir` harness is centralized in
 * `specs/fixtures/cli.ts` (the clean-cwd invariant lives there).
 *
 * ASSET-012/013 cover page search, at `start` and at `build`. A clean cwd is NOT enough for them: the
 * compiled binary resolves its package root as the directory the executable
 * sits in, and `./sovrium` sits at the repository root, beside `src/`. A
 * lookup of a source file under that root succeeds from the repo binary and
 * fails on every real install, where nothing but the executable is present.
 * So these two run a COPY of the binary from a directory of its own
 * (`runIsolatedBinaryOnDocsApp`) — the layout of a release download, Homebrew,
 * Scoop and the Docker image. Run from the repo root, they pass vacuously.
 *
 * ASSET-014 boots an app that declares `auth:` from the same isolated install. The authentication
 * module is loaded lazily, only when `auth:` is declared, so a bundled copy that throws at load
 * time would refuse every app with sign-in while the source checkout boots fine.
 */

const PROJECT_ROOT = process.cwd()
const BINARY_PATH = join(PROJECT_ROOT, 'sovrium')
const THEMED_FIXTURE_PATH = join(PROJECT_ROOT, 'specs/fixtures/themed-binary-app.yaml')
const ASSET_CACHE_FIXTURE_PATH = join(PROJECT_ROOT, 'specs/fixtures/asset-cache-binary-app.yaml')
const AUTH_FIXTURE_PATH = join(PROJECT_ROOT, 'specs/fixtures/auth-binary-app.yaml')

/** The `immutable` branch of the asset routes is gated on NODE_ENV=production. */
const PRODUCTION_ENV = { NODE_ENV: 'production', AUTH_SECRET: 'test-secret-for-e2e-testing' }

/**
 * The four stable-named client entries, each with the unhashed alias path and
 * the content-hashed name the HTML must reference instead. The hash segment is
 * the same 8-character `[a-z0-9]` form the bundler gives island chunks, which is
 * the form the asset routes already recognise as content-hashed (and pin).
 * The island entry stays under `/assets/islands/` because it imports its chunks
 * by relative specifier (`./accordion-island-<hash>.js`).
 */
const STABLE_ENTRIES = [
  {
    alias: '/assets/islands/island-entry.js',
    hashed: /^\/assets\/islands\/island-entry-[a-z0-9]{8}\.js$/,
  },
  { alias: '/assets/client.js', hashed: /^\/assets\/client-[a-z0-9]{8}\.js$/ },
  {
    alias: '/assets/language-switcher.js',
    hashed: /^\/assets\/language-switcher-[a-z0-9]{8}\.js$/,
  },
  {
    alias: '/assets/scroll-animation.js',
    hashed: /^\/assets\/scroll-animation-[a-z0-9]{8}\.js$/,
  },
] as const

/** The accordion island's dynamically imported chunk (`accordion-island-<hash>.js`). */
const ACCORDION_CHUNK = /\/assets\/islands\/accordion-island-[a-z0-9]{8}\.js$/

/** Every `<script src>` on a rendered page, in document order. */
async function fetchScriptSources(serverUrl: string, pagePath: string): Promise<readonly string[]> {
  const response = await fetch(`${serverUrl}${pagePath}`)
  expect(response.status, pagePath).toBe(200)
  const html = await response.text()
  return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1] as string)
}

/**
 * Count main-frame document loads, so a loader-triggered `location.reload()`
 * shows up as a second load of the same URL.
 */
function countDocumentLoads(page: Page): { readonly loads: () => number } {
  let loads = 0
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
      loads += 1
    }
  })
  return { loads: () => loads }
}

/** The docs app's home page title, the one its search index lists for `/`. */
const DOCS_HOME_TITLE = 'Field Guide · notes published as a site'

/**
 * A documentation site in one file: public pages only, no table, a page-scoped
 * search box on the home page. The search index exists only because of that
 * box, so the app carries it on purpose.
 */
const DOCS_APP_YAML = `name: field-guide
pages:
  - id: home
    name: home
    path: /
    meta:
      title: '${DOCS_HOME_TITLE}'
    components:
      - type: search-input
        scope: page
        placeholder: Search the guide
      - type: text
        element: h1
        content: Field Guide
      - type: text
        element: p
        content: Every page of this guide is public and searchable from the box above.
  - id: getting-started
    name: getting-started
    path: /getting-started
    meta:
      title: Getting started · Field Guide
    components:
      - type: text
        element: h1
        content: Getting started
      - type: text
        element: p
        content: Install the binary, write one config file, and start it.
`

/** The line the server logs at boot when it gives up on the search index. */
const SEARCH_INDEX_FAILURE = /Search index not built/

/** The part of the page search index these specs read. */
interface SearchIndexPages {
  readonly pages: readonly { readonly url: string; readonly title: string }[]
}

interface IsolatedRun {
  readonly url?: string
  readonly output: string
  readonly exitCode: number | null
  readonly appDir: string
  readonly cleanup: () => Promise<void>
}

/**
 * Run a COPY of the compiled binary from a directory holding nothing else, on
 * an app folder of its own that `populate` fills with an `app.yaml` — the
 * layout of a real install. `start` resolves once the server advertises its
 * URL; `build` resolves when the command exits. The cleanup removes every
 * directory minted.
 */
async function runIsolatedBinary(
  command: 'start' | 'build',
  populate: (appDir: string) => Promise<void>,
  env?: Readonly<Record<string, string>>
): Promise<IsolatedRun> {
  const installDir = await mkdtemp(join(tmpdir(), 'sovrium-install-'))
  const appDir = await mkdtemp(join(tmpdir(), 'sovrium-isolated-app-'))
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-packaging-lock-'))
  const isolatedBinary = join(installDir, 'sovrium')
  await copyFile(BINARY_PATH, isolatedBinary)
  await populate(appDir)
  const removeAll = async (): Promise<void> => {
    for (const dir of [installDir, appDir, lockDir]) {
      await rm(dir, { recursive: true, force: true })
    }
  }
  try {
    const result = await spawnBinaryInTempDir(isolatedBinary, [command, 'app.yaml'], {
      cwd: appDir,
      lockDir,
      waitForServer: command === 'start',
      timeoutMs: 60_000,
      ...(env === undefined ? {} : { env }),
    })
    return {
      url: result.url,
      output: result.output,
      exitCode: result.exitCode,
      appDir,
      cleanup: async () => {
        await result.cleanup()
        await removeAll()
      },
    }
  } catch (error) {
    await removeAll()
    throw error
  }
}

/** The docs app, written as the isolated app folder's only file. */
async function runIsolatedBinaryOnDocsApp(command: 'start' | 'build'): Promise<IsolatedRun> {
  return runIsolatedBinary(command, (appDir) => writeFile(join(appDir, 'app.yaml'), DOCS_APP_YAML))
}

/**
 * The auth fixture, started from the isolated install. Declaring `auth:` makes
 * the server load its authentication module at boot, which the docs app
 * never does.
 */
async function startIsolatedBinaryOnAuthApp(): Promise<IsolatedRun> {
  return runIsolatedBinary(
    'start',
    (appDir) => copyFile(AUTH_FIXTURE_PATH, join(appDir, 'app.yaml')),
    { AUTH_SECRET: 'test-secret-for-e2e-testing' }
  )
}

/** What the server says when it cannot load its authentication module. */
const AUTH_MODULE_FAILURE = /Authentication module could not be loaded/

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

/** Fetch a JS asset route, returning status, content-type, and body. */
async function fetchAsset(
  serverUrl: string,
  route: string
): Promise<{ status: number; contentType: string | null; body: string }> {
  const response = await fetch(`${serverUrl}${route}`)
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: await response.text(),
  }
}

/** True when the content type denotes JavaScript (Bun emits a few variants). */
function isJavaScriptContentType(contentType: string | null): boolean {
  return contentType !== null && /javascript|ecmascript|text\/js/i.test(contentType)
}

/**
 * Extract sibling-chunk specifiers from minified bundler output. Covers the
 * three emitted forms: `import"./x.js"`, `from"./x.js"`, `import("./x.js")`.
 */
function extractImportSpecifiers(source: string): readonly string[] {
  return [...source.matchAll(/(?:import|from)\s*\(?\s*["']\.\/([^"']+\.js)["']/g)].map(
    (match) => match[1] as string
  )
}

/**
 * BFS the island import graph from island-entry.js over the live asset route,
 * asserting every reachable chunk is served 200 + JS content type + non-empty.
 * Returns the set of visited chunk names.
 */
async function crawlIslandImportGraph(serverUrl: string): Promise<ReadonlySet<string>> {
  const visited = new Set<string>(['island-entry.js'])
  const queue = ['island-entry.js']
  while (queue.length > 0) {
    const name = queue.shift() as string
    const asset = await fetchAsset(serverUrl, `/assets/islands/${name}`)
    expect(asset.status, name).toBe(200)
    expect(isJavaScriptContentType(asset.contentType), name).toBe(true)
    expect(asset.body.length, name).toBeGreaterThan(0)
    for (const specifier of extractImportSpecifiers(asset.body)) {
      if (!visited.has(specifier)) {
        visited.add(specifier)
        queue.push(specifier)
      }
    }
  }
  return visited
}

/**
 * BFS the client runtime's import graph from `/assets/client.js` over the live
 * asset routes. The entry is a loader that imports its feature chunks by
 * relative specifier (`./client-chunks/<name>-<hash>.js`), so each specifier
 * is resolved against the URL of the file that names it, as a browser does.
 * Asserts every reachable module is served 200 + JS content type + non-empty,
 * and returns the visited paths: an entry served on its own proves nothing
 * about the runtime once the runtime lives in its chunks.
 */
async function crawlClientRuntimeImportGraph(serverUrl: string): Promise<ReadonlySet<string>> {
  const entry = '/assets/client.js'
  const visited = new Set<string>([entry])
  const queue = [entry]
  while (queue.length > 0) {
    const path = queue.shift() as string
    const asset = await fetchAsset(serverUrl, path)
    expect(asset.status, path).toBe(200)
    expect(isJavaScriptContentType(asset.contentType), path).toBe(true)
    expect(asset.body.length, path).toBeGreaterThan(0)
    for (const specifier of extractImportSpecifiers(asset.body)) {
      const resolved = new URL(`./${specifier}`, `http://asset.invalid${path}`).pathname
      if (!visited.has(resolved)) {
        visited.add(resolved)
        queue.push(resolved)
      }
    }
  }
  return visited
}

/**
 * A two-page workspace for CLI-PACKAGING-ASSET-015: a sidebar (so in-app links
 * swap the content region) and, on the second page, a table island. The home
 * page holds no island, so it downloads no island script: it only names the
 * runtime's hashed file in an inert `<template data-island-entry>`. The swap to
 * the table imports the runtime under that name, once, and the table's island
 * chunks must reach that same runtime module.
 */
const SPA_WORKSPACE_YAML = `name: spa-runtime-once
tables:
  - id: 1
    name: engagements
    permissions: { read: all }
    fields:
      - { id: 1, name: title, type: single-line-text }
pages:
  - name: home
    path: /
    meta: { title: Home }
    components:
      - type: sidebar
        props: { id: app-sidebar }
        groups:
          - label: Workspace
            items:
              - { label: Home, href: / }
              - { label: Engagements, href: /engagements }
      - { type: text, element: h1, content: Client portal }
  - name: engagements
    path: /engagements
    meta: { title: Engagements }
    components:
      - type: sidebar
        props: { id: app-sidebar }
        groups:
          - label: Workspace
            items:
              - { label: Home, href: / }
              - { label: Engagements, href: /engagements }
      - type: table
        props: { aria-label: Engagements }
        dataSource: { table: engagements }
        emptyMessage: No engagement yet
        columns:
          - { field: title, label: Engagement }
`

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-003: Embedded asset serving @packaging', () => {
  test(
    'CLI-PACKAGING-ASSET-001: GET /assets/client.js serves the embedded client runtime',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary-launched server in a clean temp dir (no repo dist/)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: The client runtime route is requested
      try {
        const asset = await fetchAsset(result.url as string, '/assets/client.js')

        // THEN: 200, JavaScript content type, non-empty embedded body
        expect(asset.status).toBe(200)
        expect(isJavaScriptContentType(asset.contentType)).toBe(true)
        expect(asset.body.length).toBeGreaterThan(0)

        // AND: the feature chunks that entry loads are embedded and served too
        //      — the entry is a loader, so the runtime itself lives in them.
        //      The crawl asserts each one; requiring a client-chunks/ path
        //      proves it went past the entry, so a specifier regex that matches
        //      nothing fails here instead of passing
        const visited = await crawlClientRuntimeImportGraph(result.url as string)
        expect(
          [...visited].some((path) => path.startsWith('/assets/client-chunks/')),
          [...visited].join(', ')
        ).toBe(true)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-002: GET /assets/islands/island-entry.js serves the embedded island bundle',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary-launched server in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: The stable compiled island entry is requested
      try {
        const asset = await fetchAsset(result.url as string, '/assets/islands/island-entry.js')

        // THEN: 200, JavaScript content type, non-empty embedded body
        expect(asset.status).toBe(200)
        expect(isJavaScriptContentType(asset.contentType)).toBe(true)
        expect(asset.body.length).toBeGreaterThan(0)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-003: GET /assets/language-switcher.js serves the embedded script',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary-launched server in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: The language-switcher client script is requested
      try {
        const asset = await fetchAsset(result.url as string, '/assets/language-switcher.js')

        // THEN: 200, JavaScript content type, non-empty embedded body
        expect(asset.status).toBe(200)
        expect(isJavaScriptContentType(asset.contentType)).toBe(true)
        expect(asset.body.length).toBeGreaterThan(0)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-004: a non-existent island chunk fails closed with 404',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary-launched server in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: A chunk that is NOT in the embedded island map is requested
      try {
        const asset = await fetchAsset(result.url as string, '/assets/islands/does-not-exist.js')

        // THEN: The embedded lookup fails closed (404), it does not crash the
        //       server — a subsequent valid request still succeeds
        expect(asset.status).toBe(404)
        const entry = await fetchAsset(result.url as string, '/assets/islands/island-entry.js')
        expect(entry.status).toBe(200)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-005: every chunk reachable from the island entry is served non-empty',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: A binary-launched server in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: The static+dynamic import graph is crawled from island-entry.js
      try {
        const visited = await crawlIslandImportGraph(result.url as string)

        // THEN: Every reachable chunk was 200/JS/non-empty (asserted in the
        //       crawl) and the crawl actually traversed beyond the entry —
        //       guards against specifier-regex rot silently matching nothing
        expect(visited.size).toBeGreaterThan(1)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-006: islands hydrate in a real browser against the compiled binary',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(120_000)

      // GIVEN: A binary-launched server in a clean temp dir
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
      })

      // WHEN: A page carrying interactive islands is loaded in a browser
      try {
        const moduleErrors: string[] = []
        page.on('pageerror', (error) => moduleErrors.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error') moduleErrors.push(message.text())
        })
        await page.goto(`${result.url}/controls`)

        // THEN: At least one island reaches data-island-ready (hydration ran) with no
        //       module-load failures (zero-byte chunk → 204 → module rejected → no
        //       hydration)
        await waitForIslandReady(page)
        expect(moduleErrors.filter((text) => /module|MIME|Failed to load/i.test(text))).toEqual([])
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-007: the unhashed entry names stay as no-cache aliases that revalidate with an ETag',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server in production mode serving a page that emits all
      //        four stable-named entries (HTML cached from the previous release
      //        still names them, so they must keep answering for one release)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', ASSET_CACHE_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
      })

      try {
        const url = result.url as string
        for (const { alias } of STABLE_ENTRIES) {
          // WHEN: the unhashed alias is fetched
          const first = await fetch(`${url}${alias}`)

          // THEN: it still serves the entry, but every use revalidates — no
          //       freshness window in which a stale entry can outlive a deploy
          expect(first.status, alias).toBe(200)
          const cacheControl = first.headers.get('cache-control') ?? ''
          expect(cacheControl, alias).toContain('no-cache')
          expect(cacheControl, alias).not.toContain('max-age=3600')
          expect(cacheControl, alias).not.toContain('immutable')

          // ...and carries a validator to revalidate against
          const etag = first.headers.get('etag')
          expect(etag, `${alias} should carry an ETag`).toBeTruthy()
          await first.arrayBuffer()

          // WHEN: the browser revalidates with that ETag
          const revalidated = await fetch(`${url}${alias}`, {
            headers: { 'If-None-Match': etag as string },
          })

          // THEN: unchanged content answers 304 with no body
          expect(revalidated.status, alias).toBe(304)
          expect(await revalidated.text(), alias).toHaveLength(0)
        }
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-008: rendered HTML references every client entry by a content-hashed name',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server in production mode; /controls carries islands
      //        (select, accordion), a fetch-action button (client runtime), a
      //        languages block (switcher) and authored components (scroll script)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', ASSET_CACHE_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
      })

      try {
        // WHEN: the page is rendered
        const sources = await fetchScriptSources(result.url as string, '/controls')

        // THEN: each of the four entries is referenced by its hashed name, so a
        //       deploy changes the URL the page asks for...
        for (const { alias, hashed } of STABLE_ENTRIES) {
          expect(
            sources.filter((src) => hashed.test(src)),
            `${alias} should be referenced by a content-hashed name, got ${sources.join(', ')}`
          ).toHaveLength(1)
        }

        // ...and no unhashed name is referenced at all
        const aliases = new Set<string>(STABLE_ENTRIES.map(({ alias }) => alias))
        expect(sources.filter((src) => aliases.has(src))).toEqual([])
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-009: a content-hashed entry is immutable and serves the same bytes as its alias',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: A binary server in production mode and the hashed entry names
      //        its /controls page references
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', ASSET_CACHE_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
      })

      try {
        const url = result.url as string
        const sources = await fetchScriptSources(url, '/controls')

        for (const { alias, hashed } of STABLE_ENTRIES) {
          const hashedPath = sources.find((src) => hashed.test(src))
          expect(hashedPath, `${alias} should have a hashed counterpart in the HTML`).toBeTruthy()

          // WHEN: the hashed entry and its alias are both fetched
          const pinned = await fetch(`${url}${hashedPath}`)
          const aliased = await fetch(`${url}${alias}`)

          // THEN: the hashed name is pinned for a year — its content can never
          //       change under it, so it never needs revalidating
          expect(pinned.status, hashedPath).toBe(200)
          expect(isJavaScriptContentType(pinned.headers.get('content-type')), hashedPath).toBe(true)
          expect(pinned.headers.get('cache-control'), hashedPath).toBe(
            'public, max-age=31536000, immutable'
          )

          // ...and it is the same release's entry the alias serves, byte for byte
          const pinnedBody = await pinned.text()
          expect(pinnedBody.length, hashedPath).toBeGreaterThan(0)
          expect(await aliased.text(), `${alias} and ${hashedPath} should match`).toBe(pinnedBody)

          // ...and the hashed island entry's own chunks stay pinned
          if (alias === '/assets/islands/island-entry.js') {
            const chunkName = extractImportSpecifiers(pinnedBody).find((s) =>
              /-[a-z0-9]{8}\.js$/.test(s)
            )
            expect(chunkName, 'the hashed entry should import a content-hashed chunk').toBeTruthy()
            const chunk = await fetch(`${url}/assets/islands/${chunkName}`)
            expect(chunk.headers.get('cache-control') ?? '').toBe(
              'public, max-age=31536000, immutable'
            )
          }
        }
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-010: a failed island chunk import reloads the page once and the islands then mount',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(120_000)

      // GIVEN: A binary server in production mode, and a browser in which the
      //        accordion island's chunk 404s for the FIRST document only — the
      //        state of a visitor whose cached entry names a chunk the new
      //        release deleted.
      //
      // HARNESS NOTE: a real stale entry cannot be produced inside one binary
      // (it would take two releases' chunk sets), so the 404 is injected with a
      // Playwright route on the accordion chunk. What the loader sees is the
      // same: a dynamic `import()` of a sibling chunk rejecting with
      // "Failed to fetch dynamically imported module". The failure is keyed on
      // the document, not the request count, because Chromium caches a failed
      // module fetch per document — a retried `import()` inside the same
      // document never reaches the network again, so only a reload recovers.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', ASSET_CACHE_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
      })

      try {
        const documents = countDocumentLoads(page)
        let injectedFailures = 0
        await page.route(ACCORDION_CHUNK, async (route) => {
          if (documents.loads() <= 1) {
            injectedFailures += 1
            await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
          } else {
            await route.continue()
          }
        })

        // WHEN: the visitor opens the page
        await page.goto(`${result.url}/controls`)

        // Positive control: the first document really did request the
        // accordion chunk and get the 404 — without it, a renamed chunk would
        // leave this spec asserting a reload nothing ever provoked
        await expect.poll(() => injectedFailures, { timeout: 15_000 }).toBeGreaterThan(0)

        // THEN: the loader catches the failed import and reloads the page once,
        //       without the visitor having to hard-refresh...
        await expect
          .poll(documents.loads, {
            message: 'the island loader should reload the page once',
            timeout: 15_000,
          })
          .toBe(2)

        // ...and on the reloaded document every island mounts, the accordion
        //    included
        await waitForIslandReady(page, '[data-island="accordion"]')
        await waitForIslandReady(page, '[data-island="select"]')
        expect(documents.loads()).toBe(2)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-011: a chunk that keeps failing reloads the page only once, never in a loop',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(120_000)

      // GIVEN: A binary server in production mode, and a browser in which the
      //        accordion island's chunk 404s on EVERY document — a failure a
      //        reload cannot cure (same harness as ASSET-010)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', ASSET_CACHE_FIXTURE_PATH], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
      })

      try {
        const documents = countDocumentLoads(page)
        let chunkFailures = 0
        await page.route(ACCORDION_CHUNK, async (route) => {
          chunkFailures += 1
          await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
        })

        // WHEN: the visitor opens the page
        await page.goto(`${result.url}/controls`)

        // THEN: the loader tries its one recovery reload...
        await expect
          .poll(documents.loads, {
            message: 'the island loader should reload the page once',
            timeout: 15_000,
          })
          .toBe(2)

        // ...the reloaded document fails the same chunk again...
        await expect.poll(() => chunkFailures, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

        // ...and the loader gives up instead of reloading again. The settle
        // window is bounded: a loop would reload within milliseconds of the
        // second failure, well inside it.
        await page.waitForTimeout(3000)
        expect(documents.loads(), 'a persistent chunk failure must not reload in a loop').toBe(2)

        // The page stays usable: the islands whose chunks load still mount,
        // and the failed one keeps its server-rendered markup
        await waitForIslandReady(page, '[data-island="select"]')
        await expect(page.locator('[data-island="accordion"]')).toBeAttached()
        await expect(page.locator('[data-island="accordion"][data-island-ready]')).toHaveCount(0)
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-012: an installed binary starting a docs app serves its page search index and runtime',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: a docs app with a page-scoped search box, in an app folder of its own, started by a copy
      //        of the binary that has nothing else beside it
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await runIsolatedBinaryOnDocsApp('start')

      try {
        // WHEN: a visitor's browser asks for the search index and its runtime
        const index = await fetch(`${server.url}/sovrium-search/index.json`)
        const runtime = await fetchAsset(server.url as string, '/sovrium-search/runtime.js')

        // THEN: the boot log carries no line saying the index was given up on
        expect(server.output).not.toMatch(SEARCH_INDEX_FAILURE)

        // ...the index is served and lists the app's home page by title
        expect(index.status).toBe(200)
        const body = (await index.json()) as SearchIndexPages
        expect(body.pages).toContainEqual(
          expect.objectContaining({ url: '/', title: DOCS_HOME_TITLE })
        )

        // ...and the runtime is served as a non-empty script
        expect(runtime.status).toBe(200)
        expect(isJavaScriptContentType(runtime.contentType)).toBe(true)
        expect(runtime.body.length).toBeGreaterThan(0)
      } finally {
        await server.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-013: an installed binary building a docs app succeeds and writes its page search files',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: a docs app with a page-scoped search box, in an app folder of its own, and a copy of the
      //        binary that has nothing else beside it
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: the author builds the static site into the default ./dist
      const build = await runIsolatedBinaryOnDocsApp('build')

      try {
        // THEN: the build succeeds
        expect(build.output).not.toMatch(/failed to build/i)
        expect(build.exitCode).toBe(0)

        // ...the index lists the app's home page by title
        const searchDir = join(build.appDir, 'dist', 'sovrium-search')
        const index = await readFile(join(searchDir, 'index.json'), 'utf-8').then(
          (text) => JSON.parse(text) as SearchIndexPages
        )
        expect(index.pages).toContainEqual(
          expect.objectContaining({ url: '/', title: DOCS_HOME_TITLE })
        )

        // ...and the browser runtime is written beside it, non-empty
        const runtime = await readFile(join(searchDir, 'runtime.js'), 'utf-8')
        expect(runtime.length).toBeGreaterThan(0)
      } finally {
        await build.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-014: an installed binary starts an app that declares authentication and serves its sign-in form',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(90_000)

      // GIVEN: an app with email-and-password sign-in, in an app folder of its
      //        own, started by a copy of the binary that has nothing beside it
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const server = await startIsolatedBinaryOnAuthApp()

      try {
        // WHEN: the operator checks the server and a visitor opens the sign-in page
        const healthStatus = await fetch(`${server.url}/api/health`).then((res) => res.status)
        await page.goto(`${server.url}/login`)

        // THEN: the server came up with its authentication module loaded
        expect(server.url, server.output).toBeDefined()
        expect(server.output).not.toMatch(AUTH_MODULE_FAILURE)
        expect(healthStatus).toBe(200)

        // ...and the sign-in form mounts with its email and password fields
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await expect(page.getByRole('textbox', { name: /email/i })).toBeVisible()
        await expect(page.getByLabel(/password/i)).toBeVisible()
      } finally {
        await server.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-015: a page that swaps in an island downloads the island runtime once, under the hashed name the page named',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(90_000)

      // GIVEN: the binary serving a two-page workspace whose sidebar swaps
      //        content, the home page holding no island and the second page
      //        carrying a table island
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
        waitForServer: true,
        timeoutMs: 60_000,
        env: PRODUCTION_ENV,
        files: { 'app.yaml': SPA_WORKSPACE_YAML },
      })

      try {
        // AND: every download of the island runtime, under either name, recorded
        const entryDownloads: string[] = []
        page.on('request', (request) => {
          const path = new URL(request.url()).pathname
          if (/^\/assets\/islands\/island-entry(-[a-z0-9]{8})?\.js$/.test(path)) {
            entryDownloads.push(path)
          }
        })

        // WHEN: the reader opens the workspace, which takes part in in-page
        //       navigation
        await page.goto(`${result.url}/`)
        await expect(page.locator('html[data-sovrium-navigation]')).toHaveCount(1)

        // THEN (control): the island-less page downloaded no island runtime,
        //                 and named the runtime's hashed file for a later swap
        const named = await page
          .locator('template[data-island-entry]')
          .getAttribute('data-island-entry')
        expect(named).toMatch(/^\/assets\/islands\/island-entry-[a-z0-9]{8}\.js$/)
        expect(entryDownloads).toEqual([])

        // WHEN: the reader follows the sidebar to the engagements table — a swap,
        //       so the runtime and the table's island chunks are imported into
        //       this document
        const swapped = page.waitForRequest(
          (request) => request.headers()['x-sovrium-partial'] === 'content'
        )
        await page
          .locator('#app-sidebar')
          .getByRole('link', { name: 'Engagements', exact: true })
          .click()
        await swapped
        await waitForIslandReady(page, '[data-island="table"]')

        // THEN: the runtime was downloaded once, under the name the page named,
        //       and never under its unhashed alias
        expect(entryDownloads).toEqual([named])
      } finally {
        await result.cleanup()
      }
    }
  )

  test(
    'CLI-PACKAGING-ASSET-REGRESSION: full embedded-asset serving workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(120_000)

      const runnable = await binaryRunnable()

      await test.step('CLI-PACKAGING-ASSET-001 + CLI-PACKAGING-ASSET-002 + CLI-PACKAGING-ASSET-003 + CLI-PACKAGING-ASSET-004: embedded JS assets served over real routes', async () => {
        if (!runnable) return
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          // CLI-PACKAGING-ASSET-001: client runtime
          const client = await fetchAsset(result.url as string, '/assets/client.js')
          expect(client.status).toBe(200)
          expect(isJavaScriptContentType(client.contentType)).toBe(true)
          expect(client.body.length).toBeGreaterThan(0)
          const clientGraph = await crawlClientRuntimeImportGraph(result.url as string)
          expect(
            [...clientGraph].some((path) => path.startsWith('/assets/client-chunks/')),
            [...clientGraph].join(', ')
          ).toBe(true)

          // CLI-PACKAGING-ASSET-002: island entry
          const island = await fetchAsset(result.url as string, '/assets/islands/island-entry.js')
          expect(island.status).toBe(200)
          expect(isJavaScriptContentType(island.contentType)).toBe(true)
          expect(island.body.length).toBeGreaterThan(0)

          // CLI-PACKAGING-ASSET-003: language-switcher script
          const lang = await fetchAsset(result.url as string, '/assets/language-switcher.js')
          expect(lang.status).toBe(200)
          expect(isJavaScriptContentType(lang.contentType)).toBe(true)
          expect(lang.body.length).toBeGreaterThan(0)

          // CLI-PACKAGING-ASSET-004: missing chunk fails closed, server survives
          const missing = await fetchAsset(
            result.url as string,
            '/assets/islands/does-not-exist.js'
          )
          expect(missing.status).toBe(404)
          const islandAgain = await fetchAsset(
            result.url as string,
            '/assets/islands/island-entry.js'
          )
          expect(islandAgain.status).toBe(200)
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-ASSET-005 + CLI-PACKAGING-ASSET-006: chunk graph integrity + browser hydration', async () => {
        if (!runnable) return
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', THEMED_FIXTURE_PATH], {
          waitForServer: true,
          timeoutMs: 60_000,
        })
        try {
          // CLI-PACKAGING-ASSET-005: every reachable chunk served non-empty
          const visited = await crawlIslandImportGraph(result.url as string)
          expect(visited.size).toBeGreaterThan(1)

          // CLI-PACKAGING-ASSET-006: islands hydrate with no module-load errors
          const moduleErrors: string[] = []
          page.on('pageerror', (error) => moduleErrors.push(error.message))
          page.on('console', (message) => {
            if (message.type() === 'error') moduleErrors.push(message.text())
          })
          await page.goto(`${result.url}/controls`)
          await waitForIslandReady(page)
          expect(moduleErrors.filter((text) => /module|MIME|Failed to load/i.test(text))).toEqual(
            []
          )
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-ASSET-007 + CLI-PACKAGING-ASSET-008 + CLI-PACKAGING-ASSET-009 + CLI-PACKAGING-ASSET-010 + CLI-PACKAGING-ASSET-011: a deploy never strands a returning visitor on a stale entry', async () => {
        if (!runnable) return
        const result = await spawnBinaryInTempDir(
          BINARY_PATH,
          ['start', ASSET_CACHE_FIXTURE_PATH],
          {
            waitForServer: true,
            timeoutMs: 60_000,
            env: PRODUCTION_ENV,
          }
        )
        try {
          const url = result.url as string
          const sources = await fetchScriptSources(url, '/controls')

          // CLI-PACKAGING-ASSET-008: HTML references every entry by a hashed name
          for (const { alias, hashed } of STABLE_ENTRIES) {
            expect(
              sources.filter((src) => hashed.test(src)),
              alias
            ).toHaveLength(1)
          }
          const aliases = new Set<string>(STABLE_ENTRIES.map(({ alias }) => alias))
          expect(sources.filter((src) => aliases.has(src))).toEqual([])

          // CLI-PACKAGING-ASSET-009: hashed entries are immutable and match their alias
          for (const { alias, hashed } of STABLE_ENTRIES) {
            const hashedPath = sources.find((src) => hashed.test(src)) as string
            const pinned = await fetch(`${url}${hashedPath}`)
            expect(pinned.status, hashedPath).toBe(200)
            expect(pinned.headers.get('cache-control'), hashedPath).toBe(
              'public, max-age=31536000, immutable'
            )
            const pinnedBody = await pinned.text()
            expect(await (await fetch(`${url}${alias}`)).text(), alias).toBe(pinnedBody)
            if (alias === '/assets/islands/island-entry.js') {
              const chunkName = extractImportSpecifiers(pinnedBody).find((s) =>
                /-[a-z0-9]{8}\.js$/.test(s)
              )
              expect(chunkName, 'the hashed entry should import a hashed chunk').toBeTruthy()
              const chunk = await fetch(`${url}/assets/islands/${chunkName}`)
              expect(chunk.headers.get('cache-control') ?? '').toContain('immutable')
            }
          }

          // CLI-PACKAGING-ASSET-007: unhashed aliases are no-cache and revalidate with an ETag
          for (const { alias } of STABLE_ENTRIES) {
            const first = await fetch(`${url}${alias}`)
            const cacheControl = first.headers.get('cache-control') ?? ''
            expect(cacheControl, alias).toContain('no-cache')
            expect(cacheControl, alias).not.toContain('immutable')
            const etag = first.headers.get('etag')
            expect(etag, alias).toBeTruthy()
            await first.arrayBuffer()
            const revalidated = await fetch(`${url}${alias}`, {
              headers: { 'If-None-Match': etag as string },
            })
            expect(revalidated.status, alias).toBe(304)
          }

          // CLI-PACKAGING-ASSET-010: a failed chunk import reloads once, then islands mount
          const documents = countDocumentLoads(page)
          await page.route(ACCORDION_CHUNK, async (route) => {
            if (documents.loads() <= 1) {
              await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
            } else {
              await route.continue()
            }
          })
          await page.goto(`${url}/controls`)
          await expect.poll(documents.loads, { timeout: 15_000 }).toBe(2)
          await waitForIslandReady(page, '[data-island="accordion"]')
          await page.unroute(ACCORDION_CHUNK)

          // CLI-PACKAGING-ASSET-011: a chunk that keeps failing never reloads in a loop.
          // A new tab: the recovery guard is per-tab session state, and the
          // previous check already spent this tab's one reload.
          const fresh = await page.context().newPage()
          const freshDocuments = countDocumentLoads(fresh)
          let chunkFailures = 0
          await fresh.route(ACCORDION_CHUNK, async (route) => {
            chunkFailures += 1
            await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
          })
          await fresh.goto(`${url}/controls`)
          await expect.poll(freshDocuments.loads, { timeout: 15_000 }).toBe(2)
          await expect.poll(() => chunkFailures, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
          await fresh.waitForTimeout(3000)
          expect(freshDocuments.loads()).toBe(2)
          await waitForIslandReady(fresh, '[data-island="select"]')
          await expect(fresh.locator('[data-island="accordion"][data-island-ready]')).toHaveCount(0)
          await fresh.close()
        } finally {
          await result.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-ASSET-012 + CLI-PACKAGING-ASSET-013: an installed binary serves and builds page search', async () => {
        if (!runnable) return

        // CLI-PACKAGING-ASSET-012: start serves the index and the runtime, no boot warning
        const server = await runIsolatedBinaryOnDocsApp('start')
        try {
          const index = await fetch(`${server.url}/sovrium-search/index.json`)
          const runtime = await fetchAsset(server.url as string, '/sovrium-search/runtime.js')
          expect(server.output).not.toMatch(SEARCH_INDEX_FAILURE)
          expect(index.status).toBe(200)
          const body = (await index.json()) as SearchIndexPages
          expect(body.pages).toContainEqual(
            expect.objectContaining({ url: '/', title: DOCS_HOME_TITLE })
          )
          expect(runtime.status).toBe(200)
          expect(isJavaScriptContentType(runtime.contentType)).toBe(true)
          expect(runtime.body.length).toBeGreaterThan(0)
        } finally {
          await server.cleanup()
        }

        // CLI-PACKAGING-ASSET-013: build exits 0 and writes both page search files
        const build = await runIsolatedBinaryOnDocsApp('build')
        try {
          expect(build.output).not.toMatch(/failed to build/i)
          expect(build.exitCode).toBe(0)
          const searchDir = join(build.appDir, 'dist', 'sovrium-search')
          const index = JSON.parse(
            await readFile(join(searchDir, 'index.json'), 'utf-8')
          ) as SearchIndexPages
          expect(index.pages).toContainEqual(
            expect.objectContaining({ url: '/', title: DOCS_HOME_TITLE })
          )
          expect((await readFile(join(searchDir, 'runtime.js'), 'utf-8')).length).toBeGreaterThan(0)
        } finally {
          await build.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-ASSET-014: an installed binary starts an app that declares authentication', async () => {
        if (!runnable) return
        const server = await startIsolatedBinaryOnAuthApp()
        try {
          expect(server.url, server.output).toBeDefined()
          const health = await fetch(`${server.url}/api/health`)
          expect(server.output).not.toMatch(AUTH_MODULE_FAILURE)
          expect(health.status).toBe(200)
          await page.goto(`${server.url}/login`)
          await waitForIslandReady(page, '[data-island="auth-form"]')
          await expect(page.getByRole('textbox', { name: /email/i })).toBeVisible()
          await expect(page.getByLabel(/password/i)).toBeVisible()
        } finally {
          await server.cleanup()
        }
      })

      await test.step('CLI-PACKAGING-ASSET-015: a swap downloads the island runtime once, under the hashed name the page named', async () => {
        if (!runnable) return
        const result = await spawnBinaryInTempDir(BINARY_PATH, ['start', 'app.yaml'], {
          waitForServer: true,
          timeoutMs: 60_000,
          env: PRODUCTION_ENV,
          files: { 'app.yaml': SPA_WORKSPACE_YAML },
        })
        try {
          const entryDownloads: string[] = []
          const record = (request: { url: () => string }) => {
            const path = new URL(request.url()).pathname
            if (/^\/assets\/islands\/island-entry(-[a-z0-9]{8})?\.js$/.test(path)) {
              entryDownloads.push(path)
            }
          }
          page.on('request', record)
          await page.goto(`${result.url}/`)
          await expect(page.locator('html[data-sovrium-navigation]')).toHaveCount(1)
          const named = await page
            .locator('template[data-island-entry]')
            .getAttribute('data-island-entry')
          expect(named).toMatch(/^\/assets\/islands\/island-entry-[a-z0-9]{8}\.js$/)
          expect(entryDownloads).toEqual([])
          const swapped = page.waitForRequest(
            (request) => request.headers()['x-sovrium-partial'] === 'content'
          )
          await page
            .locator('#app-sidebar')
            .getByRole('link', { name: 'Engagements', exact: true })
            .click()
          await swapped
          await waitForIslandReady(page, '[data-island="table"]')
          expect(entryDownloads).toEqual([named])
          page.off('request', record)
        } finally {
          await result.cleanup()
        }
      })
    }
  )
})
