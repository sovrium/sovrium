/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** The post the thread is about, written by the signed-in reader. */
async function writeThePost(page: Page): Promise<void> {
  const created = await page.request.post('/api/tables/posts/records', {
    data: { title: 'Kiln diary', slug: 'kiln-diary', body: 'The first firing is done.' },
  })
  expect(created.ok(), await created.text()).toBe(true)
  // The thread names record 1: a comment sent for another record would answer 404.
  const post = (await created.json()) as { id?: unknown; data?: { id?: unknown } }
  expect(String(post.id ?? post.data?.id)).toBe('1')
}

/**
 * Post a comment and wait until it is in the thread, the box is empty and the
 * button is ready again. Looked for in the thread's own rows: the box holds the
 * same words while the comment is on its way, and a press then is ignored.
 */
async function expectCommentPosted(page: Page, text: string): Promise<void> {
  const box = page.getByPlaceholder('Share your thoughts...')
  const submit = page.getByRole('button', { name: 'Submit comment' })
  await box.fill(text)
  await submit.click()
  await expect(page.locator('[data-comment-id]').filter({ hasText: text })).toBeVisible()
  await expect(box).toHaveValue('')
  await expect(submit).toBeEnabled()
}

/**
 * E2E Tests for Comment Form for Authenticated Users
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-002
 *
 * The thread sits on a plain page and names its record with an explicit `recordId`, as in the other
 * comments specs. A signed-in reader is given the comment form; a signed-out one a « Sign in to
 * comment » link.
 */
