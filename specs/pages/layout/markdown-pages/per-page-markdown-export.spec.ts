/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for per-article Markdown content negotiation (the per-page `.md`)
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-013
 * Source: src/presentation/api/pages/markdown-export-routes.ts (the `.md`-suffix interceptor),
 *         src/presentation/render/markdown/markdown-page-resolver.ts
 *         (`readMarkdownFile` / `loadContentDirSource`)
 *
 * These specs lock the AI-native content-negotiation contract: every contentDir/docs article is
 * *automatically* also served as raw Markdown at `<article-url>.md` — the per-page twin of the
 * default-on whole-site `/llms-full.txt` surface, with NO opt-in config property. The optional
 * `Accept: text/markdown` secondary form serves the same raw body from the canonical article URL.
 *
 * Honest default (asserted below): the served `.md` body is the article's
 * markdown with its YAML frontmatter STRIPPED (starts at the `# H1`), matching
 * how `/llms-full.txt` concatenates frontmatter-stripped bodies — so a human or
 * agent grabbing the page gets clean content, not YAML metadata.
 *
 * Fixtures: the shared `specs/fixtures/content/docs` collection —
 * `getting-started.md` (title "Getting Started", body `# Getting Started …`).
 *
 * Access posture (S1): the `.md` surface exposes exactly the content already
 * public at the article URL; it inherits the article's access. The fixture
 * articles are public, so the happy path is 200; an unknown slug is a genuine
 * 404 (anti-enumeration, consistent with collection-not-found).
 *
 * contentDir.index twins (APP-PAGES-MARKDOWN-120..122, DEC-055): when a
 * collection declares `index`, the `.md` twins follow the canonical URL —
 * `<basePath>.md` (e.g. /docs.md) and `Accept: text/markdown` on the base
 * path serve the raw index Markdown, while the slugged `.md` twin (/docs/introduction.md) KEEPS
 * serving 200 for existing raw links (APP-PAGES-MARKDOWN-122). These specs use the dedicated
 * `specs/fixtures/content/docs-index/` collection.
 */

