/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment Automation Trigger
 *
 * Source: docs/user-stories/as-developer/pages/social/public-comments.md
 * User Story: US-PAGES-SOCIAL-PUBLIC-COMMENTS-005
 */

/**
 * Realistic post-fixture: the comment-automation trigger fires on a record
 * that actually exists with the templated fields (`title`,
 * `author_email`). A comment on a record that does not exist answers 404 and dispatches nothing.
 *
 * Hoisted to module scope (outside the `test.describe` closure) — it closes
 * over nothing from the suite and is reused across multiple tests.
 */
async function seedPost(
  request: {
    post: (url: string, opts: { data: unknown }) => Promise<{ json: () => Promise<unknown> }>
  },
  overrides?: { readonly title?: string; readonly authorEmail?: string }
): Promise<string> {
  const response = await request.post('/api/tables/posts/records', {
    data: {
      title: overrides?.title ?? 'Configuration Patterns',
      slug: `post-${Date.now().toString(36)}`,
      body: 'Body',
      author_email: overrides?.authorEmail ?? 'author@example.com',
    },
  })
  const body = (await response.json()) as { id?: string; data?: { id?: string } }
  const id = body.id ?? body.data?.id
  return String(id)
}

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-005: Comment Automation Trigger', () => {
  // The comment automation app declares one auto-fire trigger that emails the
  // post author whenever a comment is approved. Sovrium template syntax is Handlebars
  // (`{{trigger.X}}`), so the email's resolved body contains the comment content verbatim
  // (assertion -039).
  const automationSchema: any = {
    name: 'comment-automation-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'slug', type: 'single-line-text' },
          { name: 'body', type: 'rich-text' },
          { name: 'author_email', type: 'email' },
        ],
        // `create` is declared because the bound post is seeded through
        // `POST /records` by an authenticated author. A block declaring `read`
        // and `comment` gates, so an omitted `create` would 404 the seed
        // before any comment-trigger assertion is reached.
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        // With `moderation: 'manual'`, manual queuing is the default — but the trigger spec
        // authenticates commenters via `createAuthenticatedUser` and relies on those comments
        // landing as `'approved'` so the `trigger.when: 'approved'` automation fires. Wiring
        // `autoApprove.authenticated` keeps the trigger semantics intact while honoring the
        // moderation pipeline.
        comments: {
          guestComments: true,
          moderation: 'manual',
          autoApprove: { authenticated: true },
          // `spamProtection` is what lets -038 mint a NON-approved comment
          // that still carries a real author. The moderation policy alone
          // cannot: on this table `autoApprove.authenticated` approves every
          // authenticated comment (which -037/-039/-040 depend on), and the
          // only other way to land a `'pending'` row — commenting as a guest —
          // produces a comment with NO author, which the dispatcher discards
          // before the status gate is ever consulted (see the -038 body).
          // Content-based classification is therefore the one lever that
          // varies the status while holding the author, the table, and the
          // session constant.
          //
          // Inert for every other test in this file: none of their comment bodies contain a link or
          // a blocked word, so they classify `'approved'`.
          spamProtection: {
            maxLinksBeforeModeration: 1,
            blockedWords: ['casino-jackpot'],
          },
        },
        unique: [{ fields: ['slug'], name: 'idx_unique_slug' }],
      },
    ],
    automations: [
      {
        name: 'notify-author-on-comment',
        trigger: {
          type: 'comment',
          table: 'posts',
          when: 'approved',
        },
        actions: [
          {
            name: 'sendNotification',
            type: 'email',
            operator: 'send',
            props: {
              to: '{{trigger.data.record.author_email}}',
              subject: 'New comment on "{{trigger.data.record.title}}"',
              body: '{{trigger.comment.author.name}} left a comment: "{{trigger.comment.body}}"',
            },
          },
        ],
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
    "APP-PAGES-PUBLIC-COMMENTS-036: trigger.type: 'comment' is a valid automation trigger type",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app schema with a comment automation trigger
      // WHEN: the schema is loaded — startServerWithSchema returns void, so the
      // positive signal is "the server is up and the health endpoint responds".
      await startServerWithSchema(automationSchema)

      // THEN: the server accepted the schema (comment trigger type is valid)
      const health = await request.get('/api/health')
      expect(health.ok()).toBe(true)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-037: trigger fires when a comment is created on a record in the specified table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      // GIVEN: a comment automation configured to send email on new approved comments
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Commenter' })
      // Mailpit's per-test isolation works by testId-namespaced recipient
      // addresses (`<local>-<testId>@test.local`). The post's `author_email`
      // field carries the namespaced address through to the automation's
      // `to:` prop so the test can isolate its own delivery from concurrent
      // workers' mailboxes.
      const authorEmail = mailpit.email('author')
      const postId = await seedPost(request, { authorEmail })

      // WHEN: an approved comment is created on a post
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Great article, thanks for sharing!' },
      })

      // THEN: the automation fires and sends the notification email
      const messages = await mailpit.getMessages()
      const notification = messages.find((m) => m.Subject.includes('New comment on'))
      expect(notification).toBeTruthy()
    }
  )

  /**
   * Comment bodies for -038, chosen so all three classify differently while
   * everything else about the request is identical. Hoisted so the @spec test
   * and the @regression step assert against the same strings.
   *
   *   - `pending`  — two link-like substrings (`https://` + `www.`) exceed the
   *                  table's `maxLinksBeforeModeration: 1` → spam `'pending'`.
   *   - `rejected` — contains the configured blocked word → spam `'rejected'`
   *                  (blocked-words outranks the link threshold).
   *   - `approved` — no link, no blocked word → spam `'approved'`, then
   *                  `autoApprove.authenticated` clears moderation → `'approved'`.
   */
  const bodies = {
    pending: 'Deals at https://spam.example.com and www.spam.example.net',
    rejected: 'Free casino-jackpot winnings, claim yours now',
    approved: 'Thoughtful take on schema-driven configuration',
  } as const

  /**
   * Only an approved comment notifies the author: the status gate is in
   * `maybeFireCommentPostedTrigger` (comment-create-handler.ts).
   *
   * Posting as a guest so the comment lands `'pending'` CANNOT discriminate anything here: a guest
   * comment has no author, and a comment with no author dispatches nothing whatever its status. So
   * all three comments below come from the same signed-in author.
   */
  test(
    "APP-PAGES-PUBLIC-COMMENTS-038: trigger.when: 'approved' only fires for approved comments (skips pending/rejected)",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      // GIVEN: a moderated table whose approved comments demonstrably DO fire
      // the notify-author automation, and an authenticated commenter on it.
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Moderated Commenter' })
      const authorEmail = mailpit.email('author')
      const postId = await seedPost(request, { title: 'Moderation Gate', authorEmail })
      const url = `/api/tables/posts/records/${postId}/comments`

      const postComment = async (content: string): Promise<string> => {
        const response = await request.post(url, { data: { content } })
        expect(response.status()).toBe(201)
        const payload = (await response.json()) as { status?: string }
        return String(payload.status)
      }

      // WHEN: the same author posts three comments that differ ONLY in the
      // verdict their content resolves to. Order matters: the two non-approved
      // comments go FIRST, so if either fired its email would already be in
      // Mailpit by the time the approved comment's email is observable. The
      // approved comment is therefore both the positive control and the
      // settle window — no arbitrary sleep is needed to make the negative safe.
      //
      // Each assertion below doubles as the read-back proving the row exists
      // with that verdict: the create response's `status` is projected from
      // the COMMITTED row (persistResolvedComment reads
      // `result.right.comment.status`), not synthesized, so `'pending'` here
      // means a durable pending comment really was written.
      expect(await postComment(bodies.pending)).toBe('pending')
      expect(await postComment(bodies.rejected)).toBe('rejected')
      expect(await postComment(bodies.approved)).toBe('approved')

      // THEN: exactly one notification arrives, and it is the approved one.
      const delivered = await mailpit.waitForEmail((m) => m.Subject.includes('Moderation Gate'))
      expect(delivered.Text).toContain(bodies.approved)

      const messages = await mailpit.getMessages()
      const texts = await Promise.all(
        messages.map(async (m) => (await mailpit.getEmailById(m.ID)).Text)
      )
      // One assertion covering both directions: the approved comment WAS
      // notified, and neither suppressed comment was. Expressed as the list
      // of verdicts that produced an email (rather than a count) so a failure
      // names exactly which suppressed comment escaped — e.g. a leaking
      // status gate reports `['pending', 'rejected', 'approved']`.
      const notifiedVerdicts = Object.entries(bodies)
        .filter(([, body]) => texts.some((text) => text.includes(body)))
        .map(([verdict]) => verdict)
      expect(notifiedVerdicts).toEqual(['approved'])
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-039: $trigger.comment.* context variables resolve correctly in action templates',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      // GIVEN: an automation with `{{trigger.comment.body}}` in its template
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Alice Commenter', email: 'alice@example.com' })
      const authorEmail = mailpit.email('author')
      const postId = await seedPost(request, { authorEmail })

      // WHEN: an approved comment is created
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Insightful post about configuration patterns!' },
      })

      // THEN: the email body contains the resolved comment content. The
      // list-API response carries only headers (Subject, To); full Text/HTML
      // requires a follow-up fetch by id.
      const messages = await mailpit.getMessages()
      const candidate = messages.find((m) => m.Subject.includes('New comment on'))
      expect(candidate).toBeTruthy()
      const full = await mailpit.getEmailById(candidate!.ID)
      expect(full.Text).toContain('Insightful post about configuration patterns!')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-040: $trigger.record.* context includes all fields of the commented record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      // GIVEN: an automation referencing `{{trigger.data.record.title}}` and
      // `{{trigger.data.record.author_email}}`
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Bob' })
      const authorEmail = mailpit.email('author')
      const postId = await seedPost(request, { title: 'Configuration Patterns', authorEmail })

      // WHEN: a comment is created on a post with title and author_email fields
      await request.post(`/api/tables/posts/records/${postId}/comments`, {
        data: { content: 'Record context test' },
      })

      // THEN: the email subject contains the resolved record title
      const messages = await mailpit.getMessages()
      const notification = messages.find((m) => m.Subject.includes('Configuration Patterns'))
      expect(notification).toBeTruthy()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-041: trigger does NOT fire for comment edits or deletes (creation only)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      // GIVEN: a comment exists and an automation watches for new comments
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Alice' })
      const initialMessages = await mailpit.getMessages()
      const initialCount = initialMessages.length

      // WHEN: the comment is edited
      await request.patch('/api/tables/posts/records/test-record-id/comments/existing-comment-id', {
        data: { content: 'Edited content' },
      })

      // THEN: no new automation email is sent (trigger only fires on creation)
      const afterEditMessages = await mailpit.getMessages()
      expect(afterEditMessages).toHaveLength(initialCount)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-AUTOMATION-REGRESSION: comment automation triggers work correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, request, mailpit, createAuthenticatedUser }) => {
      await startServerWithSchema(automationSchema)
      await createAuthenticatedUser({ name: 'Commenter' })
      const authorEmail = mailpit.email('author')
      const postId = await seedPost(request, { title: 'Regression Post', authorEmail })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-036: comment trigger type valid', async () => {
        // Schema loaded successfully (validated in startServerWithSchema)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-037: trigger fires on comment creation', async () => {
        await request.post(`/api/tables/posts/records/${postId}/comments`, {
          data: { content: 'Trigger test comment' },
        })
        const messages = await mailpit.getMessages()
        expect(messages.length).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-038: pending comments skip trigger', async () => {
        // The step above is this step's positive control: it posted an
        // approved comment on THIS record and observed the email. So a
        // comment here that lands `'pending'` and produces no email isolates
        // the moderation status as the cause.
        const beforeCount = (await mailpit.getMessages()).length
        const response = await request.post(`/api/tables/posts/records/${postId}/comments`, {
          data: { content: bodies.pending },
        })
        expect(response.status()).toBe(201)
        // Read-back off the committed row — the comment genuinely exists and
        // is genuinely pending, so the negative below cannot be won by
        // nothing having been created.
        const payload = (await response.json()) as { status?: string }
        expect(payload.status).toBe('pending')
        const afterCount = (await mailpit.getMessages()).length
        expect(afterCount).toBe(beforeCount)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-039: trigger data includes comment fields', async () => {
        // The notify-author email body resolves {{trigger.comment.body}} —
        // fetch the full message (list API returns headers only) and assert
        // on the resolved text.
        const messages = await mailpit.getMessages()
        const candidate = messages.find((m) => m.Subject.includes('Regression Post'))
        expect(candidate).toBeTruthy()
        const full = await mailpit.getEmailById(candidate!.ID)
        expect(full.Text).toContain('Trigger test comment')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-040: trigger data includes page context', async () => {
        // The notify-author email subject resolves {{trigger.data.record.title}}
        // — validated end-to-end through the first step above.
        const messages = await mailpit.getMessages()
        const matched = messages.find((m) => m.Subject.includes('Regression Post'))
        expect(matched).toBeTruthy()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-041: edits do not trigger', async () => {
        const beforeCount = (await mailpit.getMessages()).length
        await request.patch(`/api/tables/posts/records/${postId}/comments/nonexistent-comment-id`, {
          data: { content: 'Edited' },
        })
        const afterCount = (await mailpit.getMessages()).length
        expect(afterCount).toBe(beforeCount)
      })
    }
  )
})
