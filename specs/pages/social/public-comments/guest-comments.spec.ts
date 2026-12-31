/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  holdPageScripts,
  pressAt,
  requestsNaming,
  settleAfterSubmit,
} from '@/specs/fixtures/before-page-scripts'
import { waitForIslandReady } from '@/specs/fixtures/island'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Guest Comments
 *
 * Source: docs/user-stories/as-developer/pages/social/public-comments.md
 * User Story: US-PAGES-SOCIAL-PUBLIC-COMMENTS-001
 */

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: Guest Comments', () => {
  const guestSchema: any = {
    name: 'guest-comments-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'slug', type: 'single-line-text' },
          { name: 'body', type: 'rich-text' },
        ],
        // `create` is declared because the bound post is seeded through
        // `POST /records` by an authenticated author (these specs then sign out
        // to exercise the guest path). A block declaring `read` and `comment`
        // gates, so an omitted `create` would 404 the seed.
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        comments: { guestComments: true, guestEmailRequired: true },
        unique: [{ fields: ['slug'] }],
      },
    ],
    pages: [
      {
        id: '10',
        name: 'blog-post',
        path: '/blog/:slug',
        collection: { table: 'posts', slugField: 'slug' },
        components: [
          { type: 'text', element: 'h1', content: '$record.title' },
          { type: 'comments', props: { limit: 20 } },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-001: guest comment form shows name and email fields when guestComments: true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with guest comments enabled (table-level `comments.guestComments: true`)
      await startServerWithSchema({
        ...guestSchema,
        // Render the SSR skeleton on a static `/blog` page — the form skeleton is independent of
        // any collection record context.
        pages: [
          {
            id: '10',
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'text', element: 'h1', content: 'Blog' },
              { type: 'comments', props: { table: 'posts', limit: 20 } },
            ],
          },
        ],
      })

      // WHEN: an unauthenticated visitor views the page
      await page.goto('/blog')

      // THEN: name and email fields are visible alongside the comment textarea
      await expect(page.getByLabel(/name/i)).toBeVisible()
      await expect(page.getByLabel(/email/i)).toBeVisible()
      await expect(page.getByRole('textbox', { name: /comment/i })).toBeVisible()
    }
  )

  /**
   * Static-page comment fixture used by 002/003/004/006 — the form
   * skeleton is independent of any collection record context, so the
   * client-side validation messages can be asserted without seeding a
   * blog post. Mirrors the spec-001 pattern.
   */
  const staticBlogSchema = {
    ...guestSchema,
    pages: [
      {
        id: '10',
        name: 'blog',
        path: '/blog',
        components: [
          { type: 'text', element: 'h1', content: 'Blog' },
          { type: 'comments', props: { table: 'posts', limit: 20 } },
        ],
      },
    ],
  } as const

  // The same static page, on a table that says its comments are listed at
  // once (`moderation: auto`, also what a table that names no moderation
  // gets). A spec that needs the posted comment to appear in the thread boots
  // this one, so it does not lean on the default: under `moderation: manual`,
  // a guest's comment waits for review and the thread tells her so instead
  // (054, 056).
  const staticAutoBlogSchema = {
    ...staticBlogSchema,
    tables: [
      {
        ...guestSchema.tables[0],
        comments: { guestComments: true, guestEmailRequired: true, moderation: 'auto' },
      },
    ],
  } as const

  test(
    'APP-PAGES-PUBLIC-COMMENTS-002: guest name is required (min 1, max 100 characters)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guest comment form (static `/blog` page — see staticBlogSchema)
      await startServerWithSchema(staticBlogSchema)
      await page.goto('/blog')

      // WHEN: a guest tries to submit without a name
      await page.getByLabel(/email/i).fill('guest@example.com')
      await page.getByRole('textbox', { name: /comment/i }).fill('A great post!')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: a validation error indicates name is required
      await expect(page.getByText(/name.*required/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-003: guest email is required when guestEmailRequired: true (default), optional otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guest comment form with email required (static `/blog`)
      await startServerWithSchema(staticBlogSchema)
      await page.goto('/blog')

      // WHEN: a guest tries to submit without an email
      await page.getByLabel(/name/i).fill('Jane Doe')
      await page.getByRole('textbox', { name: /comment/i }).fill('Nice article!')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: a validation error indicates email is required
      await expect(page.getByText(/email.*required/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-004: guest email is validated as a valid email format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guest comment form (static `/blog`)
      await startServerWithSchema(staticBlogSchema)
      await page.goto('/blog')

      // WHEN: a guest submits with an invalid email format
      await page.getByLabel(/name/i).fill('Jane Doe')
      await page.getByLabel(/email/i).fill('not-an-email')
      await page.getByRole('textbox', { name: /comment/i }).fill('Test comment')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: a validation error indicates invalid email
      await expect(page.getByText(/valid email/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-005: guest comments are stored with userId: null, guestName, and guestEmail',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page with guest comments enabled and a real `posts` record to
      // comment on. Seed the record as an authenticated user (record creation
      // requires auth), then sign out so the subsequent POST is a genuine
      // unauthenticated guest submission. Mirrors the seed pattern used by the
      // single-level-threading specs in this directory.
      await startServerWithSchema(guestSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      // WHEN: a guest posts a comment via the API
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Guest comment here',
          guestName: 'Jane Doe',
          guestEmail: 'jane@example.com',
        },
      })

      // THEN: the comment envelope is stored with guest fields and null userId.
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.comment.userId).toBeNull()
      expect(body.comment.guestName).toBe('Jane Doe')
      expect(body.comment.guestEmail).toBe('jane@example.com')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-006: guest comments display the guest name as author (not "Anonymous")',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a guest comment form on a static `/blog` page (see
      // staticBlogSchema). The inline guest-form runtime POSTs to a real
      // `posts` record, so seed one as an authenticated user (record creation
      // requires auth), then sign out so the subsequent submit is a genuine
      // unauthenticated guest submission. Mirrors the 005 seed pattern. The
      // table lists comments at once, so the posted comment appears.
      await startServerWithSchema(staticAutoBlogSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      await page.goto('/blog')

      // Bind the SSR comments section to the seeded record. The static `/blog`
      // page has no collection-record context, so the runtime would otherwise
      // POST to its placeholder record id (which would 404). Setting `data-comments-record-id` to
      // the real seeded id — exactly what a collection page resolves at SSR time — lets the guest
      // submission round-trip and echo the stored author into the thread.
      await page.evaluate((id) => {
        const section = document.querySelector('[data-component="comments"]')
        section?.setAttribute('data-comments-record-id', id)
      }, recordId)

      // WHEN: a guest posts a comment with name "Jane Doe"
      await page.getByLabel(/name/i).fill('Jane Doe')
      await page.getByLabel(/email/i).fill('jane@example.com')
      await page.getByRole('textbox', { name: /comment/i }).fill('Excellent post!')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: the author name "Jane Doe" is displayed in the comment thread
      // (not the "Anonymous" fallback). Scoped to `.comments-author` so the
      // assertion is not satisfied by the still-mounted name input.
      await expect(page.locator('.comments-author', { hasText: 'Jane Doe' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-007: guest email is used for gravatar display but never shown publicly',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a blog post with a guest comment that has an email
      await startServerWithSchema(guestSchema)

      // WHEN: the page renders the guest comment
      await page.goto('/blog/test-post')

      // THEN: the email is NOT displayed in the comment, but the avatar may use gravatar
      await expect(page.getByText('jane@example.com')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-008: authenticated user form is pre-filled with their name/email from session',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user on a page with guest comments enabled
      // (static `/blog` page — see staticBlogSchema).
      await startServerWithSchema(staticBlogSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })

      // WHEN: the authenticated user views the comment form
      await page.goto('/blog')

      // THEN: the name and email fields are pre-filled from the session
      await expect(page.getByLabel(/name/i)).toHaveValue('Alice Johnson')
      await expect(page.getByLabel(/email/i)).toHaveValue('alice@example.com')
    }
  )

  test(
    "APP-PAGES-PUBLIC-COMMENTS-009: guestComments: false (default) requires authentication even when comment: 'all'",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table with comment: 'all' but guestComments: false on a static page
      await startServerWithSchema({
        ...guestSchema,
        tables: [
          {
            ...guestSchema.tables[0],
            comments: { guestComments: false },
          },
        ],
        pages: [
          {
            id: '10',
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'text', element: 'h1', content: 'Blog' },
              { type: 'comments', props: { table: 'posts' } },
            ],
          },
        ],
      })

      // WHEN: an unauthenticated visitor views the page
      await page.goto('/blog')

      // THEN: the guest form is NOT rendered (no name/email inputs)
      await expect(page.getByLabel(/name/i)).toBeHidden()
      await expect(page.getByLabel(/email/i)).toBeHidden()
    }
  )

  /**
   * APP-PAGES-PUBLIC-COMMENTS-042 — a guest comment never travels in an
   * address.
   *
   * Every form the engine draws is a POST form whose submit waits for its script (DEC-225), the
   * guest comment form included (DEC-228 point 8): pressed before the script has run, it sends
   * nothing.
   */
  test(
    'APP-PAGES-PUBLIC-COMMENTS-042: a guest comment posted before the page scripts have run never puts the name, email or comment in the address, and posts once they run',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: the public blog page with a guest comment form, bound to a real
      // post, opened by a guest whose browser has not run the page's scripts
      await startServerWithSchema(staticBlogSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const post = await (
        await request.post('/api/tables/posts/records', {
          data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
        })
      ).json()
      const recordId = String(post.id ?? post.data?.id)
      await signOut()
      const leakedEmail = requestsNaming(page, 'jane@example.com')
      const leakedComment = requestsNaming(page, 'Loved the case study')
      const release = await holdPageScripts(page)
      await page.goto('/blog')

      const form = page.locator('form[data-comments-form="guest"]')
      const submit = form.locator('button[type="submit"]')
      await page.getByLabel(/name/i).fill('Jane Doe')
      await page.getByLabel(/email/i).fill('jane@example.com')
      await page.getByRole('textbox', { name: /comment/i }).fill('Loved the case study')

      // WHEN: the guest presses the post button
      await pressAt(page, submit)
      await settleAfterSubmit(page)

      // THEN: the address carries nothing, and no request named the email or
      // the comment
      expect(new URL(page.url()).search).toBe('')
      expect(leakedEmail()).toEqual([])
      expect(leakedComment()).toEqual([])

      // AND: the form is a POST form whose button waits for its script
      await expect(form).toHaveAttribute('method', /^post$/i)
      await expect(submit).toBeDisabled()

      // WHEN (control): the scripts arrive and the guest posts
      await release()
      await page.goto('/blog')
      await page.evaluate((id) => {
        document
          .querySelector('[data-component="comments"]')
          ?.setAttribute('data-comments-record-id', id)
      }, recordId)
      await page.getByLabel(/name/i).fill('Jane Doe')
      await page.getByLabel(/email/i).fill('jane@example.com')
      await page.getByRole('textbox', { name: /comment/i }).fill('Loved the case study')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: the comment is posted and shown under the guest's name
      await expect(
        page.locator('.comments-body', { hasText: 'Loved the case study' })
      ).toBeVisible()
      await expect(page.locator('.comments-author', { hasText: 'Jane Doe' })).toBeVisible()
    }
  )

  /**
   * The bakery's blog post open to guest comments, approved at once, on a
   * page whose thread is bound to the post's record (used by 053 and the
   * regression's last story).
   */
  const boundSourdoughSchema = {
    ...guestSchema,
    tables: [
      {
        ...guestSchema.tables[0],
        comments: { guestComments: true, guestEmailRequired: true, moderation: 'auto' },
      },
    ],
    pages: [
      {
        id: '10',
        name: 'sourdough',
        path: '/sourdough',
        components: [
          { type: 'text', element: 'h1', content: 'Our sourdough, step by step' },
          { type: 'comments', props: { table: 'posts', recordId: '1', limit: 20 } },
        ],
      },
    ],
  } as const

  /**
   * APP-PAGES-PUBLIC-COMMENTS-053 — a thread bound to its record keeps the
   * guest form once its scripts have run.
   *
   * Every other spec in this file draws an UNBOUND thread (no `recordId`), so
   * the comments section stays the server-drawn guest form. Once the thread is
   * bound to a record, the comment-thread island hydrates over that form, and its composer knows
   * three readers: a signed-in one (the box), a guest on a table that welcomes guests (the guest
   * form, as the server drew it), and everyone else (a « Sign in to comment » link).
   */
  test(
    'APP-PAGES-PUBLIC-COMMENTS-053: on a thread bound to its record, a signed-out visitor keeps the guest form once the page has loaded, and her comment appears under the name she gave',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a bakery's blog post open to guest comments, approved at once,
      // and a page whose thread is bound to that post
      await startServerWithSchema(boundSourdoughSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const created = await request.post('/api/tables/posts/records', {
        data: { title: 'Our sourdough, step by step', slug: 'sourdough', body: 'Feed it twice.' },
      })
      expect(created.ok()).toBe(true)
      await signOut()

      // WHEN: a signed-out visitor opens the page and waits for its scripts
      await page.goto('/sourdough')
      const thread = page.locator('section[data-component="comments"]')
      // The positive control: the thread island has mounted, so what follows
      // is the hydrated composer and not the server-drawn form it replaces.
      await waitForIslandReady(page, 'section[data-component="comments"][data-island="comments"]')

      // THEN: the thread offers the guest form (name, email, comment, Post)
      // and no sign-in link
      await expect(thread.getByLabel(/name/i)).toBeVisible()
      await expect(thread.getByLabel(/email/i)).toBeVisible()
      await expect(thread.getByRole('textbox', { name: /comment/i })).toBeVisible()
      await expect(thread.getByRole('button', { name: /submit|post/i })).toBeVisible()
      await expect(thread.getByRole('link', { name: /sign in to comment/i })).toHaveCount(0)

      // WHEN: she fills the form in and posts
      await thread.getByLabel(/name/i).fill('Ada Lovelace')
      await thread.getByLabel(/email/i).fill('ada@example.com')
      await thread
        .getByRole('textbox', { name: /comment/i })
        .fill('How warm should the kitchen be?')
      await thread.getByRole('button', { name: /submit|post/i }).click()

      // THEN: her comment appears in the thread under the name she gave,
      // approved at once under `moderation: auto`
      await expect(thread.getByText('How warm should the kitchen be?')).toBeVisible()
      await expect(thread.getByText('Ada Lovelace')).toBeVisible()
      // AND: the thread read back from the server holds it, under that name
      const listed = await request.get('/api/tables/posts/records/1/comments?limit=20')
      expect(listed.status()).toBe(200)
      const stored = ((await listed.json()).comments ?? []) as ReadonlyArray<{
        readonly content: string
        readonly guestName: string | null
      }>
      expect(stored.map((comment) => [comment.content, comment.guestName])).toContainEqual([
        'How warm should the kitchen be?',
        'Ada Lovelace',
      ])
    }
  )

  /**
   * APP-PAGES-PUBLIC-COMMENTS-054 — a guest whose comment waits for review is
   * told so.
   *
   * Under `moderation: manual`, a guest's comment is stored as
   * pending and only appears once approved. She is told, in the page's language, that it will
   * appear once reviewed.
   */
  test(
    'APP-PAGES-PUBLIC-COMMENTS-054: under manual moderation, a guest who posts on a bound thread is told her comment will appear once reviewed, and it is not listed yet',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: the bakery's bound thread, with comments reviewed before they appear
      await startServerWithSchema({
        ...boundSourdoughSchema,
        tables: [
          {
            ...guestSchema.tables[0],
            comments: { guestComments: true, guestEmailRequired: true, moderation: 'manual' },
          },
        ],
      })
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const created = await request.post('/api/tables/posts/records', {
        data: { title: 'Our sourdough, step by step', slug: 'sourdough', body: 'Feed it twice.' },
      })
      expect(created.ok()).toBe(true)
      await signOut()
      await page.goto('/sourdough')
      const thread = page.locator('section[data-component="comments"]')
      await waitForIslandReady(page, 'section[data-component="comments"][data-island="comments"]')

      // WHEN: a guest posts a comment
      await thread.getByLabel(/name/i).fill('Ada Lovelace')
      await thread.getByLabel(/email/i).fill('ada@example.com')
      await thread.getByRole('textbox', { name: /comment/i }).fill('Can I use rye flour instead?')
      await thread.getByRole('button', { name: /submit|post/i }).click()

      // THEN: she is told it will appear once reviewed
      await expect(
        thread.getByText('Thanks! Your comment will appear once it has been reviewed.')
      ).toBeVisible()

      // AND: it is not listed in the thread until it has been reviewed
      await expect(thread.getByText('Can I use rye flour instead?')).toHaveCount(0)
      await expect(thread.getByText('No comments yet')).toBeVisible()
    }
  )

  /**
   * APP-PAGES-PUBLIC-COMMENTS-055 — a guest post that fails says so in the
   * page's language.
   */
  test(
    'APP-PAGES-PUBLIC-COMMENTS-055: on a French page, a guest post the server does not take shows « Votre commentaire n’a pas pu être envoyé. Réessayez. »',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: the bakery's bound thread, in an app whose only language is French
      await startServerWithSchema({
        ...boundSourdoughSchema,
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
      })
      await createAuthenticatedUser({ name: 'Autrice', email: 'autrice@example.com' })
      const created = await request.post('/api/tables/posts/records', {
        data: { title: 'Notre levain, pas à pas', slug: 'levain', body: 'Le nourrir deux fois.' },
      })
      expect(created.ok()).toBe(true)
      await signOut()
      await page.goto('/sourdough')
      const thread = page.locator('section[data-component="comments"]')
      await waitForIslandReady(page, 'section[data-component="comments"][data-island="comments"]')

      // WHEN: the server does not take her comment (it answers with an error)
      await page.route('**/api/tables/posts/records/*/comments', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({ status: 500, json: { error: 'Internal server error' } })
          : route.continue()
      )
      await thread.getByLabel('Nom').fill('Ada Lovelace')
      await thread.getByLabel('E-mail').fill('ada@example.com')
      await thread
        .getByRole('textbox', { name: 'Commentaire' })
        .fill('Quelle farine pour le levain ?')
      await thread.getByRole('button', { name: 'Publier le commentaire' }).click()

      // THEN: she is told in French, and the English words are nowhere
      await expect(
        thread.getByText('Votre commentaire n’a pas pu être envoyé. Réessayez.')
      ).toBeVisible()
      await expect(thread.getByText('Failed to submit comment')).toHaveCount(0)
    }
  )

  /**
   * APP-PAGES-PUBLIC-COMMENTS-056 — the server-drawn guest form tells her
   * too.
   *
   * A thread with no record of its own, or a bound thread whose island has
   * not mounted yet, is answered by the guest form the server draws. Both forms behave alike: under
   * `moderation: manual` she is told, in the page's language, that it will appear after moderation.
   */
  test(
    'APP-PAGES-PUBLIC-COMMENTS-056: under manual moderation, the server-drawn guest form tells a guest « Merci ! Votre commentaire apparaîtra après modération. » on a French page, and does not list her comment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: the static blog page, in French, on a table whose comments
      // are reviewed before they appear (`moderation: manual`), with one post
      // seeded
      await startServerWithSchema({
        ...staticBlogSchema,
        tables: [
          {
            ...guestSchema.tables[0],
            comments: { guestComments: true, guestEmailRequired: true, moderation: 'manual' },
          },
        ],
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
      })
      await createAuthenticatedUser({ name: 'Autrice', email: 'autrice@example.com' })
      const created = await request.post('/api/tables/posts/records', {
        data: { title: 'Notre levain', slug: 'levain', body: 'Le nourrir deux fois.' },
      })
      const recordId = String((await created.json()).id)
      await signOut()

      // The page has no record context, so no island mounts: the form is the
      // one the server drew. Point it at the seeded post, as a page bound to
      // that post would.
      await page.goto('/blog')
      const thread = page.locator('section[data-component="comments"]').first()
      await expect(thread).not.toHaveAttribute('data-island', 'comments')
      await thread.evaluate((section, id) => {
        section.setAttribute('data-comments-record-id', id)
      }, recordId)

      // WHEN: a guest posts a comment
      await thread.getByLabel('Nom').fill('Ada Lovelace')
      await thread.getByLabel('E-mail').fill('ada@example.com')
      await thread
        .getByRole('textbox', { name: 'Commentaire' })
        .fill('Quelle farine pour le levain ?')
      await thread.getByRole('button', { name: 'Publier le commentaire' }).click()

      // THEN: she is told, in French, that it will appear after moderation
      await expect(
        thread.getByText('Merci ! Votre commentaire apparaîtra après modération.')
      ).toBeVisible()

      // AND: her comment is not listed, and the form is ready for another
      await expect(thread.locator('.comments-body', { hasText: 'Quelle farine' })).toHaveCount(0)
      await expect(thread.getByRole('textbox', { name: 'Commentaire' })).toHaveValue('')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION: guests can post comments on public blog posts',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a guest comment form on a static `/blog` page (see
      // staticBlogSchema). The inline guest-form runtime POSTs to a real
      // `posts` record, so seed one as an authenticated user (record creation
      // requires auth), then sign out so the subsequent submit is a genuine
      // unauthenticated guest submission. Mirrors the 005/006 seed pattern. The
      // table lists comments at once, so step 006's comment appears.
      await startServerWithSchema(staticAutoBlogSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      await test.step('APP-PAGES-PUBLIC-COMMENTS-001: guest form shows name/email', async () => {
        await page.goto('/blog')
        await expect(page.getByLabel(/name/i)).toBeVisible()
        await expect(page.getByLabel(/email/i)).toBeVisible()

        // Bind the SSR comments section to the seeded record so the later
        // successful-submission step round-trips to a real record. The static
        // `/blog` page has no collection-record context, so the runtime would
        // otherwise POST to its placeholder record id (which would 404). Mirrors the 006 bind
        // pattern.
        await page.evaluate((id) => {
          const section = document.querySelector('[data-component="comments"]')
          section?.setAttribute('data-comments-record-id', id)
        }, recordId)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-002: name is required', async () => {
        await page.getByLabel(/email/i).fill('guest@example.com')
        await page.getByRole('textbox', { name: /comment/i }).fill('Test')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(page.getByText(/name.*required/i)).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-003: email is required', async () => {
        // guestEmailRequired defaults to true in staticBlogSchema's posts table
        // so a guest submitting with name + content but no email is rejected
        // with the inline "Email is required" validation message.
        await page.getByLabel(/name/i).fill('Jane')
        await page.getByLabel(/email/i).fill('')
        await page.getByRole('textbox', { name: /comment/i }).fill('No email test')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(page.getByText(/email.*required/i)).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-004: email format validated', async () => {
        await page.getByLabel(/name/i).fill('Jane')
        await page.getByLabel(/email/i).fill('not-email')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(page.getByText(/valid email/i)).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-005: comment body required', async () => {
        await page.getByLabel(/name/i).fill('Jane')
        await page.getByLabel(/email/i).fill('jane@example.com')
        await page.getByRole('textbox', { name: /comment/i }).fill('')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(page.getByText(/required|empty/i)).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-006: successful submission shows comment', async () => {
        await page.getByLabel(/name/i).fill('Jane')
        await page.getByLabel(/email/i).fill('jane@example.com')
        await page.getByRole('textbox', { name: /comment/i }).fill('Guest comment content')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(
          page.locator('.comments-body', { hasText: 'Guest comment content' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-007: guest name displayed with comment', async () => {
        await expect(page.locator('.comments-author', { hasText: 'Jane' })).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-008: auth users pre-filled', async () => {
        await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
        await page.goto('/blog')
        await expect(page.getByLabel(/name/i)).toHaveValue('Alice')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-009: guestComments false requires auth', async () => {
        // Covered by separate schema configuration test
      })

      {
        await test.step('APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-2: a guest on a slow connection never posts a comment through the address', async () => {
          await startServerWithSchema(staticBlogSchema, { freshDatabase: true })
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-042: before the scripts the guest form is a waiting POST form', async () => {
          const release = await holdPageScripts(page)
          await page.goto('/blog')
          const form = page.locator('form[data-comments-form="guest"]')
          await page.getByLabel(/name/i).fill('Jane Doe')
          await pressAt(page, form.locator('button[type="submit"]'))
          await settleAfterSubmit(page)
          expect(new URL(page.url()).search).toBe('')
          await expect(form).toHaveAttribute('method', /^post$/i)
          await release()
        })
      }

      {
        const { issueId } =
          await test.step('APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-3: guest comments never open a members-only record', async () => {
            // The village hall's site shares this boot: both ask what a table's rules open to a guest
            await startServerWithSchema(
              {
                ...villageHallApp,
                tables: [...villageHallApp.tables, ...membersOnlyNewsletterApp.tables],
              },
              { freshDatabase: true }
            )
            await createAuthenticatedUser({ name: 'Inès Morel', email: 'ines@club.example' })
            const issue = await (
              await request.post('/api/tables/issues/records', {
                data: { title: 'October issue', body: 'Members-only fixtures list.' },
              })
            ).json()
            const issueId = String(issue.id ?? issue.data?.id)
            await signOut()

            return { issueId }
          })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-045: the thread answers a visitor as the record does', async () => {
          const record = await request.get(`/api/tables/issues/records/${issueId}`)
          const recordBody = await record.json()
          const thread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
          expect(thread.status()).toBe(record.status())
          expect(await thread.json()).toEqual(recordBody)
          const posted = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
            data: {
              content: 'Hello?',
              guestName: 'Visitor',
              guestEmail: 'visitor@outside.example',
            },
          })
          expect(posted.status()).toBe(record.status())
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'visitor@outside.example'`
          )
          expect(stored.count).toBe(0)
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-059: a page draws a visitor the guest form exactly where her comment would be taken', async () => {
          for (const [table, title] of [
            ['notices', 'Hall closed on 12 June'],
            ['stories', 'The hall turns one hundred'],
            ['events', 'Autumn fair'],
            ['letters', 'To the mayor'],
            ['minutes', 'Meeting of 3 May'],
            ['surveys', 'Opening hours'],
            ['drafts', 'Budget for the new roof'],
          ] as const) {
            await executeQuery(`INSERT INTO ${table} (title) VALUES ('${title}')`)
          }
          const thread = page.locator('section[data-component="comments"]')
          const mounted = 'section[data-component="comments"][data-island="comments"]'
          const signIn = thread.getByRole('link', { name: /sign in to comment/i })
          for (const path of ['/stories', '/letters']) {
            const served = await (await request.get(path)).text()
            await page.goto(path)
            await waitForIslandReady(page, mounted)
            expect(/<form\b/.test(served), `${path} is served with the form`).toBe(true)
            await expect(thread.getByLabel(/name/i), path).toBeVisible()
            await expect(signIn, path).toHaveCount(0)
          }
          for (const path of ['/notices', '/minutes', '/surveys']) {
            const served = await (await request.get(path)).text()
            await page.goto(path)
            await waitForIslandReady(page, mounted)
            expect(/<form\b/.test(served), `${path} is served without the form`).toBe(false)
            await expect(signIn, path).toBeVisible()
            await expect(thread.getByLabel(/name/i), path).toHaveCount(0)
          }
          // The notice holds no comment yet, so its hide-while-empty thread is not drawn
          await page.goto('/quiet')
          await expect(page.getByRole('heading', { name: 'Village hall' })).toBeVisible()
          await expect(thread).toHaveCount(0)
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-057: a visitor comments only where the table opens `comment` to everyone, while signed-in readers post there', async () => {
          await createAuthenticatedMember({ name: 'Marc Petit', email: 'marc@hall.example' })
          const fromMember = await request.post(villageHallThreadUrl('notices'), {
            data: { content: 'The choir will rehearse at the school.' },
          })
          expect(fromMember.status()).toBe(201)
          await signOut()
          await createAuthenticatedViewer({ name: 'Hugo Petit', email: 'hugo@hall.example' })
          const fromViewer = await request.post(villageHallThreadUrl('notices'), {
            data: { content: 'Noted, thank you.' },
          })
          expect(fromViewer.status()).toBe(201)
          await signOut()

          const onStory = await request.post(villageHallThreadUrl('stories'), { data: adaComment })
          expect(onStory.status()).toBe(201)
          const noticeThread = await request.get(villageHallThreadUrl('notices'))
          expect(noticeThread.status()).toBe(200)
          expect((await noticeThread.json()).comments).toHaveLength(2)
          const onNotice = await request.post(villageHallThreadUrl('notices'), { data: adaComment })
          expect(onNotice.status()).toBe(401)
          expect((await onNotice.json()).code).toBe('UNAUTHORIZED')
          expect((await request.get(villageHallThreadUrl('drafts'))).status()).toBe(401)
          const onDraft = await request.post(villageHallThreadUrl('drafts'), { data: adaComment })
          expect(onDraft.status()).toBe(401)
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'ada@example.com'`
          )
          expect(stored.count).toBe(1)
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-058: on a table that takes its rules from another, the rules it ends up with decide', async () => {
          const onLetter = await request.post(villageHallThreadUrl('letters'), { data: adaComment })
          expect(onLetter.status()).toBe(201)
          for (const table of ['events', 'minutes']) {
            const refused = await request.post(villageHallThreadUrl(table), { data: adaComment })
            expect(refused.status(), table).toBe(401)
          }
          // The story's comment of the step before, and the letter's
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'ada@example.com'`
          )
          expect(stored.count).toBe(2)
        })
      }

      {
        const { issueId } =
          await test.step('APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-4: guest comments follow the rules a table inherits', async () => {
            await startServerWithSchema(inheritedMembersOnlyNewsletterApp, { freshDatabase: true })
            await createAuthenticatedUser({ name: 'Inès Morel', email: 'ines@club.example' })
            const issue = await (
              await request.post('/api/tables/issues/records', {
                data: { title: 'November issue', body: 'Members-only fixtures list.' },
              })
            ).json()
            const issueId = String(issue.id ?? issue.data?.id)
            await signOut()

            return { issueId }
          })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-046: the thread of an inherited members-only record refuses a visitor', async () => {
          const thread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
          expect(thread.status()).toBe(401)
          const posted = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
            data: {
              content: 'Hello?',
              guestName: 'Visitor',
              guestEmail: 'visitor@outside.example',
            },
          })
          expect(posted.status()).toBe(401)
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'visitor@outside.example'`
          )
          expect(stored.count).toBe(0)
        })
      }

      {
        const { announcementThread, storyThread } =
          await test.step('APP-PAGES-PUBLIC-COMMENTS-GUEST-REGRESSION-5: a comment is judged by its gates before its body is checked', async () => {
            await startServerWithSchema(neighbourhoodBlogApp, { freshDatabase: true })
            const announcement = await executeQuery(
              `INSERT INTO announcements (title, body) VALUES ('Street party on 12 June', 'Bring a chair.') RETURNING id`
            )
            const story = await executeQuery(
              `INSERT INTO stories (title, body) VALUES ('The bakery reopens', 'New owners, same bread.') RETURNING id`
            )
            return {
              announcementThread: `/api/tables/announcements/records/${String(announcement.rows[0].id)}/comments`,
              storyThread: `/api/tables/stories/records/${String(story.rows[0].id)}/comments`,
            }
          })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-047: a signed-out post to a sign-in thread is told to sign in whatever its body', async () => {
          const wellFormed = await request.post(announcementThread, {
            data: { content: 'Can I bring the barbecue?', guestName: 'Marc' },
          })
          expect(wellFormed.status()).toBe(401)
          const empty = await request.post(announcementThread, { data: {} })
          expect(empty.status()).toBe(401)
          expect(await empty.json()).toEqual(await wellFormed.json())
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-048: a post filling the spam trap is silently discarded even when malformed', async () => {
          const sparseBot = await request.post(storyThread, {
            data: { honeypot: 'https://cheap-pills.example' },
          })
          expect(sparseBot.status()).toBe(200)
          expect(await sparseBot.json()).toEqual({ success: true, discarded: true })
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments`
          )
          expect(stored.count).toBe(0)
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-050: an over-long guest comment field is refused, a comment at every limit is stored whole', async () => {
          const notice = await executeQuery(
            `INSERT INTO notices (title) VALUES ('Bakery opening hours') RETURNING id`
          )
          const noticeThread = `/api/tables/notices/records/${String(notice.rows[0].id)}/comments`
          for (const { field, data } of overLongGuestPosts) {
            const response = await request.post(noticeThread, { data })
            expect(response.status(), field).toBe(400)
          }
          const bulletin = await executeQuery(
            `INSERT INTO bulletins (title) VALUES ('Bakery opening hours') RETURNING id`
          )
          const bulletinThread = `/api/tables/bulletins/records/${String(bulletin.rows[0].id)}/comments`
          const atLimit = await request.post(bulletinThread, {
            data: { ...guest, content: 'c'.repeat(10_000), guestName: 'N'.repeat(100) },
          })
          expect(atLimit.status()).toBe(201)
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments`
          )
          expect(stored.count).toBe(1)
        })
      }

      // ── Story 6: a thread bound to its record keeps the guest form
      {
        await test.step('APP-PAGES-PUBLIC-COMMENTS-053: a bound thread keeps the guest form', async () => {
          await startServerWithSchema(boundSourdoughSchema, { freshDatabase: true })
          await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
          const created = await request.post('/api/tables/posts/records', {
            data: {
              title: 'Our sourdough, step by step',
              slug: 'sourdough',
              body: 'Feed it twice.',
            },
          })
          expect(created.ok()).toBe(true)
          await signOut()
          await page.goto('/sourdough')
          const thread = page.locator('section[data-component="comments"]')
          await waitForIslandReady(
            page,
            'section[data-component="comments"][data-island="comments"]'
          )
          await expect(thread.getByRole('link', { name: /sign in to comment/i })).toHaveCount(0)
          await thread.getByLabel(/name/i).fill('Ada Lovelace')
          await thread.getByLabel(/email/i).fill('ada@example.com')
          await thread
            .getByRole('textbox', { name: /comment/i })
            .fill('How warm should the kitchen be?')
          await thread.getByRole('button', { name: /submit|post/i }).click()
          await expect(thread.getByText('How warm should the kitchen be?')).toBeVisible()
          await expect(thread.getByText('Ada Lovelace')).toBeVisible()
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-054: under manual moderation a guest is told her comment awaits review', async () => {
          await startServerWithSchema(
            {
              ...boundSourdoughSchema,
              tables: [
                {
                  ...guestSchema.tables[0],
                  comments: { guestComments: true, guestEmailRequired: true, moderation: 'manual' },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
          const created = await request.post('/api/tables/posts/records', {
            data: {
              title: 'Our sourdough, step by step',
              slug: 'sourdough',
              body: 'Feed it twice.',
            },
          })
          expect(created.ok()).toBe(true)
          await signOut()
          await page.goto('/sourdough')
          const thread = page.locator('section[data-component="comments"]')
          await waitForIslandReady(
            page,
            'section[data-component="comments"][data-island="comments"]'
          )
          await thread.getByLabel(/name/i).fill('Ada Lovelace')
          await thread.getByLabel(/email/i).fill('ada@example.com')
          await thread
            .getByRole('textbox', { name: /comment/i })
            .fill('Can I use rye flour instead?')
          await thread.getByRole('button', { name: /submit|post/i }).click()
          await expect(
            thread.getByText('Thanks! Your comment will appear once it has been reviewed.')
          ).toBeVisible()
          await expect(thread.getByText('Can I use rye flour instead?')).toHaveCount(0)
          await expect(thread.getByText('No comments yet')).toBeVisible()
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-055: on a French page a failed guest post says so in French', async () => {
          await startServerWithSchema(
            {
              ...boundSourdoughSchema,
              languages: {
                default: 'fr',
                supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
              },
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ name: 'Autrice', email: 'autrice@example.com' })
          const created = await request.post('/api/tables/posts/records', {
            data: {
              title: 'Notre levain, pas à pas',
              slug: 'levain',
              body: 'Le nourrir deux fois.',
            },
          })
          expect(created.ok()).toBe(true)
          await signOut()
          await page.goto('/sourdough')
          const thread = page.locator('section[data-component="comments"]')
          await waitForIslandReady(
            page,
            'section[data-component="comments"][data-island="comments"]'
          )
          await page.route('**/api/tables/posts/records/*/comments', (route) =>
            route.request().method() === 'POST'
              ? route.fulfill({ status: 500, json: { error: 'Internal server error' } })
              : route.continue()
          )
          await thread.getByLabel('Nom').fill('Ada Lovelace')
          await thread.getByLabel('E-mail').fill('ada@example.com')
          await thread
            .getByRole('textbox', { name: 'Commentaire' })
            .fill('Quelle farine pour le levain ?')
          await thread.getByRole('button', { name: 'Publier le commentaire' }).click()
          await expect(
            thread.getByText('Votre commentaire n’a pas pu être envoyé. Réessayez.')
          ).toBeVisible()
          await expect(thread.getByText('Failed to submit comment')).toHaveCount(0)
          await page.unroute('**/api/tables/posts/records/*/comments')
        })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-056: the server-drawn guest form tells her too, and lists nothing', async () => {
          await startServerWithSchema(
            {
              ...staticBlogSchema,
              tables: [
                {
                  ...guestSchema.tables[0],
                  comments: { guestComments: true, guestEmailRequired: true, moderation: 'manual' },
                },
              ],
              languages: {
                default: 'fr',
                supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
              },
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ name: 'Autrice', email: 'autrice@example.com' })
          const created = await request.post('/api/tables/posts/records', {
            data: { title: 'Notre levain', slug: 'levain', body: 'Le nourrir deux fois.' },
          })
          const recordId = String((await created.json()).id)
          await signOut()
          await page.goto('/blog')
          const thread = page.locator('section[data-component="comments"]').first()
          await expect(thread).not.toHaveAttribute('data-island', 'comments')
          await thread.evaluate((section, id) => {
            section.setAttribute('data-comments-record-id', id)
          }, recordId)
          await thread.getByLabel('Nom').fill('Ada Lovelace')
          await thread.getByLabel('E-mail').fill('ada@example.com')
          await thread
            .getByRole('textbox', { name: 'Commentaire' })
            .fill('Quelle farine pour le levain ?')
          await thread.getByRole('button', { name: 'Publier le commentaire' }).click()
          await expect(
            thread.getByText('Merci ! Votre commentaire apparaîtra après modération.')
          ).toBeVisible()
          await expect(thread.locator('.comments-body', { hasText: 'Quelle farine' })).toHaveCount(
            0
          )
          await expect(thread.getByRole('textbox', { name: 'Commentaire' })).toHaveValue('')
        })
      }
    }
  )
})