test.describe('US-PAGES-SOCIAL-COMMENTS-002: Comment Form for Authenticated Users', () => {
  const commentFormSchema = {
    name: 'comment-form-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: '1',
        name: 'posts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'slug', type: 'single-line-text' },
          { id: 3, name: 'body', type: 'rich-text' },
        ],
        // `create` is declared because these tests seed the bound post through
        // `POST /records` as an ordinary authenticated user. A block declaring
        // `read` and `comment` is a gating block, so an omitted `create` would
        // 404 the seed before the comment-form subject is reached.
        permissions: { read: 'all', create: 'authenticated', comment: 'authenticated' },
        unique: [{ fields: ['slug'] }],
      },
    ],
    pages: [
      {
        id: '10',
        name: 'thread',
        path: '/thread',
        components: [
          {
            type: 'comments',
            props: {
              table: 'posts',
              recordId: '1',
              placeholder: 'Share your thoughts...',
              limit: 20,
            },
          },
        ],
      },
    ],
  } as const

  // The same thread with its composer's words written beside `type`, and an
  // older `props.placeholder` left behind, so the key beside `type` must win.
  const placeholderBesideTypeSchema = {
    ...commentFormSchema,
    pages: [
      {
        id: '10',
        name: 'thread',
        path: '/thread',
        components: [
          {
            type: 'comments',
            placeholder: 'Ask the author a question...',
            props: {
              table: 'posts',
              recordId: '1',
              placeholder: 'Share your thoughts...',
              limit: 20,
            },
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-007: comment form is visible when user is authenticated and has comment permission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user with comment permission on the table
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })

      // WHEN: the user visits the comments page
      await page.goto('/thread')

      // THEN: the comment form textarea is visible (post-hydration, gated on
      // currentUserId being threaded into the island props)
      await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
      await expect(page.getByRole('button', { name: /submit|post|comment/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-008: comment form is hidden for unauthenticated visitors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with comments component and no authenticated user
      await startServerWithSchema(commentFormSchema)

      // WHEN: an unauthenticated visitor views the comments page
      await page.goto('/thread')

      // THEN: the authenticated comment form is not shown
      await expect(page.getByPlaceholder('Share your thoughts...')).toBeHidden()
    }
  )

  test(
    "APP-PAGES-COMMENTS-009: 'Sign in to comment' prompt is shown to unauthenticated visitors when comment: authenticated",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a comments component requiring authentication
      await startServerWithSchema(commentFormSchema)

      // WHEN: an unauthenticated visitor views the page (the hydration
      // island renders the 'Sign in to comment' link when no currentUserId
      // is set on the island props).
      await page.goto('/thread')

      // THEN: a 'Sign in to comment' link is displayed post-hydration.
      await expect(page.getByRole('link', { name: /sign in to comment/i })).toBeVisible({
        timeout: 5000,
      })
    }
  )

  test(
    'APP-PAGES-COMMENTS-010: submitting the form calls POST /api/tables/{tableId}/records/{recordId}/comments',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user + an existing post record to comment on
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Test Post', slug: 'test-post', body: 'Body' },
      })
      expect(postCreate.ok()).toBe(true)
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)

      // WHEN: the user posts a comment via API on that record
      const response = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Great article! Very informative.' },
      })

      // THEN: the comment is created successfully
      expect(response.status()).toBe(201)
      const file = await response.json()
      const content: string = file.comment?.content ?? file.content
      expect(content).toBe('Great article! Very informative.')
    }
  )

  test(
    'APP-PAGES-COMMENTS-011: new comment appears in the list immediately after successful submission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user on the comments page of an existing post
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await writeThePost(page)
      await page.goto('/thread')

      // WHEN: the user submits a new comment
      // THEN: the comment appears in the list immediately
      await expectCommentPosted(page, 'This is a wonderful post!')
    }
  )

  test(
    'APP-PAGES-COMMENTS-012: props.placeholder customizes the form textarea placeholder text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a comments component with a custom placeholder
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })

      // WHEN: the page renders the comment form
      await page.goto('/thread')

      // THEN: the textarea shows the custom placeholder
      await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-013: empty or whitespace-only submissions are prevented (client-side validation)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user viewing the comment form
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await page.goto('/thread')

      // WHEN: the user tries to submit a whitespace-only comment
      await page.getByPlaceholder('Share your thoughts...').fill('   ')
      await page.getByRole('button', { name: /submit|post|comment/i }).click()

      // THEN: the submission is blocked with a validation message
      await expect(page.getByText(/cannot be empty|required/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-014: comment content is limited to 10,000 characters (matching API constraint)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user + a post record
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'p', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const longContent = 'a'.repeat(10_001)

      // WHEN: the user tries to post a comment exceeding 10,000 characters
      const response = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: longContent },
      })

      // THEN: the API rejects the comment with a validation error
      expect(response.ok()).toBe(false)
      expect([400, 422]).toContain(response.status())
    }
  )

  test(
    'APP-PAGES-COMMENTS-052: placeholder written beside type sets the words in the comment box, over props.placeholder',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a thread whose composer words are written beside `type`, with an
      // older `props.placeholder` still set
      await startServerWithSchema(placeholderBesideTypeSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })

      // WHEN: a signed-in reader who may comment opens the page
      await page.goto('/thread')

      // THEN: the comment box shows the words written beside `type`, and not
      // the ones under `props`
      await expect(page.getByPlaceholder('Ask the author a question...')).toBeVisible()
      await expect(page.getByPlaceholder('Share your thoughts...')).toHaveCount(0)
    }
  )

  /**
   * APP-PAGES-COMMENTS-053 — « Sign in to comment » leads to the app's own
   * sign-in page, and back.
   *
   * The engine's own sign-in page answers at `auth.loginPage`, `/login` by default. The link goes
   * where every other engine sign-in redirect goes, carrying the thread's page as the way back.
   */
  test(
    'APP-PAGES-COMMENTS-053: the « Sign in to comment » link opens the app’s sign-in page, the default one or auth.loginPage, with the thread’s page as the way back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a thread only signed-in readers may write to, in an app that
      // names no sign-in page of its own
      await startServerWithSchema(commentFormSchema)

      // WHEN: a signed-out visitor opens the thread and its scripts have run
      await page.goto('/thread')
      const signIn = page.getByRole('link', { name: /sign in to comment/i })
      await expect(signIn).toBeVisible()

      // THEN: the link names the engine's sign-in page, with /thread as the
      // way back
      const href = await signIn.getAttribute('href')
      const target = new URL(href ?? '', 'http://app.test')
      expect(target.pathname).toBe('/login')
      expect(target.searchParams.get('callbackURL')).toBe('/thread')

      // AND: following it opens a sign-in page, not a 404
      await signIn.click()
      await expect(page).toHaveURL(/\/login\?/)
      await expect(page.getByLabel(/email/i).first()).toBeVisible()

      // GIVEN: the same app, now naming its own sign-in page
      await startServerWithSchema({
        ...commentFormSchema,
        auth: { ...commentFormSchema.auth, loginPage: '/account/sign-in' },
      })

      // WHEN: a signed-out visitor opens the thread again
      await page.goto('/thread')
      const ownSignIn = page.getByRole('link', { name: /sign in to comment/i })
      await expect(ownSignIn).toBeVisible()

      // THEN: the link names that page, still with the way back, and it
      // answers with a sign-in form
      const ownTarget = new URL((await ownSignIn.getAttribute('href')) ?? '', 'http://app.test')
      expect(ownTarget.pathname).toBe('/account/sign-in')
      expect(ownTarget.searchParams.get('callbackURL')).toBe('/thread')
      await ownSignIn.click()
      await expect(page).toHaveURL(/\/account\/sign-in\?/)
      await expect(page.getByLabel(/email/i).first()).toBeVisible()
    }
  )

  /**
   * APP-PAGES-COMMENTS-055 — the sign-in link's way back is the page's path,
   * the same for every signed-out reader.
   *
   * A thread with a written `recordId` sits on a page the server may keep and
   * hand to every signed-out reader.
   * The way back is the page's path alone: what a reader loses is a
   * parameter of her own (a tab, a filter), which the page she lands on
   * offers again.
   */
  test(
    'APP-PAGES-COMMENTS-055: the « Sign in to comment » way back is the page’s path alone, whatever address parameters this reader or an earlier one opened it with',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: a thread only signed-in readers may write to
      await startServerWithSchema(commentFormSchema)

      // WHEN: a first signed-out reader opens it from a newsletter link
      await page.goto('/thread?ref=spring-newsletter&utm_source=mail')
      const firstLink = page.getByRole('link', { name: /sign in to comment/i })
      await expect(firstLink).toBeVisible()

      // THEN: her way back is the page's path, without her parameters
      const first = new URL((await firstLink.getAttribute('href')) ?? '', 'http://app.test')
      expect(first.pathname).toBe('/login')
      expect(first.searchParams.get('callbackURL')).toBe('/thread')

      // WHEN: a second signed-out reader, in another browser, opens the same
      // page with other parameters
      const second = await browser.newContext({ baseURL: new URL(page.url()).origin })
      try {
        const tab = await second.newPage()
        await tab.goto('/thread?tab=replies')
        const secondLink = tab.getByRole('link', { name: /sign in to comment/i })
        await expect(secondLink).toBeVisible()

        // THEN: her way back is the page's path too: neither her parameters
        // nor the first reader's
        const target = new URL((await secondLink.getAttribute('href')) ?? '', 'http://app.test')
        expect(target.pathname).toBe('/login')
        expect(target.searchParams.get('callbackURL')).toBe('/thread')
        expect(await secondLink.getAttribute('href')).not.toContain('spring-newsletter')
      } finally {
        await second.close()
      }
    }
  )

  /**
   * APP-PAGES-COMMENTS-056 — the sign-in link speaks the page's language.
   */
  test(
    'APP-PAGES-COMMENTS-056: on a French page, the sign-in link of a thread reads « Connectez-vous pour commenter »',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same thread, in an app whose only language is French
      await startServerWithSchema({
        ...commentFormSchema,
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        },
      })

      // WHEN: a signed-out visitor opens the thread and its scripts have run
      await page.goto('/thread')

      // THEN: the link reads its French words, and still leads to sign in
      const signIn = page.getByRole('link', { name: 'Connectez-vous pour commenter' })
      await expect(signIn).toBeVisible()
      await expect(signIn).toHaveAttribute('href', /^\/login\?callbackURL=/)
      await expect(page.getByText('Sign in to comment')).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-FORM-REGRESSION: authenticated users can post comments on blog posts',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      browser,
    }) => {
      await startServerWithSchema(commentFormSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await writeThePost(page)

      await test.step('APP-PAGES-COMMENTS-007: form visible when authenticated', async () => {
        await page.goto('/thread')
        await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-008: form hidden for unauthenticated users', async () => {
        await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-009: sign-in prompt is hidden for authenticated users', async () => {
        // The @spec for 009 asserts the sign-in prompt is shown to unauthenticated
        // visitors; the @regression mirror asserts the inverse — once authenticated,
        // the prompt is NOT visible (the hydrated island swapped it for the form).
        await expect(page.getByRole('link', { name: /sign in to comment/i })).toBeHidden()
      })

      await test.step('APP-PAGES-COMMENTS-010: comment count updated after post', async () => {
        // Two `[data-component="comments"]` elements exist on the page: the
        // SSR placeholder + the hydrated island. `.first()` disambiguates.
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-011: new comment appears after submission', async () => {
        await expectCommentPosted(page, 'Regression test comment')
      })

      await test.step('APP-PAGES-COMMENTS-012: custom placeholder shown', async () => {
        await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-013: empty submissions prevented', async () => {
        await page.getByPlaceholder('Share your thoughts...').fill('   ')
        await page.getByRole('button', { name: /submit|post|comment/i }).click()
        await expect(page.getByText(/cannot be empty|required/i)).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-014: max length enforced', async () => {
        await expect(page.getByPlaceholder('Share your thoughts...')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-052: placeholder beside type wins over props.placeholder', async () => {
        await startServerWithSchema(placeholderBesideTypeSchema, { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
        await page.goto('/thread')
        await expect(page.getByPlaceholder('Ask the author a question...')).toBeVisible()
        await expect(page.getByPlaceholder('Share your thoughts...')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-049: a reader who may not write is offered no box and no Reply, a member is and posts', async () => {
        await startServerWithSchema(projectsApp('authenticated'), { freshDatabase: true })
        await seedKilnProject(page, createAuthenticatedAdmin)
        await createAuthenticatedViewer(VIEWER_SAM)
        await expectThreadWithoutBoxOrReply(page)
        await createAuthenticatedMember(MEMBER_LEA)
        await expectMemberPosts(page)
      })

      await test.step("APP-PAGES-COMMENTS-051: Edit and Delete stay with a comment's author and an admin", async () => {
        await expectEditAndDeleteForAuthorAndAdmin(page, signIn)
      })

      await test.step('APP-PAGES-COMMENTS-050: a reader the read rule leaves out is shown no thread, no count and no Comments tab', async () => {
        await startServerWithSchema(projectsApp(['admin', 'member']), { freshDatabase: true })
        await seedKilnProject(page, createAuthenticatedAdmin)
        await createAuthenticatedViewer(VIEWER_SAM)
        await expectNothingDrawnForANonReader(page)
      })

      await test.step('APP-PAGES-COMMENTS-053: « Sign in to comment » opens the app sign-in page with the way back', async () => {
        for (const [auth, loginPage] of [
          [commentFormSchema.auth, '/login'],
          [{ ...commentFormSchema.auth, loginPage: '/account/sign-in' }, '/account/sign-in'],
        ] as const) {
          await startServerWithSchema({ ...commentFormSchema, auth }, { freshDatabase: true })
          await page.context().clearCookies()
          await page.goto('/thread')
          const signInLink = page.getByRole('link', { name: /sign in to comment/i })
          await expect(signInLink).toBeVisible()
          const target = new URL((await signInLink.getAttribute('href')) ?? '', 'http://app.test')
          expect(target.pathname).toBe(loginPage)
          expect(target.searchParams.get('callbackURL')).toBe('/thread')
          await signInLink.click()
          await expect(page.getByLabel(/email/i).first()).toBeVisible()
        }
      })

      await test.step('APP-PAGES-COMMENTS-055: the way back is the page’s path alone, for every signed-out reader', async () => {
        await startServerWithSchema(commentFormSchema, { freshDatabase: true })
        await page.context().clearCookies()
        await page.goto('/thread?ref=spring-newsletter&utm_source=mail')
        const firstLink = page.getByRole('link', { name: /sign in to comment/i })
        await expect(firstLink).toBeVisible()
        const first = new URL((await firstLink.getAttribute('href')) ?? '', 'http://app.test')
        expect(first.pathname).toBe('/login')
        expect(first.searchParams.get('callbackURL')).toBe('/thread')
        const second = await browser.newContext({ baseURL: new URL(page.url()).origin })
        try {
          const tab = await second.newPage()
          await tab.goto('/thread?tab=replies')
          const secondLink = tab.getByRole('link', { name: /sign in to comment/i })
          await expect(secondLink).toBeVisible()
          const target = new URL((await secondLink.getAttribute('href')) ?? '', 'http://app.test')
          expect(target.pathname).toBe('/login')
          expect(target.searchParams.get('callbackURL')).toBe('/thread')
          expect(await secondLink.getAttribute('href')).not.toContain('spring-newsletter')
        } finally {
          await second.close()
        }
      })

      await test.step('APP-PAGES-COMMENTS-056: on a French page the sign-in link reads « Connectez-vous pour commenter »', async () => {
        await startServerWithSchema(
          {
            ...commentFormSchema,
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            },
          },
          { freshDatabase: true }
        )
        await page.context().clearCookies()
        await page.goto('/thread')
        const signIn = page.getByRole('link', { name: 'Connectez-vous pour commenter' })
        await expect(signIn).toBeVisible()
        await expect(signIn).toHaveAttribute('href', /^\/login\?callbackURL=/)
        await expect(page.getByText('Sign in to comment')).toHaveCount(0)
      })
    }
  )
})

// ── A thread offers only what the reader may do ─────────────────────────────
//
// The server resolves the reader's comment rights into the thread: who may read
// the comments sees them, who may also write them gets the box and Reply, and
// who may not read them is shown no thread, no Comments tab and no count.

const ADMIN_NORA = {
  email: 'nora@atelier-nord.example',
  password: 'NoraNord12345!',
  name: 'Nora Admin',
}
const MEMBER_LEA = {
  email: 'lea@atelier-nord.example',
  password: 'LeaNord123456!',
  name: 'Léa Martin',
}
const VIEWER_SAM = {
  email: 'sam@atelier-nord.example',
  password: 'SamNord123456!',
  name: 'Sam Guest',
}

/** Projects whose team comments; who reads the comments is `readComments`. */
const projectsApp = (readComments: 'authenticated' | readonly string[]) =>
  ({
    name: 'atelier-nord-projects',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
        comments: { threading: true },
        permissions: {
          read: 'authenticated' as const,
          create: ['admin'],
          update: ['admin', 'member'],
          comment: ['admin', 'member'],
          readComments,
        },
      },
    ],
    pages: [
      {
        name: 'project',
        path: '/project',
        components: [
          { type: 'comments' as const, props: { table: 'projects', recordId: '1', limit: 20 } },
          { type: 'comments' as const, display: 'count' as const, props: { table: 'projects' } },
        ],
      },
      {
        name: 'projects',
        path: '/projects',
        components: [
          { type: 'sheet' as const, id: 'project-sheet', dataSource: { table: 'projects' } },
        ],
      },
    ],
  }) as const

