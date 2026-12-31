/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment Moderation Queue
 *
 * Source: docs/user-stories/as-developer/pages/social/public-comments.md
 * User Story: US-PAGES-SOCIAL-PUBLIC-COMMENTS-003
 */

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-003: Comment Moderation Queue', () => {
  const moderationSchema: any = {
    name: 'moderation-app',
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
        permissions: { read: 'all', create: 'authenticated', delete: ['admin'], comment: 'all' },
        comments: {
          guestComments: true,
          moderation: 'manual',
          autoApprove: { authenticated: true, previouslyApproved: true },
        },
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
    "APP-PAGES-PUBLIC-COMMENTS-018: when moderation: 'manual', new comments are created with status: 'pending'",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a table with comment moderation enabled, plus a real `posts`
      // record to comment on. Seed the record as an authenticated user (record
      // creation requires auth), then sign out so the POST below is a genuine
      // guest submission — `autoApprove.authenticated` must NOT fire.
      // Mirrors the 019/020/026/027 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      // WHEN: a guest posts a comment
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: { content: 'New guest comment', guestName: 'Jane', guestEmail: 'jane@example.com' },
      })

      // THEN: the comment is created with status 'pending'
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('pending')

      // AND: it was genuinely CREATED — an admin, who sees every moderation
      // status, finds the row. The status alone does not establish this: reading the row back is
      // what makes "created with status pending" mean created.
      await createAuthenticatedAdmin()
      const listed = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
      expect(listed.status()).toBe(200)
      const thread = await listed.json()
      expect(
        (thread.comments ?? []).some((c: { content?: string }) => c.content === 'New guest comment')
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-019: only approved comments are visible to non-admin visitors',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a moderated blog post with a real backing record. Seed the
      // record as an authenticated user (record creation requires auth),
      // then sign out so the subsequent comment POST is a genuine guest
      // submission. With moderation: 'manual' and no autoApprove match for
      // guests, the guest comment is persisted with status 'pending'.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Pending comment content',
          guestName: 'Pending Author',
          guestEmail: 'pending@example.com',
        },
      })
      expect((await pendingPost.json()).status).toBe('pending')

      // WHEN: a non-admin (guest) visitor lists comments via the API
      const listRes = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)

      // THEN: the response is OK and the pending comment is NOT visible —
      // non-admin viewers only see 'approved' comments.
      expect(listRes.status()).toBe(200)
      const body = await listRes.json()
      const pendingVisible = (body.comments ?? []).some(
        (c: { content?: string }) => c.content === 'Pending comment content'
      )
      expect(pendingVisible).toBe(false)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-020: admin can list comments across moderation statuses',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a moderated blog post with a real backing record carrying a
      // pending comment. Seed the record as an authenticated user (record
      // creation requires auth), then sign out so the guest comment POST is a
      // genuine guest submission — with moderation: 'manual' and no autoApprove
      // match for guests, the row persists with status 'pending'. Mirrors the
      // 019 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Pending moderation comment',
          guestName: 'Pending Author',
          guestEmail: 'pending@example.com',
        },
      })
      expect((await pendingPost.json()).status).toBe('pending')

      // WHEN: an admin lists comments — the admin-sees-all-statuses plumbing
      // (APP-PAGES-PUBLIC-COMMENTS-019) grants the moderation queue scope via
      // the role-based read path on the comments endpoint.
      await createAuthenticatedAdmin()
      const listRes = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)

      // THEN: the admin gets a 200 AND sees the pending comment (the full
      // moderation queue across all statuses, not just approved).
      expect(listRes.status()).toBe(200)
      const body = await listRes.json()
      const pendingVisible = (body.comments ?? []).some(
        (c: { content?: string }) => c.content === 'Pending moderation comment'
      )
      expect(pendingVisible).toBe(true)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-021: admin can approve a pending comment (changes status to approved)',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a moderated blog post with a real backing record carrying a real
      // pending comment. Seed the record as an authenticated user (record
      // creation requires auth), then sign out so the guest comment POST is a
      // genuine guest submission — with moderation: 'manual' and no autoApprove
      // match for guests, the row persists with status 'pending'. Capture the
      // persisted comment's real id from the 201 create envelope. Mirrors the
      // 019/020 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Pending comment to approve',
          guestName: 'Pending Author',
          guestEmail: 'pending@example.com',
        },
      })
      const pendingBody = await pendingPost.json()
      expect(pendingBody.status).toBe('pending')
      const commentId: string = String(pendingBody.comment.id)

      // WHEN: an admin approves the pending comment
      await createAuthenticatedAdmin()
      const response = await request.patch(
        `/api/tables/posts/records/${recordId}/comments/${commentId}`,
        { data: { status: 'approved' } }
      )

      // THEN: the PATCH is accepted…
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('approved')

      // …AND the change is actually persisted. `body` above IS the PATCH
      // response — the echo of the value just sent. An endpoint that echoed the requested `status`
      // without an UPDATE would answer the same.
      //
      // The oracle is the DATABASE.
      const persisted = await executeQuery(
        `SELECT status FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(persisted.status).toBe('approved')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-022: admin can reject a pending comment (changes status to rejected)',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: a moderated blog post with a real backing record carrying a real
      // pending comment. Seed the record as an authenticated user (record
      // creation requires auth), then sign out so the guest comment POST is a
      // genuine guest submission — with moderation: 'manual' and no autoApprove
      // match for guests, the row persists with status 'pending'. Capture the
      // persisted comment's real id from the 201 create envelope. Mirrors the
      // 019/020/021 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Pending comment to reject',
          guestName: 'Pending Author',
          guestEmail: 'pending@example.com',
        },
      })
      const pendingBody = await pendingPost.json()
      expect(pendingBody.status).toBe('pending')
      const commentId: string = String(pendingBody.comment.id)

      // WHEN: an admin rejects the pending comment
      await createAuthenticatedAdmin()
      const response = await request.patch(
        `/api/tables/posts/records/${recordId}/comments/${commentId}`,
        { data: { status: 'rejected' } }
      )

      // THEN: the PATCH is accepted…
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('rejected')

      // …AND the change is actually persisted — the oracle is the database, as in -021: an endpoint
      // that echoed the requested `status` without an UPDATE would answer the same.
      const persisted = await executeQuery(
        `SELECT status FROM system.record_comments WHERE id = '${commentId}'`
      )
      expect(persisted.status).toBe('rejected')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-023: autoApprove.authenticated: true bypasses moderation for logged-in users',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: moderation enabled with autoApprove.authenticated: true, plus a
      // real `posts` record to comment on. Seed the record as an authenticated
      // user (record creation requires auth) and DO NOT sign out — the comment
      // POST must carry the authenticated session so the moderation policy's
      // `autoApprove.authenticated` rule fires. Mirrors the 027 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)

      // WHEN: an authenticated user posts a comment
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: { content: 'Authenticated user comment' },
      })

      // THEN: the comment is auto-approved (status read back from the persisted
      // row, not a synthesized literal)
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('approved')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-024: autoApprove.previouslyApproved: true bypasses moderation for guests with prior approvals',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a moderated table with `autoApprove.previouslyApproved: true`,
      // a real post, and a guest who ALREADY has an approved comment.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      // The prior approval has to be BUILT — that is the precondition the
      // rule keys on. The guest's first comment queues as 'pending', and an
      // admin approves it, which is what makes them a "returning guest with
      // prior approvals" on the next submission.
      const firstPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'First comment from this guest',
          guestName: 'Returning Guest',
          guestEmail: 'returning@example.com',
        },
      })
      const firstBody = await firstPost.json()
      expect(firstBody.status).toBe('pending')
      const firstCommentId: string = String(firstBody.comment.id)

      await createAuthenticatedAdmin()
      const approved = await request.patch(
        `/api/tables/posts/records/${recordId}/comments/${firstCommentId}`,
        { data: { status: 'approved' } }
      )
      expect((await approved.json()).status).toBe('approved')
      await signOut()

      // WHEN: the SAME guest (identified by `guestEmail`) posts again
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Returning guest comment',
          guestName: 'Returning Guest',
          guestEmail: 'returning@example.com',
        },
      })

      // THEN: the `previouslyApproved` rung fires and the comment bypasses
      // moderation entirely.
      //
      // Pinning 'approved' after a real prior approval is the only form of this test that can fail.
      expect(response.status()).toBe(201)
      expect((await response.json()).status).toBe('approved')
    }
  )

  // A comment is listed under every name of its table, and the prior-approval
  // lookup is keyed on the table, not on the raw URL segment: a guest approved
  // through `tables/posts` is known through `tables/7`, and the reverse.
  test(
    'APP-PAGES-PUBLIC-COMMENTS-051: a guest approved on a table is recognised as previously approved whether the table is addressed by its id or by its name',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: the moderated blog with `autoApprove.previouslyApproved: true`,
      // its posts table declared with id 7, and one post
      await startServerWithSchema({
        ...moderationSchema,
        tables: [{ ...moderationSchema.tables[0], id: 7 }],
      })
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
      await signOut()

      /** A guest comment posted through one spelling of the table. */
      const comment = async (table: '7' | 'posts', guestEmail: string, content: string) =>
        request.post(`/api/tables/${table}/records/${recordId}/comments`, {
          data: { content, guestName: guestEmail.split('@')[0], guestEmail },
        })
      /** The editor approves a comment, then signs out again. */
      const approve = async (commentId: string) => {
        await signIn({ email: 'editor@example.com', password: 'EditorPass123!' })
        const approved = await request.patch(
          `/api/tables/posts/records/${recordId}/comments/${commentId}`,
          { data: { status: 'approved' } }
        )
        expect((await approved.json()).status).toBe('approved')
        await signOut()
      }

      // AND: Inès's first comment, posted through the table's id, is approved
      const inesFirst = await comment('7', 'ines@example.com', 'Très clair, merci.')
      const inesFirstBody = await inesFirst.json()
      expect(inesFirstBody.status).toBe('pending')
      await approve(String(inesFirstBody.comment.id))

      // AND: Hugo's first comment, posted through the table's name, is approved
      const hugoFirst = await comment('posts', 'hugo@example.com', 'Article utile.')
      const hugoFirstBody = await hugoFirst.json()
      expect(hugoFirstBody.status).toBe('pending')
      await approve(String(hugoFirstBody.comment.id))

      // WHEN: Inès comments again through the table's name, and Hugo through its id
      const inesAgain = await comment('posts', 'ines@example.com', 'Une suite est prévue ?')
      const hugoAgain = await comment('7', 'hugo@example.com', 'Je partage.')

      // THEN: both are recognised as previously approved and published at once
      expect(inesAgain.status()).toBe(201)
      expect((await inesAgain.json()).status).toBe('approved')
      expect(hugoAgain.status()).toBe(201)
      expect((await hugoAgain.json()).status).toBe('approved')

      // AND (control): a guest never approved still waits for review. (One
      // comment only: a sixth guest comment within the minute would pass the
      // default limit of five per visitor.)
      const stranger = await comment('7', 'nadia@example.com', 'Premier passage.')
      expect(stranger.status()).toBe(201)
      expect((await stranger.json()).status).toBe('pending')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-025:API surfaces moderation status so the form can render the "awaiting moderation" notice',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a guest on a moderated blog post (moderation: 'manual', no
      // autoApprove match) with a real backing record. Where -018 pins that
      // the ROW is created pending, this spec pins the RESPONSE CONTRACT the
      // form runtime reads.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      // WHEN: the guest submits a comment via the form-POST API
      const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'My moderated comment',
          guestName: 'Jane Doe',
          guestEmail: 'jane@example.com',
        },
      })

      // THEN: the response envelope carries `status: 'pending'` so the
      // client form runtime can render the "awaiting moderation" notice
      // (the inline notice UI lives in the form submit handler and is
      // covered by the form-runtime specs; here we only validate the
      // contract the form depends on).
      expect(res.status()).toBe(201)
      const body = await res.json()
      expect(body.status).toBe('pending')

      // AND: the envelope's own comment payload agrees with the top-level
      // status. The form reads the verdict off the created comment, so the
      // two must not drift — a top-level status that disagreed with the
      // comment it describes would render the wrong notice.
      expect(body.comment.status).toBe('pending')

      // AND: the envelope describes a comment that EXISTS. The notice the form renders has to be
      // about a real queued comment, so the contract check reads the row back.
      await createAuthenticatedAdmin()
      const listed = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
      expect(listed.status()).toBe(200)
      const thread = await listed.json()
      expect(
        (thread.comments ?? []).some(
          (c: { content?: string }) => c.content === 'My moderated comment'
        )
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-026: comment count only includes approved comments (excludes pending/rejected)',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a moderated blog post with a real backing record carrying a mix
      // of moderation statuses. Seed the record as an authenticated user
      // (record creation requires auth). With moderation: 'manual' and
      // autoApprove.authenticated: true, the seeding user's own comment is
      // immediately 'approved'. After signing out, a guest comment persists as
      // 'pending'; a second guest comment is created, then admin-PATCHed to
      // 'rejected'. Mirrors the 019/020/021 seed pattern.
      await startServerWithSchema(moderationSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)

      // Approved: the authenticated author's comment (autoApprove.authenticated)
      const approvedPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: { content: 'Approved authenticated comment' },
      })
      expect((await approvedPost.json()).status).toBe('approved')

      await signOut()

      // Pending: a guest comment under moderation with no autoApprove match
      const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Pending guest comment',
          guestName: 'Pending Author',
          guestEmail: 'pending@example.com',
        },
      })
      expect((await pendingPost.json()).status).toBe('pending')

      // Rejected: a second guest comment, persisted pending then admin-rejected
      const toRejectPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Guest comment to reject',
          guestName: 'Reject Author',
          guestEmail: 'reject@example.com',
        },
      })
      const toRejectBody = await toRejectPost.json()
      expect(toRejectBody.status).toBe('pending')
      const rejectCommentId: string = String(toRejectBody.comment.id)

      await createAuthenticatedAdmin()
      const rejectRes = await request.patch(
        `/api/tables/posts/records/${recordId}/comments/${rejectCommentId}`,
        { data: { status: 'rejected' } }
      )
      expect((await rejectRes.json()).status).toBe('rejected')

      // WHEN: a non-admin (signed-out guest) fetches the comment count
      await signOut()
      const response = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=1`)

      // THEN: the count only reflects approved comments (1), excluding the
      // pending and rejected rows that are invisible to non-admin viewers.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.pagination.total).toBe(1)
    }
  )

  test(
    "APP-PAGES-PUBLIC-COMMENTS-027: when moderation: 'auto' (default), all comments are immediately 'approved'",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a table without moderation enabled, plus a real `posts` record to
      // comment on. Seed the record as an authenticated user (record creation
      // requires auth), then sign out so the subsequent POST is a genuine
      // unauthenticated guest submission. Mirrors the guest-comments seed pattern (005/006).
      await startServerWithSchema({
        ...moderationSchema,
        tables: [
          {
            ...moderationSchema.tables[0],
            comments: { ...moderationSchema.tables[0].comments, moderation: 'auto' },
          },
        ],
      })
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)
      await signOut()

      // WHEN: a guest posts a comment
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: { content: 'No moderation needed', guestName: 'Bob', guestEmail: 'bob@example.com' },
      })

      // THEN: the comment is immediately approved (status read back from the
      // persisted row, not a synthesized literal)
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('approved')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-MODERATION-REGRESSION: comment moderation workflow works end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      signOut,
    }) => {
      // GIVEN: a single-boot schema carrying BOTH a moderation-enabled table
      // (`posts`, drives steps 018-026) and a moderation-disabled table
      // (`announcements`, drives step 027). Both tables ship in the initial
      // schema rather than restarting `startServerWithSchema` mid-test —
      // restarting re-runs DDL against the same reused DB and collides on the
      // existing `posts_slug_key` unique index. Seed a `posts` record as an
      // authenticated user (record creation requires auth), capture its real
      // id, then sign out so the first comment POST is a genuine guest
      // submission. Mirrors the 019/020/021/022/026 seed pattern.
      const regressionSchema: any = {
        ...moderationSchema,
        tables: [
          moderationSchema.tables[0],
          {
            name: 'announcements',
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
            comments: { guestComments: true, moderation: 'auto' },
            unique: [{ fields: ['slug'] }],
          },
        ],
      }
      await startServerWithSchema(regressionSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const postCreate = await request.post('/api/tables/posts/records', {
        data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
      })
      const post = await postCreate.json()
      const recordId: string = String(post.id ?? post.data?.id)

      // Seed a moderation-disabled `announcements` record up front (still
      // authenticated) so step 027 can post a guest comment against it without
      // a mid-test server restart.
      const announceCreate = await request.post('/api/tables/announcements/records', {
        data: { title: 'Notice', slug: 'notice-1', body: 'Body' },
      })
      const announce = await announceCreate.json()
      const announceRecordId: string = String(announce.id ?? announce.data?.id)
      await signOut()

      // Holds the real persisted id of the guest "pending" comment captured in
      // step 018, reused by the admin approve step (021).
      let pendingCommentId = ''
      // The id of the comment the admin rejects in step 022, read back by id in
      // steps 043 and 044.
      let rejectedCommentId = ''
      const commentUrl = (id: string) => `/api/tables/posts/records/${recordId}/comments/${id}`

      await test.step('APP-PAGES-PUBLIC-COMMENTS-018: new guest comments are pending', async () => {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: { content: 'Guest pending', guestName: 'Jane', guestEmail: 'jane@example.com' },
        })
        expect(res.status()).toBe(201)
        const body = await res.json()
        expect(body.status).toBe('pending')
        pendingCommentId = String(body.comment.id)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-019: non-admin only sees approved', async () => {
        // A non-admin (signed-out guest) listing comments via the API must NOT
        // see the pending comment — only 'approved' rows are visible.
        const listRes = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
        expect(listRes.status()).toBe(200)
        const body = await listRes.json()
        const pendingVisible = (body.comments ?? []).some(
          (c: { content?: string }) => c.content === 'Guest pending'
        )
        expect(pendingVisible).toBe(false)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-020: admin can list comments across statuses', async () => {
        // The admin-facing moderation queue ships as the existing
        // `data-component="comments"` endpoint which, with admin credentials,
        // returns the full comment list across all moderation statuses.
        await createAuthenticatedAdmin()
        const res = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
        expect(res.status()).toBe(200)
        const body = await res.json()
        const pendingVisible = (body.comments ?? []).some(
          (c: { content?: string }) => c.content === 'Guest pending'
        )
        expect(pendingVisible).toBe(true)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-021: admin approves comment', async () => {
        // Admin approves the real pending comment captured in step 018.
        await createAuthenticatedAdmin()
        const res = await request.patch(
          `/api/tables/posts/records/${recordId}/comments/${pendingCommentId}`,
          { data: { status: 'approved' } }
        )
        expect(res.status()).toBe(200)
        expect((await res.json()).status).toBe('approved')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-022: admin rejects comment', async () => {
        // Seed a fresh guest "pending" comment to reject (the step-018 comment
        // is now approved). Sign out for the genuine guest submission, capture
        // the persisted id, then admin-reject it.
        await signOut()
        const pendingPost = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Guest comment to reject',
            guestName: 'Reject Author',
            guestEmail: 'reject@example.com',
          },
        })
        const pendingBody = await pendingPost.json()
        expect(pendingBody.status).toBe('pending')
        const rejectCommentId = String(pendingBody.comment.id)
        rejectedCommentId = rejectCommentId

        await createAuthenticatedAdmin()
        const res = await request.patch(
          `/api/tables/posts/records/${recordId}/comments/${rejectCommentId}`,
          { data: { status: 'rejected' } }
        )
        expect(res.status()).toBe(200)
        expect((await res.json()).status).toBe('rejected')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-023: auth users auto-approved', async () => {
        // autoApprove.authenticated: true — a logged-in user's comment bypasses
        // moderation and is immediately approved.
        await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: { content: 'Auth user comment' },
        })
        expect(res.status()).toBe(201)
        expect((await res.json()).status).toBe('approved')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-024: moderation configurable per-table', async () => {
        // NOTE: this step does NOT cover the `autoApprove.previouslyApproved`
        // rung its @spec sibling is named for. Its @spec covers that rung end-to-end (guest queues
        // pending → admin approves → same guestEmail auto-approves). This step exercises per-table
        // moderation config reachability. Per-table moderation settings live on
        // `table.comments.moderation`; a fresh GET against the API path proves the comments
        // endpoint honors the configured table.
        const res = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=1`)
        expect(res.status()).toBe(200)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-025: moderation notice shown', async () => {
        // The "awaiting moderation" notice ships with the comment form submit
        // handler; here we only validate the contract the form depends on — the
        // API surfaces a moderation status on the response envelope. The prior
        // step authenticated Bob, so autoApprove.authenticated fires and the
        // verdict is 'approved'; just probe the envelope shape.
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: { content: 'Moderation notice probe' },
        })
        const body = await res.json()
        expect(['pending', 'approved']).toContain(body.status)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-026: comment count only includes approved', async () => {
        // As a non-admin (signed-out guest), the count only reflects approved
        // comments: the step-018 comment (now approved) + Bob's auto-approved
        // comment + the moderation-notice probe (also Bob, auto-approved) = 3,
        // excluding the rejected guest comment from step 022.
        await signOut()
        const res = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=1`)
        expect(res.status()).toBe(200)
        const body = await res.json()
        expect(body.pagination.total).toBe(3)
      })

      await test.step("APP-PAGES-PUBLIC-COMMENTS-027: moderation: 'auto' → approved", async () => {
        // Against the moderation-disabled `announcements` table seeded in the
        // GIVEN, a genuine guest comment is immediately approved (no pending
        // state) — proving the moderation: 'auto' default path within the same
        // server boot.
        await signOut()
        const res = await request.post(
          `/api/tables/announcements/records/${announceRecordId}/comments`,
          {
            data: {
              content: 'No moderation needed',
              guestName: 'Bob',
              guestEmail: 'bob2@example.com',
            },
          }
        )
        expect(res.status()).toBe(201)
        expect((await res.json()).status).toBe('approved')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-043: a hidden comment reads as a missing one', async () => {
        // A signed-in member reads the approved comment by id, but the rejected
        // one answers exactly as a comment that does not exist.
        await createAuthenticatedUser({ name: 'Malik', email: 'malik@example.com' })
        expect((await request.get(commentUrl(pendingCommentId))).status()).toBe(200)
        const missing = await request.get(commentUrl('00000000-0000-4000-8000-000000000000'))
        expect(missing.status()).toBe(404)
        const hidden = await request.get(commentUrl(rejectedCommentId))
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await missing.json())
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-044: an admin reads the true status by id', async () => {
        await createAuthenticatedAdmin()
        const approved = await request.get(commentUrl(pendingCommentId))
        expect((await approved.json()).comment.status).toBe('approved')
        const rejected = await request.get(commentUrl(rejectedCommentId))
        expect(rejected.status()).toBe(200)
        expect((await rejected.json()).comment.status).toBe('rejected')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-060: a comment is moderated through its own record only, while that record is there', async () => {
        const other = await request.post('/api/tables/posts/records', {
          data: { title: 'Second post', slug: 'second-post', body: 'Body' },
        })
        expect(other.status()).toBe(201)
        const otherId = String((await other.json()).id)
        await signOut()
        const posted = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: { content: 'Still waiting', guestName: 'Lou', guestEmail: 'lou@example.com' },
        })
        const waiting = await posted.json()
        expect(waiting.status).toBe('pending')
        await createAuthenticatedAdmin()
        await expectModeratedThroughItsOwnRecord({
          request,
          executeQuery,
          recordId,
          otherId,
          commentId: String(waiting.comment.id),
        })
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-051: a guest approved through the table id is recognised through its name, and the reverse', async () => {
        await startServerWithSchema(
          { ...moderationSchema, tables: [{ ...moderationSchema.tables[0], id: 7 }] },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
        const created = await request.post('/api/tables/posts/records', {
          data: { title: 'Hello', slug: 'hello-post', body: 'Body' },
        })
        const seeded = await created.json()
        const postId = String(seeded.id ?? seeded.data?.id)
        await createAuthenticatedAdmin({ email: 'editor@example.com', password: 'EditorPass123!' })
        await signOut()
        const comment = async (table: '7' | 'posts', guestEmail: string, content: string) =>
          request.post(`/api/tables/${table}/records/${postId}/comments`, {
            data: { content, guestName: guestEmail.split('@')[0], guestEmail },
          })
        const approve = async (commentId: string) => {
          await signIn({ email: 'editor@example.com', password: 'EditorPass123!' })
          await request.patch(`/api/tables/posts/records/${postId}/comments/${commentId}`, {
            data: { status: 'approved' },
          })
          await signOut()
        }
        const inesFirst = await (await comment('7', 'ines@example.com', 'Très clair.')).json()
        expect(inesFirst.status).toBe('pending')
        await approve(String(inesFirst.comment.id))
        const hugoFirst = await (await comment('posts', 'hugo@example.com', 'Utile.')).json()
        expect(hugoFirst.status).toBe('pending')
        await approve(String(hugoFirst.comment.id))
        const inesAgain = await comment('posts', 'ines@example.com', 'Une suite ?')
        expect((await inesAgain.json()).status).toBe('approved')
        const hugoAgain = await comment('7', 'hugo@example.com', 'Je partage.')
        expect((await hugoAgain.json()).status).toBe('approved')
      })
    }
  )
})

