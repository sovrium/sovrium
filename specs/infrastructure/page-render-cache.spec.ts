/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E specs for the static page-output cache (`ECO_PAGE_CACHE`).
 *
 * Implemented by `renderWithCache` in
 * `src/presentation/api/pages/page-routes.ts` plus the
 * `page-cache-service` store and the `isPageCacheable` Domain predicate.
 *
 * Feature: US-INFRASTRUCTURE-PAGE-RENDER-CACHE.
 *
 * Observable contract — every page response carries:
 *  - `X-Render-Cache`: `hit` | `miss` | `bypass`
 *  - `Cache-Control`: `public, max-age=300` (hit/miss);
 *    `public, max-age=60, stale-while-revalidate=300` for an ANONYMOUS bypass
 *    of a non-cacheable path (browsers/CDNs may briefly share the render);
 *    `private, no-cache` when a session or preview personalises the render,
 *    or when the operator turned the cache off (`ECO_PAGE_CACHE=off`).
 *
 * A static, request-invariant page is rendered once for anonymous visitors
 * and served from memory thereafter. Dynamic pages, authenticated requests,
 * and `ECO_PAGE_CACHE=off` all bypass the cache and render fresh.
 *
 * ## Content pages (STATIC-PAGE-CACHE-006..008)
 *
 * A docs zone's only out-of-schema input is a directory of markdown files. The
 * three specs below lock a THIRD cacheability verdict — `content` — for pages
 * whose only tripped signals are that filesystem-backed set: they cache like a
 * static page, but their cache key is extended by a **corpus checksum** (a
 * per-request stat-scan of the `contentDir` — sorted `(path, mtimeMs, size)`
 * tuples), so editing, adding or removing a markdown file invalidates the
 * entry immediately and deterministically.
 *
 * The relaxation must NEVER widen silently: a `:param` page WITHOUT a
 * `contentDir` has no corpus to checksum and therefore stays `dynamic`
 * (STATIC-PAGE-CACHE-008 pins that boundary alongside the relaxation, in one
 * app, so loosening one fails the other).
 */

/**
 * Frontmatter + body for one article of the throwaway docs corpus the content
 * -page specs boot against. A temp directory (rather than a committed fixture)
 * is deliberate: STATIC-PAGE-CACHE-007 REWRITES a file mid-test, which must
 * never mutate a fixture other specs count against.
 */
const article = (title: string, order: number, body: string): string =>
  ['---', `title: ${title}`, 'section: Handbook', `order: ${order}`, '---', '', body, ''].join('\n')

/** The article body STATIC-PAGE-CACHE-007 replaces to force an invalidation. */
const OVERVIEW_BODY_BEFORE = '# Overview\n\nThe handbook opens with a short orientation.'

/**
 * The replacement body. Deliberately a DIFFERENT LENGTH from the original: the
 * corpus checksum folds in each file's `size` as well as its `mtimeMs`, so a
 * same-millisecond rewrite still changes the checksum.
 */
const OVERVIEW_BODY_AFTER =
  '# Overview\n\nThe handbook now opens with a rewritten orientation that says considerably more about the collection than the first draft did.'

/**
 * Create a throwaway project folder holding a `handbook/` markdown collection,
 * and return the collection's path. The server reads it through
 * {@link cachedHandbookEnv}, which names the project folder.
 */
async function createHandbookCorpus(): Promise<string> {
  const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-page-cache-content-'))
  const directory = join(projectDir, 'handbook')
  await mkdir(directory)
  await writeFile(join(directory, 'overview.md'), article('Overview', 1, OVERVIEW_BODY_BEFORE))
  await writeFile(
    join(directory, 'installation.md'),
    article('Installation', 2, '# Installation\n\nInstall the handbook toolchain in two steps.')
  )
  return directory
}

/** The page cache on, content read from the folder that holds the collection. */
const cachedHandbookEnv = (directory: string) => ({
  ECO_PAGE_CACHE: 'on',
  SOVRIUM_CONTENT_DIR: dirname(directory),
})

/**
 * A `contentDir`-backed docs page — the `content` cacheability candidate. Its
 * only non-static signals are `contentDir`, `markdown` and the `:param*` route
 * that the collection itself backs.
 */
const handbookPage = {
  name: 'Handbook',
  path: '/handbook/:path*',
  components: [],
  contentDir: {
    directory: 'handbook',
    slugFrom: 'filepath' as const,
    sort: { field: 'order', direction: 'asc' as const },
    nav: { enabled: true, labelFrom: 'title' },
  },
  markdown: { layout: 'docs' as const },
}

/**
 * A `:param` page with NO `contentDir` — nothing to checksum, so it must bypass
 * where a `content` page caches.
 *
 * The param is lowercase (`:report`, not `:reportId`): AppSchema's page-`path`
 * pattern admits only lowercase letters, digits, `-`, `_`, `:`, `*` and `/`, so
 * a camelCase param makes the whole config fail to decode and the server never
 * boots. Only the `:param` SHAPE matters to this criterion.
 */
const reportPage = {
  name: 'Report',
  path: '/reports/:report',
  components: [{ type: 'text', content: 'Report' }],
}

/** A fully static, request-invariant page — the prime cache candidate. */
const aboutPage = {
  name: 'About',
  path: '/about',
  components: [{ type: 'text', content: 'About Sovrium' }],
}

/** A dynamic-route page — the `:param` segment makes it non-cacheable. */
const docPage = {
  name: 'Doc',
  path: '/docs/:topic',
  components: [{ type: 'text', content: 'Documentation' }],
}

/** A presence-enabled page — real-time per-user feature, non-cacheable. */
const livePage = {
  name: 'Live',
  path: '/live',
  presence: true,
  components: [{ type: 'text', content: 'Live page' }],
}

/**
 * GET `path` on the fixture listener as a request addressed to `host`. The
 * hosts are `.localhost` names: a loopback server with no BASE_URL and no
 * declared proxy answers only names that point at the machine itself.
 */
const getAddressedTo = async (
  origin: string,
  path: string,
  host: string
): Promise<{ readonly cache: string | undefined; readonly body: string }> => {
  const { hostname, port } = new URL(origin)
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { hostname, port, path, method: 'GET', headers: { host, accept: 'text/html' } },
      (incoming) => {
        const chunks: Buffer[] = []
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', () =>
          resolve({
            cache: incoming.headers['x-render-cache'] as string | undefined,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        )
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

/**
 * An anonymous browser context with its own HTTP cache, addressed to `origin`.
 * Its cache honours `Cache-Control` exactly as a visitor's browser does, which
 * is what the "next visit" specs (STATIC-PAGE-CACHE-016/017) observe.
 */
const openVisitor = async (
  browser: Browser,
  origin: string
): Promise<{ readonly visitor: Page; readonly close: () => Promise<void> }> => {
  const context = await browser.newContext({ baseURL: origin })
  const visitor = await context.newPage()
  return { visitor, close: () => context.close() }
}

// ── Byte budget and eviction (STATIC-PAGE-CACHE-020..022) ─────────────────

/** `ECO_PAGE_CACHE_MAX_MB=1`, in bytes: the smallest budget an operator can set. */
const ONE_MIB = 1024 * 1024

/**
 * One long-form article of the reading-room corpus. Each one renders to roughly
 * 300 KB of HTML, so a one-megabyte budget holds three of them beside the small
 * home page and never four: the size precondition every eviction spec asserts
 * before reading anything into a hit or a miss.
 */
const readingRoomArticle = (number: number) => ({
  name: `Article ${number}`,
  path: `/articles/field-notes-${number}`,
  components: [
    { type: 'text' as const, element: 'h1' as const, content: `Field notes, part ${number}` },
    {
      type: 'text' as const,
      element: 'p' as const,
      content: `Part ${number}. ${'The archive keeps every season of field notes, from the first survey of the river banks to the last count of the migrating birds. '.repeat(2300)}`,
    },
  ],
})

/** The six articles of the corpus: twice what the budget can hold at once. */
const readingRoomArticles = [1, 2, 3, 4, 5, 6].map(readingRoomArticle)

/** The small home page every visitor returns to between two articles. */
const readingRoomHome = {
  name: 'Home',
  path: '/',
  components: [{ type: 'text' as const, element: 'h1' as const, content: 'The reading room' }],
}

/** A page written in French, Japanese and an emoji: several UTF-8 bytes per character. */
const travelJournalPage = {
  name: 'Journal',
  path: '/journal',
  components: [
    { type: 'text' as const, element: 'h1' as const, content: 'Carnet de voyage — 旅の記録 🌸' },
    {
      type: 'text' as const,
      element: 'p' as const,
      content:
        'À Kyōto, l’été dernier, nous avons goûté un thé matcha très amer. 京都の夏はとても暑かったです。 Le soir, les lanternes s’allumaient une à une 🏮.',
    },
  ],
}

/**
 * Assert the corpus has the shape the eviction specs rely on: every article is
 * more than a quarter of the budget, and three of them plus the home page still
 * fit within it. A renderer change that shrank or grew the articles would
 * otherwise turn every hit and miss below into a statement about the corpus
 * rather than about the cache.
 */
const expectThreeArticlesFitAndFourDoNot = (
  articleBytes: readonly number[],
  homeBytes: number
): void => {
  for (const bytes of articleBytes) {
    expect(bytes).toBeGreaterThan(ONE_MIB / 4)
  }
  const largestThree = [...articleBytes].toSorted((a, b) => b - a).slice(0, 3)
  expect(largestThree.reduce((total, bytes) => total + bytes, homeBytes)).toBeLessThanOrEqual(
    ONE_MIB
  )
}

// ── Pages whose output depends on who reads them (STATIC-PAGE-CACHE-023..026) ──
//
// The server only ever caches the anonymous render, and a signed-in request
// renders fresh. A page whose output differs by
// session (a component shown only to signed-in or only to signed-out readers, a
// role or `$user.*` gate, the `auth.landingPath` page that sends a signed-in
// reader on, a navigation item shown only once signed in)
// is revalidated on every visit (`public, no-cache` and a
// validator), so the visit after a sign-in asks first and gets the signed-in
// render; a page whose output does not depend on the session keeps
// `public, max-age=300`, which each spec pins beside it.

const SESSION_PAGE_AUTH = { strategies: [{ type: 'emailAndPassword' as const }] }

/** The same sign-in, with API keys a script can call with. */
const API_KEY_PAGE_AUTH = { ...SESSION_PAGE_AUTH, apiKeys: true }

/** A desk-booking page whose call to action depends on being signed in. */
const deskBookingPage = {
  name: 'Desks',
  path: '/desks',
  components: [
    { type: 'text', element: 'h1', content: 'Harbour office desks' },
    { type: 'text', content: 'Your desk is ready', visibility: { when: 'authenticated' } },
    { type: 'text', content: 'Sign in to book a desk', visibility: { when: 'unauthenticated' } },
  ],
}

/** An operations page with a block for one role and one for a `$user.*` condition. */
const operationsDeskPage = {
  name: 'Operations',
  path: '/operations',
  components: [
    { type: 'text', element: 'h1', content: 'Operations desk' },
    { type: 'text', content: 'Operator tools', visibility: { roles: ['admin'] } },
    {
      type: 'text',
      content: 'Members with a verified address',
      visibility: { condition: { field: '$user.emailVerified', operator: 'eq', value: true } },
    },
  ],
}

/** A help page whose command lists one item only to a signed-in reader. */
const helpCentrePage = {
  name: 'Help',
  path: '/help',
  components: [
    { type: 'text', element: 'h1', content: 'Help centre' },
    {
      type: 'command',
      props: { id: 'help-commands' },
      groups: [
        {
          label: 'Go to',
          items: [
            { label: 'Pricing', href: '/pricing' },
            { label: 'My bookings', href: '/bookings', visibility: { when: 'authenticated' } },
          ],
        },
      ],
    },
  ],
}

/** The headers a revalidated anonymous render carries, and its validator. */
const expectRevalidated = (response: { headers: () => Record<string, string> }): string => {
  expect(response.headers()['cache-control']).toBe('public, no-cache')
  const entityTag = response.headers()['etag'] ?? ''
  expect(entityTag).toMatch(/^W\/".+"$/)
  return entityTag
}

/** The reading room's librarian, who publishes the notes. */
const LIBRARIAN = {
  email: 'margaux@mediatheque.example',
  password: 'Mediatheque-2026!',
  name: 'Margaux Petit',
}

// The reading room's book page: a count of the book's notes, and a
// second page drawing its thread only once it has a note
const READING_ROOM = {
  name: 'reading-room',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'books',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: {
        read: 'all' as const,
        create: 'authenticated' as const,
        comment: 'authenticated' as const,
      },
      // A visitor reads the notes: the thread is open to guests
      comments: { guestComments: true },
    },
  ],
  pages: [
    {
      name: 'book',
      path: '/book',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Les Misérables' },
        {
          type: 'comments' as const,
          display: 'count' as const,
          table: 'books',
          recordId: '1',
        },
      ],
    },
    {
      name: 'notes',
      path: '/notes',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Reading notes' },
        {
          type: 'comments' as const,
          table: 'books',
          recordId: '1',
          title: 'Reading notes',
          hideWhenEmpty: true,
        },
      ],
    },
  ],
} as const

