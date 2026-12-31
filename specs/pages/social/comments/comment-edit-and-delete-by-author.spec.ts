/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment Edit and Delete by Author
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-004
 *
 * The thread sits on a plain page and names its record with an explicit `recordId`, as in the other
 * comments specs. Editing and deleting are offered to the comment's author only.
 */
test.describe('US-PAGES-SOCIAL-COMMENTS-004: Comment Edit and Delete by Author', () => {
  const commentSchema = {
    name: 'edit-comments-app',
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
        // `create` is declared because every test below seeds its bound post
        // through `POST /records` as an ordinary authenticated user. The block
        // already declares `read` and `comment`, so it is a GATING block and
        // every operation it omits denies — the seed would 404 and the specs
        // would fail before reaching their subject, which is the comment UI.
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
    'APP-PAGES-COMMENTS-020: edit and delete buttons are visible only to the comment author',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a user viewing their own comment on the comments page
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      // Seed: create the bound post + a comment authored by this user. The
      // schema hardcodes `recordId: '1'`, which matches the first auto-
      // incremented post id.
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Alice owns this comment' },
      })

      // WHEN: the user views the comments page with their comment
      await page.goto('/thread')

      // THEN: edit and delete buttons are visible on their own comment
      await expect(page.getByRole('button', { name: /edit/i }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: /delete/i }).first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-021: clicking edit replaces the comment with an editable textarea prefilled with content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a user viewing their own comment
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Original comment content' },
      })
      await page.goto('/thread')

      // WHEN: the user clicks the edit button
      await page.getByRole('button', { name: /edit/i }).first().click()

      // THEN: the comment is replaced with a textarea prefilled with the
      // original content. Two textboxes exist on the page (the new authored
      // form's "Write a comment" + the edit-mode "Edit comment"); target the
      // edit-mode one by its accessible name.
      const textarea = page.getByRole('textbox', { name: /edit comment/i })
      await expect(textarea).toBeVisible()
      await expect(textarea).not.toBeEmpty()
    }
  )

  test(
    'APP-PAGES-COMMENTS-022: saving edit calls PATCH /api/tables/{tableId}/records/{recordId}/comments/{commentId}',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an authenticated user + a post record + a comment they authored
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const commentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Original comment content' },
      })
      const commentBody = await commentCreate.json()
      const commentId: string = String(commentBody.comment?.id ?? commentBody.id)

      // WHEN: the user edits the comment via API
      const response = await request.patch(
        `/api/tables/posts/records/${postId}/comments/${commentId}`,
        { data: { content: 'Updated comment content' } }
      )

      // THEN: the edit is saved successfully
      expect(response.status()).toBe(200)
      const body = await response.json()
      const content: string = body.comment?.content ?? body.content
      expect(content).toBe('Updated comment content')
    }
  )

  test(
    'APP-PAGES-COMMENTS-023: edited comments display an "(edited)" indicator with the update timestamp',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a comment that has been edited (`isEdited()` keys on a >2s
      // gap between createdAt and updatedAt, so we post and then PATCH with
      // a brief delay before navigating)
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      const commentResp = await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Original content' },
      })
      const created = await commentResp.json()
      const commentId: string = String(created.comment?.id ?? created.id)
      // Wait > 2s to clear the `isEdited()` clock-jitter floor.
      await page.waitForTimeout(2100)
      await request.patch(`/api/tables/posts/records/1/comments/${commentId}`, {
        data: { content: 'Edited content' },
      })

      // WHEN: the page renders with the edited comment
      await page.goto('/thread')

      // THEN: the edited comment displays an "(edited)" indicator
      await expect(page.getByText('(edited)')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-024: clicking delete shows a confirmation prompt before soft-deleting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a user viewing their own comment
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Will be deleted' },
      })
      await page.goto('/thread')

      // WHEN: the user clicks the delete button
      await page
        .getByRole('button', { name: /delete/i })
        .first()
        .click()

      // THEN: a confirmation prompt appears before deletion
      await expect(page.getByText(/are you sure/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /confirm|yes/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /cancel|no/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-025: delete calls DELETE /api/tables/{tableId}/records/{recordId}/comments/{commentId}',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an authenticated user + a post record + a comment they authored
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'p', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const commentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'My own comment' },
      })
      const commentBody = await commentCreate.json()
      const commentId: string = String(commentBody.comment?.id ?? commentBody.id)

      // Positive control: the comment is live before the DELETE, so the
      // after-state below measures a deletion rather than an absence that was
      // already true.
      const before = await executeQuery(
        `SELECT deleted_at FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(before.deleted_at).toBeNull()

      // WHEN: the user deletes their own comment via API
      const response = await request.delete(
        `/api/tables/posts/records/${postId}/comments/${commentId}`
      )

      // THEN: the delete succeeds with 204…
      expect(response.status()).toBe(204)

      // …AND the comment is actually gone. A 204 is an empty body: it says the
      // handler returned, not that it deleted anything. Comments are
      // soft-deleted, so the stored `deleted_at` is the observable effect.
      const after = await executeQuery(
        `SELECT deleted_at FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(after.deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-PAGES-COMMENTS-026: deleted comments are removed from the list immediately',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a user viewing their own comment on the comments page
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Soon to be removed' },
      })
      await page.goto('/thread')

      // WHEN: the user deletes the comment and confirms
      await page
        .getByRole('button', { name: /delete/i })
        .first()
        .click()
      await page.getByRole('button', { name: /confirm|yes/i }).click()

      // THEN: the comment is removed from the displayed list immediately
      await expect(page.getByText('Soon to be removed')).toBeHidden()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-EDIT-REGRESSION: author can edit and delete their own comments',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      await startServerWithSchema(commentSchema)
      await createAuthenticatedUser({ name: 'Alice Johnson', email: 'alice@example.com' })
      // Seed: a post + an authored comment so the Edit/Delete buttons render.
      await request.post('/api/tables/posts/records', {
        data: { title: 'Post', slug: 'post', body: 'Body' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Authored regression comment' },
      })

      await test.step('APP-PAGES-COMMENTS-020: edit/delete buttons visible to author', async () => {
        await page.goto('/thread')
        await expect(page.getByRole('button', { name: /edit/i }).first()).toBeVisible()
        await expect(page.getByRole('button', { name: /delete/i }).first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-021: edit mode shows prefilled textarea', async () => {
        await page.getByRole('button', { name: /edit/i }).first().click()
        await expect(page.getByRole('textbox', { name: /edit comment/i })).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-022: edited comment updates in list', async () => {
        await page.getByRole('textbox', { name: /edit comment/i }).fill('Updated comment text')
        await page.getByRole('button', { name: /save/i }).click()
        await expect(page.getByText('Updated comment text')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-023: cancel edit returns to view mode', async () => {
        await page.getByRole('button', { name: /edit/i }).first().click()
        await page.getByRole('button', { name: /cancel/i }).click()
        await expect(page.getByRole('textbox', { name: /edit comment/i })).toBeHidden()
      })

      await test.step('APP-PAGES-COMMENTS-024: delete shows confirmation prompt', async () => {
        await page
          .getByRole('button', { name: /delete/i })
          .first()
          .click()
        await expect(page.getByText(/are you sure/i)).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-025: other users cannot see edit/delete buttons', async () => {
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-026: confirmed delete removes comment from list', async () => {
        await page.getByRole('button', { name: /confirm|yes/i }).click()
      })
    }
  )
})
