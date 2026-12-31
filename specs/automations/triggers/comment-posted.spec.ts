/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment-Posted Trigger
 *
 * Source: docs/user-stories/as-developer/automations/triggers/comment-posted.md
 * User Story: US-AUTOMATIONS-TRIGGERS-COMMENT-POSTED
 *
 * Trigger payload distinguishes top-level vs reply via parentCommentId, excludes the new author
 * from threadParticipants, populates mentions[] from the body's \@[<user id>] markup merged with
 * the request's mentions array (readers of the record only), and respects row-level read
 * permissions by default (the trigger is suppressed if the comment author cannot read the
 * record).
 */

const ticketsTable = {
  name: 'tickets',
  // `created_by` is declared so the engine stamps the record OWNER at insert time (the session
  // user who POSTed the ticket). The comment-posted trigger's first-comment fallback resolves
  // this owner's email when a thread has no prior commenters yet
  // (APP-AUTOMATION-TRIGGER-COMMENT-007).
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
    { name: 'created_by', type: 'single-line-text' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    // Declared because the tickets below are POSTed by the session user — the very thing that
    // stamps the owner that fallback resolves. This block declares `read` and `comment`, so it
    // gates, and an omitted `create` would 404 the seed before any trigger fired.
    create: 'authenticated' as const,
    comment: 'authenticated' as const,
  },
}

const sentMailLog = {
  name: 'mail_log',
  fields: [
    { name: 'recipient', type: 'single-line-text' as const },
    { name: 'subject', type: 'single-line-text' as const },
    { name: 'parent_comment_id', type: 'single-line-text' as const },
  ],
}

/** Readers of the ticket thread used by the composer-mention specs (-010 to -012). */
const COMPOSER_CAROL = {
  email: 'carol.dupont@example.com',
  password: 'SecurePass123!',
  name: 'Carol Dupont',
} as const
const COMPOSER_DAVE = {
  email: 'dave.moreau@example.com',
  password: 'SecurePass123!',
  name: 'Dave Moreau',
} as const

const mentionLogTable = {
  name: 'mention_log',
  fields: [
    { name: 'mentions_csv', type: 'single-line-text' as const },
    { name: 'emails_csv', type: 'single-line-text' as const },
  ],
}

/** Logs who a comment mentioned — ids and addresses — and runs only on mentions. */
const mentionLogAutomation = {
  name: 'log-mentions',
  trigger: { type: 'comment', table: 'tickets', filter: { mentionsOnly: true } },
  actions: [
    {
      name: 'log',
      type: 'record',
      operator: 'create',
      props: {
        table: 'mention_log',
        data: {
          mentions_csv: '{{join trigger.mentions ","}}',
          emails_csv: '{{join trigger.mentionedEmails ","}}',
        },
      },
    },
  ],
}

/** Ticket 1's thread on a page, so a comment can be written the way a person writes it. */
const composerMentionApp = {
  name: 'composer-mention-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [ticketsTable, mentionLogTable],
  pages: [
    {
      id: '10',
      name: 'ticket-thread',
      path: '/ticket',
      meta: { lang: 'en-US', title: 'Ticket', description: 'Ticket discussion' },
      components: [
        {
          type: 'comments',
          props: { table: 'tickets', recordId: '1', placeholder: 'Write a comment…', limit: 20 },
        },
      ],
    },
  ],
  automations: [mentionLogAutomation],
}