/** The reading room's fixtures a revalidation check needs. */
interface ReadingRoomVisit {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: typeof READING_ROOM,
    options: { readonly env: Readonly<Record<string, string>>; readonly freshDatabase: true }
  ) => Promise<unknown>
  readonly createAuthenticatedUser: (user: typeof LIBRARIAN) => Promise<unknown>
  readonly signIn: (user: typeof LIBRARIAN) => Promise<unknown>
  readonly signOut: () => Promise<unknown>
}

/**
 * The book with one note, read by an anonymous visitor: the count page and the
 * notes page are kept by no server cache, revalidated downstream with the page
 * cache on (private with it off), and the visit after a second note reads it.
 */
async function expectCommentPagesRevalidated(
  ecoPageCache: 'on' | 'off',
  { request, startServerWithSchema, createAuthenticatedUser, signIn, signOut }: ReadingRoomVisit
): Promise<void> {
  // GIVEN: the book with one note, read by an anonymous visitor
  await startServerWithSchema(READING_ROOM, {
    env: { ECO_PAGE_CACHE: ecoPageCache },
    freshDatabase: true,
  })
  await createAuthenticatedUser(LIBRARIAN)
  await request.post('/api/tables/books/records', { data: { title: 'Les Misérables' } })
  await request.post('/api/tables/books/records/1/comments', {
    data: { content: 'Chapter on the sewers: skim it on a first read.' },
  })
  await signOut()

  // WHEN: the visitor reads the count page, then the notes page, which is
  // hidden-while-empty but has a note
  const count = await request.get('/book')
  const notes = await request.get('/notes')

  // THEN: neither is kept by the server; with the cache on, both may be
  // kept downstream only on condition of asking first (with it off, every
  // render is private and never kept, which the server already did)
  expect(count.status()).toBe(200)
  expect(count.headers()['x-render-cache']).toBe('bypass')
  expect(notes.headers()['x-render-cache']).toBe('bypass')
  const countTag =
    ecoPageCache === 'on'
      ? expectRevalidated(count)
      : (expect(count.headers()['cache-control']).toBe('private, no-cache'), '')
  if (ecoPageCache === 'on') expectRevalidated(notes)
  expect(await count.text()).toContain('1 comment')

  // WHEN: a second note is published, and the visitor comes back holding
  // the copy she was sent
  await signIn(LIBRARIAN)
  await request.post('/api/tables/books/records/1/comments', {
    data: { content: 'The Waterloo chapter is a book of its own.' },
  })
  await signOut()
  const again = await request.get('/book', { headers: { 'If-None-Match': countTag } })

  // THEN: the copy no longer validates, and the page reads the new count
  expect(again.status()).toBe(200)
  expect(await again.text()).toContain('2 comments')
}

