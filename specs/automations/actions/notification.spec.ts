/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the `notification` action and the notification store
 *
 * User Story: US-AUTOMATIONS-ACTIONS-NOTIFICATION
 * Source: src/domain/models/app/automations/actions/notification/create.ts,
 *         src/domain/models/app/automations/actions/notification/sms.ts,
 *         src/domain/models/app/notifications/notifications.ts
 *
 * The app declares the kinds of notification it sends (`notifications.kinds`),
 * a `{ type: notification, operator: create }` step writes one notification per
 * recipient, and each person lists hers and marks them read through
 * `/api/notifications`. Each recipient's preference for a kind decides whether
 * it reaches her in the app, by email or in a digest.
 *
 * The action and the notifications API it writes to are both exercised here.
 */

const PASSWORD = 'AtelierNotify2026!'

/** The account a Twilio-compatible gateway authenticates: `AC` and 32 characters. */
const ACCOUNT_SID = `AC${'0'.repeat(32)}`

/** Tickets of the atelier; `budget` is a field a notification must never copy. */
const ticketsTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'budget', type: 'decimal' as const },
  ],
  permissions: {
    read: ['admin', 'member'] as const,
    create: ['admin', 'member'] as const,
    comment: ['admin', 'member'] as const,
  },
}

/** Notify the people a comment mentions, as a `mention` notification about its ticket. */
const notifyMentions = {
  name: 'notify-mentions',
  trigger: { type: 'comment' as const, table: 'tickets', filter: { mentionsOnly: true } },
  actions: [
    {
      name: 'notify',
      type: 'notification' as const,
      operator: 'create' as const,
      props: {
        kind: 'mention',
        recipients: '{{trigger.mentions}}',
        source: { table: 'tickets', recordId: '{{trigger.record.id}}' },
        title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.title}}',
      },
    },
  ],
}

const atelierApp = {
  name: 'atelier-notify',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [ticketsTable],
  notifications: {
    kinds: [
      { name: 'mention', label: 'Mentions', channels: { inApp: true, email: true } },
      { name: 'reply', label: 'Replies', channels: { inApp: true, digest: true } },
    ],
  },
  automations: [notifyMentions],
}

/** The atelier with mentions kept for the digest only: neither listed in the app nor emailed. */
const digestOnlyAtelierApp = {
  ...atelierApp,
  notifications: {
    kinds: [
      {
        name: 'mention',
        label: 'Mentions',
        channels: { inApp: false, email: false, digest: true },
      },
    ],
  },
}

/** Théo's notifications kept for the digest only and never read, oldest first. */
const keptForDigestOf = async (
  executeQuery: (query: string) => Promise<{ readonly rows: readonly unknown[] }>,
  recipientId: string
) =>
  (
    await executeQuery(
      `SELECT id, title FROM system.notifications WHERE recipient_id = '${recipientId}' AND digest = true AND in_app = false AND read_at IS NULL ORDER BY created_at`
    )
  ).rows as readonly { readonly id: string; readonly title: string }[]

interface Person {
  readonly email: string
  readonly password: string
  readonly name: string
}

interface ListedNotification {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly read: boolean
  readonly readAt: string | null
  readonly source: { readonly table: string; readonly recordId: string } | null
}

interface NotificationList {
  readonly notifications: readonly ListedNotification[]
  readonly unreadCount: number
}

/** The signed-in person's notifications. */
const myNotifications = async (request: APIRequestContext): Promise<NotificationList> => {
  const listed = await request.get('/api/notifications')
  expect(listed.status(), await listed.text()).toBe(200)
  return (await listed.json()) as NotificationList
}

/** Post a comment on a ticket mentioning `mentioned` (user ids), as whoever is signed in. */
const commentMentioning = async (
  request: APIRequestContext,
  ticket: string,
  text: string,
  mentioned: readonly string[]
) => {
  const posted = await request.post(`/api/tables/tickets/records/${ticket}/comments`, {
    data: {
      content: `${mentioned.map((id) => `@[${id}]`).join(' ')} ${text}`,
      mentions: mentioned,
    },
  })
  expect(posted.status(), await posted.text()).toBe(201)
}

