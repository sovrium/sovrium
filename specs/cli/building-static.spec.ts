/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { expectFileExists } from '@/specs/fixtures/filesystem'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { Page } from '@playwright/test'

/**
 * The first line of every pre-compiled stylesheet `build` writes:
 * `/*! sovrium-css <hash> *\/`. The hash covers the engine version, its default
 * stylesheet and the app's design, so a server that later finds the file can
 * tell "built by me, for this config" from "left over from an upgrade or a
 * design change" and ignore the latter (`runtime-modes.spec.ts`,
 * CLI-START-PRODUCTION-008..011). The digest's spelling is the implementation's;
 * the line's shape is the contract.
 */
const PRECOMPILED_STAMP_LINE = /^\/\*! sovrium-css [^\s*]+ \*\//

/**
 * A pre-compiled file minus its stamp line — the bytes a page actually loads.
 * `build` writes the SAME stylesheet twice, once stamped for the server to
 * check and once into `assets/output.css` for a static host, so the two are
 * compared on the body: a static host checks nothing, and the stamp is for the
 * server that does.
 */
const stylesheetBody = (css: string): string =>
  PRECOMPILED_STAMP_LINE.test(css) ? css.slice(css.indexOf('\n') + 1) : css

/**
 * CLI-BUILD-PRECOMPILE-007 — the stamp is a function of the engine and the
 * design, nothing else. Two builds of one config under one engine must agree
 * (or every restart after a build would wrongly set the file aside), and a
 * design change must not (or a recoloured app would keep serving the old
 * colours). Each build gets its own output, data and stylesheet path, the way
 * PRECOMPILE-002 isolates itself from parallel workers.
 */
async function expectStampsFollowEngineAndDesign(prefix: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-${prefix}-`))
  const pageOnly = {
    name: 'precompile-stamp-identity',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en', title: 'Home', description: 'Home page' },
        components: [],
      },
    ],
  }
  const recoloured = { ...pageOnly, design: { colors: { primary: '#FF5733' } } }

  const stampOf = async (app: Record<string, unknown>, label: string): Promise<string> => {
    const cssPath = join(dir, `${label}.css`)
    const { stdout, stderr, exitCode } = await captureCliCommand('build', [], {
      env: {
        APP_SCHEMA: JSON.stringify(app),
        SOVRIUM_OUTPUT_DIR: join(dir, `${label}-dist`),
        SOVRIUM_DATA_DIR: join(dir, `${label}-data`),
        SOVRIUM_CSS_FILE: cssPath,
      },
      timeout: 110_000,
    })
    expect(exitCode, `build "${label}" failed:\n${stdout}${stderr}`).toBe(0)
    const css = await readFile(cssPath, 'utf-8')
    const [firstLine] = css.split('\n')
    expect(firstLine, `build "${label}" wrote no stamp line:\n${css.slice(0, 200)}`).toMatch(
      PRECOMPILED_STAMP_LINE
    )
    return firstLine ?? ''
  }

  try {
    const first = await stampOf(pageOnly, 'first')
    const again = await stampOf(pageOnly, 'again')
    const withDesign = await stampOf(recoloured, 'recoloured')

    expect(again, 'one config, one engine: the stamp must not move between builds').toBe(first)
    expect(withDesign, 'a design change must change the stamp').not.toBe(first)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The stylesheet link a generated page carries.
 *
 * A build writes BOTH `assets/output.css` and its content-versioned twin
 * `assets/output-<hash8>.css`, and the rendered HTML links the versioned one
 * so a static host can serve it immutable — a deploy that changes the CSS
 * changes the URL. Asserting the shape (rather than a fixed hash) keeps the
 * check meaningful: a page that lost its stylesheet altogether still fails.
 *
 * @param basePath - Base-path prefix for builds that set one, e.g. `/myapp`.
 */
const versionedStylesheetHref = (basePath = ''): RegExp =>
  new RegExp(`href="${basePath}/assets/output-[a-f0-9]{8}\\.css"`)

/**
 * E2E Tests for Static Site Building (CLI `sovrium build`)
 *
 * Source: src/infrastructure/static-generation/, src/application/use-cases/server/generate-static.ts
 *
 * Covers static site generation, asset management, deployment files, multi-language builds and
 * production CSS pre-compilation.
 */

/**
 * The one line emitted exactly once per `runDatabaseStartup`.
 *
 * `runAdminSearchIndexPurge` has exactly ONE call site in the tree —
 * `src/infrastructure/server/startup-database.ts`, inside the chain — so its
 * line is 1:1 with a chain run. `[migrations] migrations applied` is NOT: it has
 * four call sites and its count exceeds the chain's.
 */
const DATABASE_STARTUP_MARKER = '[admin-search] index purged at boot'

/** How many times the database startup chain ran. See the marker's note above. */
const countDatabaseStartupRuns = (output: string): number =>
  (output.match(/\[admin-search\] index purged at boot/g) ?? []).length

/**
 * The line emitted once per `runDeferredStartupMaintenance`, via the RAG step.
 *
 * It names SQLite because that branch is the one that prints, and SQLite is the
 * lane a `sovrium build` runs in here: `captureCliCommand` sets no
 * `DATABASE_URL`, so the child resolves the zero-config default — which is also
 * what most self-hosted installs run.
 */
const DEFERRED_MAINTENANCE_MARKER = '[ai-rag] table-knowledge sync and change listener disabled'

/** How many times deferred startup maintenance ran. See the marker's note above. */
const countDeferredMaintenanceRuns = (output: string): number =>
  (output.match(/\[ai-rag\] table-knowledge sync and change listener disabled/g) ?? []).length

/**
 * The line emitted once per listener that was BOUND and then STOPPED.
 *
 * `createStopEffect` (`infrastructure/server/bun-listener.ts:153`) is its ONLY
 * call site in `src/`, and it is `logInfo`, outside the `if (!config.silent)`
 * block. A stop exists only because `startBunServer` bound a socket for it to
 * close, so the count is the number of listeners the command opened.
 *
 * `build` is where this reads most cleanly of anywhere: the command never binds
 * a listener of its own — it emits no `[server] listening on` line at all — so
 * any occurrence at all is one the build opened for itself, with no real server
 * to subtract. The render pass binds none (`buildRenderApp`, `render-app.ts`),
 * which is why the count this file grades is zero.
 *
 * It is also the only one of these markers an operator sees without asking:
 * `logInfo` prints at the default level. This completes
 * `CLI-BUILD-GENERATION-008`, which bans server STARTUP logs from build output
 * and cannot see a shutdown log.
 */
const SERVER_STOPPED_MARKER = '[server] stopped'

/** How many listeners were bound and stopped. See the marker's note above. */
const countStoppedListeners = (output: string): number =>
  (output.match(/\[server\] stopped/g) ?? []).length

/**
 * A localised app with a table — the minimal config whose build renders more
 * than once.
 *
 * ONE supported language is deliberate. The multi-language generator builds a
 * render app per language PLUS one for the root index, so this config already
 * renders twice, while a three-language one would render four times. Two is
 * enough to tell "once per build" from "once per render", which is the whole of
 * what -009, -010 and -012 grade.
 */
const RENDERED_BUILD_APP = {
  name: 'build-chain-once',
  version: '1.0.0',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: { en: { 'quotes.heading': 'Quotes' } },
  },
  tables: [
    {
      name: 'quotes',
      fields: [{ name: 'reference', type: 'single-line-text', required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'Quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes' },
      components: [{ type: 'text', element: 'h1', content: '$t:quotes.heading' }],
    },
  ],
} as const

/**
 * The same app with the page bound to the table it declares.
 *
 * The `table` component is what makes `CLI-BUILD-GENERATION-011` able to see a
 * render that ran before its tables existed: it is the only component here whose
 * output depends on the database having been migrated first.
 */
const TABLE_BOUND_APP = {
  ...RENDERED_BUILD_APP,
  name: 'build-fresh-database',
  pages: [
    {
      name: 'Quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes' },
      components: [
        { type: 'text', element: 'h1', content: '$t:quotes.heading' },
        {
          type: 'table',
          dataSource: { table: 'quotes' },
          columns: [{ field: 'reference', label: 'Reference' }],
        },
      ],
    },
  ],
} as const

/**
 * A bilingual cooperative site whose pages say their language in four
 * different ways — the fixture of `CLI-BUILD-I18N-005..010`.
 *
 * - `/` and `/about` name no language: the build writes them once per
 *   supported language, composed in that language (`$t:` keys).
 * - `/en/pricing` and `/fr/pricing` are twins, each already carrying its
 *   language in its path.
 * - `/fr/mentions-legales` is a French page with no English twin.
 * - the manifesto declares one slug per language,
 *   `{ en: '/manifesto', fr: '/manifeste' }`, so its address is
 *   `/en/manifesto` in English and `/fr/manifeste` in French.
 *
 * Two languages are enough: a per-language page rendered by EVERY language pass
 * would land at two doubled addresses (`en/fr/pricing.html`,
 * `fr/fr/pricing.html`) and never at its own.
 */
const BILINGUAL_PAGES_APP = {
  name: 'collectif-bilingue',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'home.heading': 'Welcome to the cooperative',
        'about.heading': 'About the cooperative',
        'manifesto.heading': 'Our manifesto',
        'home.note': 'Open to all.\n\n- Join a working group\n- Come to the assembly',
      },
      fr: {
        'home.heading': 'Bienvenue à la coopérative',
        'about.heading': 'À propos de la coopérative',
        'manifesto.heading': 'Notre manifeste',
        'home.note': 'Ouvert à tous.\n\n- Rejoignez un groupe\n- Venez à l’assemblée',
      },
    },
  },
  components: [
    { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { title: '$t:home.heading' },
      components: [
        { component: 'language-switcher' },
        { type: 'text', element: 'h1', content: '$t:home.heading' },
        { type: 'text', content: '$t:home.note', props: { id: 'note', format: 'markdown' } },
      ],
    },
    {
      name: 'about',
      path: '/about',
      meta: { title: '$t:about.heading' },
      components: [{ type: 'text', element: 'h1', content: '$t:about.heading' }],
    },
    {
      name: 'pricing-en',
      path: '/en/pricing',
      meta: { title: 'Pricing' },
      components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
    },
    {
      name: 'pricing-fr',
      path: '/fr/pricing',
      meta: { title: 'Tarifs' },
      components: [{ type: 'text', element: 'h1', content: 'Tarifs' }],
    },
    {
      name: 'legal-notice-fr',
      path: '/fr/mentions-legales',
      meta: { title: 'Mentions légales' },
      components: [{ type: 'text', element: 'h1', content: 'Mentions légales' }],
    },
    {
      name: 'manifesto',
      path: { en: '/manifesto', fr: '/manifeste' },
      meta: { title: '$t:manifesto.heading' },
      components: [{ type: 'text', element: 'h1', content: '$t:manifesto.heading' }],
    },
  ],
} as const

/** The public origin `BILINGUAL_PAGES_APP` is built for. */
const BILINGUAL_ORIGIN = 'https://collectif-bilingue.example'

/**
 * A one-language bakery site with no `languages` block — the single-language
 * fixture of `CLI-BUILD-I18N-011`. Three indexable pages, so its sitemap has
 * something to list beyond the home page.
 */
const BAKERY_PAGES_APP = {
  name: 'boulangerie-du-port',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en', title: 'The Harbour Bakery', description: 'Bread baked at dawn' },
      components: [{ type: 'text', element: 'h1', content: 'The Harbour Bakery' }],
    },
    {
      name: 'menu',
      path: '/menu',
      meta: { lang: 'en', title: 'Our breads', description: 'Sourdough, rye and brioche' },
      components: [{ type: 'text', element: 'h1', content: 'Our breads' }],
    },
    {
      name: 'opening-hours',
      path: '/opening-hours',
      meta: { lang: 'en', title: 'Opening hours', description: 'Open daily from 6 am' },
      components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
    },
  ],
} as const

/** The public origin `BAKERY_PAGES_APP` is built for. */
const BAKERY_ORIGIN = 'https://harbour-bakery.example'

/** Every `<loc>` of a sitemap document, in document order. */
function sitemapLocations(xml: string): readonly string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]!)
}

/** Every `.html` file a build wrote, as sorted paths relative to its output. */
async function listBuiltHtml(outputDir: string): Promise<readonly string[]> {
  const entries = await readdir(outputDir, { recursive: true })
  return entries
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter((entry) => entry.endsWith('.html'))
    .toSorted()
}

/** The `lang` of a built document's `<html>` element. */
function builtDocumentLang(html: string): string | undefined {
  return /<html[^>]*\slang="([^"]+)"/.exec(html)?.[1]
}

/** The text of a built document's first `<h1>`, without the formatter's indent. */
function builtHeading(html: string): string | undefined {
  return /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1]?.trim()
}

/** The path of an absolute address, whatever its origin. */
function addressPath(address: string): string {
  return new URL(address).pathname
}

/**
 * The file a static host serves for a public address: `/` and `/fr/` are
 * directory indexes, every other address is `<path>.html` (DEC-079 — no
 * trailing slash on a non-root page).
 */
function fileForAddress(address: string): string {
  const path = addressPath(address)
  return path.endsWith('/') ? `${path.slice(1)}index.html` : `${path.slice(1)}.html`
}

/**
 * CLI-BUILD-ASSETS-005 — serve a build output the way a static host does: a
 * file under the directory answers 200 with its bytes, anything else 404, and
 * an extensionless page address falls back to `<path>.html` (DEC-079), then to
 * the directory's `index.html`, which is how a host answers `/fr/`. No
 * Sovrium code runs, so a file the build forgot to write is a 404 here exactly
 * as it is on GitHub Pages or a CDN bucket.
 */
async function serveBuildOutput(outputDir: string): Promise<{ url: string; server: Server }> {
  const contentTypes: Readonly<Record<string, string>> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
  }
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://static.local').pathname)
    const relative = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, '')
    const candidates = extname(relative)
      ? [relative]
      : [relative, `${relative}.html`, join(relative, 'index.html')]
    const tryNext = (index: number): void => {
      const candidate = candidates[index]
      if (candidate === undefined || candidate.startsWith('..')) {
        res.writeHead(404).end()
        return
      }
      readFile(join(outputDir, candidate)).then(
        (bytes) => {
          res
            .writeHead(200, {
              'Content-Type': contentTypes[extname(candidate)] ?? 'application/octet-stream',
            })
            .end(bytes)
        },
        () => tryNext(index + 1)
      )
    }
    tryNext(0)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return { url: `http://127.0.0.1:${port}`, server }
}