test.describe('US-INFRASTRUCTURE-PAGE-RENDER-CACHE: static page-output cache', () => {
  test(
    'STATIC-PAGE-CACHE-001: a static page is rendered once, then served from cache',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a Sovrium app with one static page and the cache enabled
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [aboutPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: the page is requested for the first time (anonymous)
      const first = await request.get('/about')

      // THEN: it is freshly rendered, stored, and marked cacheable
      expect(first.status()).toBe(200)
      expect(first.headers()['x-render-cache']).toBe('miss')
      expect(first.headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: the same page is requested again (anonymous)
      const second = await request.get('/about')

      // THEN: it is served from the cache with a byte-identical body
      expect(second.status()).toBe(200)
      expect(second.headers()['x-render-cache']).toBe('hit')
      expect(second.headers()['cache-control']).toBe('public, max-age=300')
      expect(await second.text()).toBe(await first.text())
    }
  )

  test(
    'STATIC-PAGE-CACHE-002: a dynamic-route page always renders fresh (bypass)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a page whose path carries a `:param` dynamic segment
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [docPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: the dynamic route is requested
      const response = await request.get('/docs/intro')

      // THEN: the server never caches it — but the anonymous render is
      // briefly shareable downstream (browser/CDN)
      expect(response.status()).toBe(200)
      expect(response.headers()['x-render-cache']).toBe('bypass')
      expect(response.headers()['cache-control']).toBe(
        'public, max-age=60, stale-while-revalidate=300'
      )
    }
  )

  test(
    'STATIC-PAGE-CACHE-003: a presence-enabled page always renders fresh (bypass)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a page with real-time presence enabled
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [livePage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: the page is requested
      const response = await request.get('/live')

      // THEN: presence makes the page non-cacheable — always bypass
      expect(response.status()).toBe(200)
      expect(response.headers()['x-render-cache']).toBe('bypass')
    }
  )

  test(
    'STATIC-PAGE-CACHE-004: ECO_PAGE_CACHE=off disables the cache for static pages',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app with a static page but the cache turned off
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [aboutPage] },
        { env: { ECO_PAGE_CACHE: 'off' } }
      )

      // WHEN: the static page is requested twice
      const first = await request.get('/about')
      const second = await request.get('/about')

      // THEN: every request renders fresh — never a cache hit
      expect(first.headers()['x-render-cache']).toBe('bypass')
      expect(second.headers()['x-render-cache']).toBe('bypass')
      expect(second.headers()['cache-control']).toBe('private, no-cache')
    }
  )

  test(
    'STATIC-PAGE-CACHE-005: an authenticated request bypasses the cache',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app with a static page and an authenticated user
      await startAuthenticatedServerWithSchema(
        { name: 'page-cache-app', pages: [aboutPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await createAuthenticatedUser({
        email: 'cache-user@example.com',
        password: 'test-password-123',
        name: 'Cache User',
      })

      // WHEN: the static page is requested while signed in
      const response = await request.get('/about')

      // THEN: the cache is bypassed — it only ever serves anonymous requests
      expect(response.status()).toBe(200)
      expect(response.headers()['x-render-cache']).toBe('bypass')
      expect(response.headers()['cache-control']).toBe('private, no-cache')
    }
  )

  // ── Content pages ──────────────────────────────────────────────────

  test(
    'STATIC-PAGE-CACHE-006: a contentDir docs page is rendered once, then served from cache',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app whose only page is a contentDir-backed docs collection —
      // its sole out-of-schema input is the markdown directory on disk
      const directory = await createHandbookCorpus()
      try {
        await startServerWithSchema(
          { name: 'page-cache-app', pages: [handbookPage] },
          { env: cachedHandbookEnv(directory) }
        )

        // WHEN: an article is requested for the first time (anonymous)
        const first = await request.get('/handbook/overview')

        // THEN: it is freshly rendered and STORED
        expect(first.status()).toBe(200)
        expect(first.headers()['x-render-cache']).toBe('miss')
        expect(first.headers()['cache-control']).toBe('public, max-age=300')
        expect(await first.text()).toContain('short orientation')

        // WHEN: the same article is requested again with the corpus untouched
        const second = await request.get('/handbook/overview')

        // THEN: the corpus checksum is unchanged, so the key resolves to the
        // stored entry and the body is byte-identical
        expect(second.status()).toBe(200)
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect(second.headers()['cache-control']).toBe('public, max-age=300')
        expect(await second.text()).toBe(await first.text())
      } finally {
        await rm(dirname(directory), { recursive: true, force: true })
      }
    }
  )

  test(
    'STATIC-PAGE-CACHE-007: editing a markdown file invalidates the cached content page',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a cached contentDir article (miss, then hit)
      const directory = await createHandbookCorpus()
      try {
        await startServerWithSchema(
          { name: 'page-cache-app', pages: [handbookPage] },
          { env: cachedHandbookEnv(directory) }
        )

        const first = await request.get('/handbook/overview')
        expect(first.headers()['x-render-cache']).toBe('miss')
        const cached = await request.get('/handbook/overview')
        expect(cached.headers()['x-render-cache']).toBe('hit')
        expect(await cached.text()).toContain('short orientation')

        // WHEN: the backing markdown file is rewritten on disk — no restart, no
        // schema edit, so the app render-checksum is IDENTICAL and only the
        // corpus checksum can notice
        await writeFile(join(directory, 'overview.md'), article('Overview', 1, OVERVIEW_BODY_AFTER))

        // THEN: the corpus checksum changes, so the next request misses the
        // cache and serves the NEW prose — never the stale render
        const afterEdit = await request.get('/handbook/overview')
        expect(afterEdit.status()).toBe(200)
        expect(afterEdit.headers()['x-render-cache']).toBe('miss')
        const afterEditBody = await afterEdit.text()
        expect(afterEditBody).toContain('rewritten orientation')
        expect(afterEditBody).not.toContain('short orientation')

        // AND: the re-rendered article is itself cached under the new checksum
        const reCached = await request.get('/handbook/overview')
        expect(reCached.headers()['x-render-cache']).toBe('hit')
        expect(await reCached.text()).toContain('rewritten orientation')
      } finally {
        await rm(dirname(directory), { recursive: true, force: true })
      }
    }
  )

  test(
    'STATIC-PAGE-CACHE-008: a :param page without a contentDir still bypasses the cache',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: ONE app carrying both shapes — a contentDir-backed collection
      // (eligible for the `content` verdict) and a bare `:param` page with no
      // corpus behind it. Pairing them in a single app is the point: the
      // relaxation must apply to one and not leak to the other.
      const directory = await createHandbookCorpus()
      try {
        await startServerWithSchema(
          { name: 'page-cache-app', pages: [handbookPage, reportPage] },
          { env: cachedHandbookEnv(directory) }
        )

        // WHEN: the contentDir article is requested twice
        const contentMiss = await request.get('/handbook/installation')
        const contentHit = await request.get('/handbook/installation')

        // THEN: it caches — the `content` verdict applies
        expect(contentMiss.headers()['x-render-cache']).toBe('miss')
        expect(contentHit.headers()['x-render-cache']).toBe('hit')

        // WHEN: the corpus-less `:param` page is requested twice
        const paramFirst = await request.get('/reports/q3-2026')
        const paramSecond = await request.get('/reports/q3-2026')

        // THEN: it still bypasses on EVERY request — there is no corpus to
        // checksum, so nothing can prove its render is invariant
        expect(paramFirst.status()).toBe(200)
        expect(paramFirst.headers()['x-render-cache']).toBe('bypass')
        expect(paramFirst.headers()['cache-control']).toBe(
          'public, max-age=60, stale-while-revalidate=300'
        )
        expect(paramSecond.headers()['x-render-cache']).toBe('bypass')
      } finally {
        await rm(dirname(directory), { recursive: true, force: true })
      }
    }
  )

  /**
   * STATIC-PAGE-CACHE-009 — the cache key names no host, so the stored
   * document must name none either. A page whose sharing image is a site path
   * is stored WITHOUT an origin and made absolute per response: the second
   * host's visitors must see their own host, not the first requester's.
   */
  const launchPage = {
    name: 'launch',
    path: '/launch',
    meta: {
      lang: 'en-US',
      title: 'Spring launch',
      description: 'Our spring release, in one page',
      openGraph: {
        type: 'website' as const,
        title: 'Spring launch',
        description: 'Our spring release, in one page',
        image: '/og/spring-launch.png',
      },
    },
    components: [{ type: 'text' as const, element: 'h1' as const, content: 'Spring launch' }],
  }

  test(
    'STATIC-PAGE-CACHE-009: a cached page names each requesting host in its og:image, never the first one',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a cacheable page whose sharing image is a site path
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [aboutPage, launchPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await page.goto('/about')
      const { origin } = new URL(page.url())

      // WHEN: the page is first rendered for a visitor of launch.acme.localhost
      const first = await getAddressedTo(origin, '/launch', 'launch.acme.localhost')

      // THEN: it is rendered fresh, and its image names that host
      expect(first.cache).toBe('miss')
      expect(first.body).toContain(
        '<meta property="og:image" content="http://launch.acme.localhost/og/spring-launch.png"'
      )

      // WHEN: a visitor of news.acme.localhost is served the same page
      const second = await getAddressedTo(origin, '/launch', 'news.acme.localhost')

      // THEN: it comes from the cache, with the image on their own host
      expect(second.cache).toBe('hit')
      expect(second.body).toContain(
        '<meta property="og:image" content="http://news.acme.localhost/og/spring-launch.png"'
      )
      expect(second.body).not.toContain('launch.acme.localhost')
    }
  )

  // ── Reused templates and breakpoint children (STATIC-PAGE-CACHE-010..015) ──
  //
  // The cacheability verdict reads the page AS AUTHORED: a component placed
  // through `$ref` / `component` is a pointer into `app.components`, and a
  // breakpoint's `responsive.<bp>.children` is a second child list beside
  // `children`. Every per-request input the verdict knows how to see — a
  // `dataSource`, a form starting from `$query.*`, a `$app.origin` string — must
  // be seen there too, because the renderer expands and renders both. `-010` is
  // the guard on the other side: a template that reads nothing outside the
  // schema must keep caching, so an app that reuses a component does not lose
  // the cache.

  /** A table of campaign sign-ups, the form below writes to it. */
  const leadsTable = {
    id: 1,
    name: 'leads',
    fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  }

  /** A lead form whose `campaign` field starts from the visitor's `?campaign=`. */
  const campaignLeadForm = {
    id: 1,
    name: 'lead',
    title: 'Stay in the loop',
    submitTo: { table: 'leads' },
    fields: [
      { kind: 'table-field' as const, column: 'email', required: true },
      { kind: 'standalone' as const, name: 'campaign', inputType: 'short-text' as const },
    ],
    prefill: { campaign: '$query.campaign' },
  }

  /** A table of public announcements, read by the feed below. */
  const announcementsTable = {
    id: 2,
    name: 'announcements',
    fields: [{ id: 1, name: 'headline', type: 'single-line-text' as const }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  }

  /** The announcement feed: one row of SSR output per record. */
  const announcementFeed = (id: string) => ({
    type: 'list' as const,
    props: { id },
    dataSource: { table: 'announcements' },
    children: [{ type: 'text' as const, content: '$record.headline' }],
  })

  /** A hero template whose only inputs are the vars its reference passes. */
  const pricingHeroTemplate = {
    name: 'pricing-hero',
    type: 'container' as const,
    children: [
      { type: 'text' as const, element: 'h1' as const, content: '$title' },
      { type: 'text' as const, element: 'p' as const, content: '$tagline' },
    ],
  }

  /** A pricing page composed from that template — request-invariant. */
  const pricingPage = {
    name: 'Pricing',
    path: '/pricing',
    components: [
      {
        $ref: 'pricing-hero',
        vars: { title: 'Simple pricing', tagline: 'One plan, every feature' },
      },
    ],
  }

  test(
    'STATIC-PAGE-CACHE-010: a page built from a template that reads nothing outside the schema is still cached',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a pricing page composed from a reusable hero template whose only
      // inputs are its own vars
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          components: [pricingHeroTemplate],
          pages: [pricingPage],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: the page is requested twice by anonymous visitors
      const first = await request.get('/pricing')
      const second = await request.get('/pricing')

      // THEN: the first render is stored and the second is served from memory
      expect(first.headers()['x-render-cache']).toBe('miss')
      expect(await first.text()).toContain('Simple pricing')
      expect(second.headers()['x-render-cache']).toBe('hit')
      expect(await second.text()).toBe(await first.text())
    }
  )

  test(
    'STATIC-PAGE-CACHE-011: a template embedding a form that starts from the visitor query never serves one visitor query to the next',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a launch page whose sign-up block is a reusable template, and
      // the template embeds the lead form that prefills `campaign` from
      // `?campaign=`
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [leadsTable],
          forms: [campaignLeadForm],
          components: [
            {
              name: 'campaign-signup',
              type: 'container',
              children: [
                { type: 'text', element: 'h2', content: '$heading' },
                { type: 'form', formRef: 'lead' },
              ],
            },
          ],
          pages: [
            {
              name: 'Launch',
              path: '/launch',
              components: [{ $ref: 'campaign-signup', vars: { heading: 'Join the launch' } }],
            },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor arrives from the newsletter
      const newsletter = await request.get('/launch?campaign=newsletter')

      // THEN: their form starts from their own campaign
      expect(await newsletter.text()).toContain('value="newsletter"')

      // WHEN: a second visitor arrives from the partner webinar
      const webinar = await request.get('/launch?campaign=partner-webinar')

      // THEN: their form starts from THEIR campaign, never the first visitor's,
      // because the page renders fresh for every request
      const webinarBody = await webinar.text()
      expect(webinarBody).toContain('value="partner-webinar"')
      expect(webinarBody).not.toContain('value="newsletter"')
      expect(webinar.headers()['x-render-cache']).toBe('bypass')
    }
  )

  test(
    'STATIC-PAGE-CACHE-012: a page listing records through a template shows a record added after its first visit',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a news page whose feed is a reusable template bound to the
      // announcements table, and — as the control — the same feed placed
      // directly on a second page
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [announcementsTable],
          components: [{ name: 'announcement-feed', ...announcementFeed('template-feed') }],
          pages: [
            { name: 'News', path: '/news', components: [{ component: 'announcement-feed' }] },
            { name: 'Wire', path: '/wire', components: [announcementFeed('inline-feed')] },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await executeQuery("INSERT INTO announcements (headline) VALUES ('Office closed on Friday')")

      // WHEN: both pages are visited once, then a new announcement is published
      const newsBefore = await request.get('/news')
      const wireBefore = await request.get('/wire')
      expect(await newsBefore.text()).toContain('Office closed on Friday')
      expect(await wireBefore.text()).toContain('Office closed on Friday')
      await executeQuery("INSERT INTO announcements (headline) VALUES ('Spring release shipped')")

      // THEN: the page placing the feed directly shows the new record — the
      // control proving the rows are rendered on the server for every request
      const wireAfter = await request.get('/wire')
      expect(wireAfter.headers()['x-render-cache']).toBe('bypass')
      expect(await wireAfter.text()).toContain('Spring release shipped')

      // AND: so does the page placing it through the template, instead of the
      // copy stored at its first visit
      const newsAfter = await request.get('/news')
      expect(await newsAfter.text()).toContain('Spring release shipped')
      expect(newsAfter.headers()['x-render-cache']).toBe('bypass')
    }
  )

  test(
    'STATIC-PAGE-CACHE-013: a record list shown only at one breakpoint shows a record added after its first visit',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a news page whose feed only exists in the desktop layout — it is
      // declared in `responsive.md.children`, not in `children`
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [announcementsTable],
          pages: [
            {
              name: 'News',
              path: '/news',
              components: [
                {
                  type: 'container',
                  children: [{ type: 'text', content: 'Latest news' }],
                  responsive: {
                    md: {
                      children: [
                        { type: 'text', content: 'Latest news' },
                        announcementFeed('desktop-feed'),
                      ],
                    },
                  },
                },
              ],
            },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await executeQuery("INSERT INTO announcements (headline) VALUES ('Office closed on Friday')")

      // WHEN: the page is visited once, then a new announcement is published
      const before = await request.get('/news')
      expect(await before.text()).toContain('Office closed on Friday')
      await executeQuery("INSERT INTO announcements (headline) VALUES ('Spring release shipped')")

      // THEN: the next visitor sees the new record, rendered fresh
      const after = await request.get('/news')
      expect(await after.text()).toContain('Spring release shipped')
      expect(after.headers()['x-render-cache']).toBe('bypass')
    }
  )

  test(
    'STATIC-PAGE-CACHE-014: a form shown only at one breakpoint that starts from the visitor query never serves one visitor query to the next',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a launch page whose lead form only exists in the desktop layout,
      // and the form prefills `campaign` from `?campaign=`
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [leadsTable],
          forms: [campaignLeadForm],
          pages: [
            {
              name: 'Launch',
              path: '/launch',
              components: [
                {
                  type: 'container',
                  children: [{ type: 'text', content: 'Sign up on a larger screen' }],
                  responsive: {
                    md: { children: [{ type: 'form', formRef: 'lead' }] },
                  },
                },
              ],
            },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor arrives from the newsletter
      const newsletter = await request.get('/launch?campaign=newsletter')

      // THEN: their form starts from their own campaign
      expect(await newsletter.text()).toContain('value="newsletter"')

      // WHEN: a second visitor arrives from the partner webinar
      const webinar = await request.get('/launch?campaign=partner-webinar')

      // THEN: their form starts from THEIR campaign, never the first visitor's
      const webinarBody = await webinar.text()
      expect(webinarBody).toContain('value="partner-webinar"')
      expect(webinarBody).not.toContain('value="newsletter"')
      expect(webinar.headers()['x-render-cache']).toBe('bypass')
    }
  )

  test(
    'STATIC-PAGE-CACHE-015: a template printing the site address names each requesting host, never the first one',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a launch page whose share footer is a reusable template printing
      // the address this request arrived on
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          components: [
            {
              name: 'share-footer',
              type: 'container',
              element: 'footer',
              children: [
                {
                  type: 'text',
                  element: 'p',
                  props: { id: 'share-link' },
                  content: 'Share this page: $app.origin/launch',
                },
              ],
            },
          ],
          pages: [
            aboutPage,
            { name: 'Launch', path: '/launch', components: [{ component: 'share-footer' }] },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await page.goto('/about')
      const { origin } = new URL(page.url())

      // WHEN: the page is first rendered for a visitor of launch.acme.localhost
      const first = await getAddressedTo(origin, '/launch', 'launch.acme.localhost')

      // THEN: it names that host. The template resolves `$app.origin` for its
      // own request exactly as a component placed directly on the page does —
      // and that is what makes the cache question real: once the token
      // resolves inside a template, the first visitor's host is in the HTML.
      expect(first.body).toContain('Share this page: http://launch.acme.localhost/launch')

      // WHEN: a visitor of news.acme.localhost requests the same page
      const second = await getAddressedTo(origin, '/launch', 'news.acme.localhost')

      // THEN: it names THEIR host, rendered fresh rather than copied from the
      // first visitor's entry
      expect(second.body).toContain('Share this page: http://news.acme.localhost/launch')
      expect(second.body).not.toContain('launch.acme.localhost')
      expect(second.cache).toBe('bypass')
    }
  )

  // ── Pages that read table data are fresh on the visitor's next visit ──
  //
  // The server already renders a page that reads a table fresh on every
  // request (STATIC-PAGE-CACHE-012 proves it with a cache-less HTTP client).
  // What a visitor sees is decided one step later: the response may still be
  // reused by the visitor's browser, or by a shared cache in front of the
  // server, for as long as its `Cache-Control` allows. So these specs drive a
  // REAL browser context, whose HTTP cache honours that header exactly as a
  // visitor's does, and ask the only question a visitor can ask: after the
  // data changed, does the next visit show it?
  //
  // Each visitor gets its own browser context: it is anonymous, and it has a
  // cache of its own, so nothing a signed-in staff member does in `page` can
  // warm or clear it.

  /** The people registered for the workshop, one row each. */
  const attendeesTable = {
    id: 3,
    name: 'attendees',
    fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  }

  /** The public registration form: no account needed, then a thank-you page. */
  const registrationForm = {
    id: 1,
    name: 'register',
    title: 'Register',
    access: { require: 'all' as const },
    submitTo: { table: 'attendees' },
    display: { submitLabel: 'Register' },
    fields: [
      { kind: 'table-field' as const, column: 'full_name', required: true, label: 'Your name' },
    ],
    onSuccess: { type: 'redirect' as const, url: '/thanks' },
  }

  /** The public home page: the list of who is coming, read from the table. */
  const whosComingPage = {
    name: 'Home',
    path: '/',
    components: [
      { type: 'text' as const, element: 'h1' as const, content: "Who's coming" },
      {
        type: 'list' as const,
        props: { id: 'attendee-list' },
        dataSource: { table: 'attendees' },
        children: [{ type: 'text' as const, content: '$record.full_name' }],
      },
    ],
  }

  test(
    'STATIC-PAGE-CACHE-016: a visitor who registers sees their own registration on their next visit to the public page',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public home page listing who is coming to a workshop, read
      // from the attendees table, a public registration form, and one person
      // already registered
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [attendeesTable],
          forms: [registrationForm],
          pages: [
            whosComingPage,
            {
              name: 'Register',
              path: '/register',
              components: [{ type: 'form', formRef: 'register' } as never],
            },
            {
              name: 'Thanks',
              path: '/thanks',
              components: [{ type: 'text', element: 'h1', content: "You're registered" }],
            },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await executeQuery("INSERT INTO attendees (full_name) VALUES ('Amélie Laurent')")
      await page.goto('/thanks')
      const { visitor, close } = await openVisitor(browser, new URL(page.url()).origin)

      try {
        // WHEN: an anonymous visitor reads the home page
        await visitor.goto('/')
        const list = visitor.locator('#attendee-list')
        await expect(list).toContainText('Amélie Laurent')
        await expect(list).not.toContainText('Karim Benali')

        // AND: registers through the public form, landing on the thank-you page
        await visitor.goto('/register')
        await visitor.getByLabel('Your name').fill('Karim Benali')
        await visitor.getByRole('button', { name: 'Register' }).click()
        await expect(visitor).toHaveURL(/\/thanks$/, { timeout: 10_000 })
        await expect(visitor.getByRole('heading', { name: "You're registered" })).toBeVisible()

        // THEN: the registration is stored
        const stored = await executeQuery(
          "SELECT count(*)::int AS n FROM attendees WHERE full_name = 'Karim Benali'"
        )
        expect((stored.rows[0] as { n: number }).n).toBe(1)

        // AND: the visitor's very next visit to the home page lists them, with
        // no waiting and no forced reload — the copy their browser kept from
        // the first visit is not shown again
        await visitor.goto('/')
        await expect(visitor.locator('#attendee-list')).toContainText('Karim Benali')
        await expect(visitor.locator('#attendee-list')).toContainText('Amélie Laurent')
      } finally {
        await close()
      }
    }
  )

  test(
    'STATIC-PAGE-CACHE-017: a figure a staff member changes through the API is shown on the next visit to the public page',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ browser, page, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a public page showing how many seats are left on a workshop,
      // read from the workshops table, and a staff member allowed to edit it
      await startAuthenticatedServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [
            {
              id: 4,
              name: 'workshops',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'seats_left', type: 'integer' as const, required: true },
              ],
              permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
            },
          ],
          pages: [
            {
              name: 'Workshops',
              path: '/workshops',
              components: [
                {
                  type: 'list' as const,
                  props: { id: 'workshop-list' },
                  dataSource: { table: 'workshops' },
                  children: [
                    { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
                    { type: 'text' as const, content: '$record.seats_left seats left' },
                  ],
                },
              ],
            },
            aboutPage,
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await createAuthenticatedAdmin({
        email: 'organiser@example.com',
        password: 'organiser-password-123',
        name: 'Nadia Organiser',
      })
      const created = await page.request.post('/api/tables/4/records', {
        data: { fields: { title: 'Bread baking for beginners', seats_left: 12 } },
      })
      expect(created.status()).toBe(201)
      const { id: workshopId } = (await created.json()) as { readonly id: number | string }
      await page.goto('/about')
      const { visitor, close } = await openVisitor(browser, new URL(page.url()).origin)

      try {
        // WHEN: an anonymous visitor reads the workshops page
        await visitor.goto('/workshops')
        await expect(visitor.locator('#workshop-list')).toContainText('12 seats left')

        // AND: while they read another page, the organiser takes one seat off
        // through the records API
        await visitor.goto('/about')
        const updated = await page.request.patch(`/api/tables/4/records/${workshopId}`, {
          data: { fields: { seats_left: 11 } },
        })
        expect(updated.status()).toBe(200)

        // THEN: the visitor's very next visit to the workshops page shows the
        // new figure, never the one their browser saw a moment ago
        await visitor.goto('/workshops')
        await expect(visitor.locator('#workshop-list')).toContainText('11 seats left')
        await expect(visitor.locator('#workshop-list')).not.toContainText('12 seats left')
      } finally {
        await close()
      }
    }
  )

  test(
    'STATIC-PAGE-CACHE-018: a page that reads no table data stays cached after a record is written',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a static about page beside a page that lists the workshop's
      // attendees, with the about page already cached
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          tables: [attendeesTable],
          pages: [whosComingPage, aboutPage],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      const first = await request.get('/about')
      expect(first.headers()['x-render-cache']).toBe('miss')

      // WHEN: a record is written to the table the other page reads, and that
      // page is visited
      await executeQuery("INSERT INTO attendees (full_name) VALUES ('Lucie Moreau')")
      const home = await request.get('/')
      expect(await home.text()).toContain('Lucie Moreau')

      // THEN: the about page, which reads no table, is still served from the
      // server's cache and may still be kept by browsers and shared caches for
      // five minutes — keeping data pages fresh does not turn caching off for
      // pages whose content cannot have changed
      const second = await request.get('/about')
      expect(second.headers()['x-render-cache']).toBe('hit')
      expect(second.headers()['cache-control']).toBe('public, max-age=300')
      expect(await second.text()).toBe(await first.text())
    }
  )

  test(
    'STATIC-PAGE-CACHE-019: a page that reads table data is revalidated on every visit and answers 304 while unchanged',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public home page listing the workshop's attendees, read from
      // the attendees table, with one person registered
      await startServerWithSchema(
        { name: 'page-cache-app', tables: [attendeesTable], pages: [whosComingPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await executeQuery("INSERT INTO attendees (full_name) VALUES ('Amélie Laurent')")

      // WHEN: an anonymous visitor reads the page
      const first = await request.get('/')

      // THEN: it is rendered fresh, may be kept by browsers and shared caches
      // only on condition of asking first, and carries a validator to ask with
      expect(first.status()).toBe(200)
      expect(first.headers()['x-render-cache']).toBe('bypass')
      expect(first.headers()['cache-control']).toBe('public, no-cache')
      const entityTag = first.headers()['etag']
      expect(entityTag).toMatch(/^W\/".+"$/)

      // WHEN: the visitor comes back holding that copy, and nothing changed
      const unchanged = await request.get('/', { headers: { 'If-None-Match': entityTag ?? '' } })

      // THEN: the server confirms the copy with an empty 304
      expect(unchanged.status()).toBe(304)
      expect(unchanged.headers()['etag']).toBe(entityTag)
      expect(unchanged.headers()['cache-control']).toBe('public, no-cache')
      expect(await unchanged.text()).toBe('')

      // WHEN: someone registers, and the visitor comes back with the same copy
      await executeQuery("INSERT INTO attendees (full_name) VALUES ('Karim Benali')")
      const changed = await request.get('/', { headers: { 'If-None-Match': entityTag ?? '' } })

      // THEN: the copy no longer validates: the new page is sent in full, under
      // a new tag
      expect(changed.status()).toBe(200)
      expect(await changed.text()).toContain('Karim Benali')
      expect(changed.headers()['etag']).not.toBe(entityTag)
    }
  )

  test(
    'STATIC-PAGE-CACHE-020: a page written in several scripts is served from the cache byte for byte',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a static page whose text takes two, three and four UTF-8 bytes
      // per character (accented French, Japanese, an emoji)
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [travelJournalPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: the page is requested twice
      const first = await request.get('/journal')
      const second = await request.get('/journal')

      // THEN: the first render is stored and the second is served from memory
      expect(first.headers()['x-render-cache']).toBe('miss')
      expect(second.headers()['x-render-cache']).toBe('hit')

      // AND: the cached copy is the same bytes, declared as UTF-8, and every
      // character survives the round trip through the store
      const firstBytes = await first.body()
      const secondBytes = await second.body()
      expect(secondBytes.equals(firstBytes)).toBe(true)
      expect(second.headers()['content-type']).toMatch(/charset=utf-8/i)
      const text = await second.text()
      expect(text).toContain('Carnet de voyage — 旅の記録 🌸')
      expect(text).toContain('京都の夏はとても暑かったです。')
      expect(text).toContain('une à une 🏮')
      // Control: the page really is multi-byte, so a store that counted or
      // copied characters instead of bytes would be visible here.
      expect(secondBytes.length).toBeGreaterThan(text.length)
    }
  )

  test(
    'STATIC-PAGE-CACHE-021: a page visitors keep returning to stays cached while a crawl larger than the budget passes through',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a one-megabyte cache and six articles of about 300 KB each —
      // twice what the cache holds — beside a small home page
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [readingRoomHome, ...readingRoomArticles] },
        { env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '1' } }
      )

      // WHEN: a reader opens the home page, then reads all six articles,
      // returning to the home page after each one
      const firstHome = await request.get('/')
      expect(firstHome.headers()['x-render-cache']).toBe('miss')
      const homeBytes = (await firstHome.body()).length
      const articleBytes: number[] = []
      const homeOutcomes: (string | undefined)[] = []
      for (const article of readingRoomArticles) {
        const read = await request.get(article.path)
        expect(read.status()).toBe(200)
        expect(read.headers()['x-render-cache']).toBe('miss')
        articleBytes.push((await read.body()).length)
        const backHome = await request.get('/')
        homeOutcomes.push(backHome.headers()['x-render-cache'])
      }
      expectThreeArticlesFitAndFourDoNot(articleBytes, homeBytes)

      // THEN: the home page is served from the cache on every return, because
      // it is the page served most recently each time an article is stored
      expect(homeOutcomes).toEqual(['hit', 'hit', 'hit', 'hit', 'hit', 'hit'])
    }
  )

  test(
    'STATIC-PAGE-CACHE-022: when the budget is full, the page served least recently is the one that leaves the cache',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a one-megabyte cache that holds three of the 300 KB articles
      await startServerWithSchema(
        { name: 'page-cache-app', pages: [readingRoomHome, ...readingRoomArticles] },
        { env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '1' } }
      )
      const [first, second, third, fourth] = readingRoomArticles.map((article) => article.path)
      const read = async (path: string | undefined) => {
        const response = await request.get(path ?? '/')
        expect(response.status()).toBe(200)
        return {
          cache: response.headers()['x-render-cache'],
          bytes: (await response.body()).length,
        }
      }

      // WHEN: articles 1, 2 and 3 are read, which fills the cache
      const stored = [await read(first), await read(second), await read(third)]
      expect(stored.map((outcome) => outcome.cache)).toEqual(['miss', 'miss', 'miss'])
      const reread = await read(first)
      // AND: article 1 is read again, so article 2 becomes the least recently served
      expect(reread.cache).toBe('hit')
      // AND: article 4 is read, which needs room
      const fourthArticle = await read(fourth)
      expect(fourthArticle.cache).toBe('miss')
      expectThreeArticlesFitAndFourDoNot(
        [...stored.map((outcome) => outcome.bytes), fourthArticle.bytes],
        0
      )

      // THEN: article 1, read most recently of the first three, is still cached
      expect((await read(first)).cache).toBe('hit')
      // AND: article 2, served least recently, is the one that was evicted
      expect((await read(second)).cache).toBe('miss')
    }
  )

  test(
    'STATIC-PAGE-CACHE-023: a page showing a component only to signed-in or only to signed-out readers is revalidated on every visit, so the visit after a sign-in shows the signed-in render',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the desks page beside the session-independent about page
      await startServerWithSchema(
        { name: 'page-cache-app', auth: SESSION_PAGE_AUTH, pages: [deskBookingPage, aboutPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor opens the desks page signed out
      const signedOut = await request.get('/desks')

      // THEN: she sees the signed-out variant, which a browser may keep only on
      // condition of asking first
      expect(signedOut.status()).toBe(200)
      const signedOutTag = expectRevalidated(signedOut)
      const signedOutHtml = await signedOut.text()
      expect(signedOutHtml).toContain('Sign in to book a desk')
      expect(signedOutHtml).not.toContain('Your desk is ready')

      // AND: asking again with that copy, still signed out, is confirmed by a 304
      const confirmed = await request.get('/desks', {
        headers: { 'If-None-Match': signedOutTag },
      })
      expect(confirmed.status()).toBe(304)

      // AND (guard): the about page, which shows everyone the same thing, keeps
      // the five-minute shared cache
      await request.get('/about')
      const about = await request.get('/about')
      expect(about.headers()['x-render-cache']).toBe('hit')
      expect(about.headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: she signs in, and comes back holding the signed-out copy
      await createAuthenticatedUser({
        email: 'desk-booker@harbour.example',
        password: 'Harbour-Desk-2026!',
        name: 'Desk Booker',
      })
      const signedIn = await request.get('/desks', {
        headers: { 'If-None-Match': signedOutTag },
      })

      // THEN: the copy does not validate — she gets the signed-in render, which
      // no shared cache may keep
      expect(signedIn.status()).toBe(200)
      expect(signedIn.headers()['cache-control']).toBe('private, no-cache')
      const signedInHtml = await signedIn.text()
      expect(signedInHtml).toContain('Your desk is ready')
      expect(signedInHtml).not.toContain('Sign in to book a desk')
    }
  )

  test(
    'STATIC-PAGE-CACHE-024: a page showing a block by role or by a $user condition is revalidated on every visit when read signed out',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an operations page with an admin-only block and a block for
      // readers whose address is verified, beside the about page
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          auth: SESSION_PAGE_AUTH,
          pages: [operationsDeskPage, aboutPage],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor reads it signed out
      const signedOut = await request.get('/operations')

      // THEN: neither block is drawn, and the copy must be revalidated
      expect(signedOut.status()).toBe(200)
      expectRevalidated(signedOut)
      expect(await signedOut.text()).not.toContain('Operator tools')

      // AND (guard): the about page keeps the five-minute shared cache
      await request.get('/about')
      expect((await request.get('/about')).headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: an administrator reads it
      await createAuthenticatedAdmin({
        email: 'harbour-admin@harbour.example',
        password: 'Harbour-Admin-2026!',
      })
      const asAdmin = await request.get('/operations')

      // THEN: her render carries the operator tools and stays private
      expect(asAdmin.headers()['cache-control']).toBe('private, no-cache')
      expect(await asAdmin.text()).toContain('Operator tools')
    }
  )

  test(
    'STATIC-PAGE-CACHE-025: the auth.landingPath page is revalidated on every visit when read signed out, so a reader who signs in is sent on to her landing page',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a public home at `/` that is also the landing path, sending a
      // signed-in member on to `/home`
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          auth: {
            ...SESSION_PAGE_AUTH,
            landingPath: '/',
            roles: [{ name: 'member', defaultLanding: '/home' }],
          },
          pages: [
            {
              name: 'Root',
              path: '/',
              components: [{ type: 'text', content: 'Harbour office, open to all' }],
            },
            {
              name: 'Home',
              path: '/home',
              access: 'authenticated',
              components: [{ type: 'text', content: 'Your harbour home' }],
            },
            aboutPage,
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor opens `/` signed out
      const signedOut = await request.get('/', { maxRedirects: 0 })

      // THEN: she reads the public home, which a browser must ask about before
      // showing it again — the same address answers a signed-in reader differently
      expect(signedOut.status()).toBe(200)
      const signedOutTag = expectRevalidated(signedOut)
      expect(await signedOut.text()).toContain('Harbour office, open to all')

      // AND (guard): the about page keeps the five-minute shared cache
      await request.get('/about')
      expect((await request.get('/about')).headers()['cache-control']).toBe('public, max-age=300')

      // WHEN: she signs in and comes back to `/` holding that copy
      await createAuthenticatedUser({
        email: 'harbour-member@harbour.example',
        password: 'Harbour-Member-2026!',
        name: 'Harbour Member',
      })
      const signedIn = await request.get('/', {
        maxRedirects: 0,
        headers: { 'If-None-Match': signedOutTag },
      })

      // THEN: she is sent on to her landing page, never confirmed the public copy
      expect(signedIn.status()).toBe(302)
      expect(signedIn.headers()['location']).toBe('/home')
    }
  )

  test(
    'STATIC-PAGE-CACHE-026: a page whose navigation lists an item only to a signed-in reader is revalidated on every visit when read signed out',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a help page whose command lists "My bookings" only once signed
      // in, beside the about page
      await startServerWithSchema(
        { name: 'page-cache-app', auth: SESSION_PAGE_AUTH, pages: [helpCentrePage, aboutPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor reads it signed out
      const signedOut = await request.get('/help')

      // THEN: the copy must be revalidated before it is shown again — the item
      // gated on a sign-in sits inside the command, not on the page's root
      expect(signedOut.status()).toBe(200)
      expectRevalidated(signedOut)

      // AND (guard): the about page keeps the five-minute shared cache
      await request.get('/about')
      expect((await request.get('/about')).headers()['cache-control']).toBe('public, max-age=300')
    }
  )

  test(
    'STATIC-PAGE-CACHE-027: a page served from the page cache carries a weak ETag that revalidates to 304 for the same copy, and never confirms another page, a partial or a signed-in render',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: two static pages, the page cache on
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          auth: SESSION_PAGE_AUTH,
          pages: [
            aboutPage,
            {
              name: 'Contact',
              path: '/contact',
              components: [{ type: 'text', content: 'Write to the harbour office' }],
            },
          ],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      // WHEN: a visitor reads the about page twice
      await request.get('/about')
      const cached = await request.get('/about')

      // THEN: the second copy comes from the cache, held five minutes, with a weak tag
      expect(cached.headers()['x-render-cache']).toBe('hit')
      expect(cached.headers()['cache-control']).toBe('public, max-age=300')
      const entityTag = cached.headers()['etag'] ?? ''
      expect(entityTag).toMatch(/^W\/".+"$/)

      // WHEN: her browser asks about that copy once it is older than five minutes
      const unchanged = await request.get('/about', { headers: { 'If-None-Match': entityTag } })

      // THEN: the server confirms it with an empty 304 carrying the same tag
      expect(unchanged.status()).toBe(304)
      expect(unchanged.headers()['etag']).toBe(entityTag)
      expect(await unchanged.body()).toHaveLength(0)

      // AND: so does a browser that accepts gzip
      const encoded = await request.get('/about', {
        headers: { 'If-None-Match': entityTag, 'Accept-Encoding': 'gzip' },
      })
      expect(encoded.status()).toBe(304)

      // AND: the tag never confirms another page, or the content-only copy of the same page
      const otherPage = await request.get('/contact', { headers: { 'If-None-Match': entityTag } })
      expect(otherPage.status()).toBe(200)
      expect(await otherPage.text()).toContain('Write to the harbour office')
      const partial = await request.get('/about?_partial=1', {
        headers: { 'If-None-Match': entityTag },
      })
      expect(partial.status()).toBe(200)

      // WHEN: she signs in and her browser asks about the anonymous copy
      await createAuthenticatedUser({
        email: 'harbour-reader@harbour.example',
        password: 'Harbour-Reader-2026!',
        name: 'Harbour Reader',
      })
      const signedIn = await request.get('/about', { headers: { 'If-None-Match': entityTag } })

      // THEN: she is sent her own render, private, never told the shared copy is hers
      expect(signedIn.status()).toBe(200)
      expect(signedIn.headers()['cache-control']).not.toContain('public')
      expect(await signedIn.text()).toContain('About Sovrium')
    }
  )

  test(
    'STATIC-PAGE-CACHE-028: a request sent with an API key gets a private answer, and nothing of it is kept for the next visitor',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createApiKeyAuth,
    }) => {
      // GIVEN: an app with sign-in and API keys, a static about page, the page
      // cache on, and a member who has minted a key for her reporting script
      await startServerWithSchema(
        { name: 'page-cache-app', auth: API_KEY_PAGE_AUTH, pages: [aboutPage] },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )
      await createAuthenticatedUser({
        email: 'harbour-analyst@harbour.example',
        password: 'Harbour-Analyst-2026!',
        name: 'Harbour Analyst',
      })
      const { headers } = await createApiKeyAuth({ name: 'reporting-script' })
      const { origin } = new URL((await request.get('/api/health')).url())

      const { visitor, close } = await openVisitor(browser, origin)
      try {
        // WHEN: her script, which holds no session cookie, opens the page with the key
        const fromScript = await visitor.request.get('/about', { headers })

        // THEN: the answer is the script's alone: rendered for it, private, never shared
        expect(fromScript.status()).toBe(200)
        expect(fromScript.headers()['x-render-cache']).toBe('bypass')
        expect(fromScript.headers()['cache-control']).toBe('private, no-cache')

        // WHEN: a visitor then opens the page twice
        const first = await visitor.request.get('/about')
        const second = await visitor.request.get('/about')

        // THEN: the first visit is drawn afresh (nothing was kept from the
        // script's request), and only the visitor's own copy is shared after it
        expect(first.headers()['x-render-cache']).toBe('miss')
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect(second.headers()['cache-control']).toBe('public, max-age=300')
      } finally {
        await close()
      }
    }
  )

  // ==========================================================================
  // STATIC-PAGE-CACHE-029 — a page whose only record read is a comment count,
  // or a thread hidden while empty (DEC-1823 point 4)
  //
  // The count is drawn into the HTML and its island does not read at mount, so a
  // kept copy of the page shows the number it was drawn with. A `hideWhenEmpty`
  // thread decides on the server whether it is drawn at all, so a kept copy has
  // the same effect.
  //
  // Such a page reads record data like any `dataSource` page: revalidated on
  // every visit, and the visit after a comment is published gets the new page.
  // With the cache off every anonymous render is `private, no-cache`.
  // ==========================================================================
  test(
    'STATIC-PAGE-CACHE-029: a public page whose only record read is a comment count, or a thread hidden while empty, is revalidated on every visit with the page cache on and off, and the visit after a comment is published shows it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, signOut }) => {
      // GIVEN: the reading room's count page and hidden-while-empty notes page
      // WHEN: an anonymous visitor reads them, then comes back after a second note
      // THEN: neither is kept by the server, both are revalidated, and the count moves
      for (const ecoPageCache of ['on', 'off'] as const) {
        await test.step(`with ECO_PAGE_CACHE=${ecoPageCache}`, async () => {
          await expectCommentPagesRevalidated(ecoPageCache, {
            request,
            startServerWithSchema,
            createAuthenticatedUser,
            signIn,
            signOut,
          })
        })
      }
    }
  )

  test(
    'STATIC-PAGE-CACHE-REGRESSION: static pages cache while dynamic pages bypass',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      browser,
      request,
      startServerWithSchema,
      startAuthenticatedServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createApiKeyAuth,
      page,
      executeQuery,
      signIn,
      signOut,
    }) => {
      await startServerWithSchema(
        {
          name: 'page-cache-app',
          components: [pricingHeroTemplate],
          pages: [aboutPage, docPage, livePage, pricingPage, travelJournalPage],
        },
        { env: { ECO_PAGE_CACHE: 'on' } }
      )

      await test.step('STATIC-PAGE-CACHE-001: static page renders once, then serves from cache', async () => {
        const first = await request.get('/about')
        expect(first.headers()['x-render-cache']).toBe('miss')
        expect(first.headers()['cache-control']).toBe('public, max-age=300')
        const second = await request.get('/about')
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect(second.headers()['cache-control']).toBe('public, max-age=300')
        expect(await second.text()).toBe(await first.text())
      })

      await test.step('STATIC-PAGE-CACHE-010: a page built from a request-invariant template is still cached', async () => {
        const first = await request.get('/pricing')
        expect(first.headers()['x-render-cache']).toBe('miss')
        expect(await first.text()).toContain('Simple pricing')
        const second = await request.get('/pricing')
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect(await second.text()).toBe(await first.text())
      })

      await test.step('STATIC-PAGE-CACHE-020: a page written in several scripts is served from the cache byte for byte', async () => {
        const first = await request.get('/journal')
        expect(first.headers()['x-render-cache']).toBe('miss')
        const second = await request.get('/journal')
        expect(second.headers()['x-render-cache']).toBe('hit')
        expect((await second.body()).equals(await first.body())).toBe(true)
        expect(await second.text()).toContain('Carnet de voyage — 旅の記録 🌸')
      })

      await test.step('STATIC-PAGE-CACHE-002: dynamic-route page always bypasses the cache', async () => {
        const response = await request.get('/docs/getting-started')
        expect(response.headers()['x-render-cache']).toBe('bypass')
        expect(response.headers()['cache-control']).toBe(
          'public, max-age=60, stale-while-revalidate=300'
        )
      })

      await test.step('STATIC-PAGE-CACHE-003: presence-enabled page always bypasses the cache', async () => {
        const response = await request.get('/live')
        expect(response.headers()['x-render-cache']).toBe('bypass')
      })

      await test.step('STATIC-PAGE-CACHE-004: ECO_PAGE_CACHE=off disables the cache for static pages', async () => {
        await startServerWithSchema(
          { name: 'page-cache-app', pages: [aboutPage] },
          { env: { ECO_PAGE_CACHE: 'off' } }
        )
        const first = await request.get('/about')
        const second = await request.get('/about')
        expect(first.headers()['x-render-cache']).toBe('bypass')
        expect(second.headers()['x-render-cache']).toBe('bypass')
        expect(second.headers()['cache-control']).toBe('private, no-cache')
      })

      await test.step('STATIC-PAGE-CACHE-005: an authenticated request bypasses the cache', async () => {
        await startAuthenticatedServerWithSchema(
          { name: 'page-cache-app', pages: [aboutPage] },
          { env: { ECO_PAGE_CACHE: 'on' } }
        )
        await createAuthenticatedUser({
          email: 'cache-regression@example.com',
          password: 'test-password-123',
          name: 'Cache Regression User',
        })
        const response = await request.get('/about')
        expect(response.status()).toBe(200)
        expect(response.headers()['x-render-cache']).toBe('bypass')
        expect(response.headers()['cache-control']).toBe('private, no-cache')
      })

      await test.step('STATIC-PAGE-CACHE-021: a page visitors keep returning to stays cached while a crawl larger than the budget passes through', async () => {
        await startServerWithSchema(
          { name: 'page-cache-app', pages: [readingRoomHome, ...readingRoomArticles] },
          { env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '1' } }
        )
        const firstHome = await request.get('/')
        expect(firstHome.headers()['x-render-cache']).toBe('miss')
        const homeBytes = (await firstHome.body()).length
        const articleBytes: number[] = []
        const homeOutcomes: (string | undefined)[] = []
        for (const article of readingRoomArticles) {
          const read = await request.get(article.path)
          expect(read.headers()['x-render-cache']).toBe('miss')
          articleBytes.push((await read.body()).length)
          homeOutcomes.push((await request.get('/')).headers()['x-render-cache'])
        }
        expectThreeArticlesFitAndFourDoNot(articleBytes, homeBytes)
        expect(homeOutcomes).toEqual(['hit', 'hit', 'hit', 'hit', 'hit', 'hit'])
      })

      await test.step('STATIC-PAGE-CACHE-022: when the budget is full, the page served least recently is the one that leaves the cache', async () => {
        // Same server: the crawl above left articles 4 to 6 and the home page
        // cached, so reading articles 1 to 3 evicts those and fills the cache.
        const [first, second, third, fourth] = readingRoomArticles.map((article) => article.path)
        // Read 1, 2, 3 (fills the cache), 1 again (2 becomes least recent),
        // then 4, which needs room: 1 is still a hit, 2 is the one evicted.
        const outcomes: (string | undefined)[] = []
        for (const path of [first, second, third, first, fourth, first, second]) {
          outcomes.push((await request.get(path ?? '/')).headers()['x-render-cache'])
        }
        expect(outcomes).toEqual(['miss', 'miss', 'miss', 'hit', 'miss', 'hit', 'miss'])
      })

      {
        const { directory } =
          await test.step('STATIC-PAGE-CACHE-REGRESSION-2: a docs zone is cached against its content corpus while a corpus-less :param page keeps bypassing', async () => {
            const directory = await createHandbookCorpus()
            return { directory }
          })

        try {
          await startServerWithSchema(
            { name: 'page-cache-app', pages: [handbookPage, reportPage] },
            { freshDatabase: true, env: cachedHandbookEnv(directory) }
          )

          await test.step('STATIC-PAGE-CACHE-006: a contentDir docs page renders once, then serves from cache', async () => {
            const first = await request.get('/handbook/overview')
            expect(first.headers()['x-render-cache']).toBe('miss')
            expect(first.headers()['cache-control']).toBe('public, max-age=300')
            const second = await request.get('/handbook/overview')
            expect(second.headers()['x-render-cache']).toBe('hit')
            expect(second.headers()['cache-control']).toBe('public, max-age=300')
            expect(await second.text()).toBe(await first.text())
          })

          await test.step('STATIC-PAGE-CACHE-007: rewriting the markdown file invalidates the cached article', async () => {
            await writeFile(
              join(directory, 'overview.md'),
              article('Overview', 1, OVERVIEW_BODY_AFTER)
            )
            const afterEdit = await request.get('/handbook/overview')
            expect(afterEdit.headers()['x-render-cache']).toBe('miss')
            const body = await afterEdit.text()
            expect(body).toContain('rewritten orientation')
            expect(body).not.toContain('short orientation')
          })

          await test.step('STATIC-PAGE-CACHE-008: a :param page without a contentDir still bypasses', async () => {
            const response = await request.get('/reports/q3-2026')
            expect(response.headers()['x-render-cache']).toBe('bypass')
            expect(response.headers()['cache-control']).toBe(
              'public, max-age=60, stale-while-revalidate=300'
            )
          })
        } finally {
          await rm(dirname(directory), { recursive: true, force: true })
        }
      }

      {
        const { origin } =
          await test.step('STATIC-PAGE-CACHE-REGRESSION-3: a cached page names each visitor host in its sharing image', async () => {
            await startServerWithSchema(
              { name: 'page-cache-app', pages: [aboutPage, launchPage] },
              { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
            )
            await page.goto('/about')
            const { origin } = new URL(page.url())

            return { origin }
          })

        await test.step('STATIC-PAGE-CACHE-009: a cached page names each requesting host in its og:image, never the first one', async () => {
          await getAddressedTo(origin, '/launch', 'launch.acme.localhost')
          const second = await getAddressedTo(origin, '/launch', 'news.acme.localhost')
          expect(second.cache).toBe('hit')
          expect(second.body).toContain(
            '<meta property="og:image" content="http://news.acme.localhost/og/spring-launch.png"'
          )
          expect(second.body).not.toContain('launch.acme.localhost')
        })
      }

      {
        await test.step('STATIC-PAGE-CACHE-REGRESSION-4: per-request inputs reached through a template or a breakpoint never come from another visitor cached copy', async () => {
          await startServerWithSchema(
            {
              name: 'page-cache-app',
              tables: [leadsTable, announcementsTable],
              forms: [campaignLeadForm],
              components: [
                {
                  name: 'campaign-signup',
                  type: 'container',
                  children: [
                    { type: 'text', element: 'h2', content: '$heading' },
                    { type: 'form', formRef: 'lead' },
                  ],
                },
                { name: 'announcement-feed', ...announcementFeed('template-feed') },
                {
                  name: 'share-footer',
                  type: 'container',
                  element: 'footer',
                  children: [
                    {
                      type: 'text',
                      element: 'p',
                      props: { id: 'share-link' },
                      content: 'Share this page: $app.origin/share',
                    },
                  ],
                },
              ],
              pages: [
                aboutPage,
                {
                  name: 'Launch',
                  path: '/launch',
                  components: [{ $ref: 'campaign-signup', vars: { heading: 'Join the launch' } }],
                },
                { name: 'News', path: '/news', components: [{ component: 'announcement-feed' }] },
                {
                  name: 'Desktop news',
                  path: '/desktop-news',
                  components: [
                    {
                      type: 'container',
                      children: [{ type: 'text', content: 'Latest news' }],
                      responsive: { md: { children: [announcementFeed('desktop-feed')] } },
                    },
                  ],
                },
                {
                  name: 'Desktop signup',
                  path: '/desktop-signup',
                  components: [
                    {
                      type: 'container',
                      children: [{ type: 'text', content: 'Sign up on a larger screen' }],
                      responsive: { md: { children: [{ type: 'form', formRef: 'lead' }] } },
                    },
                  ],
                },
                { name: 'Share', path: '/share', components: [{ component: 'share-footer' }] },
              ],
            },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
        })

        await test.step('STATIC-PAGE-CACHE-011: a template embedding a query-prefilled form never serves one visitor query to the next', async () => {
          await request.get('/launch?campaign=newsletter')
          const webinar = await request.get('/launch?campaign=partner-webinar')
          const body = await webinar.text()
          expect(body).toContain('value="partner-webinar"')
          expect(body).not.toContain('value="newsletter"')
          expect(webinar.headers()['x-render-cache']).toBe('bypass')
        })

        await test.step('STATIC-PAGE-CACHE-012: a page listing records through a template shows a record added after its first visit', async () => {
          await executeQuery(
            "INSERT INTO announcements (headline) VALUES ('Office closed on Friday')"
          )
          expect(await (await request.get('/news')).text()).toContain('Office closed on Friday')
          await executeQuery(
            "INSERT INTO announcements (headline) VALUES ('Spring release shipped')"
          )
          const after = await request.get('/news')
          expect(await after.text()).toContain('Spring release shipped')
          expect(after.headers()['x-render-cache']).toBe('bypass')
        })

        await test.step('STATIC-PAGE-CACHE-013: a record list shown only at one breakpoint shows a record added after its first visit', async () => {
          expect(await (await request.get('/desktop-news')).text()).toContain(
            'Spring release shipped'
          )
          await executeQuery(
            "INSERT INTO announcements (headline) VALUES ('Summer hours start Monday')"
          )
          const after = await request.get('/desktop-news')
          expect(await after.text()).toContain('Summer hours start Monday')
          expect(after.headers()['x-render-cache']).toBe('bypass')
        })

        await test.step('STATIC-PAGE-CACHE-014: a form shown only at one breakpoint never serves one visitor query to the next', async () => {
          await request.get('/desktop-signup?campaign=newsletter')
          const webinar = await request.get('/desktop-signup?campaign=partner-webinar')
          const body = await webinar.text()
          expect(body).toContain('value="partner-webinar"')
          expect(body).not.toContain('value="newsletter"')
          expect(webinar.headers()['x-render-cache']).toBe('bypass')
        })

        await test.step('STATIC-PAGE-CACHE-015: a template printing the site address names each requesting host, never the first one', async () => {
          await page.goto('/about')
          const { origin } = new URL(page.url())
          const first = await getAddressedTo(origin, '/share', 'launch.acme.localhost')
          expect(first.body).toContain('Share this page: http://launch.acme.localhost/share')
          const second = await getAddressedTo(origin, '/share', 'news.acme.localhost')
          expect(second.body).toContain('Share this page: http://news.acme.localhost/share')
          expect(second.body).not.toContain('launch.acme.localhost')
          expect(second.cache).toBe('bypass')
        })
      }

      {
        await test.step('STATIC-PAGE-CACHE-REGRESSION-5: a page reading table data is fresh on the visitor next visit while static pages stay cached', async () => {
          await startServerWithSchema(
            {
              name: 'page-cache-app',
              tables: [attendeesTable],
              forms: [registrationForm],
              pages: [
                whosComingPage,
                aboutPage,
                {
                  name: 'Register',
                  path: '/register',
                  components: [{ type: 'form', formRef: 'register' } as never],
                },
                {
                  name: 'Thanks',
                  path: '/thanks',
                  components: [{ type: 'text', element: 'h1', content: "You're registered" }],
                },
              ],
            },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
          await executeQuery("INSERT INTO attendees (full_name) VALUES ('Amélie Laurent')")
        })

        await test.step('STATIC-PAGE-CACHE-018: a page that reads no table data stays cached after a record is written', async () => {
          const first = await request.get('/about')
          expect(first.headers()['x-render-cache']).toBe('miss')
          await executeQuery("INSERT INTO attendees (full_name) VALUES ('Lucie Moreau')")
          expect(await (await request.get('/')).text()).toContain('Lucie Moreau')
          const second = await request.get('/about')
          expect(second.headers()['x-render-cache']).toBe('hit')
          expect(second.headers()['cache-control']).toBe('public, max-age=300')
          expect(await second.text()).toBe(await first.text())
        })

        await test.step('STATIC-PAGE-CACHE-019: a page that reads table data is revalidated on every visit and answers 304 while unchanged', async () => {
          const first = await request.get('/')
          expect(first.headers()['x-render-cache']).toBe('bypass')
          expect(first.headers()['cache-control']).toBe('public, no-cache')
          const entityTag = first.headers()['etag'] ?? ''
          expect(entityTag).toMatch(/^W\/".+"$/)
          const unchanged = await request.get('/', { headers: { 'If-None-Match': entityTag } })
          expect(unchanged.status()).toBe(304)
          expect(unchanged.headers()['etag']).toBe(entityTag)
          await executeQuery("INSERT INTO attendees (full_name) VALUES ('Jonas Weber')")
          const changed = await request.get('/', { headers: { 'If-None-Match': entityTag } })
          expect(changed.status()).toBe(200)
          expect(await changed.text()).toContain('Jonas Weber')
        })

        await test.step('STATIC-PAGE-CACHE-027: a page served from the page cache revalidates to 304 for its own copy only', async () => {
          await request.get('/about')
          const cached = await request.get('/about')
          expect(cached.headers()['x-render-cache']).toBe('hit')
          const entityTag = cached.headers()['etag'] ?? ''
          expect(entityTag).toMatch(/^W\/".+"$/)
          const unchanged = await request.get('/about', { headers: { 'If-None-Match': entityTag } })
          expect(unchanged.status()).toBe(304)
          const otherPage = await request.get('/thanks', {
            headers: { 'If-None-Match': entityTag },
          })
          expect(otherPage.status()).toBe(200)
        })

        await test.step('STATIC-PAGE-CACHE-016: a visitor who registers sees their own registration on their next visit to the public page', async () => {
          await page.goto('/thanks')
          const { visitor, close } = await openVisitor(browser, new URL(page.url()).origin)
          try {
            await visitor.goto('/')
            await expect(visitor.locator('#attendee-list')).toContainText('Amélie Laurent')
            await expect(visitor.locator('#attendee-list')).not.toContainText('Karim Benali')
            await visitor.goto('/register')
            await visitor.getByLabel('Your name').fill('Karim Benali')
            await visitor.getByRole('button', { name: 'Register' }).click()
            await expect(visitor).toHaveURL(/\/thanks$/, { timeout: 10_000 })
            const stored = await executeQuery(
              "SELECT count(*)::int AS n FROM attendees WHERE full_name = 'Karim Benali'"
            )
            expect((stored.rows[0] as { n: number }).n).toBe(1)
            await visitor.goto('/')
            await expect(visitor.locator('#attendee-list')).toContainText('Karim Benali')
          } finally {
            await close()
          }
        })

        await test.step('STATIC-PAGE-CACHE-017: a figure a staff member changes through the API is shown on the next visit to the public page', async () => {
          await startAuthenticatedServerWithSchema(
            {
              name: 'page-cache-app',
              tables: [
                {
                  id: 4,
                  name: 'workshops',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                    { id: 2, name: 'seats_left', type: 'integer' as const, required: true },
                  ],
                  permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
                },
              ],
              pages: [
                {
                  name: 'Workshops',
                  path: '/workshops',
                  components: [
                    {
                      type: 'list' as const,
                      props: { id: 'workshop-list' },
                      dataSource: { table: 'workshops' },
                      children: [
                        { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
                        { type: 'text' as const, content: '$record.seats_left seats left' },
                      ],
                    },
                  ],
                },
                aboutPage,
              ],
            },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
          await createAuthenticatedAdmin({
            email: 'organiser-regression@example.com',
            password: 'organiser-password-123',
            name: 'Nadia Organiser',
          })
          const created = await page.request.post('/api/tables/4/records', {
            data: { fields: { title: 'Bread baking for beginners', seats_left: 12 } },
          })
          expect(created.status()).toBe(201)
          const { id: workshopId } = (await created.json()) as { readonly id: number | string }
          await page.goto('/about')
          const { visitor, close } = await openVisitor(browser, new URL(page.url()).origin)
          try {
            await visitor.goto('/workshops')
            await expect(visitor.locator('#workshop-list')).toContainText('12 seats left')
            await visitor.goto('/about')
            const updated = await page.request.patch(`/api/tables/4/records/${workshopId}`, {
              data: { fields: { seats_left: 11 } },
            })
            expect(updated.status()).toBe(200)
            await visitor.goto('/workshops')
            await expect(visitor.locator('#workshop-list')).toContainText('11 seats left')
          } finally {
            await close()
          }
        })
      }

      // ── Story: a page whose output differs by session is revalidated (-023..-026) ──
      {
        await test.step('STATIC-PAGE-CACHE-025: the auth.landingPath page is revalidated when read signed out, and a reader who signs in is sent on', async () => {
          await startServerWithSchema(
            {
              name: 'page-cache-app',
              auth: {
                ...SESSION_PAGE_AUTH,
                landingPath: '/',
                roles: [{ name: 'member', defaultLanding: '/home' }],
              },
              pages: [
                {
                  name: 'Root',
                  path: '/',
                  components: [{ type: 'text', content: 'Harbour office, open to all' }],
                },
                {
                  name: 'Home',
                  path: '/home',
                  access: 'authenticated',
                  components: [{ type: 'text', content: 'Your harbour home' }],
                },
                aboutPage,
              ],
            },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
          const signedOut = await request.get('/', { maxRedirects: 0 })
          expect(signedOut.status()).toBe(200)
          const signedOutTag = expectRevalidated(signedOut)
          await request.get('/about')
          expect((await request.get('/about')).headers()['cache-control']).toBe(
            'public, max-age=300'
          )
          await createAuthenticatedUser({
            email: 'harbour-member@harbour.example',
            password: 'Harbour-Member-2026!',
            name: 'Harbour Member',
          })
          const signedIn = await request.get('/', {
            maxRedirects: 0,
            headers: { 'If-None-Match': signedOutTag },
          })
          expect(signedIn.status()).toBe(302)
          expect(signedIn.headers()['location']).toBe('/home')
        })

        await test.step('STATIC-PAGE-CACHE-026: a page whose navigation lists an item only once signed in is revalidated when read signed out', async () => {
          await startServerWithSchema(
            {
              name: 'page-cache-app',
              auth: SESSION_PAGE_AUTH,
              pages: [deskBookingPage, operationsDeskPage, helpCentrePage, aboutPage],
            },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
          const help = await request.get('/help')
          expect(help.status()).toBe(200)
          expectRevalidated(help)
          await request.get('/about')
          const about = await request.get('/about')
          expect(about.headers()['x-render-cache']).toBe('hit')
          expect(about.headers()['cache-control']).toBe('public, max-age=300')
        })

        await test.step('STATIC-PAGE-CACHE-024: a page showing a block by role or by a $user condition is revalidated when read signed out', async () => {
          const signedOut = await request.get('/operations')
          expect(signedOut.status()).toBe(200)
          expectRevalidated(signedOut)
          expect(await signedOut.text()).not.toContain('Operator tools')
        })

        await test.step('STATIC-PAGE-CACHE-023: a page showing a component only to signed-in or signed-out readers is revalidated, so the visit after a sign-in shows the signed-in render', async () => {
          const signedOut = await request.get('/desks')
          const signedOutTag = expectRevalidated(signedOut)
          expect(await signedOut.text()).toContain('Sign in to book a desk')
          const confirmed = await request.get('/desks', {
            headers: { 'If-None-Match': signedOutTag },
          })
          expect(confirmed.status()).toBe(304)
          await createAuthenticatedUser({
            email: 'desk-booker@harbour.example',
            password: 'Harbour-Desk-2026!',
            name: 'Desk Booker',
          })
          const signedIn = await request.get('/desks', {
            headers: { 'If-None-Match': signedOutTag },
          })
          expect(signedIn.status()).toBe(200)
          expect(signedIn.headers()['cache-control']).toBe('private, no-cache')
          const signedInHtml = await signedIn.text()
          expect(signedInHtml).toContain('Your desk is ready')
          expect(signedInHtml).not.toContain('Sign in to book a desk')
        })

        await test.step('STATIC-PAGE-CACHE-024: an administrator reading it is served her operator tools, privately', async () => {
          await createAuthenticatedAdmin({
            email: 'harbour-admin@harbour.example',
            password: 'Harbour-Admin-2026!',
          })
          const asAdmin = await request.get('/operations')
          expect(asAdmin.headers()['cache-control']).toBe('private, no-cache')
          expect(await asAdmin.text()).toContain('Operator tools')
        })

        await test.step('STATIC-PAGE-CACHE-028: a request sent with an API key gets a private answer, and nothing of it is kept for the next visitor', async () => {
          await startServerWithSchema(
            { name: 'page-cache-app', auth: API_KEY_PAGE_AUTH, pages: [aboutPage] },
            { freshDatabase: true, env: { ECO_PAGE_CACHE: 'on' } }
          )
          await createAuthenticatedUser({
            email: 'harbour-analyst-regression@harbour.example',
            password: 'Harbour-Analyst-2026!',
            name: 'Harbour Analyst',
          })
          const { headers } = await createApiKeyAuth({ name: 'reporting-script' })
          const { origin } = new URL((await request.get('/api/health')).url())
          const { visitor, close } = await openVisitor(browser, origin)
          try {
            const fromScript = await visitor.request.get('/about', { headers })
            expect(fromScript.headers()['x-render-cache']).toBe('bypass')
            expect(fromScript.headers()['cache-control']).toBe('private, no-cache')
            expect((await visitor.request.get('/about')).headers()['x-render-cache']).toBe('miss')
            const second = await visitor.request.get('/about')
            expect(second.headers()['x-render-cache']).toBe('hit')
            expect(second.headers()['cache-control']).toBe('public, max-age=300')
          } finally {
            await close()
          }
        })
      }

      await test.step('STATIC-PAGE-CACHE-029: a public page drawing a comment count, or a thread hidden while empty, is revalidated, and the visit after a new comment shows it', async () => {
        for (const ecoPageCache of ['on', 'off'] as const) {
          await expectCommentPagesRevalidated(ecoPageCache, {
            request,
            startServerWithSchema,
            createAuthenticatedUser,
            signIn,
            signOut,
          })
        }
      })
    }
  )
})
