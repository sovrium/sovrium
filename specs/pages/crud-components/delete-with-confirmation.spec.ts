/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectAtRest, expectInFlight, holdRequests, pressAgain } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  expectNoRawJson,
  expectRateLimitToast,
  spendWriteBudget,
  WRITE_BUDGET_ENV,
} from '@/specs/fixtures/write-budget'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Delete with Confirmation
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-003
 */

// ── The delete button while the delete is on its way ─────────────────────────
//
// The delete button disables itself, draws a spinner, is marked busy, and reads "Deleting…" in the
// page's language. Each spec holds the DELETE at a gate.

/** A blog with an English post page, a French article page, and an archive page. */
const deletingBlogApp = {
  name: 'blog-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'posts.archiving': 'Archiving the post…' },
      fr: { 'posts.archiving': "Archivage de l'article…" },
    },
  },
  pages: [
    {
      name: 'post-detail',
      path: '/posts/:id',
      meta: { lang: 'en-US', title: 'Post', description: 'One post' },
      components: [
        {
          type: 'button',
          props: { id: 'delete-post-btn' },
          action: { type: 'crud', operation: 'delete', table: 'posts' },
          content: 'Delete Post',
        },
      ],
    },
    {
      name: 'article-detail',
      path: '/articles/:id',
      meta: { lang: 'fr-FR', title: 'Article', description: 'Un article' },
      components: [
        {
          type: 'button',
          props: { id: 'delete-article-btn' },
          action: { type: 'crud', operation: 'delete', table: 'posts' },
          content: "Supprimer l'article",
        },
      ],
    },
    {
      name: 'post-archive',
      path: '/archive/:id',
      meta: { lang: 'en-US', title: 'Archive', description: 'Archive a post' },
      components: [
        {
          type: 'button',
          props: { id: 'archive-post-btn' },
          action: {
            type: 'crud',
            operation: 'delete',
            table: 'posts',
            pendingLabel: '$t:posts.archiving',
          },
          content: 'Archive Post',
        },
      ],
    },
  ],
} as const

const BLOG_POSTS = [
  "INSERT INTO posts (title, body) VALUES ('Spring menu', 'Asparagus and morels')",
  "INSERT INTO posts (title, body) VALUES ('Menu de printemps', 'Asperges et morilles')",
]

// ── Offered to whoever may delete (-085, -086) ──────────────────────────────
//
// A delete button is offered to a signed-in reader the rule admits and absent for anyone else; and
// a button declaring no text reads the page language's word.

/** A recipe journal whose members may delete a recipe and whose viewers may only read. */
const recipeJournalApp = {
  name: 'recipe-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'recipes',
      permissions: { read: 'all' as const, delete: ['member'] },
      fields: [{ name: 'title', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      name: 'recipe',
      path: '/recipes/:id',
      meta: { lang: 'en-GB', title: 'Recipe', description: 'One recipe' },
      components: [
        { type: 'text', element: 'h1', content: 'Recipe' },
        {
          type: 'button',
          props: { id: 'delete-recipe-btn' },
          action: { type: 'crud' as const, operation: 'delete' as const, table: 'recipes' },
          content: 'Delete the recipe',
        },
      ],
    },
  ],
}

/** A bilingual notebook whose delete buttons declare no text. */
const unlabelledDeleteApp = {
  name: 'bilingual-notebook',
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  pages: [
    {
      name: 'note',
      path: '/notes/:id',
      meta: { lang: 'en-GB', title: 'Note', description: 'One note' },
      components: [
        {
          type: 'button',
          props: { id: 'delete-note-btn' },
          action: { type: 'crud' as const, operation: 'delete' as const, table: 'notes' },
        },
      ],
    },
    {
      name: 'carnet',
      path: '/carnet/:id',
      meta: { lang: 'fr-FR', title: 'Note', description: 'Une note' },
      components: [
        {
          type: 'button',
          props: { id: 'supprimer-note-btn' },
          action: { type: 'crud' as const, operation: 'delete' as const, table: 'notes' },
        },
      ],
    },
  ],
}

const SPRING_RECIPE = "INSERT INTO recipes (id, title) VALUES (1, 'Asparagus with morels')"

// ── A delete refused because the writes were too many (-090, -091) ──────────
//
// Someone deleting many records one after another can pass the write budget. The button deletes
// through the page script, and a refusal leaves the reader on the page with a toast in its language
// saying how long to wait.

/** A pantry with an English item page and a French one, each deleting and returning to the list. */
const pantryApp = {
  name: 'pantry',
  tables: [
    {
      name: 'jars',
      permissions: { read: 'all' as const, delete: 'all' as const },
      fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      name: 'jar',
      path: '/jars/:id',
      meta: { lang: 'en-GB', title: 'Jar', description: 'One jar' },
      components: [
        { type: 'text', element: 'h1', content: 'Jar' },
        {
          type: 'button',
          props: { id: 'delete-jar-btn' },
          action: {
            type: 'crud' as const,
            operation: 'delete' as const,
            table: 'jars',
            onSuccess: { navigate: '/jars' },
          },
          content: 'Delete the jar',
        },
      ],
    },
    {
      name: 'bocal',
      path: '/bocaux/:id',
      meta: { lang: 'fr-FR', title: 'Bocal', description: 'Un bocal' },
      components: [
        { type: 'text', element: 'h1', content: 'Bocal' },
        {
          type: 'button',
          props: { id: 'supprimer-bocal-btn' },
          action: {
            type: 'crud' as const,
            operation: 'delete' as const,
            table: 'jars',
            onSuccess: { navigate: '/bocaux' },
          },
          content: 'Supprimer le bocal',
        },
      ],
    },
    {
      name: 'jars',
      path: '/jars',
      meta: { lang: 'en-GB', title: 'Jars', description: 'All jars' },
      components: [{ type: 'text', element: 'h1', content: 'Jars' }],
    },
  ],
}

