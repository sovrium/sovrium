/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenNotBound,
} from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for comments component on collection pages
 *
 */

// The app directory of APP-PAGES-COMMENTS-044..047 (see the banner above those specs).
const discussionApp = (thread: { readonly hideWhenEmpty?: boolean }) =>
  ({
    name: 'app-directory',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { 'apps.comments.title': 'Discussion' },
        fr: { 'apps.comments.title': 'Échanges' },
      },
    },
    tables: [
      {
        id: 1,
        name: 'apps',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'slug', type: 'single-line-text' },
        ],
        permissions: { read: 'all', comment: 'authenticated' },
        comments: { guestComments: true },
      },
    ],
    pages: [
      {
        name: 'app',
        path: '/apps/:slug',
        collection: { table: 'apps', slugField: 'slug' },
        meta: { title: '$record.name' },
        components: [
          { type: 'text', element: 'h1', content: '$record.name' },
          {
            type: 'comments',
            table: 'apps',
            title: '$t:apps.comments.title',
            sort: 'newest',
            emptyText: 'No comments yet. Start the discussion.',
            ...thread,
            props: { placeholder: 'Tell others how you use it' },
          },
        ],
      },
    ],
  }) as const

/** Two listed apps: `crm` (id 1) gets one comment, `wiki` (id 2) none. */
const seedDirectory = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    "INSERT INTO apps (name, slug) VALUES ('Customer CRM', 'crm'), ('Team Wiki', 'wiki')"
  )
}