test.describe('US-AUTOMATIONS-TRIGGERS-COMMENT-POSTED: Comment-Posted Trigger', () => {
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-001: top-level comment fires with parentCommentId: null',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An automation that records {{trigger.comment.parentCommentId}}
      await startServerWithSchema({
        name: 'comment-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ticketsTable, sentMailLog],
        automations: [
          {
            name: 'log-comment',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'logger',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'mail_log',
                  data: {
                    recipient: '{{trigger.comment.author.email}}',
                    subject: 'top-level',
                    parent_comment_id: '{{trigger.comment.parentCommentId}}',
                  },
                },
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'My ticket', client_id: 'c1' } },
      })
      const ticket = await ticketResponse.json()

      // WHEN: A top-level comment is created on the ticket
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'First comment', authorId: user.id },
      })

      // THEN: The mail_log row has parent_comment_id null (rendered as empty)
      const log = await request.get('/api/tables/mail_log/records')
      const body = await log.json()
      expect(body.records[0]?.fields.parent_comment_id).toBeFalsy()
      expect(body.records[0]?.fields.subject).toBe('top-level')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-002: reply fires with parentCommentId set + threadParticipants excludes new author',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: An automation that records threadParticipants
      await startServerWithSchema({
        name: 'reply-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          ticketsTable,
          {
            name: 'thread_log',
            fields: [
              { name: 'parent_comment_id', type: 'single-line-text' },
              { name: 'participants_csv', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'log-thread',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'logger',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'thread_log',
                  data: {
                    parent_comment_id: '{{trigger.comment.parentCommentId}}',
                    participants_csv: '{{join trigger.threadParticipants ","}}',
                  },
                },
              },
            ],
          },
        ],
      } as never)

      const userA = await signUp({
        email: 'a@example.com',
        password: 'SecurePass123!',
        name: 'A',
      })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'My ticket', client_id: 'c1' } },
      })
      const ticket = await ticketResponse.json()

      // A posts top-level comment
      const firstComment = await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'First', authorId: userA.user.id },
      })
      // POST .../comments returns `{ comment: { id, ... } }` (matches the
      // record-history create-comment regression specs); pull the id out of
      // the nested envelope.
      const firstCommentBody = (await firstComment.json()) as { comment: { id: string } }
      const firstCommentId = firstCommentBody.comment.id

      // WHEN: User B signs in and replies
      const userB = await signUp({
        email: 'b@example.com',
        password: 'SecurePass123!',
        name: 'B',
      })
      await signIn({ email: 'b@example.com', password: 'SecurePass123!' })

      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'Reply', authorId: userB.user.id, parentCommentId: firstCommentId },
      })

      // THEN: Last log row has parentCommentId set; participants includes A's EMAIL but NOT B's
      // (threadParticipants resolves to email addresses, so the join is a comma-separated address
      // list, not user ids).
      const log = await request.get('/api/tables/thread_log/records')
      const body = await log.json()
      const lastEntry = body.records[body.records.length - 1]
      expect(lastEntry?.fields.parent_comment_id).toBe(firstCommentId)
      expect(lastEntry?.fields.participants_csv).toContain('a@example.com')
      expect(lastEntry?.fields.participants_csv).not.toContain('b@example.com')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-003: threadParticipants is a unique union of authors',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: A trigger that captures threadParticipants
      await startServerWithSchema({
        name: 'thread-unique-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          ticketsTable,
          {
            name: 'thread_log',
            fields: [{ name: 'participants_csv', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'log-thread',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'logger',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'thread_log',
                  data: {
                    participants_csv: '{{join trigger.threadParticipants ","}}',
                  },
                },
              },
            ],
          },
        ],
      } as never)

      const a = await signUp({ email: 'a@x.example', password: 'SecurePass123!', name: 'A' })
      const b = await signUp({ email: 'b@x.example', password: 'SecurePass123!', name: 'B' })

      // Better Auth `signUp` auto-signs-in the new user; after creating B
      // the active session is B's, so re-sign-in as A before A's posts.
      await signIn({ email: 'a@x.example', password: 'SecurePass123!' })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'T', client_id: 'c' } },
      })
      const ticket = await ticketResponse.json()

      // WHEN: A posts twice (duplicate author), then B posts (new author); B is excluded
      // => participants from B's reply = [A] (no dupes)
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: '1', authorId: a.user.id },
      })
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: '2', authorId: a.user.id },
      })

      await signIn({ email: 'b@x.example', password: 'SecurePass123!' })
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: '3', authorId: b.user.id },
      })

      // THEN: B's reply log shows ['a@x.example'] only — A's EMAIL appears once (deduped), B
      // excluded as the new author. threadParticipants resolves to email addresses, so the join
      // is an address list.
      const log = await request.get('/api/tables/thread_log/records')
      const body = await log.json()
      const last = body.records[body.records.length - 1]
      const csv = String(last?.fields.participants_csv ?? '')
      expect(csv.split(',').filter(Boolean)).toHaveLength(1)
      expect(csv).toContain('a@x.example')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-004: respectReadPermissions=true suppresses trigger when author cannot read record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A row-level scoped tickets table; user A has no scope
      await startServerWithSchema({
        name: 'rl-comment-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            primaryKey: { type: 'text' as const, field: 'id' as const },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            ...ticketsTable,
            primaryKey: { type: 'text' as const, field: 'id' as const },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'client_id',
                  operator: 'in',
                  value: '$currentUser.assignments.clients',
                },
              },
            },
          },
          {
            name: 'fired_log',
            fields: [{ name: 'comment_id', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'log-fired',
            trigger: {
              type: 'comment',
              table: 'tickets',
              when: 'created',
              respectReadPermissions: true,
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'fired_log',
                  data: { comment_id: '{{trigger.comment.id}}' },
                },
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'noaccess@example.com',
        password: 'SecurePass123!',
        name: 'NoAccess',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'X', 'c1')",
      ])

      // WHEN: A user without user_access for c1 posts a comment on ticket t1
      await request.post('/api/tables/tickets/records/t1/comments', {
        data: { body: 'sneaky', authorId: user.id },
      })

      // THEN: The trigger is suppressed; fired_log is empty
      const log = await request.get('/api/tables/fired_log/records')
      const body = await log.json()
      expect(body.records).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-005: filter.mentionsOnly fires only on @-mention comments and populates mentions[]',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: A trigger filtering mentionsOnly that captures mentions
      await startServerWithSchema({
        name: 'mentions-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          ticketsTable,
          {
            name: 'mention_log',
            fields: [{ name: 'mentions_csv', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'log-mentions',
            trigger: {
              type: 'comment',
              table: 'tickets',
              filter: { mentionsOnly: true },
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'mention_log',
                  data: { mentions_csv: '{{join trigger.mentions ","}}' },
                },
              },
            ],
          },
        ],
      } as never)

      const author = await signUp({
        email: 'author@x.example',
        password: 'SecurePass123!',
        name: 'Author',
      })
      const mentioned = await signUp({
        email: 'mentioned@x.example',
        password: 'SecurePass123!',
        name: 'Mentioned',
      })
      await signIn({ email: 'author@x.example', password: 'SecurePass123!' })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'T', client_id: 'c' } },
      })
      const ticket = await ticketResponse.json()

      // WHEN: Two comments — one without mention, one with @mention
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'No mention here', authorId: author.user.id },
      })
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: {
          body: `Hello @${mentioned.user.name}, please review.`,
          authorId: author.user.id,
          mentions: [mentioned.user.id],
        },
      })

      // THEN: Only ONE log row exists (the mention-bearing comment)
      const log = await request.get('/api/tables/mention_log/records')
      const body = await log.json()
      expect(body.records).toHaveLength(1)
      expect(body.records[0]?.fields.mentions_csv).toContain(mentioned.user.id)
    }
  )

  // `$trigger.mentions` is UUID[] (COMMENT-005 pins that, and it stays), so an `email.send` `to:
  // '{{trigger.mentions}}'` resolves to a comma-joined id list and the action fails with
  // "email.send requires a `to` address". The addresses are therefore a SIBLING field,
  // `$trigger.mentionedEmails`.
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-009: mentionedEmails resolves mentioned users to addresses usable as email.send `to`',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: the "notify only mentioned users" pattern from the user story —
      // a mentionsOnly-filtered trigger emailing the people who were mentioned.
      await startServerWithSchema({
        name: 'mention-notify-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ticketsTable],
        automations: [
          {
            name: 'notify-mentions',
            trigger: {
              type: 'comment',
              table: 'tickets',
              filter: { mentionsOnly: true },
            },
            actions: [
              {
                name: 'emailMentions',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.mentionedEmails}}',
                  subject: 'You were mentioned on {{trigger.record.title}}',
                  body: '<p>You were mentioned in a comment.</p>',
                },
              },
            ],
          },
        ],
      } as never)

      // The mentioned user has a real, addressable email; the notification must
      // arrive at THIS address, proving the ids were resolved.
      const mentioned = await signUp({
        email: mailpit.email('carol-mentioned'),
        password: 'SecurePass123!',
        name: 'Carol',
      })
      const author = await signUp({
        email: mailpit.email('dave-author'),
        password: 'SecurePass123!',
        name: 'Dave',
      })
      await signIn({ email: mailpit.email('dave-author'), password: 'SecurePass123!' })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Payment stuck', client_id: 'c1' } },
      })
      const ticket = await ticketResponse.json()

      // WHEN: the author posts a comment mentioning Carol
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: {
          body: `Hey @[${mentioned.user.id}], can you take this?`,
          authorId: author.user.id,
          mentions: [mentioned.user.id],
        },
      })

      // THEN: Carol receives the notification at her EMAIL ADDRESS — an id would
      // never have been delivered at all.
      const email = await mailpit.waitForEmail(
        (e) => e.To.some((t) => t.Address === mailpit.email('carol-mentioned')),
        { timeout: 15_000 }
      )
      expect(email.To.some((t) => t.Address === mailpit.email('carol-mentioned'))).toBe(true)
      expect(email.Subject).toBe('You were mentioned on Payment stuck')
      // AND: the comment's author is not notified about their own mention.
      expect(email.To.some((t) => t.Address === mailpit.email('dave-author'))).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-006: threadParticipants resolves to email addresses usable as email.send `to`',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: a comment-triggered automation that emails the thread participants — the canonical
      // "notify the conversation" pattern documented in the comment-posted user story.
      // {{trigger.threadParticipants}} must resolve to addresses: a list of user ids is not a
      // valid `to`.
      await startServerWithSchema({
        name: 'comment-notify-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ticketsTable],
        automations: [
          {
            name: 'notify-thread',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'emailParticipants',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.threadParticipants}}',
                  subject: 'New reply on {{trigger.record.title}}',
                  body: '<p>There is a new comment on this ticket.</p>',
                },
              },
            ],
          },
        ],
      } as never)

      // User A (the prior commenter — a thread participant) has a real,
      // addressable email; the notification must arrive at THIS address.
      const userA = await signUp({
        email: mailpit.email('alice-participant'),
        password: 'SecurePass123!',
        name: 'Alice',
      })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Login broken', client_id: 'c1' } },
      })
      const ticket = await ticketResponse.json()

      // A posts the first comment so A becomes a thread participant.
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'I cannot log in', authorId: userA.user.id },
      })

      // WHEN: user B replies — A is now a thread participant (excluding B,
      // the new author), so notify-thread should email A.
      const userB = await signUp({
        email: mailpit.email('bob-replier'),
        password: 'SecurePass123!',
        name: 'Bob',
      })
      await signIn({ email: mailpit.email('bob-replier'), password: 'SecurePass123!' })

      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'Same here', authorId: userB.user.id },
      })

      // THEN: A receives the notification at their EMAIL ADDRESS — proving
      // threadParticipants resolved to an address, not a user id.
      const email = await mailpit.waitForEmail(
        (e) => e.To.some((t) => t.Address === mailpit.email('alice-participant')),
        { timeout: 15_000 }
      )
      expect(email.To.some((t) => t.Address === mailpit.email('alice-participant'))).toBe(true)
      expect(email.Subject).toBe('New reply on Login broken')
      // AND: the new author (B) is NOT notified back.
      expect(email.To.some((t) => t.Address === mailpit.email('bob-replier'))).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-007: first comment yields a non-empty thread recipient set (the record owner) so notify-thread emails them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: the same "notify thread participants" automation. The contract: even the FIRST
      // comment has a sensible recipient — the record OWNER. Only PRIOR comment authors count as
      // participants, and a first comment has none, so the owner stands in.
      await startServerWithSchema({
        name: 'comment-firstnotify-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ticketsTable],
        automations: [
          {
            name: 'notify-thread',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'emailParticipants',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.threadParticipants}}',
                  subject: 'New comment on {{trigger.record.title}}',
                  body: '<p>Someone commented on your ticket.</p>',
                },
              },
            ],
          },
        ],
      } as never)

      // Owner (Dana) creates the ticket — she is the record owner and the
      // sensible recipient for first-comment notifications.
      const owner = await signUp({
        email: mailpit.email('dana-owner'),
        password: 'SecurePass123!',
        name: 'Dana',
      })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Account locked', client_id: 'c3' } },
      })
      const ticket = await ticketResponse.json()

      // A DIFFERENT user (Eve) posts the very FIRST comment on Dana's ticket.
      const commenter = await signUp({
        email: mailpit.email('eve-commenter'),
        password: 'SecurePass123!',
        name: 'Eve',
      })
      await signIn({ email: mailpit.email('eve-commenter'), password: 'SecurePass123!' })

      // WHEN: Eve posts the first comment (no prior commenters)
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'Can you unlock this account?', authorId: commenter.user.id },
      })

      // THEN: Dana (the record owner) receives the notification — the first
      // comment produced a non-empty, email-addressable recipient set.
      const email = await mailpit.waitForEmail(
        (e) => e.To.some((t) => t.Address === mailpit.email('dana-owner')),
        { timeout: 15_000 }
      )
      expect(email.To.some((t) => t.Address === mailpit.email('dana-owner'))).toBe(true)
      expect(email.Subject).toBe('New comment on Account locked')
      void owner
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-008: first-comment owner fallback resolves a custom-named created-by field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp, signIn, mailpit, executeQuery }) => {
      // GIVEN: a tickets table whose created-by field is CUSTOM-NAMED `author`
      // (a `type: 'created-by'` field — NOT the literal `created_by` column).
      // The record-create path stamps the owner's user id into `author`. The
      // same "notify thread participants" automation as COMMENT-007: on a first
      // comment, threadParticipants falls back to the record OWNER.
      //
      // The fallback reads the field by its type, so a custom-named owner field works too.
      //
      // A SECOND table (`memos`) is declared and given its own comment thread FIRST. Record ids
      // are per-table sequences, so `memos` record 1 and `tickets` record 1 both exist — and
      // thread resolution must not confuse them. A thread belongs to one record of one table: the
      // first comment on `tickets` record 1 has no prior commenters, so the owner fallback
      // applies and Frank is emailed.
      await startServerWithSchema({
        name: 'comment-customowner-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' as const },
              // Custom-named created-by field — owner is stamped HERE, not in
              // a column literally named `created_by`.
              { name: 'author', type: 'created-by' as const },
            ],
            permissions: {
              read: 'authenticated' as const,
              // See the shared `tickets` fixture above: the ticket is POSTed by
              // the session user, so a gating block must grant `create`.
              create: 'authenticated' as const,
              comment: 'authenticated' as const,
            },
          },
          {
            // Unrelated table whose record ids collide with `tickets`.
            name: 'memos',
            fields: [{ name: 'title', type: 'single-line-text' as const }],
            permissions: {
              read: 'authenticated' as const,
              create: 'authenticated' as const,
              comment: 'authenticated' as const,
            },
          },
        ],
        automations: [
          {
            name: 'notify-thread',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'emailParticipants',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.threadParticipants}}',
                  subject: 'New comment on {{trigger.record.title}}',
                  body: '<p>Someone commented on your ticket.</p>',
                },
              },
            ],
          },
        ],
      } as never)

      // Owner (Frank) creates the ticket — his user id is stamped into the
      // custom-named `author` field.
      const owner = await signUp({
        email: mailpit.email('frank-owner'),
        password: 'SecurePass123!',
        name: 'Frank',
      })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Billing question' } },
      })
      const ticket = await ticketResponse.json()

      // Sanity: the owner was actually stamped into the CUSTOM field (proves
      // the fallback's job is to read `author`, not `created_by`).
      const rows = await executeQuery(`SELECT author FROM tickets`)
      expect(String(rows.rows[0]?.author ?? '')).toBe(owner.user.id)

      // An unrelated commenter (Heidi) starts a thread on the OTHER table's
      // record. `notify-thread` is bound to `tickets`, so this comment fires
      // nothing — it only plants a same-id thread on `memos`.
      const stranger = await signUp({
        email: mailpit.email('heidi-stranger'),
        password: 'SecurePass123!',
        name: 'Heidi',
      })
      const memoResponse = await request.post('/api/tables/memos/records', {
        data: { fields: { title: 'Unrelated memo' } },
      })
      const memo = await memoResponse.json()

      // The whole point of the scenario: the two records share an id. If they
      // ever stop colliding the assertions below would pass vacuously, so the
      // precondition is asserted rather than assumed.
      expect(String(memo.id)).toBe(String(ticket.id))

      await request.post(`/api/tables/memos/records/${memo.id}/comments`, {
        data: { body: 'Nothing to do with the ticket', authorId: stranger.user.id },
      })

      // A DIFFERENT user (Grace) posts the very FIRST comment on Frank's ticket.
      const commenter = await signUp({
        email: mailpit.email('grace-commenter'),
        password: 'SecurePass123!',
        name: 'Grace',
      })
      await signIn({ email: mailpit.email('grace-commenter'), password: 'SecurePass123!' })

      // WHEN: Grace posts the first comment on `tickets` (no prior commenters
      // ON THIS TABLE'S record — `memos` record 1 does have one)
      await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
        data: { body: 'How is this billed?', authorId: commenter.user.id },
      })

      // THEN: Frank (the record owner, stored in the custom `author` field)
      // receives the notification — the fallback resolved the owner from the
      // custom-named created-by field, which can only happen if the thread
      // was resolved as EMPTY, i.e. scoped to `tickets`.
      const email = await mailpit.waitForEmail(
        (e) => e.To.some((t) => t.Address === mailpit.email('frank-owner')),
        { timeout: 15_000 }
      )
      expect(email.To.some((t) => t.Address === mailpit.email('frank-owner'))).toBe(true)
      expect(email.Subject).toBe('New comment on Billing question')
      // AND: the other table's commenter is never addressed.
      expect(email.To.some((t) => t.Address === mailpit.email('heidi-stranger'))).toBe(false)
    }
  )

  // Mentions written in the PAGE. COMMENT-005 and -009 post `mentions` from an
  // API caller who already holds the ids; these three pin the composer path and
  // the one server rule it depends on: the body's `@[<user id>]` markup is the
  // mention, and only people who can read the record can be mentioned.
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-010: a mention picked in the page composer fires a mentionsOnly trigger addressed to the mentioned user, not the author',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a ticket thread on a page, and a mentionsOnly automation logging
      // who was mentioned and at which address
      await startServerWithSchema(composerMentionApp as never)
      await executeQuery("INSERT INTO tickets (title, client_id) VALUES ('Printer jammed', 'c1')")
      const carol = await signUp(COMPOSER_CAROL)
      await signUp(COMPOSER_DAVE)
      await signIn({ email: COMPOSER_DAVE.email, password: COMPOSER_DAVE.password })
      await page.goto('/ticket')

      // WHEN: Dave types an @, picks Carol from the composer's picker and posts
      const composerBox = page.getByRole('textbox', { name: 'Write a comment' })
      await composerBox.click()
      await composerBox.pressSequentially('Can you reset it, @Car')
      await page
        .getByRole('listbox', { name: 'Mention someone' })
        .getByRole('option', { name: 'Carol Dupont' })
        .click()
      await page.getByRole('button', { name: 'Submit comment' }).click()
      await expect(page.getByTestId('comment')).toContainText('@Carol Dupont')

      // THEN: the automation ran once, with Carol's id and Carol's address
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/mention_log/records')).json()).records.length
        )
        .toBe(1)
      const log = await (await request.get('/api/tables/mention_log/records')).json()
      expect(log.records[0]?.fields.mentions_csv).toBe(carol.user.id)
      expect(log.records[0]?.fields.emails_csv).toBe(COMPOSER_CAROL.email)
      // AND: the author is not among the addresses
      expect(log.records[0]?.fields.emails_csv).not.toContain(COMPOSER_DAVE.email)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-011: a typed @name that was not picked is no mention, so a mentionsOnly trigger stays silent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the same thread and mentionsOnly automation
      await startServerWithSchema(composerMentionApp as never)
      await executeQuery("INSERT INTO tickets (title, client_id) VALUES ('Printer jammed', 'c1')")
      const carol = await signUp(COMPOSER_CAROL)
      await signUp(COMPOSER_DAVE)
      await signIn({ email: COMPOSER_DAVE.email, password: COMPOSER_DAVE.password })
      await page.goto('/ticket')
      const composerBox = page.getByRole('textbox', { name: 'Write a comment' })
      const picker = page.getByRole('listbox', { name: 'Mention someone' })

      // WHEN: Dave types "@Car", declines the picker with Escape, finishes
      // Carol's name by hand and posts
      await composerBox.click()
      await composerBox.pressSequentially('Ask @Car')
      await expect(picker.getByRole('option', { name: 'Carol Dupont' })).toBeVisible()
      await page.keyboard.press('Escape')
      await composerBox.pressSequentially('ol Dupont to reset it.')
      await page.getByRole('button', { name: 'Submit comment' }).click()
      await expect(page.getByTestId('comment').filter({ hasText: 'to reset it' })).toBeVisible()

      // THEN: nothing was logged — the plain-text name mentioned nobody
      const quiet = await (await request.get('/api/tables/mention_log/records')).json()
      expect(quiet.records).toHaveLength(0)

      // WHEN (control): Dave posts a second comment, this time picking Carol
      await composerBox.pressSequentially('Following up, @Car')
      await picker.getByRole('option', { name: 'Carol Dupont' }).click()
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the automation runs for that one, and only that one
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/mention_log/records')).json()).records.length
        )
        .toBe(1)
      const log = await (await request.get('/api/tables/mention_log/records')).json()
      expect(log.records[0]?.fields.mentions_csv).toBe(carol.user.id)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-012: the body markup is the mention, and a person who cannot read the record is never mentioned',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      signUp,
      signIn,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: tickets readable by admins and members only, a mentionsOnly
      // automation logging mentions, Carol (member) and Victor (viewer, no read)
      await startServerWithSchema({
        name: 'mention-audience-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            ...ticketsTable,
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              comment: ['admin', 'member'],
            },
          },
          mentionLogTable,
        ],
        automations: [mentionLogAutomation],
      } as never)
      const carol = await signUp(COMPOSER_CAROL)
      const victor = await createAuthenticatedViewer({
        email: 'victor.lambert@example.com',
        password: 'SecurePass123!',
        name: 'Victor Lambert',
      })
      await signUp(COMPOSER_DAVE)
      await signIn({ email: COMPOSER_DAVE.email, password: COMPOSER_DAVE.password })
      await executeQuery("INSERT INTO tickets (title, client_id) VALUES ('Server room key', 'c1')")

      // WHEN: Dave mentions Victor — once by body markup, once by the legacy
      // `mentions` array
      const byMarkup = await request.post('/api/tables/tickets/records/1/comments', {
        data: { body: `@[${victor.user.id}] do you have the key?` },
      })
      expect(byMarkup.status()).toBe(201)
      const byArray = await request.post('/api/tables/tickets/records/1/comments', {
        data: { body: 'Victor, do you have the key?', mentions: [victor.user.id] },
      })
      expect(byArray.status()).toBe(201)

      // THEN: neither mention survived — Victor cannot read the ticket
      const quiet = await (await request.get('/api/tables/mention_log/records')).json()
      expect(quiet.records).toHaveLength(0)

      // WHEN (control): Dave mentions Carol by body markup alone, no array
      const control = await request.post('/api/tables/tickets/records/1/comments', {
        data: { body: `@[${carol.user.id}] do you have the key?` },
      })
      expect(control.status()).toBe(201)

      // THEN: the server read the mention out of the body and the automation ran
      const log = await (await request.get('/api/tables/mention_log/records')).json()
      expect(log.records).toHaveLength(1)
      expect(log.records[0]?.fields.mentions_csv).toBe(carol.user.id)
      expect(log.records[0]?.fields.emails_csv).toBe(COMPOSER_CAROL.email)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-REGRESSION: full comment-posted trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      signUp,
      signIn,
      mailpit,
      page,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: A trigger that records the parent flag, mentions, and participants
      // Table identity is POSITIONAL here (no explicit ids), so every re-boot
      // below re-declares these two, in this order, before adding anything.
      test.setTimeout(120_000)

      const auditTable = {
        name: 'audit',
        fields: [
          { name: 'kind', type: 'single-line-text' as const },
          { name: 'parent_id', type: 'single-line-text' as const },
          { name: 'mentions_csv', type: 'single-line-text' as const },
          { name: 'participants_csv', type: 'single-line-text' as const },
        ],
      }

      await startServerWithSchema({
        name: 'comment-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ticketsTable, auditTable],
        automations: [
          {
            name: 'audit-comments',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'audit',
                  data: {
                    kind: 'comment',
                    parent_id: '{{trigger.comment.parentCommentId}}',
                    mentions_csv: '{{join trigger.mentions ","}}',
                    participants_csv: '{{join trigger.threadParticipants ","}}',
                  },
                },
              },
            ],
          },
        ],
      } as never)

      const a = await signUp({ email: 'a@x.example', password: 'SecurePass123!', name: 'A' })
      const b = await signUp({ email: 'b@x.example', password: 'SecurePass123!', name: 'B' })

      // Better Auth `signUp` auto-signs-in the new user, so the active
      // session after creating B is B's. Re-sign-in as A so the first
      // comment is authored by A — otherwise both comments would be
      // authored by B and `threadParticipants` would collapse to empty
      // after excluding the new comment's author.
      await signIn({ email: 'a@x.example', password: 'SecurePass123!' })

      const ticketResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'T', client_id: 'c' } },
      })
      const ticket = await ticketResponse.json()

      let firstId = ''

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-001: top-level fires with null parent', async () => {
        const r = await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
          data: { body: 'first', authorId: a.user.id },
        })
        // Response shape is `{ comment: { id, ... } }` (matches the
        // create-comment regression specs).
        firstId = ((await r.json()) as { comment: { id: string } }).comment.id
        const audit = await request.get('/api/tables/audit/records')
        const body = await audit.json()
        expect(body.records[body.records.length - 1]?.fields.parent_id).toBeFalsy()
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-002: reply fires with parent + participants excluding author', async () => {
        await signIn({ email: 'b@x.example', password: 'SecurePass123!' })
        await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
          data: { body: 'reply', authorId: b.user.id, parentCommentId: firstId },
        })
        const audit = await request.get('/api/tables/audit/records')
        const body = await audit.json()
        const last = body.records[body.records.length - 1]
        expect(last?.fields.parent_id).toBe(firstId)
        // threadParticipants resolves to email addresses: A's email is present, B's (the new
        // author) is excluded.
        expect(String(last?.fields.participants_csv)).toContain('a@x.example')
        expect(String(last?.fields.participants_csv)).not.toContain('b@x.example')
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-003: threadParticipants is unique union of authors', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-004: respectReadPermissions=true suppresses trigger when author lacks read', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-005: filter.mentionsOnly fires only on @-mention comments', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-007 + APP-AUTOMATION-TRIGGER-COMMENT-006: the first comment emails the owner, the reply emails the prior commenter', async () => {
        // One boot covers both halves of `threadParticipants`: the FIRST comment has no prior
        // authors and must fall back to the record owner (-007), and the REPLY must resolve the
        // prior commenter (-006). Doing them in sequence on one thread is what shows the
        // resolution changes with the thread's history rather than always naming one address.
        await startServerWithSchema({
          name: 'comment-notify-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [ticketsTable, auditTable],
          automations: [
            {
              name: 'notify-thread',
              trigger: { type: 'comment', table: 'tickets', when: 'created' },
              actions: [
                {
                  name: 'emailParticipants',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.threadParticipants}}',
                    subject: 'New comment on {{trigger.record.title}}',
                    body: '<p>Someone commented on your ticket.</p>',
                  },
                },
              ],
            },
          ],
        } as never)

        const owner = await signUp({
          email: mailpit.email('regr-owner'),
          password: 'SecurePass123!',
          name: 'Regression Owner',
        })
        const ticketResponse = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Account locked', client_id: 'c3' } },
        })
        const ticket = await ticketResponse.json()

        const commenter = await signUp({
          email: mailpit.email('regr-commenter'),
          password: 'SecurePass123!',
          name: 'Regression Commenter',
        })
        await signIn({ email: mailpit.email('regr-commenter'), password: 'SecurePass123!' })
        await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
          data: { body: 'Can you unlock this account?', authorId: commenter.user.id },
        })

        // -007: with no prior commenters the owner is the recipient.
        const toOwner = await mailpit.waitForEmail(
          (e) => e.To.some((t) => t.Address === mailpit.email('regr-owner')),
          { timeout: 15_000 }
        )
        expect(toOwner.Subject).toBe('New comment on Account locked')

        // -006: the owner replies, so the PRIOR commenter is now a thread
        // participant and receives the notification instead.
        await signIn({ email: mailpit.email('regr-owner'), password: 'SecurePass123!' })
        await request.post(`/api/tables/tickets/records/${ticket.id}/comments`, {
          data: { body: 'Unlocking it now.', authorId: owner.user.id },
        })
        const toCommenter = await mailpit.waitForEmail(
          (e) => e.To.some((t) => t.Address === mailpit.email('regr-commenter')),
          { timeout: 15_000 }
        )
        expect(toCommenter.Subject).toBe('New comment on Account locked')
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-008: first-comment owner fallback resolves a custom-named created-by field, unconfused by another table sharing the record id', async () => {
        // A thread is resolved by table AND record. A whole regression shares ONE database, so
        // `custom_tickets` record 1 and `tickets` record 1 both exist, and the latter already
        // carries the a@x.example / b@x.example thread from the -001 and -002 steps above. This
        // step asserts the owner fallback and that the other table's commenters are not
        // addressed.
        //
        // `custom_tickets` is APPENDED as table 3 — table identity is positional, so the first
        // two are re-declared unchanged.
        await startServerWithSchema({
          name: 'comment-customowner-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            ticketsTable,
            auditTable,
            {
              name: 'custom_tickets',
              fields: [
                { name: 'title', type: 'single-line-text' as const },
                // Custom-named created-by field — the owner is stamped HERE, not in a column
                // literally named `created_by`.
                { name: 'author', type: 'created-by' as const },
              ],
              permissions: {
                read: 'authenticated' as const,
                create: 'authenticated' as const,
                comment: 'authenticated' as const,
              },
            },
          ],
          automations: [
            {
              name: 'notify-custom-thread',
              trigger: { type: 'comment', table: 'custom_tickets', when: 'created' },
              actions: [
                {
                  name: 'emailParticipants',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.threadParticipants}}',
                    subject: 'New comment on {{trigger.record.title}}',
                    body: '<p>Someone commented on your ticket.</p>',
                  },
                },
              ],
            },
          ],
        } as never)

        await signUp({
          email: mailpit.email('regr-custom-owner'),
          password: 'SecurePass123!',
          name: 'Regression Custom Owner',
        })
        const customTicket = await (
          await request.post('/api/tables/custom_tickets/records', {
            data: { fields: { title: 'Custom owner ticket' } },
          })
        ).json()

        // The trap: `custom_tickets` record 1 shares its id with the `tickets`
        // record that already has the a@x.example / b@x.example thread. Asserted, not
        // assumed — if the ids ever stop colliding the check below would pass
        // for the wrong reason.
        expect(String(customTicket.id)).toBe(String(ticket.id))

        const customCommenter = await signUp({
          email: mailpit.email('regr-custom-commenter'),
          password: 'SecurePass123!',
          name: 'Regression Custom Commenter',
        })
        await signIn({
          email: mailpit.email('regr-custom-commenter'),
          password: 'SecurePass123!',
        })
        await request.post(`/api/tables/custom_tickets/records/${customTicket.id}/comments`, {
          data: { body: 'First comment here', authorId: customCommenter.user.id },
        })

        // -008: the owner fallback read the CUSTOM-named `author` field, which
        // can only happen if the thread resolved EMPTY — i.e. scoped to
        // `custom_tickets` and not to `tickets` record 1's commenters.
        const toCustomOwner = await mailpit.waitForEmail(
          (e) => e.To.some((t) => t.Address === mailpit.email('regr-custom-owner')),
          { timeout: 15_000 }
        )
        expect(toCustomOwner.Subject).toBe('New comment on Custom owner ticket')
        // AND: the other table's commenters were never addressed.
        expect(toCustomOwner.To.some((t) => t.Address === 'a@x.example')).toBe(false)
        expect(toCustomOwner.To.some((t) => t.Address === 'b@x.example')).toBe(false)
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-009: a mention notifies the mentioned user at their address, not the author', async () => {
        // `mentionedEmails` is a SIBLING of `mentions`, not a change to it: `$trigger.mentions`
        // stays UUID[] (pinned by -005), so an `email.send` `to: '{{trigger.mentions}}'` would
        // resolve to a comma-joined id list and fail with "email.send requires a `to` address".
        // Delivery to a real mailbox is therefore the oracle — an unresolved id is never
        // delivered at all.
        //
        // The three tables are re-declared unchanged because identity is
        // positional; only the automation differs from the previous boot.
        await startServerWithSchema({
          name: 'comment-mentions-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            ticketsTable,
            auditTable,
            {
              name: 'custom_tickets',
              fields: [
                { name: 'title', type: 'single-line-text' as const },
                { name: 'author', type: 'created-by' as const },
              ],
              permissions: {
                read: 'authenticated' as const,
                create: 'authenticated' as const,
                comment: 'authenticated' as const,
              },
            },
          ],
          automations: [
            {
              name: 'notify-mentions',
              trigger: { type: 'comment', table: 'tickets', filter: { mentionsOnly: true } },
              actions: [
                {
                  name: 'emailMentions',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.mentionedEmails}}',
                    subject: 'You were mentioned on {{trigger.record.title}}',
                    body: '<p>You were mentioned in a comment.</p>',
                  },
                },
              ],
            },
          ],
        } as never)

        const mentioned = await signUp({
          email: mailpit.email('regr-mentioned'),
          password: 'SecurePass123!',
          name: 'Regression Mentioned',
        })
        const mentionAuthor = await signUp({
          email: mailpit.email('regr-mention-author'),
          password: 'SecurePass123!',
          name: 'Regression Mention Author',
        })
        await signIn({ email: mailpit.email('regr-mention-author'), password: 'SecurePass123!' })

        const mentionTicket = await (
          await request.post('/api/tables/tickets/records', {
            data: { fields: { title: 'Refund not processed', client_id: 'c9' } },
          })
        ).json()

        await request.post(`/api/tables/tickets/records/${mentionTicket.id}/comments`, {
          data: {
            body: `Hey @[${mentioned.user.id}], can you take this?`,
            authorId: mentionAuthor.user.id,
            mentions: [mentioned.user.id],
          },
        })

        // The mentioned user is reached at their EMAIL ADDRESS.
        const toMentioned = await mailpit.waitForEmail(
          (e) => e.To.some((t) => t.Address === mailpit.email('regr-mentioned')),
          { timeout: 15_000 }
        )
        expect(toMentioned.Subject).toBe('You were mentioned on Refund not processed')
        // AND: the comment's own author is not told about their own mention.
        expect(toMentioned.To.some((t) => t.Address === mailpit.email('regr-mention-author'))).toBe(
          false
        )
        // AND: `mentionedEmails` is the MENTION set, not the thread. The two
        // resolve differently, and only this distinguishes them — the prior
        // steps' thread participants are on a different ticket and must not be
        // swept in.
        expect(toMentioned.To.some((t) => t.Address === 'a@x.example')).toBe(false)
        expect(toMentioned.To.some((t) => t.Address === 'b@x.example')).toBe(false)
      })

      // ── Story 2: APP-AUTOMATION-TRIGGER-COMMENT-REGRESSION-2
      {
        const logRows = async () =>
          (await (await request.get('/api/tables/mention_log/records')).json()).records as Array<{
            fields: { mentions_csv?: string; emails_csv?: string }
          }>

        const { carol, victor, composerBox, picker } =
          await test.step('APP-AUTOMATION-TRIGGER-COMMENT-REGRESSION-2: mentions written in the page composer reach mentionsOnly automations, and only for readers of the record', async () => {
            // GIVEN: ticket 1's thread on a page, readable by admins and members only,
            // with a mentionsOnly automation logging mention ids and addresses
            await startServerWithSchema(
              {
                ...composerMentionApp,
                tables: [
                  {
                    ...ticketsTable,
                    permissions: {
                      read: ['admin', 'member'],
                      create: ['admin', 'member'],
                      comment: ['admin', 'member'],
                    },
                  },
                  mentionLogTable,
                ],
              } as never,
              { freshDatabase: true }
            )
            await executeQuery(
              "INSERT INTO tickets (title, client_id) VALUES ('Printer jammed', 'c1')"
            )
            const carol = await signUp(COMPOSER_CAROL)
            const victor = await createAuthenticatedViewer({
              email: 'victor.lambert@example.com',
              password: 'SecurePass123!',
              name: 'Victor Lambert',
            })
            await signUp(COMPOSER_DAVE)
            await signIn({ email: COMPOSER_DAVE.email, password: COMPOSER_DAVE.password })
            await page.goto('/ticket')
            const composerBox = page.getByRole('textbox', { name: 'Write a comment' })
            const picker = page.getByRole('listbox', { name: 'Mention someone' })
            return { carol, victor, composerBox, picker }
          })

        await test.step('APP-AUTOMATION-TRIGGER-COMMENT-011: a typed @name that was not picked is no mention, so a mentionsOnly trigger stays silent', async () => {
          await composerBox.click()
          await composerBox.pressSequentially('Ask @Car')
          await expect(picker.getByRole('option', { name: 'Carol Dupont' })).toBeVisible()
          await page.keyboard.press('Escape')
          await composerBox.pressSequentially('ol Dupont to reset it.')
          await page.getByRole('button', { name: 'Submit comment' }).click()
          await expect(page.getByTestId('comment').filter({ hasText: 'to reset it' })).toBeVisible()
          expect(await logRows()).toHaveLength(0)
        })

        await test.step('APP-AUTOMATION-TRIGGER-COMMENT-010: a mention picked in the page composer fires a mentionsOnly trigger addressed to the mentioned user, not the author', async () => {
          await composerBox.pressSequentially('Can you reset it, @Car')
          await picker.getByRole('option', { name: 'Carol Dupont' }).click()
          await page.getByRole('button', { name: 'Submit comment' }).click()
          await expect.poll(async () => (await logRows()).length).toBe(1)
          const [row] = await logRows()
          expect(row?.fields.mentions_csv).toBe(carol.user.id)
          expect(row?.fields.emails_csv).toBe(COMPOSER_CAROL.email)
          expect(row?.fields.emails_csv).not.toContain(COMPOSER_DAVE.email)
        })

        await test.step('APP-AUTOMATION-TRIGGER-COMMENT-012: the body markup is the mention, and a person who cannot read the record is never mentioned', async () => {
          const byMarkup = await request.post('/api/tables/tickets/records/1/comments', {
            data: { body: `@[${victor.user.id}] do you have the key?` },
          })
          expect(byMarkup.status()).toBe(201)
          const byArray = await request.post('/api/tables/tickets/records/1/comments', {
            data: { body: 'Victor, do you have the key?', mentions: [victor.user.id] },
          })
          expect(byArray.status()).toBe(201)
          expect(await logRows()).toHaveLength(1)
          const control = await request.post('/api/tables/tickets/records/1/comments', {
            data: { body: `@[${carol.user.id}] do you have the key?` },
          })
          expect(control.status()).toBe(201)
          const rows = await logRows()
          expect(rows).toHaveLength(2)
          expect(rows.every((r) => r.fields.mentions_csv === carol.user.id)).toBe(true)
        })
      }

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-013: a thread names only the people whose records list still admits the record', async () => {
        await startServerWithSchema(quoteThreadApp as never, { freshDatabase: true })
        const lucas = await createAuthenticatedViewer(QUOTE_THREAD.lucas)
        const newQuote = async (reference: string) => {
          const created = await request.post('/api/tables/quotes/records', {
            data: { fields: { reference } },
          })
          expect(created.status(), await created.text()).toBe(201)
          return String(((await created.json()) as { readonly id: string | number }).id)
        }
        const participantsAfter = async (quoteId: string, body: string) => {
          const posted = await request.post(`/api/tables/quotes/records/${quoteId}/comments`, {
            data: { body },
          })
          expect(posted.status(), await posted.text()).toBe(201)
          const { id } = ((await posted.json()) as { readonly comment: { readonly id: unknown } })
            .comment
          const logged = await executeQuery(
            'SELECT participants_csv FROM thread_log WHERE comment_id = $1',
            [String(id)]
          )
          const csv = String(logged.rows[0]?.participants_csv ?? '')
          return csv === '' ? [] : csv.split(',').toSorted()
        }
        const hugo = await createAuthenticatedMember(QUOTE_THREAD.hugo)
        const hugosQuote = await newQuote('DV-2026-0072')
        await createAuthenticatedAdmin(QUOTE_THREAD.camille)
        const shared = await newQuote('DV-2026-0142')
        const grant = await request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: lucas.user.id,
              table_slug: 'quotes',
              record_ids: [shared],
              role: 'accounting-read',
            },
          },
        })
        expect(grant.status(), await grant.text()).toBe(201)
        const grantId = String(((await grant.json()) as { readonly id: string | number }).id)
        await signIn(QUOTE_THREAD.lucas)
        await participantsAfter(shared, 'The amount on line 3 looks off.')
        await signIn(QUOTE_THREAD.hugo)
        expect(await participantsAfter(shared, 'Supplier confirmed.')).toEqual([
          QUOTE_THREAD.lucas.email,
        ])
        await signIn(QUOTE_THREAD.camille)
        await request.delete(`/api/tables/user_access/records/${grantId}`)
        const steppedDown = await request.post('/api/auth/admin/set-role', {
          data: { userId: hugo.user.id, role: 'viewer' },
        })
        expect(steppedDown.status(), await steppedDown.text()).toBe(200)
        expect(await participantsAfter(shared, 'Approved on my side.')).toEqual([])
        expect(await participantsAfter(hugosQuote, 'Please send the signed copy.')).toEqual([])
      })
    }
  )
})