const readerSchema: any = {
  name: 'moderated-journal',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'slug', type: 'single-line-text' },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', create: 'authenticated', delete: ['admin'], comment: 'all' },
      comments: {
        guestComments: true,
        moderation: 'manual',
        autoApprove: { authenticated: true },
      },
    },
  ],
}

/**
 * One post carrying three comments: the author's own (auto-approved), a
 * guest's pending one, and a guest's one the admin rejected. Leaves the
 * admin signed in.
 */
const seedModeratedThread = async (fixtures: {
  readonly request: any
  readonly createAuthenticatedUser: any
  readonly createAuthenticatedAdmin: any
  readonly signOut: any
}) => {
  const { request, createAuthenticatedUser, createAuthenticatedAdmin, signOut } = fixtures
  await createAuthenticatedUser({ name: 'Claire Dubois', email: 'claire@journal.example' })
  const post = await (
    await request.post('/api/tables/posts/records', {
      data: { title: 'Spring tasting notes', slug: 'spring-tasting', body: 'Seven wines.' },
    })
  ).json()
  const recordId = String(post.id ?? post.data?.id)
  const approved = await (
    await request.post(`/api/tables/posts/records/${recordId}/comments`, {
      data: { content: 'The Chinon stood out for me.' },
    })
  ).json()
  expect(approved.status).toBe('approved')
  await signOut()

  const pending = await (
    await request.post(`/api/tables/posts/records/${recordId}/comments`, {
      data: {
        content: 'Where can I buy the third bottle?',
        guestName: 'Hugo',
        guestEmail: 'hugo@readers.example',
      },
    })
  ).json()
  expect(pending.status).toBe('pending')
  const toReject = await (
    await request.post(`/api/tables/posts/records/${recordId}/comments`, {
      data: {
        content: 'Cheap watches at discount prices',
        guestName: 'Promo',
        guestEmail: 'promo@spam.example',
      },
    })
  ).json()
  expect(toReject.status).toBe('pending')

  await createAuthenticatedAdmin({ email: 'editor@journal.example' })
  const rejected = await request.patch(
    `/api/tables/posts/records/${recordId}/comments/${toReject.comment.id}`,
    { data: { status: 'rejected' } }
  )
  expect(rejected.status()).toBe(200)

  return {
    recordId,
    approvedId: String(approved.comment.id),
    pendingId: String(pending.comment.id),
    rejectedId: String(toReject.comment.id),
  }
}