const DOCS_APP = {
  name: 'markdown-export-app',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename' as const,
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/**
 * An internal handbook served from the same fixture collection, withheld from
 * search with `meta.noindex`. The page's HTML carries the meta tag; its Markdown
 * twin has nowhere to carry it, which is what APP-PAGES-MARKDOWN-145/146 cover.
 */
const NOINDEX_DOCS_APP = {
  name: 'internal-handbook',
  pages: [
    {
      id: '1',
      name: 'handbook',
      path: '/handbook/:slug',
      meta: { title: 'Handbook', noindex: true },
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename' as const,
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/**
 * Index-bearing collection (DEC-055): `index: 'introduction'` makes the page
 * also serve /docs (the base path), so the `.md` twins follow the canonical
 * URL. Dedicated fixture collection — introduction / installation /
 * configuration, ordered by `order`.
 */
const DOCS_INDEX_APP = {
  name: 'markdown-export-index-app',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-index',
        slugFrom: 'filename' as const,
        index: 'introduction',
        sort: { field: 'order', direction: 'asc' as const },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/**
 * Bodies for the APP-PAGES-MARKDOWN criteria listed below, hoisted to module scope so
 * the @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly request: APIRequestContext
}

const runMd120 = async ({
  startServerWithSchema,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'request'>): Promise<void> => {
  // GIVEN: an index-bearing docs collection (index article = introduction)
  await startServerWithSchema(DOCS_INDEX_APP)

  // WHEN: the base path's `.md` twin is requested
  const response = await request.get('/docs.md')
  const body = await response.text()

  // THEN: the index article's raw markdown is served as text/markdown,
  // frontmatter-stripped (starts at the article's `# H1`)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/markdown')
  expect(body).toMatch(/^\s*# Introduction/)
  expect(body).toContain('Welcome to the documentation.')
  expect(body).not.toContain('category: Intro')
}

const runMd121 = async ({
  startServerWithSchema,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'request'>): Promise<void> => {
  // GIVEN: the same index-bearing docs collection
  await startServerWithSchema(DOCS_INDEX_APP)

  // WHEN: the base path is fetched with Accept: text/markdown (the
  // content-negotiation secondary form, at the canonical URL)
  const response = await request.get('/docs', {
    headers: { Accept: 'text/markdown' },
  })
  const body = await response.text()

  // THEN: the raw index markdown is returned (not the HTML docs shell)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/markdown')
  expect(body).toContain('# Introduction')
  expect(body.toLowerCase()).not.toContain('<!doctype html')
}

const runMd122 = async ({
  startServerWithSchema,
  request,
}: Pick<SpecContext, 'startServerWithSchema' | 'request'>): Promise<void> => {
  // GIVEN: the same index-bearing docs collection
  await startServerWithSchema(DOCS_INDEX_APP)

  // WHEN: the index article's SLUGGED `.md` twin is requested (an
  // existing raw link — only the HTML slugged URL 301s, never the `.md`)
  const response = await request.get('/docs/introduction.md')
  const body = await response.text()

  // THEN: it keeps serving the raw markdown with a 200 (compat contract — DEC-055)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/markdown')
  expect(body).toMatch(/^\s*# Introduction/)
}

/**
 * A members-only handbook: the same fixture collection behind `access:
 * 'authenticated'`. Its HTML, rendered for a session, is `private, no-cache`;
 * its Markdown must not be cacheable by a shared cache either.
 */
const MEMBERS_DOCS_APP = {
  name: 'members-handbook',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  pages: [
    {
      id: '1',
      name: 'handbook',
      path: '/handbook/:slug',
      access: 'authenticated' as const,
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename' as const,
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

/** APP-PAGES-MARKDOWN-148 — both Markdown forms carry the HTML's private policy. */
const expectRestrictedMarkdownKeptPrivate = async (request: APIRequestContext): Promise<void> => {
  const html = await request.get('/handbook/getting-started', { headers: { Accept: 'text/html' } })
  const twin = await request.get('/handbook/getting-started.md')
  const negotiated = await request.get('/handbook/getting-started', {
    headers: { Accept: 'text/markdown' },
  })

  // Control: the session was admitted to all three, and the HTML is private
  for (const response of [html, twin, negotiated]) expect(response.status()).toBe(200)
  expect(twin.headers()['content-type']).toContain('text/markdown')
  expect(negotiated.headers()['content-type']).toContain('text/markdown')
  expect(html.headers()['cache-control']).toBe('private, no-cache')

  // THEN: neither Markdown response may be stored by a shared cache
  expect(twin.headers()['cache-control']).toBe('private, no-cache')
  expect(negotiated.headers()['cache-control']).toBe('private, no-cache')
}

/**
 * APP-PAGES-MARKDOWN-163 — a public handbook one of whose articles gates
 * itself in its front matter (`access:` as a YAML block list naming admin).
 * Its `.md` twin is answered to the administrator who may open its page.
 */
const PEOPLE_HANDBOOK_APP = {
  name: 'corvel-people',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  pages: [
    {
      id: 'kb',
      name: 'kb',
      path: '/kb/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/corvel-people',
        slugFrom: 'filepath' as const,
      },
      markdown: { layout: 'docs' as const },
    },
  ],
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-013: per-page markdown export', () => {
  test(
    'APP-PAGES-MARKDOWN-099: GET /docs/:slug.md serves the raw markdown body as text/markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a contentDir docs collection over the shared fixture
      await startServerWithSchema(DOCS_APP)

      // WHEN: an agent (or human) requests the article's `.md` twin
      const response = await request.get('/docs/getting-started.md')
      const body = await response.text()

      // THEN: the raw markdown is served with a text/markdown content type…
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/markdown')

      // …and the honest default is a frontmatter-STRIPPED body that starts at
      // the article's `# H1` (clean content, no leading YAML), mirroring
      // /llms-full.txt.
      expect(body).toMatch(/^\s*# Getting Started/)
      expect(body).toContain('Welcome to the documentation')
      expect(body).not.toContain('category: Intro')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-100: GET /docs/:slug.md for an unknown slug returns HTTP 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same contentDir docs collection
      await startServerWithSchema(DOCS_APP)

      // WHEN: the `.md` twin of a slug that has no backing markdown file is requested
      const response = await request.get('/docs/this-page-does-not-exist.md')

      // THEN: it is a genuine 404 (anti-enumeration; consistent with the article
      // path's collection-not-found contract), never a stale 200 shell
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-101: Accept: text/markdown on the canonical article path serves the raw markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same contentDir docs collection
      await startServerWithSchema(DOCS_APP)

      // WHEN: the canonical article URL is fetched with an Accept: text/markdown
      // header (the optional secondary content-negotiation form)
      const response = await request.get('/docs/getting-started', {
        headers: { Accept: 'text/markdown' },
      })
      const body = await response.text()

      // THEN: the raw markdown body is returned (not the HTML article shell)
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/markdown')
      expect(body).toContain('# Getting Started')
      expect(body.toLowerCase()).not.toContain('<!doctype html')
    }
  )

  // ── contentDir.index: the `.md` twins follow the canonical URL ───────────

  test(
    'APP-PAGES-MARKDOWN-120: GET <basePath>.md serves the index article frontmatter-stripped markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an index-bearing docs collection (index article = introduction)
      // WHEN: the base path's `.md` twin is requested
      // THEN: the index article's raw markdown is served as text/markdown,
      await runMd120({ startServerWithSchema, request })
      // The workflow ends with the raw markdown still served, front matter stripped.
      expect(await (await request.get('/docs/introduction.md')).text()).not.toContain(
        'category: Intro'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-121: Accept: text/markdown on the base path serves the raw index markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same index-bearing docs collection
      // WHEN: the base path is fetched with Accept: text/markdown (the
      // THEN: the raw index markdown is returned (not the HTML docs shell)
      await runMd121({ startServerWithSchema, request })
      // The workflow ends with markdown, not an HTML document.
      expect(
        (await (await request.get('/docs/introduction.md')).text()).toLowerCase()
      ).not.toContain('<!doctype html')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-122: the slugged .md twin of the index article keeps serving 200',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same index-bearing docs collection
      // WHEN: the index article's SLUGGED `.md` twin is requested (an
      // THEN: it keeps serving the raw markdown with a 200 (compat contract,
      await runMd122({ startServerWithSchema, request })
      // The workflow ends with the exported body opening on its heading.
      expect(await (await request.get('/docs/introduction.md')).text()).toMatch(
        /^\s*# Introduction/
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION: the per-page .md surface serves raw markdown, 404s unknown slugs, and honors Accept negotiation',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      generateStaticSite,
      page,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema(DOCS_APP)

      await test.step('APP-PAGES-MARKDOWN-099: /docs/:slug.md serves frontmatter-stripped markdown as text/markdown', async () => {
        const response = await request.get('/docs/getting-started.md')
        const body = await response.text()
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('text/markdown')
        expect(body).toMatch(/^\s*# Getting Started/)
        expect(body).not.toContain('category: Intro')
      })

      await test.step('APP-PAGES-MARKDOWN-100: an unknown .md slug returns 404', async () => {
        const response = await request.get('/docs/this-page-does-not-exist.md')
        expect(response.status()).toBe(404)
      })

      await test.step('APP-PAGES-MARKDOWN-101: Accept: text/markdown returns the raw markdown from the article URL', async () => {
        const response = await request.get('/docs/getting-started', {
          headers: { Accept: 'text/markdown' },
        })
        const body = await response.text()
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('text/markdown')
        expect(body).toContain('# Getting Started')
      })

      // contentDir.index `.md` twins (DEC-055). 120, 121 and 122 are the steps below; 122 needs its
      // own server boot with the index-bearing DOCS_INDEX_APP rather than this regression's
      // DOCS_APP flow.

      await test.step('APP-PAGES-MARKDOWN-120: the .md export strips front matter from the served source', async () => {
        await runMd120({ startServerWithSchema, request })
      })

      await test.step('APP-PAGES-MARKDOWN-121: the .md export serves markdown, never an HTML document', async () => {
        await runMd121({ startServerWithSchema, request })
      })

      await test.step('APP-PAGES-MARKDOWN-122: the .md export opens on the document heading', async () => {
        await runMd122({ startServerWithSchema, request })
      })

      {
        await test.step('APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION-2: the Markdown twin is announced, built, kept out of the index when its page is, and cached per representation', async () => {
          await startServerWithSchema(DOCS_APP, { freshDatabase: true })
        })

        await test.step('APP-PAGES-MARKDOWN-143: the article head links its twin', async () => {
          await page.goto('/docs/getting-started')
          const alternate = page.locator('link[rel="alternate"][type="text/markdown"]')
          await expect(alternate).toHaveCount(1)
          expect(new URL((await alternate.getAttribute('href')) ?? '', page.url()).pathname).toBe(
            '/docs/getting-started.md'
          )
        })

        await test.step('APP-PAGES-MARKDOWN-147: both representations vary on Accept', async () => {
          for (const accept of ['text/html', 'text/markdown']) {
            const response = await request.get('/docs/getting-started', {
              headers: { Accept: accept },
            })
            expect((response.headers()['vary'] ?? '').toLowerCase()).toContain('accept')
          }
        })

        await test.step('APP-PAGES-MARKDOWN-144: the build writes the twin', async () => {
          const outputDir = await generateStaticSite(DOCS_APP)
          const body = await readFile(join(outputDir, 'docs', 'getting-started.md'), 'utf-8')
          expect(body).toMatch(/^\s*# Getting Started/)
        })

        await startServerWithSchema(NOINDEX_DOCS_APP)

        await test.step('APP-PAGES-MARKDOWN-145: a noindex twin carries X-Robots-Tag', async () => {
          const response = await request.get('/handbook/getting-started.md')
          expect(response.status()).toBe(200)
          expect(response.headers()['x-robots-tag']).toContain('noindex')
        })

        await test.step('APP-PAGES-MARKDOWN-146: a negotiated noindex response carries it too', async () => {
          const response = await request.get('/handbook/getting-started', {
            headers: { Accept: 'text/markdown' },
          })
          expect(response.headers()['x-robots-tag']).toContain('noindex')
        })
      }

      {
        await test.step('APP-PAGES-MARKDOWN-PER-PAGE-MARKDOWN-REGRESSION-3: a restricted page or article Markdown never reaches a shared cache', async () => {
          await startServerWithSchema(MEMBERS_DOCS_APP, { freshDatabase: true })
          await createAuthenticatedUser({
            email: 'member@example.com',
            password: 'Member-Pass-2026',
            name: 'Handbook Member',
          })
        })

        await test.step('APP-PAGES-MARKDOWN-148: both Markdown forms are private, like the HTML', async () => {
          await expectRestrictedMarkdownKeptPrivate(request)
        })

        await test.step('APP-PAGES-MARKDOWN-163: an article gated by its front matter is private too', async () => {
          await startServerWithSchema(PEOPLE_HANDBOOK_APP)
          await createAuthenticatedAdmin({
            email: 'hannah.okafor@corvel.example',
            name: 'Hannah Okafor',
          })
          const twin = await request.get('/kb/people/succession.md')
          expect(twin.status()).toBe(200)
          expect(twin.headers()['cache-control']).toBe('private, no-cache')
        })
      }
    }
  )

  // ── Discovery, static parity, indexing and caching ──────────

  test(
    'APP-PAGES-MARKDOWN-143: the article head links the Markdown twin of that same article',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: the docs collection over the shared fixture
      await startServerWithSchema(DOCS_APP)

      // WHEN: an agent opens the article's HTML
      await page.goto('/docs/getting-started')

      // THEN: exactly one Markdown alternate is announced…
      const alternate = page.locator('link[rel="alternate"][type="text/markdown"]')
      await expect(alternate).toHaveCount(1)
      const href = (await alternate.getAttribute('href')) ?? ''
      expect(new URL(href, page.url()).pathname).toBe('/docs/getting-started.md')

      // …and it resolves to the article's own Markdown, not another article's
      const twin = await request.get(new URL(href, page.url()).pathname)
      expect(twin.status()).toBe(200)
      expect(await twin.text()).toMatch(/^\s*# Getting Started/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-144: sovrium build writes the Markdown twin of each article at the address the server answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the docs collection, built for a static host
      const outputDir = await generateStaticSite(DOCS_APP)

      // WHEN: the build output is inspected at the twin's address
      const twinPath = join(outputDir, 'docs', 'getting-started.md')

      // THEN: the twin exists, beside the article's HTML, with the frontmatter-stripped body
      expect(existsSync(twinPath)).toBe(true)
      const body = await readFile(twinPath, 'utf-8')
      expect(body).toMatch(/^\s*# Getting Started/)
      expect(body).toContain('Welcome to the documentation')
      expect(body).not.toContain('category: Intro')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-145: the .md twin of an article on a noindex page answers with X-Robots-Tag: noindex',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an internal handbook served from a content directory and withheld from search
      await startServerWithSchema(NOINDEX_DOCS_APP)

      // WHEN: a crawler fetches an article's Markdown twin
      const response = await request.get('/handbook/getting-started.md')

      // THEN: the twin is served (the positive control)…
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/markdown')
      // …with the header that carries noindex where no meta tag can
      expect(response.headers()['x-robots-tag']).toContain('noindex')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-146: an Accept: text/markdown response for a noindex article answers with X-Robots-Tag: noindex',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same withheld handbook
      await startServerWithSchema(NOINDEX_DOCS_APP)

      // WHEN: a crawler negotiates Markdown at the canonical article address
      const response = await request.get('/handbook/getting-started', {
        headers: { Accept: 'text/markdown' },
      })

      // THEN: the Markdown is served and carries the noindex header too
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/markdown')
      expect(response.headers()['x-robots-tag']).toContain('noindex')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-147: both representations of a negotiable article URL carry Vary: Accept',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the public docs collection, behind whatever cache the operator runs
      await startServerWithSchema(DOCS_APP)

      // WHEN: the same address is fetched as a browser and as an agent
      const html = await request.get('/docs/getting-started', {
        headers: { Accept: 'text/html' },
      })
      const markdown = await request.get('/docs/getting-started', {
        headers: { Accept: 'text/markdown' },
      })

      // THEN: the two bodies differ (the positive control)…
      expect(html.headers()['content-type']).toContain('text/html')
      expect(markdown.headers()['content-type']).toContain('text/markdown')
      // …and both tell a cache that the body depends on Accept
      for (const response of [html, markdown]) {
        const vary = (response.headers()['vary'] ?? '')
          .split(',')
          .map((value) => value.trim().toLowerCase())
        expect(vary).toContain('accept')
      }
    }
  )

  test(
    'APP-PAGES-MARKDOWN-148: the Markdown of a page restricted by access carries the same private, no-cache policy as its HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: a members-only handbook, and a signed-in member
      await startServerWithSchema(MEMBERS_DOCS_APP)
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'Member-Pass-2026',
        name: 'Handbook Member',
      })

      // WHEN: the member fetches an article as HTML, as its .md twin, and by
      //       negotiating Markdown at the article address
      // THEN: all three are private, no-cache, so no shared
      //       cache keeps them
      await expectRestrictedMarkdownKeptPrivate(request)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-163: an article gated by its front matter gives its Markdown to the readers its page admits, privately, and never to the build',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, generateStaticSite, page, createAuthenticatedAdmin }) => {
      // GIVEN: the public people handbook, whose succession plan names admin only
      await startServerWithSchema(PEOPLE_HANDBOOK_APP)

      // WHEN: an anonymous reader asks for its Markdown
      const anonymous = await page.request.get('/kb/people/succession.md')

      // THEN: it does not exist for them
      expect(anonymous.status()).toBe(404)
      expect(await anonymous.text()).not.toContain('the finance lead covers the role')

      // WHEN: an administrator asks for it
      await createAuthenticatedAdmin({
        email: 'hannah.okafor@corvel.example',
        name: 'Hannah Okafor',
      })
      const admitted = await page.request.get('/kb/people/succession.md')

      // THEN: they read it, and no shared cache may keep it
      expect(admitted.status()).toBe(200)
      expect(admitted.headers()['content-type']).toContain('text/markdown')
      expect(await admitted.text()).toContain('the finance lead covers the role')
      expect(admitted.headers()['cache-control']).toBe('private, no-cache')

      // AND (control): the public welcome article's Markdown stays shareable
      const welcome = await page.request.get('/kb/welcome/welcome.md')
      expect(welcome.status()).toBe(200)
      expect(welcome.headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: the handbook is built for a static host
      const outputDir = await generateStaticSite(PEOPLE_HANDBOOK_APP)

      // THEN: the public article's twin is written, and no gated article's is
      expect(existsSync(join(outputDir, 'kb', 'welcome', 'welcome.md'))).toBe(true)
      for (const slug of ['salary-bands', 'headcount-plan', 'succession']) {
        expect(existsSync(join(outputDir, 'kb', 'people', `${slug}.md`)), slug).toBe(false)
      }
    }
  )
})