/**
 * A workshop's quote threads (`-013`): the quotes are listed in
 * `auth.scopeTables`; members read them whole, while the viewer role reads no
 * field of a quote, so a viewer reads only the quotes a grant admits him. Every
 * signed-in person may comment on a quote her records list admits. A
 * "notify the thread" automation logs who `threadParticipants` names on each
 * comment.
 */
const quoteThreadApp = {
  name: 'quote-thread-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' as const },
        { name: 'owner', type: 'created-by' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        comment: 'authenticated' as const,
        fields: [
          { field: 'reference', read: ['admin', 'member', 'accounting-read'] },
          { field: 'owner', read: ['admin', 'member', 'accounting-read'] },
        ],
      },
    },
    {
      name: 'thread_log',
      fields: [
        { name: 'comment_id', type: 'single-line-text' as const },
        { name: 'participants_csv', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'notify-quote-thread',
      trigger: { type: 'comment', table: 'quotes', when: 'created' },
      actions: [
        {
          name: 'log',
          type: 'record',
          operator: 'create',
          props: {
            table: 'thread_log',
            data: {
              comment_id: '{{trigger.comment.id}}',
              participants_csv: '{{join trigger.threadParticipants ","}}',
            },
          },
        },
      ],
    },
  ],
}

/** The people of the quote threads. */
const QUOTE_THREAD = {
  camille: { email: 'camille@atelier-nord.example', password: 'CamilleNord1234!', name: 'Camille' },
  hugo: { email: 'hugo@atelier-nord.example', password: 'HugoNord1234!', name: 'Hugo Martin' },
  melanie: { email: 'melanie@atelier-nord.example', password: 'MelanieNord1234!', name: 'Mélanie' },
  lucas: { email: 'lucas@atelier-nord.example', password: 'LucasNord1234!', name: 'Lucas Roux' },
} as const

