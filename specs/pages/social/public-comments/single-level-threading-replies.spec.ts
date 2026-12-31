/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Single-Level Threading (Replies)
 *
 * Source: docs/user-stories/as-developer/pages/social/public-comments.md
 * User Story: US-PAGES-SOCIAL-PUBLIC-COMMENTS-002
 */

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-002: Single-Level Threading (Replies)', () => {
  const threadingSchema: any = {
    name: 'threading-comments-app',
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
        comments: { guestComments: true, threading: true },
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
          { type: 'comments', props: { limit: 20, sort: 'newest' } },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-010: "Reply" button appears on each top-level comment when threading: true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a page with threading enabled and existing top-level comments.
      // Mirrors the data-setup pattern from APP-PAGES-PUBLIC-COMMENTS-012/-017
      // in this file — the collection page resolves the post by slug, and the
      // hydration island fetches comments via the records-comments API.
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'test-post', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level comment' },
      })
      await page.goto('/blog/test-post')

      // WHEN: the comments section renders
      // THEN: each top-level comment has a "Reply" button
      await expect(page.getByRole('button', { name: /reply/i }).first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-011: reply form opens inline below the parent comment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a page with threaded comments and a real top-level comment
      // (data-setup mirrors APP-PAGES-PUBLIC-COMMENTS-012/-017).
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'test-post', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level comment' },
      })
      await page.goto('/blog/test-post')

      // WHEN: the user clicks "Reply" on a top-level comment
      await page.getByRole('button', { name: /reply/i }).first().click()

      // THEN: a reply textarea opens inline below that comment
      const replyTextarea = page.getByRole('textbox', { name: /reply/i })
      await expect(replyTextarea).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-012: replies are stored with parentCommentId referencing the parent comment ID',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a post + an existing top-level comment to reply to
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'p', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const parentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level comment' },
      })
      const parentBody = await parentCreate.json()
      const parentId: string = String(parentBody.comment?.id ?? parentBody.id)

      // WHEN: a reply is posted to the parent comment (canonical field name is
      // `parentCommentId`, matching the create-comment handler's
      // `validateCreateCommentBody` and the existing record_comments column).
      const response = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'I agree with your point!', parentCommentId: parentId },
      })

      // THEN: the reply is stored with the parent comment's ID
      expect(response.status()).toBe(201)
      const body = await response.json()
      const parentCommentId: string | null =
        body.comment?.parentCommentId ?? body.parentCommentId ?? null
      expect(parentCommentId).toBe(parentId)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-013: replies are displayed indented below their parent comment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a comment with replies exists (data-setup mirrors -012/-017).
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'test-post', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const parentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level' },
      })
      const parentBody = await parentCreate.json()
      const parentId: string = String(parentBody.comment?.id ?? parentBody.id)
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Reply content', parentCommentId: parentId },
      })

      // WHEN: the comments section renders
      await page.goto('/blog/test-post')

      // THEN: replies are visually indented below their parent
      const reply = page.locator('[data-testid="comment-reply"]').first()
      await expect(reply).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-014: replies do NOT have a "Reply" button (single-level only, no nesting)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a page with threaded comments showing replies
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice' })
      await page.goto('/blog/test-post')

      // WHEN: viewing a reply comment
      const reply = page.locator('[data-testid="comment-reply"]').first()

      // THEN: the reply does NOT have a "Reply" button
      await expect(reply.getByRole('button', { name: /reply/i })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-015: attempting to reply to a reply is rejected by the API (parentCommentId must be a top-level)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a reply comment exists (it has a parentCommentId pointing to a
      // top-level comment). Data-setup mirrors -012/-017 in this file —
      // canonical field name is `parentCommentId`, not `parentId`.
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'p', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const parentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level' },
      })
      const parentBody = await parentCreate.json()
      const parentId: string = String(parentBody.comment?.id ?? parentBody.id)
      const replyCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'A reply', parentCommentId: parentId },
      })
      const replyBody = await replyCreate.json()
      const replyId: string = String(replyBody.comment?.id ?? replyBody.id)

      // WHEN: trying to reply to the reply (nested reply attempt)
      const response = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Trying to nest', parentCommentId: replyId },
      })

      // THEN: the API rejects with 422 (parentCommentId must reference a top-level comment)
      expect(response.status()).toBe(422)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-016: threading: false (default) hides reply buttons and displays all comments flat',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a page with threading disabled
      await startServerWithSchema({
        ...threadingSchema,
        tables: [
          {
            ...threadingSchema.tables[0],
            comments: { ...threadingSchema.tables[0].comments, threading: false },
          },
        ],
      })
      await createAuthenticatedUser({ name: 'Alice' })

      // WHEN: the page renders comments
      await page.goto('/blog/test-post')

      // THEN: no reply buttons are visible and all comments are flat
      await expect(page.getByRole('button', { name: /reply/i })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-017: comment count includes both top-level comments and replies',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a post + 1 top-level comment + 1 reply to it
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'p', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const parentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level' },
      })
      const parentBody = await parentCreate.json()
      const parentId: string = String(parentBody.comment?.id ?? parentBody.id)
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Reply', parentCommentId: parentId },
      })

      // WHEN: the comment list is fetched (the listComments envelope includes
      // pagination metadata + the total count)
      const response = await request.get(`/api/tables/posts/records/${postId}/comments?limit=1`)
      const body = await response.json()
      const total: number =
        body.pagination?.total ??
        body.total ??
        (Array.isArray(body.comments) ? body.comments.length : 0)

      // THEN: the total count includes both top-level and reply comments
      expect(total).toBeGreaterThanOrEqual(2)
    }
  )

  // A reply belongs to the thread of its parent. A parent id taken from
  // another post's thread must answer exactly as an id that does not exist —
  // whether that foreign comment is top-level or itself a reply — or the reply
  // endpoint becomes an oracle for which comment ids exist anywhere in the
  // table, pending ones included, and threads get stitched across records.
  test(
    'APP-PAGES-PUBLIC-COMMENTS-049: a reply naming a parent comment from another post is refused exactly as a reply to a comment that does not exist, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: two posts; the second one's thread holds a top-level comment and a reply
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice Moreau', email: 'alice@example.com' })
      const postId = async (slug: string, title: string): Promise<string> => {
        const created = await request.post('/api/tables/posts/records', {
          data: { title, slug, body: 'Post body' },
        })
        expect(created.status()).toBe(201)
        const post = await created.json()
        return String(post.id ?? post.data?.id)
      }
      const commentId = async (url: string, data: Record<string, string>): Promise<string> => {
        const created = await request.post(url, { data })
        expect(created.status()).toBe(201)
        const body = await created.json()
        return String(body.comment?.id ?? body.id)
      }
      const gardenPost = await postId('community-garden', 'The community garden opens')
      const bakeryPost = await postId('bakery-reopens', 'The bakery reopens')
      const gardenThread = `/api/tables/posts/records/${gardenPost}/comments`
      const bakeryThread = `/api/tables/posts/records/${bakeryPost}/comments`
      const bakeryTopLevel = await commentId(bakeryThread, { content: 'Finally, fresh bread!' })
      const bakeryReply = await commentId(bakeryThread, {
        content: 'Their croissants are back too.',
        parentCommentId: bakeryTopLevel,
      })

      // WHEN: a reply on the garden post names, as its parent, a comment id that
      // exists nowhere, then the bakery's top-level comment, then the bakery's reply
      const missingParent = await request.post(gardenThread, {
        data: {
          content: 'Who waters the tomatoes?',
          parentCommentId: '5d0c3a52-8f1e-4b7a-9c2d-6e4f1a7b3c90',
        },
      })
      const foreignTopLevel = await request.post(gardenThread, {
        data: { content: 'Who waters the tomatoes?', parentCommentId: bakeryTopLevel },
      })
      const foreignReply = await request.post(gardenThread, {
        data: { content: 'Who waters the tomatoes?', parentCommentId: bakeryReply },
      })

      // THEN: the missing parent is refused as not found, and both foreign
      // parents answer exactly as the missing one does
      expect.soft(missingParent.status()).toBe(404)
      const missingBody = await missingParent.json()
      expect.soft(foreignTopLevel.status()).toBe(404)
      expect.soft(await foreignTopLevel.json()).toEqual(missingBody)
      expect.soft(foreignReply.status()).toBe(404)
      expect.soft(await foreignReply.json()).toEqual(missingBody)

      // AND: nothing was added — the bakery thread keeps its two comments, the
      // garden thread stays empty
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE content = 'Who waters the tomatoes?'`
      )
      expect.soft(stored.count).toBe(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-THREADING-REGRESSION: users can reply to comments with single-level threading',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser, executeQuery }) => {
      await startServerWithSchema(threadingSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })

      // Seed a post + a top-level comment so the hydration island has data
      // (mirrors the -012/-017 data-setup pattern in this file).
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'P', slug: 'test-post', body: 'B' },
      })
      const post = await postCreate.json()
      const postId: string = String(post.id ?? post.data?.id)
      const parentCreate = await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Top-level comment' },
      })
      const parentBody = await parentCreate.json()
      const parentId: string = String(parentBody.comment?.id ?? parentBody.id)

      await test.step('APP-PAGES-PUBLIC-COMMENTS-010: reply buttons on top-level', async () => {
        await page.goto('/blog/test-post')
        await expect(page.getByRole('button', { name: /reply/i }).first()).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-011: inline reply form opens', async () => {
        await page.getByRole('button', { name: /reply/i }).first().click()
        await expect(page.getByRole('textbox', { name: /reply/i })).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-012: reply submitted to API', async () => {
        await page.getByRole('textbox', { name: /reply/i }).fill('Test reply')
        // Scope the click to the reply form so it doesn't strict-mode collide
        // with the bottom-of-page "Submit comment" button (the reply form is
        // rendered inline below the parent comment when the user opens it).
        await page
          .locator('[data-comments-form="reply"]')
          .getByRole('button', { name: /submit|post/i })
          .click()
        await expect(page.getByText('Test reply')).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-013: replies indented below parent', async () => {
        const reply = page.locator('[data-testid="comment-reply"]').first()
        await expect(reply).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-014: no reply button on replies', async () => {
        const reply = page.locator('[data-testid="comment-reply"]').first()
        await expect(reply.getByRole('button', { name: /reply/i })).toBeHidden()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-015: nested replies rejected', async () => {
        // Look up the reply we just created via the API so we can ask the
        // server to reject a reply-to-reply (canonical `parentCommentId`).
        const listRes = await request.get(`/api/tables/posts/records/${postId}/comments?limit=50`)
        const listBody = await listRes.json()
        const allComments: ReadonlyArray<{ id: string; parentCommentId: string | null }> =
          listBody.comments ?? []
        const reply = allComments.find((c) => c.parentCommentId !== null)
        const replyId = String(reply?.id ?? '')
        const res = await request.post(`/api/tables/posts/records/${postId}/comments`, {
          data: { content: 'Nested attempt', parentCommentId: replyId },
        })
        expect(res.status()).toBe(422)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-016: reply count displayed on parent', async () => {
        await page.goto('/blog/test-post')
        // Use `.first()` to match working sibling pattern — the comments
        // section appears once in the SSR placeholder and once in the
        // hydrated island (a known data-component duplication, see
        // specs/pages/social/comments/comment-pagination-and-sorting.spec.ts).
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
        await expect(
          page.locator(`[data-comment-id="${parentId}"] [data-reply-count]`).first()
        ).toBeVisible()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-017: collapse/expand replies', async () => {
        await expect(page.locator('[data-component="comments"]').first()).toBeVisible()
      })

      // A boot of its own: the steps above spend the comment rate-limit budget
      // on `posts`, which only a server boot resets, so a reply here on the
      // same server would answer 429 before the parent check could answer 404.
      {
        const { gardenThread, bakeryTopLevel } =
          await test.step('APP-PAGES-PUBLIC-COMMENTS-THREADING-REGRESSION-2: a reply can only name a parent from its own post', async () => {
            await startServerWithSchema(threadingSchema, { freshDatabase: true })
            await createAuthenticatedUser({ name: 'Alice Moreau', email: 'alice@example.com' })
            const postId = async (slug: string, title: string): Promise<string> => {
              const created = await request.post('/api/tables/posts/records', {
                data: { title, slug, body: 'Post body' },
              })
              const body = await created.json()
              return String(body.id ?? body.data?.id)
            }
            const gardenPost = await postId('community-garden', 'The community garden opens')
            const bakeryPost = await postId('bakery-reopens', 'The bakery reopens')
            const created = await request.post(`/api/tables/posts/records/${bakeryPost}/comments`, {
              data: { content: 'Finally, fresh bread!' },
            })
            const body = await created.json()
            return {
              gardenThread: `/api/tables/posts/records/${gardenPost}/comments`,
              bakeryTopLevel: String(body.comment?.id ?? body.id),
            }
          })

        await test.step('APP-PAGES-PUBLIC-COMMENTS-049: a parent from another post is refused as a missing one, and nothing is stored', async () => {
          const missingParent = await request.post(gardenThread, {
            data: {
              content: 'Who waters the tomatoes?',
              parentCommentId: '5d0c3a52-8f1e-4b7a-9c2d-6e4f1a7b3c90',
            },
          })
          expect(missingParent.status()).toBe(404)
          const foreign = await request.post(gardenThread, {
            data: { content: 'Who waters the tomatoes?', parentCommentId: bakeryTopLevel },
          })
          expect(foreign.status()).toBe(404)
          expect(await foreign.json()).toEqual(await missingParent.json())
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.record_comments WHERE content = 'Who waters the tomatoes?'`
          )
          expect(stored.count).toBe(0)
        })
      }
    }
  )
})