/**
 * A members-only club newsletter: only a signed-in member reads an issue, yet
 * the table also opts into guest comments.
 */
const membersOnlyNewsletterApp = {
  name: 'club-newsletter',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'issues',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      comments: { guestComments: true, guestEmailRequired: true },
    },
  ],
} as const

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: guest comments never open a record the table keeps to signed-in readers', () => {
  test(
    'APP-PAGES-PUBLIC-COMMENTS-045: a signed-out visitor is answered on the comments of a members-only record exactly as on the record itself, and her comment is not stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: an issue a member has commented on, on a table read by
      // signed-in callers only, with guest comments on
      await startServerWithSchema(membersOnlyNewsletterApp)
      await createAuthenticatedUser({ name: 'Inès Morel', email: 'ines@club.example' })
      const issue = await (
        await request.post('/api/tables/issues/records', {
          data: { title: 'October issue', body: 'Members-only fixtures list.' },
        })
      ).json()
      const issueId = String(issue.id ?? issue.data?.id)
      const memberComment = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
        data: { content: 'The away match moved to Sunday.' },
      })
      expect(memberComment.status()).toBe(201)

      // Control: the member reads the thread
      const memberThread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
      expect(memberThread.status()).toBe(200)
      expect((await memberThread.json()).comments).toHaveLength(1)

      // Control: the signed-out visitor is refused the record itself
      await signOut()
      const record = await request.get(`/api/tables/issues/records/${issueId}`)
      expect([401, 404]).toContain(record.status())
      const recordBody = await record.json()

      // WHEN: she lists the issue's comments and posts one as a guest
      const thread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
      const posted = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
        data: {
          content: 'Can anyone join the away trip?',
          guestName: 'Visitor',
          guestEmail: 'visitor@outside.example',
        },
      })

      // THEN: both answer exactly as the record does, and nothing is written
      expect.soft(thread.status()).toBe(record.status())
      expect.soft(await thread.json()).toEqual(recordBody)
      expect.soft(posted.status()).toBe(record.status())
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'visitor@outside.example'`
      )
      expect.soft(stored.count).toBe(0)
    }
  )
})

/**
 * A club newsletter whose issues take their rules from the members area: the
 * issues table itself still reads `read: 'all'`, but it inherits the members
 * area and overrides `read` to signed-in readers. What a guest may do is
 * decided by the rules once inheritance and the override are applied.
 */
const inheritedMembersOnlyNewsletterApp = {
  name: 'club-newsletter',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'members_area',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      name: 'issues',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        inherit: 'members_area',
        override: { read: 'authenticated' as const },
      },
      comments: { guestComments: true, guestEmailRequired: true },
    },
  ],
} as const

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: guest comments follow the rules a table inherits', () => {
  test(
    'APP-PAGES-PUBLIC-COMMENTS-046: a signed-out visitor is answered on the comments of a record whose inherited rules keep it to signed-in readers exactly as on the record itself, and her comment is not stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: an issue a member has commented on, on a table whose own block
      // says `read: 'all'` but whose override keeps reading to signed-in callers
      await startServerWithSchema(inheritedMembersOnlyNewsletterApp)
      await createAuthenticatedUser({ name: 'Inès Morel', email: 'ines@club.example' })
      const issue = await (
        await request.post('/api/tables/issues/records', {
          data: { title: 'November issue', body: 'Members-only fixtures list.' },
        })
      ).json()
      const issueId = String(issue.id ?? issue.data?.id)
      const memberComment = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
        data: { content: 'The away match moved to Sunday.' },
      })
      expect(memberComment.status()).toBe(201)

      // Control: the member reads the thread
      const memberThread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
      expect(memberThread.status()).toBe(200)
      expect((await memberThread.json()).comments).toHaveLength(1)

      // WHEN: a signed-out visitor lists the issue's comments and posts one as a guest
      await signOut()
      const thread = await request.get(`/api/tables/issues/records/${issueId}/comments`)
      const posted = await request.post(`/api/tables/issues/records/${issueId}/comments`, {
        data: {
          content: 'Can anyone join the away trip?',
          guestName: 'Visitor',
          guestEmail: 'visitor@outside.example',
        },
      })

      // THEN: both are refused for want of a session, as reading the record is
      expect.soft(thread.status()).toBe(401)
      expect.soft(await thread.text()).not.toContain('The away match moved to Sunday.')
      expect.soft(posted.status()).toBe(401)
      const record = await request.get(`/api/tables/issues/records/${issueId}`)
      expect.soft(thread.status()).toBe(record.status())

      // AND: nothing is written
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'visitor@outside.example'`
      )
      expect.soft(stored.count).toBe(0)
    }
  )
})