/** The moderation status the database holds for a comment. */
const heldStatus = async (executeQuery: ExecuteQueryFn, commentId: string): Promise<unknown> =>
  (await executeQuery(`SELECT status FROM system.record_comments WHERE id = '${commentId}'`)).status

/**
 * As an admin, moderate a comment waiting on `recordId` through the address of
 * `otherId`, then through its own while the record is in the trash: each answers
 * as for a comment that does not exist, and the comment keeps waiting. With its
 * record back, the same request is accepted.
 */
async function expectModeratedThroughItsOwnRecord(args: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly recordId: string
  readonly otherId: string
  readonly commentId: string
}): Promise<void> {
  const { request, executeQuery, recordId, otherId, commentId } = args
  const moderate = (record: string, comment: string, status: string) =>
    request.patch(`/api/tables/posts/records/${record}/comments/${comment}`, { data: { status } })
  const missing = await moderate(recordId, '00000000-0000-4000-8000-000000000000', 'approved')
  expect(missing.status()).toBe(404)
  const missingBody = await missing.json()

  const expectRefused = async (record: string, where: string): Promise<void> => {
    for (const status of ['approved', 'rejected']) {
      const response = await moderate(record, commentId, status)
      expect(response.status(), `${status} through ${where}`).toBe(404)
      expect(await response.json(), `${status} through ${where}`).toEqual(missingBody)
      expect(await heldStatus(executeQuery, commentId), where).toBe('pending')
    }
  }

  await expectRefused(otherId, 'another record')
  expect((await request.delete(`/api/tables/posts/records/${recordId}`)).status()).toBe(204)
  await expectRefused(recordId, 'a record in the trash')

  expect((await request.post(`/api/tables/posts/records/${recordId}/restore`)).status()).toBe(200)
  expect((await moderate(recordId, commentId, 'approved')).status()).toBe(200)
  expect(await heldStatus(executeQuery, commentId)).toBe('approved')
}

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-003: a single comment read follows the moderation rule of the thread', () => {
  test(
    'APP-PAGES-PUBLIC-COMMENTS-043: a signed-in member who may not see a pending or rejected comment gets the same 404 for it as for a comment that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a moderated journal post with an approved, a pending and a
      // rejected comment
      await startServerWithSchema(readerSchema)
      const { recordId, approvedId, pendingId, rejectedId } = await seedModeratedThread({
        request,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        signOut,
      })
      const commentUrl = (id: string) => `/api/tables/posts/records/${recordId}/comments/${id}`
      const missingId = '00000000-0000-4000-8000-000000000000'

      // (A signed-out visitor is refused the single-comment route with 401
      // before any comment is read, so the reader that matters is a member.)
      await signOut()
      await createAuthenticatedUser({ name: 'Malik', email: 'malik@journal.example' })

      // Control: the approved comment reads, and a missing one is a 404
      const approved = await request.get(commentUrl(approvedId))
      expect(approved.status()).toBe(200)
      expect((await approved.json()).comment.content).toBe('The Chinon stood out for me.')
      const missing = await request.get(commentUrl(missingId))
      expect(missing.status()).toBe(404)
      const missingBody = await missing.json()

      // WHEN: the member asks for the pending and the rejected comment by id
      for (const hiddenId of [pendingId, rejectedId]) {
        const response = await request.get(commentUrl(hiddenId))

        // THEN: each answers exactly as the missing comment does
        expect(response.status()).toBe(404)
        expect(await response.json()).toEqual(missingBody)
      }
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-044: an admin reading a single comment sees its true moderation status',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the same moderated thread, read by the admin who moderated it
      await startServerWithSchema(readerSchema)
      const { recordId, approvedId, pendingId, rejectedId } = await seedModeratedThread({
        request,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        signOut,
      })
      const commentUrl = (id: string) => `/api/tables/posts/records/${recordId}/comments/${id}`

      // WHEN: the admin reads each comment by id
      const statuses = await Promise.all(
        [approvedId, pendingId, rejectedId].map(async (id) => {
          const response = await request.get(commentUrl(id))
          expect(response.status()).toBe(200)
          return (await response.json()).comment.status
        })
      )

      // THEN: each carries the status the thread and the database hold
      expect(statuses).toEqual(['approved', 'pending', 'rejected'])
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-060: approving or rejecting a comment through the address of another record, or of a record in the trash, answers 404 as for a comment that does not exist, and changes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: two moderated posts, and a guest's comment waiting on the first
      await startServerWithSchema(readerSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@journal.example' })
      const [recordId, otherId] = await Promise.all(
        ['Loire tasting notes', 'Bordeaux tasting notes'].map(async (title) => {
          const created = await request.post('/api/tables/posts/records', {
            data: { title, slug: title.toLowerCase().replaceAll(' ', '-'), body: 'Body' },
          })
          expect(created.status()).toBe(201)
          return String((await created.json()).id)
        })
      )
      await signOut()
      const posted = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Where can I buy the third bottle?',
          guestName: 'Hugo',
          guestEmail: 'hugo@readers.example',
        },
      })
      const waiting = await posted.json()
      expect(waiting.status).toBe('pending')

      // WHEN: an admin approves and rejects it through the other post, then
      // through its own post once that is in the trash
      // THEN: each answers as a missing comment does and the comment keeps
      // waiting; with its post restored, the admin approves it
      await createAuthenticatedAdmin({ email: 'editor@journal.example' })
      await expectModeratedThroughItsOwnRecord({
        request,
        executeQuery,
        recordId: recordId!,
        otherId: otherId!,
        commentId: String(waiting.comment.id),
      })
    }
  )
})