const PANTRY_JARS = [
  "INSERT INTO jars (id, label) VALUES (1, 'Quince jelly 2025')",
  "INSERT INTO jars (id, label) VALUES (2, 'Confiture de mirabelles')",
]

// ── A delete confirmed on the page of the record it removes ─────────────────

/**
 * A reading list whose item pages are bound to one record. `/b/:id` deletes
 * through a button carrying its own object-form `confirm`; `/a/:id` opens an
 * alert dialog whose `action` is the delete. Both move the reader to `/items`.
 */
const readingListApp = {
  name: 'reading-list',
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all' as const, delete: 'all' as const },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'list',
      path: '/items',
      meta: { lang: 'en-GB', title: 'Reading list', description: 'Every book' },
      components: [{ type: 'text', element: 'h1', content: 'Reading list' }],
    },
    {
      name: 'item-a',
      path: '/a/:id',
      meta: { lang: 'en-GB', title: 'Book', description: 'One book' },
      dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'button',
          label: 'Delete this book',
          props: { interactions: { click: { modal: 'delete-book' } } },
        },
        {
          type: 'alert-dialog',
          props: { id: 'delete-book', title: 'Delete this book?' },
          content: 'It goes to the trash.',
          confirmLabel: 'Delete for good',
          action: {
            type: 'crud' as const,
            operation: 'delete' as const,
            table: 'items',
            onSuccess: { type: 'navigate' as const, navigate: '/items' },
          },
        },
      ],
    },
    {
      name: 'item-b',
      path: '/b/:id',
      meta: { lang: 'en-GB', title: 'Book', description: 'One book' },
      dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'button',
          label: 'Remove from list',
          confirm: {
            title: 'Remove this book?',
            message: 'It leaves your reading list.',
            confirmLabel: 'Yes, remove',
            cancelLabel: 'Keep it',
          },
          action: {
            type: 'crud' as const,
            operation: 'delete' as const,
            table: 'items',
            onSuccess: { type: 'navigate' as const, navigate: '/items' },
          },
        },
      ],
    },
  ],
}

const READING_LIST_ITEMS =
  "INSERT INTO items (id, title) VALUES (1, 'Middlemarch'), (2, 'Persuasion')"