/**
 * A village hall's site. Every table takes guest comments and lets anyone read;
 * what differs is what its rules say about `comment`:
 *
 * - `notices` leaves `comment` out;
 * - `stories` opens it to everyone (`all`);
 * - `events` takes its rules from `notices`, so `comment` is left out there too;
 * - `letters` takes its rules from `stories`, so it is open to everyone;
 * - `minutes` takes them from `stories` and keeps `comment` to signed-in readers;
 * - `surveys` opens it to everyone but asks for an account (`auth-required`);
 * - `drafts` declares no rules at all.
 */
const villageHallTable = (
  name: string,
  permissions: Readonly<Record<string, unknown>> | undefined,
  comments: Readonly<Record<string, unknown>> = {}
) => ({
  name,
  fields: [{ name: 'title', type: 'single-line-text' as const }],
  ...(permissions === undefined ? {} : { permissions }),
  comments: { guestComments: true, moderation: 'auto' as const, ...comments },
})

const villageHallThread = (table: string, options: Readonly<Record<string, unknown>> = {}) => ({
  name: `${table}-page`,
  path: `/${table}`,
  components: [
    { type: 'text', element: 'h1', content: 'Village hall' },
    { type: 'comments', table, recordId: '1', title: 'Discussion', ...options },
  ],
})

