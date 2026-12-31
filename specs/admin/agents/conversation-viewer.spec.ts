/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the console's **conversation viewer** — how the Conversations
 * page reads one thread and its list once the read has answered.
 *
 * Source story: docs/user-stories/as-business-admin/admin/agents/conversation-viewer.md
 * The read itself (scoping, search, paging, RBAC) is US-ADMIN-AGENTS-CONVERSATIONS
 * and is covered by `conversations.spec.ts`; nothing here re-asserts it.
 *
 * Seeding writes `system.ai_conversations` / `system.ai_messages` directly, tool calls
 * included, as the read's own specs do.
 *
 * What `-001` and `-006` … `-014` hold: the viewer names the
 * person and the agent instead of "User" and "Agent", heads itself with the
 * agent, draws one toolbar row, replaces the list with the thread on a phone,
 * reads a tool call the engine recorded as one sentence, and opens the newest
 * thread with the page. Each is a step of the file's one regression.
 *
 * The page is addressed at `/_admin/conversations/{agent}`.
 */

import { readFileSync } from 'node:fs'
import { expectNoSkippedHeadingLevel } from '@/specs/admin/_heading-outline'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** An app declaring the agent whose conversations the viewer reads. */
const AGENTS_APP = {
  name: 'parcel-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      label: 'Order',
      labelPlural: 'Orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    },
  ],
  agents: [
    {
      name: 'support-assistant',
      role: 'member',
      systemPrompt: 'You answer questions about parcel orders.',
      tools: { tables: ['orders'], actions: ['record.read', 'record.list'] },
    },
  ],
} as const

const ADMIN = {
  email: 'operator@parcel-desk.example',
  password: 'OperatorPass123!',
  name: 'Parcel Desk Operator',
} as const

const MODEL = 'gpt-4o-mini'

/**
 * Two calls in ONE assistant turn, written in the two spellings the AI layer
 * has used: `name`/`input`/`output`, and `toolName`/`args`/`result`.
 */
const TOOL_CALLS = [
  { name: 'lookup_order', input: { orderId: 'A-12' }, output: { status: 'shipped' } },
  { toolName: 'notify_customer', args: { channel: 'email' }, result: { delivered: true } },
]

type Fixtures = {
  readonly startServerWithSchema: (app: typeof AGENTS_APP, options: object) => Promise<unknown>
  readonly signUp: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ user: { id: string } }>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  readonly executeQuery: (sql: string, params?: unknown[]) => Promise<unknown>
}

/**
 * Two calls in the shape the engine records for a turn it ran: what ran, on
 * which table, how it ended and how many rows it answered — never its
 * arguments or its result.
 */
const RECORDED_CALLS = [
  { id: 'call_list_1', name: 'record.list', outcome: 'ok', table: 'orders', rowCount: 4 },
  { id: 'call_read_1', name: 'record.read', outcome: 'ok', table: 'orders', rowCount: 1 },
]

/** An instant `hours` before now, as the ISO string the store holds. */
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()

/**
 * Boot the app, seed two conversations and sign the operator in.
 *
 *  - `conv-a12` "Order A-12 status", last active two hours ago, three messages:
 *    the customer's question, an agent turn that called two tools, the answer.
 *  - `conv-untitled` with no title, one message, last active a day ago.
 *  - `conv-late` "Which orders are late?", last active five hours ago, two
 *    messages: the question, and an answer whose turn ran two recorded calls.
 *  - `conv-archive` "Return label for order B-07", last active forty days ago.
 */
const seedAndSignIn = async (
  fixtures: Fixtures,
  env: Readonly<Record<string, string>> = {},
  freshDatabase = false
): Promise<void> => {
  await fixtures.startServerWithSchema(AGENTS_APP, {
    adminBootstrap: ADMIN,
    // The agent answers on the model the operator sets for the instance.
    env: { AI_MODEL: 'mistral-small', ...env },
    ...(freshDatabase ? { freshDatabase } : {}),
  })
  const customer = await fixtures.signUp({
    email: 'claire.morel@example.com',
    password: 'CustomerPass123!',
    name: 'Claire Morel',
  })
  const twoHoursAgo = hoursAgo(2)
  await fixtures.executeQuery(
    `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, created_at, updated_at)
     VALUES ('conv-a12', $1, 'sess-a12', 'support-assistant', 'Order A-12 status', $2, $3),
            ('conv-untitled', $1, 'sess-untitled', 'support-assistant', '', $4, $4),
            ('conv-late', $1, 'sess-late', 'support-assistant', 'Which orders are late?', $5, $5),
            ('conv-archive', $1, 'sess-archive', 'support-assistant', 'Return label for order B-07', $6, $6)`,
    [customer.user.id, hoursAgo(3), twoHoursAgo, hoursAgo(24), hoursAgo(5), hoursAgo(40 * 24)]
  )
  await fixtures.executeQuery(
    `INSERT INTO system.ai_messages
       (id, conversation_id, role, content, status, model, token_count, tool_calls, created_at)
     VALUES
       ('m-a12-1', 'conv-a12', 'user', 'Where is my order A-12?', 'complete', NULL, NULL, NULL, $1),
       ('m-a12-2', 'conv-a12', 'assistant', 'Let me check that order.', 'complete', $2, 42, $3, $4),
       ('m-a12-3', 'conv-a12', 'assistant', 'Order A-12 has shipped and you were emailed the tracking link.', 'complete', $2, 31, NULL, $5),
       ('m-untitled-1', 'conv-untitled', 'user', 'Hello?', 'complete', NULL, NULL, NULL, $6),
       ('m-late-1', 'conv-late', 'user', 'Which orders are late?', 'complete', NULL, NULL, NULL, $7),
       ('m-late-2', 'conv-late', 'assistant', 'Four orders are late; A-19 is the oldest.', 'complete', $2, 58, $8, $9),
       ('m-archive-1', 'conv-archive', 'user', 'Can I get a return label for order B-07?', 'complete', NULL, NULL, NULL, $10)`,
    [
      hoursAgo(3),
      MODEL,
      JSON.stringify(TOOL_CALLS),
      hoursAgo(2.5),
      twoHoursAgo,
      hoursAgo(24),
      hoursAgo(5.1),
      JSON.stringify(RECORDED_CALLS),
      hoursAgo(5),
      hoursAgo(40 * 24),
    ]
  )
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
}