test.describe('US-PAGES-CRUD-COMPONENTS-003: Delete with Confirmation', () => {
  test(
    'APP-PAGES-CRUD-010: operation delete triggers delete action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page with a delete button configured with crud delete action
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/posts/:id',
            meta: { lang: 'en-US', title: 'Post Detail', description: 'View post details' },
            components: [
              {
                type: 'button',
                props: { id: 'delete-post-btn' },
                action: { type: 'crud', operation: 'delete', table: 'posts' },
                content: 'Delete Post',
              },
            ],
          },
        ],
      })

      // Insert a record to delete
      await executeQuery(
        "INSERT INTO posts (title, body) VALUES ('Post to Delete', 'Some content')"
      )

      // WHEN: navigating to the post detail page
      await page.goto('/posts/1')
      await waitForIslandReady(page)

      // THEN: the delete button should be visible and clickable
      await expect(page.locator('#delete-post-btn button')).toBeVisible()
      await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
    }
  )

  test(
    'APP-PAGES-CRUD-011: confirm true displays confirmation dialog before delete',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delete button with confirm: true and a custom confirmation message
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/posts/:id',
            meta: { lang: 'en-US', title: 'Post Detail', description: 'View post details' },
            components: [
              {
                type: 'button',
                props: { id: 'delete-post-btn' },
                action: {
                  type: 'crud',
                  operation: 'delete',
                  table: 'posts',
                  confirm: true,
                  confirmMessage: 'Are you sure you want to delete this post?',
                },
                content: 'Delete Post',
              },
            ],
          },
        ],
      })

      // Insert a record to delete
      await executeQuery(
        "INSERT INTO posts (title, body) VALUES ('Confirm Delete Post', 'Content')"
      )

      // WHEN: clicking the delete button
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      await page.locator('#delete-post-btn button').click()

      // THEN: a confirmation dialog should appear with the configured message
      await expect(page.locator('text=Are you sure you want to delete this post?')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-012: delete uses soft-delete by default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delete button with default soft-delete behavior
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/posts/:id',
            meta: { lang: 'en-US', title: 'Post Detail', description: 'View post details' },
            components: [
              {
                type: 'button',
                props: { id: 'delete-post-btn' },
                action: { type: 'crud', operation: 'delete', table: 'posts' },
                content: 'Delete Post',
              },
            ],
          },
        ],
      })

      // Insert a record to soft-delete
      await executeQuery(
        "INSERT INTO posts (title, body) VALUES ('Soft Delete Post', 'Content to delete')"
      )

      // WHEN: clicking the delete button
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
      await page.locator('#delete-post-btn button').click()

      // THEN: the record should be soft-deleted (marked as deleted, not removed from DB)
      // The delete button should disappear (record no longer in active state)
      await expect(page.locator('#delete-post-btn button')).toBeHidden()
      // The page should indicate the record was soft-deleted (e.g., visual indicator or redirect)
      // Soft-delete keeps the record in DB but marks it with a deletedAt timestamp
      await expect(page.locator('body')).toContainText(/deleted|removed/i)

      // AND: the database should have deleted_at set (soft-delete verification)
      const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-013: successful deletion triggers onSuccess handler',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delete button with onSuccess redirect to /posts
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/posts/:id',
            meta: { lang: 'en-US', title: 'Post Detail', description: 'View post details' },
            components: [
              {
                type: 'button',
                props: { id: 'delete-post-btn' },
                action: {
                  type: 'crud',
                  operation: 'delete',
                  table: 'posts',
                  onSuccess: { navigate: '/posts' },
                },
                content: 'Delete Post',
              },
            ],
          },
          {
            name: 'posts-list',
            path: '/posts',
            meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
            components: [
              { type: 'text', element: 'h2', props: { id: 'posts-heading' }, content: 'All Posts' },
            ],
          },
        ],
      })

      // Insert a record to delete
      await executeQuery(
        "INSERT INTO posts (title, body) VALUES ('Redirect Post', 'Will be deleted')"
      )

      // WHEN: clicking the delete button
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
      await page.locator('#delete-post-btn button').click()

      // THEN: the browser should redirect to the posts list (wait for UI before DB)
      await expect(page).toHaveURL('/posts')

      // AND: the database should confirm soft-delete after redirect
      const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-014: delete operation requires delete permission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delete button on a table with delete permission restricted to admin
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
            ],
            permissions: { delete: ['admin'] },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/posts/:id',
            meta: { lang: 'en-US', title: 'Post Detail', description: 'View post details' },
            components: [
              {
                type: 'button',
                props: { id: 'delete-post-btn' },
                action: { type: 'crud', operation: 'delete', table: 'posts' },
                content: 'Delete Post',
              },
            ],
          },
        ],
      })

      // Insert a record so the page has something to render
      await executeQuery("INSERT INTO posts (title, body) VALUES ('Permission Post', 'Content')")

      // WHEN: an unauthenticated user navigates to the post detail
      await page.goto('/posts/1')

      // THEN: the delete button should not be visible (permission denied)
      await expect(page.locator('#delete-post-btn button')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-CRUD-085: a delete button is offered to a reader the table delete rule admits and deletes, and not offered to a reader it leaves out',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a recipe journal whose delete rule admits members only
      await startServerWithSchema(recipeJournalApp)
      await executeQuery(SPRING_RECIPE)

      // WHEN: a viewer opens the recipe
      await createAuthenticatedViewer({ email: 'lea.viewer@journal.example' })
      const viewerSession = await page.request.get('/api/auth/get-session')
      expect((await viewerSession.json())?.user?.role, 'the viewer is the one signed in').toBe(
        'viewer'
      )
      await page.goto('/recipes/1')
      await expect(page.getByRole('heading', { name: 'Recipe' })).toBeVisible()

      // THEN: she is not offered the delete button
      await expect(page.getByRole('button', { name: 'Delete the recipe' })).toBeHidden()

      // WHEN: a member opens the same recipe
      await createAuthenticatedMember({ email: 'malo.member@journal.example' })
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json())?.user?.role, 'the member is the one signed in').toBe('member')
      await page.goto('/recipes/1')
      await waitForIslandReady(page)

      // THEN: he is offered it, and pressing it deletes the recipe
      const deleteButton = page.getByRole('button', { name: 'Delete the recipe' })
      await expect(deleteButton).toBeVisible()
      await deleteButton.click()
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT deleted_at FROM recipes WHERE id = 1')).rows[0]?.deleted_at
        )
        .not.toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-086: a delete button that declares no text reads the page language word for delete',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual notebook, one note on file
      await startServerWithSchema(unlabelledDeleteApp)
      await executeQuery("INSERT INTO notes (id, title) VALUES (1, 'Pick up the linen')")

      // WHEN: the note is opened on its French page
      await page.goto('/carnet/1')

      // THEN: the delete button reads « Supprimer »
      await expect(page.locator('#supprimer-note-btn button')).toHaveText('Supprimer')

      // AND: on the English page it reads "Delete"
      await page.goto('/notes/1')
      await expect(page.locator('#delete-note-btn button')).toHaveText('Delete')
    }
  )

  test(
    'APP-PAGES-CRUD-090: a delete button whose delete is refused because the writes were too many keeps the reader on the page with a toast saying how long to wait, and the record stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pantry, a jar on file, and a reader who has spent her write budget
      await startServerWithSchema(pantryApp, {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery(PANTRY_JARS)
      await page.goto('/jars/1')
      await waitForIslandReady(page)
      const retryAfter = await spendWriteBudget(page.request, 'jars')

      // WHEN: she presses the delete button
      await page.locator('#delete-jar-btn button').click()

      // THEN: she stays on the jar's page, told the requests were too many
      // and how many seconds to wait
      await expectRateLimitToast(page, { retryAfter })
      await expect(page).toHaveURL(/\/jars\/1$/)
      await expect(page.getByRole('heading', { name: 'Jar' })).toBeVisible()
      await expectNoRawJson(page)

      // AND: the jar is still on file, and the button can be pressed again
      const kept = await executeQuery('SELECT deleted_at FROM jars WHERE id = 1')
      expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
      await expect(page.locator('#delete-jar-btn button')).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-CRUD-091: on a French page, the toast of a delete refused because the writes were too many is in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pantry's French page for a jar, and a reader whose write budget is spent
      await startServerWithSchema(pantryApp, {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery(PANTRY_JARS)
      await page.goto('/bocaux/2')
      await waitForIslandReady(page)
      const retryAfter = await spendWriteBudget(page.request, 'jars')

      // WHEN: she presses « Supprimer le bocal »
      await page.locator('#supprimer-bocal-btn button').click()

      // THEN: the toast says, in French, that the requests were too many and how long to wait
      await expectRateLimitToast(page, { retryAfter, language: 'fr' })
      await expect(page).toHaveURL(/\/bocaux\/2$/)

      // AND: the jar is still on file
      const kept = await executeQuery('SELECT deleted_at FROM jars WHERE id = 2')
      expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-092: a delete button whose delete fails for another reason says so once in a toast in the page language, and sends the delete only once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pantry's French page for a jar, and a server that fails the delete
      await startServerWithSchema(pantryApp)
      await executeQuery(PANTRY_JARS)
      await page.goto('/bocaux/2')
      await waitForIslandReady(page)
      const sent: string[] = []
      await page.route('**/api/tables/jars/records/2', async (route) => {
        sent.push(route.request().method())
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, error: 'Internal Server Error' }),
        })
      })

      // WHEN: she presses « Supprimer le bocal »
      await page.locator('#supprimer-bocal-btn button').click()

      // THEN: one toast says, in French, that the operation failed
      const toast = page.locator('[data-toast]')
      await expect(toast).toHaveCount(1)
      await expect(toast).toContainText("Votre modification n'a pas été enregistrée.")
      await expect(page).toHaveURL(/\/bocaux\/2$/)
      await expectNoRawJson(page)

      // AND: once the button is given back, the delete was sent once and never
      // again by the page's own form, and the page has not moved
      await expect(page.locator('#supprimer-bocal-btn button')).toBeEnabled()
      expect(sent).toEqual(['DELETE'])
      await expect(page).toHaveURL(/\/bocaux\/2$/)

      // AND: the jar is still on file
      const kept = await executeQuery('SELECT deleted_at FROM jars WHERE id = 2')
      expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - covers: delete button, confirmation, soft-delete, redirect, permission
  // ============================================================================

  test(
    'APP-PAGES-CRUD-DELETE-REGRESSION: user can complete full delete confirmation workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // Group 1: Delete with confirm dialog (specs 010, 011)
      // Schema: confirm: true, confirmMessage, onSuccess.navigate
      await test.step('Setup Group 1: Server with confirm delete + redirect', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'post-detail',
              path: '/posts/:id',
              meta: {
                lang: 'en-US',
                title: 'Post Detail',
                description: 'View post details',
              },
              components: [
                {
                  type: 'button',
                  props: { id: 'delete-post-btn' },
                  action: {
                    type: 'crud',
                    operation: 'delete',
                    table: 'posts',
                    confirm: true,
                    confirmMessage: 'Are you sure you want to delete this post?',
                    onSuccess: { navigate: '/posts' },
                  },
                  content: 'Delete Post',
                },
              ],
            },
            {
              name: 'posts-list',
              path: '/posts',
              meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'posts-heading' },
                  content: 'All Posts',
                },
              ],
            },
          ],
        })

        await executeQuery(
          "INSERT INTO posts (title, body) VALUES ('Confirm Delete Post', 'Content 1')"
        )
      })

      await test.step('APP-PAGES-CRUD-010: Render delete button on detail page', async () => {
        await page.goto('/posts/1')
        await waitForIslandReady(page)
        await expect(page.locator('#delete-post-btn button')).toBeVisible()
        await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
      })

      await test.step('APP-PAGES-CRUD-011: Display confirmation dialog before delete', async () => {
        await page.goto('/posts/1')
        await waitForIslandReady(page)
        await page.locator('#delete-post-btn button').click()
        await expect(page.locator('text=Are you sure you want to delete this post?')).toBeVisible()
      })

      // Group 2: Delete without confirm, no redirect (spec 012 — soft-delete in place)
      // Schema: plain delete action, no confirm, no onSuccess
      // Uses async mutation → shows "deleted" text
      await test.step('Setup Group 2: Server with plain delete (no confirm, no redirect)', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'post-detail',
              path: '/posts/:id',
              meta: {
                lang: 'en-US',
                title: 'Post Detail',
                description: 'View post details',
              },
              components: [
                {
                  type: 'button',
                  props: { id: 'delete-post-btn' },
                  action: { type: 'crud', operation: 'delete', table: 'posts' },
                  content: 'Delete Post',
                },
              ],
            },
          ],
        })

        // Reset table to get clean IDs (database is shared across startServerWithSchema calls)
        await executeQuery('TRUNCATE posts RESTART IDENTITY CASCADE')
        await executeQuery(
          "INSERT INTO posts (title, body) VALUES ('Soft Delete Post', 'Content to delete')"
        )
      })

      await test.step('APP-PAGES-CRUD-012: Soft-delete in place (async mutation, no redirect)', async () => {
        await page.goto('/posts/1')
        await waitForIslandReady(page)
        await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
        await page.locator('#delete-post-btn button').click()

        // Wait for UI to confirm deletion before querying DB
        await expect(page.locator('#delete-post-btn button')).toBeHidden()
        await expect(page.locator('body')).toContainText(/deleted|removed/i)

        // Verify soft-delete in database
        const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      // Group 3: Delete with redirect, no confirm (spec 013)
      // Schema: onSuccess.navigate but NO confirm
      // Uses native form POST → server 302 redirect
      await test.step('Setup Group 3: Server with delete + redirect (no confirm)', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'post-detail',
              path: '/posts/:id',
              meta: {
                lang: 'en-US',
                title: 'Post Detail',
                description: 'View post details',
              },
              components: [
                {
                  type: 'button',
                  props: { id: 'delete-post-btn' },
                  action: {
                    type: 'crud',
                    operation: 'delete',
                    table: 'posts',
                    onSuccess: { navigate: '/posts' },
                  },
                  content: 'Delete Post',
                },
              ],
            },
            {
              name: 'posts-list',
              path: '/posts',
              meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'posts-heading' },
                  content: 'All Posts',
                },
              ],
            },
          ],
        })

        // Reset table to get clean IDs (database is shared across startServerWithSchema calls)
        await executeQuery('TRUNCATE posts RESTART IDENTITY CASCADE')
        await executeQuery(
          "INSERT INTO posts (title, body) VALUES ('Redirect Post', 'Will be deleted')"
        )
      })

      await test.step('APP-PAGES-CRUD-013: Delete with redirect (native form POST)', async () => {
        await page.goto('/posts/1')
        await waitForIslandReady(page)
        await expect(page.locator('#delete-post-btn button')).toContainText('Delete Post')
        await page.locator('#delete-post-btn button').click()

        // Wait for redirect first (confirms server processed the delete)
        await expect(page).toHaveURL('/posts')

        // Then verify soft-delete in database
        const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      // Group 4: Delete with permission restriction (spec 014)
      await test.step('APP-PAGES-CRUD-014: Hide delete button when permission denied', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor' }],
          },
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { delete: ['admin'] },
            },
          ],
          pages: [
            {
              name: 'post-detail',
              path: '/posts/:id',
              meta: {
                lang: 'en-US',
                title: 'Post Detail',
                description: 'View post details',
              },
              components: [
                {
                  type: 'button',
                  props: { id: 'delete-post-btn' },
                  action: { type: 'crud', operation: 'delete', table: 'posts' },
                  content: 'Delete Post',
                },
              ],
            },
          ],
        })

        // Reset table and insert a record so the page has something to render
        await executeQuery('TRUNCATE posts RESTART IDENTITY CASCADE')
        await executeQuery("INSERT INTO posts (title, body) VALUES ('Permission Post', 'Content')")

        await page.goto('/posts/1')
        await expect(page.locator('#delete-post-btn button')).toBeHidden()
      })

      {
        // APP-PAGES-CRUD-DELETE-PENDING-REGRESSION: the in-flight state, on its own app
        await test.step('APP-PAGES-CRUD-DELETE-PENDING-REGRESSION: boot the blog with an English post and a French article', async () => {
          await startServerWithSchema(deletingBlogApp, { freshDatabase: true })
          await executeQuery(BLOG_POSTS)
        })

        await test.step('APP-PAGES-CRUD-074: Deleting… and Suppression…, one delete per press', async () => {
          const deletes = await holdRequests(page, /\/api\/tables\/posts\/records\/[12]$/, {
            method: 'DELETE',
          })
          await page.goto('/posts/1')
          await waitForIslandReady(page)
          const deletePost = page.locator('#delete-post-btn button')
          await deletePost.click()
          await expectInFlight(deletePost, 'Deleting…')
          await pressAgain(page, deletePost)
          await deletes.reached(1)
          deletes.release()
          await expect(page.getByText('This record has been deleted.')).toBeVisible()
          expect(deletes.count()).toBe(1)
          await page.unroute(/\/api\/tables\/posts\/records\/[12]$/)
          const frenchDelete = await holdRequests(page, '**/api/tables/posts/records/2', {
            method: 'DELETE',
          })
          await page.goto('/articles/2')
          await waitForIslandReady(page)
          const deleteArticle = page.locator('#delete-article-btn button')
          await deleteArticle.click()
          await expectInFlight(deleteArticle, 'Suppression…')
          frenchDelete.release()
        })

        await test.step('APP-PAGES-CRUD-075: the configured word', async () => {
          await executeQuery(["INSERT INTO posts (title, body) VALUES ('Summer menu', 'Tomatoes')"])
          const archive = await holdRequests(page, '**/api/tables/posts/records/3', {
            method: 'DELETE',
          })
          await page.goto('/archive/3')
          await waitForIslandReady(page)
          const archiveButton = page.locator('#archive-post-btn button')
          await archiveButton.click()
          await expectInFlight(archiveButton, 'Archiving the post…')
          archive.release()
        })

        await test.step('APP-PAGES-CRUD-081: the delete button keeps its height while in flight', async () => {
          await executeQuery(["INSERT INTO posts (title, body) VALUES ('Autumn menu', 'Squash')"])
          const deletion = await holdRequests(page, '**/api/tables/posts/records/4', {
            method: 'DELETE',
          })
          await page.goto('/posts/4')
          await waitForIslandReady(page)
          const deletePost = page.locator('#delete-post-btn button')
          const atRest = (await deletePost.boundingBox())?.height ?? 0
          await deletePost.click()
          await expectInFlight(deletePost, 'Deleting…')
          const inFlight = (await deletePost.boundingBox())?.height ?? 0
          expect(Math.abs(inFlight - atRest)).toBeLessThanOrEqual(1)
          deletion.release()
        })

        await test.step('APP-PAGES-CRUD-080: a refused delete gives the button back focused, with the error', async () => {
          await executeQuery(["INSERT INTO posts (title, body) VALUES ('Winter menu', 'Leeks')"])
          const refusal = await holdRequests(page, '**/api/tables/posts/records/5', {
            method: 'DELETE',
            answer: { status: 500, body: { message: 'This post is quoted by an invoice' } },
          })
          await page.goto('/posts/5')
          await waitForIslandReady(page)
          const deletePost = page.locator('#delete-post-btn button')
          await deletePost.click()
          refusal.release()
          await expectAtRest(deletePost, 'Delete Post')
          await expect(deletePost).toBeFocused()
        })
      }

      {
        await test.step('APP-PAGES-CRUD-DELETE-GATE-REGRESSION: boot the recipe journal whose members may delete', async () => {
          await page.unroute('**/api/tables/posts/records/5')
          await startServerWithSchema(recipeJournalApp, { freshDatabase: true })
          await executeQuery(SPRING_RECIPE)
        })

        await test.step('APP-PAGES-CRUD-085: a viewer is not offered the delete button, a member is and deletes', async () => {
          await createAuthenticatedViewer({ email: 'lea.viewer@journal.example' })
          await page.goto('/recipes/1')
          await expect(page.getByRole('heading', { name: 'Recipe' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Delete the recipe' })).toBeHidden()
          await createAuthenticatedMember({ email: 'malo.member@journal.example' })
          await page.goto('/recipes/1')
          await waitForIslandReady(page)
          await page.getByRole('button', { name: 'Delete the recipe' }).click()
          await expect
            .poll(
              async () =>
                (await executeQuery('SELECT deleted_at FROM recipes WHERE id = 1')).rows[0]
                  ?.deleted_at
            )
            .not.toBeNull()
        })

        await test.step('APP-PAGES-CRUD-086: an unlabelled delete button reads Supprimer, then Delete', async () => {
          await startServerWithSchema(unlabelledDeleteApp, { freshDatabase: true })
          await executeQuery("INSERT INTO notes (id, title) VALUES (1, 'Pick up the linen')")
          await page.goto('/carnet/1')
          await expect(page.locator('#supprimer-note-btn button')).toHaveText('Supprimer')
          await page.goto('/notes/1')
          await expect(page.locator('#delete-note-btn button')).toHaveText('Delete')
        })
      }

      // ── Story: a pantry keeper past her
      // write budget is told to wait, in her language, and loses nothing
      {
        await startServerWithSchema(pantryApp, {
          rateLimitWindowSeconds: 60,
          env: WRITE_BUDGET_ENV,
          freshDatabase: true,
        })
        await executeQuery(PANTRY_JARS)

        await test.step('APP-PAGES-CRUD-090: the English page keeps her there with a toast', async () => {
          await page.goto('/jars/1')
          await waitForIslandReady(page)
          const retryAfter = await spendWriteBudget(page.request, 'jars')
          await page.locator('#delete-jar-btn button').click()
          await expectRateLimitToast(page, { retryAfter })
          await expect(page).toHaveURL(/\/jars\/1$/)
          await expectNoRawJson(page)
        })

        await test.step('APP-PAGES-CRUD-091: the French page says it in French', async () => {
          await page.goto('/bocaux/2')
          await waitForIslandReady(page)
          await page.locator('#supprimer-bocal-btn button').click()
          await expect(
            page.locator('[data-sonner-toaster] [data-toast-message]', {
              hasText: /trop de requêtes/i,
            })
          ).toHaveCount(1)
          const kept = await executeQuery('SELECT count(*) AS n FROM jars WHERE deleted_at IS NULL')
          expect(Number(kept.rows[0]?.n)).toBe(2)
        })

        await test.step('APP-PAGES-CRUD-092: a delete failing for another reason is said once and sent once', async () => {
          const sent: string[] = []
          await page.route('**/api/tables/jars/records/2', async (route) => {
            sent.push(route.request().method())
            await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          })
          await page.goto('/bocaux/2')
          await waitForIslandReady(page)
          await page.locator('#supprimer-bocal-btn button').click()
          await expect(page.locator('[data-toast]')).toContainText(
            "Votre modification n'a pas été enregistrée."
          )
          await expect(page.locator('#supprimer-bocal-btn button')).toBeEnabled()
          expect(sent).toEqual(['DELETE'])
          await expect(page).toHaveURL(/\/bocaux\/2$/)
        })
      }

      // ── Story: a delete confirmed on the page of the record it removes
      {
        await startServerWithSchema(readingListApp, { freshDatabase: true })
        await executeQuery(READING_LIST_ITEMS)

        await test.step('APP-PAGES-CRUD-DELETE-CONFIRM-001: a delete button with its own confirm asks first, keeps on cancel, deletes and moves on on confirm', async () => {
          await page.goto('/b/1')
          await waitForIslandReady(page)
          const remove = page.getByRole('button', { name: 'Remove from list' })
          await remove.click()
          const confirmation = page.getByRole('alertdialog', { name: 'Remove this book?' })
          await expect(confirmation).toContainText('It leaves your reading list.')
          await confirmation.getByRole('button', { name: 'Keep it' }).click()
          await expect(confirmation).toBeHidden()
          expect((await page.request.get('/api/tables/items/records/1')).status()).toBe(200)
          await remove.click()
          await confirmation.getByRole('button', { name: 'Yes, remove' }).click()
          await expect(page).toHaveURL('/items')
          const removed = await executeQuery('SELECT deleted_at FROM items WHERE id = 1')
          expect(removed.rows[0]?.deleted_at).not.toBeNull()
        })

        await test.step('APP-PAGES-CRUD-DELETE-CONFIRM-002: an alert dialog deleting the page record follows its onSuccess navigate', async () => {
          await page.goto('/a/2')
          await waitForIslandReady(page)
          await page.getByRole('button', { name: 'Delete this book' }).click()
          await page
            .getByRole('alertdialog', { name: 'Delete this book?' })
            .getByRole('button', { name: 'Delete for good' })
            .click()
          await expect(page).toHaveURL('/items')
          const removed = await executeQuery('SELECT deleted_at FROM items WHERE id = 2')
          expect(removed.rows[0]?.deleted_at).not.toBeNull()
        })
      }
    }
  )
})