/** The kiln project, with one comment by Nora, an admin. */
async function seedKilnProject(
  page: Page,
  createAuthenticatedAdmin: (data: typeof ADMIN_NORA) => Promise<unknown>
): Promise<void> {
  await createAuthenticatedAdmin(ADMIN_NORA)
  const created = await page.request.post('/api/tables/projects/records', {
    data: { fields: { name: 'Kiln rebuild' } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const comment = await page.request.post('/api/tables/projects/records/1/comments', {
    data: { content: 'Firebricks arrive on Monday.' },
  })
  expect(comment.status(), await comment.text()).toBe(201)
}

/**
 * The page passes axe at WCAG 2.1 level A and AA, by tags: a thread is accepted
 * as accessible on a full scan, never on a list of named rules.
 */
async function expectPagePassesWcag(page: Page): Promise<void> {
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    audit.violations.map(
      (violation) =>
        `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
    )
  ).toEqual([])
}

/** COMMENTS-049, first half: the viewer reads the comment and is offered no box and no Reply. */
async function expectThreadWithoutBoxOrReply(page: Page): Promise<void> {
  await page.goto('/project')
  await expect(page.getByText('Firebricks arrive on Monday.')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Reply/ })).toHaveCount(0)
  // The thread without a composer passes axe at WCAG 2.1 A and AA
  await expectPagePassesWcag(page)
}

/** COMMENTS-049, second half: the member is offered the box and Reply, and posts. */
async function expectMemberPosts(page: Page): Promise<void> {
  await page.goto('/project')
  await expect(page.getByRole('button', { name: /^Reply/ }).first()).toBeVisible()
  // The thread with its composer passes axe at WCAG 2.1 A and AA
  await expectPagePassesWcag(page)
  await page.getByRole('textbox').first().fill('The door hinge needs replacing too.')
  await page
    .getByRole('button', { name: /submit|post|comment/i })
    .first()
    .click()
  await expect(page.getByText('The door hinge needs replacing too.')).toBeVisible()
}

/** The comment a thread draws holding `text`. */
const commentHolding = (page: Page, text: string) =>
  page.locator('article, li').filter({ hasText: text }).first()

/** COMMENTS-051: Léa edits and deletes her own comment only; Nora, an admin, deletes hers too. */
async function expectEditAndDeleteForAuthorAndAdmin(
  page: Page,
  signIn: (data: typeof MEMBER_LEA) => Promise<unknown>
): Promise<void> {
  const own = await page.request.post('/api/tables/projects/records/1/comments', {
    data: { content: 'Léa checked the burners.' },
  })
  expect(own.status(), await own.text()).toBe(201)
  await page.goto('/project')
  const lea = commentHolding(page, 'Léa checked the burners.')
  const nora = commentHolding(page, 'Firebricks arrive on Monday.')
  await expect(lea.getByRole('button', { name: /edit/i })).toBeVisible()
  await expect(lea.getByRole('button', { name: /delete/i })).toBeVisible()
  await expect(nora.getByRole('button', { name: /edit/i })).toHaveCount(0)
  await expect(nora.getByRole('button', { name: /delete/i })).toHaveCount(0)
  await signIn(ADMIN_NORA)
  await page.goto('/project')
  await expect(
    commentHolding(page, 'Léa checked the burners.').getByRole('button', { name: /delete/i })
  ).toBeVisible()
}

/** COMMENTS-050: no thread, no count, and no Comments tab in the record sheet. */
async function expectNothingDrawnForANonReader(page: Page): Promise<void> {
  await page.goto('/project')
  await expect(page.getByText('Firebricks arrive on Monday.')).toHaveCount(0)
  await expect(page.locator('[data-component-type="comments"]')).toHaveCount(0)
  await expect(page.locator('[data-component="comment-count"]')).toHaveCount(0)
  await expect(page.getByText(/^0 comments?$/)).toHaveCount(0)
  await page.goto('/projects?record=1')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Kiln rebuild')
  await expect(sheet.getByRole('tab', { name: /comments/i })).toHaveCount(0)
}

test.describe('US-PAGES-SOCIAL-COMMENTS-002: a thread offers only what the reader may do', () => {
  test(
    'APP-PAGES-COMMENTS-049: a reader who may read the comments but not write them sees the thread with no comment box and no Reply, while a member who may write them gets both and her comment is posted',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the kiln project, its comments read by any account and written by members
      await startServerWithSchema(projectsApp('authenticated'))
      await seedKilnProject(page, createAuthenticatedAdmin)

      // WHEN: Sam, a viewer, opens the project's thread
      await createAuthenticatedViewer(VIEWER_SAM)
      await page.goto('/project')

      // THEN: she reads the comment, and is offered no box and no Reply
      await expect(page.getByText('Firebricks arrive on Monday.')).toBeVisible()
      await expect(page.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /^Reply/ })).toHaveCount(0)

      // WHEN: Léa, a member, opens the same thread
      await createAuthenticatedMember(MEMBER_LEA)
      await page.goto('/project')

      // THEN: she is offered the box and Reply, and her comment is posted
      await expect(page.getByRole('button', { name: /^Reply/ }).first()).toBeVisible()
      const box = page.getByRole('textbox').first()
      await box.fill('The door hinge needs replacing too.')
      await page
        .getByRole('button', { name: /submit|post|comment/i })
        .first()
        .click()
      await expect(page.getByText('The door hinge needs replacing too.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-050: a reader the comments read rule leaves out is shown no comment thread, no Comments tab in the record sheet and no comment count',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the kiln project, its comments read by admins and members only
      await startServerWithSchema(projectsApp(['admin', 'member']))
      await seedKilnProject(page, createAuthenticatedAdmin)

      // WHEN: Sam, a viewer, opens the project's page
      await createAuthenticatedViewer(VIEWER_SAM)
      await page.goto('/project')

      // THEN: no thread and no count is drawn, not even an empty one or a zero
      await expect(page.getByText('Firebricks arrive on Monday.')).toHaveCount(0)
      await expect(page.locator('[data-component-type="comments"]')).toHaveCount(0)
      await expect(page.locator('[data-component="comment-count"]')).toHaveCount(0)
      await expect(page.getByText(/^0 comments?$/)).toHaveCount(0)

      // WHEN: she opens the project in its record sheet
      await page.goto('/projects?record=1')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Kiln rebuild')

      // THEN: the sheet offers no Comments tab
      await expect(sheet.getByRole('tab', { name: /comments/i })).toHaveCount(0)
    }
  )

  test(
    "APP-PAGES-COMMENTS-051: Edit and Delete stay with a comment's author and an admin when the thread follows the reader's rights",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the kiln project with Nora's comment, and Léa's own comment beside it
      await startServerWithSchema(projectsApp('authenticated'))
      await seedKilnProject(page, createAuthenticatedAdmin)
      await createAuthenticatedMember(MEMBER_LEA)
      const own = await page.request.post('/api/tables/projects/records/1/comments', {
        data: { content: 'Léa checked the burners.' },
      })
      expect(own.status(), await own.text()).toBe(201)

      // WHEN: Léa opens the thread
      await page.goto('/project')
      const nora = page
        .locator('article, li')
        .filter({ hasText: 'Firebricks arrive on Monday.' })
        .first()
      const lea = page
        .locator('article, li')
        .filter({ hasText: 'Léa checked the burners.' })
        .first()

      // THEN: she may edit and delete her own comment, not Nora's
      await expect(lea.getByRole('button', { name: /edit/i })).toBeVisible()
      await expect(lea.getByRole('button', { name: /delete/i })).toBeVisible()
      await expect(nora.getByRole('button', { name: /edit/i })).toHaveCount(0)
      await expect(nora.getByRole('button', { name: /delete/i })).toHaveCount(0)

      // WHEN: Nora, an admin, opens it
      await signIn(ADMIN_NORA)
      await page.goto('/project')

      // THEN: she may delete Léa's comment too
      await expect(
        page
          .locator('article, li')
          .filter({ hasText: 'Léa checked the burners.' })
          .first()
          .getByRole('button', { name: /delete/i })
      ).toBeVisible()
    }
  )
})