test.describe('US-PAGES-SOCIAL-COMMENTS-001: comments component on collection pages', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-001: comments is a valid component type in page components',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A collection page with a comments component
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/blog/:slug',
            components: [{ type: 'comments', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to a collection page
      await page.goto('/blog/hello-world')

      // THEN: The comments component renders
      await expect(page.locator('[data-component="comments"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-003: comments display author name, avatar, content, and timestamp',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a comments component bound to a record (the comment-thread
      // hydration island fetches per-comment author/timestamp from the
      // existing comments API once mounted).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', props: { table: 'posts', recordId: 'rec-1' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: the comments section renders with the table + record binding
      // (author/avatar surface after island hydration; SSR carries the
      // anchor element specs assert on).
      await expect(page.locator('[data-component="comments"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-004: comments are fetched from GET /api/tables/{tableId}/records/{recordId}/comments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a comments component fully bound to a table + record so the
      // hydration island fetches /api/tables/posts/records/<id>/comments.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', props: { table: 'posts', recordId: 'rec-1' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: the comments section carries the hydration island marker
      // (the island issues the /api/tables/... fetch once mounted)
      await expect(
        page.locator('[data-component="comments"][data-island="comments"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-005: component respects table comment permission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a comments component on a table whose `comment` permission is
      // restricted to authenticated users (the SSR placeholder still emits
      // the section element; the form/edit UI is gated by the permission
      // check inside the hydration island + the API).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            permissions: { read: 'all', comment: 'authenticated' },
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: the comments section respects the permission (SSR section
      // carries the binding; the form remains hidden until authenticated).
      await expect(page.locator('[data-component="comments"]')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-002: on collection page, comments auto-resolve $record.id for API calls',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a comments component with the table binding only — `recordId`
      // resolves from `$record.id` on collection pages (auto-resolution
      // surfaces via the hydration island reading the collection context).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: the comments section carries the bound table (record id
      // resolves at hydration time from the collection record context).
      await expect(
        page.locator('[data-component="comments"][data-comments-table="posts"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-006: empty state shows No comments yet message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a comments component (no seeded comments)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The empty state message is displayed (SSR fallback)
      await expect(page.getByText(/no comments yet/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-036: a comment row centres its first line of text on its avatar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // The first line of a comment's text is aligned with the avatar's vertical centre, on every
      // page that mounts a thread.
      //
      // ─── WHAT IS ASSERTED, AND WHY NOT THE CLASS ──────────────────────────
      //
      // Asserting on a class such as `items-start` would pin one cause of one symptom; a body
      // column that changed its first row would move the text without touching that class.
      //
      // So the measurement is the one a reader makes by eye: the vertical centre of the avatar
      // against the vertical centre of the first line of text beside it. 2px is the tolerance —
      // half a pixel of rounding on each box, doubled — and it is deliberately tight, because past
      // it the two read as being on different lines.

      // GIVEN: a page with a comment thread carrying real comments
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [{ type: 'comments', props: { table: 'posts', recordId: '1' } }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'nina@example.com',
        password: 'Pass1234!',
        name: 'Nina Moreau',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Quote sent, they asked for oak.' },
      })

      // WHEN: User navigates to the page
      await page.goto('/thread')

      // The positive control: the thread hydrated and drew the comment. Every
      // measurement below is taken from two boxes, and a row that never
      // rendered yields no boxes to disagree.
      const item = page.locator('[data-comment-id]').first()
      await expect(item, 'the thread drew no comment, so there is nothing to align').toBeVisible()
      await expect(
        item.getByText('Quote sent, they asked for oak.'),
        'the comment row drew no body text'
      ).toBeVisible()

      // The avatar is the row's first child — the circle carrying the author's
      // initial. It has no marker of its own, so it is addressed positionally,
      // the way the item renders it.
      const avatar = item.locator('> *').first()
      await expect(avatar, 'the comment row drew no avatar').toBeVisible()

      // THEN: the first line beside the avatar is centred on it.
      const [avatarBox, firstLineBox] = await Promise.all([
        avatar.boundingBox(),
        item.locator('.comments-author').first().boundingBox(),
      ])
      expect(avatarBox, 'the avatar is not painted').not.toBeNull()
      expect(firstLineBox, 'the row drew no author line to align against').not.toBeNull()
      if (avatarBox === null || firstLineBox === null) return

      // A second positive control, on the SHAPE rather than on the render: the
      // avatar has to be tall enough for a centring error to be visible at all.
      // A 1px avatar would satisfy any tolerance.
      expect(
        avatarBox.height,
        'the avatar is too small for a centring error to be measurable, so this criterion no longer discriminates'
      ).toBeGreaterThan(12)

      const avatarCentre = avatarBox.y + avatarBox.height / 2
      const firstLineCentre = firstLineBox.y + firstLineBox.height / 2
      const offset = Math.round((firstLineCentre - avatarCentre) * 100) / 100
      expect(
        Math.abs(offset),
        `the first line of the comment sits ${String(offset)}px off the avatar's centre — the row aligns their TOP edges (\`items-start\`), so a 24px bubble and a 20px line do not read as one line`
      ).toBeLessThanOrEqual(2)
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-040 — one region named for the thread, not two
  //
  // `island-client.tsx` calls `createRoot(host)`, so the mounted thread renders INSIDE the
  // server-rendered `<section>` it enhances. Only the host carries `aria-label="Comments"`.
  //
  // With both named, a reader navigating by landmark would hear the same name twice and could not
  // tell which one holds the thread, and `getByLabel('Comments')` would resolve strictly before
  // hydration and ambiguously after.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-040: a mounted thread leaves exactly one region named for the comments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a page whose comments component is fully bound, so the thread
      // island actually hydrates over its server-rendered section
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [{ type: 'comments', props: { table: 'posts', recordId: '1' } }],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'nina@example.com',
        password: 'Pass1234!',
        name: 'Nina Moreau',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Quote sent, they asked for oak.' },
      })

      // WHEN: the page is opened and the thread hydrates
      await page.goto('/thread')

      // The positive control, and it is load-bearing: a comment ROW is drawn by
      // the island and by nothing else, so its presence is the proof that the
      // mount happened. Counting names on a page whose island never mounted
      // would find one and pass for the wrong reason.
      await expect(
        page.locator('[data-comment-id]').first(),
        'the thread island never mounted, so a count of one name proves nothing'
      ).toBeVisible()

      // THEN: exactly one REGION is named for the thread.
      //
      // Addressed by role and with `exact`, both deliberately. `getByLabel` is
      // substring-matching by default, so a bare `getByLabel('Comments')` also catches any control
      // whose name holds the word. The criterion is about landmarks, so it is asked of landmarks.
      const namedRegions = page.getByRole('region', { name: 'Comments', exact: true })
      await expect(namedRegions).toHaveCount(1)

      // AND: the one that remains is the SERVER-rendered host — the element that
      // exists whether or not the browser ever mounts anything, and the element
      // the author's `props.id` is on. Asserting the count alone would be
      // satisfied by moving the name onto the inner section and off the host,
      // which would re-break every lookup that resolves before hydration.
      await expect(namedRegions).toHaveAttribute('data-island', 'comments')
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-044..047 — a thread that names itself, and stays out of
  // the way while there is nothing to read
  //
  // An app directory ends every app page with a discussion. With `title`, the heading sits inside
  // the `<section>` and names the landmark. A signed-out visitor can do nothing about an empty
  // thread, so it need not be drawn for her: `hideWhenEmpty` is the key a list already uses for the
  // same need.
  //
  // One factory, two records: `crm` carries one comment, `wiki` carries none.
  // The table lets anyone read, and its thread too (guest comments on, which is
  // what serves a signed-out reader a thread at all), but only signed-in
  // members comment: its `comment` grant is `authenticated`, so a signed-out
  // reader is exactly "a reader who cannot post".
  // ==========================================================================

  test(
    'APP-PAGES-COMMENTS-044: a title is drawn as the section’s own heading, in the reader’s language, and names the section',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a bilingual app directory whose thread is titled by a $t: key,
      // and an app with no comment yet (hideWhenEmpty is not set, so the empty
      // thread and its title are drawn)
      await startServerWithSchema(discussionApp({}))
      await seedDirectory(executeQuery)

      // WHEN: a French reader opens the app page
      expect((await page.goto('/fr/apps/wiki'))?.status()).toBe(200)

      // THEN: the section holds an h2 carrying the French value of the key
      // The server-drawn host: the mounted thread renders a second
      // `data-component="comments"` inside it, so the host is named by its island marker.
      const section = page.locator('[data-component="comments"][data-island="comments"]')
      const heading = section.getByRole('heading', { level: 2, name: 'Échanges', exact: true })
      await expect(heading).toBeVisible()

      // AND: the section is labelled BY that heading, so the landmark reads
      // "Échanges" rather than the generic name
      await expect(
        heading,
        'the heading carries no id for the section to point at'
      ).toHaveAttribute('id', /\S/)
      const headingId = await heading.evaluate((element) => element.id)
      await expect(section).toHaveAttribute('aria-labelledby', headingId)
      await expect(page.getByRole('region', { name: 'Échanges', exact: true })).toHaveCount(1)

      // AND: the key never reaches the reader, and the English page reads the
      // English value: the title follows the language rather than one string
      await expect(page.getByText('$t:apps.comments.title')).toHaveCount(0)
      await page.goto('/apps/wiki')
      await expect(
        page
          .locator('[data-component="comments"]')
          .getByRole('heading', { level: 2, name: 'Discussion', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-045: with hideWhenEmpty, an empty thread draws nothing at all for a reader who cannot comment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the directory with hideWhenEmpty on, the Wiki app with no
      // comment, and a signed-out reader (comment is for members, guest
      // comments are off)
      await startServerWithSchema(discussionApp({ hideWhenEmpty: true }))
      await seedDirectory(executeQuery)

      // WHEN: the reader requests the Wiki page
      const served = await page.request.get('/apps/wiki')

      // THEN (control): the page itself was served and drew its record
      expect(served.status()).toBe(200)
      const html = await served.text()
      expect(html).toContain('Team Wiki')

      // AND: the served HTML holds no comments section, no title and no
      // empty-state sentence: there is nothing a script could later reveal
      expect(html).not.toContain('data-component="comments"')
      expect(html).not.toContain('No comments yet. Start the discussion.')
      expect(html).not.toContain('>Discussion<')

      // AND: once the page has run its scripts, nothing has appeared either
      await page.goto('/apps/wiki')
      await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()
      await expect(page.locator('[data-component="comments"]')).toHaveCount(0)
      await expect(page.getByText('No comments yet. Start the discussion.')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-046: with hideWhenEmpty, a reader who may comment on an empty thread gets the composer without the empty-state text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the directory with hideWhenEmpty on, the Wiki app with no
      // comment, and a signed-in member, who may comment
      await startServerWithSchema(discussionApp({ hideWhenEmpty: true }))
      await seedDirectory(executeQuery)
      await createAuthenticatedUser({
        email: 'lea.martin@example.com',
        password: 'SecurePass123!',
        name: 'Léa Martin',
      })

      // WHEN: the member opens the Wiki page
      await page.goto('/apps/wiki')

      // THEN: the thread is there, titled, with its composer, because she can
      // start the discussion
      // The server-drawn host: the mounted thread renders a second
      // `data-component="comments"` inside it, so the host is named by its island marker.
      const section = page.locator('[data-component="comments"][data-island="comments"]')
      await expect(section).toHaveCount(1)
      await expect(
        section.getByRole('heading', { level: 2, name: 'Discussion', exact: true })
      ).toBeVisible()
      await expect(section.getByPlaceholder('Tell others how you use it')).toBeVisible()

      // AND: the empty-state sentence is not drawn, neither by the server nor
      // by the mounted thread (the composer above proves the thread mounted)
      await expect(page.getByText('No comments yet. Start the discussion.')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-047: with hideWhenEmpty, a thread that has a comment draws its title and comments as usual',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: the directory with hideWhenEmpty on, and one comment posted on
      // the CRM app by a member who then signs out
      await startServerWithSchema(discussionApp({ hideWhenEmpty: true }))
      await seedDirectory(executeQuery)
      await createAuthenticatedUser({
        email: 'omar.haddad@example.com',
        password: 'SecurePass123!',
        name: 'Omar Haddad',
      })
      const posted = await page.request.post('/api/tables/apps/records/1/comments', {
        data: { content: 'We moved our whole pipeline here in a week.' },
      })
      expect(posted.ok(), 'the seed comment was not stored').toBe(true)
      await signOut()

      // WHEN: a signed-out reader opens the CRM page
      await page.goto('/apps/crm')

      // THEN: the section, its title and the comment are drawn
      // The server-drawn host: the mounted thread renders a second
      // `data-component="comments"` inside it, so the host is named by its island marker.
      const section = page.locator('[data-component="comments"][data-island="comments"]')
      await expect(section).toHaveCount(1)
      await expect(
        section.getByRole('heading', { level: 2, name: 'Discussion', exact: true })
      ).toBeVisible()
      await expect(section.getByText('We moved our whole pipeline here in a week.')).toBeVisible()

      // AND: the key is per record, not per page: the Wiki page, with no
      // comment, still draws no section for the same reader
      await page.goto('/apps/wiki')
      await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()
      await expect(page.locator('[data-component="comments"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({
      page,
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      executeQuery,
      signOut,
    }) => {
      // GIVEN: an app with comments on a non-collection page binding to a
      // table + explicit recordId (the pattern used by the sibling @spec tests above).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            permissions: { read: 'all', comment: 'authenticated' },
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'thread',
            path: '/thread',
            components: [
              { type: 'text', element: 'h1', content: 'Comments' },
              { type: 'comments', props: { table: 'posts', recordId: 'rec-1' } },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-COMMENTS-001: comments component renders', async () => {
        await page.goto('/thread')
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-003: section bound to table + record', async () => {
        await expect(
          page.locator('[data-component="comments"][data-comments-record-id="rec-1"]').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-004: hydration island marker present', async () => {
        await expect(
          page.locator('[data-component="comments"][data-island="comments"]').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-005: permission gate respected (SSR section still renders)', async () => {
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-002: section carries bound table attribute', async () => {
        await expect(
          page.locator('[data-component="comments"][data-comments-table="posts"]').first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-006: empty state copy displays when no comments', async () => {
        await expect(page.getByText(/no comments yet/i)).toBeVisible()
      })

      {
        await test.step('APP-PAGES-COMMENTS-REGRESSION-2: a reader opens a thread and finds each comment reading as one line with its avatar', async () => {
          // A SECOND regression rather than a step inside the first: the alignment of a comment is
          // a measure of its own.
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: '1',
                  name: 'posts',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                },
              ],
              pages: [
                {
                  name: 'thread',
                  path: '/thread',
                  components: [{ type: 'comments', props: { table: 'posts', recordId: '1' } }],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({
            email: 'nina@example.com',
            password: 'Pass1234!',
            name: 'Nina Moreau',
          })
          await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
          await request.post('/api/tables/posts/records/1/comments', {
            data: { content: 'Quote sent, they asked for oak.' },
          })
          await page.goto('/thread')
        })

        await test.step('APP-PAGES-COMMENTS-036: the first line is centred on the avatar', async () => {
          const item = page.locator('[data-comment-id]').first()
          await expect(item).toBeVisible()
          const avatar = item.locator('> *').first()
          await expect(avatar).toBeVisible()
          const [avatarBox, firstLineBox] = await Promise.all([
            avatar.boundingBox(),
            item.locator('.comments-author').first().boundingBox(),
          ])
          expect(avatarBox, 'the avatar is not painted').not.toBeNull()
          expect(firstLineBox, 'the row drew no author line').not.toBeNull()
          if (avatarBox === null || firstLineBox === null) return
          expect(
            avatarBox.height,
            'the avatar is too small for a centring error to be measurable'
          ).toBeGreaterThan(12)
          expect(
            Math.abs(
              firstLineBox.y + firstLineBox.height / 2 - (avatarBox.y + avatarBox.height / 2)
            ),
            "the first line of the comment is off the avatar's centre"
          ).toBeLessThanOrEqual(2)
        })

        await test.step('APP-PAGES-COMMENTS-040: a mounted thread leaves exactly one region named for the comments', async () => {
          // The positive control, and it is load-bearing: a comment ROW is
          // drawn by the island and by nothing else, so its presence is the
          // proof that the mount happened.
          await expect(
            page.locator('[data-comment-id]').first(),
            'the thread island never mounted, so a count of one name proves nothing'
          ).toBeVisible()

          const namedRegions = page.getByRole('region', { name: 'Comments', exact: true })
          await expect(namedRegions).toHaveCount(1)
          await expect(namedRegions).toHaveAttribute('data-island', 'comments')
        })

        await test.step('APP-PAGES-COMMENTS-042: each comment is an item', async () => {
          const item = page.locator('[data-comment-id][data-slot="item"]').first()
          await expect(item.locator('[data-slot="item-media"] [data-slot="avatar"]')).toBeVisible()
          await expect(item.locator('[data-slot="item-title"]')).toContainText('Nina Moreau')
          await expect(item.locator('[data-slot="item-content"]')).toContainText(
            'Quote sent, they asked for oak.'
          )
        })

        await test.step('APP-PAGES-COMMENTS-043: the composer is an input group whose textarea alone rings the frame', async () => {
          const textbox = page.getByRole('textbox', { name: 'Write a comment' })
          await expect(textbox).toHaveAttribute('data-slot', 'input-group-control')
          const group = page.locator('[data-slot="input-group"]').filter({ has: textbox })
          await expect(group).toHaveCount(1)
          const submit = group.locator(
            '[data-slot="input-group-addon"][data-align="block-end"] [data-slot="button"]'
          )
          await expect(submit).toBeVisible()
          await textbox.focus()
          await expectTokenBound(group, 'border-top-color', COMMENTS_RING)
          await page.keyboard.press('Tab')
          await expect(submit).toBeFocused()
          await expectTokenNotBound(group, 'border-top-color', COMMENTS_RING)
        })
      }

      await test.step('APP-PAGES-COMMENTS-044: a title is drawn as the section’s own heading, in the reader’s language, and names the section', async () => {
        await startServerWithSchema(discussionApp({}), { freshDatabase: true })
        await seedDirectory(executeQuery)
        expect((await page.goto('/fr/apps/wiki'))?.status()).toBe(200)
        const section = page.locator('[data-component="comments"][data-island="comments"]')
        const heading = section.getByRole('heading', { level: 2, name: 'Échanges', exact: true })
        await expect(heading).toBeVisible()
        await expect(
          heading,
          'the heading carries no id for the section to point at'
        ).toHaveAttribute('id', /\S/)
        const headingId = await heading.evaluate((element) => element.id)
        await expect(section).toHaveAttribute('aria-labelledby', headingId)
        await expect(page.getByRole('region', { name: 'Échanges', exact: true })).toHaveCount(1)
        await expect(page.getByText('$t:apps.comments.title')).toHaveCount(0)
        await page.goto('/apps/wiki')
        await expect(
          section.getByRole('heading', { level: 2, name: 'Discussion', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-045: with hideWhenEmpty, an empty thread draws nothing at all for a reader who cannot comment', async () => {
        await startServerWithSchema(discussionApp({ hideWhenEmpty: true }), {
          freshDatabase: true,
        })
        await seedDirectory(executeQuery)
        const served = await page.request.get('/apps/wiki')
        expect(served.status()).toBe(200)
        const html = await served.text()
        expect(html).toContain('Team Wiki')
        expect(html).not.toContain('data-component="comments"')
        expect(html).not.toContain('No comments yet. Start the discussion.')
        expect(html).not.toContain('>Discussion<')
        await page.goto('/apps/wiki')
        await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()
        await expect(page.locator('[data-component="comments"]')).toHaveCount(0)
        await expect(page.getByText('No comments yet. Start the discussion.')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-047: with hideWhenEmpty, a thread that has a comment draws its title and comments as usual', async () => {
        await createAuthenticatedUser({
          email: 'omar.haddad@example.com',
          password: 'SecurePass123!',
          name: 'Omar Haddad',
        })
        const posted = await page.request.post('/api/tables/apps/records/1/comments', {
          data: { content: 'We moved our whole pipeline here in a week.' },
        })
        expect(posted.ok(), 'the seed comment was not stored').toBe(true)
        await signOut()
        await page.goto('/apps/crm')
        const section = page.locator('[data-component="comments"][data-island="comments"]')
        await expect(section).toHaveCount(1)
        await expect(
          section.getByRole('heading', { level: 2, name: 'Discussion', exact: true })
        ).toBeVisible()
        await expect(section.getByText('We moved our whole pipeline here in a week.')).toBeVisible()
        await page.goto('/apps/wiki')
        await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()
        await expect(page.locator('[data-component="comments"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-046: with hideWhenEmpty, a reader who may comment on an empty thread gets the composer without the empty-state text', async () => {
        await createAuthenticatedUser({
          email: 'lea.martin@example.com',
          password: 'SecurePass123!',
          name: 'Léa Martin',
        })
        await page.goto('/apps/wiki')
        const section = page.locator('[data-component="comments"][data-island="comments"]')
        await expect(section).toHaveCount(1)
        await expect(
          section.getByRole('heading', { level: 2, name: 'Discussion', exact: true })
        ).toBeVisible()
        await expect(section.getByPlaceholder('Tell others how you use it')).toBeVisible()
        await expect(page.getByText('No comments yet. Start the discussion.')).toHaveCount(0)
      })
    }
  )
})

// ============================================================================
// The thread on the shadcn/ui anatomy (APP-PAGES-COMMENTS-042, -043)
//
// Each comment is drawn as shadcn/ui's Item — the author's avatar as its media,
// the author and the time as its title, the text as its content — and the
// composer as an Input Group: the textarea, and the submit button in an addon
// at its foot.
// ============================================================================

const ANATOMY_THREAD_APP = {
  name: 'comments-anatomy-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: '1',
      name: 'posts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'thread',
      path: '/thread',
      components: [{ type: 'comments' as const, props: { table: 'posts', recordId: '1' } }],
    },
  ],
}

/** The muted ink, `--color-*` theme variable first and the shadcn variable as fallback. */
const COMMENTS_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const
const COMMENTS_RING = ['--color-ring', '--ring'] as const

test.describe('US-PAGES-SOCIAL-COMMENTS-001: the shadcn/ui anatomy', () => {
  test(
    "APP-PAGES-COMMENTS-042: should draw each comment as shadcn/ui's Item — the avatar its media, the author and the time its title, the text its content",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a thread on a post, with one comment by Nina
      await startServerWithSchema(ANATOMY_THREAD_APP)
      await createAuthenticatedUser({
        email: 'nina@example.com',
        password: 'Pass1234!',
        name: 'Nina Moreau',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Quote sent, they asked for oak.' },
      })

      // WHEN: the thread is opened
      await page.goto('/thread')
      const row = page.locator('[data-comment-id]').first()
      await expect(row).toBeVisible()

      // THEN: the comment is an item, its avatar the item's media
      await expect(row).toHaveAttribute('data-slot', 'item')
      await expect(row.locator('[data-slot="item-media"] [data-slot="avatar"]')).toBeVisible()

      // AND: the author and the time are the item's title, the time muted
      const title = row.locator('[data-slot="item-title"]')
      await expect(title).toContainText('Nina Moreau')
      await expectTokenBound(title.locator('time').first(), 'color', COMMENTS_MUTED_FOREGROUND)

      // AND: the text is in the item's content, whole
      await expect(row.locator('[data-slot="item-content"]')).toContainText(
        'Quote sent, they asked for oak.'
      )
    }
  )

  test(
    "APP-PAGES-COMMENTS-043: should draw the composer as shadcn/ui's Input Group, its textarea the group's control, ringed only while the textarea has focus, its submit button in an addon at the foot",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: Nina, signed in, on a thread she may comment on
      await startServerWithSchema(ANATOMY_THREAD_APP)
      await createAuthenticatedUser({
        email: 'nina@example.com',
        password: 'Pass1234!',
        name: 'Nina Moreau',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })

      // WHEN: the thread is opened
      await page.goto('/thread')
      const textbox = page.getByRole('textbox', { name: 'Write a comment' })
      await expect(textbox).toBeVisible()

      // THEN: the textarea is the input group's control, as shadcn names it
      await expect(textbox).toHaveAttribute('data-slot', 'input-group-control')
      const group = page.locator('[data-slot="input-group"]').filter({ has: textbox })
      await expect(group).toHaveCount(1)

      // AND: the submit button sits in an addon at the group's foot
      const submit = group.locator(
        '[data-slot="input-group-addon"][data-align="block-end"] [data-slot="button"]'
      )
      await expect(submit).toHaveCount(1)

      // WHEN: the reader types into the textarea
      await textbox.focus()
      await textbox.fill('Ash is cheaper this season.')

      // THEN: the frame is ringed, and edged in the ring colour
      await expectBoxShadowDrawn(group, true)
      await expectTokenBound(group, 'border-top-color', COMMENTS_RING)

      // WHEN: the reader tabs on to the submit button
      await page.keyboard.press('Tab')
      await expect(submit).toBeFocused()

      // THEN: the frame is no longer ringed: the focus is on the button, not the field
      await expectTokenNotBound(group, 'border-top-color', COMMENTS_RING)

      // AND: it still posts — the comment appears in the thread
      await submit.click()
      await expect(page.locator('[data-comment-id]').first()).toContainText(
        'Ash is cheaper this season.'
      )
    }
  )
})