test.describe('US-PAGES-CRUD-COMPONENTS-003: the delete button while the delete is on its way', () => {
  test(
    'APP-PAGES-CRUD-074: a delete in flight is disabled, busy, spinning and reads Deleting…, Suppression… on a French page, and a second press sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an English post and a French article, each delete held at a gate
      await startServerWithSchema(deletingBlogApp)
      await executeQuery(BLOG_POSTS)
      const deletes = await holdRequests(page, /\/api\/tables\/posts\/records\/[12]$/, {
        method: 'DELETE',
      })

      // WHEN: an editor deletes the English post, then presses again
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      const deletePost = page.locator('#delete-post-btn button')
      await deletePost.click()

      // THEN: the button says the delete is on its way, and the second press sends nothing
      await expectInFlight(deletePost, 'Deleting…')
      await pressAgain(page, deletePost)
      await deletes.reached(1)

      // WHEN: an editor deletes the French article, its delete held too
      deletes.release()
      await expect(page.getByText('This record has been deleted.')).toBeVisible()
      expect(deletes.count()).toBe(1)
      await page.unroute(/\/api\/tables\/posts\/records\/[12]$/)
      const frenchDelete = await holdRequests(page, '**/api/tables/posts/records/2', {
        method: 'DELETE',
      })
      await page.goto('/articles/2')
      await waitForIslandReady(page)
      const deleteArticle = page.locator('#delete-article-btn button')
      await deleteArticle.click()

      // THEN: the in-flight word is French
      await expectInFlight(deleteArticle, 'Suppression…')
      frenchDelete.release()
    }
  )

  test(
    'APP-PAGES-CRUD-075: a crud pendingLabel replaces the in-flight word through a $t: key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an archive page whose delete names its own in-flight word
      await startServerWithSchema(deletingBlogApp)
      await executeQuery(BLOG_POSTS)
      const archive = await holdRequests(page, '**/api/tables/posts/records/1', {
        method: 'DELETE',
      })
      await page.goto('/archive/1')
      await waitForIslandReady(page)
      const archiveButton = page.locator('#archive-post-btn button')
      await expectAtRest(archiveButton, 'Archive Post')

      // WHEN: the editor archives the post
      await archiveButton.click()

      // THEN: the configured word shows, translated, never the raw key
      await expectInFlight(archiveButton, 'Archiving the post…')
      archive.release()
      await expect(page.getByText('This record has been deleted.')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-080: a refused delete gives the button back with the focus on it, and the error shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an English post whose delete the server refuses
      await startServerWithSchema(deletingBlogApp)
      await executeQuery(BLOG_POSTS)
      const refusal = await holdRequests(page, '**/api/tables/posts/records/1', {
        method: 'DELETE',
        answer: { status: 500, body: { message: 'This post is quoted by an invoice' } },
      })
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      const deletePost = page.locator('#delete-post-btn button')

      // WHEN: the editor deletes it and the refusal comes back
      await deletePost.click()
      await expectInFlight(deletePost, 'Deleting…')
      refusal.release()

      // THEN: the button is given back with the focus on it — not on the
      // page's main region — and the refusal is shown
      await expectAtRest(deletePost, 'Delete Post')
      await expect(deletePost).toBeFocused()
      await expect(
        page.getByRole('alert').filter({ hasText: 'This post is quoted by an invoice' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-081: a delete button keeps its height while in flight, the spinner and the word on one line',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an English post, its delete held at a gate
      await startServerWithSchema(deletingBlogApp)
      await executeQuery(BLOG_POSTS)
      const deletion = await holdRequests(page, '**/api/tables/posts/records/1', {
        method: 'DELETE',
      })
      await page.goto('/posts/1')
      await waitForIslandReady(page)
      const deletePost = page.locator('#delete-post-btn button')
      const atRest = (await deletePost.boundingBox())?.height ?? 0
      expect(atRest).toBeGreaterThan(0)

      // WHEN: the editor deletes it
      await deletePost.click()
      await expectInFlight(deletePost, 'Deleting…')

      // THEN: the button is as tall as it was — the spinner sits beside the
      // word, on one line, rather than above it
      const inFlight = (await deletePost.boundingBox())?.height ?? 0
      expect(Math.abs(inFlight - atRest)).toBeLessThanOrEqual(1)
      const spinner = await deletePost.locator('[data-loading="true"]').boundingBox()
      const word = await deletePost.evaluate((button) => {
        const range = document.createRange()
        range.selectNodeContents(button)
        const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0)
        return rects.map((rect) => Math.round(rect.top + rect.height / 2))
      })
      const spinnerMiddle = Math.round((spinner?.y ?? 0) + (spinner?.height ?? 0) / 2)
      for (const middle of word) expect(Math.abs(middle - spinnerMiddle)).toBeLessThanOrEqual(4)
      deletion.release()
    }
  )

  // ── A delete confirmed on the page of the record it removes ───────────────
  //
  // The manual offers two ways to confirm a delete from a record page: a button carrying its own
  // `confirm`, which reads its `label` and deletes only once confirmed, and an alert dialog whose
  // `action` is the delete. Neither leaves the reader on the page of a record that no longer
  // exists.

  test(
    'APP-PAGES-CRUD-DELETE-CONFIRM-001: a delete button with a confirm on a record page reads its label, asks first, keeps the record on cancel, and deletes then moves on only on its confirm',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a reading-list item page bound to one record, whose delete
      // button names itself, asks through an object-form confirm and moves the
      // reader to the list once the delete succeeds
      await startServerWithSchema(readingListApp)
      await executeQuery(READING_LIST_ITEMS)

      // WHEN: the reader opens the first item
      await page.goto('/b/1')
      await waitForIslandReady(page)
      await expect(page.getByRole('heading', { name: 'Middlemarch' })).toBeVisible()

      // THEN: the button reads its own label, not the default delete word
      const remove = page.getByRole('button', { name: 'Remove from list' })
      await expect(remove).toBeVisible()

      // WHEN: the reader presses it
      await remove.click()

      // THEN: the confirmation is drawn with its title and message, and nothing
      // is deleted yet
      const confirmation = page.getByRole('alertdialog', { name: 'Remove this book?' })
      await expect(confirmation).toBeVisible()
      await expect(confirmation).toContainText('It leaves your reading list.')
      await expect(page).toHaveURL('/b/1')
      expect((await page.request.get('/api/tables/items/records/1')).status()).toBe(200)

      // WHEN: the reader keeps the book
      await confirmation.getByRole('button', { name: 'Keep it' }).click()

      // THEN: the confirmation closes, the reader stays, and the record is there
      await expect(confirmation).toBeHidden()
      await expect(page).toHaveURL('/b/1')
      expect((await page.request.get('/api/tables/items/records/1')).status()).toBe(200)

      // WHEN: the reader presses again and confirms
      await remove.click()
      await page
        .getByRole('alertdialog', { name: 'Remove this book?' })
        .getByRole('button', { name: 'Yes, remove' })
        .click()

      // THEN: the reader lands on the list, the first item is in the trash and
      // the second is untouched
      await expect(page).toHaveURL('/items')
      await expect(page.getByRole('heading', { name: 'Reading list' })).toBeVisible()
      const removed = await executeQuery('SELECT deleted_at FROM items WHERE id = 1')
      expect(removed.rows[0]?.deleted_at).not.toBeNull()
      const kept = await executeQuery('SELECT deleted_at FROM items WHERE id = 2')
      expect(kept.rows[0]?.deleted_at).toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-DELETE-CONFIRM-002: an alert dialog whose action deletes the record of the page it sits on moves the reader to its onSuccess navigate once the delete is confirmed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same reading list, whose `/a/:id` page opens an alert
      // dialog carrying the delete and a navigate back to the list
      await startServerWithSchema(readingListApp)
      await executeQuery(READING_LIST_ITEMS)

      // WHEN: the reader opens the second item, asks to delete it and confirms
      await page.goto('/a/2')
      await waitForIslandReady(page)
      await expect(page.getByRole('heading', { name: 'Persuasion' })).toBeVisible()
      await page.getByRole('button', { name: 'Delete this book' }).click()
      const confirmation = page.getByRole('alertdialog', { name: 'Delete this book?' })
      await expect(confirmation).toBeVisible()
      await confirmation.getByRole('button', { name: 'Delete for good' }).click()

      // THEN: the reader lands on the list rather than staying on the page of
      // a record that no longer exists
      await expect(page).toHaveURL('/items')
      await expect(page.getByRole('heading', { name: 'Reading list' })).toBeVisible()

      // AND: the second item is in the trash, the first untouched
      const removed = await executeQuery('SELECT deleted_at FROM items WHERE id = 2')
      expect(removed.rows[0]?.deleted_at).not.toBeNull()
      const kept = await executeQuery('SELECT deleted_at FROM items WHERE id = 1')
      expect(kept.rows[0]?.deleted_at).toBeNull()
    }
  )
})