/** The `/assets/islands/*` addresses a built page references, deduplicated. */
const islandAssetReferences = (html: string): readonly string[] => [
  ...new Set(html.match(/\/assets\/islands\/[^"'\s)]+/g) ?? []),
]

/**
 * CLI-BUILD-ASSETS-005 — every `/assets/islands/` file the built home page
 * references is in the output, and a plain static server answers each island
 * file the browser asks for with a 200.
 */
async function expectIslandBundleServedStatically(page: Page, outputDir: string): Promise<void> {
  // WHEN: the built page is read
  const html = await readFile(join(outputDir, 'index.html'), 'utf-8')
  const references = islandAssetReferences(html)

  // THEN: the page references the island bundle (the control: without a
  // reference, "every referenced file exists" would hold vacuously)
  expect(references.length, html).toBeGreaterThan(0)

  // AND: every file it references was written into the output
  const files = new Set(
    (await readdir(outputDir, { recursive: true })).map((file) => file.split('\\').join('/'))
  )
  const missing = references.filter((address) => !files.has(address.slice(1)))
  expect(missing, `referenced by index.html but absent from the build output`).toEqual([])

  // WHEN: a plain static file server serves the output and a browser opens the page
  const { url, server } = await serveBuildOutput(outputDir)
  try {
    const islandStatuses: Array<{ address: string; status: number }> = []
    page.on('response', (response) => {
      const address = new URL(response.url()).pathname
      if (address.startsWith('/assets/islands/')) {
        islandStatuses.push({ address, status: response.status() })
      }
    })
    const firstIslandResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname.startsWith('/assets/islands/')
    )
    await page.goto(url)
    await page.waitForLoadState('load')
    // A page whose only island is the built-in command palette names the
    // island entry in an inert template and loads it on the palette's
    // first open, so the palette is opened to make the browser fetch it
    await page.keyboard.press('ControlOrMeta+k')
    await firstIslandResponse
    await expect(page.getByRole('dialog')).toBeVisible()

    // THEN: the island bundle answers — no 404
    expect(islandStatuses.length, 'the browser requested no island file').toBeGreaterThan(0)
    expect(islandStatuses.filter((entry) => entry.status !== 200)).toEqual([])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/**
 * Island chunks of interactive components a page of plain text never mounts:
 * the record form, the data grid, the kanban board and the two editors. Each
 * is a lazy chunk of the island bundle, named after its module
 * (`chunks/crud-form-island-<hash>.js`).
 */
const UNMOUNTED_ISLAND_CHUNKS = [
  'crud-form-island-',
  'data-table-island-',
  'kanban-island-',
  'rich-text-editor-island-',
  'code-editor-island-',
] as const

/**
 * CLI-BUILD-ASSETS-006 — a build writes the island files its pages can reach
 * and nothing else: the entry and what it imports, plus the chunk of each
 * island a page mounts. A page of plain text mounts only the built-in command
 * palette, so the record form, the grid, the kanban board and the editors are
 * not written, and the page still opens its palette from a plain static host.
 */
async function expectOnlyReachableIslandsWritten(page: Page, outputDir: string): Promise<void> {
  // WHEN: the island files of the build are listed
  const islandFiles = (await readdir(join(outputDir, 'assets', 'islands'), { recursive: true }))
    .map((file) => file.split('\\').join('/'))
    .filter((file) => file.endsWith('.js'))
  const chunkNames = islandFiles.map((file) => file.split('/').at(-1) ?? file)

  // THEN: the command palette's chunk is written (the control: the build
  // still writes the islands a page mounts)
  expect(
    chunkNames.some((name) => name.startsWith('command-island-')),
    `no command palette chunk among ${islandFiles.length} island files`
  ).toBe(true)

  // AND: no island the page never mounts is written
  const unmounted = chunkNames.filter((name) =>
    UNMOUNTED_ISLAND_CHUNKS.some((prefix) => name.startsWith(prefix))
  )
  expect(unmounted, 'island chunks of components no page mounts').toEqual([])

  // AND: what is written still loads: the palette opens from a plain static
  // host, every island file the browser asks for answering 200
  await expectIslandBundleServedStatically(page, outputDir)
}

/** A one-question hosted form that stores its submissions — the fixture of CLI-BUILD-DEPLOY-008. */
const shortEmailForm = (id: number, name: string, title: string, label: string) => ({
  id,
  name,
  title,
  submitTo: { storeSubmission: true },
  display: { submitLabel: `Send ${title.toLowerCase()}` },
  fields: [
    {
      kind: 'standalone' as const,
      name: `${name.replace('-', '_')}_email`,
      inputType: 'email' as const,
      label,
      required: true,
    },
  ],
  onSuccess: { type: 'toast' as const, message: 'Thank you' },
})

/**
 * Every place a built page names the form runtime, in a plain `src="…"` or
 * JSON-escaped (`src=\"…\"`) inside an island's props, with the path written
 * in front of `/assets/` (empty when the reference is bare) and the file name.
 */
const formRuntimeReferences = (html: string): readonly { path: string; file: string }[] =>
  [...html.matchAll(/src=\\?"([^"\\]*?)\/assets\/(form-runtime-[0-9a-f]{8}\.js)\\?"/g)].map(
    (match) => ({ path: match[1] ?? '', file: match[2] ?? '' })
  )

test.describe('US-CLI-BUILDING-STATIC: Build a Static Sovrium Application', () => {
  // Build tests spawn subprocesses — need more time than default 30s
  test.setTimeout(120_000)

  // ============================================================================
  // Static Site Generation (CLI-BUILD-GENERATION-*)
  // ============================================================================

  test(
    'CLI-BUILD-GENERATION-001: should generate HTML files for all pages',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with multiple pages
      const outputDir = await generateStaticSite({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en', title: 'About', description: 'About page' },
            components: [],
          },
          {
            name: 'products',
            path: '/products',
            meta: { lang: 'en', title: 'Products', description: 'Products page' },
            components: [],
          },
        ],
      })

      // WHEN: static generation completes
      const files = await readdir(outputDir, { recursive: true })

      // THEN: should generate HTML files for all pages
      expect(files).toContain('index.html')
      expect(files).toContain('about.html')
      expect(files).toContain('products.html')
      expect(files).toContain('assets/output.css')

      // Verify files are readable
      // THEN: assertion
      await expectFileExists(join(outputDir, 'index.html'))
      await expectFileExists(join(outputDir, 'about.html'))
      await expectFileExists(join(outputDir, 'products.html'))
    }
  )

  test(
    'CLI-BUILD-GENERATION-002: should generate valid HTML with DOCTYPE',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with home page
      const outputDir = await generateStaticSite({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: {
              lang: 'en',
              title: 'Test App',
              description: 'Test application',
            },
            components: [
              {
                type: 'container',
                element: 'section',
                props: { className: 'container mx-auto p-4' },
                children: [
                  { type: 'text', element: 'h1', content: 'Welcome to Test App' },
                  { type: 'text', element: 'p', content: 'This is a static site' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: reading generated HTML
      const html = await readFile(join(outputDir, 'index.html'), 'utf-8')

      // THEN: should generate valid HTML with DOCTYPE
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
      expect(html).toContain('lang="en"') // React adds dir attribute
      expect(html).toContain('charset="UTF-8"') // Prettier normalizes charSet to charset (standard HTML)
      expect(html).toContain('name="viewport"')
      expect(html).toContain('content="width=device-width, initial-scale=1')
      expect(html).toContain('<title>Test App</title>')
      expect(html).toContain('name="description"')
      expect(html).toContain('content="Test application"')
      expect(html).toContain('Welcome to Test App') // Content check (React wraps in testid)
      expect(html).toContain('This is a static site')
      expect(html).toContain('</html>')
    }
  )

  test(
    'CLI-BUILD-GENERATION-003: should compile CSS with theme tokens',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with custom theme
      const outputDir = await generateStaticSite({
        name: 'test-app',
        design: {
          colors: {
            primary: '#3B82F6',
            secondary: '#10B981',
            accent: '#F59E0B',
            neutral: '#6B7280',
            error: '#EF4444',
            warning: '#F97316',
            success: '#22C55E',
            info: '#06B6D4',
          },
          typeScale: {
            families: {
              sans: {
                family: 'Inter',
                fallback: 'system-ui, sans-serif',
              },
              mono: {
                family: 'JetBrains Mono',
                fallback: 'monospace',
              },
            },
          },
          spacing: {
            xs: '0.5rem',
            sm: '1rem',
            md: '1.5rem',
            lg: '2rem',
            xl: '3rem',
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [
              {
                type: 'container',
                props: { className: 'bg-primary text-white p-lg' },
                children: ['Themed content'],
              },
            ],
          },
        ],
      })

      // WHEN: reading generated CSS
      const css = await readFile(join(outputDir, 'assets/output.css'), 'utf-8')

      // THEN: should compile CSS with theme tokens
      expect(css).toContain('--color-primary')
      expect(css).toContain('#3B82F6')
      expect(css).toContain('--color-secondary')
      expect(css).toContain('#10B981')
      expect(css).toContain('--font-sans')
      expect(css).toContain('Inter')
      expect(css).toContain('--spacing-lg')
      expect(css).toContain('2rem')
      expect(css).toContain('.bg-primary')
      expect(css).toContain('.text-white')
      expect(css).toContain('.p-lg')
    }
  )

  test(
    'CLI-BUILD-GENERATION-004: should create proper directory structure',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with nested pages
      const outputDir = await generateStaticSite({
        name: 'test-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home' },
            components: [],
          },
          {
            name: 'products',
            path: '/products',
            meta: { lang: 'en', title: 'Products', description: 'Products' },
            components: [],
          },
          {
            name: 'product-detail',
            path: '/products/detail',
            meta: { lang: 'en', title: 'Product Detail', description: 'Detail' },
            components: [],
          },
          {
            name: 'blog',
            path: '/blog',
            meta: { lang: 'en', title: 'Blog', description: 'Blog' },
            components: [],
          },
          {
            name: 'blog-post',
            path: '/blog/post-1',
            meta: { lang: 'en', title: 'Blog Post 1', description: 'Post 1' },
            components: [],
          },
        ],
      })

      // WHEN: examining directory structure
      const files = await readdir(outputDir, { recursive: true, withFileTypes: true })
      const fileMap = new Map<string, 'file' | 'directory'>()

      for (const file of files) {
        const relativePath = file.parentPath
          ? join(file.parentPath.replace(outputDir, ''), file.name)
          : file.name
        fileMap.set(relativePath.replace(/^\//, ''), file.isDirectory() ? 'directory' : 'file')
      }

      // THEN: should create proper directory structure
      expect(fileMap.get('index.html')).toBe('file')
      expect(fileMap.get('products.html')).toBe('file')
      expect(fileMap.get('products')).toBe('directory')
      expect(fileMap.get('products/detail.html')).toBe('file')
      expect(fileMap.get('blog.html')).toBe('file')
      expect(fileMap.get('blog')).toBe('directory')
      expect(fileMap.get('blog/post-1.html')).toBe('file')
      expect(fileMap.get('assets')).toBe('directory')
      expect(fileMap.get('assets/output.css')).toBe('file')
    }
  )

  test(
    'CLI-BUILD-GENERATION-005: should handle nested page paths correctly',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, generateStaticSite }) => {
      // GIVEN: app with deeply nested paths
      const outputDir = await generateStaticSite({
        name: 'test-app',
        pages: [
          {
            name: 'deep-page',
            path: '/docs/guides/getting-started/installation',
            meta: { lang: 'en', title: 'Installation', description: 'Installation guide' },
            components: [
              { type: 'text', element: 'h1', content: 'Installation Guide' },
              { type: 'text', element: 'p', content: 'Follow these steps to install' },
            ],
          },
          {
            name: 'another-deep',
            path: '/api/v1/users/profile',
            meta: { lang: 'en', title: 'User Profile', description: 'User profile endpoint' },
            components: [{ type: 'text', element: 'h1', content: 'User Profile API' }],
          },
        ],
      })

      // WHEN: reading deeply nested files
      const installHtml = await readFile(
        join(outputDir, 'docs/guides/getting-started/installation.html'),
        'utf-8'
      )
      const profileHtml = await readFile(join(outputDir, 'api/v1/users/profile.html'), 'utf-8')

      // THEN: should handle nested paths correctly.
      //
      // Assertions go through the PARSED DOM, never a contiguous substring of the
      // source. `expect(installHtml).toContain('>Installation Guide</h1>')` would be
      // an assertion about HTML FORMATTING: it holds only while the `<h1>`'s
      // attributes and text share one line, which is a line-breaking decision, not a
      // property of nested-path handling. A locator normalizes whitespace, so it
      // asserts the CONTENT this criterion is actually about and is indifferent to
      // how it is laid out.
      await page.setContent(installHtml)
      await expect(page).toHaveTitle('Installation')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Installation Guide')
      await expect(page.getByText('Follow these steps to install')).toBeVisible()

      // THEN: assertion
      await page.setContent(profileHtml)
      await expect(page).toHaveTitle('User Profile')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('User Profile API')

      // Verify directory structure was created
      const files = await readdir(outputDir, { recursive: true })
      // THEN: assertion
      expect(files).toContain('docs/guides/getting-started/installation.html')
      expect(files).toContain('api/v1/users/profile.html')
    }
  )

  test(
    'CLI-BUILD-GENERATION-006: should generate well-formatted HTML',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with structured content
      const outputDir = await generateStaticSite({
        name: 'test-app',
        pages: [
          {
            name: 'formatted',
            path: '/formatted',
            meta: {
              lang: 'en',
              title: 'Formatted Page',
              description: 'Page with properly formatted HTML',
            },
            components: [
              {
                type: 'container',
                props: { className: 'container mx-auto' },
                children: [
                  {
                    type: 'text',
                    element: 'h1',
                    props: { className: 'text-3xl' },
                    content: 'Main Title',
                  },
                  {
                    type: 'container',
                    props: { className: 'content' },
                    children: [
                      {
                        type: 'text',
                        element: 'p',
                        props: { className: 'mb-4' },
                        content:
                          'First paragraph with some text content that should be properly formatted.',
                      },
                      {
                        type: 'text',
                        element: 'p',
                        props: { className: 'mb-4' },
                        content:
                          'Second paragraph with additional content to ensure proper formatting.',
                      },
                      {
                        type: 'list',
                        props: { className: 'list' },
                        children: [
                          { type: 'item', children: ['First item'] },
                          { type: 'item', children: ['Second item'] },
                          { type: 'item', children: ['Third item'] },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: reading generated HTML
      const html = await readFile(join(outputDir, 'formatted.html'), 'utf-8')

      // THEN: HTML should be well formatted
      // Check for DOCTYPE on first line
      const lines = html.split('\n')
      expect(lines[0]?.trim()).toBe('<!DOCTYPE html>')

      // Check for proper structure (not minified)
      // THEN: assertion
      expect(html).toContain('<html')
      expect(html).toContain('<head>')
      expect(html).toContain('<body')
      expect(html).toContain('</html>')

      // Check that major elements are on separate lines (not all on one line)
      const htmlLines = html
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
      // THEN: assertion
      expect(htmlLines.length).toBeGreaterThan(10) // Should have multiple lines, not minified

      // Check for consistent indentation patterns
      // Head elements should be indented
      const metaLines = htmlLines.filter((line) => line.startsWith('<meta'))
      // THEN: assertion
      expect(metaLines.length).toBeGreaterThan(0) // Should have meta tags

      // Check that nested content maintains structure
      // THEN: assertion
      expect(html).toContain('<h1')
      expect(html).toContain('Main Title')
      expect(html).toContain('</h1>')

      // Check that paragraphs are present (list components might not be implemented yet)
      // THEN: assertion
      expect(html).toContain('First paragraph')
      expect(html).toContain('Second paragraph')

      // Verify HTML is not minified (has newlines between major sections)
      const htmlWithoutSpaces = html.replace(/\s+/g, '')
      // THEN: assertion
      expect(html.length).toBeGreaterThan(htmlWithoutSpaces.length * 0.9) // HTML should have significant whitespace

      // Check for proper closing tags
      const closeTags = html.match(/<\/[^>]+>/g) || []

      // Common paired tags should match (approximation since React may have extra wrappers)
      const pairedTags = ['html', 'head', 'body', 'div']
      for (const tagName of pairedTags) {
        const closeCount = closeTags.filter((tag) => tag.includes(`</${tagName}>`)).length
        // THEN: assertion
        expect(closeCount).toBeGreaterThan(0) // Should have at least some closing tags
      }
    }
  )

  test(
    'CLI-BUILD-GENERATION-007: should generate identical HTML regardless of any ambient Prettier config near the build directory',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: ONE app config, and three working directories that differ only
      // in where — or whether — a stray Prettier config sits around them.
      //
      // The contract under test: generated static HTML is a pure function of
      // the app config and its content. Nothing a self-hoster happens to have
      // on disk near their build directory may change a byte of it.
      //
      // The three cases are a `.prettierrc` in the PARENT of the build directory,
      // one in the build directory ITSELF, and none at all. Determinism is reached
      // by ignoring ambient config everywhere: the formatter takes a pinned option
      // set and resolves nothing from disk — see `HTML_FORMAT_OPTIONS` in
      // `src/application/use-cases/server/static-content-generators.ts`.
      const appSchema = {
        name: 'ambient-prettier-probe',
        badge: false,
        pages: [
          {
            name: 'deep-page',
            path: '/docs/installation',
            meta: { lang: 'en', title: 'Installation', description: 'Installation guide' },
            components: [
              { type: 'text', element: 'h1', content: 'Installation Guide' },
              { type: 'text', element: 'p', content: 'Follow these steps to install' },
            ],
          },
        ],
      }

      // A config whose ONLY effect is on line-breaking, so a difference in the
      // output can come from nothing but the formatter having read this file.
      const strayPrettierConfig = JSON.stringify({ singleAttributePerLine: true })

      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-ambient-prettier-'))

      try {
        /**
         * Run `sovrium build` from `<workspace>/<variant>/app`, returning the
         * generated HTML for the single page. `configAt` decides where — if
         * anywhere — the stray `.prettierrc` is planted relative to that cwd.
         */
        const buildFrom = async (
          variant: string,
          configAt: 'nowhere' | 'parent' | 'cwd'
        ): Promise<string> => {
          const variantRoot = join(workspace, variant)
          const buildCwd = join(variantRoot, 'app')
          const outputDir = join(variantRoot, 'dist')
          await mkdir(buildCwd, { recursive: true })

          if (configAt === 'parent') {
            await writeFile(join(variantRoot, '.prettierrc'), strayPrettierConfig, 'utf-8')
          } else if (configAt === 'cwd') {
            await writeFile(join(buildCwd, '.prettierrc'), strayPrettierConfig, 'utf-8')
          }

          // WHEN: the build runs with that directory as its cwd
          await new Promise<void>((resolve, reject) => {
            const buf: string[] = []
            const proc = spawn(...sovriumArgv(['build']), {
              cwd: buildCwd,
              env: {
                ...process.env,
                NODE_ENV: 'development',
                APP_SCHEMA: JSON.stringify(appSchema),
                SOVRIUM_OUTPUT_DIR: outputDir,
              },
              stdio: 'pipe',
            })
            proc.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
            proc.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
            proc.on('exit', (code) =>
              code === 0
                ? resolve()
                : reject(new Error(`Build failed in "${variant}" (exit ${code}): ${buf.join('')}`))
            )
            proc.on('error', reject)
          })

          return readFile(join(outputDir, 'docs/installation.html'), 'utf-8')
        }

        const cleanHtml = await buildFrom('clean', 'nowhere')
        const parentConfigHtml = await buildFrom('parent-config', 'parent')
        const cwdConfigHtml = await buildFrom('cwd-config', 'cwd')

        // CONTROL: each variant really produced the page. Without this, a
        // three-way equality could be satisfied by three identically empty or
        // identically broken outputs — the comparison below would hold and
        // prove nothing.
        for (const [label, html] of [
          ['clean', cleanHtml],
          ['parent-config', parentConfigHtml],
          ['cwd-config', cwdConfigHtml],
        ] as const) {
          await page.setContent(html)
          await expect(page.getByRole('heading', { level: 1 }), label).toHaveText(
            'Installation Guide'
          )
          await expect(page.getByText('Follow these steps to install'), label).toBeVisible()
        }

        // THEN: all three builds emit byte-identical HTML — the output depends
        // on the app config alone.
        expect(
          parentConfigHtml,
          'a .prettierrc in the PARENT of the build directory must not change the generated HTML'
        ).toBe(cleanHtml)
        expect(
          cwdConfigHtml,
          'a .prettierrc in the build directory itself must not change the generated HTML'
        ).toBe(cleanHtml)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-GENERATION-008: should not show server startup logs during build',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite: _generateStaticSite }) => {
      // GIVEN: a minimal app configuration
      const appSchema = {
        name: 'silent-build-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
      }

      // WHEN: running the build command and capturing output
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-silent-'))
      const outputDir = join(tempDir, 'dist')

      const output = await new Promise<string>((resolve, reject) => {
        const outputBuffer: string[] = []
        const proc = spawn(...sovriumArgv(['build']), {
          env: {
            ...process.env,
            APP_SCHEMA: JSON.stringify(appSchema),
            SOVRIUM_OUTPUT_DIR: outputDir,
            SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
          },
          stdio: 'pipe',
        })

        proc.stdout?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))
        proc.stderr?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))

        proc.on('exit', (code) => {
          if (code === 0) {
            resolve(outputBuffer.join(''))
          } else {
            reject(new Error(`Build failed with code ${code}: ${outputBuffer.join('')}`))
          }
        })
        proc.on('error', (error) => reject(error))
      })

      // THEN: build output should NOT contain server startup log lines
      expect(output).not.toContain('Server ready')
      // The "Sovrium v0.5.3" banner IS printed by all CLI commands (including
      // `build`) — it's acceptable build chrome that identifies the CLI version
      // and does not imply a server was started. We assert on server/db
      // startup phases below instead.
      // The static build never starts a database — no database startup phase
      // ("Database: SQLite" / "Database: PostgreSQL") should appear.
      expect(output).not.toContain('Database: SQLite')
      expect(output).not.toContain('Database: PostgreSQL')

      // THEN: build output SHOULD contain build-relevant messages
      // (The CLI prints "Generated N files in Xs" — match the summary line
      // that confirms output files were produced.)
      expect(output).toMatch(/Generated \d+ file/)

      // Cleanup
      await rm(tempDir, { recursive: true, force: true })
    }
  )

  test(
    'CLI-BUILD-GENERATION-009: a build runs the database startup chain once, before it renders anything',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a localised app with a table, built against a database that has never
      // carried it. `build` runs the chain ONCE, itself, before anything renders —
      // `startDatabase(app, { ephemeral: true })`, where the flag skips the
      // boot-ledger row (a command that renders and exits starts no instance) and
      // nothing else.
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-chain-build-'))
      const configPath = await createTempConfigFile(JSON.stringify(RENDERED_BUILD_APP), 'json')
      try {
        // WHEN: the build runs with the chain's own narration turned on
        const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            LOG_LEVEL: 'debug',
            SOVRIUM_OUTPUT_DIR: join(workspace, 'dist'),
            SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
          },
          cwd: workspace,
          timeout: 110_000,
        })
        const output = `${stdout}${stderr}`

        // THEN: the build succeeded. Without this the count assertions below
        // would be satisfied by a build that crashed before reaching the chain.
        expect(exitCode, `build failed before the chain could be counted:\n${output}`).toBe(0)

        // THEN: the positive control — the marker matched at all.
        const runs = countDatabaseStartupRuns(output)
        expect(
          runs,
          `expected the database startup chain to narrate itself at least once; saw no ` +
            `"${DATABASE_STARTUP_MARKER}" line, so this test graded nothing:\n${output}`
        ).toBeGreaterThan(0)

        // THEN: exactly one. A build emits one site, so it migrates one database once
        // — not once per language plus once for the root index.
        expect(
          runs,
          `expected a build to run the database startup chain exactly once, saw ${runs} runs of ` +
            `"${DATABASE_STARTUP_MARKER}" — the render pass is reaching the database again through ` +
            `serverFactory.create, or the chain is being run from two places:\n${output}`
        ).toBe(1)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-GENERATION-010: a build runs deferred startup maintenance once, never rekeying or re-embedding per render',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the same localised app. This is a SEPARATE chain from -009's and
      // earns its own criterion for that reason: `createServer` runs
      // `runDeferredStartupMaintenance` itself, after the listener binds, so a build
      // could satisfy -009 while this one still repeated the attachment-URL
      // backfill, the storage-bucket backfill, RAG embedding and the link-shadow
      // sweep once per render. RAG embedding is network-bound against the AI
      // provider, which makes it the most expensive repetition in the whole boot. A
      // build has no listener to hang the pass on, so it calls
      // `runDeferredMaintenance` once, directly.
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-deferred-build-'))
      const configPath = await createTempConfigFile(JSON.stringify(RENDERED_BUILD_APP), 'json')
      try {
        // WHEN: the build runs with debug narration on
        const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            LOG_LEVEL: 'debug',
            SOVRIUM_OUTPUT_DIR: join(workspace, 'dist'),
            SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
          },
          cwd: workspace,
          timeout: 110_000,
        })
        const output = `${stdout}${stderr}`

        // THEN: the build succeeded, for the same reason as -009.
        expect(exitCode, `build failed before the chain could be counted:\n${output}`).toBe(0)

        // THEN: the positive control.
        const runs = countDeferredMaintenanceRuns(output)
        expect(
          runs,
          `expected deferred startup maintenance to narrate itself at least once; saw no ` +
            `"${DEFERRED_MAINTENANCE_MARKER}" line, so this test graded nothing:\n${output}`
        ).toBeGreaterThan(0)

        // THEN: exactly one.
        expect(
          runs,
          `expected a build to run deferred startup maintenance exactly once, saw ${runs} runs of ` +
            `"${DEFERRED_MAINTENANCE_MARKER}" — the render pass is running the maintenance chain ` +
            `again through serverFactory.create, or the build is running it from two places:\n${output}`
        ).toBe(1)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-GENERATION-011: on a database that has never carried the app, the first build renders a table-bound page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a page whose `table` component is bound to a declared table, and
      // a database that has never carried it.
      //
      // The startup chain runs once BEFORE the render pass — `build` runs
      // `startDatabase` up front and `buildRenderApp` runs no chain at all — and
      // this criterion holds that ordering in place: a render that skipped the chain
      // without it having run would meet tables that do not exist yet, on exactly
      // the boot where nobody has migrated anything.
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-fresh-build-'))
      const outputDir = join(workspace, 'dist')
      const configPath = await createTempConfigFile(JSON.stringify(TABLE_BOUND_APP), 'json')
      try {
        // WHEN: the very first build runs against that empty database
        const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            SOVRIUM_OUTPUT_DIR: outputDir,
            SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
          },
          cwd: workspace,
          timeout: 110_000,
        })

        // THEN: it succeeded rather than failing on a missing relation
        expect(exitCode, `first build against a fresh database failed:\n${stdout}${stderr}`).toBe(0)

        // THEN: the page was rendered, and it carries the component that is
        // bound to the table. A render that ran before the table existed would
        // either take the build down or drop the component — both are failures
        // this assertion can see.
        const page = await readFile(join(outputDir, 'en', 'quotes.html'), 'utf-8')
        expect(page).toContain('data-component-type="data-table"')

        // THEN: the positive control on the page itself. `$t:quotes.heading`
        // resolving proves this is the rendered document rather than an error
        // page that happened to contain the string above.
        expect(page).toContain('Quotes')
        expect(page).not.toContain('$t:quotes.heading')
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-GENERATION-012: a build binds no listener — it renders through the Hono app and opens no socket',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the same localised app -009 and -010 use. Its build renders once
      // per supported language plus once for the root index, and binds nothing
      // for any of them.
      //
      // `ssg-adapter.ts` drives `toSSG` over `app.fetch` — the Hono app, in-process.
      // What rendering needs is the app object, so the pass asks for exactly that —
      // `buildRenderApp` returns a Hono app and a `dispose`, and `RenderAppConfig`
      // has no `port` field with which to describe a listener at all.
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-listenerless-build-'))
      const outputDir = join(workspace, 'dist')
      const configPath = await createTempConfigFile(JSON.stringify(RENDERED_BUILD_APP), 'json')
      try {
        // WHEN: the build runs at the DEFAULT log level — the output an
        // operator actually reads. No `LOG_LEVEL: 'debug'` here, deliberately:
        // the marker is `logInfo`, and half this criterion is that these lines
        // are in front of every user of `sovrium build`.
        const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            SOVRIUM_OUTPUT_DIR: outputDir,
            SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
          },
          cwd: workspace,
          timeout: 110_000,
        })
        const output = `${stdout}${stderr}`

        // THEN: the build succeeded. Without this, "no listener was stopped"
        // would be satisfied by a build that crashed before rendering.
        expect(exitCode, `build failed before the listeners could be counted:\n${output}`).toBe(0)

        // THEN: the positive control — the render pass ran and emitted a site.
        // This is what makes the zero below a measurement rather than a
        // tautology: a build that rendered nothing opens no socket either.
        const generated = /Generated (\d+) files? in/.exec(output)
        expect(
          generated,
          `expected the build to report its emitted files; saw no "Generated N files in …" ` +
            `row, so this test graded nothing:\n${output}`
        ).not.toBeNull()
        expect(Number(generated?.[1] ?? 0)).toBeGreaterThan(0)

        // AND: the second control, on disk rather than on stdout. The localised
        // page exists and its `$t:` token resolved, so the render pass really
        // produced documents rather than reporting that it had.
        const page = await readFile(join(outputDir, 'en', 'quotes.html'), 'utf-8')
        expect(page).toContain('Quotes')
        expect(page).not.toContain('$t:quotes.heading')

        // THEN: nothing was bound, so nothing was stopped. `build` binds no
        // listener of its own — it prints no `[server] listening on` line — so
        // any one of these could only be a socket the render pass had opened.
        //
        // An operator running `sovrium build` is never told that a server they did not
        // start has stopped. CLI-BUILD-GENERATION-008 bans server STARTUP logs from
        // this output and cannot see a shutdown line, which is why this criterion is
        // stated separately.
        const stopped = countStoppedListeners(output)
        expect(
          stopped,
          `expected a build to bind no listener at all, so nothing is stopped; saw ${stopped} ` +
            `"${SERVER_STOPPED_MARKER}" line(s) — the render pass is binding sockets again instead ` +
            `of building pages through serverFactory.buildRenderApp:\n${output}`
        ).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  /**
   * A build asks for the app's own pages, never for the engine's API surface.
   */
  test(
    'CLI-BUILD-GENERATION-013: a build crawls no HTTP API route — it requests none and emits none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app that mounts the operator console and configures auth, so
      // the whole `/api/admin/*` family is registered AND genuinely
      // session-guarded. This is not an exotic config: `admin` is optional and
      // OMITTING it mounts the console, so the surface graded here is the one
      // almost every `sovrium build` runs against.
      //
      // The contract this grades is stated in the user story under **Crawl
      // Scope**: a static build emits the app's pages and the assets those
      // pages reference, and requests nothing else the HTTP API serves. It is
      // a rule about what a build IS, not a list of paths — so this test
      // asserts the observable behaviour (which requests go out, which files
      // land) and never the shape of `shouldExcludeRoute`. An implementation
      // that satisfies the rule with one prefix check and an implementation
      // that satisfies it some other way both pass.
      const config = {
        name: 'build-api-crawl-scope',
        version: '1.0.0',
        admin: true,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'quotes',
            fields: [{ name: 'reference', type: 'single-line-text', required: true }],
          },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { title: 'Home' },
            components: [{ type: 'text', element: 'h1', content: 'Home' }],
          },
        ],
      }
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-api-crawl-scope-'))
      const outputDir = join(workspace, 'dist')
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
      try {
        // WHEN: the build runs with the access log on.
        //
        // `LOG_LEVEL: 'debug'` is the observation channel, and it has to be.
        // `requestLogger` (`infrastructure/server/middleware/request-logger.ts`)
        // is the ONLY place the crawl's request set is observable, and the
        // emitted files cannot stand in for it — see the vacuity note on the
        // second assertion. Unlike CLI-BUILD-GENERATION-012, this criterion is
        // therefore not about what an operator reads at the default level.
        const { stdout, stderr, exitCode } = await captureCliCommand('build', [configPath], {
          env: {
            SOVRIUM_OUTPUT_DIR: outputDir,
            SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
            LOG_LEVEL: 'debug',
          },
          cwd: workspace,
          timeout: 110_000,
        })
        const output = `${stdout}${stderr}`

        // THEN: the build succeeded. Without this, "no API request was made"
        // would be satisfied by a build that crashed before crawling anything.
        expect(exitCode, `build failed before the crawl could be graded:\n${output}`).toBe(0)

        // THEN: the positive control on the RENDER pass — a site came out.
        const generated = /Generated (\d+) files? in/.exec(output)
        expect(
          generated,
          `expected the build to report its emitted files; saw no "Generated N files in …" ` +
            `row, so this test graded nothing:\n${output}`
        ).not.toBeNull()
        expect(Number(generated?.[1] ?? 0)).toBeGreaterThan(0)

        // THEN: the positive control on the OBSERVATION CHANNEL. Both
        // assertions below are absences, and an absence read off a log that
        // never printed is not a measurement. So: the access log ran, and it
        // recorded the one request a static build is supposed to make — the
        // page.
        const loggedRequests = output.match(/<-- GET \S+/g) ?? []
        expect(
          loggedRequests.length,
          `the access log printed no request at all, so the two absences below grade ` +
            `nothing. LOG_LEVEL=debug should make requestLogger emit one "<-- GET …" line ` +
            `per crawled route:\n${output}`
        ).toBeGreaterThan(0)
        expect(
          output,
          `the access log ran but never recorded the home page, so the crawl this test ` +
            `grades did not happen:\n${output}`
        ).toMatch(/<-- GET \/ 200 /)

        // THEN: the crawl knocked on no API route.
        //
        // The same rule holds on `sovrium start` for an app with a page-scoped
        // `search-input`, because `prebuildSearchIndex` drives the same
        // `generateStatic` pipeline into a temp directory.
        //
        // NOT A BARE PREFIX CHECK — read CLI-BUILD-GENERATION-005 before
        // implementing this. That criterion declares an app PAGE at
        // `/api/v1/users/profile` and requires `api/v1/users/profile.html` on
        // disk, so `pathname.startsWith('/api/')` alone reds it. The rule is
        // "the engine's HTTP API is not crawled", and the app's own
        // declarations win over the prefix: the build already computes the
        // list it needs (`options.pagePaths`, filtered for access by
        // `getPublicPagePaths`) and already hands it to `generateStaticSite`
        // for route discovery. -005 is the guard on the other side of this
        // rule; the two are satisfied together or not at all.
        //
        // The filter below is a prefix, and it is an EXACT proxy here only
        // because this test's config declares no page under `/api/`. It grades
        // the engine's API surface; -005 grades the carve-out.
        //
        // `toEqual([])` rather than a count, so a failure NAMES the routes.
        const apiRequests = loggedRequests.filter((line) => line.startsWith('<-- GET /api/'))
        const adminRequests = apiRequests.filter((line) => line.startsWith('<-- GET /api/admin/'))
        expect(
          apiRequests,
          `a static build requested ${apiRequests.length} HTTP API route(s), ` +
            `${adminRequests.length} of them under /api/admin/. An API response is not a page, ` +
            `so the crawl should never reach one: exclude the engine's API surface in ` +
            `shouldExcludeRoute (src/infrastructure/server/ssg-adapter.ts), which today ` +
            `enumerates only some of it (/api/health, /api/openapi.json, /api/scalar, ` +
            `/api/auth/, /api/tables, /api/records) — while still emitting any page the ` +
            `config itself declares under /api/ (CLI-BUILD-GENERATION-005).`
        ).toEqual([])

        // THEN: and no API response reached disk.
        //
        // VACUITY NOTE — why this is "no file under api/" and not "no ADMIN file".
        // Every static `/api/admin/*` GET route answers 404 unauthenticated, and
        // Hono's `defaultPlugin` (`vendor/hono/src/helper/ssg/plugins.ts`) drops every
        // non-200 response before it is written. So an admin-scoped file assertion
        // CANNOT fail whatever `shouldExcludeRoute` does — it would grade the S1
        // anti-enumeration guard, not the crawl scope. The `/api/` family as a whole
        // is where a crawled response would be visible on disk.
        const entries = await readdir(outputDir, { recursive: true })
        const apiEntries = entries.filter((entry) => entry === 'api' || entry.startsWith('api/'))
        expect(
          apiEntries,
          `a static build wrote ${apiEntries.length} entr(y|ies) under ${outputDir}/api/. ` +
            `These are live API responses frozen into a deployable site — a stale readback of ` +
            `a server that is not running.`
        ).toEqual([])
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Asset Management (CLI-BUILD-ASSETS-*)
  // ============================================================================

  test(
    'CLI-BUILD-ASSETS-001: should copy files from public/ directory',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with public directory containing assets
      const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))

      // Create test files in public directory
      await mkdir(join(tempPublicDir, 'images'), { recursive: true })
      await mkdir(join(tempPublicDir, 'fonts'), { recursive: true })
      await writeFile(join(tempPublicDir, 'favicon.ico'), Buffer.from('fake-ico'))
      await writeFile(join(tempPublicDir, 'robots.txt'), 'User-agent: *\nAllow: /')
      await writeFile(join(tempPublicDir, 'images/logo.png'), Buffer.from('fake-png'))
      await writeFile(join(tempPublicDir, 'fonts/inter.woff2'), Buffer.from('fake-font'))

      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        },
        {
          publicDir: tempPublicDir,
        }
      )

      // WHEN: examining copied assets
      const files = await readdir(outputDir, { recursive: true })

      // THEN: should copy all files from public directory
      expect(files).toContain('favicon.ico')
      expect(files).toContain('robots.txt')
      expect(files).toContain('images/logo.png')
      expect(files).toContain('fonts/inter.woff2')

      // Verify file contents were copied
      const favicon = await readFile(join(outputDir, 'favicon.ico'))
      // THEN: assertion
      expect(favicon.toString()).toBe('fake-ico')

      const robots = await readFile(join(outputDir, 'robots.txt'), 'utf-8')
      // THEN: assertion
      expect(robots).toBe('User-agent: *\nAllow: /')

      const logo = await readFile(join(outputDir, 'images/logo.png'))
      // THEN: assertion
      expect(logo.toString()).toBe('fake-png')

      const font = await readFile(join(outputDir, 'fonts/inter.woff2'))
      // THEN: assertion
      expect(font.toString()).toBe('fake-font')
    }
  )

  test(
    'CLI-BUILD-ASSETS-002: should preserve directory structure',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: public directory with complex structure
      const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))

      // Create complex directory structure
      await mkdir(join(tempPublicDir, 'assets/images/icons'), { recursive: true })
      await mkdir(join(tempPublicDir, 'assets/images/photos'), { recursive: true })
      await mkdir(join(tempPublicDir, 'assets/fonts/woff'), { recursive: true })
      await mkdir(join(tempPublicDir, 'assets/fonts/woff2'), { recursive: true })
      await mkdir(join(tempPublicDir, 'documents/pdf'), { recursive: true })

      await writeFile(join(tempPublicDir, 'assets/images/icons/arrow.svg'), '<svg></svg>')
      await writeFile(join(tempPublicDir, 'assets/images/photos/hero.jpg'), 'fake-jpg')
      await writeFile(join(tempPublicDir, 'assets/fonts/woff/inter.woff'), 'fake-woff')
      await writeFile(join(tempPublicDir, 'assets/fonts/woff2/inter.woff2'), 'fake-woff2')
      await writeFile(join(tempPublicDir, 'documents/pdf/guide.pdf'), 'fake-pdf')

      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        },
        {
          publicDir: tempPublicDir,
        }
      )

      // WHEN: examining directory structure
      const files = await readdir(outputDir, { recursive: true, withFileTypes: true })
      const structure = new Map<string, 'file' | 'directory'>()

      for (const file of files) {
        const relativePath = file.parentPath
          ? join(file.parentPath.replace(outputDir, ''), file.name)
          : file.name
        structure.set(relativePath.replace(/^\//, ''), file.isDirectory() ? 'directory' : 'file')
      }

      // THEN: should preserve directory structure
      expect(structure.get('assets')).toBe('directory')
      expect(structure.get('assets/images')).toBe('directory')
      expect(structure.get('assets/images/icons')).toBe('directory')
      expect(structure.get('assets/images/photos')).toBe('directory')
      expect(structure.get('assets/fonts')).toBe('directory')
      expect(structure.get('assets/fonts/woff')).toBe('directory')
      expect(structure.get('assets/fonts/woff2')).toBe('directory')
      expect(structure.get('documents')).toBe('directory')
      expect(structure.get('documents/pdf')).toBe('directory')

      // Verify files are in correct locations
      // THEN: assertion
      expect(structure.get('assets/images/icons/arrow.svg')).toBe('file')
      expect(structure.get('assets/images/photos/hero.jpg')).toBe('file')
      expect(structure.get('assets/fonts/woff/inter.woff')).toBe('file')
      expect(structure.get('assets/fonts/woff2/inter.woff2')).toBe('file')
      expect(structure.get('documents/pdf/guide.pdf')).toBe('file')
    }
  )

  test(
    'CLI-BUILD-ASSETS-003: should handle binary files correctly',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: public directory with binary files
      const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))

      await mkdir(join(tempPublicDir, 'media'), { recursive: true })

      // Create various binary file types
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) // PNG header
      const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0]) // JPEG header
      const gifHeader = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]) // GIF89a header
      const woffHeader = Buffer.from([0x77, 0x4f, 0x46, 0x46]) // WOFF header
      const mp4Header = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]) // MP4 header

      await writeFile(join(tempPublicDir, 'media/image.png'), pngHeader)
      await writeFile(join(tempPublicDir, 'media/photo.jpg'), jpgHeader)
      await writeFile(join(tempPublicDir, 'media/animation.gif'), gifHeader)
      await writeFile(join(tempPublicDir, 'media/font.woff'), woffHeader)
      await writeFile(join(tempPublicDir, 'media/video.mp4'), mp4Header)

      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
          ],
        },
        {
          publicDir: tempPublicDir,
        }
      )

      // WHEN: reading binary files
      const png = await readFile(join(outputDir, 'media/image.png'))
      const jpg = await readFile(join(outputDir, 'media/photo.jpg'))
      const gif = await readFile(join(outputDir, 'media/animation.gif'))
      const woff = await readFile(join(outputDir, 'media/font.woff'))
      const mp4 = await readFile(join(outputDir, 'media/video.mp4'))

      // THEN: should preserve binary content exactly
      expect(Buffer.compare(png, pngHeader)).toBe(0)
      expect(Buffer.compare(jpg, jpgHeader)).toBe(0)
      expect(Buffer.compare(gif, gifHeader)).toBe(0)
      expect(Buffer.compare(woff, woffHeader)).toBe(0)
      expect(Buffer.compare(mp4, mp4Header)).toBe(0)

      // Verify file sizes are preserved
      const pngStat = await stat(join(outputDir, 'media/image.png'))
      // THEN: assertion
      expect(pngStat.size).toBe(pngHeader.length)
    }
  )

  test(
    'CLI-BUILD-ASSETS-004: should update asset references in HTML and CSS',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with asset references in HTML and public assets
      const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-'))

      await mkdir(join(tempPublicDir, 'images'), { recursive: true })
      await mkdir(join(tempPublicDir, 'fonts'), { recursive: true })
      await writeFile(join(tempPublicDir, 'images/logo.svg'), '<svg>logo</svg>')
      await writeFile(join(tempPublicDir, 'images/hero-bg.jpg'), 'fake-jpg')
      await writeFile(join(tempPublicDir, 'fonts/inter.woff2'), 'fake-font')
      await writeFile(join(tempPublicDir, 'favicon.ico'), 'fake-ico')

      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          design: {
            typeScale: {
              families: {
                custom: {
                  family: 'Inter',
                  url: '/fonts/inter.woff2',
                },
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                lang: 'en',
                title: 'Home',
                description: 'Home page',
                favicon: './favicon.ico',
              },
              components: [
                {
                  type: 'container',
                  props: {
                    className: 'hero',
                    style: { backgroundImage: "url('/images/hero-bg.jpg')" },
                  },
                  children: [
                    {
                      type: 'image',
                      props: {
                        src: '/images/logo.svg',
                        alt: 'Logo',
                      },
                    },
                  ],
                },
              ],
            },
            {
              name: 'nested',
              path: '/products/detail',
              meta: {
                lang: 'en',
                title: 'Product',
                description: 'Product detail',
              },
              components: [
                {
                  type: 'image',
                  props: {
                    src: '/images/logo.svg',
                    alt: 'Logo',
                  },
                },
              ],
            },
          ],
        },
        {
          publicDir: tempPublicDir,
        }
      )

      // WHEN: reading generated HTML files
      const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
      const nestedHtml = await readFile(join(outputDir, 'products/detail.html'), 'utf-8')

      // THEN: should update asset references correctly
      // Home page (at root) should have correct paths
      expect(homeHtml).toContain('href="./favicon.ico"')
      expect(homeHtml).toContain('src="/images/logo.svg"')
      expect(homeHtml).toContain('background-image: url(&#x27;/images/hero-bg.jpg&#x27;)')
      expect(homeHtml).toMatch(versionedStylesheetHref())

      // Nested page should have absolute paths
      // THEN: assertion
      expect(nestedHtml).toContain('src="/images/logo.svg"')
      expect(nestedHtml).toMatch(versionedStylesheetHref())

      // Verify assets were actually copied
      const files = await readdir(outputDir, { recursive: true })
      // THEN: assertion
      expect(files).toContain('images/logo.svg')
      expect(files).toContain('images/hero-bg.jpg')
      expect(files).toContain('fonts/inter.woff2')
      expect(files).toContain('favicon.ico')
    }
  )

  test(
    'CLI-BUILD-ASSETS-005: should write every /assets/islands/ file a built page references, so a static host serves the island without a 404',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite, page }) => {
      // GIVEN: the Harbour Bakery site, one page of plain text — the smallest
      // page that still loads the island entry script
      const outputDir = await generateStaticSite({
        name: 'harbour-bakery',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Harbour Bakery', description: 'Sourdough on the quay' },
            components: [{ type: 'text', content: 'Fresh sourdough every morning from 7am' }],
          },
        ],
      })

      // WHEN: a plain static file server serves the build output and a browser opens the page
      // THEN: every referenced /assets/islands/ file exists and is served without a 404
      await expectIslandBundleServedStatically(page, outputDir)

      // AND: the page text renders
      await expect(page.getByText('Fresh sourdough every morning from 7am')).toBeVisible()
    }
  )

  test(
    'CLI-BUILD-ASSETS-006: should write only the island files its pages reach, so a page of plain text carries no chunk of a component it never mounts',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite, page }) => {
      // GIVEN: the Harbour Bakery site, one page of plain text, whose only
      // island is the built-in command palette
      const outputDir = await generateStaticSite({
        name: 'harbour-bakery',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Harbour Bakery', description: 'Sourdough on the quay' },
            components: [{ type: 'text', content: 'Fresh sourdough every morning from 7am' }],
          },
        ],
      })

      // WHEN: the build output's island files are listed and served statically
      // THEN: the palette's chunk is there, no chunk of the record form, the
      // grid, the kanban board or an editor is, and the palette still opens
      await expectOnlyReachableIslandsWritten(page, outputDir)

      // AND: the page text renders
      await expect(page.getByText('Fresh sourdough every morning from 7am')).toBeVisible()
    }
  )

  // ============================================================================
  // Deployment Features (CLI-BUILD-DEPLOY-*)
  // ============================================================================

  test(
    'CLI-BUILD-DEPLOY-001: should generate .nojekyll for GitHub Pages',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app configured for GitHub Pages deployment
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [],
            },
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en', title: 'About', description: 'About page' },
              components: [{ type: 'text', element: 'h1', children: ['About Us'] }],
            },
            {
              name: 'docs',
              path: '/_docs/api', // Underscore path - should be excluded from generation
              meta: { lang: 'en', title: 'API Docs', description: 'API Documentation' },
              components: [{ type: 'text', element: 'h1', children: ['API Documentation'] }],
            },
          ],
        },
        {
          deployment: 'github-pages',
        }
      )

      // WHEN: examining deployment files
      const files = await readdir(outputDir)

      // THEN: should generate .nojekyll file
      expect(files).toContain('.nojekyll')

      // Verify .nojekyll exists and is readable
      // THEN: assertion
      await expectFileExists(join(outputDir, '.nojekyll'))

      // .nojekyll should be empty (standard practice)
      const nojekyllContent = await readFile(join(outputDir, '.nojekyll'), 'utf-8')
      // THEN: assertion
      expect(nojekyllContent).toBe('')

      // Underscore-prefixed pages should NOT be generated
      const allFiles = await readdir(outputDir, { recursive: true })
      // THEN: assertion
      expect(allFiles).not.toContain('_docs')
      expect(allFiles).not.toContain('_docs/api.html')

      // Regular pages should be generated
      // THEN: assertion
      expect(allFiles).toContain('index.html')
      expect(allFiles).toContain('about.html')
    }
  )

  test(
    'CLI-BUILD-DEPLOY-002: should generate sitemap.xml',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with sitemap generation enabled
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                lang: 'en',
                title: 'Home',
                description: 'Home page',
              },
              sitemap: { priority: 1.0, changefreq: 'daily' },
              components: [],
            },
            {
              name: 'about',
              path: '/about',
              meta: {
                lang: 'en',
                title: 'About',
                description: 'About page',
              },
              sitemap: { priority: 0.8, changefreq: 'weekly' },
              components: [],
            },
            {
              name: 'products',
              path: '/products',
              meta: {
                lang: 'en',
                title: 'Products',
                description: 'Products page',
              },
              sitemap: { priority: 0.9, changefreq: 'daily' },
              components: [],
            },
            {
              name: 'contact',
              path: '/contact',
              meta: {
                lang: 'en',
                title: 'Contact',
                description: 'Contact page',
              },
              sitemap: { priority: 0.7, changefreq: 'monthly' },
              components: [],
            },
            {
              name: 'privacy',
              path: '/privacy',
              meta: {
                lang: 'en',
                title: 'Privacy Policy',
                description: 'Privacy policy',
                noindex: true, // Should not be in sitemap
              },
              sitemap: { priority: 0.3, changefreq: 'yearly' },
              components: [],
            },
          ],
        },
        {
          baseUrl: 'https://example.com',
          generateSitemap: true,
        }
      )

      // WHEN: reading sitemap.xml
      const sitemapPath = join(outputDir, 'sitemap.xml')
      // THEN: assertion
      await expectFileExists(sitemapPath)

      const sitemap = await readFile(sitemapPath, 'utf-8')

      // THEN: should generate valid sitemap.xml
      // XML declaration and schema
      expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>')
      expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
      expect(sitemap).toContain('</urlset>')

      // URLs should be included
      // THEN: assertion
      expect(sitemap).toContain('<loc>https://example.com/</loc>')
      expect(sitemap).toContain('<loc>https://example.com/about</loc>')
      expect(sitemap).toContain('<loc>https://example.com/products</loc>')
      expect(sitemap).toContain('<loc>https://example.com/contact</loc>')

      // Privacy page should NOT be in sitemap (noindex)
      // THEN: assertion
      expect(sitemap).not.toContain('<loc>https://example.com/privacy</loc>')

      // Priority values
      // THEN: assertion
      expect(sitemap).toContain('<priority>1.0</priority>') // Home
      expect(sitemap).toContain('<priority>0.8</priority>') // About
      expect(sitemap).toContain('<priority>0.9</priority>') // Products
      expect(sitemap).toContain('<priority>0.7</priority>') // Contact

      // Change frequency values
      // THEN: assertion
      expect(sitemap).toContain('<changefreq>daily</changefreq>')
      expect(sitemap).toContain('<changefreq>weekly</changefreq>')
      expect(sitemap).toContain('<changefreq>monthly</changefreq>')

      // No lastmod: a page declared in config has no modification date the
      // build could know, and a generation date would be false (APP-PAGES-SITEMAP-019)
      // THEN: assertion
      expect(sitemap).not.toContain('<lastmod>')

      // Verify XML structure is valid
      const urlMatches = sitemap.match(/<url>/g)
      const urlCloseMatches = sitemap.match(/<\/url>/g)
      // THEN: assertion
      expect(urlMatches?.length).toBe(4) // 4 pages (excluding privacy)
      expect(urlCloseMatches?.length).toBe(4)
    }
  )

  test(
    'CLI-BUILD-DEPLOY-003: should generate robots.txt',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with robots.txt generation
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [],
            },
            {
              name: 'api-docs',
              path: '/api/docs',
              meta: {
                lang: 'en',
                title: 'API Documentation',
                description: 'API docs',
                robots: 'noindex', // Stays crawlable so the tag can be read
              },
              components: [],
            },
            {
              name: 'private',
              path: '/private',
              meta: {
                lang: 'en',
                title: 'Private Area',
                description: 'Private',
                robots: 'noindex, nofollow', // Stays crawlable so the tag can be read
              },
              components: [],
            },
          ],
        },
        {
          baseUrl: 'https://example.com',
          generateRobotsTxt: true,
          generateSitemap: true,
        }
      )

      // WHEN: reading robots.txt
      const robotsPath = join(outputDir, 'robots.txt')
      // THEN: assertion
      await expectFileExists(robotsPath)

      const robots = await readFile(robotsPath, 'utf-8')

      // THEN: should generate valid robots.txt
      // User agent rules
      expect(robots).toContain('User-agent: *')

      // Allow root by default
      // THEN: assertion
      expect(robots).toContain('Allow: /')

      // noindex pages are NOT disallowed: a crawler refused the fetch could never
      // read their noindex tag (see APP-PAGES-SITEMAP-017)
      // THEN: assertion
      expect(robots).not.toContain('Disallow: /api/docs')
      expect(robots).not.toContain('Disallow: /private')

      // Sitemap reference
      // THEN: assertion
      expect(robots).toContain('Sitemap: https://example.com/sitemap.xml')

      // Optional: crawl delay
      // expect(robots).toContain('Crawl-delay:')

      // Verify structure
      const lines = robots.split('\n').filter((line) => line.trim())
      // THEN: assertion
      expect(lines[0]).toContain('User-agent')

      // Should not have duplicate rules
      const disallowLines = lines.filter((l) => l.startsWith('Disallow:'))
      const uniqueDisallows = new Set(disallowLines)
      // THEN: assertion
      expect(disallowLines).toHaveLength(uniqueDisallows.size)
    }
  )

  test(
    'CLI-BUILD-DEPLOY-004: should handle base path configuration',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with base path for subdirectory deployment
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          design: { colors: { primary: '#3B82F6' } },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home' },
              components: [
                {
                  type: 'container',
                  children: [
                    {
                      type: 'link',
                      props: { href: '/', className: 'home-link' },
                      children: ['Home'],
                    },
                    {
                      type: 'link',
                      props: { href: '/about', className: 'about-link' },
                      children: ['About'],
                    },
                    {
                      type: 'image',
                      props: { src: '/images/logo.png', alt: 'Logo' },
                    },
                    {
                      type: 'link',
                      props: { rel: 'stylesheet', href: '/assets/output.css' },
                    },
                  ],
                },
              ],
            },
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en', title: 'About', description: 'About' },
              components: [
                {
                  type: 'link',
                  props: { href: '/' },
                  children: ['Back to Home'],
                },
              ],
            },
          ],
        },
        {
          baseUrl: 'https://example.com/myapp',
          basePath: '/myapp',
          deployment: 'generic', // Can be deployed to any subdirectory
          generateSitemap: true, // the sitemap is opt-in; request it so its URLs are checked
        }
      )

      // WHEN: reading generated HTML
      const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
      const aboutHtml = await readFile(join(outputDir, 'about.html'), 'utf-8')

      // THEN: should update all paths with base path
      // Links should be prefixed with base path
      expect(homeHtml).toContain('href="/myapp/"')
      expect(homeHtml).toContain('href="/myapp/about"')
      expect(aboutHtml).toContain('href="/myapp/"')

      // Asset paths should be prefixed
      // THEN: assertion
      expect(homeHtml).toContain('src="/myapp/images/logo.png"')
      expect(homeHtml).toMatch(versionedStylesheetHref('/myapp'))

      // Both pages should reference CSS with base path
      // THEN: assertion
      expect(aboutHtml).toMatch(versionedStylesheetHref('/myapp'))

      // Meta tags should use full URLs with base path
      // THEN: assertion
      expect(homeHtml).toContain('<link rel="canonical" href="https://example.com/myapp/">')
      expect(aboutHtml).toContain('<link rel="canonical" href="https://example.com/myapp/about">')

      // THEN: the sitemap lists every page under the sub-path
      const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')
      expect(sitemap).toContain('<loc>https://example.com/myapp/</loc>')
      expect(sitemap).toContain('<loc>https://example.com/myapp/about</loc>')
    }
  )

  test(
    'CLI-BUILD-DEPLOY-005: should generate CNAME for custom domains',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app configured for GitHub Pages with custom domain
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [],
            },
          ],
        },
        {
          deployment: 'github-pages',
          baseUrl: 'https://sovrium.com',
        }
      )

      // WHEN: examining deployment files
      const files = await readdir(outputDir)

      // THEN: should generate CNAME file
      expect(files).toContain('CNAME')

      // Verify CNAME exists and is readable
      // THEN: assertion
      await expectFileExists(join(outputDir, 'CNAME'))

      // CNAME should contain only the domain (no protocol, no path)
      const cnameContent = await readFile(join(outputDir, 'CNAME'), 'utf-8')
      // THEN: assertion
      expect(cnameContent).toBe('sovrium.com')

      // Should also have .nojekyll (both files needed)
      // THEN: assertion
      expect(files).toContain('.nojekyll')
    }
  )

  test(
    'CLI-BUILD-DEPLOY-006: should NOT generate CNAME for github.io URLs',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app configured for GitHub Pages with github.io URL
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [],
            },
          ],
        },
        {
          deployment: 'github-pages',
          baseUrl: 'https://username.github.io/repo',
        }
      )

      // WHEN: examining deployment files
      const files = await readdir(outputDir)

      // THEN: should NOT generate CNAME for github.io domain
      expect(files).not.toContain('CNAME')

      // But should still have .nojekyll
      // THEN: assertion
      expect(files).toContain('.nojekyll')
    }
  )

  test(
    'CLI-BUILD-DEPLOY-007: should publish canonical and sitemap URLs under the base path when the base URL names only the host',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a site deployed under /docs on a host whose base URL carries no path
      const outputDir = await generateStaticSite(
        {
          name: 'handbook',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Handbook', description: 'Team handbook' },
              components: [],
            },
            {
              name: 'onboarding',
              path: '/onboarding',
              meta: { lang: 'en', title: 'Onboarding', description: 'First week' },
              components: [],
            },
          ],
        },
        {
          baseUrl: 'https://acme.example',
          basePath: '/docs',
          deployment: 'generic',
          generateSitemap: true,
        }
      )

      // WHEN: reading the built pages and the sitemap
      const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
      const onboardingHtml = await readFile(join(outputDir, 'onboarding.html'), 'utf-8')
      const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')

      // THEN: every canonical link carries the base path, exactly once
      expect(homeHtml).toContain('<link rel="canonical" href="https://acme.example/docs/">')
      expect(onboardingHtml).toContain(
        '<link rel="canonical" href="https://acme.example/docs/onboarding">'
      )

      // THEN: every sitemap address carries the base path, and none sits at the bare host
      expect(sitemap).toContain('<loc>https://acme.example/docs/</loc>')
      expect(sitemap).toContain('<loc>https://acme.example/docs/onboarding</loc>')
      expect(sitemap).not.toContain('<loc>https://acme.example/</loc>')
      expect(sitemap).not.toContain('<loc>https://acme.example/onboarding</loc>')
      expect(sitemap).not.toContain('/docs/docs')
    }
  )

  test(
    'CLI-BUILD-DEPLOY-008: under a base path, every reference to the form runtime carries that path, a form in a dialog included, and the runtime file is written where it points',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a site exported under /sub with a contact form on its home page
      // and a newsletter form inside a dialog on a second page. A dialog's body
      // travels to the browser inside the dialog island's props, so the form
      // runtime's <script src> there is JSON-escaped (`src=\"/assets/…\"`) and
      // not the plain `src="/assets/…"` the HTML rewriter matches.
      const outputDir = await generateStaticSite(
        {
          name: 'atelier-brunet',
          forms: [
            shortEmailForm(1, 'contact-us', 'Contact', 'Your email'),
            shortEmailForm(2, 'newsletter', 'Newsletter', 'Email for the newsletter'),
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Atelier Brunet', description: 'Furniture workshop' },
              components: [{ type: 'form', formRef: 'contact-us' }],
            },
            {
              name: 'journal',
              path: '/journal',
              meta: { lang: 'en', title: 'Journal', description: 'Workshop journal' },
              components: [
                {
                  type: 'button',
                  props: {
                    id: 'open-newsletter',
                    label: 'Subscribe',
                    interactions: { click: { modal: 'newsletter-dialog' } },
                  },
                },
                {
                  type: 'dialog',
                  props: { id: 'newsletter-dialog', title: 'Newsletter' },
                  children: [{ type: 'form', formRef: 'newsletter' }],
                },
              ],
            },
          ],
        },
        {
          baseUrl: 'https://example.com/sub',
          basePath: '/sub',
          deployment: 'generic',
        }
      )

      // WHEN: reading both exported pages
      const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
      const journalHtml = await readFile(join(outputDir, 'journal.html'), 'utf-8')

      const homeRefs = formRuntimeReferences(homeHtml)
      const journalRefs = formRuntimeReferences(journalHtml)

      // THEN (control): the page-level form names the runtime under /sub
      expect(homeRefs.length, 'runtime references on the home page').toBeGreaterThan(0)
      expect(homeRefs.map((ref) => ref.path)).toEqual(homeRefs.map(() => '/sub'))

      // THEN: the dialog's form, carried in the island props, names it under /sub too
      expect(journalHtml).toContain('data-island-props')
      expect(journalRefs.length, 'runtime references on the journal page').toBeGreaterThan(0)
      expect(
        journalRefs.map((ref) => ref.path),
        'the path in front of /assets/form-runtime-….js in the dialog form'
      ).toEqual(journalRefs.map(() => '/sub'))
      expect(journalHtml).not.toMatch(/src=\\"\/assets\/form-runtime-/)

      // THEN: the file every reference names is written in the export, at
      // assets/ of the site root (which a host serves under /sub/assets/)
      const files = new Set([...homeRefs, ...journalRefs].map((ref) => ref.file))
      expect(files.size).toBe(1)
      for (const file of files) await expectFileExists(join(outputDir, 'assets', file))
    }
  )

  // ============================================================================
  // Multi-Language Support (CLI-BUILD-I18N-*)
  // ============================================================================

  test(
    'CLI-BUILD-I18N-001: should generate language directories',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with multiple languages configured
      const outputDir = await generateStaticSite({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', label: 'English', locale: 'en-US' },
            { code: 'fr', label: 'Français', locale: 'fr-FR' },
            { code: 'es', label: 'Español', locale: 'es-ES' },
          ],
          translations: {
            en: {
              'welcome.title': 'Welcome',
              'welcome.description': 'Welcome to our site',
              'about.title': 'About Us',
              'about.description': 'Learn more about us',
            },
            fr: {
              'welcome.title': 'Bienvenue',
              'welcome.description': 'Bienvenue sur notre site',
              'about.title': 'À propos',
              'about.description': 'En savoir plus sur nous',
            },
            es: {
              'welcome.title': 'Bienvenido',
              'welcome.description': 'Bienvenido a nuestro sitio',
              'about.title': 'Acerca de',
              'about.description': 'Aprende más sobre nosotros',
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: {
              title: '$t:welcome.title',
              description: '$t:welcome.description',
            },
            components: [
              { type: 'text', element: 'h1', children: ['$t:welcome.title'] },
              { type: 'text', element: 'p', children: ['$t:welcome.description'] },
            ],
          },
          {
            name: 'about',
            path: '/about',
            meta: {
              title: '$t:about.title',
              description: '$t:about.description',
            },
            components: [
              { type: 'text', element: 'h1', children: ['$t:about.title'] },
              { type: 'text', element: 'p', children: ['$t:about.description'] },
            ],
          },
        ],
      })

      // WHEN: examining generated directory structure
      const files = await readdir(outputDir, { recursive: true, withFileTypes: true })
      const dirs = files
        .filter((f) => f.isDirectory())
        .map((f) => (f.parentPath ? join(f.parentPath.replace(outputDir, ''), f.name) : f.name))
        .map((p) => p.replace(/^\//, ''))

      // THEN: should generate language directories
      expect(dirs).toContain('en')
      expect(dirs).toContain('fr')
      expect(dirs).toContain('es')

      // Verify each language has the same page structure
      const enFiles = await readdir(join(outputDir, 'en'), { recursive: true })
      const frFiles = await readdir(join(outputDir, 'fr'), { recursive: true })
      const esFiles = await readdir(join(outputDir, 'es'), { recursive: true })

      // THEN: assertion
      expect(enFiles).toContain('index.html')
      expect(enFiles).toContain('about.html')
      expect(frFiles).toContain('index.html')
      expect(frFiles).toContain('about.html')
      expect(esFiles).toContain('index.html')
      expect(esFiles).toContain('about.html')

      // Should also generate root redirect or default language
      const rootFiles = await readdir(outputDir, { withFileTypes: true })
      const rootHtmlFiles = rootFiles
        .filter((f) => f.isFile() && f.name.endsWith('.html'))
        .map((f) => f.name)

      // THEN: assertion
      expect(rootHtmlFiles).toContain('index.html') // Root redirect or default language
    }
  )

  test(
    'CLI-BUILD-I18N-002: should create language-specific HTML files',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with translations
      const outputDir = await generateStaticSite({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', label: 'English', locale: 'en-US' },
            { code: 'fr', label: 'Français', locale: 'fr-FR' },
          ],
          translations: {
            en: {
              'home.title': 'Home',
              'home.heading': 'Welcome to Our Site',
              'home.content': 'This is the English version',
            },
            fr: {
              'home.title': 'Accueil',
              'home.heading': 'Bienvenue sur Notre Site',
              'home.content': 'Ceci est la version française',
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: {
              title: '$t:home.title',
              description: '$t:home.content',
            },
            components: [
              {
                type: 'container',
                element: 'main',
                props: { className: 'container' },
                children: [
                  { type: 'text', element: 'h1', children: ['$t:home.heading'] },
                  { type: 'text', element: 'p', children: ['$t:home.content'] },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: reading language-specific HTML files
      const enHtml = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
      const frHtml = await readFile(join(outputDir, 'fr/index.html'), 'utf-8')

      // THEN: should create language-specific HTML files
      // English version
      expect(enHtml).toContain('<!DOCTYPE html>')
      expect(enHtml).toContain('lang="en-US"')
      expect(enHtml).toContain('<title>Home</title>')
      expect(enHtml).toContain('content="This is the English version"')
      expect(enHtml).toContain('Welcome to Our Site')
      expect(enHtml).toContain('This is the English version')

      // French version
      // THEN: assertion
      expect(frHtml).toContain('<!DOCTYPE html>')
      expect(frHtml).toContain('lang="fr-FR"')
      expect(frHtml).toContain('<title>Accueil</title>')
      expect(frHtml).toContain('content="Ceci est la version française"')
      expect(frHtml).toContain('Bienvenue sur Notre Site')
      expect(frHtml).toContain('Ceci est la version française')

      // Default language at root
      const rootHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
      // THEN: assertion
      expect(rootHtml).toContain('Welcome to Our Site') // Default to English
    }
  )

  test(
    'CLI-BUILD-I18N-003: should generate hreflang links in HTML head',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with multiple languages and baseUrl
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', label: 'English', locale: 'en-US' },
              { code: 'fr', label: 'Français', locale: 'fr-FR' },
              { code: 'de', label: 'Deutsch', locale: 'de-DE' },
            ],
            translations: {
              en: { title: 'Home' },
              fr: { title: 'Accueil' },
              de: { title: 'Startseite' },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                title: '$t:title',
              },
              components: [],
            },
            {
              name: 'about',
              path: '/about',
              meta: {
                title: 'About',
              },
              components: [],
            },
          ],
        },
        { baseUrl: 'https://example.com' }
      )

      // WHEN: reading HTML files
      const enHome = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
      const frHome = await readFile(join(outputDir, 'fr/index.html'), 'utf-8')
      const deHome = await readFile(join(outputDir, 'de/index.html'), 'utf-8')
      const enAbout = await readFile(join(outputDir, 'en/about.html'), 'utf-8')

      // THEN: should generate hreflang links
      // English home page should have links to other language versions (using full locales)
      expect(enHome).toContain('hreflang="en-US"')
      expect(enHome).toContain('href="https://example.com/en/"')
      expect(enHome).toContain('hreflang="fr-FR"')
      expect(enHome).toContain('href="https://example.com/fr/"')
      expect(enHome).toContain('hreflang="de-DE"')
      expect(enHome).toContain('href="https://example.com/de/"')
      expect(enHome).toContain('hreflang="x-default"')

      // French home page should have the same links
      // THEN: assertion
      expect(frHome).toContain('hreflang="en-US"')
      expect(frHome).toContain('hreflang="fr-FR"')
      expect(frHome).toContain('hreflang="de-DE"')

      // German home page
      // THEN: assertion
      expect(deHome).toContain('hreflang="en-US"')
      expect(deHome).toContain('hreflang="fr-FR"')
      expect(deHome).toContain('hreflang="de-DE"')

      // About page should have correct hreflang links.
      //
      // NO TRAILING SLASH on a non-root alternate (DEC-079). In server mode
      // `/en/about/` 301s to `/en/about` and Google discards a redirecting
      // alternate, and in static mode the build emits `en/about.html` — never an
      // `en/about/` directory — so the slashed form is never the served URL either.
      // The language ROOT keeps its slash (`href="/en/"` above).
      // THEN: assertion
      expect(enAbout).toContain('hreflang="en-US"')
      expect(enAbout).toContain('href="https://example.com/en/about"')
      expect(enAbout).toContain('hreflang="fr-FR"')
      expect(enAbout).toContain('href="https://example.com/fr/about"')
      expect(enAbout).toContain('hreflang="de-DE"')
      expect(enAbout).toContain('href="https://example.com/de/about"')

      // Note: Canonical URLs would require baseUrl configuration (not tested here)
    }
  )

  test(
    'CLI-BUILD-I18N-004: should create language switcher links',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with language switcher component
      const outputDir = await generateStaticSite(
        {
          name: 'test-app',
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { style: 'dropdown' },
            },
          ],
          languages: {
            default: 'en',
            supported: [
              { code: 'en', label: 'English', locale: 'en-US' },
              { code: 'fr', label: 'Français', locale: 'fr-FR' },
              { code: 'es', label: 'Español', locale: 'es-ES' },
            ],
            translations: {
              en: {
                'nav.home': 'Home',
                'nav.about': 'About',
                'lang.switch': 'Language',
                'lang.en': 'English',
                'lang.fr': 'Français',
                'lang.es': 'Español',
              },
              fr: {
                'nav.home': 'Accueil',
                'nav.about': 'À propos',
                'lang.switch': 'Langue',
                'lang.en': 'English',
                'lang.fr': 'Français',
                'lang.es': 'Español',
              },
              es: {
                'nav.home': 'Inicio',
                'nav.about': 'Acerca de',
                'lang.switch': 'Idioma',
                'lang.en': 'English',
                'lang.fr': 'Français',
                'lang.es': 'Español',
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: '$t:nav.home' },
              components: [
                {
                  type: 'navigation-menu',
                  navItems: [
                    { label: '$t:nav.home', href: '/' },
                    { label: '$t:nav.about', href: '/about' },
                  ],
                },
                { component: 'language-switcher' },
              ],
            },
            {
              name: 'about',
              path: '/about',
              meta: { title: '$t:nav.about' },
              components: [{ component: 'language-switcher' }],
            },
          ],
        },
        { baseUrl: 'https://example.com' }
      )

      // WHEN: reading HTML files
      const enHome = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
      const frHome = await readFile(join(outputDir, 'fr/index.html'), 'utf-8')
      const esAbout = await readFile(join(outputDir, 'es/about.html'), 'utf-8')

      // THEN: language switcher component should be rendered on all pages
      expect(enHome).toContain('data-testid="language-switcher"')
      expect(frHome).toContain('data-testid="language-switcher"')
      expect(esAbout).toContain('data-testid="language-switcher"')

      // THEN: supported languages JSON should be embedded for client-side rendering
      expect(enHome).toContain('"code":"en"')
      expect(enHome).toContain('"code":"fr"')
      expect(enHome).toContain('"code":"es"')

      // THEN: each language's page carries ITS OWN resolved strings.
      //
      // Deliberately asserts rendered text, not payload. The full translations
      // dictionary is not serialized into the switcher config or the window global,
      // because the client switcher only reads the language list. `$t:` keys are
      // resolved server-side per language, so what a reader actually sees is the
      // contract worth pinning.
      expect(enHome).toContain('Home') // $t:nav.home in English
      expect(frHome).toContain('Accueil') // $t:nav.home in French
      expect(esAbout).toContain('Acerca de') // $t:nav.about in Spanish

      // THEN: hreflang links provide language alternate URLs
      expect(enHome).toContain('href="https://example.com/en/"')
      expect(enHome).toContain('href="https://example.com/fr/"')
      expect(enHome).toContain('href="https://example.com/es/"')

      expect(esAbout).toContain('href="https://example.com/en/about"')
      expect(esAbout).toContain('href="https://example.com/fr/about"')
      expect(esAbout).toContain('href="https://example.com/es/about"')

      // THEN: navigation text is translated
      expect(enHome).toContain('Home')
      expect(enHome).toContain('About')
      expect(frHome).toContain('Accueil')
      expect(frHome).toContain('À propos')
      expect(esAbout).toContain('Inicio')
      expect(esAbout).toContain('Acerca de')
    }
  )

  // ----------------------------------------------------------------------------
  // A page that carries its own language (CLI-BUILD-I18N-005..010)
  //
  // A page whose path already names a language (`/fr/pricing`) is written once,
  // at the address the sitemap, the alternates and the server all give it, never
  // once per language pass at a doubled address (`en/fr/pricing.html`). Each
  // criterion builds BILINGUAL_PAGES_APP and reads one consequence of where a
  // page is written.
  // ----------------------------------------------------------------------------

  test(
    'CLI-BUILD-I18N-005: should write each per-language page once, at its own address and in its own language',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: twin pages declared at /en/pricing and /fr/pricing
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: a static host looks up each twin's address
      const english = await readFile(join(outputDir, 'en/pricing.html'), 'utf-8')
      const french = await readFile(join(outputDir, 'fr/pricing.html'), 'utf-8')

      // THEN: each address holds its own page, composed in its own language —
      // not the French page in an English document, nor the other way round
      expect(builtDocumentLang(english)).toBe('en-US')
      expect(builtHeading(english)).toBe('Pricing')
      expect(builtDocumentLang(french)).toBe('fr-FR')
      expect(builtHeading(french)).toBe('Tarifs')

      // AND: each twin is written exactly once in the whole output
      const files = await listBuiltHtml(outputDir)
      expect(files.filter((file) => file.endsWith('/pricing.html'))).toEqual([
        'en/pricing.html',
        'fr/pricing.html',
      ])
    }
  )

  test(
    'CLI-BUILD-I18N-006: should write no file under two language segments',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a bilingual app mixing language-agnostic and per-language pages
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: the build's output is listed
      const files = await listBuiltHtml(outputDir)

      // THEN: the listing is a real one — both language directories were
      // written — so the absence below is not read off an empty build
      expect(files).toContain('en/index.html')
      expect(files).toContain('fr/index.html')

      // AND: no path nests one language directory inside another
      // (`en/fr/pricing.html`, `fr/fr/manifeste.html`): no address the app
      // declares maps to one, so a static host would only ever serve it as a
      // duplicate at an address nobody links to
      expect(files.filter((file) => /^(en|fr)\/(en|fr)\//.test(file))).toEqual([])
    }
  )

  test(
    'CLI-BUILD-I18N-007: should still write a language-agnostic page once per supported language',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: an /about page whose path names no language, its heading a
      // translation key
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: the build's output is listed and each copy is read
      const files = await listBuiltHtml(outputDir)
      const english = await readFile(join(outputDir, 'en/about.html'), 'utf-8')
      const french = await readFile(join(outputDir, 'fr/about.html'), 'utf-8')

      // THEN: it is written once per supported language, as the server serves it at
      // /en/about and /fr/about
      expect(files.filter((file) => file.endsWith('about.html'))).toEqual([
        'en/about.html',
        'fr/about.html',
      ])

      // AND: each copy is composed in its directory's language
      expect(builtDocumentLang(english)).toBe('en-US')
      expect(builtHeading(english)).toBe('About the cooperative')
      expect(builtDocumentLang(french)).toBe('fr-FR')
      expect(builtHeading(french)).toBe('À propos de la coopérative')
    }
  )

  test(
    'CLI-BUILD-I18N-008: should write a per-language page with no twin only under its own language',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a French legal notice at /fr/mentions-legales, with no English page
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: the build's output is listed
      const files = await listBuiltHtml(outputDir)

      // THEN: the notice is written once, at its own address
      expect(files.filter((file) => file.endsWith('mentions-legales.html'))).toEqual([
        'fr/mentions-legales.html',
      ])

      // AND: it is the French document — no English pass composed a copy of it
      const notice = await readFile(join(outputDir, 'fr/mentions-legales.html'), 'utf-8')
      expect(builtDocumentLang(notice)).toBe('fr-FR')
      expect(builtHeading(notice)).toBe('Mentions légales')
    }
  )

  test(
    'CLI-BUILD-I18N-009: should write a file for every address the sitemap and the alternates name',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the bilingual app built for its public origin
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: every address the build PUBLISHES is collected — each sitemap
      // <loc>, and each rel="alternate" href of every written document
      const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')
      const sitemapAddresses = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
        (match) => match[1]!
      )
      const files = await listBuiltHtml(outputDir)
      const documents = await Promise.all(
        files.map((file) => readFile(join(outputDir, file), 'utf-8'))
      )
      const alternateAddresses = documents.flatMap((html) =>
        [...html.matchAll(/<link\s+rel="alternate"[^>]*?\shref="([^"]+)"/g)].map(
          (match) => match[1]!
        )
      )

      // THEN: the collection is the real one — the sitemap lists the
      // per-language pages and the twins carry alternates — so "every address
      // exists" below is not read off an empty list. Compared by path: which
      // origin the sitemap prefixes is not this criterion's subject.
      expect(sitemapAddresses.map(addressPath)).toContain('/fr/pricing')
      expect(sitemapAddresses.map(addressPath)).toContain('/fr/mentions-legales')
      expect(sitemapAddresses.map(addressPath)).toContain('/en/about')
      expect(alternateAddresses.map(addressPath)).toContain('/en/pricing')

      // AND: every one of them is a file a static host can serve — the build
      // links no address it did not write
      const published = [...new Set([...sitemapAddresses, ...alternateAddresses])]
      const missing = published.filter((address) => !files.includes(fileForAddress(address)))
      expect(missing).toEqual([])
    }
  )

  test(
    'CLI-BUILD-I18N-010: should write a page with a translated slug at each language’s own slug',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a manifesto declared as { en: '/manifesto', fr: '/manifeste' },
      // which the server serves at /en/manifesto and /fr/manifeste
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: a static host looks up each language's address
      const english = await readFile(join(outputDir, 'en/manifesto.html'), 'utf-8')
      const french = await readFile(join(outputDir, 'fr/manifeste.html'), 'utf-8')

      // THEN: each slug holds the manifesto in its own language
      expect(builtDocumentLang(english)).toBe('en-US')
      expect(builtHeading(english)).toBe('Our manifesto')
      expect(builtDocumentLang(french)).toBe('fr-FR')
      expect(builtHeading(french)).toBe('Notre manifeste')

      // AND: neither language is written under the other's slug — the English
      // manifesto is never at fr/manifesto.html, the French one never at
      // en/manifeste.html — and nothing else in the output carries either slug
      const files = await listBuiltHtml(outputDir)
      expect(files.filter((file) => /manifest[oe]\.html$/.test(file))).toEqual([
        'en/manifesto.html',
        'fr/manifeste.html',
      ])
    }
  )

  // The built sitemap's origin and addresses (CLI-BUILD-I18N-011..013)
  //
  // With SOVRIUM_GENERATE_SITEMAP unset, the build writes the /sitemap.xml it
  // crawls from its own server — whose origin is the RUNTIME `BASE_URL`, or else
  // the request's, which during a build is `http://localhost`. Canonicals,
  // alternates and the sitemap are all rewritten to SOVRIUM_BASE_URL afterwards.
  // With SOVRIUM_GENERATE_SITEMAP=true and no SOVRIUM_LANGUAGES, the generated
  // sitemap of a multi-language app takes its languages from the config, so it
  // lists only addresses the build writes as files.
  // ----------------------------------------------------------------------------

  test(
    'CLI-BUILD-I18N-011: should list every address of a one-language app’s crawled sitemap at the SOVRIUM_BASE_URL origin',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a one-language bakery site built with SOVRIUM_BASE_URL alone —
      // no BASE_URL, no SOVRIUM_GENERATE_SITEMAP — so its sitemap is the one
      // the build crawls from its own server
      const outputDir = await generateStaticSite(BAKERY_PAGES_APP, { baseUrl: BAKERY_ORIGIN })

      // WHEN: a crawler reads the built sitemap
      const locations = sitemapLocations(await readFile(join(outputDir, 'sitemap.xml'), 'utf-8'))

      // THEN: it lists the site's pages — the checks below are not read off an
      // empty sitemap
      expect(locations.map(addressPath)).toEqual(
        expect.arrayContaining(['/', '/menu', '/opening-hours'])
      )

      // AND: every address sits at the origin the site is published at, and
      // none at the build's own localhost server
      expect(locations.filter((address) => !address.startsWith(`${BAKERY_ORIGIN}/`))).toEqual([])
      expect(locations.filter((address) => address.includes('localhost'))).toEqual([])
    }
  )

  test(
    'CLI-BUILD-I18N-012: should list every address of a multi-language app’s crawled sitemap at the SOVRIUM_BASE_URL origin',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the bilingual app built with SOVRIUM_BASE_URL alone, so its
      // sitemap is the crawled one
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })

      // WHEN: a crawler reads the built sitemap
      const locations = sitemapLocations(await readFile(join(outputDir, 'sitemap.xml'), 'utf-8'))

      // THEN: it lists both languages' pages — not an empty sitemap
      expect(locations.map(addressPath)).toEqual(
        expect.arrayContaining(['/en/about', '/fr/about', '/fr/pricing'])
      )

      // AND: every address sits at the public origin, as the canonicals and
      // alternates of the same build already do, and none at localhost
      expect(locations.filter((address) => !address.startsWith(`${BILINGUAL_ORIGIN}/`))).toEqual([])
      expect(locations.filter((address) => address.includes('localhost'))).toEqual([])
    }
  )

  test(
    'CLI-BUILD-I18N-013: should list a multi-language app’s pages at their per-language addresses in a generated sitemap without SOVRIUM_LANGUAGES',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the bilingual app built with SOVRIUM_GENERATE_SITEMAP=true and
      // no SOVRIUM_LANGUAGES — its languages come from app.languages.supported
      const outputDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
        generateSitemap: true,
      })

      // WHEN: the generated sitemap and the written files are collected
      const locations = sitemapLocations(await readFile(join(outputDir, 'sitemap.xml'), 'utf-8'))
      const files = await listBuiltHtml(outputDir)

      // THEN: a language-agnostic page is listed once per supported language,
      // at the address the build writes it — /en/about and /fr/about, never a
      // bare /about
      const paths = locations.map(addressPath)
      expect(paths).toEqual(
        expect.arrayContaining(['/en/about', '/fr/about', '/en/manifesto', '/fr/manifeste'])
      )
      expect(paths).not.toContain('/about')

      // AND: every listed address is a file a static host can serve — the
      // generated sitemap names no address the build did not write
      expect(locations.filter((address) => !files.includes(fileForAddress(address)))).toEqual([])
    }
  )

  test(
    'CLI-BUILD-I18N-014: choosing a language on a built site’s root page navigates to that language’s built page and its rendered Markdown',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite, page }) => {
      // GIVEN: a bilingual app whose home page holds a Markdown translation,
      //        built and served by a host that runs no Sovrium code
      const outputDir = await generateStaticSite({
        name: 'static-handbook',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', label: 'English', locale: 'en-US' },
            { code: 'fr', label: 'Français', locale: 'fr-FR' },
          ],
          translations: {
            en: {
              'welcome.note': 'On your first day.\n\n- Collect your badge\n- Sign the register',
            },
            fr: {
              'welcome.note': 'Votre premier jour.\n\n- Retirez votre badge\n- Signez le registre',
            },
          },
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Handbook', description: 'The staff handbook' },
            components: [
              { component: 'language-switcher' },
              {
                type: 'text',
                content: '$t:welcome.note',
                props: { id: 'note', format: 'markdown' },
              },
            ],
          },
        ],
      })
      const { url, server } = await serveBuildOutput(outputDir)
      try {
        await page.goto(url)
        await expect(page.locator('#note li')).toHaveText([
          'Collect your badge',
          'Sign the register',
        ])

        // WHEN: the reader chooses Français
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()

        // THEN: no server is there to recompose the page, so the reader lands on
        //       the French file the build wrote, and reads the French list
        await expect(page).toHaveURL(/\/fr\/$/)
        await expect(page.locator('#note li')).toHaveText([
          'Retirez votre badge',
          'Signez le registre',
        ])
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    }
  )

  // ============================================================================
  // Production Asset Pre-compilation (CLI-BUILD-PRECOMPILE-*)
  // ============================================================================

  test(
    'CLI-BUILD-PRECOMPILE-001: should write pre-compiled CSS to output.css inside the data directory',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: app with theme, built by the fixture — which, like every other
      // CLI fixture, gives the build a private data directory
      // (`SOVRIUM_DATA_DIR=<tempDir>/.sovrium`, beside the `dist/` it returns)
      const outputDir = await generateStaticSite({
        name: 'precompile-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
        design: { colors: { primary: '#3B82F6' } },
      })

      // WHEN: build completes
      // THEN: output.css sits in THAT data directory — `.sovrium/output.css`
      // only because `.sovrium/` is the default data directory — with CSS
      // content, its first line the stamp that records which engine and
      // design built it. The file belongs with the database and the key:
      // moving the data directory moves it too, for `build` and `start` alike
      // (`runtime-modes.spec.ts`, CLI-START-PRODUCTION-013).
      const precompiledPath = join(dirname(outputDir), '.sovrium', 'output.css')
      // `access` resolves with `null` under Bun and `undefined` under Node, so
      // existence is read as a boolean, the way `expectFileExists` reads it.
      await expect(
        access(precompiledPath).then(
          () => true,
          () => false
        ),
        `no pre-compiled stylesheet in the build's data directory at ${precompiledPath}`
      ).resolves.toBe(true)
      const css = await readFile(precompiledPath, 'utf-8')
      expect(css.length).toBeGreaterThan(0)
      expect(css).toContain('tailwind')
      expect(
        css.split('\n')[0],
        `the pre-compiled file's first line is not a stamp:\n${css.slice(0, 200)}`
      ).toMatch(PRECOMPILED_STAMP_LINE)
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-002: pre-compiled CSS should match runtime compilation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: app with theme — use isolated paths to avoid parallel test interference
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-precompile-match-'))
      const outputDir = join(tempDir, 'dist')
      const precompiledPath = join(tempDir, 'precompiled.css')

      const appSchema = {
        name: 'precompile-match-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
        design: { colors: { primary: '#FF5733' } },
      }

      try {
        // WHEN: running build with isolated CSS path
        await new Promise<void>((resolve, reject) => {
          const proc = spawn(...sovriumArgv(['build']), {
            env: {
              ...process.env,
              APP_SCHEMA: JSON.stringify(appSchema),
              SOVRIUM_OUTPUT_DIR: outputDir,
              SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
              SOVRIUM_CSS_FILE: precompiledPath,
            },
            stdio: 'pipe',
          })
          proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Exit ${code}`))))
          proc.on('error', reject)
        })

        // WHEN: comparing pre-compiled CSS with static build CSS
        const precompiledCSS = await readFile(precompiledPath, 'utf-8')
        const staticCSS = await readFile(join(outputDir, 'assets', 'output.css'), 'utf-8')

        // THEN: both should contain the same CSS content (the stamp line, if the
        // pre-compiled file carries one, is for the server and is not compared)
        expect(stylesheetBody(precompiledCSS)).toBe(stylesheetBody(staticCSS))
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-003: should auto-create .sovrium/ directory',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the data directory the fixture hands the build
      // (`SOVRIUM_DATA_DIR=<tempDir>/.sovrium`, beside `dist/`) is a path
      // nothing has created yet — the fixture mints the name, not the directory

      // WHEN: running build
      const outputDir = await generateStaticSite({
        name: 'precompile-mkdir-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
      })

      // THEN: the build created that directory on its way to writing
      // `.sovrium/output.css` inside it (PRECOMPILE-001 pins the location)
      await expectFileExists(join(dirname(outputDir), '.sovrium', 'output.css'))
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-004: SOVRIUM_CSS_FILE env var should override default path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: custom CSS file path via env var
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-custom-css-'))
      const customPath = join(tempDir, 'custom.css')

      const appSchema = {
        name: 'custom-path-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
      }

      // WHEN: running build with SOVRIUM_CSS_FILE set
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(...sovriumArgv(['build']), {
          env: {
            ...process.env,
            APP_SCHEMA: JSON.stringify(appSchema),
            SOVRIUM_OUTPUT_DIR: join(tempDir, 'dist'),
            SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
            SOVRIUM_CSS_FILE: customPath,
          },
          stdio: 'pipe',
        })
        proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Exit ${code}`))))
        proc.on('error', reject)
      })

      // THEN: CSS should be written to the custom path
      const css = await readFile(customPath, 'utf-8')
      expect(css.length).toBeGreaterThan(0)

      // Cleanup
      await rm(tempDir, { recursive: true, force: true })
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-005: build should log the pre-compiled CSS path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a minimal app
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-log-'))
      const appSchema = {
        name: 'log-test',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
        ],
      }

      // WHEN: running build and capturing output
      const output = await new Promise<string>((resolve, reject) => {
        const buf: string[] = []
        const proc = spawn(...sovriumArgv(['build']), {
          env: {
            ...process.env,
            APP_SCHEMA: JSON.stringify(appSchema),
            SOVRIUM_OUTPUT_DIR: join(tempDir, 'dist'),
            SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
          },
          stdio: 'pipe',
        })
        proc.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
        proc.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
        proc.on('exit', (code) =>
          code === 0 ? resolve(buf.join('')) : reject(new Error(`Exit ${code}: ${buf.join('')}`))
        )
        proc.on('error', reject)
      })

      // THEN: output should mention the pre-compiled CSS path
      expect(output).toContain('Pre-compiled CSS written to')

      // Cleanup
      await rm(tempDir, { recursive: true, force: true })
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-006: subsequent builds should overwrite existing file',
    { tag: ['@spec', '@domain:cli'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a first build has already created `.sovrium/output.css` in ONE
      // data directory, shared by both builds the way two builds of one
      // deployment share it (the fixture otherwise mints a fresh one per build)
      const dataDir = join(await mkdtemp(join(tmpdir(), 'sovrium-precompile-006-')), '.sovrium')
      const previousDataDir = process.env.SOVRIUM_DATA_DIR
      process.env.SOVRIUM_DATA_DIR = dataDir
      try {
        await generateStaticSite({
          name: 'overwrite-test-1',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [],
            },
          ],
          design: { colors: { primary: '#FF0000' } },
        })

        const firstCSS = await readFile(join(dataDir, 'output.css'), 'utf-8')

        // WHEN: running a second build with a different theme
        await generateStaticSite({
          name: 'overwrite-test-2',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [],
            },
          ],
          design: { colors: { primary: '#0000FF' } },
        })

        const secondCSS = await readFile(join(dataDir, 'output.css'), 'utf-8')

        // THEN: the file should have been overwritten with new content
        expect(secondCSS).not.toBe(firstCSS)
        expect(secondCSS.length).toBeGreaterThan(0)
      } finally {
        if (previousDataDir === undefined) delete process.env.SOVRIUM_DATA_DIR
        else process.env.SOVRIUM_DATA_DIR = previousDataDir
        await rm(dirname(dataDir), { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUILD-PRECOMPILE-007: two builds of one config should write the same stamp, and a design change a different one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: one config built twice into isolated paths, then the same config
      // with a different design
      // WHEN: the first line of each pre-compiled file is read
      // THEN: the two builds of one config agree, and the design change does not
      await expectStampsFollowEngineAndDesign('precompile-007')
    }
  )

  // ============================================================================
  // @regression test — end-to-end build workflow combining all scenarios
  //
  // Walks every @spec acceptance criterion as an independent test.step(),
  // each step gets its own fresh build (via `generateStaticSite` fixture or a
  // dedicated temp dir + spawned `sovrium build`). All temp dirs allocated by
  // the fixture are cleaned up automatically when the test ends; explicit
  // mkdtemp calls inside steps clean up with `rm({ recursive, force })`.
  // ============================================================================

  test(
    'CLI-BUILDING-STATIC-REGRESSION: user can complete full static-build workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, generateStaticSite }) => {
      // PERFORMANCE: This @regression test is process-spawn-bound — every
      // `generateStaticSite` call and every raw `spawn` cold-starts `bun run
      // src/cli/index.ts build` (TypeScript compile + full static generation). All
      // default-config plain builds share a single unioned build, and the precompile
      // steps share builds where they observe side-effects of the same invocation.
      // The three builds GENERATION-007 needs cannot join the union because each
      // must run from a DIFFERENT cwd.
      //
      // The timeout is a SAFETY BUDGET, not a target. Under parallel contention the
      // per-spawn cost multiplies, and timing out mid-build leaves an orphaned `bun
      // build` subprocess writing into a `dist/<lang>/` directory while the
      // `generateStaticSite` fixture teardown recursively removes it — which
      // surfaces as `ENOTEMPTY: directory not empty`. The budget lets every build
      // finish before teardown.
      test.setTimeout(300_000)

      // ── Static Site Generation ─────────────────────────────────────────────
      //
      // CLI-BUILD-GENERATION-001/002/004/005/006 all use the DEFAULT build
      // configuration and differ only in page content. They are unioned into
      // ONE shared build (`genSiteDir`); each step asserts against its own
      // dedicated pages within the shared output. GENERATION-003 needs a theme
      // and GENERATION-008 needs raw stdout capture, so they keep their own
      // builds; GENERATION-007 needs three builds from three different cwds.

      const genSiteDir = await generateStaticSite({
        name: 'regression-gen-union',
        pages: [
          // GENERATION-001: HTML files for all pages
          {
            name: 'g1-home',
            path: '/',
            meta: { lang: 'en', title: 'Home', description: 'Home page' },
            components: [],
          },
          {
            name: 'g1-about',
            path: '/about',
            meta: { lang: 'en', title: 'About', description: 'About page' },
            components: [],
          },
          {
            name: 'g1-products',
            path: '/products',
            meta: { lang: 'en', title: 'Products', description: 'Products page' },
            components: [],
          },
          // GENERATION-002: valid HTML with DOCTYPE
          {
            name: 'g2-app',
            path: '/test-app',
            meta: {
              lang: 'en',
              title: 'Test App',
              description: 'Test application',
            },
            components: [
              {
                type: 'container',
                element: 'section',
                children: [
                  { type: 'text', element: 'h1', content: 'Welcome to Test App' },
                  { type: 'text', element: 'p', content: 'This is a static site' },
                ],
              },
            ],
          },
          // GENERATION-004: proper directory structure
          {
            name: 'g4-product-detail',
            path: '/products/detail',
            meta: { lang: 'en', title: 'Detail', description: 'Detail' },
            components: [],
          },
          {
            name: 'g4-blog',
            path: '/blog',
            meta: { lang: 'en', title: 'Blog', description: 'Blog' },
            components: [],
          },
          {
            name: 'g4-blog-post',
            path: '/blog/post-1',
            meta: { lang: 'en', title: 'Post 1', description: 'Post 1' },
            components: [],
          },
          // GENERATION-005: nested page paths
          {
            name: 'g5-deep-page',
            path: '/docs/guides/getting-started/installation',
            meta: { lang: 'en', title: 'Installation', description: 'Installation guide' },
            components: [
              { type: 'text', element: 'h1', content: 'Installation Guide' },
              { type: 'text', element: 'p', content: 'Follow these steps to install' },
            ],
          },
          {
            name: 'g5-another-deep',
            path: '/api/v1/users/profile',
            meta: { lang: 'en', title: 'User Profile', description: 'User profile endpoint' },
            components: [{ type: 'text', element: 'h1', content: 'User Profile API' }],
          },
          // GENERATION-006: well-formatted HTML
          {
            name: 'g6-formatted',
            path: '/formatted',
            meta: {
              lang: 'en',
              title: 'Formatted Page',
              description: 'Page with properly formatted HTML',
            },
            components: [
              {
                type: 'container',
                children: [
                  { type: 'text', element: 'h1', content: 'Main Title' },
                  { type: 'text', element: 'p', content: 'First paragraph.' },
                  { type: 'text', element: 'p', content: 'Second paragraph.' },
                ],
              },
            ],
          },
        ],
      })

      await test.step('CLI-BUILD-GENERATION-001: generates HTML files for all pages', async () => {
        const files = await readdir(genSiteDir, { recursive: true })
        expect(files).toContain('index.html')
        expect(files).toContain('about.html')
        expect(files).toContain('products.html')
        expect(files).toContain('assets/output.css')
        // The content-versioned twin the generated HTML actually links — a
        // build that emits only the plain file would serve every page unstyled
        // on a static host.
        expect(files.filter((f) => /^assets\/output-[a-f0-9]{8}\.css$/.test(f))).toHaveLength(1)

        await expectFileExists(join(genSiteDir, 'index.html'))
      })

      await test.step('CLI-BUILD-GENERATION-002: generates valid HTML with DOCTYPE', async () => {
        const html = await readFile(join(genSiteDir, 'test-app.html'), 'utf-8')
        expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
        expect(html).toContain('lang="en"')
        expect(html).toContain('charset="UTF-8"')
        expect(html).toContain('<title>Test App</title>')
        expect(html).toContain('Welcome to Test App')
        expect(html).toContain('</html>')
      })

      await test.step('CLI-BUILD-GENERATION-003: compiles CSS with theme tokens', async () => {
        const outputDir = await generateStaticSite({
          name: 'regression-gen-003',
          design: {
            colors: { primary: '#3B82F6', secondary: '#10B981' },
            typeScale: {
              families: { sans: { family: 'Inter', fallback: 'system-ui, sans-serif' } },
            },
            spacing: { lg: '2rem' },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en', title: 'Home', description: 'Home page' },
              components: [
                {
                  type: 'container',
                  props: { className: 'bg-primary text-white p-lg' },
                  children: ['Themed content'],
                },
              ],
            },
          ],
        })

        const css = await readFile(join(outputDir, 'assets/output.css'), 'utf-8')
        expect(css).toContain('--color-primary')
        expect(css).toContain('#3B82F6')
        expect(css).toContain('--font-sans')
        expect(css).toContain('Inter')
        expect(css).toContain('.bg-primary')
      })

      await test.step('CLI-BUILD-GENERATION-004: creates proper directory structure', async () => {
        const files = await readdir(genSiteDir, { recursive: true, withFileTypes: true })
        const fileMap = new Map<string, 'file' | 'directory'>()
        for (const file of files) {
          const relativePath = file.parentPath
            ? join(file.parentPath.replace(genSiteDir, ''), file.name)
            : file.name
          fileMap.set(relativePath.replace(/^\//, ''), file.isDirectory() ? 'directory' : 'file')
        }

        expect(fileMap.get('index.html')).toBe('file')
        expect(fileMap.get('products.html')).toBe('file')
        expect(fileMap.get('products')).toBe('directory')
        expect(fileMap.get('products/detail.html')).toBe('file')
        expect(fileMap.get('blog')).toBe('directory')
        expect(fileMap.get('blog/post-1.html')).toBe('file')
        expect(fileMap.get('assets')).toBe('directory')
        expect(fileMap.get('assets/output.css')).toBe('file')
      })

      await test.step('CLI-BUILD-GENERATION-005: handles nested page paths correctly', async () => {
        const installHtml = await readFile(
          join(genSiteDir, 'docs/guides/getting-started/installation.html'),
          'utf-8'
        )
        const profileHtml = await readFile(join(genSiteDir, 'api/v1/users/profile.html'), 'utf-8')

        // Parsed DOM, not a contiguous substring — see the @spec test for why.
        await page.setContent(installHtml)
        await expect(page).toHaveTitle('Installation')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Installation Guide')

        await page.setContent(profileHtml)
        await expect(page).toHaveTitle('User Profile')

        const files = await readdir(genSiteDir, { recursive: true })
        expect(files).toContain('docs/guides/getting-started/installation.html')
        expect(files).toContain('api/v1/users/profile.html')
      })

      await test.step('CLI-BUILD-GENERATION-006: generates well-formatted HTML', async () => {
        const html = await readFile(join(genSiteDir, 'formatted.html'), 'utf-8')
        const lines = html.split('\n')
        expect(lines[0]?.trim()).toBe('<!DOCTYPE html>')
        expect(html).toContain('<html')
        expect(html).toContain('<head>')
        expect(html).toContain('<body')
        expect(html).toContain('</html>')

        const htmlLines = html
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0)
        expect(htmlLines.length).toBeGreaterThan(10)
        expect(html).toContain('Main Title')
        expect(html).toContain('First paragraph')
      })

      await test.step('CLI-BUILD-GENERATION-007: generates identical HTML regardless of any ambient Prettier config', async () => {
        // Cannot join the shared `genSiteDir` union: the whole point is that
        // each variant builds from a DIFFERENT cwd, with a stray `.prettierrc`
        // planted at a different place relative to it. Three cold-start
        // spawns, which is why the safety budget above accounts for them.
        const appSchema = {
          name: 'ambient-prettier-regression',
          badge: false,
          pages: [
            {
              name: 'deep-page',
              path: '/docs/installation',
              meta: { lang: 'en', title: 'Installation', description: 'Installation guide' },
              components: [
                { type: 'text', element: 'h1', content: 'Installation Guide' },
                { type: 'text', element: 'p', content: 'Follow these steps to install' },
              ],
            },
          ],
        }

        // A config whose ONLY effect is on line-breaking, so a difference in
        // the output can come from nothing but the formatter having read it.
        const strayPrettierConfig = JSON.stringify({ singleAttributePerLine: true })
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-ambient-prettier-reg-'))

        try {
          const buildFrom = async (
            variant: string,
            configAt: 'nowhere' | 'parent' | 'cwd'
          ): Promise<string> => {
            const variantRoot = join(workspace, variant)
            const buildCwd = join(variantRoot, 'app')
            const outputDir = join(variantRoot, 'dist')
            await mkdir(buildCwd, { recursive: true })

            if (configAt === 'parent') {
              await writeFile(join(variantRoot, '.prettierrc'), strayPrettierConfig, 'utf-8')
            } else if (configAt === 'cwd') {
              await writeFile(join(buildCwd, '.prettierrc'), strayPrettierConfig, 'utf-8')
            }

            await new Promise<void>((resolve, reject) => {
              const buf: string[] = []
              const proc = spawn(...sovriumArgv(['build']), {
                cwd: buildCwd,
                env: {
                  ...process.env,
                  NODE_ENV: 'development',
                  APP_SCHEMA: JSON.stringify(appSchema),
                  SOVRIUM_OUTPUT_DIR: outputDir,
                },
                stdio: 'pipe',
              })
              proc.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
              proc.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
              proc.on('exit', (code) =>
                code === 0
                  ? resolve()
                  : reject(
                      new Error(`Build failed in "${variant}" (exit ${code}): ${buf.join('')}`)
                    )
              )
              proc.on('error', reject)
            })

            return readFile(join(outputDir, 'docs/installation.html'), 'utf-8')
          }

          const cleanHtml = await buildFrom('clean', 'nowhere')
          const parentConfigHtml = await buildFrom('parent-config', 'parent')
          const cwdConfigHtml = await buildFrom('cwd-config', 'cwd')

          // CONTROL: each variant really produced the page. Without this, a
          // three-way equality could be satisfied by three identically empty
          // or identically broken outputs and would prove nothing.
          for (const [label, html] of [
            ['clean', cleanHtml],
            ['parent-config', parentConfigHtml],
            ['cwd-config', cwdConfigHtml],
          ] as const) {
            await page.setContent(html)
            await expect(page.getByRole('heading', { level: 1 }), label).toHaveText(
              'Installation Guide'
            )
            await expect(page.getByText('Follow these steps to install'), label).toBeVisible()
          }

          expect(
            parentConfigHtml,
            'a .prettierrc in the PARENT of the build directory must not change the generated HTML'
          ).toBe(cleanHtml)
          expect(
            cwdConfigHtml,
            'a .prettierrc in the build directory itself must not change the generated HTML'
          ).toBe(cleanHtml)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-GENERATION-008: build does not show server startup logs', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-silent-reg-'))
        try {
          const appSchema = {
            name: 'silent-build-regression',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Home', description: 'Home page' },
                components: [],
              },
            ],
          }

          const output = await new Promise<string>((resolve, reject) => {
            const outputBuffer: string[] = []
            const proc = spawn(...sovriumArgv(['build']), {
              env: {
                ...process.env,
                APP_SCHEMA: JSON.stringify(appSchema),
                SOVRIUM_OUTPUT_DIR: join(tempDir, 'dist'),
                SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
              },
              stdio: 'pipe',
            })
            proc.stdout?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))
            proc.stderr?.on('data', (data: Buffer) => outputBuffer.push(data.toString()))
            proc.on('exit', (code) => {
              if (code === 0) {
                resolve(outputBuffer.join(''))
              } else {
                reject(new Error(`Build failed with code ${code}: ${outputBuffer.join('')}`))
              }
            })
            proc.on('error', reject)
          })

          expect(output).not.toContain('Server ready')
          // The "Sovrium v0.5.3" banner IS printed by all CLI commands (including
          // `build`) — it's acceptable build chrome and does not imply a server
          // was started. We assert on server/db startup phases below instead.
          // The static build never starts a database — no database startup
          // phase ("Database: SQLite" / "Database: PostgreSQL") should appear.
          expect(output).not.toContain('Database: SQLite')
          expect(output).not.toContain('Database: PostgreSQL')
          // The CLI prints "Generated N files in Xs" — match the static-build
          // summary line that confirms output files were produced.
          expect(output).toMatch(/Generated \d+ file/)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      // ONE build, TWO criteria, and they are graded in a step each.
      //
      // The two chains are separate — `runDatabaseStartup` before the render
      // pass, `runDeferredStartupMaintenance` after the listener binds — so each
      // earns its own named step, and a reader looking for either ID finds it.
      // What they share is the narration they are counted out of, and a build is
      // the expensive part here rather than the counting, so running a second
      // one to grade the second chain would double the cost and assert nothing
      // the first build had not already said.
      //
      // The build therefore runs OUTSIDE any step rather than inside a wrapping one.
      // Wrapping it would put both named steps a level down, which is
      // `playwright/no-nested-step`, a lint warning the gate refuses.
      const chainWorkspace = await mkdtemp(join(tmpdir(), 'sovrium-chain-reg-'))
      const chainConfigPath = await createTempConfigFile(JSON.stringify(RENDERED_BUILD_APP), 'json')
      try {
        const {
          stdout: chainStdout,
          stderr: chainStderr,
          exitCode: chainExitCode,
        } = await captureCliCommand('build', [chainConfigPath], {
          env: {
            LOG_LEVEL: 'debug',
            SOVRIUM_OUTPUT_DIR: join(chainWorkspace, 'dist'),
            SOVRIUM_DATA_DIR: join(chainWorkspace, '.sovrium'),
          },
          cwd: chainWorkspace,
          timeout: 110_000,
        })
        const chainOutput = `${chainStdout}${chainStderr}`

        expect(
          chainExitCode,
          `build failed before the chains could be counted:\n${chainOutput}`
        ).toBe(0)

        await test.step('CLI-BUILD-GENERATION-009: the database startup chain runs once per build', async () => {
          const databaseRuns = countDatabaseStartupRuns(chainOutput)
          // The positive control comes first: without it a build that never
          // reached the chain would satisfy "exactly one" by printing nothing.
          expect(
            databaseRuns,
            `saw no "${DATABASE_STARTUP_MARKER}" line, so this step graded nothing:\n${chainOutput}`
          ).toBeGreaterThan(0)
          // A build emits one site, so it migrates one database once — not
          // once per language plus once for the root index.
          expect(
            databaseRuns,
            `expected one database startup chain per build, saw ${databaseRuns}:\n${chainOutput}`
          ).toBe(1)
        })

        await test.step('CLI-BUILD-GENERATION-010: deferred startup maintenance runs once per build', async () => {
          const deferredRuns = countDeferredMaintenanceRuns(chainOutput)
          // Same control, and it is load-bearing for the same reason.
          expect(
            deferredRuns,
            `saw no "${DEFERRED_MAINTENANCE_MARKER}" line, so this step graded nothing:\n${chainOutput}`
          ).toBeGreaterThan(0)
          // The pass that rekeys and re-embeds. Repeating it per render
          // repeats RAG embedding, the slowest step of the boot.
          expect(
            deferredRuns,
            `expected one deferred maintenance pass per build, saw ${deferredRuns}:\n${chainOutput}`
          ).toBe(1)
        })

        await test.step('CLI-BUILD-GENERATION-012: a build binds no listener — it renders through the Hono app and opens no socket', async () => {
          // The third criterion counted out of this one build, and it rides on
          // the debug capture for a reason rather than out of thrift:
          // `[server] stopped` is a `logInfo` line, so this output is a
          // SUPERSET of the default-level one an operator reads. Zero here is
          // therefore zero there too, and the @spec test owns the direct
          // default-level reading.
          const generated = /Generated (\d+) files? in/.exec(chainOutput)
          expect(
            generated,
            `saw no "Generated N files in …" row, so this step graded nothing:\n${chainOutput}`
          ).not.toBeNull()
          expect(Number(generated?.[1] ?? 0)).toBeGreaterThan(0)

          const stopped = countStoppedListeners(chainOutput)
          expect(
            stopped,
            `expected a build to bind no listener at all, so nothing is stopped; saw ${stopped} ` +
              `"${SERVER_STOPPED_MARKER}" line(s):\n${chainOutput}`
          ).toBe(0)
        })
      } finally {
        await cleanupTempConfigFile(chainConfigPath)
        await rm(chainWorkspace, { recursive: true, force: true })
      }

      await test.step('CLI-BUILD-GENERATION-011: a first build against a fresh database renders a table-bound page', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-fresh-reg-'))
        const outputDir = join(workspace, 'dist')
        const freshConfigPath = await createTempConfigFile(JSON.stringify(TABLE_BOUND_APP), 'json')
        try {
          const { stdout, stderr, exitCode } = await captureCliCommand('build', [freshConfigPath], {
            env: {
              SOVRIUM_OUTPUT_DIR: outputDir,
              SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
            },
            cwd: workspace,
            timeout: 110_000,
          })

          expect(exitCode, `first build against a fresh database failed:\n${stdout}${stderr}`).toBe(
            0
          )

          // The render pass saw a migrated database, so the table-bound
          // component is in the emitted page rather than missing from it.
          const page = await readFile(join(outputDir, 'en', 'quotes.html'), 'utf-8')
          expect(page).toContain('data-component-type="data-table"')
          expect(page).toContain('Quotes')
          expect(page).not.toContain('$t:quotes.heading')
        } finally {
          await cleanupTempConfigFile(freshConfigPath)
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-GENERATION-013: a build crawls no HTTP API route', async () => {
        // Its own build, and it cannot join the union above: this criterion
        // needs the operator console AND auth mounted, so the whole
        // `/api/admin/*` family is registered and genuinely session-guarded,
        // and it needs `LOG_LEVEL: 'debug'` because `requestLogger` is the
        // only place the crawl's request set is observable.
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-api-crawl-reg-'))
        const outputDir = join(workspace, 'dist')
        const crawlConfigPath = await createTempConfigFile(
          JSON.stringify({
            name: 'build-api-crawl-scope-reg',
            version: '1.0.0',
            admin: true,
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                name: 'quotes',
                fields: [{ name: 'reference', type: 'single-line-text', required: true }],
              },
            ],
            pages: [
              {
                name: 'Home',
                path: '/',
                meta: { title: 'Home' },
                components: [{ type: 'text', element: 'h1', content: 'Home' }],
              },
            ],
          }),
          'json'
        )
        try {
          const { stdout, stderr, exitCode } = await captureCliCommand('build', [crawlConfigPath], {
            env: {
              SOVRIUM_OUTPUT_DIR: outputDir,
              SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
              LOG_LEVEL: 'debug',
            },
            cwd: workspace,
            timeout: 110_000,
          })
          const output = `${stdout}${stderr}`

          expect(exitCode, `build failed before the crawl could be graded:\n${output}`).toBe(0)

          // Both assertions below are absences, so the observation channel
          // gets its own positive control: the access log ran, and it recorded
          // the one request a static build is supposed to make.
          const loggedRequests = output.match(/<-- GET \S+/g) ?? []
          expect(
            loggedRequests.length,
            `the access log printed no request at all, so the two absences below grade ` +
              `nothing:\n${output}`
          ).toBeGreaterThan(0)
          expect(
            output,
            `the access log ran but never recorded the home page, so the crawl this step ` +
              `grades did not happen:\n${output}`
          ).toMatch(/<-- GET \/ 200 /)

          // The crawl knocked on no API route. A prefix is an exact proxy
          // here only because this config declares no page under `/api/`;
          // the GENERATION-005 step above grades that carve-out.
          const apiRequests = loggedRequests.filter((line) => line.startsWith('<-- GET /api/'))
          expect(
            apiRequests,
            `a static build requested ${apiRequests.length} HTTP API route(s). An API response ` +
              `is not a page, so the crawl should never reach one.`
          ).toEqual([])

          // And no API response reached disk. See the vacuity note on the
          // @spec test for why this is "no file under api/" rather than "no
          // ADMIN file": every `/api/admin/*` route answers 404 here and Hono
          // drops non-200 responses before writing them.
          const entries = await readdir(outputDir, { recursive: true })
          const apiEntries = entries.filter((entry) => entry === 'api' || entry.startsWith('api/'))
          expect(
            apiEntries,
            `a static build wrote ${apiEntries.length} entr(y|ies) under ${outputDir}/api/ — ` +
              `live API responses frozen into a deployable site.`
          ).toEqual([])
        } finally {
          await cleanupTempConfigFile(crawlConfigPath)
          await rm(workspace, { recursive: true, force: true })
        }
      })

      // ── Asset Management ───────────────────────────────────────────────────

      await test.step('CLI-BUILD-ASSETS-001: copies files from public/ directory', async () => {
        const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-reg-001-'))
        try {
          await mkdir(join(tempPublicDir, 'images'), { recursive: true })
          await writeFile(join(tempPublicDir, 'favicon.ico'), Buffer.from('fake-ico'))
          await writeFile(join(tempPublicDir, 'robots.txt'), 'User-agent: *\nAllow: /')
          await writeFile(join(tempPublicDir, 'images/logo.png'), Buffer.from('fake-png'))

          const outputDir = await generateStaticSite(
            {
              name: 'regression-assets-001',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en', title: 'Home', description: 'Home' },
                  components: [],
                },
              ],
            },
            { publicDir: tempPublicDir }
          )

          const files = await readdir(outputDir, { recursive: true })
          expect(files).toContain('favicon.ico')
          expect(files).toContain('robots.txt')
          expect(files).toContain('images/logo.png')

          const favicon = await readFile(join(outputDir, 'favicon.ico'))
          expect(favicon.toString()).toBe('fake-ico')
          const robots = await readFile(join(outputDir, 'robots.txt'), 'utf-8')
          expect(robots).toBe('User-agent: *\nAllow: /')
        } finally {
          await rm(tempPublicDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-ASSETS-002: preserves directory structure', async () => {
        const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-reg-002-'))
        try {
          await mkdir(join(tempPublicDir, 'assets/images/icons'), { recursive: true })
          await mkdir(join(tempPublicDir, 'assets/fonts/woff2'), { recursive: true })
          await mkdir(join(tempPublicDir, 'documents/pdf'), { recursive: true })

          await writeFile(join(tempPublicDir, 'assets/images/icons/arrow.svg'), '<svg></svg>')
          await writeFile(join(tempPublicDir, 'assets/fonts/woff2/inter.woff2'), 'fake-woff2')
          await writeFile(join(tempPublicDir, 'documents/pdf/guide.pdf'), 'fake-pdf')

          const outputDir = await generateStaticSite(
            {
              name: 'regression-assets-002',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en', title: 'Home', description: 'Home' },
                  components: [],
                },
              ],
            },
            { publicDir: tempPublicDir }
          )

          const files = await readdir(outputDir, { recursive: true, withFileTypes: true })
          const structure = new Map<string, 'file' | 'directory'>()
          for (const file of files) {
            const relativePath = file.parentPath
              ? join(file.parentPath.replace(outputDir, ''), file.name)
              : file.name
            structure.set(
              relativePath.replace(/^\//, ''),
              file.isDirectory() ? 'directory' : 'file'
            )
          }

          expect(structure.get('assets')).toBe('directory')
          expect(structure.get('assets/images/icons')).toBe('directory')
          expect(structure.get('assets/fonts/woff2')).toBe('directory')
          expect(structure.get('assets/images/icons/arrow.svg')).toBe('file')
          expect(structure.get('assets/fonts/woff2/inter.woff2')).toBe('file')
          expect(structure.get('documents/pdf/guide.pdf')).toBe('file')
        } finally {
          await rm(tempPublicDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-ASSETS-003: handles binary files correctly', async () => {
        const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-reg-003-'))
        try {
          await mkdir(join(tempPublicDir, 'media'), { recursive: true })

          const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
          const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
          const gifHeader = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
          await writeFile(join(tempPublicDir, 'media/image.png'), pngHeader)
          await writeFile(join(tempPublicDir, 'media/photo.jpg'), jpgHeader)
          await writeFile(join(tempPublicDir, 'media/animation.gif'), gifHeader)

          const outputDir = await generateStaticSite(
            {
              name: 'regression-assets-003',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en', title: 'Home', description: 'Home' },
                  components: [],
                },
              ],
            },
            { publicDir: tempPublicDir }
          )

          const png = await readFile(join(outputDir, 'media/image.png'))
          const jpg = await readFile(join(outputDir, 'media/photo.jpg'))
          const gif = await readFile(join(outputDir, 'media/animation.gif'))

          expect(Buffer.compare(png, pngHeader)).toBe(0)
          expect(Buffer.compare(jpg, jpgHeader)).toBe(0)
          expect(Buffer.compare(gif, gifHeader)).toBe(0)

          const pngStat = await stat(join(outputDir, 'media/image.png'))
          expect(pngStat.size).toBe(pngHeader.length)
        } finally {
          await rm(tempPublicDir, { recursive: true, force: true })
        }
      })

      // The ASSETS-004 build, read again by ASSETS-005 rather than built twice.
      let assetsBuildDir = ''

      await test.step('CLI-BUILD-ASSETS-004: updates asset references in HTML and CSS', async () => {
        const tempPublicDir = await mkdtemp(join(tmpdir(), 'sovrium-public-reg-004-'))
        try {
          await mkdir(join(tempPublicDir, 'images'), { recursive: true })
          await writeFile(join(tempPublicDir, 'images/logo.svg'), '<svg>logo</svg>')
          await writeFile(join(tempPublicDir, 'images/hero-bg.jpg'), 'fake-jpg')
          await writeFile(join(tempPublicDir, 'favicon.ico'), 'fake-ico')

          const outputDir = await generateStaticSite(
            {
              name: 'regression-assets-004',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: {
                    lang: 'en',
                    title: 'Home',
                    description: 'Home page',
                    favicon: './favicon.ico',
                  },
                  components: [
                    {
                      type: 'container',
                      props: {
                        className: 'hero',
                        style: { backgroundImage: "url('/images/hero-bg.jpg')" },
                      },
                      children: [
                        { type: 'image', props: { src: '/images/logo.svg', alt: 'Logo' } },
                      ],
                    },
                  ],
                },
                {
                  name: 'nested',
                  path: '/products/detail',
                  meta: { lang: 'en', title: 'Product', description: 'Product detail' },
                  components: [{ type: 'image', props: { src: '/images/logo.svg', alt: 'Logo' } }],
                },
              ],
            },
            { publicDir: tempPublicDir }
          )

          const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
          const nestedHtml = await readFile(join(outputDir, 'products/detail.html'), 'utf-8')

          expect(homeHtml).toContain('href="./favicon.ico"')
          expect(homeHtml).toContain('src="/images/logo.svg"')
          expect(homeHtml).toMatch(versionedStylesheetHref())
          expect(nestedHtml).toContain('src="/images/logo.svg"')

          const files = await readdir(outputDir, { recursive: true })
          expect(files).toContain('images/logo.svg')
          expect(files).toContain('images/hero-bg.jpg')
          expect(files).toContain('favicon.ico')
          assetsBuildDir = outputDir
        } finally {
          await rm(tempPublicDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-ASSETS-005: every /assets/islands/ file a built page references is written and served by a static host without a 404', async () => {
        await expectIslandBundleServedStatically(page, assetsBuildDir)
      })

      await test.step('CLI-BUILD-ASSETS-006: only the island files the pages reach are written, and the palette still opens', async () => {
        await expectOnlyReachableIslandsWritten(page, assetsBuildDir)
      })

      // ── Deployment Features ────────────────────────────────────────────────

      await test.step('CLI-BUILD-DEPLOY-001: generates .nojekyll for GitHub Pages', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-001',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Home', description: 'Home page' },
                components: [],
              },
              {
                name: 'about',
                path: '/about',
                meta: { lang: 'en', title: 'About', description: 'About page' },
                components: [{ type: 'text', element: 'h1', children: ['About Us'] }],
              },
              {
                name: 'docs',
                path: '/_docs/api',
                meta: { lang: 'en', title: 'API Docs', description: 'API Documentation' },
                components: [{ type: 'text', element: 'h1', children: ['API Documentation'] }],
              },
            ],
          },
          { deployment: 'github-pages' }
        )

        const files = await readdir(outputDir)
        expect(files).toContain('.nojekyll')

        const nojekyllContent = await readFile(join(outputDir, '.nojekyll'), 'utf-8')
        expect(nojekyllContent).toBe('')

        const allFiles = await readdir(outputDir, { recursive: true })
        expect(allFiles).not.toContain('_docs')
        expect(allFiles).toContain('index.html')
        expect(allFiles).toContain('about.html')
      })

      // DEPLOY-002 (sitemap.xml) and DEPLOY-003 (robots.txt) share a single
      // build: DEPLOY-003's config is a superset of DEPLOY-002's
      // (`{baseUrl, generateRobotsTxt, generateSitemap}` vs
      // `{baseUrl, generateSitemap}`). Their pages are unioned so each step
      // can still assert exactly what it asserted before.
      const deploySeoDir = await generateStaticSite(
        {
          name: 'regression-deploy-seo',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: {
                lang: 'en',
                title: 'Home',
                description: 'Home',
              },
              sitemap: { priority: 1.0, changefreq: 'daily' },
              components: [],
            },
            {
              name: 'about',
              path: '/about',
              meta: {
                lang: 'en',
                title: 'About',
                description: 'About',
              },
              sitemap: { priority: 0.8, changefreq: 'weekly' },
              components: [],
            },
            {
              name: 'privacy',
              path: '/privacy',
              meta: {
                lang: 'en',
                title: 'Privacy',
                description: 'Privacy',
                noindex: true,
              },
              sitemap: { priority: 0.3, changefreq: 'yearly' },
              components: [],
            },
            {
              name: 'api-docs',
              path: '/api/docs',
              meta: {
                lang: 'en',
                title: 'API',
                description: 'API',
                robots: 'noindex',
              },
              components: [],
            },
            {
              name: 'private',
              path: '/private',
              meta: {
                lang: 'en',
                title: 'Private',
                description: 'Private',
                robots: 'noindex, nofollow',
              },
              components: [],
            },
          ],
        },
        { baseUrl: 'https://example.com', generateRobotsTxt: true, generateSitemap: true }
      )

      await test.step('CLI-BUILD-DEPLOY-002: generates sitemap.xml', async () => {
        const sitemap = await readFile(join(deploySeoDir, 'sitemap.xml'), 'utf-8')
        expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>')
        expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
        expect(sitemap).toContain('<loc>https://example.com/</loc>')
        expect(sitemap).toContain('<loc>https://example.com/about</loc>')
        expect(sitemap).not.toContain('<loc>https://example.com/privacy</loc>')
        expect(sitemap).toContain('<priority>1.0</priority>')
        expect(sitemap).toContain('<changefreq>daily</changefreq>')
      })

      await test.step('CLI-BUILD-DEPLOY-003: generates robots.txt', async () => {
        const robots = await readFile(join(deploySeoDir, 'robots.txt'), 'utf-8')
        expect(robots).toContain('User-agent: *')
        expect(robots).toContain('Allow: /')
        expect(robots).not.toContain('Disallow: /api/docs')
        expect(robots).not.toContain('Disallow: /private')
        expect(robots).toContain('Sitemap: https://example.com/sitemap.xml')
      })

      await test.step('CLI-BUILD-DEPLOY-004: handles base path configuration', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-004',
            design: { colors: { primary: '#3B82F6' } },
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Home', description: 'Home' },
                components: [
                  {
                    type: 'container',
                    children: [
                      {
                        type: 'link',
                        props: { href: '/', className: 'home-link' },
                        children: ['Home'],
                      },
                      {
                        type: 'link',
                        props: { href: '/about', className: 'about-link' },
                        children: ['About'],
                      },
                      { type: 'image', props: { src: '/images/logo.png', alt: 'Logo' } },
                    ],
                  },
                ],
              },
              {
                name: 'about',
                path: '/about',
                meta: { lang: 'en', title: 'About', description: 'About' },
                components: [{ type: 'link', props: { href: '/' }, children: ['Back to Home'] }],
              },
            ],
          },
          {
            baseUrl: 'https://example.com/myapp',
            basePath: '/myapp',
            deployment: 'generic',
            generateSitemap: true,
          }
        )

        const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
        const aboutHtml = await readFile(join(outputDir, 'about.html'), 'utf-8')

        expect(homeHtml).toContain('href="/myapp/"')
        expect(homeHtml).toContain('href="/myapp/about"')
        expect(homeHtml).toContain('src="/myapp/images/logo.png"')
        expect(homeHtml).toContain('<link rel="canonical" href="https://example.com/myapp/">')
        expect(aboutHtml).toContain('href="/myapp/"')
        expect(aboutHtml).toContain('<link rel="canonical" href="https://example.com/myapp/about">')
        const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')
        expect(sitemap).toContain('<loc>https://example.com/myapp/</loc>')
        expect(sitemap).toContain('<loc>https://example.com/myapp/about</loc>')
      })

      await test.step('CLI-BUILD-DEPLOY-005: generates CNAME for custom domains', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-005',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Home', description: 'Home page' },
                components: [],
              },
            ],
          },
          { deployment: 'github-pages', baseUrl: 'https://sovrium.com' }
        )

        const files = await readdir(outputDir)
        expect(files).toContain('CNAME')
        const cnameContent = await readFile(join(outputDir, 'CNAME'), 'utf-8')
        expect(cnameContent).toBe('sovrium.com')
        expect(files).toContain('.nojekyll')
      })

      await test.step('CLI-BUILD-DEPLOY-006: does not generate CNAME for github.io URLs', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-006',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Home', description: 'Home page' },
                components: [],
              },
            ],
          },
          { deployment: 'github-pages', baseUrl: 'https://username.github.io/repo' }
        )

        const files = await readdir(outputDir)
        expect(files).not.toContain('CNAME')
        expect(files).toContain('.nojekyll')
      })

      await test.step('CLI-BUILD-DEPLOY-007: publishes canonical and sitemap URLs under the base path for a host-only base URL', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-007',
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Handbook', description: 'Team handbook' },
                components: [],
              },
              {
                name: 'onboarding',
                path: '/onboarding',
                meta: { lang: 'en', title: 'Onboarding', description: 'First week' },
                components: [],
              },
            ],
          },
          {
            baseUrl: 'https://acme.example',
            basePath: '/docs',
            deployment: 'generic',
            generateSitemap: true,
          }
        )

        const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
        const onboardingHtml = await readFile(join(outputDir, 'onboarding.html'), 'utf-8')
        const sitemap = await readFile(join(outputDir, 'sitemap.xml'), 'utf-8')
        expect(homeHtml).toContain('<link rel="canonical" href="https://acme.example/docs/">')
        expect(onboardingHtml).toContain(
          '<link rel="canonical" href="https://acme.example/docs/onboarding">'
        )
        expect(sitemap).toContain('<loc>https://acme.example/docs/</loc>')
        expect(sitemap).toContain('<loc>https://acme.example/docs/onboarding</loc>')
        expect(sitemap).not.toContain('<loc>https://acme.example/</loc>')
        expect(sitemap).not.toContain('<loc>https://acme.example/onboarding</loc>')
        expect(sitemap).not.toContain('/docs/docs')
      })

      await test.step('CLI-BUILD-DEPLOY-008: prefixes the form runtime with the base path, a form in a dialog included', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-deploy-008',
            forms: [
              shortEmailForm(1, 'contact-us', 'Contact', 'Your email'),
              shortEmailForm(2, 'newsletter', 'Newsletter', 'Email for the newsletter'),
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en', title: 'Atelier Brunet', description: 'Furniture workshop' },
                components: [{ type: 'form', formRef: 'contact-us' }],
              },
              {
                name: 'journal',
                path: '/journal',
                meta: { lang: 'en', title: 'Journal', description: 'Workshop journal' },
                components: [
                  {
                    type: 'button',
                    props: {
                      id: 'open-newsletter',
                      label: 'Subscribe',
                      interactions: { click: { modal: 'newsletter-dialog' } },
                    },
                  },
                  {
                    type: 'dialog',
                    props: { id: 'newsletter-dialog', title: 'Newsletter' },
                    children: [{ type: 'form', formRef: 'newsletter' }],
                  },
                ],
              },
            ],
          },
          { baseUrl: 'https://example.com/sub', basePath: '/sub', deployment: 'generic' }
        )

        const homeHtml = await readFile(join(outputDir, 'index.html'), 'utf-8')
        const journalHtml = await readFile(join(outputDir, 'journal.html'), 'utf-8')
        const homeRefs = formRuntimeReferences(homeHtml)
        const journalRefs = formRuntimeReferences(journalHtml)
        expect(homeRefs.length).toBeGreaterThan(0)
        expect(homeRefs.map((ref) => ref.path)).toEqual(homeRefs.map(() => '/sub'))
        expect(journalHtml).toContain('data-island-props')
        expect(journalRefs.length).toBeGreaterThan(0)
        expect(journalRefs.map((ref) => ref.path)).toEqual(journalRefs.map(() => '/sub'))
        expect(journalHtml).not.toMatch(/src=\\"\/assets\/form-runtime-/)
        const files = new Set([...homeRefs, ...journalRefs].map((ref) => ref.file))
        expect(files.size).toBe(1)
        for (const file of files) await expectFileExists(join(outputDir, 'assets', file))
      })

      // ── Multi-Language Support ─────────────────────────────────────────────

      await test.step('CLI-BUILD-I18N-001: generates language directories', async () => {
        const outputDir = await generateStaticSite({
          name: 'regression-i18n-001',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', label: 'English', locale: 'en-US' },
              { code: 'fr', label: 'Français', locale: 'fr-FR' },
              { code: 'es', label: 'Español', locale: 'es-ES' },
            ],
            translations: {
              en: { 'welcome.title': 'Welcome' },
              fr: { 'welcome.title': 'Bienvenue' },
              es: { 'welcome.title': 'Bienvenido' },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: '$t:welcome.title' },
              components: [{ type: 'text', element: 'h1', children: ['$t:welcome.title'] }],
            },
            {
              name: 'about',
              path: '/about',
              meta: { title: 'About' },
              components: [],
            },
          ],
        })

        const files = await readdir(outputDir, { recursive: true, withFileTypes: true })
        const dirs = files
          .filter((f) => f.isDirectory())
          .map((f) => (f.parentPath ? join(f.parentPath.replace(outputDir, ''), f.name) : f.name))
          .map((p) => p.replace(/^\//, ''))

        expect(dirs).toContain('en')
        expect(dirs).toContain('fr')
        expect(dirs).toContain('es')

        const enFiles = await readdir(join(outputDir, 'en'), { recursive: true })
        expect(enFiles).toContain('index.html')
        expect(enFiles).toContain('about.html')
      })

      await test.step('CLI-BUILD-I18N-002: creates language-specific HTML files', async () => {
        const outputDir = await generateStaticSite({
          name: 'regression-i18n-002',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', label: 'English', locale: 'en-US' },
              { code: 'fr', label: 'Français', locale: 'fr-FR' },
            ],
            translations: {
              en: {
                'home.title': 'Home',
                'home.heading': 'Welcome to Our Site',
                'home.content': 'This is the English version',
              },
              fr: {
                'home.title': 'Accueil',
                'home.heading': 'Bienvenue sur Notre Site',
                'home.content': 'Ceci est la version française',
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { title: '$t:home.title', description: '$t:home.content' },
              components: [
                { type: 'text', element: 'h1', children: ['$t:home.heading'] },
                { type: 'text', element: 'p', children: ['$t:home.content'] },
              ],
            },
          ],
        })

        const enHtml = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
        const frHtml = await readFile(join(outputDir, 'fr/index.html'), 'utf-8')

        expect(enHtml).toContain('lang="en-US"')
        expect(enHtml).toContain('<title>Home</title>')
        expect(enHtml).toContain('Welcome to Our Site')

        expect(frHtml).toContain('lang="fr-FR"')
        expect(frHtml).toContain('<title>Accueil</title>')
        expect(frHtml).toContain('Bienvenue sur Notre Site')
      })

      await test.step('CLI-BUILD-I18N-003: generates hreflang links in HTML head', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-i18n-003',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', label: 'English', locale: 'en-US' },
                { code: 'fr', label: 'Français', locale: 'fr-FR' },
                { code: 'de', label: 'Deutsch', locale: 'de-DE' },
              ],
              translations: {
                en: { title: 'Home' },
                fr: { title: 'Accueil' },
                de: { title: 'Startseite' },
              },
            },
            pages: [
              { name: 'home', path: '/', meta: { title: '$t:title' }, components: [] },
              { name: 'about', path: '/about', meta: { title: 'About' }, components: [] },
            ],
          },
          { baseUrl: 'https://example.com' }
        )

        const enHome = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
        const enAbout = await readFile(join(outputDir, 'en/about.html'), 'utf-8')

        expect(enHome).toContain('hreflang="en-US"')
        expect(enHome).toContain('hreflang="fr-FR"')
        expect(enHome).toContain('hreflang="de-DE"')
        expect(enHome).toContain('hreflang="x-default"')
        expect(enHome).toContain('href="https://example.com/en/"')
        expect(enHome).toContain('href="https://example.com/fr/"')
        expect(enHome).toContain('href="https://example.com/de/"')

        expect(enAbout).toContain('hreflang="en-US"')
        expect(enAbout).toContain('href="https://example.com/en/about"')
        expect(enAbout).toContain('href="https://example.com/fr/about"')
      })

      await test.step('CLI-BUILD-I18N-004: creates language switcher links', async () => {
        const outputDir = await generateStaticSite(
          {
            name: 'regression-i18n-004',
            components: [
              {
                name: 'language-switcher',
                type: 'language-switcher',
                props: { style: 'dropdown' },
              },
            ],
            languages: {
              default: 'en',
              supported: [
                { code: 'en', label: 'English', locale: 'en-US' },
                { code: 'fr', label: 'Français', locale: 'fr-FR' },
                { code: 'es', label: 'Español', locale: 'es-ES' },
              ],
              translations: {
                en: { 'nav.home': 'Home', 'lang.switch': 'Language' },
                fr: { 'nav.home': 'Accueil', 'lang.switch': 'Langue' },
                es: { 'nav.home': 'Inicio', 'lang.switch': 'Idioma' },
              },
            },
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { title: '$t:nav.home' },
                components: [{ component: 'language-switcher' }],
              },
              {
                name: 'about',
                path: '/about',
                meta: { title: 'About' },
                components: [{ component: 'language-switcher' }],
              },
            ],
          },
          { baseUrl: 'https://example.com' }
        )

        const enHome = await readFile(join(outputDir, 'en/index.html'), 'utf-8')
        const frHome = await readFile(join(outputDir, 'fr/index.html'), 'utf-8')
        const esAbout = await readFile(join(outputDir, 'es/about.html'), 'utf-8')

        expect(enHome).toContain('data-testid="language-switcher"')
        expect(frHome).toContain('data-testid="language-switcher"')
        expect(esAbout).toContain('data-testid="language-switcher"')

        expect(enHome).toContain('"code":"en"')
        expect(enHome).toContain('"code":"fr"')
        expect(enHome).toContain('"code":"es"')

        // Rendered strings, not the embedded dictionary — see CLI-BUILD-I18N-004 @spec
        // for why the full translations payload does not ship.
        expect(enHome).toContain('Home') // $t:nav.home in English
        expect(frHome).toContain('Accueil') // $t:nav.home in French
        expect(esAbout).toContain('Español') // switcher label for the active language

        expect(esAbout).toContain('href="https://example.com/en/about"')
        expect(esAbout).toContain('href="https://example.com/fr/about"')
        expect(esAbout).toContain('href="https://example.com/es/about"')
      })

      // ── A page that carries its own language ───────────────────────────────
      //
      // I18N-005..010 and -014 each read one consequence of where the SAME build of
      // BILINGUAL_PAGES_APP writes its pages, so one build serves all seven.
      const bilingualDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
        baseUrl: BILINGUAL_ORIGIN,
      })
      const bilingualFiles = await listBuiltHtml(bilingualDir)
      const readBilingual = (file: string) => readFile(join(bilingualDir, file), 'utf-8')

      await test.step('CLI-BUILD-I18N-005: writes each per-language page once, at its own address and in its own language', async () => {
        const english = await readBilingual('en/pricing.html')
        const french = await readBilingual('fr/pricing.html')
        expect(builtDocumentLang(english)).toBe('en-US')
        expect(builtHeading(english)).toBe('Pricing')
        expect(builtDocumentLang(french)).toBe('fr-FR')
        expect(builtHeading(french)).toBe('Tarifs')
        expect(bilingualFiles.filter((file) => file.endsWith('/pricing.html'))).toEqual([
          'en/pricing.html',
          'fr/pricing.html',
        ])
      })

      await test.step('CLI-BUILD-I18N-006: writes no file under two language segments', async () => {
        expect(bilingualFiles).toContain('en/index.html')
        expect(bilingualFiles).toContain('fr/index.html')
        expect(bilingualFiles.filter((file) => /^(en|fr)\/(en|fr)\//.test(file))).toEqual([])
      })

      await test.step('CLI-BUILD-I18N-007: still writes a language-agnostic page once per supported language', async () => {
        const english = await readBilingual('en/about.html')
        const french = await readBilingual('fr/about.html')
        expect(bilingualFiles.filter((file) => file.endsWith('about.html'))).toEqual([
          'en/about.html',
          'fr/about.html',
        ])
        expect(builtDocumentLang(english)).toBe('en-US')
        expect(builtHeading(english)).toBe('About the cooperative')
        expect(builtDocumentLang(french)).toBe('fr-FR')
        expect(builtHeading(french)).toBe('À propos de la coopérative')
      })

      await test.step('CLI-BUILD-I18N-008: writes a per-language page with no twin only under its own language', async () => {
        expect(bilingualFiles.filter((file) => file.endsWith('mentions-legales.html'))).toEqual([
          'fr/mentions-legales.html',
        ])
        const notice = await readBilingual('fr/mentions-legales.html')
        expect(builtDocumentLang(notice)).toBe('fr-FR')
        expect(builtHeading(notice)).toBe('Mentions légales')
      })

      await test.step('CLI-BUILD-I18N-009: writes a file for every address the sitemap and the alternates name', async () => {
        const sitemap = await readBilingual('sitemap.xml')
        const sitemapAddresses = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
          (match) => match[1]!
        )
        const documents = await Promise.all(bilingualFiles.map(readBilingual))
        const alternateAddresses = documents.flatMap((html) =>
          [...html.matchAll(/<link\s+rel="alternate"[^>]*?\shref="([^"]+)"/g)].map(
            (match) => match[1]!
          )
        )
        expect(sitemapAddresses.map(addressPath)).toContain('/fr/pricing')
        expect(sitemapAddresses.map(addressPath)).toContain('/fr/mentions-legales')
        expect(sitemapAddresses.map(addressPath)).toContain('/en/about')
        expect(alternateAddresses.map(addressPath)).toContain('/en/pricing')
        const published = [...new Set([...sitemapAddresses, ...alternateAddresses])]
        expect(
          published.filter((address) => !bilingualFiles.includes(fileForAddress(address)))
        ).toEqual([])
      })

      await test.step('CLI-BUILD-I18N-010: writes a page with a translated slug at each language’s own slug', async () => {
        const english = await readBilingual('en/manifesto.html')
        const french = await readBilingual('fr/manifeste.html')
        expect(builtDocumentLang(english)).toBe('en-US')
        expect(builtHeading(english)).toBe('Our manifesto')
        expect(builtDocumentLang(french)).toBe('fr-FR')
        expect(builtHeading(french)).toBe('Notre manifeste')
        expect(bilingualFiles.filter((file) => /manifest[oe]\.html$/.test(file))).toEqual([
          'en/manifesto.html',
          'fr/manifeste.html',
        ])
      })

      // ── The built sitemap's origin and addresses ───────────────────────────
      //
      // I18N-012 reads the crawled sitemap of the same bilingual build above;
      // I18N-011 (one language) and I18N-013 (generated sitemap) need a build each.
      await test.step('CLI-BUILD-I18N-014: choosing a language on the built root page navigates to that language’s built page and its Markdown', async () => {
        const { url, server } = await serveBuildOutput(bilingualDir)
        try {
          await page.goto(url)
          await expect(page.locator('#note li')).toHaveText([
            'Join a working group',
            'Come to the assembly',
          ])
          await page.locator('[data-testid="language-switcher"]').click()
          await page.locator('[data-testid="language-option-fr-FR"]').click()
          await expect(page).toHaveURL(/\/fr\/$/)
          await expect(page.locator('#note li')).toHaveText([
            'Rejoignez un groupe',
            'Venez à l’assemblée',
          ])
        } finally {
          await new Promise<void>((resolve) => server.close(() => resolve()))
        }
      })

      await test.step('CLI-BUILD-I18N-012: lists a multi-language app’s crawled sitemap at the SOVRIUM_BASE_URL origin', async () => {
        const locations = sitemapLocations(await readBilingual('sitemap.xml'))
        expect(locations.map(addressPath)).toEqual(
          expect.arrayContaining(['/en/about', '/fr/about', '/fr/pricing'])
        )
        expect(locations.filter((address) => !address.startsWith(`${BILINGUAL_ORIGIN}/`))).toEqual(
          []
        )
        expect(locations.filter((address) => address.includes('localhost'))).toEqual([])
      })

      await test.step('CLI-BUILD-I18N-011: lists a one-language app’s crawled sitemap at the SOVRIUM_BASE_URL origin', async () => {
        const bakeryDir = await generateStaticSite(BAKERY_PAGES_APP, { baseUrl: BAKERY_ORIGIN })
        const locations = sitemapLocations(await readFile(join(bakeryDir, 'sitemap.xml'), 'utf-8'))
        expect(locations.map(addressPath)).toEqual(
          expect.arrayContaining(['/', '/menu', '/opening-hours'])
        )
        expect(locations.filter((address) => !address.startsWith(`${BAKERY_ORIGIN}/`))).toEqual([])
        expect(locations.filter((address) => address.includes('localhost'))).toEqual([])
      })

      await test.step('CLI-BUILD-I18N-013: lists per-language addresses in a generated sitemap without SOVRIUM_LANGUAGES', async () => {
        const generatedDir = await generateStaticSite(BILINGUAL_PAGES_APP, {
          baseUrl: BILINGUAL_ORIGIN,
          generateSitemap: true,
        })
        const locations = sitemapLocations(
          await readFile(join(generatedDir, 'sitemap.xml'), 'utf-8')
        )
        const files = await listBuiltHtml(generatedDir)
        const paths = locations.map(addressPath)
        expect(paths).toEqual(
          expect.arrayContaining(['/en/about', '/fr/about', '/en/manifesto', '/fr/manifeste'])
        )
        expect(paths).not.toContain('/about')
        expect(locations.filter((address) => !files.includes(fileForAddress(address)))).toEqual([])
      })

      // ── Production Asset Pre-compilation ───────────────────────────────────
      //
      // PRECOMPILE-001 through 005 all exercise a single `build` with
      // `SOVRIUM_CSS_FILE` set. They observe different side-effects of the
      // SAME invocation: 001 (CSS written to configured path), 003 (nested
      // target directory auto-created), 002 (pre-compiled CSS === static
      // assets/output.css), 004 (env var overrides default path), 005 (stdout
      // logs the path). One shared build with stdout captured satisfies all
      // five; each step keeps its own `test.step()` block. Only PRECOMPILE-006
      // (overwrite) genuinely needs a second build.
      const precompileSharedDir = await mkdtemp(join(tmpdir(), 'sovrium-precompile-reg-'))
      const precompileNestedDir = join(precompileSharedDir, 'precompiled-target')
      const precompileSharedPath = join(precompileNestedDir, 'output.css')
      const precompileOutputDir = join(precompileSharedDir, 'dist')

      try {
        // The nested target directory must NOT exist yet — PRECOMPILE-003 will
        // confirm that the build auto-created it.
        await expect(access(precompileNestedDir, constants.R_OK)).rejects.toThrow()

        const precompileOutput = await new Promise<string>((resolve, reject) => {
          const buf: string[] = []
          const proc = spawn(...sovriumArgv(['build']), {
            env: {
              ...process.env,
              APP_SCHEMA: JSON.stringify({
                name: 'precompile-regression-shared',
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    meta: { lang: 'en', title: 'Home', description: 'Home page' },
                    components: [],
                  },
                ],
                design: { colors: { primary: '#3B82F6' } },
              }),
              SOVRIUM_OUTPUT_DIR: precompileOutputDir,
              SOVRIUM_DATA_DIR: join(precompileSharedDir, '.sovrium'),
              SOVRIUM_CSS_FILE: precompileSharedPath,
            },
            stdio: 'pipe',
          })
          proc.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
          proc.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
          proc.on('exit', (code) =>
            code === 0 ? resolve(buf.join('')) : reject(new Error(`Exit ${code}: ${buf.join('')}`))
          )
          proc.on('error', reject)
        })

        await test.step('CLI-BUILD-PRECOMPILE-001: writes pre-compiled CSS to the configured path, stamp line first', async () => {
          const css = await readFile(precompileSharedPath, 'utf-8')
          expect(css.length).toBeGreaterThan(0)
          expect(css).toContain('tailwind')
          expect(css.split('\n')[0]).toMatch(PRECOMPILED_STAMP_LINE)
        })

        await test.step('CLI-BUILD-PRECOMPILE-003: auto-creates the .sovrium/ target directory', async () => {
          // The shared build exercised the auto-creation path. Verify the
          // nested directory and the pre-compiled file are now readable.
          await expectFileExists(precompileNestedDir)
          await expectFileExists(precompileSharedPath)
        })

        await test.step('CLI-BUILD-PRECOMPILE-002: pre-compiled CSS matches runtime compilation', async () => {
          const precompiledCSS = await readFile(precompileSharedPath, 'utf-8')
          const staticCSS = await readFile(
            join(precompileOutputDir, 'assets', 'output.css'),
            'utf-8'
          )
          expect(stylesheetBody(precompiledCSS)).toBe(stylesheetBody(staticCSS))
        })

        await test.step('CLI-BUILD-PRECOMPILE-004: SOVRIUM_CSS_FILE env var overrides default path', async () => {
          // The build wrote to the explicitly configured (non-default) path.
          const css = await readFile(precompileSharedPath, 'utf-8')
          expect(css.length).toBeGreaterThan(0)
        })

        await test.step('CLI-BUILD-PRECOMPILE-005: build logs the pre-compiled CSS path', async () => {
          // The build names the file it wrote, absolute path included, in its
          // user-visible output — `sovrium build` documents the line — so an
          // operator can confirm where a later `start` will look. The success
          // summary that follows static generation is printed too.
          expect(precompileOutput).toContain('Pre-compiled CSS written to')
          expect(precompileOutput).toContain(precompileSharedPath)
          expect(precompileOutput).toMatch(/Generated \d+ file/)
        })
      } finally {
        await rm(precompileSharedDir, { recursive: true, force: true })
      }

      await test.step('CLI-BUILD-PRECOMPILE-006: subsequent builds overwrite existing file', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-precompile-reg-006-'))
        try {
          const precompiledPath = join(tempDir, 'reused.css')

          const runBuild = async (name: string, color: string, dist: string) => {
            const appSchema = {
              name,
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en', title: 'Home', description: 'Home page' },
                  components: [],
                },
              ],
              design: { colors: { primary: color } },
            }

            await new Promise<void>((resolve, reject) => {
              const buf: string[] = []
              const proc = spawn(...sovriumArgv(['build']), {
                env: {
                  ...process.env,
                  APP_SCHEMA: JSON.stringify(appSchema),
                  SOVRIUM_OUTPUT_DIR: dist,
                  SOVRIUM_DATA_DIR: join(tempDir, '.sovrium'),
                  SOVRIUM_CSS_FILE: precompiledPath,
                },
                stdio: 'pipe',
              })
              proc.stdout?.on('data', (d: Buffer) => buf.push(d.toString()))
              proc.stderr?.on('data', (d: Buffer) => buf.push(d.toString()))
              proc.on('exit', (code) =>
                code === 0
                  ? resolve()
                  : reject(new Error(`Build failed (exit ${code}): ${buf.join('')}`))
              )
              proc.on('error', reject)
            })
          }

          await runBuild('precompile-overwrite-red', '#FF0000', join(tempDir, 'dist1'))
          const firstCSS = await readFile(precompiledPath, 'utf-8')
          await runBuild('precompile-overwrite-blue', '#0000FF', join(tempDir, 'dist2'))
          const secondCSS = await readFile(precompiledPath, 'utf-8')

          expect(secondCSS).not.toBe(firstCSS)
          expect(secondCSS.length).toBeGreaterThan(0)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-BUILD-PRECOMPILE-007: two builds of one config write the same stamp, a design change a different one', async () => {
        await expectStampsFollowEngineAndDesign('precompile-reg-007')
      })
    }
  )
})
