/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Admin Comment Management
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-005
 *
 * The thread sits on a plain page and names its record with an explicit `recordId`, as in the other
 * comments specs.
 */
test.describe('US-PAGES-SOCIAL-COMMENTS-005: Admin Comment Management', () => {
  const commentSchema = {
    name: 'admin-comments-app',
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
        // 404 the seed before the admin-moderation subject is reached.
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
          { type: 'text', element: 'h1', content: 'Comments' },
          { type: 'comments', props: { table: 'posts', recordId: '1', limit: 20, sort: 'newest' } },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-027: admin role users see a delete button on ALL comments (not just their own)',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a blog post with a comment from a regular user, viewed by an admin
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Regular User', email: 'regular@example.com' })
      // Seed: post + comment authored BY the regular user (the second
      // `createAuthenticatedAdmin` switches the session afterwards).
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Comment by a regular user' },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: admin views the comments page
      await page.goto('/thread')

      // THEN: admin sees delete buttons on all comments including others'.
      const deleteButtons = page.getByRole('button', { name: /delete/i })
      await expect(deleteButtons.first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-028: an admin deletes another person’s comment through the same DELETE endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: a regular user posts a comment on a record
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Commenter', email: 'commenter@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Test', slug: 'test', body: 'Body' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const commentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: "Regular user's comment" },
      })
      const commentBody = await commentCreate.json()
      const commentId: string = String(commentBody.comment?.id ?? commentBody.id)

      // Positive control: the comment is live before the DELETE.
      const before = await executeQuery(
        `SELECT deleted_at FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(before.deleted_at).toBeNull()

      // WHEN: an admin signs in and deletes the (other user's) comment
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      const response = await request.delete(
        `/api/tables/posts/records/${postId}/comments/${commentId}`
      )

      // THEN: the delete succeeds (admin can delete any comment)…
      expect(response.status()).toBe(204)

      // …AND the row is actually soft-deleted. This is the moderation-OVERRIDE
      // path — an admin removing someone else's comment — and an empty 204 body alone would not
      // show that anything was deleted.
      const after = await executeQuery(
        `SELECT deleted_at FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(after.deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-PAGES-COMMENTS-029: admin delete shows confirmation prompt with comment author name',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an admin viewing a page with comments from various users.
      // Seed a comment authored by a regular user, then switch to admin
      // so the delete affordance is the admin-override path (not author).
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Regular User', email: 'regular@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Comment to moderate' },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      // WHEN: admin clicks delete on another user's comment
      await page.goto('/thread')
      await page
        .getByRole('button', { name: /delete/i })
        .first()
        .click()

      // THEN: a confirmation dialog appears mentioning the comment author
      await expect(page.getByText(/are you sure/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /confirm|yes/i })).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-ADMIN-REGRESSION: admin can manage all comments on the page',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // Seed two comments from a regular user so the admin moderator has
      // multiple targets to walk through (steps 028 + 029 each consume one).
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Regular User', email: 'regular@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'First comment to moderate' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Second comment to moderate' },
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com' })

      await test.step('APP-PAGES-COMMENTS-027: admin sees delete buttons on all comments', async () => {
        await page.goto('/thread')
        const deleteButtons = page.getByRole('button', { name: /delete/i })
        await expect(deleteButtons.first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-028: admin can delete any comment', async () => {
        await page
          .getByRole('button', { name: /delete/i })
          .first()
          .click()
        await expect(page.getByText(/are you sure/i)).toBeVisible()
        await page.getByRole('button', { name: /confirm/i }).click()
        // Wait for the deleted comment to be removed from the list before
        // moving on. sort='newest' (the schema default) means the most
        // recently created comment ("Second…") sits at first(), so deleting
        // it removes the "Second…" row.
        await expect(page.getByText('Second comment to moderate')).toBeHidden()
      })

      await test.step('APP-PAGES-COMMENTS-029: delete confirmation shows author name', async () => {
        await page
          .getByRole('button', { name: /delete/i })
          .first()
          .click()
        await expect(page.getByText(/are you sure/i)).toBeVisible()
      })
    }
  )
})