test.describe('US-AUTOMATIONS-TRIGGERS-COMMENT-POSTED: a thread names only the people who may still open its record', () => {
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-013: threadParticipants names only the earlier authors the records list still admits to the record, and the owner fallback names the owner only while the list still admits her',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer; Hugo and Mélanie, members; Camille, the admin
      await startServerWithSchema(quoteThreadApp as never)
      const lucas = await createAuthenticatedViewer(QUOTE_THREAD.lucas)
      await createAuthenticatedMember(QUOTE_THREAD.melanie)
      const quoteIdOf = async (reference: string) => {
        const created = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference } },
        })
        expect(created.status(), await created.text()).toBe(201)
        return String(((await created.json()) as { readonly id: string | number }).id)
      }
      const commentOn = async (quoteId: string, body: string) => {
        const posted = await request.post(`/api/tables/quotes/records/${quoteId}/comments`, {
          data: { body },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        return String(
          ((await posted.json()) as { readonly comment: { readonly id: string | number } }).comment
            .id
        )
      }
      const participantsOf = async (commentId: string) => {
        const logged = await executeQuery(
          'SELECT participants_csv FROM thread_log WHERE comment_id = $1',
          [commentId]
        )
        expect(logged.rows, `no thread log for comment ${commentId}`).toHaveLength(1)
        const csv = String(logged.rows[0]?.participants_csv ?? '')
        return csv === '' ? [] : csv.split(',').toSorted()
      }

      // AND: Mélanie owns DV-2026-0081; Hugo owns DV-2026-0072
      const melaniesQuote = await quoteIdOf('DV-2026-0081')
      const hugo = await createAuthenticatedMember(QUOTE_THREAD.hugo)
      const hugosQuote = await quoteIdOf('DV-2026-0072')

      // AND: Camille owns DV-2026-0142 and grants it to Lucas with the invoicing role
      await createAuthenticatedAdmin(QUOTE_THREAD.camille)
      const sharedQuote = await quoteIdOf('DV-2026-0142')
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [sharedQuote],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
      const grantId = String(((await grant.json()) as { readonly id: string | number }).id)

      // AND: Lucas, Camille, then Hugo discuss DV-2026-0142
      await signIn(QUOTE_THREAD.lucas)
      await commentOn(sharedQuote, 'The amount on line 3 looks off.')
      await signIn(QUOTE_THREAD.camille)
      await commentOn(sharedQuote, 'Checking with the supplier.')
      await signIn(QUOTE_THREAD.hugo)
      const hugosReply = await commentOn(sharedQuote, 'Supplier confirmed the new price.')

      // AND (control): Hugo's reply named the thread's earlier authors, Lucas included
      expect(await participantsOf(hugosReply)).toEqual(
        [QUOTE_THREAD.camille.email, QUOTE_THREAD.lucas.email].toSorted()
      )

      // WHEN: Camille withdraws Lucas's grant and steps Hugo down to viewer
      await signIn(QUOTE_THREAD.camille)
      const withdrawn = await request.delete(`/api/tables/user_access/records/${grantId}`)
      expect(withdrawn.ok(), await withdrawn.text()).toBe(true)
      const steppedDown = await request.post('/api/auth/admin/set-role', {
        data: { userId: hugo.user.id, role: 'viewer' },
      })
      expect(steppedDown.status(), await steppedDown.text()).toBe(200)

      // AND (control): the records API now answers both the quotes as a table
      // that does not exist
      for (const person of [QUOTE_THREAD.lucas, QUOTE_THREAD.hugo]) {
        await signIn(person)
        const listed = await request.get('/api/tables/quotes/records')
        expect(listed.status(), `${person.email}: ${await listed.text()}`).toBe(404)
      }

      // AND: Mélanie replies on DV-2026-0142
      await signIn(QUOTE_THREAD.melanie)
      const melaniesReply = await commentOn(sharedQuote, 'Approved on my side.')

      // THEN: the thread names Camille alone — not Lucas, not Hugo
      expect(await participantsOf(melaniesReply)).toEqual([QUOTE_THREAD.camille.email])

      // WHEN: Camille opens the threads of Hugo's quote and of Mélanie's
      await signIn(QUOTE_THREAD.camille)
      const onHugos = await commentOn(hugosQuote, 'Please send the signed copy.')
      const onMelanies = await commentOn(melaniesQuote, 'Please send the signed copy.')

      // THEN: the first comment on Hugo's quote names no owner, Hugo no longer
      // reading it ...
      expect(await participantsOf(onHugos)).toEqual([])
      // ... while the one on Mélanie's names Mélanie, who still does
      expect(await participantsOf(onMelanies)).toEqual([QUOTE_THREAD.melanie.email])
    }
  )
})