/** Open a ticket as whoever is signed in; answers its id. */
const openTicket = async (request: APIRequestContext, title: string): Promise<string> => {
  const created = await request.post('/api/tables/tickets/records', {
    data: { fields: { title, budget: 18_400 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

// ── Text messages (`notification/sms`, -010..-017) ─────────────────────────────
//
// The operator's SMS gateway is a double running inside the test on an ephemeral
// port: it records every request it receives and answers what the test sets.

/** One request the SMS gateway double received. */
interface GatewayRequest {
  readonly path: string
  readonly contentType: string
  readonly authorization: string
  readonly body: string
}

/** The SMS gateway double: its URL, what it received, and the status it answers. */
interface SmsGatewayDouble {
  readonly url: string
  readonly host: string
  readonly received: () => readonly GatewayRequest[]
  readonly answer: (status: number, headers?: Record<string, string>) => void
  readonly stop: () => Promise<void>
}

/**
 * Start a gateway that accepts every message with a fresh id until told
 * otherwise; `statusFor` answers the status of the nth request (1-based)
 * instead, when given.
 */
async function startSmsGateway(statusFor?: (nth: number) => number): Promise<SmsGatewayDouble> {
  const received: GatewayRequest[] = []
  const reply = { status: 200, headers: {} as Record<string, string> }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      received.push({
        path: req.url ?? '',
        contentType: String(req.headers['content-type'] ?? ''),
        authorization: String(req.headers.authorization ?? ''),
        body: Buffer.concat(chunks).toString('utf-8'),
      })
      const status = statusFor?.(received.length) ?? reply.status
      res.writeHead(status, { 'Content-Type': 'application/json', ...reply.headers })
      res.end(JSON.stringify({ id: `SM${String(received.length).padStart(4, '0')}` }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('gateway did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/v1/messages`,
    host: '127.0.0.1',
    received: () => [...received],
    answer: (status, headers = {}) => {
      reply.status = status
      reply.headers = headers
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The gateway variables of a `json` gateway with a bearer token. */
const jsonGatewayEnv = (gateway: SmsGatewayDouble, extra: Record<string, string> = {}) => ({
  SMS_GATEWAY_URL: gateway.url,
  SMS_GATEWAY_TOKEN: 'gw-token-7f3a91',
  SMS_FROM: 'Atelier',
  // Every destination: DEC-1421 makes the list required before anything is texted.
  SMS_ALLOWED_COUNTRY_CODES: '*',
  ...extra,
})

/** One `sms` step texting `to` with `body`. */
const smsStep = (
  to: unknown,
  body = 'Your order {{trigger.data.body.reference}} has shipped.'
) => ({
  name: 'textCustomer',
  type: 'notification' as const,
  operator: 'sms' as const,
  props: { to, body },
})

/** A webhook automation texting the number the caller sends. */
const textOnWebhook = (name: string, to: unknown, extra: Record<string, unknown> = {}) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  ...extra,
  actions: [smsStep(to)],
})

/** The atelier's shipping desk: one automation per behaviour the specs drive. */
const shippingDeskApp = {
  name: 'atelier-shipping',
  automations: [
    textOnWebhook('text-customer', '{{trigger.data.body.phone}}'),
    textOnWebhook('text-team', '{{trigger.data.body.phones}}'),
    textOnWebhook('text-customer-confidential', '{{trigger.data.body.phone}}', {
      confidential: true,
    }),
    {
      name: 'text-every-pass',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'remindPasses',
          type: 'loop' as const,
          operator: 'repeat' as const,
          props: {
            times: 4,
            actions: [smsStep('{{trigger.data.body.phone}}', 'Pass {{loop.item}}')],
          },
        },
      ],
    },
  ],
}

/** Ship one order through `automation`; answers the run it started. */
async function textFor(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: string,
  body: Record<string, unknown>
) {
  await request.post(`/api/automations/${automation}/webhook`, { data: body })
  return getLatestRunByName(executeQuery, automation)
}

/** Everything a run's row and its step rows hold, as text. */
async function storedRunText(executeQuery: ExecuteQueryFn, runId: string): Promise<string> {
  const run = await executeQuery(
    'SELECT row_to_json(r)::text AS t FROM system.automation_runs r WHERE id = $1',
    [runId]
  )
  const steps = await executeQuery(
    'SELECT row_to_json(s)::text AS t FROM system.automation_run_steps s WHERE run_id = $1',
    [runId]
  )
  return [...run.rows, ...steps.rows].map((row: { t: string }) => row.t).join('\n')
}

// ── Reminders a person sets for herself (-021..-025) ──────────────────────────
//
// A recipe built only from what ships: a `reminders` table whose `person` is
// its created-by field and whose row rule keeps each person to her own rows, a
// declared form placed on a task's page, and a cron automation that lists the
// reminders due and unsent, notifies each one's person and stamps `sent_at`.
// The manual's recipe runs `every 5 minutes`; here the schedule is one that
// never comes round during a run (03:00 on 1 January), and an admin's "run now"
// stands for each fire: it runs the same chain, as the app and not as the
// admin, exactly as a scheduled fire does.

const REMINDER_PASSWORD = 'RemindMe2026!'

/** The automation of the recipe: deliver every reminder that is due and not yet sent. */
const sendDueReminders = {
  name: 'send-due-reminders',
  trigger: { type: 'cron' as const, expression: '0 3 1 1 *', timezone: 'UTC' },
  actions: [
    {
      name: 'due',
      type: 'record' as const,
      operator: 'list' as const,
      props: {
        table: 'reminders',
        filter: {
          logic: 'and' as const,
          conditions: [
            { field: 'remind_at', operator: 'lessThanOrEqual' as const, value: '{{now}}' },
            { field: 'sent_at', operator: 'isEmpty' as const },
          ],
        },
        sort: [{ field: 'remind_at', direction: 'asc' as const }],
        limit: 500,
      },
    },
    {
      name: 'deliverEach',
      type: 'loop' as const,
      operator: 'each' as const,
      props: {
        items: '{{due.records}}',
        continueOnItemError: true,
        actions: [
          {
            name: 'notifyPerson',
            type: 'notification' as const,
            operator: 'create' as const,
            props: {
              kind: 'reminder',
              recipients: '{{loop.item.person}}',
              source: { table: 'tasks', recordId: '{{loop.item.task}}' },
              title: 'Reminder: {{loop.item.note}}',
            },
          },
          {
            name: 'markSent',
            type: 'record' as const,
            operator: 'update' as const,
            props: { table: 'reminders', id: '{{loop.item.id}}', data: { sent_at: '{{now}}' } },
          },
        ],
      },
    },
  ],
}

/** Only the person who set a reminder reads, changes or deletes it. */
const ownReminderRule = {
  when: { field: 'person', operator: 'eq' as const, value: '$currentUser.id' },
}

const remindersApp = {
  name: 'atelier-reminders',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'reminders',
      fields: [
        {
          id: 1,
          name: 'task',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'remind_at', type: 'datetime' as const, timeZone: 'UTC', required: true },
        { id: 3, name: 'note', type: 'single-line-text' as const, required: true },
        { id: 4, name: 'sent_at', type: 'datetime' as const, timeZone: 'UTC' },
        { id: 5, name: 'person', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: ownReminderRule,
        write: ownReminderRule,
        delete: ownReminderRule,
      },
    },
  ],
  notifications: {
    kinds: [{ name: 'reminder', label: 'Reminders', channels: { inApp: true, email: true } }],
  },
  forms: [
    {
      id: 1,
      name: 'new-reminder',
      title: 'Remind me',
      submitTo: { table: 'reminders' },
      access: { require: 'authenticated' as const },
      fields: [
        { kind: 'table-field' as const, column: 'task' },
        { kind: 'table-field' as const, column: 'remind_at', label: 'Remind me at' },
        { kind: 'table-field' as const, column: 'note', label: 'Note' },
      ],
    },
  ],
  pages: [
    {
      name: 'task',
      path: '/tasks/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'tasks', mode: 'single' as const, param: 'id' },
      meta: { lang: 'en-US', title: 'Task', description: 'One task of the atelier' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'form' as const,
          formRef: 'new-reminder',
          inlinePrefill: { prefill: { task: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
    {
      name: 'my-reminders',
      path: '/reminders',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: 'My reminders', description: 'The reminders I set' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'my-reminders' },
          dataSource: {
            table: 'reminders',
            sort: [{ field: 'remind_at', direction: 'asc' as const }],
          },
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              props: { 'data-testid': 'reminder-note' },
              content: '$record.note',
            },
          ],
        },
      ],
    },
  ],
  automations: [sendDueReminders],
}

interface ReminderPerson extends Person {
  readonly id: string
}

/** The people of the reminders app, and the task they set reminders on. */
interface ReminderWorld {
  readonly ana: ReminderPerson
  readonly bea: ReminderPerson
  readonly omar: Person
  readonly taskId: string
}

interface ReminderFixtures {
  readonly page: Page
  readonly signIn: (person: Person) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly mailpit: MailpitHelper
  /** Who the page is signed in as, so a step signs in only when the person changes. */
  readonly session: { email: string }
}

/** The fixtures a reminders criterion runs on, Béa signed in as the world leaves her. */
const reminderFixturesOf = (
  fixtures: Omit<ReminderFixtures, 'session'>,
  world: ReminderWorld
): ReminderFixtures => ({ ...fixtures, session: { email: world.bea.email } })

/**
 * Act as `person`. Sign-in is rate limited per window, so a criterion that
 * switches between three people signs in only when the person changes.
 */
async function actAs(fx: ReminderFixtures, person: Person): Promise<void> {
  if (fx.session.email === person.email) return
  await fx.signIn(person)
  fx.session.email = person.email
}

/**
 * Omar, the admin, files the task; Ana and Bea are members who each set their
 * own reminders. Leaves Bea signed in. Expects a booted `remindersApp`.
 */
async function setUpReminderWorld(
  page: Page,
  mailpit: MailpitHelper,
  createAuthenticatedAdmin: (data: Person) => Promise<unknown>,
  createAuthenticatedMember: (data: Person) => Promise<{ user: { id: string } }>
): Promise<ReminderWorld> {
  const omar = { email: mailpit.email('omar'), password: REMINDER_PASSWORD, name: 'Omar Haddad' }
  await createAuthenticatedAdmin(omar)
  const task = await page.request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Lefort kitchen survey' } },
  })
  expect(task.status(), await task.text()).toBe(201)
  const taskId = String(((await task.json()) as { readonly id: string | number }).id)
  const anaCreds = { email: mailpit.email('ana'), password: REMINDER_PASSWORD, name: 'Ana Duval' }
  const beaCreds = { email: mailpit.email('bea'), password: REMINDER_PASSWORD, name: 'Béa Roux' }
  const ana = await createAuthenticatedMember(anaCreds)
  const bea = await createAuthenticatedMember(beaCreds)
  return {
    ana: { ...anaCreds, id: ana.user.id },
    bea: { ...beaCreds, id: bea.user.id },
    omar,
    taskId,
  }
}

/** An ISO instant `minutes` from now (negative for the past). */
const minutesFromNow = (minutes: number): string =>
  new Date(Date.now() + minutes * 60_000).toISOString()

/** Set a reminder on the task as whoever is signed in; answers its id. */
async function setReminder(
  page: Page,
  taskId: string,
  fields: { readonly note: string; readonly remind_at: string; readonly person?: string }
): Promise<string> {
  const created = await page.request.post('/api/tables/reminders/records', {
    data: { fields: { task: Number(taskId), ...fields } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

/** One reminder as the records API reads it to whoever is signed in. */
async function readReminder(page: Page, id: string) {
  const read = await page.request.get(`/api/tables/reminders/records/${id}`)
  return {
    status: read.status(),
    body: await read.text(),
    fields:
      read.status() === 200
        ? ((await read.json()) as { fields: Record<string, unknown> }).fields
        : undefined,
  }
}

/** Omar runs the delivery now, as each scheduled fire would run it. */
async function fireReminders(fx: ReminderFixtures, world: ReminderWorld): Promise<void> {
  await actAs(fx, world.omar)
  const fired = await fx.page.request.post('/api/automations/send-due-reminders/trigger', {
    data: {},
  })
  expect(fired.status(), await fired.text()).toBe(200)
  expect(((await fired.json()) as { status: string }).status).toBe('completed')
}

/** How many reminder notifications titled `title` the store holds for `personId`. */
async function deliveries(fx: ReminderFixtures, personId: string, title: string): Promise<number> {
  const { rows } = await fx.executeQuery(
    `SELECT count(*) AS total FROM system.notifications WHERE kind = 'reminder' AND recipient_id = $1 AND title = $2`,
    [personId, title]
  )
  return Number(rows[0]?.total)
}

/**
 * -021: Ana sets a reminder on the task from its page, the task already
 * chosen, and finds it in her list; Béa's list shows her own and not Ana's.
 */
async function expectReminderSetFromTaskPage(
  fx: ReminderFixtures,
  world: ReminderWorld
): Promise<void> {
  const { page } = fx
  // GIVEN: Ana opens the task's page
  await actAs(fx, world.ana)
  await page.goto(`/tasks/${world.taskId}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lefort kitchen survey')

  // WHEN: she fills the reminder's date and note and submits
  await page.locator('input[name="remind_at"]').fill('2026-01-05T09:00')
  await page.locator('input[name="note"]').fill('Bring the laser measure')
  const submitted = page.waitForResponse(
    (r) =>
      r.url().includes('/api/forms/new-reminder/submissions') && r.request().method() === 'POST'
  )
  await page.locator('button[type="submit"]').click()

  // THEN: the reminder is stored on that task, as hers
  expect((await submitted).status()).toBe(201)
  const stored = await fx.executeQuery(
    `SELECT task, person, remind_at FROM reminders WHERE note = 'Bring the laser measure'`
  )
  expect(stored.rows).toHaveLength(1)
  expect(String(stored.rows[0]?.task)).toBe(world.taskId)
  expect(String(stored.rows[0]?.person)).toBe(world.ana.id)
  expect(new Date(String(stored.rows[0]?.remind_at)).toISOString()).toBe('2026-01-05T09:00:00.000Z')

  // AND: it is listed on her reminders page
  await page.goto('/reminders')
  await expect(
    page.getByTestId('reminder-note').filter({ hasText: 'Bring the laser measure' })
  ).toHaveCount(1)

  // WHEN: Béa, who set a reminder of her own, opens her reminders page
  await actAs(fx, world.bea)
  await setReminder(page, world.taskId, {
    note: 'Order the oak boards',
    remind_at: minutesFromNow(24 * 60),
  })
  await page.goto('/reminders')

  // THEN: she sees hers (the positive control) and none of Ana's
  await expect(
    page.getByTestId('reminder-note').filter({ hasText: 'Order the oak boards' })
  ).toHaveCount(1)
  await expect(
    page.getByTestId('reminder-note').filter({ hasText: 'Bring the laser measure' })
  ).toHaveCount(0)
}

/**
 * -022: Ana changes her reminder's date and deletes it; to Béa it answers as a
 * reminder that does not exist, and a reminder Béa sets naming Ana is Béa's.
 */
async function expectRemindersKeptToTheirPerson(
  fx: ReminderFixtures,
  world: ReminderWorld
): Promise<void> {
  const { page } = fx
  // GIVEN: Ana has a reminder for tomorrow
  await actAs(fx, world.ana)
  const id = await setReminder(page, world.taskId, {
    note: 'Call the tiler',
    remind_at: minutesFromNow(24 * 60),
  })

  // WHEN: she moves it to the day after
  const later = minutesFromNow(48 * 60)
  const moved = await page.request.patch(`/api/tables/reminders/records/${id}`, {
    data: { fields: { remind_at: later } },
  })

  // THEN: it holds the new date
  expect(moved.status(), await moved.text()).toBe(200)
  const read = await readReminder(page, id)
  expect(new Date(String(read.fields?.['remind_at'])).toISOString()).toBe(later)

  // WHEN: Béa reads, changes and deletes Ana's reminder, and reads one that does not exist
  await actAs(fx, world.bea)
  const missing = await readReminder(page, '987654')
  const theirs = await readReminder(page, id)
  const change = await page.request.patch(`/api/tables/reminders/records/${id}`, {
    data: { fields: { note: 'Cancelled' } },
  })
  const remove = await page.request.delete(`/api/tables/reminders/records/${id}`)

  // THEN: each answers 404, the read exactly as the missing one
  expect(missing.status).toBe(404)
  expect(theirs).toEqual(missing)
  expect(change.status()).toBe(404)
  expect(remove.status()).toBe(404)

  // WHEN: Béa sets a reminder naming Ana as its person
  const forged = await setReminder(page, world.taskId, {
    note: 'Pick up the hinges',
    remind_at: minutesFromNow(24 * 60),
    person: world.ana.id,
  })

  // THEN: the reminder is Béa's, whoever it named
  const forgedRow = await fx.executeQuery(`SELECT person FROM reminders WHERE id = ${forged}`)
  expect(String(forgedRow.rows[0]?.person)).toBe(world.bea.id)

  // WHEN: Ana deletes her reminder
  await actAs(fx, world.ana)
  const deleted = await page.request.delete(`/api/tables/reminders/records/${id}`)

  // THEN: it is gone for her, and its note and date are unchanged by Béa's attempts
  expect(deleted.status(), await deleted.text()).toBeLessThan(300)
  expect((await readReminder(page, id)).status).toBe(404)
  const kept = await fx.executeQuery(`SELECT note FROM reminders WHERE id = ${id}`)
  expect(kept.rows[0]?.note).toBe('Call the tiler')
}

/**
 * -023: one fire delivers each due, unsent reminder to its person alone, in
 * the app and by email, about its task, and stamps it sent; the next fire
 * delivers it no second time, and a reminder not yet due waits.
 */
async function expectDueRemindersDeliveredOnce(
  fx: ReminderFixtures,
  world: ReminderWorld
): Promise<void> {
  const { page } = fx
  const samples = 'Reminder: Bring the samples'
  const alcove = 'Reminder: Measure the alcove'
  const plasterer = 'Reminder: Book the plasterer'
  // GIVEN: Béa's reminder was due ten minutes ago; Ana's was due an hour ago,
  // and another of hers is due next month
  await actAs(fx, world.bea)
  await setReminder(page, world.taskId, {
    note: 'Measure the alcove',
    remind_at: minutesFromNow(-10),
  })
  await actAs(fx, world.ana)
  const anasDue = await setReminder(page, world.taskId, {
    note: 'Bring the samples',
    remind_at: minutesFromNow(-60),
  })
  await setReminder(page, world.taskId, {
    note: 'Book the plasterer',
    remind_at: minutesFromNow(30 * 24 * 60),
  })

  // WHEN: the delivery fires
  await fireReminders(fx, world)

  // THEN: each due reminder is delivered once, to its own person alone, and the
  // one due next month is not
  expect(await deliveries(fx, world.ana.id, samples)).toBe(1)
  expect(await deliveries(fx, world.bea.id, alcove)).toBe(1)
  expect(await deliveries(fx, world.bea.id, samples)).toBe(0)
  expect(await deliveries(fx, world.ana.id, alcove)).toBe(0)
  expect(await deliveries(fx, world.ana.id, plasterer)).toBe(0)

  // AND: it reaches her by email
  const mail = await fx.mailpit.waitForEmail(
    (m) => m.To.some((to) => to.Address === world.ana.email) && m.Subject === samples,
    { timeout: 15_000 }
  )
  expect(mail.Subject).toBe(samples)

  // WHEN: the delivery fires again
  await fireReminders(fx, world)

  // THEN: neither reminder is delivered a second time, in the app or by email
  expect(await deliveries(fx, world.ana.id, samples)).toBe(1)
  expect(await deliveries(fx, world.bea.id, alcove)).toBe(1)
  const mailsToAna = (await fx.mailpit.getEmails()).filter(
    (m) => m.To.some((to) => to.Address === world.ana.email) && m.Subject === samples
  )
  expect(mailsToAna).toHaveLength(1)

  // WHEN: Ana opens her notifications and her reminder
  await actAs(fx, world.ana)
  const listed = (await myNotifications(page.request)).notifications.filter(
    (n) => n.kind === 'reminder'
  )

  // THEN: she reads it in the app, about the task, and the reminder is stamped sent
  expect(listed.filter((n) => n.title === samples)).toHaveLength(1)
  expect(listed.map((n) => n.title)).not.toContain(alcove)
  expect(listed.find((n) => n.title === samples)?.source).toEqual({
    table: 'tasks',
    recordId: world.taskId,
  })
  expect((await readReminder(page, anasDue)).fields?.['sent_at']).toBeTruthy()
}

/**
 * -024: a reminder moved to a later date before its old one was delivered is
 * not delivered by a fire after that old date, and a deleted reminder is
 * never delivered, while a due reminder beside them is.
 */
async function expectMovedAndDeletedRemindersFollowed(
  fx: ReminderFixtures,
  world: ReminderWorld
): Promise<void> {
  const { page } = fx
  // GIVEN: Ana's three reminders were all due five minutes ago
  await actAs(fx, world.ana)
  const due = minutesFromNow(-5)
  const moved = await setReminder(page, world.taskId, { note: 'Sand the treads', remind_at: due })
  const cancelled = await setReminder(page, world.taskId, {
    note: 'Oil the worktop',
    remind_at: due,
  })
  await setReminder(page, world.taskId, { note: 'Fit the hinges', remind_at: due })

  // WHEN: she moves the first to next week and deletes the second, then the delivery fires
  const nextWeek = minutesFromNow(7 * 24 * 60)
  const patch = await page.request.patch(`/api/tables/reminders/records/${moved}`, {
    data: { fields: { remind_at: nextWeek } },
  })
  expect(patch.status(), await patch.text()).toBe(200)
  const removed = await page.request.delete(`/api/tables/reminders/records/${cancelled}`)
  expect(removed.status(), await removed.text()).toBeLessThan(300)
  await fireReminders(fx, world)

  // THEN: only the reminder left as it was is delivered
  expect(await deliveries(fx, world.ana.id, 'Reminder: Fit the hinges')).toBe(1)
  expect(await deliveries(fx, world.ana.id, 'Reminder: Sand the treads')).toBe(0)
  expect(await deliveries(fx, world.ana.id, 'Reminder: Oil the worktop')).toBe(0)

  // WHEN: the delivery fires again
  await fireReminders(fx, world)

  // THEN: the deleted reminder is still never delivered, nor the moved one
  expect(await deliveries(fx, world.ana.id, 'Reminder: Oil the worktop')).toBe(0)
  expect(await deliveries(fx, world.ana.id, 'Reminder: Sand the treads')).toBe(0)

  // WHEN: Ana reads the reminder she moved
  await actAs(fx, world.ana)
  const waiting = await readReminder(page, moved)

  // THEN: it waits for its new date, unsent
  expect(new Date(String(waiting.fields?.['remind_at'])).toISOString()).toBe(nextWeek)
  expect(waiting.fields?.['sent_at'] ?? null).toBeNull()
}

/**
 * -025: once Ana's account is erased, every reminder she set is deleted from
 * the table, not left there without a person, while Béa's stay.
 */
async function expectRemindersErasedWithTheirPerson(
  fx: ReminderFixtures,
  world: ReminderWorld
): Promise<void> {
  const { page } = fx
  // GIVEN: Ana and Béa each have a reminder
  await actAs(fx, world.bea)
  await setReminder(page, world.taskId, { note: 'Return the van', remind_at: minutesFromNow(60) })
  await actAs(fx, world.ana)
  await setReminder(page, world.taskId, { note: 'Send the quote', remind_at: minutesFromNow(60) })
  const count = async (personId: string) =>
    Number(
      (
        await fx.executeQuery('SELECT count(*) AS total FROM reminders WHERE person = $1', [
          personId,
        ])
      ).rows[0]?.total
    )
  expect(await count(world.ana.id)).toBeGreaterThan(0)

  // WHEN: Ana's account is erased
  const scheduled = await page.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status(), await scheduled.text()).toBe(202)
  await fx.executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [world.ana.id]
  )
  const purge = await page.request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purge.status(), await purge.text()).toBe(200)

  // THEN: none of her reminders is left, not even one without a person
  await expect.poll(() => count(world.ana.id)).toBe(0)
  const orphans = await fx.executeQuery(
    'SELECT count(*) AS total FROM reminders WHERE person IS NULL'
  )
  expect(Number(orphans.rows[0]?.total)).toBe(0)

  // AND (control): Béa's reminders are still there
  expect(await count(world.bea.id)).toBeGreaterThan(0)
}

test.describe('US-AUTOMATIONS-ACTIONS-NOTIFICATION: Notification action and store', () => {
  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-001: a comment mentioning one member notifies that member only, naming its ticket by table and id and copying none of its fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, mailpit }) => {
      // GIVEN: Inès, Théo and Léa share the atelier; Inès opens a ticket
      await startServerWithSchema(atelierApp)
      const people = {
        theo: { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' },
        lea: { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' },
        ines: { email: mailpit.email('ines'), password: PASSWORD, name: 'Inès Ferrand' },
      } satisfies Record<string, Person>
      const { user: theo } = await createAuthenticatedMember(people.theo)
      await createAuthenticatedMember(people.lea)
      await createAuthenticatedMember(people.ines)
      const ticket = await openTicket(request, 'Lefort kitchen worktop')

      // WHEN: Inès mentions Théo in a comment
      await commentMentioning(request, ticket, 'can you check the oak delivery?', [theo.id])

      // THEN: Théo has one unread mention about the ticket
      await signIn(people.theo)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(1)
      const { notifications } = await myNotifications(request)
      expect(notifications).toHaveLength(1)
      expect(notifications[0]).toMatchObject({
        kind: 'mention',
        title: 'Inès Ferrand mentioned you on Lefort kitchen worktop',
        read: false,
        readAt: null,
        source: { table: 'tickets', recordId: ticket },
      })
      // AND: no field of the ticket was copied into it
      expect(JSON.stringify(notifications)).not.toContain('18400')

      // AND: neither Léa, who was not mentioned, nor Inès, who wrote it, has any
      for (const other of [people.lea, people.ines]) {
        await signIn(other)
        expect(await myNotifications(request)).toEqual({ notifications: [], unreadCount: 0 })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-002: a member who turned email off for mentions receives the mention in the app and no email, while a colleague left on the default receives both',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, mailpit }) => {
      // GIVEN: mentions reach members in the app and by email by default
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const leaCreds = { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' }
      const inesCreds = { email: mailpit.email('ines'), password: PASSWORD, name: 'Inès Ferrand' }
      const { user: lea } = await createAuthenticatedMember(leaCreds)
      const { user: theo } = await createAuthenticatedMember(theoCreds)

      // AND: Théo reads his preferences — the kinds' defaults — and turns email off for mentions
      const before = await request.get('/api/notifications/preferences')
      expect(before.status()).toBe(200)
      expect(await before.json()).toEqual({
        preferences: [
          {
            kind: 'mention',
            label: 'Mentions',
            channels: { inApp: true, email: true, digest: false },
          },
          {
            kind: 'reply',
            label: 'Replies',
            channels: { inApp: true, email: false, digest: true },
          },
        ],
      })
      const changed = await request.put('/api/notifications/preferences', {
        data: { preferences: [{ kind: 'mention', channels: { email: false } }] },
      })
      expect(changed.status(), await changed.text()).toBe(200)
      expect(
        ((await changed.json()) as { preferences: { kind: string; channels: object }[] })
          .preferences[0]
      ).toEqual({
        kind: 'mention',
        label: 'Mentions',
        channels: { inApp: true, email: false, digest: false },
      })

      // WHEN: Inès mentions both of them
      await createAuthenticatedMember(inesCreds)
      const ticket = await openTicket(request, 'Tanneurs staircase')
      await commentMentioning(request, ticket, 'the treads are cut, please review.', [
        theo.id,
        lea.id,
      ])

      // THEN: Léa, on the default, receives the email (the positive control)
      const leasMail = await mailpit.waitForEmail(
        (mail) => mail.To.some((to) => to.Address === leaCreds.email),
        { timeout: 15_000 }
      )
      expect(leasMail.Subject).toBe('Inès Ferrand mentioned you on Tanneurs staircase')

      // AND: Théo receives the mention in the app, and no email at all
      await signIn(theoCreds)
      expect((await myNotifications(request)).unreadCount).toBe(1)
      const mail = await mailpit.getEmails()
      expect(
        mail.filter((message) => message.To.some((to) => to.Address === theoCreds.email))
      ).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-003: mark all read brings the caller’s unread count to zero and leaves a colleague’s count unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, mailpit }) => {
      // GIVEN: Théo and Léa were each mentioned twice
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const leaCreds = { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' }
      const { user: theo } = await createAuthenticatedMember(theoCreds)
      const { user: lea } = await createAuthenticatedMember(leaCreds)
      await createAuthenticatedMember({
        email: mailpit.email('ines'),
        password: PASSWORD,
        name: 'Inès Ferrand',
      })
      const ticket = await openTicket(request, 'Moreau bathroom tiles')
      await commentMentioning(request, ticket, 'tiles arrive Tuesday.', [theo.id, lea.id])
      await commentMentioning(request, ticket, 'grout colour is anthracite.', [theo.id, lea.id])
      await signIn(theoCreds)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(2)

      // WHEN: Théo marks all read
      const marked = await request.post('/api/notifications/read-all')

      // THEN: his count is zero and both are read
      expect(marked.status(), await marked.text()).toBe(200)
      expect(await marked.json()).toEqual({ marked: 2, unreadCount: 0 })
      const after = await myNotifications(request)
      expect(after.unreadCount).toBe(0)
      expect(after.notifications.map((n) => n.read)).toEqual([true, true])

      // AND: Léa still has her two unread
      await signIn(leaCreds)
      expect((await myNotifications(request)).unreadCount).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-004: each member lists only her own notifications, newest first, and a signed-out caller lists none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      signOut,
      mailpit,
    }) => {
      // GIVEN: Théo was mentioned on two tickets, Léa on one
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const leaCreds = { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' }
      const { user: theo } = await createAuthenticatedMember(theoCreds)
      const { user: lea } = await createAuthenticatedMember(leaCreds)
      await createAuthenticatedMember({
        email: mailpit.email('ines'),
        password: PASSWORD,
        name: 'Inès Ferrand',
      })
      const roof = await openTicket(request, 'Garnier roof survey')
      const porch = await openTicket(request, 'Lemaire porch')
      await commentMentioning(request, roof, 'can you go up on Monday?', [theo.id])
      await commentMentioning(request, roof, 'please send the photos.', [lea.id])
      await commentMentioning(request, porch, 'the client confirmed the oak.', [theo.id])

      // WHEN: each lists her notifications
      await signIn(theoCreds)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(2)
      const theos = await myNotifications(request)
      await signIn(leaCreds)
      const leas = await myNotifications(request)

      // THEN: each sees her own, newest first, and nothing of the other's
      expect(theos.notifications.map((n) => n.title)).toEqual([
        'Inès Ferrand mentioned you on Lemaire porch',
        'Inès Ferrand mentioned you on Garnier roof survey',
      ])
      expect(leas.notifications.map((n) => n.title)).toEqual([
        'Inès Ferrand mentioned you on Garnier roof survey',
      ])
      const theoIds = new Set(theos.notifications.map((n) => n.id))
      expect(leas.notifications.some((n) => theoIds.has(n.id))).toBe(false)

      // AND: a signed-out caller is refused
      await signOut()
      expect((await request.get('/api/notifications')).status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-005: marking another person’s notification read answers 404 exactly as an unknown id does, and leaves hers unread',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, mailpit }) => {
      // GIVEN: Théo has one unread mention
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const leaCreds = { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' }
      const { user: theo } = await createAuthenticatedMember(theoCreds)
      await createAuthenticatedMember(leaCreds)
      const ticket = await openTicket(request, 'Ferrand shelving')
      await commentMentioning(request, ticket, 'the brackets are in.', [theo.id])
      await signIn(theoCreds)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(1)
      const theirs = (await myNotifications(request)).notifications[0]!.id

      // WHEN: Léa marks Théo's notification read, and an id that names nothing
      await signIn(leaCreds)
      const foreign = await request.post(`/api/notifications/${theirs}/read`)
      const unknown = await request.post('/api/notifications/no-such-notification/read')

      // THEN: both answer the same 404
      expect(foreign.status()).toBe(404)
      expect(unknown.status()).toBe(404)
      expect(await foreign.text()).toBe(await unknown.text())

      // AND: Théo's notification is still unread
      await signIn(theoCreds)
      expect((await myNotifications(request)).notifications[0]).toMatchObject({
        id: theirs,
        read: false,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-006: marking one notification read marks that one only and lowers the unread count by one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, mailpit }) => {
      // GIVEN: Théo has two unread mentions
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const { user: theo } = await createAuthenticatedMember(theoCreds)
      await createAuthenticatedMember({
        email: mailpit.email('ines'),
        password: PASSWORD,
        name: 'Inès Ferrand',
      })
      const ticket = await openTicket(request, 'Garnier terrace')
      await commentMentioning(request, ticket, 'decking boards ordered.', [theo.id])
      await commentMentioning(request, ticket, 'screws are stainless.', [theo.id])
      await signIn(theoCreds)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(2)
      const [newest, older] = (await myNotifications(request)).notifications

      // WHEN: he opens the older one
      const marked = await request.post(`/api/notifications/${older!.id}/read`)

      // THEN: that one is read, the newer one is not, and one remains unread
      expect(marked.status(), await marked.text()).toBe(200)
      const answer = (await marked.json()) as {
        readonly notification: ListedNotification
        readonly unreadCount: number
      }
      expect(answer.notification).toMatchObject({ id: older!.id, read: true })
      expect(typeof answer.notification.readAt).toBe('string')
      expect(answer.unreadCount).toBe(1)
      const after = await myNotifications(request)
      expect(after.notifications.find((n) => n.id === newest!.id)?.read).toBe(false)
      expect(after.unreadCount).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-007: a notification step naming a kind the app does not declare is refused when the configuration is loaded, naming the kind',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an app declaring mention and reply, and a step sending a "reaction"
      const configPath = await createTempConfigFile(
        JSON.stringify({
          ...atelierApp,
          automations: [
            {
              ...notifyMentions,
              actions: [
                {
                  ...notifyMentions.actions[0],
                  props: { ...notifyMentions.actions[0]!.props, kind: 'reaction' },
                },
              ],
            },
          ],
        }),
        'json'
      )
      try {
        // WHEN: the configuration is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, naming the undeclared kind and the declared ones
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr).toContain('reaction')
        expect(result.stderr).toContain('mention')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-008: the retention sweep deletes notifications read more than 90 days ago by default, and keeps unread ones and recently read ones',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: Théo has three mentions — one read 120 days ago, one read today, one unread
      await startServerWithSchema(atelierApp)
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const { user: theo } = await createAuthenticatedMember(theoCreds)
      await createAuthenticatedMember({
        email: mailpit.email('ines'),
        password: PASSWORD,
        name: 'Inès Ferrand',
      })
      const ticket = await openTicket(request, 'Lefort pantry')
      for (const text of ['old one.', 'recent one.', 'unread one.']) {
        await commentMentioning(request, ticket, text, [theo.id])
      }
      await signIn(theoCreds)
      await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(3)
      const [unread, recent, old] = (await myNotifications(request)).notifications
      for (const read of [recent!, old!]) {
        expect((await request.post(`/api/notifications/${read.id}/read`)).status()).toBe(200)
      }
      await executeQuery(
        `UPDATE system.notifications SET read_at = now() - INTERVAL '120 days' WHERE id = '${old!.id}'`
      )

      // WHEN: the retention sweep runs
      const swept = await request.post('/api/internal/notifications/retention-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status(), await swept.text()).toBe(200)

      // THEN: only the notification read 120 days ago is gone
      const kept = (await myNotifications(request)).notifications.map((n) => n.id)
      expect(kept).toEqual([unread!.id, recent!.id])
      const stored = await executeQuery(
        `SELECT count(*) AS total FROM system.notifications WHERE id = '${old!.id}'`
      )
      expect(Number(stored.rows[0]?.total)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-009: the retention sweep deletes a digest-only notification created more than 90 days ago although it was never read, and keeps one created inside the window',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: mentions are kept for the digest only — not listed in the app, not emailed —
      // and Théo has two of them, one created 120 days ago and one created today
      await startServerWithSchema(digestOnlyAtelierApp)
      const { user: theo } = await createAuthenticatedMember({
        email: mailpit.email('theo'),
        password: PASSWORD,
        name: 'Théo Lemaire',
      })
      await createAuthenticatedMember({
        email: mailpit.email('ines'),
        password: PASSWORD,
        name: 'Inès Ferrand',
      })
      const ticket = await openTicket(request, 'Lefort pantry')
      for (const text of ['old one.', 'recent one.']) {
        await commentMentioning(request, ticket, text, [theo.id])
      }
      const keptForDigest = () => keptForDigestOf(executeQuery, theo.id)
      await expect.poll(async () => (await keptForDigest()).length).toBe(2)
      const [old, recent] = await keptForDigest()
      await executeQuery(
        `UPDATE system.notifications SET created_at = now() - INTERVAL '120 days' WHERE id = '${old!.id}'`
      )

      // WHEN: the retention sweep runs
      const swept = await request.post('/api/internal/notifications/retention-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status(), await swept.text()).toBe(200)

      // THEN: the digest-only notification older than the retention is gone although
      // nobody ever read it, and the one created today stays
      expect((await keptForDigest()).map((n) => n.id)).toEqual([recent!.id])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-NOTIFICATION-010: An `sms` step texts a customer through a `json` gateway: one POST of to, from and body with the bearer token, the step answering sent 1 and the gateway's id, and no run row holding the token",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the shipping desk, texting through the operator's json gateway
        await startServerWithSchema(shippingDeskApp, { env: jsonGatewayEnv(gateway) })

        // WHEN: an order ships to a customer whose phone is on the webhook
        const run = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639985678',
          reference: 'ORD-2231',
        })

        // THEN: the gateway received exactly one JSON POST naming the number, the sender and the text
        expect(run.status).toBe('completed')
        const [sent, ...more] = gateway.received()
        expect(more).toEqual([])
        expect(sent?.contentType).toContain('application/json')
        expect(sent?.authorization).toBe('Bearer gw-token-7f3a91')
        expect(JSON.parse(sent?.body ?? '{}')).toEqual({
          to: '+33639985678',
          from: 'Atelier',
          body: 'Your order ORD-2231 has shipped.',
        })

        // AND: the step answers how many were sent and the gateway's id, never the number
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.output).toEqual({ sent: 1, ids: ['SM0001'] })

        // AND: the gateway's token is kept nowhere in the run
        expect(await storedRunText(executeQuery, run.id)).not.toContain('gw-token-7f3a91')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-011: Under `SMS_GATEWAY_FORMAT=twilio` the step sends a form POST of To, From and Body with HTTP Basic built from the gateway user and token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the desk on a Twilio-compatible gateway
        await startServerWithSchema(shippingDeskApp, {
          env: {
            SMS_GATEWAY_URL: gateway.url,
            SMS_GATEWAY_FORMAT: 'twilio',
            SMS_GATEWAY_USER: ACCOUNT_SID,
            SMS_GATEWAY_TOKEN: 'twilio-auth-token',
            SMS_FROM: '+12025550106',
            SMS_ALLOWED_COUNTRY_CODES: '44',
          },
        })

        // WHEN: an order ships
        const run = await textFor(request, executeQuery, 'text-customer', {
          phone: '+447700900123',
          reference: 'ORD-2232',
        })

        // THEN: one form-encoded POST with To, From and Body
        expect(run.status).toBe('completed')
        const [sent] = gateway.received()
        expect(sent?.contentType).toContain('application/x-www-form-urlencoded')
        const form = new URLSearchParams(sent?.body ?? '')
        expect(form.get('To')).toBe('+447700900123')
        expect(form.get('From')).toBe('+12025550106')
        expect(form.get('Body')).toBe('Your order ORD-2232 has shipped.')

        // AND: authenticated with HTTP Basic, user and token
        const basic = Buffer.from(`${ACCOUNT_SID}:twilio-auth-token`).toString('base64')
        expect(sent?.authorization).toBe(`Basic ${basic}`)
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-012: With no gateway configured the step fails naming SMS_GATEWAY_URL, and a malformed gateway URL, an unknown format or twilio without its user refuses to start naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk on a host that configured no gateway
      await startServerWithSchema(shippingDeskApp)

      // WHEN: an order ships
      const run = await textFor(request, executeQuery, 'text-customer', {
        phone: '+33639985678',
        reference: 'ORD-2233',
      })

      // THEN: the run fails on the step, naming the variable to set
      expect(run.status).toBe('failed')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toContain('SMS_GATEWAY_URL')

      // WHEN / THEN: each malformed gateway setting refuses the boot, naming its variable
      const refusals: ReadonlyArray<readonly [Record<string, string>, string]> = [
        [
          { SMS_GATEWAY_URL: 'ftp://sms.example.net/send', SMS_ALLOWED_COUNTRY_CODES: '*' },
          'SMS_GATEWAY_URL',
        ],
        [
          {
            SMS_GATEWAY_URL: 'https://sms.example.net/send',
            SMS_GATEWAY_FORMAT: 'vonage',
            SMS_ALLOWED_COUNTRY_CODES: '*',
          },
          'SMS_GATEWAY_FORMAT',
        ],
        [
          {
            SMS_GATEWAY_URL: 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json',
            SMS_GATEWAY_FORMAT: 'twilio',
            SMS_GATEWAY_TOKEN: 'twilio-auth-token',
            SMS_FROM: '+12025550106',
            SMS_ALLOWED_COUNTRY_CODES: '*',
          },
          'SMS_GATEWAY_USER',
        ],
        [{ SOVRIUM_AUTOMATION_SMS_PER_HOUR: 'plenty' }, 'SOVRIUM_AUTOMATION_SMS_PER_HOUR'],
      ]
      for (const [env, variable] of refusals) {
        const refusal = await bootRefusal(
          startServerWithSchema(shippingDeskApp, { mode: 'spawn', env, freshDatabase: true })
        )
        expect(refusal, `${variable} should refuse to start`).toBeDefined()
        expect(refusal).toContain(variable)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-013: A recipient not in international form, more than 10 recipients, an empty or over-long body and a control character each fail the step by position or bound, send nothing and never quote the number',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: the desk on a working gateway, with a body taken from the caller
        await startServerWithSchema(
          {
            ...shippingDeskApp,
            automations: [
              ...shippingDeskApp.automations,
              {
                name: 'text-note',
                trigger: { type: 'webhook' as const, method: 'POST' as const },
                actions: [smsStep('+33639985678', '{{trigger.data.body.note}}')],
              },
            ],
          },
          { env: jsonGatewayEnv(gateway) }
        )

        // WHEN: the second of three numbers is a local number
        const local = await textFor(request, executeQuery, 'text-team', {
          phones: ['+33639985678', '0639985678', '+33639985432'],
        })

        // THEN: the step fails naming position 2, without quoting the number
        const [localStep] = await findRunSteps(executeQuery, local.id)
        expect(localStep?.status).toBe('failed')
        expect(String(localStep?.error)).toContain('recipient 2')
        expect(String(localStep?.error)).not.toContain('0639985678')

        // WHEN: eleven numbers are sent
        const eleven = await textFor(request, executeQuery, 'text-team', {
          phones: Array.from({ length: 11 }, (_, i) => `+336399856${String(i).padStart(2, '0')}`),
        })
        const [elevenStep] = await findRunSteps(executeQuery, eleven.id)
        expect(String(elevenStep?.error)).toContain('10')

        // WHEN: the body renders empty, past 1600 characters, or holds a control character
        for (const [note, bound] of [
          ['', '1'],
          ['x'.repeat(1601), '1600'],
          ['Gate code\u0007 4412', 'U+0007'],
        ] as const) {
          const run = await textFor(request, executeQuery, 'text-note', { note })
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(step?.status, `body ${JSON.stringify(note.slice(0, 12))}`).toBe('failed')
          expect(String(step?.error)).toContain(bound)
          expect(String(step?.error)).not.toContain('Gate code')
        }

        // AND: not one message reached the gateway
        expect(gateway.received()).toEqual([])
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-014: Under an hourly ceiling of 2, a step for 3 recipients sends none and fails naming SOVRIUM_AUTOMATION_SMS_PER_HOUR, a step for 2 is sent, and a repeat texting once per pass stops sending at the ceiling',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a host allowing each automation two messages an hour
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SOVRIUM_AUTOMATION_SMS_PER_HOUR: '2' }),
        })
        const team = ['+33639985671', '+33639985672', '+33639985673']

        // WHEN: one webhook asks for three recipients at once
        const three = await textFor(request, executeQuery, 'text-team', { phones: team })

        // THEN: none is sent and the step fails naming the ceiling and its variable
        const [threeStep] = await findRunSteps(executeQuery, three.id)
        expect(threeStep?.status).toBe('failed')
        expect(String(threeStep?.error)).toContain('SOVRIUM_AUTOMATION_SMS_PER_HOUR')
        expect(String(threeStep?.error)).toContain('2')
        expect(gateway.received()).toEqual([])

        // WHEN: two recipients are asked for
        const two = await textFor(request, executeQuery, 'text-team', { phones: team.slice(0, 2) })

        // THEN: both are sent, and the allowance is now spent for that automation
        expect(two.status).toBe('completed')
        expect(gateway.received()).toHaveLength(2)
        const one = await textFor(request, executeQuery, 'text-team', { phones: team.slice(2) })
        expect(one.status).toBe('failed')
        expect(gateway.received()).toHaveLength(2)

        // WHEN: another automation repeats a message four times in one run
        const passes = await textFor(request, executeQuery, 'text-every-pass', {
          phone: '+33639985678',
        })

        // THEN: its own allowance sends the first two passes, and the third fails the loop
        expect(passes.status).toBe('failed')
        const loopBodies = gateway
          .received()
          .slice(2)
          .map((r) => (JSON.parse(r.body) as { body: string }).body)
        expect(loopBodies).toEqual(['Pass 1', 'Pass 2'])
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-015: A gateway host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host before anything is sent, and a gateway answering a redirect fails the step naming the status without following it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      const elsewhere = await startSmsGateway()
      try {
        // GIVEN: a host whose outbound allow-list names only a payments API
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com' }),
        })

        // WHEN: an order ships
        const blocked = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639985678',
          reference: 'ORD-2240',
        })

        // THEN: the step fails naming the gateway's host, and the gateway saw nothing
        const [blockedStep] = await findRunSteps(executeQuery, blocked.id)
        expect(blockedStep?.status).toBe('failed')
        expect(String(blockedStep?.error)).toContain(gateway.host)
        expect(gateway.received()).toEqual([])

        // GIVEN: the same desk without the allow-list, on a gateway that answers a redirect
        // (an in-process reboot keeps the previous boot's variables: blank the allow-list)
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SOVRIUM_EGRESS_ALLOW_HOSTS: '' }),
          freshDatabase: true,
        })
        gateway.answer(302, { Location: elsewhere.url })

        // WHEN: an order ships
        const redirected = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639985678',
          reference: 'ORD-2241',
        })

        // THEN: the step fails naming the status, and the redirect target was never called
        const [redirectedStep] = await findRunSteps(executeQuery, redirected.id)
        expect(redirectedStep?.status).toBe('failed')
        expect(String(redirectedStep?.error)).toContain('302')
        expect(gateway.received()).toHaveLength(1)
        expect(elsewhere.received()).toEqual([])
      } finally {
        await gateway.stop()
        await elsewhere.stop()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-NOTIFICATION-016: In a confidential automation the message is sent, and neither the number nor the text reaches the run's rows, its steps or its error",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a confidential automation texting the customer, and an ordinary one as control
        await startServerWithSchema(shippingDeskApp, { env: jsonGatewayEnv(gateway) })

        // WHEN: an order ships through each
        const secret = await textFor(request, executeQuery, 'text-customer-confidential', {
          phone: '+33639982222',
          reference: 'ORD-SECRET-77',
        })
        const ordinary = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639984444',
          reference: 'ORD-OPEN-78',
        })

        // THEN: both messages were sent
        expect(secret.status).toBe('completed')
        expect(gateway.received().map((r) => (JSON.parse(r.body) as { to: string }).to)).toEqual([
          '+33639982222',
          '+33639984444',
        ])

        // AND: the confidential run keeps neither the number nor the text, while the
        // ordinary run's row shows the trigger data is stored at all
        const secretText = await storedRunText(executeQuery, secret.id)
        expect(secretText).not.toContain('+33639982222')
        expect(secretText).not.toContain('ORD-SECRET-77')
        expect(await storedRunText(executeQuery, ordinary.id)).toContain('ORD-OPEN-78')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-018: An sms step with `retry` whose gateway took the first message and refused the second fails without a further attempt, saying 1 of 2 were sent and that it was not retried, and no number is texted twice',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a gateway that takes the first message it receives and answers 503 to every later one
      const gateway = await startSmsGateway((nth) => (nth === 1 ? 200 : 503))
      const runGateway = await startSmsGateway((nth) => (nth === 1 ? 200 : 503))
      try {
        // AND: the desk texting its team with a step retried three times, and an automation retried as a whole
        const retried = {
          ...smsStep(
            '{{trigger.data.body.phones}}',
            'Order {{trigger.data.body.reference}} is ready.'
          ),
          retry: { maxAttempts: 3 },
        }
        await startServerWithSchema(
          {
            ...shippingDeskApp,
            automations: [
              {
                name: 'text-team-retried',
                trigger: { type: 'webhook' as const, method: 'POST' as const },
                actions: [retried],
              },
            ],
          },
          { env: jsonGatewayEnv(gateway) }
        )
        const team = ['+33639985671', '+33639985672']

        // WHEN: the team is texted
        const run = await textFor(request, executeQuery, 'text-team-retried', {
          phones: team,
          reference: 'ORD-2250',
        })

        // THEN: the step fails once, saying how many went and that it was not retried
        expect(run.status).toBe('failed')
        const steps = await findRunSteps(executeQuery, run.id)
        const error = String(steps.at(-1)?.error)
        expect(error).toContain('1 of 2')
        expect(error).toMatch(/not retried/i)

        // AND: the gateway saw each number once, the first never again
        expect(gateway.received().map((r) => (JSON.parse(r.body) as { to: string }).to)).toEqual(
          team
        )

        // GIVEN: the same step under an automation-level retry, on a fresh gateway
        await startServerWithSchema(
          {
            ...shippingDeskApp,
            automations: [
              {
                name: 'text-team-run-retried',
                trigger: { type: 'webhook' as const, method: 'POST' as const },
                retry: { maxAttempts: 3 },
                actions: [smsStep('{{trigger.data.body.phones}}', 'Order ready.')],
              },
            ],
          },
          { env: jsonGatewayEnv(runGateway), freshDatabase: true }
        )

        // WHEN: the team is texted through it
        await textFor(request, executeQuery, 'text-team-run-retried', { phones: team })

        // THEN: no attempt texts the first number again
        await expect
          .poll(
            async () => (await getLatestRunByName(executeQuery, 'text-team-run-retried')).status
          )
          .toMatch(/failed|exhausted/)
        expect(runGateway.received().map((r) => (JSON.parse(r.body) as { to: string }).to)).toEqual(
          team
        )
      } finally {
        await gateway.stop()
        await runGateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-019: Without SMS_ALLOWED_COUNTRY_CODES an sms step sends nothing and fails naming it, a recipient outside the listed calling codes fails the step by position before anything is sent, and a malformed list refuses to start',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a gateway configured, and no list of where the instance may text
        // (an in-process reboot keeps the previous boot's variables: blank it)
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: '' }),
        })

        // WHEN: an order ships
        const unlisted = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639985678',
          reference: 'ORD-2260',
        })

        // THEN: the step fails naming the variable, and nothing reached the gateway
        const [unlistedStep] = await findRunSteps(executeQuery, unlisted.id)
        expect(unlistedStep?.status).toBe('failed')
        expect(String(unlistedStep?.error)).toContain('SMS_ALLOWED_COUNTRY_CODES')
        expect(gateway.received()).toEqual([])

        // GIVEN: the instance may text France and the United Kingdom
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: '33,44' }),
          freshDatabase: true,
        })

        // WHEN: the team list holds a British number, then one outside both codes
        const abroad = await textFor(request, executeQuery, 'text-team', {
          phones: ['+447700900456', '+493023125012'],
        })

        // THEN: the step fails by the second recipient's position and the variable,
        // quoting no number, and the first was not sent either
        const [abroadStep] = await findRunSteps(executeQuery, abroad.id)
        expect(abroadStep?.status).toBe('failed')
        expect(String(abroadStep?.error)).toContain('recipient 2')
        expect(String(abroadStep?.error)).toContain('SMS_ALLOWED_COUNTRY_CODES')
        expect(String(abroadStep?.error)).not.toContain('493023125012')
        expect(gateway.received()).toEqual([])

        // AND: a French customer is texted (control)
        const home = await textFor(request, executeQuery, 'text-customer', {
          phone: '+33639985678',
          reference: 'ORD-2261',
        })
        expect(home.status).toBe('completed')
        expect(gateway.received()).toHaveLength(1)

        // WHEN / THEN: a list that is not calling codes refuses to start, naming it
        const refusal = await bootRefusal(
          startServerWithSchema(shippingDeskApp, {
            mode: 'spawn',
            env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: 'France,+33' }),
            freshDatabase: true,
          })
        )
        expect(refusal).toBeDefined()
        expect(refusal).toContain('SMS_ALLOWED_COUNTRY_CODES')
      } finally {
        await gateway.stop()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-020: A number written twice in `to` is texted once and counted once, and an `http://` gateway carrying a token refuses to start naming SMS_GATEWAY_URL while a loopback one starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const gateway = await startSmsGateway()
      try {
        // GIVEN: a host allowing each automation two messages an hour, on a loopback gateway
        // reached over http with a token: the gateway on the same host starts (control)
        await startServerWithSchema(shippingDeskApp, {
          env: jsonGatewayEnv(gateway, { SOVRIUM_AUTOMATION_SMS_PER_HOUR: '2' }),
        })

        // WHEN: the team list names the same manager twice and a driver once
        const run = await textFor(request, executeQuery, 'text-team', {
          phones: ['+33639985671', '+33639985671', '+33639985672'],
        })

        // THEN: each number is texted once, and the step counts two within the ceiling of two
        expect(run.status).toBe('completed')
        expect(gateway.received().map((r) => (JSON.parse(r.body) as { to: string }).to)).toEqual([
          '+33639985671',
          '+33639985672',
        ])
        const [step] = await findRunSteps(executeQuery, run.id)
        expect((step?.output as { sent: number }).sent).toBe(2)

        // WHEN / THEN: a gateway on another host reached over http with the token refuses to start
        const refusal = await bootRefusal(
          startServerWithSchema(shippingDeskApp, {
            mode: 'spawn',
            env: {
              SMS_GATEWAY_URL: 'http://sms.atelier-gateway.example/v1/messages',
              SMS_GATEWAY_TOKEN: 'gw-token-7f3a91',
              SMS_FROM: 'Atelier',
              SMS_ALLOWED_COUNTRY_CODES: '*',
            },
            freshDatabase: true,
          })
        )
        expect(refusal).toBeDefined()
        expect(refusal).toContain('SMS_GATEWAY_URL')
        expect(refusal).not.toContain('gw-token-7f3a91')
      } finally {
        await gateway.stop()
      }
    }
  )

  // Stays fixme: it needs the action switch-off variable, SOVRIUM_AUTOMATION_DISABLED_ACTIONS,
  // for which the step is registered as notification.sms.
  test.fixme(
    'APP-AUTOMATION-ACTION-NOTIFICATION-017: With SOVRIUM_AUTOMATION_DISABLED_ACTIONS listing notification.sms, an app declaring an sms step inside a loop refuses to start, naming the automation, the step and the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a host that switches text messages off
      const env = {
        SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'notification.sms',
        SMS_GATEWAY_URL: 'https://sms.example.net/v1/messages',
        SMS_ALLOWED_COUNTRY_CODES: '*',
      }

      // WHEN: the shipping desk, whose repeat texts on every pass, starts on it
      const refusal = await bootRefusal(
        startServerWithSchema(shippingDeskApp, { mode: 'spawn', env })
      )

      // THEN: the boot is refused naming the variable, an automation and its step
      expect(refusal).toBeDefined()
      expect(refusal).toContain('SOVRIUM_AUTOMATION_DISABLED_ACTIONS')
      expect(refusal).toContain('textCustomer')
      expect(refusal).toContain('notification.sms')

      // AND: the same app without the variable starts (control)
      await startServerWithSchema(shippingDeskApp, {
        mode: 'spawn',
        env: {
          SMS_GATEWAY_URL: env.SMS_GATEWAY_URL,
          SMS_ALLOWED_COUNTRY_CODES: env.SMS_ALLOWED_COUNTRY_CODES,
        },
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-021: a person sets a reminder on a task from the task’s page, the task already chosen, and finds it in her own list, while another person’s list shows only hers',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the reminders recipe, a task, and two members
      await startServerWithSchema(remindersApp)
      const world = await setUpReminderWorld(
        page,
        mailpit,
        createAuthenticatedAdmin,
        createAuthenticatedMember
      )
      // WHEN: Ana sets a reminder from the task's page and Béa opens her own list
      // THEN: the reminder is Ana's, on that task, listed for her and not for Béa
      await expectReminderSetFromTaskPage(
        reminderFixturesOf({ page, signIn, executeQuery, mailpit }, world),
        world
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-022: a person changes her reminder’s date and deletes it, and another person reading, changing or deleting it is answered 404 exactly as a reminder that does not exist, and cannot set one in her name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the reminders recipe, a task, and two members
      await startServerWithSchema(remindersApp)
      const world = await setUpReminderWorld(
        page,
        mailpit,
        createAuthenticatedAdmin,
        createAuthenticatedMember
      )
      // WHEN: Ana moves and deletes her reminder, and Béa tries to read, change or forge one
      // THEN: Ana's changes hold, and every attempt of Béa's answers as a missing reminder
      await expectRemindersKeptToTheirPerson(
        reminderFixturesOf({ page, signIn, executeQuery, mailpit }, world),
        world
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-023: the scheduled delivery notifies each due, unsent reminder’s person alone, in the app and by email, about its task, stamps it sent, and delivers it no second time on the next fire',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the reminders recipe, a task, and two members
      await startServerWithSchema(remindersApp)
      const world = await setUpReminderWorld(
        page,
        mailpit,
        createAuthenticatedAdmin,
        createAuthenticatedMember
      )
      // WHEN: reminders come due and the delivery fires twice
      // THEN: each due reminder reaches its own person once, in the app and by email
      await expectDueRemindersDeliveredOnce(
        reminderFixturesOf({ page, signIn, executeQuery, mailpit }, world),
        world
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-024: a reminder moved to a later date is not delivered once its old date has passed and waits unsent for its new one, and a deleted reminder is never delivered, while a due reminder beside them is',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the reminders recipe, a task, and two members
      await startServerWithSchema(remindersApp)
      const world = await setUpReminderWorld(
        page,
        mailpit,
        createAuthenticatedAdmin,
        createAuthenticatedMember
      )
      // WHEN: Ana moves one due reminder later and deletes another before the delivery fires
      // THEN: neither is delivered, and the one she left as it was is
      await expectMovedAndDeletedRemindersFollowed(
        reminderFixturesOf({ page, signIn, executeQuery, mailpit }, world),
        world
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-025: once a person’s account is erased, every reminder she set is deleted from the table rather than left without a person, and another person’s reminders stay',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the reminders recipe, a task, and two members
      await startServerWithSchema(remindersApp)
      const world = await setUpReminderWorld(
        page,
        mailpit,
        createAuthenticatedAdmin,
        createAuthenticatedMember
      )
      // WHEN: Ana's account is erased
      // THEN: her reminders are gone and Béa's stay
      await expectRemindersErasedWithTheirPerson(
        reminderFixturesOf({ page, signIn, executeQuery, mailpit }, world),
        world
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-NOTIFICATION-REGRESSION:members are notified of their mentions as each chose, list only their own and mark them read',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
      mailpit,
    }) => {
      const theoCreds = { email: mailpit.email('theo'), password: PASSWORD, name: 'Théo Lemaire' }
      const leaCreds = { email: mailpit.email('lea'), password: PASSWORD, name: 'Léa Garnier' }
      const inesCreds = { email: mailpit.email('ines'), password: PASSWORD, name: 'Inès Ferrand' }

      // One boot serves -001..-008; -007 validates a sibling config through the CLI, without a
      // boot; -009 reboots on a fresh database with mentions kept for the digest only.
      const { theoId, leaId, ticket } =
        await test.step('Setup: the atelier, three members and a ticket', async () => {
          await startServerWithSchema(atelierApp)
          const { user: lea } = await createAuthenticatedMember(leaCreds)
          const { user: theo } = await createAuthenticatedMember(theoCreds)
          const off = await request.put('/api/notifications/preferences', {
            data: { preferences: [{ kind: 'mention', channels: { email: false } }] },
          })
          expect(off.status()).toBe(200)
          await createAuthenticatedMember(inesCreds)
          return {
            theoId: theo.id,
            leaId: lea.id,
            ticket: await openTicket(request, 'Lefort kitchen worktop'),
          }
        })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-001: a comment mentioning one member notifies that member only, naming its ticket by table and id and copying none of its fields', async () => {
        await commentMentioning(request, ticket, 'can you check the oak delivery?', [theoId])
        await signIn(theoCreds)
        await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(1)
        expect((await myNotifications(request)).notifications[0]).toMatchObject({
          kind: 'mention',
          source: { table: 'tickets', recordId: ticket },
        })
        await signIn(leaCreds)
        expect((await myNotifications(request)).unreadCount).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-002: a member who turned email off for mentions receives the mention in the app and no email, while a colleague left on the default receives both', async () => {
        await signIn(inesCreds)
        await commentMentioning(request, ticket, 'and the hinges too.', [theoId, leaId])
        await mailpit.waitForEmail((mail) => mail.To.some((to) => to.Address === leaCreds.email), {
          timeout: 15_000,
        })
        const toTheo = (await mailpit.getEmails()).filter((mail) =>
          mail.To.some((to) => to.Address === theoCreds.email)
        )
        expect(toTheo).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-004: each member lists only her own notifications, newest first, and a signed-out caller lists none', async () => {
        await signIn(theoCreds)
        await expect.poll(async () => (await myNotifications(request)).unreadCount).toBe(2)
        await signIn(leaCreds)
        expect((await myNotifications(request)).notifications).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-005: marking another person’s notification read answers 404 exactly as an unknown id does, and leaves hers unread', async () => {
        await signIn(theoCreds)
        const theirs = (await myNotifications(request)).notifications[0]!.id
        await signIn(leaCreds)
        expect((await request.post(`/api/notifications/${theirs}/read`)).status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-006: marking one notification read marks that one only and lowers the unread count by one', async () => {
        await signIn(theoCreds)
        const [, older] = (await myNotifications(request)).notifications
        const marked = await request.post(`/api/notifications/${older!.id}/read`)
        expect(((await marked.json()) as { unreadCount: number }).unreadCount).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-003: mark all read brings the caller’s unread count to zero and leaves a colleague’s count unchanged', async () => {
        expect(await (await request.post('/api/notifications/read-all')).json()).toEqual({
          marked: 1,
          unreadCount: 0,
        })
        await signIn(leaCreds)
        expect((await myNotifications(request)).unreadCount).toBe(1)
        await signOut()
        expect((await request.get('/api/notifications')).status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-008: the retention sweep deletes notifications read more than 90 days ago by default, and keeps unread ones and recently read ones', async () => {
        await signIn(theoCreds)
        const [newest, older] = (await myNotifications(request)).notifications
        await executeQuery(
          `UPDATE system.notifications SET read_at = now() - INTERVAL '120 days' WHERE id = '${older!.id}'`
        )
        const swept = await request.post('/api/internal/notifications/retention-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.status()).toBe(200)
        expect((await myNotifications(request)).notifications.map((n) => n.id)).toEqual([
          newest!.id,
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-007: a notification step naming a kind the app does not declare is refused when the configuration is loaded, naming the kind', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            ...atelierApp,
            automations: [
              {
                ...notifyMentions,
                actions: [
                  {
                    ...notifyMentions.actions[0],
                    props: { ...notifyMentions.actions[0]!.props, kind: 'reaction' },
                  },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain('reaction')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-009: the retention sweep deletes a digest-only notification created more than 90 days ago although it was never read, and keeps one created inside the window', async () => {
        await startServerWithSchema(digestOnlyAtelierApp, { freshDatabase: true })
        const { user: theo } = await createAuthenticatedMember(theoCreds)
        await createAuthenticatedMember(inesCreds)
        const pantry = await openTicket(request, 'Lefort pantry')
        for (const text of ['old one.', 'recent one.']) {
          await commentMentioning(request, pantry, text, [theo.id])
        }
        await expect.poll(async () => (await keptForDigestOf(executeQuery, theo.id)).length).toBe(2)
        const [old, recent] = await keptForDigestOf(executeQuery, theo.id)
        await executeQuery(
          `UPDATE system.notifications SET created_at = now() - INTERVAL '120 days' WHERE id = '${old!.id}'`
        )
        const swept = await request.post('/api/internal/notifications/retention-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.status()).toBe(200)
        expect((await keptForDigestOf(executeQuery, theo.id)).map((n) => n.id)).toEqual([
          recent!.id,
        ])
      })

      // Text messages: the shipping desk on its own boots, each against a gateway double.
      const gateway = await startSmsGateway()
      const elsewhere = await startSmsGateway()
      const sentBodies = () =>
        gateway.received().map((r) => JSON.parse(r.body) as { to: string; body: string })
      try {
        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-010: an sms step texts through a json gateway with the bearer token, answering the count and ids only', async () => {
          await startServerWithSchema(shippingDeskApp, {
            env: jsonGatewayEnv(gateway, { SOVRIUM_AUTOMATION_SMS_PER_HOUR: '2' }),
            freshDatabase: true,
          })
          const run = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2231',
          })
          expect(run.status).toBe('completed')
          expect(gateway.received()[0]?.authorization).toBe('Bearer gw-token-7f3a91')
          expect(sentBodies()).toEqual([
            { to: '+33639985678', from: 'Atelier', body: 'Your order ORD-2231 has shipped.' },
          ])
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(step?.output).toEqual({ sent: 1, ids: ['SM0001'] })
          expect(await storedRunText(executeQuery, run.id)).not.toContain('gw-token-7f3a91')
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-013: a bad recipient or body fails by position or bound and sends nothing', async () => {
          const local = await textFor(request, executeQuery, 'text-team', {
            phones: ['+33639985678', '0639985678'],
          })
          const [localStep] = await findRunSteps(executeQuery, local.id)
          expect(String(localStep?.error)).toContain('recipient 2')
          expect(String(localStep?.error)).not.toContain('0639985678')
          const eleven = await textFor(request, executeQuery, 'text-team', {
            phones: Array.from({ length: 11 }, (_, i) => `+336399856${String(i).padStart(2, '0')}`),
          })
          const [elevenStep] = await findRunSteps(executeQuery, eleven.id)
          expect(String(elevenStep?.error)).toContain('10')
          expect(gateway.received()).toHaveLength(1)
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-014: past the hourly ceiling a step sends none and fails naming the variable', async () => {
          const team = ['+33639985671', '+33639985672', '+33639985673']
          const three = await textFor(request, executeQuery, 'text-team', { phones: team })
          const [threeStep] = await findRunSteps(executeQuery, three.id)
          expect(String(threeStep?.error)).toContain('SOVRIUM_AUTOMATION_SMS_PER_HOUR')
          expect(gateway.received()).toHaveLength(1)
          const two = await textFor(request, executeQuery, 'text-team', {
            phones: team.slice(0, 2),
          })
          expect(two.status).toBe('completed')
          expect(gateway.received()).toHaveLength(3)
          const passes = await textFor(request, executeQuery, 'text-every-pass', {
            phone: '+33639985678',
          })
          expect(passes.status).toBe('failed')
          expect(
            sentBodies()
              .slice(3)
              .map((sent) => sent.body)
          ).toEqual(['Pass 1', 'Pass 2'])
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-016: a confidential run keeps neither the number nor the text', async () => {
          const secret = await textFor(request, executeQuery, 'text-customer-confidential', {
            phone: '+33639982222',
            reference: 'ORD-SECRET-77',
          })
          expect(secret.status).toBe('completed')
          expect(sentBodies().at(-1)?.to).toBe('+33639982222')
          const secretText = await storedRunText(executeQuery, secret.id)
          expect(secretText).not.toContain('+33639982222')
          expect(secretText).not.toContain('ORD-SECRET-77')
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-015: a gateway answering a redirect fails naming the status, unfollowed', async () => {
          gateway.answer(302, { Location: elsewhere.url })
          const redirected = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2241',
          })
          const [redirectedStep] = await findRunSteps(executeQuery, redirected.id)
          expect(String(redirectedStep?.error)).toContain('302')
          expect(elsewhere.received()).toEqual([])
          gateway.answer(200)
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-020: a number written twice is texted and counted once, and an http gateway carrying a token off this host refuses to start', async () => {
          // A server started again counts afresh: the ceiling of two is whole for this step.
          await startServerWithSchema(shippingDeskApp, {
            env: jsonGatewayEnv(gateway, { SOVRIUM_AUTOMATION_SMS_PER_HOUR: '2' }),
            freshDatabase: true,
          })
          const before = gateway.received().length
          const run = await textFor(request, executeQuery, 'text-team', {
            phones: ['+33639985671', '+33639985671', '+33639985672'],
          })
          expect(run.status).toBe('completed')
          expect(
            sentBodies()
              .slice(before)
              .map((sent) => sent.to)
          ).toEqual(['+33639985671', '+33639985672'])
          const [step] = await findRunSteps(executeQuery, run.id)
          expect((step?.output as { sent: number }).sent).toBe(2)
          const refusal = await bootRefusal(
            startServerWithSchema(shippingDeskApp, {
              mode: 'spawn',
              env: {
                SMS_GATEWAY_URL: 'http://sms.atelier-gateway.example/v1/messages',
                SMS_GATEWAY_TOKEN: 'gw-token-7f3a91',
                SMS_FROM: 'Atelier',
                SMS_ALLOWED_COUNTRY_CODES: '*',
              },
              freshDatabase: true,
            })
          )
          expect(refusal).toContain('SMS_GATEWAY_URL')
          expect(refusal).not.toContain('gw-token-7f3a91')
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-019: without SMS_ALLOWED_COUNTRY_CODES nothing is texted, a recipient outside the listed codes fails by position, and a malformed list refuses to start', async () => {
          const before = gateway.received().length
          await startServerWithSchema(shippingDeskApp, {
            env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: '' }),
            freshDatabase: true,
          })
          const unlisted = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2260',
          })
          const [unlistedStep] = await findRunSteps(executeQuery, unlisted.id)
          expect(String(unlistedStep?.error)).toContain('SMS_ALLOWED_COUNTRY_CODES')
          await startServerWithSchema(shippingDeskApp, {
            env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: '33,44' }),
            freshDatabase: true,
          })
          const abroad = await textFor(request, executeQuery, 'text-team', {
            phones: ['+447700900456', '+493023125012'],
          })
          const [abroadStep] = await findRunSteps(executeQuery, abroad.id)
          expect(String(abroadStep?.error)).toContain('recipient 2')
          expect(String(abroadStep?.error)).not.toContain('493023125012')
          expect(gateway.received()).toHaveLength(before)
          const home = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2261',
          })
          expect(home.status).toBe('completed')
          expect(gateway.received()).toHaveLength(before + 1)
          const refusal = await bootRefusal(
            startServerWithSchema(shippingDeskApp, {
              mode: 'spawn',
              env: jsonGatewayEnv(gateway, { SMS_ALLOWED_COUNTRY_CODES: 'France,+33' }),
              freshDatabase: true,
            })
          )
          expect(refusal).toContain('SMS_ALLOWED_COUNTRY_CODES')
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-015: a gateway host outside the egress allow-list is refused before anything is sent', async () => {
          const before = gateway.received().length
          await startServerWithSchema(shippingDeskApp, {
            // The in-process server keeps its hourly count and the earlier variables: lift the low ceiling.
            env: jsonGatewayEnv(gateway, {
              SOVRIUM_EGRESS_ALLOW_HOSTS: 'api.stripe.com',
              SOVRIUM_AUTOMATION_SMS_PER_HOUR: '',
            }),
            freshDatabase: true,
          })
          const blocked = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2240',
          })
          const [blockedStep] = await findRunSteps(executeQuery, blocked.id)
          expect(String(blockedStep?.error)).toContain(gateway.host)
          expect(gateway.received()).toHaveLength(before)
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-011: a twilio gateway gets a form with HTTP Basic', async () => {
          const before = gateway.received().length
          await startServerWithSchema(shippingDeskApp, {
            env: {
              SOVRIUM_EGRESS_ALLOW_HOSTS: '',
              SOVRIUM_AUTOMATION_SMS_PER_HOUR: '',
              SMS_GATEWAY_URL: gateway.url,
              SMS_GATEWAY_FORMAT: 'twilio',
              SMS_GATEWAY_USER: ACCOUNT_SID,
              SMS_GATEWAY_TOKEN: 'twilio-auth-token',
              SMS_FROM: '+12025550106',
              SMS_ALLOWED_COUNTRY_CODES: '44',
            },
            freshDatabase: true,
          })
          const run = await textFor(request, executeQuery, 'text-customer', {
            phone: '+447700900123',
            reference: 'ORD-2232',
          })
          expect(run.status).toBe('completed')
          const sent = gateway.received()[before]
          expect(sent?.contentType).toContain('application/x-www-form-urlencoded')
          expect(new URLSearchParams(sent?.body ?? '').get('To')).toBe('+447700900123')
          const basic = Buffer.from(`${ACCOUNT_SID}:twilio-auth-token`).toString('base64')
          expect(sent?.authorization).toBe(`Basic ${basic}`)
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-012: no gateway fails naming SMS_GATEWAY_URL, and a malformed one refuses to start', async () => {
          await startServerWithSchema(shippingDeskApp, {
            env: {
              SMS_GATEWAY_URL: '',
              SMS_GATEWAY_FORMAT: '',
              SMS_GATEWAY_USER: '',
              SMS_GATEWAY_TOKEN: '',
              SMS_FROM: '',
            },
            freshDatabase: true,
          })
          const run = await textFor(request, executeQuery, 'text-customer', {
            phone: '+33639985678',
            reference: 'ORD-2233',
          })
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(String(step?.error)).toContain('SMS_GATEWAY_URL')
          const refusal = await bootRefusal(
            startServerWithSchema(shippingDeskApp, {
              mode: 'spawn',
              env: {
                SMS_GATEWAY_URL: 'https://sms.example.net/send',
                SMS_GATEWAY_FORMAT: 'vonage',
                SMS_ALLOWED_COUNTRY_CODES: '*',
              },
              freshDatabase: true,
            })
          )
          expect(refusal).toContain('SMS_GATEWAY_FORMAT')
        })

        await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-018: a step whose gateway took one message and refused the next fails without a further attempt, at step or automation level', async () => {
          const once = await startSmsGateway((nth) => (nth === 1 ? 200 : 503))
          const runOnce = await startSmsGateway((nth) => (nth === 1 ? 200 : 503))
          const to = (double: typeof once) =>
            double.received().map((r) => (JSON.parse(r.body) as { to: string }).to)
          try {
            const team = ['+33639985671', '+33639985672']
            const retried = {
              ...smsStep('{{trigger.data.body.phones}}', 'Order ready.'),
              retry: { maxAttempts: 3 },
            }
            await startServerWithSchema(
              {
                ...shippingDeskApp,
                automations: [
                  {
                    name: 'text-team-retried',
                    trigger: { type: 'webhook' as const, method: 'POST' as const },
                    actions: [retried],
                  },
                ],
              },
              { env: jsonGatewayEnv(once), freshDatabase: true }
            )
            const run = await textFor(request, executeQuery, 'text-team-retried', { phones: team })
            expect(run.status).toBe('failed')
            const error = String((await findRunSteps(executeQuery, run.id)).at(-1)?.error)
            expect(error).toContain('1 of 2')
            expect(error).toMatch(/not retried/i)
            expect(to(once)).toEqual(team)
            await startServerWithSchema(
              {
                ...shippingDeskApp,
                automations: [
                  {
                    name: 'text-team-run-retried',
                    trigger: { type: 'webhook' as const, method: 'POST' as const },
                    retry: { maxAttempts: 3 },
                    actions: [smsStep('{{trigger.data.body.phones}}', 'Order ready.')],
                  },
                ],
              },
              { env: jsonGatewayEnv(runOnce), freshDatabase: true }
            )
            await textFor(request, executeQuery, 'text-team-run-retried', { phones: team })
            await expect
              .poll(
                async () => (await getLatestRunByName(executeQuery, 'text-team-run-retried')).status
              )
              .toMatch(/failed|exhausted/)
            expect(to(runOnce)).toEqual(team)
          } finally {
            await once.stop()
            await runOnce.stop()
          }
        })
      } finally {
        await gateway.stop()
        await elsewhere.stop()
      }

      // Reminders a person sets for herself: the recipe on its own boot, one world for -021..-025,
      // erasure last since it removes Ana.
      const reminderWorld =
        await test.step('Setup: the reminders recipe, a task and two members', async () => {
          await startServerWithSchema(remindersApp, { freshDatabase: true })
          return setUpReminderWorld(
            page,
            mailpit,
            createAuthenticatedAdmin,
            createAuthenticatedMember
          )
        })

      const reminderFx = reminderFixturesOf({ page, signIn, executeQuery, mailpit }, reminderWorld)

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-021: a person sets a reminder on a task from the task’s page, the task already chosen, and finds it in her own list, while another person’s list shows only hers', async () => {
        await expectReminderSetFromTaskPage(reminderFx, reminderWorld)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-022: a person changes her reminder’s date and deletes it, and another person reading, changing or deleting it is answered 404 exactly as a reminder that does not exist, and cannot set one in her name', async () => {
        await expectRemindersKeptToTheirPerson(reminderFx, reminderWorld)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-023: the scheduled delivery notifies each due, unsent reminder’s person alone, in the app and by email, about its task, stamps it sent, and delivers it no second time on the next fire', async () => {
        await expectDueRemindersDeliveredOnce(reminderFx, reminderWorld)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-024: a reminder moved to a later date is not delivered once its old date has passed and waits unsent for its new one, and a deleted reminder is never delivered, while a due reminder beside them is', async () => {
        await expectMovedAndDeletedRemindersFollowed(reminderFx, reminderWorld)
      })

      await test.step('APP-AUTOMATION-ACTION-NOTIFICATION-025: once a person’s account is erased, every reminder she set is deleted from the table rather than left without a person, and another person’s reminders stay', async () => {
        await expectRemindersErasedWithTheirPerson(reminderFx, reminderWorld)
      })
    }
  )
})