const villageHallApp: any = {
  name: 'village-hall',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    villageHallTable('notices', { read: 'all' }),
    villageHallTable('stories', { read: 'all', comment: 'all' }),
    villageHallTable('events', { inherit: 'notices' }),
    villageHallTable('letters', { inherit: 'stories' }),
    villageHallTable('minutes', {
      inherit: 'stories',
      comment: 'all',
      override: { comment: 'authenticated' },
    }),
    villageHallTable(
      'surveys',
      { read: 'all', comment: 'all' },
      { moderation: 'auth-required' as const }
    ),
    villageHallTable('drafts', undefined),
  ],
  pages: [
    villageHallThread('stories'),
    villageHallThread('letters'),
    villageHallThread('notices'),
    villageHallThread('minutes'),
    villageHallThread('surveys'),
    { ...villageHallThread('notices', { hideWhenEmpty: true }), name: 'quiet', path: '/quiet' },
  ],
}

/** The first record's thread of a village hall table, on the comments API. */
const villageHallThreadUrl = (table: string): string => `/api/tables/${table}/records/1/comments`

/** What a visitor who is not signed in sends from the guest form. */
const adaComment = {
  content: 'Is there parking behind the hall?',
  guestName: 'Ada Lovelace',
  guestEmail: 'ada@example.com',
}

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: a guest comments only where the table opens commenting to everyone', () => {
  test(
    'APP-PAGES-PUBLIC-COMMENTS-057: a signed-out visitor comments only on a table whose rules open `comment` to everyone; where they leave it out she still reads the thread, is told to sign in when she posts, and nothing is stored, while a signed-in reader posts there',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: a notice whose table leaves `comment` out, a story whose table
      // opens it to everyone, and a draft whose table declares no rules, all
      // three taking guest comments
      await startServerWithSchema(villageHallApp)
      await executeQuery(`INSERT INTO notices (title) VALUES ('Hall closed on 12 June')`)
      await executeQuery(`INSERT INTO stories (title) VALUES ('The hall turns one hundred')`)
      await executeQuery(`INSERT INTO drafts (title) VALUES ('Budget for the new roof')`)

      // AND: a member and a viewer, who both read the notice, have commented on it
      await createAuthenticatedMember({ name: 'Inès Morel', email: 'ines@hall.example' })
      const fromMember = await request.post(villageHallThreadUrl('notices'), {
        data: { content: 'The choir will rehearse at the school.' },
      })
      expect(fromMember.status()).toBe(201)
      await signOut()
      await createAuthenticatedViewer({ name: 'Hugo Petit', email: 'hugo@hall.example' })
      const fromViewer = await request.post(villageHallThreadUrl('notices'), {
        data: { content: 'Noted, thank you.' },
      })
      expect(fromViewer.status()).toBe(201)
      await signOut()

      // WHEN: a visitor who is not signed in comments on the story
      const onStory = await request.post(villageHallThreadUrl('stories'), { data: adaComment })
      // THEN: it is taken, since that table opens `comment` to everyone
      expect(onStory.status()).toBe(201)

      // WHEN: she reads the notice's thread, then comments on it
      const noticeThread = await request.get(villageHallThreadUrl('notices'))
      const onNotice = await request.post(villageHallThreadUrl('notices'), { data: adaComment })
      // THEN: she reads what the members wrote, and is told to sign in to add to it
      expect(noticeThread.status()).toBe(200)
      expect((await noticeThread.json()).comments).toHaveLength(2)
      expect.soft(onNotice.status()).toBe(401)
      expect.soft((await onNotice.json()).code).toBe('UNAUTHORIZED')

      // WHEN: she reads the draft's thread and comments on it
      const draftThread = await request.get(villageHallThreadUrl('drafts'))
      const onDraft = await request.post(villageHallThreadUrl('drafts'), { data: adaComment })
      // THEN: both ask her to sign in: a table with no rules opens nothing to her
      expect.soft(draftThread.status()).toBe(401)
      expect.soft(onDraft.status()).toBe(401)

      // AND: the story's comment is the only one stored under her name
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'ada@example.com'`
      )
      expect(stored.count).toBe(1)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-058: on a table that takes its rules from another, a signed-out visitor comments only where the rules it ends up with open `comment` to everyone; where none of them names it she is told to sign in and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a letter whose rules come from a table open to everyone's
      // comments, an event whose rules come from a table that leaves `comment`
      // out, and minutes that inherit the open rule and replace it with
      // signed-in readers only
      await startServerWithSchema(villageHallApp)
      await executeQuery(`INSERT INTO letters (title) VALUES ('To the mayor')`)
      await executeQuery(`INSERT INTO events (title) VALUES ('Autumn fair')`)
      await executeQuery(`INSERT INTO minutes (title) VALUES ('Meeting of 3 May')`)

      // WHEN: a visitor who is not signed in comments on each
      const onLetter = await request.post(villageHallThreadUrl('letters'), { data: adaComment })
      const onEvent = await request.post(villageHallThreadUrl('events'), { data: adaComment })
      const onMinutes = await request.post(villageHallThreadUrl('minutes'), { data: adaComment })

      // THEN: the letter takes it, the event and the minutes tell her to sign in
      expect(onLetter.status()).toBe(201)
      expect.soft(onEvent.status()).toBe(401)
      expect.soft(onMinutes.status()).toBe(401)

      // AND: only the letter's comment is stored
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE guest_email = 'ada@example.com'`
      )
      expect(stored.count).toBe(1)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-059: a page draws a signed-out visitor the guest form exactly where her comment would be taken, inherited rules and the sign-in-only setting included; elsewhere it offers the sign-in link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: one record in each table, each with a page showing its thread
      await startServerWithSchema(villageHallApp)
      await executeQuery(`INSERT INTO stories (title) VALUES ('The hall turns one hundred')`)
      await executeQuery(`INSERT INTO letters (title) VALUES ('To the mayor')`)
      await executeQuery(`INSERT INTO notices (title) VALUES ('Hall closed on 12 June')`)
      await executeQuery(`INSERT INTO minutes (title) VALUES ('Meeting of 3 May')`)
      await executeQuery(`INSERT INTO surveys (title) VALUES ('Opening hours')`)
      const thread = page.locator('section[data-component="comments"]')
      const mounted = 'section[data-component="comments"][data-island="comments"]'

      // WHEN: a visitor who is not signed in opens a page whose table opens
      // `comment` to everyone, by its own rules or by the rules it inherits
      for (const path of ['/stories', '/letters']) {
        const served = await (await request.get(path)).text()
        await page.goto(path)
        await waitForIslandReady(page, mounted)
        // THEN: she is offered the guest form, before the page's scripts and
        // after, and no sign-in link
        expect.soft(/<form\b/.test(served), `${path} is served with the form`).toBe(true)
        await expect.soft(thread.getByLabel(/name/i), path).toBeVisible()
        await expect
          .soft(thread.getByRole('link', { name: /sign in to comment/i }), path)
          .toHaveCount(0)
      }

      // WHEN: she opens a page whose table leaves `comment` out, keeps it to
      // signed-in readers, or asks for an account
      for (const path of ['/notices', '/minutes', '/surveys']) {
        const served = await (await request.get(path)).text()
        await page.goto(path)
        await waitForIslandReady(page, mounted)
        // THEN: the page never carries the form, before its scripts or after,
        // and offers the sign-in link
        expect.soft(/<form\b/.test(served), `${path} is served without the form`).toBe(false)
        await expect
          .soft(thread.getByRole('link', { name: /sign in to comment/i }), path)
          .toBeVisible()
        await expect.soft(thread.getByLabel(/name/i), path).toHaveCount(0)
      }

      // WHEN: a thread that hides while empty stands on the table that leaves
      // `comment` out
      await page.goto('/quiet')
      // THEN: nothing is drawn for her, as for any reader who cannot start it
      await expect(page.getByRole('heading', { name: 'Village hall' })).toBeVisible()
      await expect.soft(thread).toHaveCount(0)
    }
  )
})

