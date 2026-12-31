/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `comment` automation actions.
 *
 * Source story: docs/user-stories/as-developer/automations/actions/comment.md
 *
 * Validates: US-AUTOMATIONS-ACTIONS-COMMENT
 *
 * The first story behind it is a two-way sync: comments written on a GitHub
 * issue appear on the matching request's thread, written by the app. Every
 * spec boots the ONE help-desk app below, so the regression shares a single
 * boot; each spec works on its own records.
 *
 * Records the specs do not want to start `first-message` (the record-create
 * automation of -002) are inserted with SQL, which starts no record automation.
 */

import { expect, test } from '@/specs/fixtures'
import {
  countRunsByName,
  findAutomationRunsByName,
  findRunSteps,
} from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })

/** The help desk: requests and the threads and logs around them. */
const HELP_DESK = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'requests',
      fields: [
        text(1, 'title'),
        text(2, 'requester_name'),
        { id: 3, name: 'message', type: 'long-text' },
        text(4, 'status'),
        text(5, 'retract_comment_id'),
        text(6, 'private_ref'),
        text(7, 'edit_comment_id'),
        { id: 8, name: 'edit_text', type: 'long-text' },
      ],
      // Every signed-in person reads and files requests; only staff (admins
      // and members) may comment on them. Declaring the message's audience
      // replaces the built-in viewer default (name and title fields only), so a
      // viewer files a request with its message as anyone else does.
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        comment: ['admin', 'member'],
        fields: [{ field: 'message', read: 'authenticated', write: 'authenticated' }],
      },
    },
    {
      id: 2,
      name: 'support_tickets',
      fields: [text(1, 'subject')],
      permissions: { read: 'authenticated', comment: ['admin', 'member'] },
      // The anti-abuse guards a person's post meets on this table: its blocked
      // words, and — because it takes guest comments — the fixed limit of five
      // comments a minute from one address.
      comments: { guestComments: true, spamProtection: { blockedWords: ['casino'] } },
    },
    {
      id: 3,
      name: 'reviews',
      fields: [text(1, 'product'), text(2, 'flag_comment_id')],
      // Staff flag a review's comment by writing its id; only the admin
      // moderates, as the app's top role.
      permissions: { read: 'authenticated', update: 'authenticated', comment: ['admin', 'member'] },
      comments: { moderation: 'manual' },
    },
    {
      id: 4,
      name: 'vendor_threads',
      fields: [text(1, 'vendor')],
      // Staff only: a viewer can neither read nor comment.
      permissions: { read: ['admin', 'member'], comment: ['admin', 'member'] },
    },
    {
      id: 5,
      name: 'echo_threads',
      fields: [text(1, 'topic')],
      permissions: { read: 'authenticated', comment: ['admin', 'member'] },
    },
    {
      id: 6,
      name: 'private_requests',
      fields: [text(1, 'title')],
      permissions: { read: ['admin'], comment: ['admin'] },
    },
    { id: 7, name: 'mirror_log', fields: [text(1, 'comment_id'), text(2, 'status')] },
    { id: 8, name: 'mention_log', fields: [text(1, 'mentions_csv'), text(2, 'author_email')] },
  ],
  automations: [
    {
      name: 'github-comment-sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mirror',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'requests',
            recordId: '{{trigger.data.body.request_id}}',
            content: '{{trigger.data.body.comment.body}}',
          },
        },
        {
          name: 'logMirror',
          type: 'record',
          operator: 'create',
          props: {
            table: 'mirror_log',
            data: { comment_id: '{{mirror.result.id}}', status: '{{mirror.result.status}}' },
          },
        },
      ],
    },
    {
      name: 'first-message',
      trigger: { type: 'record', table: 'requests', events: ['create'] },
      actions: [
        {
          name: 'openThread',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'requests',
            recordId: '{{trigger.record.id}}',
            content: '{{trigger.record.message}}',
            runAs: 'triggering-user',
          },
        },
      ],
    },
    {
      name: 'post-reply',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'reply',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'requests',
            recordId: '{{trigger.data.body.request_id}}',
            parentCommentId: '{{trigger.data.body.parent_id}}',
            content: '{{trigger.data.body.content}}',
          },
        },
      ],
    },
    {
      name: 'sync-ticket-note',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'note',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'support_tickets',
            recordId: '{{trigger.data.body.ticket_id}}',
            content: '{{trigger.data.body.content}}',
          },
        },
      ],
    },
    {
      name: 'import-review',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'review',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'reviews',
            recordId: '{{trigger.data.body.review_id}}',
            content: '{{trigger.data.body.content}}',
          },
        },
        {
          name: 'logReview',
          type: 'record',
          operator: 'create',
          props: {
            table: 'mirror_log',
            data: { comment_id: '{{review.result.id}}', status: '{{review.result.status}}' },
          },
        },
      ],
    },
    {
      name: 'brief-vendor-thread',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'brief',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'vendor_threads',
            recordId: '{{trigger.data.body.thread_id}}',
            content: 'Contract renewal due — @[{{trigger.data.body.buyer_id}}] please review.',
            mentions: ['{{trigger.data.body.observer_id}}'],
          },
        },
      ],
    },
    {
      name: 'notify-mentions',
      trigger: { type: 'comment', table: 'vendor_threads' },
      actions: [
        {
          name: 'logMentions',
          type: 'record',
          operator: 'create',
          props: {
            table: 'mention_log',
            data: {
              mentions_csv: '{{join trigger.mentions ","}}',
              author_email: '{{trigger.comment.author.email}}',
            },
          },
        },
      ],
    },
    {
      name: 'echo-reply',
      trigger: { type: 'comment', table: 'echo_threads' },
      actions: [
        {
          name: 'echo',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'echo_threads',
            recordId: '{{trigger.record.id}}',
            content: 'Noted: {{trigger.comment.body}}',
          },
        },
      ],
    },
    {
      name: 'thread-digest',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'thread',
          type: 'comment',
          operator: 'list',
          props: { table: 'requests', recordId: '{{trigger.data.body.request_id}}' },
        },
      ],
    },
    {
      name: 'review-status-change',
      trigger: { type: 'record', table: 'requests', events: ['update'], watchFields: ['status'] },
      actions: [
        {
          name: 'ownThread',
          type: 'comment',
          operator: 'list',
          props: { table: 'requests', recordId: '{{trigger.record.id}}', runAs: 'triggering-user' },
        },
        {
          name: 'privateThread',
          type: 'comment',
          operator: 'list',
          continueOnError: true,
          props: {
            table: 'private_requests',
            recordId: '{{trigger.record.private_ref}}',
            runAs: 'triggering-user',
          },
        },
      ],
    },
    {
      name: 'retract-as-author',
      trigger: {
        type: 'record',
        table: 'requests',
        events: ['update'],
        watchFields: ['retract_comment_id'],
      },
      actions: [
        {
          name: 'retract',
          type: 'comment',
          operator: 'delete',
          props: {
            table: 'requests',
            recordId: '{{trigger.record.id}}',
            commentId: '{{trigger.record.retract_comment_id}}',
            runAs: 'triggering-user',
          },
        },
      ],
    },
    {
      name: 'correct-status-note',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'correct',
          type: 'comment',
          operator: 'update',
          props: {
            table: 'requests',
            recordId: '{{trigger.data.body.request_id}}',
            commentId: '{{trigger.data.body.comment_id}}',
            content: '{{trigger.data.body.content}}',
          },
        },
      ],
    },
    {
      name: 'edit-as-author',
      trigger: {
        type: 'record',
        table: 'requests',
        events: ['update'],
        watchFields: ['edit_comment_id'],
      },
      actions: [
        {
          name: 'edit',
          type: 'comment',
          operator: 'update',
          props: {
            table: 'requests',
            recordId: '{{trigger.record.id}}',
            commentId: '{{trigger.record.edit_comment_id}}',
            content: '{{trigger.record.edit_text}}',
            runAs: 'triggering-user',
          },
        },
      ],
    },
    {
      name: 'approve-review',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'approve',
          type: 'comment',
          operator: 'moderate',
          props: {
            table: 'reviews',
            recordId: '{{trigger.data.body.review_id}}',
            commentId: '{{trigger.data.body.comment_id}}',
            status: 'approved',
          },
        },
      ],
    },
    {
      name: 'hide-flagged-review',
      trigger: {
        type: 'record',
        table: 'reviews',
        events: ['update'],
        watchFields: ['flag_comment_id'],
      },
      actions: [
        {
          name: 'hide',
          type: 'comment',
          operator: 'moderate',
          props: {
            table: 'reviews',
            recordId: '{{trigger.record.id}}',
            commentId: '{{trigger.record.flag_comment_id}}',
            status: 'rejected',
            runAs: 'triggering-user',
          },
        },
      ],
    },
    {
      name: 'purge-comment',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'purge',
          type: 'comment',
          operator: 'delete',
          props: {
            table: 'requests',
            recordId: '{{trigger.data.body.request_id}}',
            commentId: '{{trigger.data.body.comment_id}}',
          },
        },
      ],
    },
  ],
} as const