/**
 * A second browser, set in `timezoneId`, carrying the operator's session: the
 * reader of an instance who sits in another zone than the instance itself.
 */
const readerInZone = async (page: Page, timezoneId: string): Promise<Page> => {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const browser = page.context().browser()!
  const context = await browser.newContext({
    timezoneId,
    viewport: { width: 1440, height: 900 },
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  await context.addCookies(await page.context().cookies())
  return context.newPage()
}

const listRegion = (page: Page) => page.getByRole('region', { name: 'Conversations', exact: true })
const threadRegion = (page: Page) => page.getByRole('region', { name: 'Conversation', exact: true })

/** Open the agent's page and the A-12 thread, waiting for its last message. */
const openA12 = async (page: Page): Promise<void> => {
  await page.goto('/_admin/conversations/support-assistant')
  await page.getByTestId('agent-conversation-conv-a12').click()
  await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeVisible()
}

/**
 * The built-in tools as a French console names them, each beside the name an English
 * console keeps: the System Agent's per-table read tools (`query_orders`,
 * `count_orders`) and the declared agent's `record.read` and `record.list`, in the
 * order each agent lists them.
 */
const SYSTEM_TOOL_NAMES = {
  en: ['Query orders', 'Count orders'],
  fr: ['Interroger orders', 'Compter orders'],
} as const
const DECLARED_TOOL_NAMES = {
  en: ['Record read', 'Record list'],
  fr: ['Lire un enregistrement', 'Lister les enregistrements'],
} as const

/** The agent header names each tool in French, and none in English. */
const expectFrenchToolNames = async (
  page: Page,
  names: { readonly en: readonly string[]; readonly fr: readonly string[] }
): Promise<void> => {
  const header = page.getByTestId('agent-header')
  for (const name of names.fr) await expect(header).toContainText(name)
  for (const name of names.en) await expect(header).not.toContainText(name)
}

/**
 * An answer the server composed itself on the untitled thread: it searched
 * the orders and created one, which the store records as `chat.query` and
 * `chat.create`.
 */
const seedServerRunSteps = async (executeQuery: Fixtures['executeQuery']): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.ai_messages
       (id, conversation_id, role, content, status, model, token_count, tool_calls, created_at)
     VALUES ('m-untitled-2', 'conv-untitled', 'assistant', 'Three orders are open; I created order A-31.', 'complete', $1, 18, $2, $3)`,
    [
      MODEL,
      JSON.stringify([
        { id: 'call_chat_query', name: 'chat.query', outcome: 'ok', table: 'orders' },
        { id: 'call_chat_create', name: 'chat.create', outcome: 'ok', table: 'orders' },
      ]),
      hoursAgo(23.9),
    ]
  )
}

/** Open the untitled thread, waiting for the server-composed answer. */
const openUntitled = async (page: Page): Promise<void> => {
  await page.goto('/_admin/conversations/support-assistant')
  await page.getByTestId('agent-conversation-conv-untitled').click()
  await expect(threadRegion(page).getByText('Three orders are open')).toBeVisible()
}

/** Each server-run step reads with its readable name and never its stored one. */
const expectServerRunStepNames = async (
  page: Page,
  names: { readonly query: string; readonly create: string; readonly on: string }
): Promise<void> => {
  const calls = threadRegion(page).getByTestId('tool-call')
  await expect(calls).toHaveCount(2)
  await expect(calls.nth(0)).toContainText(names.query)
  await expect(calls.nth(0)).toContainText(names.on)
  await expect(calls.nth(1)).toContainText(names.create)
  await expect(threadRegion(page)).not.toContainText('chat.query')
  await expect(threadRegion(page)).not.toContainText('chat.create')
}

test.describe('US-ADMIN-AGENTS-CONVERSATION-VIEWER: Read a conversation in the console viewer', () => {
  // `-001`: a turn names its author by name — the
  // person who asked, the agent that answered — never "User" / "Agent".
  test(
    'APP-ADMIN-AGENTS-VIEWER-001: each message names its author — the person on a question, the agent on an answer — and an agent message that names its model carries a model badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: Claire Morel's thread with the support assistant: her question
      // and two answers, both of which recorded the model that answered
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens it
      await openA12(page)

      // THEN: the question is labelled with Claire's name, each answer with the
      // agent's label, and no turn reads the bare role
      const thread = page.getByLabel('Message thread')
      await expect(thread.getByText('Claire Morel', { exact: true })).toHaveCount(1)
      await expect(thread.getByText('Support assistant', { exact: true })).toHaveCount(2)
      await expect(thread.getByText('User', { exact: true })).toHaveCount(0)
      await expect(thread.getByText('Agent', { exact: true })).toHaveCount(0)

      // AND: each agent turn carries the model as a badge, reading the model id
      const badges = thread.getByTestId('message-model')
      await expect(badges).toHaveCount(2)
      await expect(badges.first()).toHaveText(MODEL)
      await expect(badges.last()).toHaveText(MODEL)
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-002: a recorded tool call reads as one collapsed row naming the tool and summarising its input, and opens to show the input and the output',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an agent turn that called two tools, each recorded in a
      // different spelling of the call's fields
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens the thread
      await openA12(page)

      // THEN: there is one row per call, each a closed disclosure naming the
      // tool and summarising its input on one line
      const calls = threadRegion(page).getByTestId('tool-call')
      await expect(calls).toHaveCount(2)
      const lookup = calls.filter({ hasText: 'lookup_order' })
      const lookupToggle = lookup.getByRole('button')
      await expect(lookupToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(lookupToggle).toContainText('orderId: A-12')
      const notify = calls.filter({ hasText: 'notify_customer' })
      await expect(notify.getByRole('button')).toContainText('channel: email')

      // AND: the output stays hidden while the row is closed
      await expect(lookup.getByText(/"status":\s*"shipped"/)).toBeHidden()

      // WHEN: the operator opens the first row
      await lookupToggle.click()

      // THEN: the row reports itself open and shows the input and the output
      await expect(lookupToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(lookup.getByText(/"orderId":\s*"A-12"/)).toBeVisible()
      await expect(lookup.getByText(/"status":\s*"shipped"/)).toBeVisible()

      // AND: the other row stays closed
      await expect(notify.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
      await expect(notify.getByText(/"delivered":\s*true/)).toBeHidden()
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-003: each conversation row reads its title, Untitled when it has none, its message count in words, and its last activity as a relative time',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a three-message thread last active two hours ago, and an
      // untitled one-message thread
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens the agent's conversations
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the titled row reads its title, its count and its age in words
      const a12 = listRegion(page).getByTestId('agent-conversation-conv-a12')
      await expect(a12).toContainText('Order A-12 status')
      await expect(a12).toContainText('3 messages')
      await expect(a12).toContainText('2 hours ago')

      // AND: the untitled row reads "Untitled" and a singular count
      const untitled = listRegion(page).getByTestId('agent-conversation-conv-untitled')
      await expect(untitled).toContainText('Untitled')
      await expect(untitled).toContainText('1 message')
      await expect(untitled).not.toContainText('1 messages')
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-004: a French console reads the message count and the last activity in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the same two threads, and an operator who chose French
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // WHEN: the operator opens the agent's conversations
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the rows read in French
      const a12 = listRegion(page).getByTestId('agent-conversation-conv-a12')
      await expect(a12).toContainText('3 messages')
      await expect(a12).toContainText('il y a 2 heures')
      const untitled = listRegion(page).getByTestId('agent-conversation-conv-untitled')
      await expect(untitled).toContainText('1 message')
      await expect(untitled).not.toContainText('1 messages')
    }
  )

  // `-005`: the viewer is a record and offers no New conversation, so the notice points
  // at none.
  test(
    'APP-ADMIN-AGENTS-VIEWER-005: a read-only notice under the thread says the thread is its user’s, and points to nothing the page does not offer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a customer's thread with the agent
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens it
      await openA12(page)

      // THEN: a notice under the thread says the page is for reading, and
      // nothing more — the page offers no way to start a conversation
      const notice = threadRegion(page).getByTestId('conversation-read-only')
      await expect(notice).toHaveText('Read-only: this thread is its user’s.')
      await expect(page.getByRole('button', { name: 'New conversation' })).toHaveCount(0)

      // AND: it sits under the last message
      const lastMessage = threadRegion(page).getByText('Order A-12 has shipped')
      const noticeBox = await notice.boundingBox()
      const messageBox = await lastMessage.boundingBox()
      expect(noticeBox!.y).toBeGreaterThan(messageBox!.y)
    }
  )

  // `-006`: on a phone the thread
  // REPLACES the list rather than stacking under it, and a back control returns.
  test(
    'APP-ADMIN-AGENTS-VIEWER-006: below the medium breakpoint opening a conversation replaces the list with its thread, and a back control returns to the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an operator on a phone-sized screen, on the agent's page
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the list is what the page shows, spanning the screen, and no
      // thread is open beside or under it
      await expect(listRegion(page)).toBeVisible()
      const list = await listRegion(page).boundingBox()
      expect(list!.x + list!.width).toBeLessThanOrEqual(390)
      await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeHidden()

      // WHEN: they tap a conversation
      await page.getByTestId('agent-conversation-conv-a12').click()

      // THEN: the thread takes the list's place — the list is gone, the thread
      // fits the screen
      await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeVisible()
      await expect(listRegion(page)).toBeHidden()
      const thread = await threadRegion(page).boundingBox()
      expect(thread!.x + thread!.width).toBeLessThanOrEqual(390)

      // WHEN: they press the back control
      await threadRegion(page).getByRole('button', { name: 'Back to conversations' }).click()

      // THEN: the list is back, and the thread is gone
      await expect(listRegion(page)).toBeVisible()
      await expect(page.getByTestId('agent-conversation-conv-a12')).toBeVisible()
      await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeHidden()
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-007: each conversation row and the open thread name the person who held it, never the session id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: Claire Morel's threads with the support assistant
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens the agent's conversations
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: each row names Claire beside its message count
      const a12 = listRegion(page).getByTestId('agent-conversation-conv-a12')
      await expect(a12).toContainText('Claire Morel')
      await expect(listRegion(page).getByTestId('agent-conversation-conv-late')).toContainText(
        'Claire Morel'
      )

      // WHEN: they open the A-12 thread
      await openA12(page)

      // THEN: the thread's subtitle names Claire, and the session id is
      // nowhere on the page
      const subtitle = threadRegion(page).getByTestId('conversation-subtitle')
      await expect(subtitle).toContainText('Claire Morel')
      await expect(subtitle).toContainText('3 messages')
      await expect(page.getByText('sess-a12')).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-008: the page heads the viewer with the agent label, its conversation count, its model and its tools named as people read them, and the open thread carries the agent and model badges',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the support assistant, on an instance whose AI_MODEL is
      // mistral-small, with two actions, holding four conversations
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens its page
      await openA12(page)

      // THEN: the page's heading is the agent, by its label, and the facts line
      // beneath it counts its threads
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support assistant')
      const header = page.getByTestId('agent-header')
      await expect(header.getByTestId('agent-conversation-count')).toHaveText('4')

      // AND: it says which model answers and which tools the agent may call,
      // each tool named as a person reads it rather than by its identifier
      await expect(header).toContainText('mistral-small')
      await expect(header).toContainText('Record read')
      await expect(header).toContainText('Record list')
      await expect(header).not.toContainText('record.read')
      await expect(header).not.toContainText('record.list')

      // AND: the agent read carries those names beside the identifiers
      const agent = (await (
        await page.request.get('/api/admin/agents/support-assistant')
      ).json()) as {
        readonly tools?: readonly string[]
        readonly toolLabels?: readonly string[]
      }
      expect(agent.tools).toEqual(['record.read', 'record.list'])
      expect(agent.toolLabels).toEqual(['Record read', 'Record list'])

      // AND: the open thread carries the agent and the model that answered it
      // as badges
      await expect(threadRegion(page).getByTestId('thread-agent-badge')).toHaveText(
        'Support assistant'
      )
      await expect(threadRegion(page).getByTestId('thread-model-badge')).toHaveText(MODEL)
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-009: search, the Person and Period facets and Export CSV share one toolbar row, and the search narrows the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the agent's page on a desktop screen
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the four controls sit on one row — their vertical centres agree
      const controls = [
        page.getByRole('searchbox', { name: 'Search conversations' }),
        page.getByRole('combobox', { name: 'Person' }),
        page.getByRole('combobox', { name: 'Period' }),
        page.getByRole('button', { name: 'Export CSV' }),
      ]
      const centres: number[] = []
      for (const control of controls) {
        await expect(control).toBeVisible()
        const box = await control.boundingBox()
        centres.push(box!.y + box!.height / 2)
      }
      expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(8)

      // AND: the page draws exactly one search box for the list
      await expect(page.getByRole('searchbox', { name: 'Search conversations' })).toHaveCount(1)

      // WHEN: the operator searches for "late"
      await controls[0]!.fill('late')

      // THEN: only the matching thread remains
      await expect(page.getByTestId('agent-conversation-conv-a12')).toHaveCount(0)
      await expect(page.getByTestId('agent-conversation-conv-late')).toBeVisible()
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-010: the Period facet opens on All time and narrows the list to the last 7, 30 or 90 days of activity',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: threads last active two hours ago and forty days ago
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.goto('/_admin/conversations/support-assistant')
      const period = page.getByRole('combobox', { name: 'Period' })
      const archive = page.getByTestId('agent-conversation-conv-archive')

      // THEN: the page opens on every thread, the forty-day-old one included
      await expect(period.locator('option:checked')).toHaveText('All time')
      await expect(archive).toBeVisible()

      // WHEN: the operator picks the last 30 days
      await period.selectOption({ label: 'Last 30 days' })

      // THEN: the old thread drops out and the recent one stays
      await expect(archive).toHaveCount(0)
      await expect(page.getByTestId('agent-conversation-conv-a12')).toBeVisible()

      // WHEN: they widen to 90 days
      await period.selectOption({ label: 'Last 90 days' })

      // THEN: the old thread is back
      await expect(archive).toBeVisible()
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-011: Export CSV downloads the agent’s conversations, one row per thread naming its person, without any message text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the support assistant's four threads
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.goto('/_admin/conversations/support-assistant')

      // WHEN: the operator presses Export CSV
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export CSV' }).click()
      const file = await download

      // THEN: a CSV arrives with a header row and one row per thread
      expect(file.suggestedFilename()).toMatch(/\.csv$/)
      const csv = readFileSync(await file.path(), 'utf8')
      const lines = csv.trim().split(/\r?\n/)
      expect(lines[0]).toMatch(/title/i)
      expect(lines[0]).toMatch(/person/i)
      expect(lines).toHaveLength(5)
      expect(csv).toContain('Order A-12 status')
      expect(csv).toContain('Claire Morel')

      // AND: what the people wrote stays out of the file
      expect(csv).not.toContain('Where is my order A-12?')
      expect(csv).not.toContain('Order A-12 has shipped')
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-012: a tool call the engine recorded reads as one collapsed line — Used <tool> on <table> · N rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an answer whose turn listed four orders and read one
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens that thread
      await page.goto('/_admin/conversations/support-assistant')
      await page.getByTestId('agent-conversation-conv-late').click()
      await expect(threadRegion(page).getByText('Four orders are late')).toBeVisible()

      // THEN: each call reads as one closed line naming the tool, the table by
      // its label and the rows it answered
      const calls = threadRegion(page).getByTestId('tool-call')
      await expect(calls).toHaveCount(2)
      const list = calls.filter({ hasText: 'record.list' })
      await expect(list.getByRole('button')).toHaveText('Used record.list on Orders · 4 rows')
      await expect(list.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
      await expect(calls.filter({ hasText: 'record.read' }).getByRole('button')).toHaveText(
        'Used record.read on Orders · 1 row'
      )

      // AND: the table's identifier is not what the line prints
      await expect(list).not.toContainText('on orders')
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-013: the sidebar and the breadcrumb name each agent by its label — the humanised name, and System for the built-in agent, Système in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the support assistant, which declares no label
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens its page
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the Conversations rows read the labels, not the names
      await expect(page.getByTestId('data-nav-conversations-support-assistant')).toHaveText(
        'Support assistant'
      )
      await expect(page.getByTestId('data-nav-conversations-system')).toHaveText('System')

      // AND: the breadcrumb's current crumb is the agent's label
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Support assistant')
      await expect(breadcrumb).not.toContainText('support-assistant')

      // WHEN: the operator reads the console in French, on the System page
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto('/_admin/conversations/system')

      // THEN: the built-in agent reads Système in the sidebar and the breadcrumb
      await expect(page.getByTestId('data-nav-conversations-system')).toHaveText('Système')
      // The trail itself is named in the console's language: « Fil d’Ariane ».
      const trail = page.getByRole('navigation', { name: 'Fil d’Ariane' })
      await expect(trail.locator('[aria-current="page"]')).toHaveText('Système')
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-014: from the medium breakpoint up, the newest conversation opens with the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: four threads, the A-12 one the most recently active
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.setViewportSize({ width: 1440, height: 900 })

      // WHEN: the operator opens the agent's page and clicks nothing
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the newest thread is open and marked current in the list
      await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeVisible()
      await expect(page.getByTestId('agent-conversation-conv-a12')).toHaveAttribute(
        'aria-current',
        'true'
      )
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-015: a reader in another time zone reads every stamp of a thread in the operator’s zone, as the run history does, never in the browser’s',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an instance operated in Paris (SOVRIUM_TIMEZONE), whose A-12
      // thread was started at 09:15 UTC on 30 December 2025 — 10:15 in Paris —
      // with its three messages a minute apart
      await seedAndSignIn(
        { startServerWithSchema, signUp, signIn, executeQuery },
        { SOVRIUM_TIMEZONE: 'Europe/Paris' }
      )
      await executeQuery(
        `UPDATE system.ai_conversations
           SET created_at = '2025-12-30T09:15:00Z', updated_at = '2025-12-30T09:17:00Z'
         WHERE id = 'conv-a12'`
      )
      await executeQuery(
        `UPDATE system.ai_messages SET created_at = CASE id
           WHEN 'm-a12-1' THEN timestamptz '2025-12-30T09:15:00Z'
           WHEN 'm-a12-2' THEN timestamptz '2025-12-30T09:16:00Z'
           ELSE timestamptz '2025-12-30T09:17:00Z' END
         WHERE conversation_id = 'conv-a12'`
      )

      // WHEN: the operator reads the thread from a browser set in New York,
      // six hours behind Paris
      const reader = await readerInZone(page, 'America/New_York')
      await openA12(reader)
      const thread = threadRegion(reader)

      // THEN: the thread says when it started on the Paris wall clock, as the
      // run history writes a moment (day and month, the year for another year,
      // a 24-hour time)
      await expect(thread).toContainText('started Dec 30, 2025, 10:15')

      // AND: each turn is stamped on the same clock
      for (const stamp of ['Dec 30, 2025, 10:15', 'Dec 30, 2025, 10:16', 'Dec 30, 2025, 10:17']) {
        await expect(thread.getByText(stamp, { exact: true }).first()).toBeVisible()
      }

      // AND: nothing reads the New York hour, or a 12-hour clock
      await expect(thread).not.toContainText('04:15')
      await expect(thread).not.toContainText(/\b(AM|PM)\b/)
      await reader.context().close()
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-016: a thread started today says so inside its sentence in lower case — started today 10:15, commencée aujourd’hui 10:15 — while each turn keeps its own Today 10:15',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the A-12 thread started at 10:15 UTC today, 17 October 2026, its
      // three messages a minute apart, read at noon on an instance on UTC
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await executeQuery(
        `UPDATE system.ai_conversations
           SET created_at = '2026-10-17T10:15:00Z', updated_at = '2026-10-17T10:17:00Z'
         WHERE id = 'conv-a12'`
      )
      await executeQuery(
        `UPDATE system.ai_messages SET created_at = CASE id
           WHEN 'm-a12-1' THEN timestamptz '2026-10-17T10:15:00Z'
           WHEN 'm-a12-2' THEN timestamptz '2026-10-17T10:16:00Z'
           ELSE timestamptz '2026-10-17T10:17:00Z' END
         WHERE conversation_id = 'conv-a12'`
      )
      await page.clock.setFixedTime(new Date('2026-10-17T12:00:00Z'))

      // WHEN: the operator opens the thread
      await openA12(page)
      const thread = threadRegion(page)

      // THEN: the header's sentence reads the day in lower case, as a sentence
      // does — never « started Today »
      await expect(thread).toContainText('started today 10:15')
      await expect(thread).not.toContainText('started Today')

      // AND: a turn's own stamp, which starts its line, keeps the capital
      await expect(thread.getByText('Today 10:16', { exact: true }).first()).toBeVisible()

      // WHEN: the operator reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await openA12(page)

      // THEN: the sentence reads « commencée aujourd’hui 10:15 » — never
      // « commencée le Aujourd’hui »
      await expect(threadRegion(page)).toContainText('commencée aujourd’hui 10:15')
      await expect(threadRegion(page)).not.toContainText('le Aujourd’hui')
    }
  )

  // `-017`: the built-in tools are named from a catalogue translated with the console's
  // other strings, so a French console reads them in French.
  test(
    'APP-ADMIN-AGENTS-VIEWER-017: a French console names the built-in tools in French in the agent header and in the agent read, while an English console keeps Record read and Record list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the support assistant, which may call record.read and record.list
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator reads the console in French and opens the System
      // Agent, whose tools the engine offers
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto('/_admin/conversations/system')

      // THEN: the header names its per-table read tools in French, never as
      // the English identifier made readable
      await expectFrenchToolNames(page, SYSTEM_TOOL_NAMES)

      // AND: a declared agent's header reads the same catalogue
      await page.goto('/_admin/conversations/support-assistant')
      await expectFrenchToolNames(page, DECLARED_TOOL_NAMES)

      // AND: the agent read carries the French names beside the identifiers,
      // which stay as they are
      const agent = (await (
        await page.request.get('/api/admin/agents/support-assistant')
      ).json()) as { readonly tools?: readonly string[]; readonly toolLabels?: readonly string[] }
      expect(agent.tools).toEqual(['record.read', 'record.list'])
      expect(agent.toolLabels).toEqual(DECLARED_TOOL_NAMES.fr)

      // WHEN: the operator switches back to English
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')
      await page.goto('/_admin/conversations/support-assistant')

      // THEN: the names are the English ones, unchanged
      await expect(page.getByTestId('agent-header')).toContainText('Record read')
      await expect(page.getByTestId('agent-header')).toContainText('Record list')
    }
  )

  // `-018`: a step the server ran itself during a chat turn is stored as `chat.<type>`;
  // the viewer names it from the same catalogue as a tool.
  test(
    'APP-ADMIN-AGENTS-VIEWER-018: a step the server ran itself during a chat turn reads with a readable name, in English and French, never as chat.query or chat.create',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an answer the server composed itself — it searched the orders
      // and created one — recorded on the untitled thread
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await seedServerRunSteps(executeQuery)

      // WHEN: the operator opens that thread
      await openUntitled(page)

      // THEN: each step reads with its readable name, on the table's label
      await expectServerRunStepNames(page, {
        query: 'Record query',
        create: 'Record create',
        on: 'on Orders',
      })

      // WHEN: the operator reads the console in French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await openUntitled(page)

      // THEN: the same steps read in French
      await expectServerRunStepNames(page, {
        query: 'Rechercher des enregistrements',
        create: 'Créer un enregistrement',
        on: 'sur Orders',
      })
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-019: a French console names the thread in French and reads an interrupted reply’s footnote in French, and an English console keeps both in English',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a thread whose last reply was cut off, on an English console
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await executeQuery(`UPDATE system.ai_messages SET status = 'incomplete' WHERE id = 'm-a12-3'`)
      await openA12(page)

      // THEN: the thread and the footnote read in English
      await expect(page.getByLabel('Message thread')).toBeVisible()
      await expect(threadRegion(page).getByText('reply interrupted')).toBeVisible()

      // WHEN: the operator chooses French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await openA12(page)

      // THEN: the screen-reader name and the visible footnote both follow
      await expect(page.getByLabel('Fil des messages')).toBeVisible()
      await expect(page.getByLabel('Message thread')).toHaveCount(0)
      await expect(page.getByText('réponse interrompue')).toBeVisible()
      await expect(page.getByText('reply interrupted')).toHaveCount(0)
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-020: an open conversation steps from the page h1 to the thread’s h2, skipping no heading level',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: a thread with its messages
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })

      // WHEN: the operator opens it
      await openA12(page)

      // THEN: a screen reader's headings list has no gap
      await expectNoSkippedHeadingLevel(page)
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-021: one message stored with a status the console does not know still lets the whole thread load, that message read without an interrupted footnote',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: the A-12 thread, whose middle turn was stored with a status
      // other than complete or incomplete
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await executeQuery(`UPDATE system.ai_messages SET status = 'queued' WHERE id = 'm-a12-2'`)

      // WHEN: the thread is read through the console's API
      const response = await page.request.get(
        '/api/admin/agents/support-assistant/conversations/conv-a12'
      )

      // THEN: the read succeeds, every message is in it, and the one status the
      // console does not know reads as unknown rather than failing the read
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        readonly messages: readonly { readonly id: string; readonly status: string }[]
      }
      expect(body.messages.map((message) => message.id)).toEqual(['m-a12-1', 'm-a12-2', 'm-a12-3'])
      expect(body.messages.map((message) => message.status)).toEqual([
        'complete',
        'unknown',
        'complete',
      ])

      // WHEN: the operator opens the thread
      await openA12(page)

      // THEN: the rest of the thread reads normally
      const thread = threadRegion(page)
      await expect(thread.getByText('Where is my order A-12?')).toBeVisible()
      await expect(thread.getByText('Let me check that order.')).toBeVisible()
      await expect(page.getByText('Couldn\u2019t load the conversation')).toHaveCount(0)
      await expect(page.getByText("Couldn't load the conversation")).toHaveCount(0)

      // AND: the unknown status is neutral: no interrupted footnote, and the
      // stored word itself is never shown to the operator
      await expect(thread.getByText('reply interrupted')).toHaveCount(0)
      await expect(thread).not.toContainText('queued')
    }
  )

  test(
    'APP-ADMIN-AGENTS-VIEWER-REGRESSION: an operator reads an agent’s threads by person and agent — header, toolbar, period, export, recorded calls — on a desktop and a phone, in English and French',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      await seedAndSignIn({ startServerWithSchema, signUp, signIn, executeQuery })
      await page.setViewportSize({ width: 1440, height: 900 })

      await test.step('APP-ADMIN-AGENTS-VIEWER-003: each conversation row reads its title, Untitled when it has none, its message count in words, and its last activity as a relative time', async () => {
        await page.goto('/_admin/conversations/support-assistant')
        const a12 = listRegion(page).getByTestId('agent-conversation-conv-a12')
        await expect(a12).toContainText('3 messages')
        await expect(a12).toContainText('2 hours ago')
        const untitled = listRegion(page).getByTestId('agent-conversation-conv-untitled')
        await expect(untitled).toContainText('Untitled')
        await expect(untitled).not.toContainText('1 messages')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-014: from the medium breakpoint up, the newest conversation opens with the page', async () => {
        await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeVisible()
        await expect(page.getByTestId('agent-conversation-conv-a12')).toHaveAttribute(
          'aria-current',
          'true'
        )
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-020: an open conversation steps from the page h1 to the thread’s h2, skipping no heading level', async () => {
        await expectNoSkippedHeadingLevel(page)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-001: each message names its author — the person on a question, the agent on an answer — and an agent message that names its model carries a model badge', async () => {
        const thread = page.getByLabel('Message thread')
        await expect(thread.getByText('Claire Morel', { exact: true })).toHaveCount(1)
        await expect(thread.getByText('Support assistant', { exact: true })).toHaveCount(2)
        await expect(thread.getByText('Agent', { exact: true })).toHaveCount(0)
        await expect(thread.getByTestId('message-model')).toHaveCount(2)
        await expect(thread.getByTestId('message-model').first()).toHaveText(MODEL)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-007: each conversation row and the open thread name the person who held it, never the session id', async () => {
        await expect(page.getByTestId('agent-conversation-conv-late')).toContainText('Claire Morel')
        const subtitle = threadRegion(page).getByTestId('conversation-subtitle')
        await expect(subtitle).toContainText('Claire Morel')
        await expect(subtitle).toContainText('3 messages')
        await expect(page.getByText('sess-a12')).toHaveCount(0)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-008: the page heads the viewer with the agent label, its conversation count, its model and its tools named as people read them, and the open thread carries the agent and model badges', async () => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Support assistant')
        const header = page.getByTestId('agent-header')
        await expect(header.getByTestId('agent-conversation-count')).toHaveText('4')
        await expect(header).toContainText('mistral-small')
        await expect(header).toContainText('Record list')
        await expect(header).not.toContainText('record.list')
        await expect(threadRegion(page).getByTestId('thread-agent-badge')).toHaveText(
          'Support assistant'
        )
        await expect(threadRegion(page).getByTestId('thread-model-badge')).toHaveText(MODEL)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-002: a recorded tool call reads as one collapsed row naming the tool and summarising its input, and opens to show the input and the output', async () => {
        const lookup = threadRegion(page)
          .getByTestId('tool-call')
          .filter({ hasText: 'lookup_order' })
        const toggle = lookup.getByRole('button')
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(toggle).toContainText('orderId: A-12')
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(lookup.getByText(/"status":\s*"shipped"/)).toBeVisible()
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-005: a read-only notice under the thread says the thread is its user’s, and points to nothing the page does not offer', async () => {
        await expect(threadRegion(page).getByTestId('conversation-read-only')).toHaveText(
          'Read-only: this thread is its user’s.'
        )
        await expect(page.getByRole('button', { name: 'New conversation' })).toHaveCount(0)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-012: a tool call the engine recorded reads as one collapsed line — Used <tool> on <table> · N rows', async () => {
        await page.getByTestId('agent-conversation-conv-late').click()
        const calls = threadRegion(page).getByTestId('tool-call')
        await expect(calls.filter({ hasText: 'record.list' }).getByRole('button')).toHaveText(
          'Used record.list on Orders · 4 rows'
        )
        await expect(calls.filter({ hasText: 'record.read' }).getByRole('button')).toHaveText(
          'Used record.read on Orders · 1 row'
        )
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-009: search, the Person and Period facets and Export CSV share one toolbar row, and the search narrows the list', async () => {
        const search = page.getByRole('searchbox', { name: 'Search conversations' })
        const controls = [
          search,
          page.getByRole('combobox', { name: 'Person' }),
          page.getByRole('combobox', { name: 'Period' }),
          page.getByRole('button', { name: 'Export CSV' }),
        ]
        const centres: number[] = []
        for (const control of controls) {
          const box = await control.boundingBox()
          centres.push(box!.y + box!.height / 2)
        }
        expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(8)
        await expect(search).toHaveCount(1)
        await search.fill('late')
        await expect(page.getByTestId('agent-conversation-conv-a12')).toHaveCount(0)
        await expect(page.getByTestId('agent-conversation-conv-late')).toBeVisible()
        await search.fill('')
        await expect(page.getByTestId('agent-conversation-conv-a12')).toBeVisible()
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-010: the Period facet opens on All time and narrows the list to the last 7, 30 or 90 days of activity', async () => {
        const period = page.getByRole('combobox', { name: 'Period' })
        const archive = page.getByTestId('agent-conversation-conv-archive')
        await expect(period.locator('option:checked')).toHaveText('All time')
        await expect(archive).toBeVisible()
        await period.selectOption({ label: 'Last 30 days' })
        await expect(archive).toHaveCount(0)
        await period.selectOption({ label: 'Last 90 days' })
        await expect(archive).toBeVisible()
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-011: Export CSV downloads the agent’s conversations, one row per thread naming its person, without any message text', async () => {
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Export CSV' }).click()
        const file = await download
        expect(file.suggestedFilename()).toMatch(/\.csv$/)
        const csv = readFileSync(await file.path(), 'utf8')
        expect(csv.trim().split(/\r?\n/)).toHaveLength(5)
        expect(csv).toContain('Claire Morel')
        expect(csv).not.toContain('Order A-12 has shipped')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-013: the sidebar and the breadcrumb name each agent by its label', async () => {
        await expect(page.getByTestId('data-nav-conversations-support-assistant')).toHaveText(
          'Support assistant'
        )
        await expect(page.getByTestId('data-nav-conversations-system')).toHaveText('System')
        const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Support assistant')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-006: below the medium breakpoint opening a conversation replaces the list with its thread, and a back control returns to the list', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/_admin/conversations/support-assistant')
        await expect(listRegion(page)).toBeVisible()
        await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeHidden()
        await page.getByTestId('agent-conversation-conv-a12').click()
        await expect(threadRegion(page).getByText('Order A-12 has shipped')).toBeVisible()
        await expect(listRegion(page)).toBeHidden()
        await threadRegion(page).getByRole('button', { name: 'Back to conversations' }).click()
        await expect(page.getByTestId('agent-conversation-conv-a12')).toBeVisible()
        await page.setViewportSize({ width: 1440, height: 900 })
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-004: a French console reads the message count and the last activity in French', async () => {
        await page.goto('/_admin/profile')
        await saveConsoleLanguage(page, 'fr-FR')
        await page.goto('/_admin/conversations/support-assistant')
        const a12 = listRegion(page).getByTestId('agent-conversation-conv-a12')
        await expect(a12).toContainText('3 messages')
        await expect(a12).toContainText('il y a 2 heures')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-013: in French the built-in agent reads Système in the sidebar and the breadcrumb', async () => {
        await page.goto('/_admin/conversations/system')
        await expect(page.getByTestId('data-nav-conversations-system')).toHaveText('Système')
        const trail = page.getByRole('navigation', { name: 'Fil d’Ariane' })
        await expect(trail.locator('[aria-current="page"]')).toHaveText('Système')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-017: a French console names the built-in tools in French in the agent header and in the agent read', async () => {
        await expectFrenchToolNames(page, SYSTEM_TOOL_NAMES)
        const agent = (await (
          await page.request.get('/api/admin/agents/support-assistant')
        ).json()) as { readonly toolLabels?: readonly string[] }
        expect(agent.toolLabels).toEqual(DECLARED_TOOL_NAMES.fr)
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-018: a step the server ran itself during a chat turn reads with a readable name, never as chat.query or chat.create', async () => {
        await seedServerRunSteps(executeQuery)
        await openUntitled(page)
        await expectServerRunStepNames(page, {
          query: 'Rechercher des enregistrements',
          create: 'Créer un enregistrement',
          on: 'sur Orders',
        })
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-019: a French console names the thread in French and reads an interrupted reply’s footnote in French, and an English console keeps both in English', async () => {
        await executeQuery(
          `UPDATE system.ai_messages SET status = 'incomplete' WHERE id = 'm-a12-3'`
        )
        await openA12(page)
        await expect(page.getByLabel('Fil des messages')).toBeVisible()
        await expect(page.getByLabel('Message thread')).toHaveCount(0)
        await expect(page.getByText('réponse interrompue')).toBeVisible()
        await expect(page.getByText('reply interrupted')).toHaveCount(0)
        const english = await page.request.post('/api/auth/update-user', {
          data: { language: 'en-US' },
        })
        expect(english.status()).toBe(200)
        await openA12(page)
        await expect(page.getByLabel('Message thread')).toBeVisible()
        await expect(threadRegion(page).getByText('reply interrupted')).toBeVisible()
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-021: one message stored with a status the console does not know still lets the whole thread load, that message read without an interrupted footnote', async () => {
        // The previous step left the last turn interrupted; this one needs it whole.
        await executeQuery(
          `UPDATE system.ai_messages SET status = CASE id
             WHEN 'm-a12-2' THEN 'queued' ELSE 'complete' END
           WHERE conversation_id = 'conv-a12'`
        )
        const response = await page.request.get(
          '/api/admin/agents/support-assistant/conversations/conv-a12'
        )
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly messages: readonly { readonly id: string; readonly status: string }[]
        }
        expect(body.messages.map((message) => message.id)).toEqual([
          'm-a12-1',
          'm-a12-2',
          'm-a12-3',
        ])
        expect(body.messages.map((message) => message.status)).toEqual([
          'complete',
          'unknown',
          'complete',
        ])
        await openA12(page)
        const thread = threadRegion(page)
        await expect(thread.getByText('Where is my order A-12?')).toBeVisible()
        await expect(thread.getByText('Let me check that order.')).toBeVisible()
        await expect(page.getByText('Couldn\u2019t load the conversation')).toHaveCount(0)
        await expect(thread.getByText('reply interrupted')).toHaveCount(0)
        await expect(thread).not.toContainText('queued')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-016: a thread started today says so inside its sentence in lower case, while each turn keeps its own Today', async () => {
        await executeQuery(
          `UPDATE system.ai_conversations
             SET created_at = '2026-10-17T10:15:00Z', updated_at = '2026-10-17T10:17:00Z'
           WHERE id = 'conv-a12'`
        )
        await executeQuery(
          `UPDATE system.ai_messages SET created_at = CASE id
             WHEN 'm-a12-1' THEN timestamptz '2026-10-17T10:15:00Z'
             WHEN 'm-a12-2' THEN timestamptz '2026-10-17T10:16:00Z'
             ELSE timestamptz '2026-10-17T10:17:00Z' END
           WHERE conversation_id = 'conv-a12'`
        )
        await page.clock.setFixedTime(new Date('2026-10-17T12:00:00Z'))
        const english = await page.request.post('/api/auth/update-user', {
          data: { language: 'en-US' },
        })
        expect(english.status()).toBe(200)
        await openA12(page)
        await expect(threadRegion(page)).toContainText('started today 10:15')
        await expect(threadRegion(page)).not.toContainText('started Today')
        await expect(
          threadRegion(page).getByText('Today 10:16', { exact: true }).first()
        ).toBeVisible()
        const french = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr-FR' },
        })
        expect(french.status()).toBe(200)
        await openA12(page)
        await expect(threadRegion(page)).toContainText('commencée aujourd’hui 10:15')
        await expect(threadRegion(page)).not.toContainText('le Aujourd’hui')
      })

      await test.step('APP-ADMIN-AGENTS-VIEWER-015: a reader in another time zone reads every stamp of a thread in the operator’s zone', async () => {
        // Reboot: the operator zone is an environment setting
        await seedAndSignIn(
          { startServerWithSchema, signUp, signIn, executeQuery },
          { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          true
        )
        await executeQuery(
          `UPDATE system.ai_conversations
             SET created_at = '2025-12-30T09:15:00Z', updated_at = '2025-12-30T09:17:00Z'
           WHERE id = 'conv-a12'`
        )
        await executeQuery(
          `UPDATE system.ai_messages SET created_at = CASE id
             WHEN 'm-a12-1' THEN timestamptz '2025-12-30T09:15:00Z'
             WHEN 'm-a12-2' THEN timestamptz '2025-12-30T09:16:00Z'
             ELSE timestamptz '2025-12-30T09:17:00Z' END
           WHERE conversation_id = 'conv-a12'`
        )
        const reader = await readerInZone(page, 'America/New_York')
        await openA12(reader)
        const thread = threadRegion(reader)
        await expect(thread).toContainText('started Dec 30, 2025, 10:15')
        for (const stamp of ['Dec 30, 2025, 10:15', 'Dec 30, 2025, 10:16', 'Dec 30, 2025, 10:17']) {
          await expect(thread.getByText(stamp, { exact: true }).first()).toBeVisible()
        }
        await expect(thread).not.toContainText('04:15')
        await expect(thread).not.toContainText(/\b(AM|PM)\b/)
        await reader.context().close()
      })
    }
  )
})