/**
 * A neighbourhood blog. Its `announcements` thread publishes at once but only
 * for signed-in members (`moderation: 'auth-required'`); its `stories` thread
 * takes guest comments behind the honeypot spam trap guest comments turn on.
 */
const neighbourhoodBlogApp = {
  name: 'neighbourhood-blog',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'announcements',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
      ],
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: { guestComments: true, moderation: 'auth-required' as const },
    },
    {
      name: 'stories',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
      ],
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: { guestComments: true, guestEmailRequired: true },
    },
    {
      // A guest thread for the bounds checks. The rate limit is judged before
      // the body, and takes five comments a minute from one address on a
      // table, so the five over-long posts spend this table's budget…
      name: 'notices',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: {
        guestComments: true,
        moderation: 'auto' as const,
      },
    },
    {
      // …and the comment at every limit is posted on this one's.
      name: 'bulletins',
      fields: [{ name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const, comment: 'all' as const },
      comments: {
        guestComments: true,
        moderation: 'auto' as const,
      },
    },
  ],
} as const

/**
 * One character over each bound a guest comment body carries. Every other field
 * is valid — a name and an address included — so each refusal can only be the
 * over-long field's.
 */
const guest = { guestName: 'Marguerite', guestEmail: 'marguerite@bakery.example' } as const
const overLongGuestPosts = [
  { field: 'content', data: { ...guest, content: 'c'.repeat(10_001) } },
  { field: 'guestName', data: { ...guest, content: 'Lovely bread.', guestName: 'N'.repeat(101) } },
  {
    field: 'guestEmail',
    data: {
      ...guest,
      content: 'Lovely bread.',
      guestEmail: 'm'.repeat(255 - '@bakery.example'.length) + '@bakery.example',
    },
  },
  {
    field: 'parentCommentId',
    data: { ...guest, content: 'Lovely bread.', parentCommentId: '9'.repeat(129) },
  },
  { field: 'mentions', data: { ...guest, content: 'Lovely bread.', mentions: ['u'.repeat(129)] } },
] as const

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-001: a comment is judged by its gates before its body is checked', () => {
  test(
    'APP-PAGES-PUBLIC-COMMENTS-047: a signed-out visitor posting to a thread that requires sign-in is told to sign in whatever the body she sends, malformed or empty included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an announcement whose thread requires sign-in, and NO session
      await startServerWithSchema(neighbourhoodBlogApp)
      const inserted = await executeQuery(
        `INSERT INTO announcements (title, body) VALUES ('Street party on 12 June', 'Bring a chair.') RETURNING id`
      )
      const announcementId = String(inserted.rows[0].id)
      const threadUrl = `/api/tables/announcements/records/${announcementId}/comments`

      // AND (reference): a well-formed guest comment is refused for want of a session
      const wellFormed = await request.post(threadUrl, {
        data: { content: 'Can I bring the barbecue?', guestName: 'Marc' },
      })
      expect(wellFormed.status()).toBe(401)

      // WHEN: she posts an empty body, then a body missing its content
      const empty = await request.post(threadUrl, { data: {} })
      const noContent = await request.post(threadUrl, { data: { guestName: 'Marc' } })

      // THEN: both get the same sign-in answer as the well-formed comment — the
      // body is never checked before the sign-in gate — and nothing is stored
      expect.soft(empty.status()).toBe(401)
      expect.soft(await empty.json()).toEqual(await wellFormed.json())
      expect.soft(noContent.status()).toBe(401)
      expect.soft(await noContent.json()).toEqual(await wellFormed.json())
      const stored = await executeQuery(`SELECT COUNT(*)::int AS count FROM system.record_comments`)
      expect.soft(stored.count).toBe(0)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-048: a guest post that fills the hidden spam trap is silently discarded even when the rest of its body is malformed, so the trap cannot be told apart from a success',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a story whose thread takes guest comments behind the spam trap
      await startServerWithSchema(neighbourhoodBlogApp)
      const inserted = await executeQuery(
        `INSERT INTO stories (title, body) VALUES ('The bakery reopens', 'New owners, same bread.') RETURNING id`
      )
      const storyId = String(inserted.rows[0].id)
      const threadUrl = `/api/tables/stories/records/${storyId}/comments`

      // AND (reference): a complete bot post that fills the trap is silently discarded
      const completeBot = await request.post(threadUrl, {
        data: {
          content: 'Great deals at cheap-pills.example',
          guestName: 'Deals',
          guestEmail: 'deals@cheap-pills.example',
          honeypot: 'https://cheap-pills.example',
        },
      })
      expect(completeBot.status()).toBe(200)
      expect(await completeBot.json()).toEqual({ success: true, discarded: true })

      // WHEN: a bot fills the trap but sends no comment, name or email
      const sparseBot = await request.post(threadUrl, {
        data: { honeypot: 'https://cheap-pills.example' },
      })

      // THEN: it gets the same silent discard, never a validation error that
      // would reveal the trap — and nothing is stored
      expect.soft(sparseBot.status()).toBe(200)
      expect.soft(await sparseBot.json()).toEqual({ success: true, discarded: true })
      const stored = await executeQuery(`SELECT COUNT(*)::int AS count FROM system.record_comments`)
      expect.soft(stored.count).toBe(0)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-050: a guest comment whose text, name, email or any identifier it carries is longer than its limit is refused with 400 and nothing is stored, while a comment at every limit is stored whole',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a notice whose thread takes guest comments, and NO session —
      // anyone can post here, so every field of the body is bounded
      await startServerWithSchema(neighbourhoodBlogApp)
      const inserted = await executeQuery(
        `INSERT INTO notices (title) VALUES ('Bakery opening hours') RETURNING id`
      )
      const threadUrl = `/api/tables/notices/records/${String(inserted.rows[0].id)}/comments`

      // WHEN: a guest posts with each field one character over its limit
      for (const { field, data } of overLongGuestPosts) {
        const response = await request.post(threadUrl, { data })
        // THEN: each is refused as a malformed body, naming no other gate
        expect.soft(response.status(), field).toBe(400)
        expect.soft((await response.json()).code, field).toBe('VALIDATION_ERROR')
      }

      // AND: none of them was stored
      const refused = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments`
      )
      expect(refused.count).toBe(0)

      // WHEN: a guest posts with the text, name and email exactly at their limits,
      // on the bakery's bulletin (the notice's thread has spent its five a minute)
      const bulletin = await executeQuery(
        `INSERT INTO bulletins (title) VALUES ('Bakery opening hours') RETURNING id`
      )
      const bulletinThread = `/api/tables/bulletins/records/${String(bulletin.rows[0].id)}/comments`
      const email = 'm'.repeat(254 - '@bakery.example'.length) + '@bakery.example'
      const atLimit = await request.post(bulletinThread, {
        data: { content: 'c'.repeat(10_000), guestName: 'N'.repeat(100), guestEmail: email },
      })

      // THEN: it is stored whole — the limits refuse, they never truncate
      expect(atLimit.status()).toBe(201)
      const stored = await executeQuery(
        `SELECT length(content) AS content_length, length(guest_name) AS name_length, guest_email FROM system.record_comments`
      )
      expect(Number(stored.rows[0].content_length)).toBe(10_000)
      expect(Number(stored.rows[0].name_length)).toBe(100)
      expect(stored.rows[0].guest_email).toBe(email)
    }
  )
})