const PASSWORD = 'Comptoir-Lavande-52!'

/** A comment as the comments API answers it to an admin, who reads every status. */
interface ThreadComment {
  readonly id: string
  readonly content: string
  readonly userId: string | null
  readonly status: string
  readonly parentCommentId: string | null
  readonly guestName?: string | null
  readonly user?: { readonly id: string; readonly name: string } | null
}

/**
 * Create an account with a role, as the signed-in admin, and answer its id.
 * The admin stays signed in.
 */
const createAccount = async (
  request: APIRequestContext,
  account: { readonly email: string; readonly name: string; readonly role: string }
): Promise<string> => {
  const created = await request.post('/api/auth/admin/create-user', {
    data: { ...account, password: PASSWORD },
  })
  expect(created.ok(), await created.text()).toBe(true)
  return ((await created.json()) as { user: { id: string } }).user.id
}

/** The help desk's admin, signed in first by every spec. */
const AGATHE = { email: 'agathe.roy@help-desk.example', password: PASSWORD } as const

/** Insert a row with SQL, which starts no record automation, and answer its id. */
const insertRow = async (
  executeQuery: ExecuteQueryFn,
  table: string,
  values: Readonly<Record<string, string>>
): Promise<string> => {
  const columns = Object.keys(values)
  const { rows } = await executeQuery(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(', ')}) RETURNING id`,
    Object.values(values)
  )
  return String(rows[0].id)
}

/** The thread of a record, oldest first, as the signed-in caller reads it. */
const threadOf = async (
  request: APIRequestContext,
  table: string,
  recordId: string
): Promise<readonly ThreadComment[]> => {
  // Oldest first, as a thread reads; the comments API lists newest first by default.
  const response = await request.get(
    `/api/tables/${table}/records/${recordId}/comments?sort=createdAt:asc`
  )
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { comments: readonly ThreadComment[] }).comments
}

/** Post a comment through the comments API as the signed-in person. */
const postComment = async (
  request: APIRequestContext,
  table: string,
  recordId: string,
  body: Readonly<Record<string, unknown>>
): Promise<ThreadComment> => {
  const response = await request.post(`/api/tables/${table}/records/${recordId}/comments`, {
    data: body,
  })
  expect(response.status(), await response.text()).toBe(201)
  return ((await response.json()) as { comment: ThreadComment }).comment
}

/** Start a webhook-triggered automation with `body`. */
const callWebhook = async (
  request: APIRequestContext,
  automation: string,
  body: Readonly<Record<string, unknown>>
): Promise<void> => {
  await request.post(`/api/automations/${automation}/webhook`, { data: body })
}

/** Runs of an automation, oldest first, once `count` of them have ended. */
const settledRuns = async (executeQuery: ExecuteQueryFn, automation: string, count: number) => {
  await expect
    .poll(async () => {
      const runs = await findAutomationRunsByName(executeQuery, automation)
      return runs.filter((run) => !['queued', 'running'].includes(String(run.status))).length
    })
    .toBeGreaterThanOrEqual(count)
  return (await findAutomationRunsByName(executeQuery, automation)).toReversed()
}

/** The output a run's step recorded, parsed. */
const stepOutput = async (
  executeQuery: ExecuteQueryFn,
  runId: string,
  step: string
): Promise<Record<string, unknown>> => {
  const steps = await findRunSteps(executeQuery, runId)
  const found = steps.find((candidate) => candidate.actionName === step)
  expect(found, `step ${step} of run ${runId}`).toBeDefined()
  const { output } = found!
  return (typeof output === 'string' ? JSON.parse(output) : output) as Record<string, unknown>
}

/**
 * Northwind's billing app: an automation posts a note, as the system, on every
 * new invoice; the invoice page draws the invoice's thread.
 */
const NORTHWIND_BILLING = {
  name: 'northwind-billing',
  displayName: 'Northwind Billing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [text(1, 'number')],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        comment: 'authenticated',
      },
    },
  ],
  automations: [
    {
      name: 'post',
      trigger: { type: 'record', table: 'invoices', events: ['create'] },
      actions: [
        {
          name: 'c',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'invoices',
            recordId: '{{trigger.record.id}}',
            content: 'Invoice issued and sent to the client.',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'invoice',
      path: '/invoice',
      components: [
        { type: 'text', element: 'h1', content: 'INV-1041' },
        { type: 'comments', table: 'invoices', recordId: '1' },
      ],
    },
    {
      // The invoices as a conversation: one turn per invoice, its comments as
      // the turn's replies (-014: the reply summary and the sheet it opens)
      name: 'invoice-feed',
      path: '/invoices',
      components: [
        {
          type: 'message-scroller',
          height: '320px',
          props: { 'data-testid': 'invoice-feed' },
          dataSource: { table: 'invoices' },
          children: [
            {
              type: 'message',
              replies: true,
              children: [{ type: 'bubble', content: '$record.number' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/** An invoice created, its note posted by the app, then read through the API and the thread. */
async function expectInvoiceNoteSignedByTheApp({
  page,
  request,
}: {
  readonly page: Page
  readonly request: APIRequestContext
}): Promise<void> {
  // WHEN: an invoice is created, and the automation posts its note
  const created = await request.post('/api/tables/invoices/records', {
    data: { fields: { number: 'INV-1041' } },
  })
  expect(created.ok(), await created.text()).toBe(true)
  await expect.poll(async () => (await threadOf(request, 'invoices', '1')).length).toBe(1)

  // THEN: the API returns the note as the app's: no account, no guest name,
  // and marked as posted by the app
  const listed = await request.get('/api/tables/invoices/records/1/comments')
  const [note] = ((await listed.json()) as { comments: readonly Record<string, unknown>[] })
    .comments
  expect(note?.['content']).toBe('Invoice issued and sent to the client.')
  expect(note?.['userId']).toBeNull()
  expect(note?.['guestName'] ?? null).toBeNull()
  expect(note?.['postedByApp']).toBe(true)

  // AND: the thread draws it under the app's name, with its initial
  await page.goto('/invoice')
  const row = page.locator('[data-testid="comment"]', {
    hasText: 'Invoice issued and sent to the client.',
  })
  await expect(row).toBeVisible()
  await expect(row.locator('.comments-author')).toHaveText('Northwind Billing')
  await expect(row.locator('[data-slot="avatar-fallback"]')).toHaveText('N')
  await expect(row.getByText('Anonymous')).toHaveCount(0)
}

/**
 * The invoice's note, posted by the app, read where a conversation draws it:
 * the reply summary under the invoice's turn, then the sheet that summary opens.
 */
async function expectAppReplySignedInTheSheet(page: Page): Promise<void> {
  // WHEN: the invoices are read as a conversation
  await page.goto('/invoices')
  const summary = page.getByTestId('invoice-feed').getByRole('button', { name: /1 reply/ })
  await expect(summary).toBeVisible()

  // THEN: the summary names the app among the last repliers
  await expect(summary.locator('[title="Northwind Billing"]')).toHaveCount(1)

  // WHEN: the summary is opened
  await summary.click()
  const sheet = page.getByRole('dialog')
  const row = sheet.locator('[data-testid="comment"]', {
    hasText: 'Invoice issued and sent to the client.',
  })
  await expect(row).toBeVisible()

  // THEN: the sheet's thread signs the note with the app's name and initial
  await expect(row.locator('.comments-author')).toHaveText('Northwind Billing')
  await expect(row.locator('[data-slot="avatar-fallback"]')).toHaveText('N')
  await expect(sheet.getByText('Anonymous')).toHaveCount(0)
}

test.describe('US-AUTOMATIONS-ACTIONS-COMMENT: Comment Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-COMMENT-001: comment/create as the system posts a published comment with no author account on the record thread, and a later step reads its id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a request mirrored from GitHub issue #418, and the help desk's
      // GitHub sync, which posts each issue comment on the request's thread
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const requestId = await insertRow(executeQuery, 'requests', {
        title: 'Export to CSV drops accents (GitHub #418)',
      })

      // WHEN: GitHub delivers a comment written on the issue
      await callWebhook(request, 'github-comment-sync', {
        request_id: requestId,
        comment: { body: 'Reproduced on 0.39.1 with a file named Société.csv.' },
      })

      // THEN: the comment is on the request's thread, published, and written
      // by the app — no account, no guest name
      await expect.poll(async () => (await threadOf(request, 'requests', requestId)).length).toBe(1)
      const [mirrored] = await threadOf(request, 'requests', requestId)
      expect(mirrored?.content).toBe('Reproduced on 0.39.1 with a file named Société.csv.')
      expect(mirrored?.status).toBe('approved')
      expect(mirrored?.userId).toBeNull()
      expect(mirrored?.guestName ?? null).toBeNull()
      const { rows } = await executeQuery(
        `SELECT user_id, guest_name FROM system.record_comments WHERE id = $1`,
        [mirrored?.id]
      )
      expect(rows).toEqual([{ user_id: null, guest_name: null }])

      // AND: the next step read the new comment's id and status
      await expect
        .poll(async () => (await executeQuery(`SELECT comment_id, status FROM mirror_log`)).rows)
        .toEqual([{ comment_id: mirrored?.id, status: 'approved' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-002: comment/create as the triggering user posts the comment in their name when they may comment, and fails with Resource not found, writing nothing, on a table they may not comment on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: the help desk, where filing a request posts its message as the
      // requester's own first comment; Inès is staff (member), Hugo a viewer —
      // he may file and read requests, but not comment on them
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const ines = { email: 'ines.morel@help-desk.example', name: 'Inès Morel', role: 'member' }
      const hugo = { email: 'hugo.petit@help-desk.example', name: 'Hugo Petit', role: 'viewer' }
      const inesId = await createAccount(request, ines)
      await createAccount(request, hugo)

      // WHEN: Hugo files a request…
      await signIn({ email: hugo.email, password: PASSWORD })
      const hugoRequest = await (
        await request.post('/api/tables/requests/records', {
          data: { fields: { title: 'Badge reader', message: 'My badge stopped working.' } },
        })
      ).json()

      // …and so does Inès
      await signIn({ email: ines.email, password: PASSWORD })
      const inesRequest = await (
        await request.post('/api/tables/requests/records', {
          data: { fields: { title: 'Laptop', message: 'The new laptop has no French keyboard.' } },
        })
      ).json()

      // THEN: Inès's thread opens with her own message, in her name
      await signIn(AGATHE)
      await expect
        .poll(async () => (await threadOf(request, 'requests', String(inesRequest.id))).length)
        .toBe(1)
      const [first] = await threadOf(request, 'requests', String(inesRequest.id))
      expect(first?.content).toBe('The new laptop has no French keyboard.')
      expect(first?.userId).toBe(inesId)
      expect(first?.user?.name).toBe('Inès Morel')

      // AND: Hugo's run was refused as the comments API refuses him, and his
      // request's thread stays empty
      const runs = await settledRuns(executeQuery, 'first-message', 2)
      const refused = runs.filter((run) => run.status === 'failed')
      expect(refused).toHaveLength(1)
      expect(String(refused[0]?.error)).toContain('Resource not found')
      expect(await threadOf(request, 'requests', String(hugoRequest.id))).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-003: comment/create judges the rendered content as a posted comment is judged: empty or over 10,000 characters fails the step, and nothing is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a mirrored request, and its GitHub sync
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const requestId = await insertRow(executeQuery, 'requests', {
        title: 'Slow search on large tables (GitHub #431)',
      })

      // WHEN: GitHub delivers a comment with an empty body, one pasting a
      // 10,001-character log, and an ordinary one
      const pastedLog = `Trace: ${'select * from records where … '.repeat(334)}`.slice(0, 10_001)
      expect(pastedLog).toHaveLength(10_001)
      for (const body of ['', pastedLog, 'Indexing the title column fixed it here.']) {
        await callWebhook(request, 'github-comment-sync', {
          request_id: requestId,
          comment: { body },
        })
      }

      // THEN: the empty and the oversized comment each failed their run…
      const runs = await settledRuns(executeQuery, 'github-comment-sync', 3)
      expect(runs.map((run) => run.status)).toEqual(['failed', 'failed', 'completed'])
      expect(String(runs[0]?.error)).toMatch(/content/i)
      expect(String(runs[1]?.error)).toMatch(/10,?000/)

      // …and the thread holds the ordinary one only
      const thread = await threadOf(request, 'requests', requestId)
      expect(thread.map((comment) => comment.content)).toEqual([
        'Indexing the title column fixed it here.',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-004: a reply must answer a top-level comment of the same record: a reply to a reply is refused, and a parent from another record thread fails as a missing one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two requests; on the first, a question and a reply to it; on
      // the second, an unrelated comment
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const vpn = await insertRow(executeQuery, 'requests', { title: 'VPN drops every hour' })
      const printer = await insertRow(executeQuery, 'requests', { title: 'Printer on floor 2' })
      const question = await postComment(request, 'requests', vpn, {
        content: 'Which client version are you on?',
      })
      const answer = await postComment(request, 'requests', vpn, {
        content: 'Version 5.2, on Windows.',
        parentCommentId: question.id,
      })
      const elsewhere = await postComment(request, 'requests', printer, {
        content: 'Toner ordered.',
      })

      // WHEN: the automation replies to the reply, then to the printer's
      // comment on the VPN request, then to the question
      for (const parent of [answer.id, elsewhere.id, question.id]) {
        await callWebhook(request, 'post-reply', {
          request_id: vpn,
          parent_id: parent,
          content: `Following up on ${parent}.`,
        })
      }

      // THEN: the reply to a reply is refused for its nesting, the parent from
      // another thread as a missing comment…
      const runs = await settledRuns(executeQuery, 'post-reply', 3)
      expect(runs.map((run) => run.status)).toEqual(['failed', 'failed', 'completed'])
      expect(String(runs[0]?.error)).toMatch(/reply to a reply/i)
      expect(String(runs[1]?.error)).toContain('Resource not found')

      // …and only the reply to the question joined the thread, under it
      const thread = await threadOf(request, 'requests', vpn)
      const automationReplies = thread.filter((comment) => comment.userId === null)
      expect(automationReplies).toHaveLength(1)
      expect(automationReplies[0]?.parentCommentId).toBe(question.id)
      expect(await threadOf(request, 'requests', printer)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-005: neither the rate limit nor the spam heuristics apply to an automation comment, while the table manual moderation still queues it as pending',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a support ticket whose table rejects comments naming a casino
      // and takes five comments a minute from one address, and a product review
      // whose table holds every new comment for moderation
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const ticket = await insertRow(executeQuery, 'support_tickets', {
        subject: 'Partnership enquiry from Casino Lumière',
      })
      const review = await insertRow(executeQuery, 'reviews', { product: 'Desk lamp L2' })

      // Positive control: a person posting the same words IS rejected here
      const personal = await postComment(request, 'support_tickets', ticket, {
        content: 'Forwarding the casino partnership request.',
      })
      expect(personal.status).toBe('rejected')

      // WHEN: the CRM sync posts six notes naming the casino within the
      // minute — past the per-address limit…
      for (const n of [1, 2, 3, 4, 5, 6]) {
        await callWebhook(request, 'sync-ticket-note', {
          ticket_id: ticket,
          content: `CRM note ${String(n)}: Casino Lumière asked for a quote.`,
        })
      }
      // …and a review is imported from the marketplace
      await callWebhook(request, 'import-review', {
        review_id: review,
        content: 'Bright enough for reading, the clamp is a bit loose.',
      })

      // THEN: all six notes are published — no rate limit, no blocked words
      await expect
        .poll(async () =>
          (await threadOf(request, 'support_tickets', ticket))
            .filter((comment) => comment.userId === null)
            .map((comment) => comment.status)
        )
        .toEqual(['approved', 'approved', 'approved', 'approved', 'approved', 'approved'])

      // AND: the review waits for a moderator, as the table says
      await expect
        .poll(async () => (await threadOf(request, 'reviews', review)).map((c) => c.status))
        .toEqual(['pending'])
      await expect
        .poll(async () => (await executeQuery(`SELECT status FROM mirror_log`)).rows)
        .toEqual([{ status: 'pending' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-006: a published comment from an automation starts the table comment automations, and the people it mentions reach them only when they can read the record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a vendor thread only staff may read, Bastien (a member, staff)
      // and Chloé (a viewer, not staff)
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const bastien = await createAccount(request, {
        email: 'bastien.leroy@help-desk.example',
        name: 'Bastien Leroy',
        role: 'member',
      })
      const chloe = await createAccount(request, {
        email: 'chloe.marchand@help-desk.example',
        name: 'Chloé Marchand',
        role: 'viewer',
      })
      const thread = await insertRow(executeQuery, 'vendor_threads', { vendor: 'Papeterie Durand' })

      // WHEN: the renewal reminder briefs the thread, mentioning Bastien in
      // its text and Chloé in its mention list
      await callWebhook(request, 'brief-vendor-thread', {
        thread_id: thread,
        buyer_id: bastien,
        observer_id: chloe,
      })

      // THEN: the comment started the thread's comment automation, which
      // heard of Bastien only — Chloé cannot read the thread — and of no
      // author address, since the app wrote it
      await expect
        .poll(
          async () =>
            (await executeQuery(`SELECT mentions_csv, author_email FROM mention_log`)).rows
        )
        .toEqual([{ mentions_csv: bastien, author_email: '' }])
      expect(await countRunsByName(executeQuery, 'notify-mentions')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-007: a comment automation that writes a comment re-triggering itself stops at the depth limit: four automation comments are written, and the run refused at the limit fails naming the limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a thread whose comment automation answers every comment with a
      // comment of its own — which is itself a comment on the thread
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const topic = await insertRow(executeQuery, 'echo_threads', { topic: 'Office move in May' })

      // WHEN: a person posts on it
      await postComment(request, 'echo_threads', topic, { content: 'Movers booked for the 14th.' })

      // THEN: the chain ran four automation writes deep (the positive
      // control) and then stopped: five runs, the last one refused
      const runs = await settledRuns(executeQuery, 'echo-reply', 5)
      await new Promise((resolve) => setTimeout(resolve, 2000))
      expect(await countRunsByName(executeQuery, 'echo-reply')).toBe(5)
      expect(runs.map((run) => run.status)).toEqual([
        'completed',
        'completed',
        'completed',
        'completed',
        'failed',
      ])
      expect(String(runs[4]?.error)).toMatch(
        /Stopped a comment loop: this comment on 'echo_threads' would start its comment automations 5 automation writes deep, past the depth limit of 4\./
      )

      // AND: the thread holds the person's comment and the four the chain wrote
      const thread = await threadOf(request, 'echo_threads', topic)
      expect(thread).toHaveLength(5)
      expect(thread.filter((comment) => comment.userId === null)).toHaveLength(4)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-008: comment/list as the system reads every comment not deleted, pending ones included, with its status and no author email; as the triggering user it reads the published comments only, and nothing on a record they may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a request with three comments by Inès, staff — one still
      // published, one sent back to moderation, one deleted — and a private
      // request only admins may read
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      await createAccount(request, {
        email: 'ines.morel@help-desk.example',
        name: 'Inès Morel',
        role: 'member',
      })
      const privateRef = await insertRow(executeQuery, 'private_requests', {
        title: 'Salary review',
      })
      const requestId = await insertRow(executeQuery, 'requests', {
        title: 'New starter onboarding',
        private_ref: privateRef,
      })
      await postComment(request, 'private_requests', privateRef, { content: 'Budget approved.' })
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      const published = await postComment(request, 'requests', requestId, {
        content: 'Desk and badge ready.',
      })
      const queued = await postComment(request, 'requests', requestId, {
        content: 'Laptop arrives Tuesday.',
      })
      const deleted = await postComment(request, 'requests', requestId, {
        content: 'Wrong thread, ignore.',
      })
      await executeQuery(`UPDATE system.record_comments SET status = 'pending' WHERE id = $1`, [
        queued.id,
      ])
      const removal = await request.delete(
        `/api/tables/requests/records/${requestId}/comments/${deleted.id}`
      )
      expect(removal.status()).toBe(204)

      // WHEN: the digest reads the thread as the system…
      await callWebhook(request, 'thread-digest', { request_id: requestId })
      // …and Inès moves the request on, which reads it as her
      const moved = await request.patch(`/api/tables/requests/records/${requestId}`, {
        data: { fields: { status: 'in progress' } },
      })
      expect(moved.ok(), await moved.text()).toBe(true)

      // THEN: the system read both live comments, each with its status, and
      // not the deleted one — and no author address anywhere in the output
      const [digest] = await settledRuns(executeQuery, 'thread-digest', 1)
      const systemRead = await stepOutput(executeQuery, String(digest?.id), 'thread')
      const systemComments = systemRead['comments'] as ReadonlyArray<Record<string, unknown>>
      expect(systemComments.map((comment) => [comment['id'], comment['status']])).toEqual([
        [published.id, 'approved'],
        [queued.id, 'pending'],
      ])
      expect(systemRead['count']).toBe(2)
      expect(systemComments[0]?.['author']).toEqual({
        id: published.userId,
        name: 'Inès Morel',
      })
      expect(JSON.stringify(systemRead)).not.toContain('ines.morel@help-desk.example')

      // AND: as Inès, the run read the published comment only, and the private
      // request's thread was refused like a missing record
      const [review] = await settledRuns(executeQuery, 'review-status-change', 1)
      const ownRead = await stepOutput(executeQuery, String(review?.id), 'ownThread')
      expect(
        (ownRead['comments'] as ReadonlyArray<Record<string, unknown>>).map((c) => c['id'])
      ).toEqual([published.id])
      const steps = await findRunSteps(executeQuery, String(review?.id))
      const privateStep = steps.find((step) => step.actionName === 'privateThread')
      expect(privateStep?.status).toBe('failed')
      expect(String(privateStep?.error)).toContain('Resource not found')
      expect(JSON.stringify(privateStep?.output ?? null)).not.toContain('Budget approved.')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-009: comment/delete as the triggering user deletes their own comment and refuses another person comment; as the system it deletes any comment of the thread; a comment id from another thread fails as a missing one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a request on which Inès and Jules, both staff, each commented,
      // and another request with a comment of its own
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      await createAccount(request, {
        email: 'ines.morel@help-desk.example',
        name: 'Inès Morel',
        role: 'member',
      })
      await createAccount(request, {
        email: 'jules.fabre@help-desk.example',
        name: 'Jules Fabre',
        role: 'member',
      })
      const parking = await insertRow(executeQuery, 'requests', { title: 'Parking badge' })
      const canteen = await insertRow(executeQuery, 'requests', { title: 'Canteen menu' })
      const elsewhere = await postComment(request, 'requests', canteen, {
        content: 'Vegetarian option added.',
      })
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      const inesComment = await postComment(request, 'requests', parking, {
        content: 'Badge requested from facilities.',
      })
      await signIn({ email: 'jules.fabre@help-desk.example', password: PASSWORD })
      const julesComment = await postComment(request, 'requests', parking, {
        content: 'Facilities are closed until Monday.',
      })

      // WHEN: Inès asks the desk to retract Jules's comment, then her own
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      for (const commentId of [julesComment.id, inesComment.id]) {
        const asked = await request.patch(`/api/tables/requests/records/${parking}`, {
          data: { fields: { retract_comment_id: commentId } },
        })
        expect(asked.ok(), await asked.text()).toBe(true)
      }

      // THEN: Jules's comment was not hers to delete, her own was
      const retractions = await settledRuns(executeQuery, 'retract-as-author', 2)
      expect(retractions.map((run) => run.status)).toEqual(['failed', 'completed'])
      expect(String(retractions[0]?.error)).toContain('Resource not found')
      await signIn(AGATHE)
      expect((await threadOf(request, 'requests', parking)).map((c) => c.id)).toEqual([
        julesComment.id,
      ])

      // WHEN: the system purges the canteen's comment through the parking
      // request, then Jules's comment through its own
      for (const commentId of [elsewhere.id, julesComment.id]) {
        await callWebhook(request, 'purge-comment', { request_id: parking, comment_id: commentId })
      }

      // THEN: the comment of another thread was refused as a missing one and
      // stays; Jules's comment, which the system may delete, is gone
      const purges = await settledRuns(executeQuery, 'purge-comment', 2)
      expect(purges.map((run) => run.status)).toEqual(['failed', 'completed'])
      expect(String(purges[0]?.error)).toContain('Resource not found')
      expect(await threadOf(request, 'requests', parking)).toEqual([])
      expect((await threadOf(request, 'requests', canteen)).map((c) => c.id)).toEqual([
        elsewhere.id,
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-010: comment/update replaces the text of a comment, which keeps its id, author, date and place in the thread; as the triggering user it edits their own comment and refuses another person comment',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a request on which Inès posted a status note, then Jules
      // answered it; both are staff (members)
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const inesId = await createAccount(request, {
        email: 'ines.morel@help-desk.example',
        name: 'Inès Morel',
        role: 'member',
      })
      await createAccount(request, {
        email: 'jules.fabre@help-desk.example',
        name: 'Jules Fabre',
        role: 'member',
      })
      const vpn = await insertRow(executeQuery, 'requests', { title: 'VPN drops every hour' })
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      const note = await postComment(request, 'requests', vpn, {
        content: 'Build failed: the VPN client update did not install.',
      })
      await signIn({ email: 'jules.fabre@help-desk.example', password: PASSWORD })
      const answer = await postComment(request, 'requests', vpn, {
        content: 'Same here on the second floor.',
      })
      const { rows: before } = await executeQuery(
        `SELECT created_at FROM system.record_comments WHERE id = $1`,
        [note.id]
      )

      // WHEN: the CI sync corrects the note once the retry passed
      await signIn(AGATHE)
      await callWebhook(request, 'correct-status-note', {
        request_id: vpn,
        comment_id: note.id,
        content: 'Build passed on the second attempt: the VPN client is updated.',
      })

      // THEN: the note shows the new text, still first in the thread, still
      // Inès's, with its id and its date unchanged
      const corrections = await settledRuns(executeQuery, 'correct-status-note', 1)
      expect(corrections.map((run) => run.status)).toEqual(['completed'])
      const thread = await threadOf(request, 'requests', vpn)
      expect(thread.map((comment) => comment.id)).toEqual([note.id, answer.id])
      expect(thread[0]?.content).toBe(
        'Build passed on the second attempt: the VPN client is updated.'
      )
      expect(thread[0]?.userId).toBe(inesId)
      expect(thread[0]?.status).toBe('approved')
      const { rows: after } = await executeQuery(
        `SELECT created_at FROM system.record_comments WHERE id = $1`,
        [note.id]
      )
      expect(String(after[0]?.created_at)).toBe(String(before[0]?.created_at))

      // WHEN: Inès asks the desk to edit Jules's answer, then her own note
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      for (const [commentId, text] of [
        [answer.id, 'Not reproduced on the second floor.'],
        [note.id, 'Build passed; please restart the VPN client.'],
      ] as const) {
        const asked = await request.patch(`/api/tables/requests/records/${vpn}`, {
          data: { fields: { edit_comment_id: commentId, edit_text: text } },
        })
        expect(asked.ok(), await asked.text()).toBe(true)
      }

      // THEN: Jules's answer was not hers to edit and is unchanged; her own
      // note carries her new text
      const edits = await settledRuns(executeQuery, 'edit-as-author', 2)
      expect(edits.map((run) => run.status)).toEqual(['failed', 'completed'])
      expect(String(edits[0]?.error)).toContain('Resource not found')
      await signIn(AGATHE)
      const edited = await threadOf(request, 'requests', vpn)
      expect(edited.map((comment) => comment.content)).toEqual([
        'Build passed; please restart the VPN client.',
        'Same here on the second floor.',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-011: comment/moderate changes a comment moderation status and never its content; as the triggering user it is refused unless they moderate the table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: a product review on the manually moderated reviews table, with
      // two comments Inès posted, both waiting for a moderator
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      await createAccount(request, {
        email: 'ines.morel@help-desk.example',
        name: 'Inès Morel',
        role: 'member',
      })
      const lamp = await insertRow(executeQuery, 'reviews', { product: 'Desk lamp L2' })
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      const praise = await postComment(request, 'reviews', lamp, {
        content: 'Bright enough for reading, the clamp holds well.',
      })
      const rant = await postComment(request, 'reviews', lamp, {
        content: 'Visit cheap-lamps.example for the same lamp at half price.',
      })
      expect([praise.status, rant.status]).toEqual(['pending', 'pending'])

      // WHEN: the marketplace sync approves the first one
      await signIn(AGATHE)
      await callWebhook(request, 'approve-review', { review_id: lamp, comment_id: praise.id })

      // THEN: it is published, its text untouched
      await expect
        .poll(async () => (await threadOf(request, 'reviews', lamp)).map((c) => c.status))
        .toEqual(['approved', 'pending'])
      expect((await threadOf(request, 'reviews', lamp))[0]?.content).toBe(
        'Bright enough for reading, the clamp holds well.'
      )

      // WHEN: Inès, who does not moderate, flags the second one…
      await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
      const flagged = await request.patch(`/api/tables/reviews/records/${lamp}`, {
        data: { fields: { flag_comment_id: rant.id } },
      })
      expect(flagged.ok(), await flagged.text()).toBe(true)

      // THEN: her run is refused and the comment still waits
      const first = await settledRuns(executeQuery, 'hide-flagged-review', 1)
      expect(first.map((run) => run.status)).toEqual(['failed'])
      expect(String(first[0]?.error)).toContain('Resource not found')
      await signIn(AGATHE)
      expect((await threadOf(request, 'reviews', lamp)).map((c) => c.status)).toEqual([
        'approved',
        'pending',
      ])

      // WHEN: Agathe, the admin, flags it in turn (cleared first so the field changes)
      for (const value of ['', rant.id]) {
        const asked = await request.patch(`/api/tables/reviews/records/${lamp}`, {
          data: { fields: { flag_comment_id: value } },
        })
        expect(asked.ok(), await asked.text()).toBe(true)
      }

      // THEN: the comment is rejected, and its text is unchanged
      await expect
        .poll(async () => (await threadOf(request, 'reviews', lamp)).map((c) => c.status))
        .toEqual(['approved', 'rejected'])
      expect((await threadOf(request, 'reviews', lamp))[1]?.content).toBe(
        'Visit cheap-lamps.example for the same lamp at half price.'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMMENT-012: comment/update judges the rendered text as a posted comment is judged, and update or moderate on a comment of another record thread fails as a missing one; nothing changes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two requests, each with one comment posted by the admin, and a
      // queued review on another record
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const printer = await insertRow(executeQuery, 'requests', { title: 'Printer jams on A3' })
      const canteen = await insertRow(executeQuery, 'requests', { title: 'Canteen menu' })
      const note = await postComment(request, 'requests', printer, {
        content: 'Technician booked for Tuesday.',
      })
      const elsewhere = await postComment(request, 'requests', canteen, {
        content: 'Vegetarian option added.',
      })
      const lamp = await insertRow(executeQuery, 'reviews', { product: 'Desk lamp L2' })
      const chair = await insertRow(executeQuery, 'reviews', { product: 'Office chair C4' })
      const queued = await postComment(request, 'reviews', chair, { content: 'Comfortable.' })

      // WHEN: the sync sends an empty correction, a 10,001-character one, and
      // one aimed at the canteen's comment through the printer request
      const pastedLog = `Trace: ${'paper path sensor 3 blocked … '.repeat(334)}`.slice(0, 10_001)
      expect(pastedLog).toHaveLength(10_001)
      for (const [commentId, content] of [
        [note.id, ''],
        [note.id, pastedLog],
        [elsewhere.id, 'Moved to the canteen thread by mistake.'],
      ] as const) {
        await callWebhook(request, 'correct-status-note', {
          request_id: printer,
          comment_id: commentId,
          content,
        })
      }
      // …and approves the chair's review through the lamp's thread
      await callWebhook(request, 'approve-review', { review_id: lamp, comment_id: queued.id })

      // THEN: every run failed, each for its own reason
      const corrections = await settledRuns(executeQuery, 'correct-status-note', 3)
      expect(corrections.map((run) => run.status)).toEqual(['failed', 'failed', 'failed'])
      expect(String(corrections[0]?.error)).toMatch(/content/i)
      expect(String(corrections[1]?.error)).toMatch(/10,?000/)
      expect(String(corrections[2]?.error)).toContain('Resource not found')
      const approvals = await settledRuns(executeQuery, 'approve-review', 1)
      expect(approvals.map((run) => run.status)).toEqual(['failed'])
      expect(String(approvals[0]?.error)).toContain('Resource not found')

      // AND: nothing changed on any thread
      expect((await threadOf(request, 'requests', printer)).map((c) => c.content)).toEqual([
        'Technician booked for Tuesday.',
      ])
      expect((await threadOf(request, 'requests', canteen)).map((c) => c.content)).toEqual([
        'Vegetarian option added.',
      ])
      expect((await threadOf(request, 'reviews', chair)).map((c) => c.status)).toEqual([
        queued.status,
      ])
    }
  )

  // ============================================================================
  // APP-AUTOMATION-ACTION-COMMENT-013 — a comment the app writes is signed by the app (DEC-1819)
  //
  // A `comment/create` step running as the system stores no account and no guest name; the thread
  // reads the app's name. A step does not post as a named account (DEC-1819): `runAs:
  // triggering-user` is the legitimate case, and
  // -002 covers it.
  //
  // Its own boot, not HELP_DESK's: the app's name is the subject, and HELP_DESK draws no page.
  // The step runs under a record trigger rather than `config-applied` (whose run starts before
  // any invoice exists).
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-COMMENT-013: a comment a comment/create step posts as the system is drawn under the app’s name and its initial, never « Anonymous », and the comments API marks it as the app’s',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Northwind's billing app, whose automation posts a note on every
      // new invoice with the default runAs (the system), and an invoice page
      // drawing the invoice's thread
      await startServerWithSchema(NORTHWIND_BILLING)
      await createAuthenticatedAdmin(AGATHE)

      // WHEN: an invoice is created, and the automation posts its note
      // THEN: the API marks the note as the app's, and the thread signs it with the app's name
      await expectInvoiceNoteSignedByTheApp({ page, request })
    }
  )

  // ============================================================================
  // APP-AUTOMATION-ACTION-COMMENT-014 — the app signs its comment wherever a comment is drawn
  // (DEC-1823)
  //
  // -013 reads the note, signed with the app's name, in the thread a `comments` component draws.
  // A conversation draws the same comment twice more: the reply summary under a turn names the
  // last repliers, and pressing it opens the record's thread in a sheet. Both sign the note with
  // the app's name.
  //
  // Same boot as -013.
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-COMMENT-014: a comment the app wrote is signed with the app’s name in a conversation too: the reply summary names the app among the last repliers, and the sheet it opens draws the comment under the app’s name and initial, never « Anonymous »',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Northwind's billing app, whose automation posts a note on every
      // new invoice as the app, an invoice created and its note posted, and the
      // invoices read as a conversation whose turns draw their replies
      await startServerWithSchema(NORTHWIND_BILLING)
      await createAuthenticatedAdmin(AGATHE)
      await expectInvoiceNoteSignedByTheApp({ page, request })

      // WHEN: the conversation is opened, then the invoice's reply summary
      // THEN: the summary and the sheet sign the note with the app's name
      await expectAppReplySignedInTheSheet(page)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot of HELP_DESK serves every step; each step works on its own records,
  // and reads only the runs and log rows it caused.
  // Generated from the @spec tests; the last step boots its own app.
  // ============================================================================

  test(
    'APP-AUTOMATION-ACTION-COMMENT-REGRESSION: an automation posts, reads and deletes comments on a thread, as the app and as the person',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      await startServerWithSchema(HELP_DESK)
      await createAuthenticatedAdmin(AGATHE)
      const inesId = await createAccount(request, {
        email: 'ines.morel@help-desk.example',
        name: 'Inès Morel',
        role: 'member',
      })
      await createAccount(request, {
        email: 'hugo.petit@help-desk.example',
        name: 'Hugo Petit',
        role: 'viewer',
      })
      await createAccount(request, {
        email: 'jules.fabre@help-desk.example',
        name: 'Jules Fabre',
        role: 'member',
      })
      const bastien = await createAccount(request, {
        email: 'bastien.leroy@help-desk.example',
        name: 'Bastien Leroy',
        role: 'member',
      })
      const chloe = await createAccount(request, {
        email: 'chloe.marchand@help-desk.example',
        name: 'Chloé Marchand',
        role: 'viewer',
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-001: the system posts a published, authorless comment', async () => {
        const requestId = await insertRow(executeQuery, 'requests', {
          title: 'Export to CSV drops accents (GitHub #418)',
        })
        await callWebhook(request, 'github-comment-sync', {
          request_id: requestId,
          comment: { body: 'Reproduced on 0.39.1 with a file named Société.csv.' },
        })
        await expect
          .poll(async () => (await threadOf(request, 'requests', requestId)).length)
          .toBe(1)
        const [mirrored] = await threadOf(request, 'requests', requestId)
        expect(mirrored?.status).toBe('approved')
        expect(mirrored?.userId).toBeNull()
        const { rows } = await executeQuery(
          `SELECT user_id, guest_name FROM system.record_comments WHERE id = $1`,
          [mirrored?.id]
        )
        expect(rows).toEqual([{ user_id: null, guest_name: null }])
        await expect
          .poll(async () => (await executeQuery(`SELECT comment_id, status FROM mirror_log`)).rows)
          .toContainEqual({ comment_id: mirrored?.id, status: 'approved' })
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-003: empty or oversized content fails the step', async () => {
        const requestId = await insertRow(executeQuery, 'requests', {
          title: 'Slow search on large tables (GitHub #431)',
        })
        const pastedLog = `Trace: ${'select * from records where … '.repeat(334)}`.slice(0, 10_001)
        for (const body of ['', pastedLog, 'Indexing the title column fixed it here.']) {
          await callWebhook(request, 'github-comment-sync', {
            request_id: requestId,
            comment: { body },
          })
        }
        // The first run of this automation was the previous step's
        const runs = (await settledRuns(executeQuery, 'github-comment-sync', 4)).slice(-3)
        expect(runs.map((run) => run.status)).toEqual(['failed', 'failed', 'completed'])
        expect(String(runs[1]?.error)).toMatch(/10,?000/)
        expect((await threadOf(request, 'requests', requestId)).map((c) => c.content)).toEqual([
          'Indexing the title column fixed it here.',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-004: a reply answers a top-level comment of its own thread', async () => {
        const vpn = await insertRow(executeQuery, 'requests', { title: 'VPN drops every hour' })
        const printer = await insertRow(executeQuery, 'requests', { title: 'Printer on floor 2' })
        const question = await postComment(request, 'requests', vpn, {
          content: 'Which client version are you on?',
        })
        const answer = await postComment(request, 'requests', vpn, {
          content: 'Version 5.2, on Windows.',
          parentCommentId: question.id,
        })
        const elsewhere = await postComment(request, 'requests', printer, {
          content: 'Toner ordered.',
        })
        for (const parent of [answer.id, elsewhere.id, question.id]) {
          await callWebhook(request, 'post-reply', {
            request_id: vpn,
            parent_id: parent,
            content: `Following up on ${parent}.`,
          })
        }
        const runs = await settledRuns(executeQuery, 'post-reply', 3)
        expect(runs.map((run) => run.status)).toEqual(['failed', 'failed', 'completed'])
        expect(String(runs[0]?.error)).toMatch(/reply to a reply/i)
        expect(String(runs[1]?.error)).toContain('Resource not found')
        const replies = (await threadOf(request, 'requests', vpn)).filter((c) => c.userId === null)
        expect(replies.map((c) => c.parentCommentId)).toEqual([question.id])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-005: no rate limit or spam heuristics, moderation still applies', async () => {
        const ticket = await insertRow(executeQuery, 'support_tickets', {
          subject: 'Partnership enquiry from Casino Lumière',
        })
        const review = await insertRow(executeQuery, 'reviews', { product: 'Desk lamp L2' })
        const personal = await postComment(request, 'support_tickets', ticket, {
          content: 'Forwarding the casino partnership request.',
        })
        expect(personal.status).toBe('rejected')
        for (const n of [1, 2, 3, 4, 5, 6]) {
          await callWebhook(request, 'sync-ticket-note', {
            ticket_id: ticket,
            content: `CRM note ${String(n)}: Casino Lumière asked for a quote.`,
          })
        }
        await callWebhook(request, 'import-review', {
          review_id: review,
          content: 'Bright enough for reading, the clamp is a bit loose.',
        })
        await expect
          .poll(async () =>
            (await threadOf(request, 'support_tickets', ticket))
              .filter((comment) => comment.userId === null)
              .map((comment) => comment.status)
          )
          .toEqual(['approved', 'approved', 'approved', 'approved', 'approved', 'approved'])
        await expect
          .poll(async () => (await threadOf(request, 'reviews', review)).map((c) => c.status))
          .toEqual(['pending'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-006: the comment reaches comment automations, mentions only readers', async () => {
        const thread = await insertRow(executeQuery, 'vendor_threads', {
          vendor: 'Papeterie Durand',
        })
        await callWebhook(request, 'brief-vendor-thread', {
          thread_id: thread,
          buyer_id: bastien,
          observer_id: chloe,
        })
        await expect
          .poll(
            async () =>
              (await executeQuery(`SELECT mentions_csv, author_email FROM mention_log`)).rows
          )
          .toEqual([{ mentions_csv: bastien, author_email: '' }])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-007: a self-answering comment automation stops at the depth limit', async () => {
        const topic = await insertRow(executeQuery, 'echo_threads', { topic: 'Office move in May' })
        await postComment(request, 'echo_threads', topic, {
          content: 'Movers booked for the 14th.',
        })
        const runs = await settledRuns(executeQuery, 'echo-reply', 5)
        await new Promise((resolve) => setTimeout(resolve, 2000))
        expect(await countRunsByName(executeQuery, 'echo-reply')).toBe(5)
        expect(String(runs[4]?.error)).toMatch(/past the depth limit of 4\./)
        expect(
          (await threadOf(request, 'echo_threads', topic)).filter((c) => c.userId === null)
        ).toHaveLength(4)
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-002: the triggering user comments in their own name, or not at all', async () => {
        await signIn({ email: 'hugo.petit@help-desk.example', password: PASSWORD })
        const hugoRequest = await (
          await request.post('/api/tables/requests/records', {
            data: { fields: { title: 'Badge reader', message: 'My badge stopped working.' } },
          })
        ).json()
        await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
        const inesRequest = await (
          await request.post('/api/tables/requests/records', {
            data: {
              fields: { title: 'Laptop', message: 'The new laptop has no French keyboard.' },
            },
          })
        ).json()
        await signIn(AGATHE)
        const runs = await settledRuns(executeQuery, 'first-message', 2)
        expect(runs.filter((run) => run.status === 'failed')).toHaveLength(1)
        const [first] = await threadOf(request, 'requests', String(inesRequest.id))
        expect(first?.userId).toBe(inesId)
        expect(first?.user?.name).toBe('Inès Morel')
        expect(await threadOf(request, 'requests', String(hugoRequest.id))).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-008: list as the system and as the triggering user', async () => {
        const privateRef = await insertRow(executeQuery, 'private_requests', {
          title: 'Salary review',
        })
        const requestId = await insertRow(executeQuery, 'requests', {
          title: 'New starter onboarding',
          private_ref: privateRef,
        })
        await postComment(request, 'private_requests', privateRef, {
          content: 'Budget approved.',
        })
        await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
        const published = await postComment(request, 'requests', requestId, {
          content: 'Desk and badge ready.',
        })
        const queued = await postComment(request, 'requests', requestId, {
          content: 'Laptop arrives Tuesday.',
        })
        await executeQuery(`UPDATE system.record_comments SET status = 'pending' WHERE id = $1`, [
          queued.id,
        ])
        await callWebhook(request, 'thread-digest', { request_id: requestId })
        const moved = await request.patch(`/api/tables/requests/records/${requestId}`, {
          data: { fields: { status: 'in progress' } },
        })
        expect(moved.ok(), await moved.text()).toBe(true)
        const [digest] = await settledRuns(executeQuery, 'thread-digest', 1)
        const systemRead = await stepOutput(executeQuery, String(digest?.id), 'thread')
        expect(
          (systemRead['comments'] as ReadonlyArray<Record<string, unknown>>).map((c) => c['status'])
        ).toEqual(['approved', 'pending'])
        expect(JSON.stringify(systemRead)).not.toContain('ines.morel@help-desk.example')
        const [review] = await settledRuns(executeQuery, 'review-status-change', 1)
        const ownRead = await stepOutput(executeQuery, String(review?.id), 'ownThread')
        expect(
          (ownRead['comments'] as ReadonlyArray<Record<string, unknown>>).map((c) => c['id'])
        ).toEqual([published.id])
        const steps = await findRunSteps(executeQuery, String(review?.id))
        expect(steps.find((step) => step.actionName === 'privateThread')?.status).toBe('failed')
        await signIn(AGATHE)
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-009: delete under the author rules, and as the system', async () => {
        const parking = await insertRow(executeQuery, 'requests', { title: 'Parking badge' })
        const canteen = await insertRow(executeQuery, 'requests', { title: 'Canteen menu' })
        const elsewhere = await postComment(request, 'requests', canteen, {
          content: 'Vegetarian option added.',
        })
        await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
        const inesComment = await postComment(request, 'requests', parking, {
          content: 'Badge requested from facilities.',
        })
        await signIn({ email: 'jules.fabre@help-desk.example', password: PASSWORD })
        const julesComment = await postComment(request, 'requests', parking, {
          content: 'Facilities are closed until Monday.',
        })
        await signIn({ email: 'ines.morel@help-desk.example', password: PASSWORD })
        for (const commentId of [julesComment.id, inesComment.id]) {
          await request.patch(`/api/tables/requests/records/${parking}`, {
            data: { fields: { retract_comment_id: commentId } },
          })
        }
        const retractions = await settledRuns(executeQuery, 'retract-as-author', 2)
        expect(retractions.map((run) => run.status)).toEqual(['failed', 'completed'])
        await signIn(AGATHE)
        for (const commentId of [elsewhere.id, julesComment.id]) {
          await callWebhook(request, 'purge-comment', {
            request_id: parking,
            comment_id: commentId,
          })
        }
        const purges = await settledRuns(executeQuery, 'purge-comment', 2)
        expect(purges.map((run) => run.status)).toEqual(['failed', 'completed'])
        expect(await threadOf(request, 'requests', parking)).toEqual([])
        expect((await threadOf(request, 'requests', canteen)).map((c) => c.id)).toEqual([
          elsewhere.id,
        ])
      })

      const asInes = { email: 'ines.morel@help-desk.example', password: PASSWORD }
      const asJules = { email: 'jules.fabre@help-desk.example', password: PASSWORD }

      await test.step('APP-AUTOMATION-ACTION-COMMENT-010: comment/update replaces the text of a comment, which keeps its id, author, date and place in the thread; as the triggering user it edits their own comment and refuses another person comment', async () => {
        const vpn = await insertRow(executeQuery, 'requests', { title: 'VPN drops every hour' })
        await signIn(asInes)
        const note = await postComment(request, 'requests', vpn, {
          content: 'Build failed: the VPN client update did not install.',
        })
        await signIn(asJules)
        const answer = await postComment(request, 'requests', vpn, {
          content: 'Same here on the second floor.',
        })
        await signIn(AGATHE)
        await callWebhook(request, 'correct-status-note', {
          request_id: vpn,
          comment_id: note.id,
          content: 'Build passed on the second attempt: the VPN client is updated.',
        })
        const corrections = await settledRuns(executeQuery, 'correct-status-note', 1)
        expect(corrections.map((run) => run.status)).toEqual(['completed'])
        const thread = await threadOf(request, 'requests', vpn)
        expect(thread.map((comment) => comment.id)).toEqual([note.id, answer.id])
        expect(thread[0]?.userId).toBe(inesId)
        expect(thread[0]?.content).toBe(
          'Build passed on the second attempt: the VPN client is updated.'
        )
        await signIn(asInes)
        for (const [commentId, text] of [
          [answer.id, 'Not reproduced on the second floor.'],
          [note.id, 'Build passed; please restart the VPN client.'],
        ] as const) {
          await request.patch(`/api/tables/requests/records/${vpn}`, {
            data: { fields: { edit_comment_id: commentId, edit_text: text } },
          })
        }
        const edits = await settledRuns(executeQuery, 'edit-as-author', 2)
        expect(edits.map((run) => run.status)).toEqual(['failed', 'completed'])
        await signIn(AGATHE)
        expect((await threadOf(request, 'requests', vpn)).map((c) => c.content)).toEqual([
          'Build passed; please restart the VPN client.',
          'Same here on the second floor.',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-011: comment/moderate changes a comment moderation status and never its content; as the triggering user it is refused unless they moderate the table', async () => {
        const lamp = await insertRow(executeQuery, 'reviews', { product: 'Desk lamp L2' })
        await signIn(asInes)
        const praise = await postComment(request, 'reviews', lamp, {
          content: 'Bright enough for reading, the clamp holds well.',
        })
        const rant = await postComment(request, 'reviews', lamp, {
          content: 'Visit cheap-lamps.example for the same lamp at half price.',
        })
        await signIn(AGATHE)
        await callWebhook(request, 'approve-review', { review_id: lamp, comment_id: praise.id })
        await expect
          .poll(async () => (await threadOf(request, 'reviews', lamp)).map((c) => c.status))
          .toEqual(['approved', 'pending'])
        await signIn(asInes)
        await request.patch(`/api/tables/reviews/records/${lamp}`, {
          data: { fields: { flag_comment_id: rant.id } },
        })
        const refused = await settledRuns(executeQuery, 'hide-flagged-review', 1)
        expect(refused.map((run) => run.status)).toEqual(['failed'])
        await signIn(AGATHE)
        for (const value of ['', rant.id]) {
          await request.patch(`/api/tables/reviews/records/${lamp}`, {
            data: { fields: { flag_comment_id: value } },
          })
        }
        await expect
          .poll(async () => (await threadOf(request, 'reviews', lamp)).map((c) => c.status))
          .toEqual(['approved', 'rejected'])
        expect((await threadOf(request, 'reviews', lamp))[1]?.content).toBe(
          'Visit cheap-lamps.example for the same lamp at half price.'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-012: comment/update judges the rendered text as a posted comment is judged, and update or moderate on a comment of another record thread fails as a missing one; nothing changes', async () => {
        const printer = await insertRow(executeQuery, 'requests', { title: 'Printer jams on A3' })
        const cafeteria = await insertRow(executeQuery, 'requests', { title: 'Cafeteria hours' })
        const note = await postComment(request, 'requests', printer, {
          content: 'Technician booked for Tuesday.',
        })
        const elsewhere = await postComment(request, 'requests', cafeteria, {
          content: 'Open until 3 pm on Fridays.',
        })
        const desk = await insertRow(executeQuery, 'reviews', { product: 'Standing desk D1' })
        const chair = await insertRow(executeQuery, 'reviews', { product: 'Office chair C4' })
        const queued = await postComment(request, 'reviews', chair, { content: 'Comfortable.' })
        const pastedLog = `Trace: ${'paper path sensor 3 blocked … '.repeat(334)}`.slice(0, 10_001)
        for (const [commentId, content] of [
          [note.id, ''],
          [note.id, pastedLog],
          [elsewhere.id, 'Moved to the cafeteria thread by mistake.'],
        ] as const) {
          await callWebhook(request, 'correct-status-note', {
            request_id: printer,
            comment_id: commentId,
            content,
          })
        }
        await callWebhook(request, 'approve-review', { review_id: desk, comment_id: queued.id })
        const corrections = (await settledRuns(executeQuery, 'correct-status-note', 4)).slice(-3)
        expect(corrections.map((run) => run.status)).toEqual(['failed', 'failed', 'failed'])
        expect(String(corrections[0]?.error)).toMatch(/content/i)
        expect(String(corrections[1]?.error)).toMatch(/10,?000/)
        expect(String(corrections[2]?.error)).toContain('Resource not found')
        const approvals = (await settledRuns(executeQuery, 'approve-review', 2)).slice(-1)
        expect(approvals.map((run) => run.status)).toEqual(['failed'])
        expect((await threadOf(request, 'requests', printer)).map((c) => c.content)).toEqual([
          'Technician booked for Tuesday.',
        ])
        expect((await threadOf(request, 'requests', cafeteria)).map((c) => c.content)).toEqual([
          'Open until 3 pm on Fridays.',
        ])
        expect((await threadOf(request, 'reviews', chair)).map((c) => c.status)).toEqual([
          queued.status,
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-013: a comment the app writes is signed with the app name, never Anonymous', async () => {
        await startServerWithSchema(NORTHWIND_BILLING, { freshDatabase: true })
        await createAuthenticatedAdmin(AGATHE)
        await expectInvoiceNoteSignedByTheApp({ page, request })
      })

      await test.step('APP-AUTOMATION-ACTION-COMMENT-014: the app signs its comment in a conversation too: reply summary and sheet', async () => {
        await expectAppReplySignedInTheSheet(page)
      })
    }
  )
})
