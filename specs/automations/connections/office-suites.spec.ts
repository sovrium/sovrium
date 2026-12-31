/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { countRunsByName, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { defaultDialect } from '@/specs/fixtures/default-database'
import { readXlsx } from '@/specs/fixtures/office'
import { expectRefusedNaming } from '@/specs/helpers/unknown-name'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the office-suite pieces: a call about a record, a view
 * published as a live feed, a view emailed as a file, and invitations sent
 * when a form opens
 *
 * User Story: US-AUTOMATIONS-CONNECTIONS-OFFICE-SUITES
 * Source: src/domain/models/app/tables/fields/field-types/advanced/button-field.ts (`action: call`)
 *
 * A support team discusses a customer issue on a call started from the
 * issue's row. The operator names the video service in `VIDEO_ROOM_URL`. The
 * assertions read where the call route sends each reader, the links the page
 * draws, and the tab a click opens.
 *
 * Every boot sets the video service in the environment, which the server reads once at boot, so
 * the file runs on spawned servers.
 */

/** The support desk: each issue carries a Join the call button and a plain link button. */
const supportDesk = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'customer_issues',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'discuss',
          type: 'button' as const,
          label: 'Join the call',
          action: 'call' as const,
        },
        {
          id: 3,
          name: 'open_docs',
          type: 'button' as const,
          label: 'Open docs',
          action: 'url' as const,
          url: 'https://docs.example.org',
        },
      ],
      permissions: { read: ['admin', 'member'] as const, create: ['admin'] as const },
    },
  ],
  pages: [
    {
      name: 'issues',
      path: '/issues',
      components: [{ type: 'table' as const, dataSource: { table: 'customer_issues' } }],
    },
  ],
}

/** Two issues; answers their ids. */
async function seedIssues(
  executeQuery: ExecuteQueryFn
): Promise<{ readonly refund: string; readonly outage: string }> {
  const seeded = await executeQuery(
    `INSERT INTO customer_issues (subject) VALUES ('Refund for order 4411'), ('Outage in Lyon') RETURNING id, subject`
  )
  const idOf = (subject: string) =>
    String(seeded.rows.find((row: { subject: string }) => row.subject === subject)?.id)
  return { refund: idOf('Refund for order 4411'), outage: idOf('Outage in Lyon') }
}

/** Where the call route sends the current caller: its status and its Location. */
async function callOf(
  request: APIRequestContext,
  issueId: string,
  field = 'discuss'
): Promise<{ readonly status: number; readonly location: string | undefined }> {
  const response = await request.get(
    `/api/tables/customer_issues/records/${issueId}/buttons/${field}/call`,
    { maxRedirects: 0 }
  )
  return { status: response.status(), location: response.headers()['location'] }
}

const ROOMS = 'https://meet.support-desk.example'

// ─── Feeds, email export and form openings (DEC-1481, DEC-1482, DEC-1483) ───

const FEED_ACCOUNT = 'feeds@atelier-lefort.example'
const FEED_KEY = 'k3y-for-the-registrations-feed-2026-11-11'
const SENDER = 'nora.vidal@atelier-lefort.example'
const ORIGIN = 'https://forms.atelier-lefort.example'

interface FeedOptions {
  readonly formats?: readonly ('csv' | 'xlsx')[]
  readonly key?: string
  readonly readAs?: string
  readonly export?: readonly string[]
}

/** One `openEmailExport` button of the registrations page. */
interface EmailButton {
  readonly label: string
  readonly view?: string
  readonly formats?: readonly ('csv' | 'xlsx')[]
}

interface PageOptions {
  /** The page's email buttons; by default one for the confirmed view and one for the whole table. */
  readonly buttons?: readonly EmailButton[]
  /** The page's `access`; open to everyone when left out. */
  readonly access?: readonly string[]
  /** Place the buttons in a card's footer instead: see {@link emailCard}. */
  readonly inCardFooter?: boolean
}

const DEFAULT_EMAIL_BUTTONS: readonly EmailButton[] = [
  { label: 'Email this list', view: 'confirmed' },
  { label: 'Email every registration' },
]

/** An `openEmailExport` button of the registrations page. */
const emailButton = (button: EmailButton) => ({
  type: 'button' as const,
  content: button.label,
  action: {
    action: 'openEmailExport' as const,
    table: 'Workshop Registrations',
    ...(button.view === undefined ? {} : { view: button.view }),
    ...(button.formats === undefined ? {} : { formats: [...button.formats] }),
  },
})

/**
 * A card whose footer holds two email buttons: one for the confirmed view, drawn
 * for admins alone, and one for the whole table, for everybody, in a container.
 */
const emailCard = {
  type: 'card' as const,
  title: 'Share the list',
  children: [{ type: 'text' as const, content: 'The caterer needs the number of seats' }],
  footer: [
    {
      ...emailButton({ label: 'Email the confirmed list', view: 'confirmed' }),
      visibility: { roles: ['admin'] },
    },
    {
      type: 'container' as const,
      children: [emailButton({ label: 'Email every registration' })],
    },
  ],
}

/**
 * Workshop registrations: a table whose name has capitals and a space, a field
 * only admins read, a row rule hiding staff-only rows, and a view publishing
 * the confirmed registrations as a feed. Its page draws the email buttons.
 */
const registrationsDesk = (feed: FeedOptions = {}, page: PageOptions = {}) => ({
  name: 'workshop-registrations',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'REGISTRATIONS_FEED_KEY', secret: true, required: false }],
  tables: [
    {
      id: 2,
      name: 'Workshop Registrations',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const },
        { id: 2, name: 'seats', type: 'integer' as const },
        { id: 3, name: 'registered_on', type: 'date' as const },
        { id: 4, name: 'internal_note', type: 'single-line-text' as const },
        { id: 5, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as const,
        ...(feed.export === undefined ? {} : { export: feed.export }),
        fields: [{ field: 'internal_note', read: ['admin'] as const }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'neq' as const, value: 'staff-only' } },
      },
      views: [
        {
          id: 'confirmed',
          name: 'Confirmed',
          filters: { field: 'seats', operator: 'greaterThan' as const, value: 0 },
          sorts: [{ field: 'attendee', direction: 'asc' as const }],
          fields: ['attendee', 'seats', 'registered_on', 'internal_note'],
          feed: {
            readAs: feed.readAs ?? FEED_ACCOUNT,
            key: feed.key ?? '$env.REGISTRATIONS_FEED_KEY',
            formats: feed.formats ?? ['csv', 'xlsx'],
          },
        },
        { id: 'everyone', name: 'Everyone' },
      ],
    },
  ],
  pages: [
    {
      name: 'registrations',
      path: '/registrations',
      ...(page.access === undefined ? {} : { access: [...page.access] }),
      components:
        page.inCardFooter === true
          ? [emailCard]
          : (page.buttons ?? DEFAULT_EMAIL_BUTTONS).map(emailButton),
    },
  ],
})

/**
 * Mark an account's address verified, as a confirmed sign-up leaves it: a
 * feed reads only as an account that qualifies as a `runAs` account does, and
 * an emailed view names its sender as reply address only once hers is verified.
 */
async function verifyAddress(executeQuery: ExecuteQueryFn, address: string): Promise<void> {
  await executeQuery('UPDATE auth.user SET email_verified = true WHERE email = $1', [address])
}

/** Four registrations: two confirmed, one with no seat, one staff-only. */
async function seedRegistrations(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `INSERT INTO workshop_registrations (attendee, seats, registered_on, internal_note, visibility) VALUES
       ('Bruno Petit', 1, '2026-11-03', NULL, 'public'),
       ('Ana Lopes', 2, '2026-11-02', 'pays by invoice', 'public'),
       ('Chloé Martin', 0, '2026-11-04', NULL, 'public'),
       ('Diane Roux', 3, '2026-11-01', NULL, 'staff-only')`
  )
}

/**
 * The registrations desk on Wednesday 4 November 2026 at 15:30 UTC, its feed
 * view narrowed to the confirmed registrations of yesterday and today.
 */
const RECENT_DESK_NOW = '2026-11-04T15:30:00Z'
const recentRegistrationsDesk = () => {
  const desk = registrationsDesk()
  return {
    ...desk,
    tables: desk.tables.map((table) => ({
      ...table,
      views: table.views.map((view) =>
        view.id === 'confirmed'
          ? {
              ...view,
              filters: {
                and: [
                  { field: 'seats', operator: 'greaterThan' as const, value: 0 },
                  {
                    field: 'registered_on',
                    operator: 'greaterThanOrEqual' as const,
                    value: '$today-1d',
                  },
                ],
              },
            }
          : view
      ),
    })),
  }
}

/** The confirmed view's feed address in one format, with a key. */
const feedAddress = (format: 'csv' | 'xlsx', key: string): string =>
  `/api/tables/workshop_registrations/views/confirmed/feed.${format}${key === '' ? '' : `?key=${encodeURIComponent(key)}`}`

/** The email export route of the registrations table, addressed by the table's name as its button posts it. */
const EMAIL_EXPORT_ROUTE = `/api/tables/${encodeURIComponent('Workshop Registrations')}/export/email`

interface EmailExportBody {
  readonly to: readonly string[]
  readonly format: 'csv' | 'xlsx'
  readonly view?: string
}

/** Post an email export as the signed-in caller; answers the response. */
const postEmailExport = (request: APIRequestContext, body: EmailExportBody) =>
  request.post(EMAIL_EXPORT_ROUTE, { data: { ...body, message: 'Numbers for Saturday' } })

/** Post an email export as the signed-in caller; answers the status. */
async function emailExport(request: APIRequestContext, body: EmailExportBody): Promise<number> {
  return (await postEmailExport(request, body)).status()
}

/** `count` distinct addresses for one send, never mailed (the sends they go in are refused). */
const unsentAddresses = (prefix: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, n) => `${prefix}-${String(n)}@guests.atelier-lefort.example`)

/** Wait long enough for a mail that should not come, then answer the mails to `address`. */
async function mailsTo(mailpit: MailpitHelper, address: string): Promise<readonly MailpitEmail[]> {
  await new Promise((resolve) => setTimeout(resolve, 1500))
  return (await mailpit.getEmails()).filter((m) =>
    m.To.some((to) => to.Address.toLowerCase() === address.toLowerCase())
  )
}

interface MailpitPart {
  readonly PartID: string
  readonly FileName: string
  readonly ContentType: string
  readonly Size: number
}

/** The attachments Mailpit holds for a message. */
async function attachmentsOf(
  mailpit: MailpitHelper,
  email: MailpitEmail
): Promise<readonly MailpitPart[]> {
  const full = (await mailpit.getEmailById(email.ID)) as MailpitEmail & {
    readonly Attachments?: readonly MailpitPart[]
  }
  return full.Attachments ?? []
}

/**
 * The bytes of one attachment, read from Mailpit's part route. The web port is
 * derived exactly as `specs/fixtures/email.ts` derives it: a run isolated with
 * `MAILPIT_SMTP_PORT` alone serves Mailpit on that port plus 6900, and reading
 * the default 8025 there asks another run's Mailpit, which answers 404.
 */
async function attachmentBytes(email: MailpitEmail, part: MailpitPart): Promise<Uint8Array> {
  const smtpPort = process.env.MAILPIT_SMTP_PORT ? Number(process.env.MAILPIT_SMTP_PORT) : 1125
  const port = process.env.MAILPIT_WEB_PORT ?? String(smtpPort + 6900)
  const response = await fetch(
    `http://127.0.0.1:${port}/api/v1/message/${email.ID}/part/${part.PartID}`
  )
  return new Uint8Array(await response.arrayBuffer())
}

const attachmentText = async (email: MailpitEmail, part: MailpitPart): Promise<string> =>
  new TextDecoder().decode(await attachmentBytes(email, part))

interface SurveyOptions {
  readonly opensAt?: string
  readonly closesAt?: string
  readonly draft?: boolean
  readonly maxSubmissions?: number
}

/**
 * How long after a boot is asked for a form opens, when a criterion says its opening passes while
 * the server runs. The server must have started and looked at the form once before that instant,
 * and on a loaded machine a start alone can take more than six seconds.
 */
const OPENS_WHILE_RUNNING_MS = 20_000

/** How long to wait for what an opening does: the wait above, one look every 15 seconds, the send. */
const OPENING_REACHED_MS = 60_000

/**
 * A workshop feedback form with a short link to it, a table of the people to
 * invite, an opened automation that emails each one, and a submitted one that
 * thanks the respondent.
 */
const surveyDesk = (survey: SurveyOptions) => ({
  name: 'workshop-feedback-desk',
  tables: [
    {
      id: 3,
      name: 'Invitees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'workshop-feedback',
      title: 'How was the workshop?',
      submitTo: { storeSubmission: true },
      availability: {
        ...(survey.opensAt === undefined ? {} : { opensAt: survey.opensAt }),
        ...(survey.closesAt === undefined ? {} : { closesAt: survey.closesAt }),
        ...(survey.draft === true ? { draft: true } : {}),
        ...(survey.maxSubmissions === undefined ? {} : { maxSubmissions: survey.maxSubmissions }),
      },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'rating',
          inputType: 'short-text' as const,
          required: true,
        },
      ],
    },
  ],
  links: [{ slug: 'feedback', to: '/forms/workshop-feedback' }],
  automations: [
    {
      name: 'invite-to-survey',
      trigger: { type: 'form' as const, form: 'workshop-feedback', event: 'opened' as const },
      actions: [
        {
          name: 'people',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'Invitees' },
        },
        {
          name: 'invite',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{people.records}}',
            actions: [
              {
                name: 'send',
                type: 'email' as const,
                operator: 'send' as const,
                props: {
                  to: '{{loop.item.email}}',
                  subject: 'Tell us how the workshop went',
                  body: 'The survey is open: {{trigger.data.shortUrls.[0]}}',
                },
              },
            ],
          },
        },
      ],
    },
    {
      name: 'thank-respondent',
      trigger: { type: 'form' as const, form: 'workshop-feedback' },
      actions: [
        {
          name: 'note',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { thanked: true } }' },
        },
      ],
    },
  ],
})

/** The feedback desk with an automation that suppresses a bounced invitee, behind an opening or a submission. */
const surveyWithSuppress = (event: 'opened' | 'submitted') => {
  const desk = surveyDesk({ opensAt: '2099-01-01T00:00:00.000Z' })
  return {
    ...desk,
    automations: [
      ...desk.automations,
      {
        name: 'drop-bounced-invitee',
        trigger: { type: 'form' as const, form: 'workshop-feedback', event },
        actions: [
          {
            name: 'suppress',
            type: 'email' as const,
            operator: 'suppress' as const,
            props: { address: 'bounced@atelier-lefort.example', reason: 'bounce' as const },
          },
        ],
      },
    ],
  }
}

/** One answer the feedback form already holds, written the way the run's database reads it. */
const insertAnswer = (): string =>
  defaultDialect() === 'sqlite'
    ? `INSERT INTO system_form_submissions (id, form_name, status, data, submitted_at)
       VALUES ('${crypto.randomUUID()}', 'workshop-feedback', 'done', '{"rating":"Useful"}', ${String(Date.now())})`
    : `INSERT INTO system.form_submissions (id, form_name, status, data, submitted_at)
       VALUES (gen_random_uuid(), 'workshop-feedback', 'done', '{"rating":"Useful"}'::jsonb, NOW())`

/** A run's starting data as JSON text: SQLite stores it as text, PostgreSQL as JSON. */
const triggerTextOf = (run: { readonly triggerData?: unknown }): string =>
  typeof run.triggerData === 'string' ? run.triggerData : JSON.stringify(run.triggerData)

/** The people to invite, one row each, written the way both databases read. */
async function seedInvitees(
  executeQuery: ExecuteQueryFn,
  addresses: readonly string[]
): Promise<void> {
  for (const [index, address] of addresses.entries()) {
    await executeQuery(
      `INSERT INTO invitees (name, email) VALUES ('Invitee ${String(index + 1)}', '${address}')`
    )
  }
}

/** -176: a name the route does not know sends nothing; the view named is the view sent. */
const expectUnknownNameSendsNothing = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  caterer: string
): Promise<void> => {
  const send = (data: object) =>
    request.post(EMAIL_EXPORT_ROUTE, { data: { to: [caterer], format: 'csv', ...data } })

  // WHEN: she sends the confirmed list, the view under a name the route does not know
  for (const [name, data] of [
    ['viewId', { viewId: 'confirmed' }],
    ['views', { views: ['confirmed'] }],
    ['filter', { view: 'confirmed', filter: { attendee: 'Ana Lopes' } }],
  ] as const) {
    // THEN: 400 naming it
    await expectRefusedNaming(await send(data), name)
  }

  // AND: the caterer received nothing
  expect(await mailsTo(mailpit, caterer)).toEqual([])

  // WHEN: she names the view as the route does, with a message
  const sent = await send({ view: 'confirmed', message: 'Numbers for Saturday' })

  // THEN: the caterer receives the confirmed registrations and no others
  expect(sent.status()).toBe(200)
  const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
  const csv = await attachmentText(email, (await attachmentsOf(mailpit, email))[0]!)
  expect(csv.trim().split(/\r?\n/)).toEqual([
    'attendee,seats,registered_on',
    'Ana Lopes,2,2026-11-02',
    'Bruno Petit,1,2026-11-03',
  ])
}

test.describe('US-AUTOMATIONS-CONNECTIONS-OFFICE-SUITES: Office-Suite Pieces an App Uses Without a Catalogue Connector', () => {
  test(
    'APP-AUTOMATION-CONNECTION-133: With VIDEO_ROOM_URL set, the call route answers a member who may read the record a redirect to a room on that service, the same room for every reader of the record, another room for another record, and a room name holding no record id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the support desk on a video service, and two issues
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: ROOMS } })
      const { refund, outage } = await seedIssues(executeQuery)

      // WHEN: two members open the refund issue's call, and one opens the outage's
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
      const noraRefund = await callOf(request, refund)
      const noraOutage = await callOf(request, outage)
      await createAuthenticatedMember({ email: 'ian.support@support-desk.example' })
      const ianRefund = await callOf(request, refund)

      // THEN: each is a redirect to a room on the service
      for (const call of [noraRefund, noraOutage, ianRefund]) {
        expect(call.status).toBe(302)
        expect(call.location?.startsWith(`${ROOMS}/`)).toBe(true)
      }

      // AND: one room per record, the same for both readers, naming no record id
      expect(ianRefund.location).toBe(noraRefund.location)
      expect(noraOutage.location).not.toBe(noraRefund.location)
      const room = noraRefund.location!.slice(ROOMS.length + 1)
      expect(room).toMatch(/^[a-z0-9-]{16,}$/)
      expect(room).not.toContain(refund)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-134: The call route answers 401 to a visitor with no session, as every records route does, and 404 to an account that may not read the record, for a record that does not exist, and for a button whose action is not call',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the support desk on a video service
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: ROOMS } })
      const { refund } = await seedIssues(executeQuery)

      // WHEN: a visitor with no session opens the call
      const anonymous = await callOf(request, refund)

      // THEN: she is answered 401, as by every records route
      expect(anonymous.status).toBe(401)

      // AND: a viewer, who may not read issues, is answered 404
      await createAuthenticatedViewer({ email: 'val.viewer@support-desk.example' })
      expect((await callOf(request, refund)).status).toBe(404)

      // AND: a member is answered 404 for an unknown issue and for the docs button
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
      expect((await callOf(request, refund)).status).toBe(302)
      expect((await callOf(request, '987654')).status).toBe(404)
      expect((await callOf(request, refund, 'open_docs')).status).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-135: A table on a page draws a Join the call link on each row, and clicking it in a browser opens the room in a new tab',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the support desk whose video service is a local double
      const rooms = mockServer.getApiUrl('rooms')
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: rooms } })
      await seedIssues(executeQuery)
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })

      // WHEN: the member opens the issues page
      await page.goto('/issues')

      // THEN: each row draws a Join the call link
      const links = page.getByRole('link', { name: 'Join the call' })
      await expect(links).toHaveCount(2)

      // AND: clicking the first opens the room in a new tab
      const [opened] = await Promise.all([
        page.context().waitForEvent('page'),
        links.first().click(),
      ])
      await opened.waitForLoadState()
      expect(opened.url().startsWith(`${rooms}/`)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-136: Without VIDEO_ROOM_URL the page draws no call link, the route answers 404, and the config validates',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the support desk with no video service
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: '' } })
      const { refund } = await seedIssues(executeQuery)
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })

      // WHEN: the member opens the issues page and the call route
      await page.goto('/issues')

      // THEN: the rows draw the docs button but no call link, and the route answers 404
      await expect(
        page
          .getByRole('button', { name: 'Open docs' })
          .or(page.getByRole('link', { name: 'Open docs' }))
      ).toHaveCount(2)
      await expect(page.getByRole('link', { name: 'Join the call' })).toHaveCount(0)
      expect((await callOf(request, refund)).status).toBe(404)

      // AND: the config validates on its own
      const configPath = await createTempConfigFile(JSON.stringify(supportDesk), 'json')
      try {
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, `${validated.stdout}\n${validated.stderr}`).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-137: A VIDEO_ROOM_URL that is not an http or https address, or an http address off this host, refuses the boot naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a support desk whose operator mistyped the video service
      // WHEN: it boots with an address on another scheme
      // THEN: the boot is refused naming the variable
      await expect(
        startServerWithSchema(supportDesk, {
          env: { VIDEO_ROOM_URL: 'ftp://meet.support-desk.example' },
        })
      ).rejects.toThrow(/VIDEO_ROOM_URL/)

      // AND: so does a clear-text address off this host
      await expect(
        startServerWithSchema(supportDesk, {
          env: { VIDEO_ROOM_URL: 'http://meet.support-desk.example' },
        })
      ).rejects.toThrow(/VIDEO_ROOM_URL/)

      // AND: a clear-text address on this host boots
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: 'http://127.0.0.1:8443' } })
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-138: The call route answers 404 to a member whose role may not read the button field, while an admin who may is sent to the room',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the support desk whose call button only admins may read
      const [issues] = supportDesk.tables
      await startServerWithSchema(
        {
          ...supportDesk,
          tables: [
            {
              ...issues!,
              permissions: {
                ...issues!.permissions,
                fields: [{ field: 'discuss', read: ['admin'] as const }],
              },
            },
          ],
        },
        { env: { VIDEO_ROOM_URL: ROOMS } }
      )
      const { refund } = await seedIssues(executeQuery)

      // WHEN: a member, who may read the issue but not the button, opens its call
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
      const member = await callOf(request, refund)

      // THEN: she is answered 404, as for a button she cannot see
      expect(member.status).toBe(404)
      expect(member.location).toBeUndefined()

      // AND: an admin, who may read the button, is sent to the room
      await createAuthenticatedAdmin()
      const admin = await callOf(request, refund)
      expect(admin.status).toBe(302)
      expect(admin.location?.startsWith(`${ROOMS}/`)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-139: The redirect to a room is never stored by a cache and sends no referrer to the video service',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the support desk on a video service, and an issue
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: ROOMS } })
      const { refund } = await seedIssues(executeQuery)

      // WHEN: a member opens the issue's call
      await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
      const response = await request.get(
        `/api/tables/customer_issues/records/${refund}/buttons/discuss/call`,
        { maxRedirects: 0 }
      )

      // THEN: the redirect forbids storing it and sending the app's address on
      expect(response.status()).toBe(302)
      expect(response.headers()['cache-control']).toBe('no-store')
      expect(response.headers()['referrer-policy']).toBe('no-referrer')
    }
  )

  // ─── A view a spreadsheet reads live (DEC-1481) ─────────────────────────────

  test(
    "APP-AUTOMATION-CONNECTION-140: A view with a feed answers its CSV address, with the right key, the rows and columns the readAs account's export of that view holds: the view's filter, sort and fields, that account's row rule and field permissions",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the registrations desk, its feed account, and four registrations
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // WHEN: the feed's CSV address is read with its key
      const response = await request.get(feedAddress('csv', FEED_KEY))

      // THEN: a CSV of the confirmed registrations, sorted by attendee, in the view's columns
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/csv')
      const lines = (await response.text()).trim().split(/\r?\n/)
      expect(lines[0]).toBe('attendee,seats,registered_on')
      expect(lines.slice(1)).toEqual(['Ana Lopes,2,2026-11-02', 'Bruno Petit,1,2026-11-03'])

      // AND: the staff-only row and the field only admins read are absent
      const body = lines.join('\n')
      expect(body).not.toContain('Diane Roux')
      expect(body).not.toContain('internal_note')
      expect(body).not.toContain('pays by invoice')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-141: The xlsx address of a feed listing xlsx answers a workbook of one sheet, a header row then one row per record, numbers as numbers and dates as dates',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the registrations desk and its registrations
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // WHEN: the feed's workbook address is read
      const response = await request.get(feedAddress('xlsx', FEED_KEY))

      // THEN: one sheet, the header then the two confirmed registrations
      expect(response.status()).toBe(200)
      const sheets = readXlsx(new Uint8Array(await response.body()))
      expect(sheets).toHaveLength(1)
      const cells = sheets[0]!.cells
      expect([cells['A1']?.value, cells['B1']?.value, cells['C1']?.value]).toEqual([
        'attendee',
        'seats',
        'registered_on',
      ])
      expect(cells['A2']?.value).toBe('Ana Lopes')
      expect(sheets[0]!.rowCount).toBe(3)

      // AND: seats is a number cell, the day a date-formatted number cell
      expect(cells['B2']).toMatchObject({ value: 2, type: 'n' })
      expect(cells['C2']?.type).toBe('n')
      expect(cells['C2']?.style).toBeGreaterThan(0)
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-142: A wrong key, no key, an unset key variable, a format the feed does not list, a readAs account that is banned or missing, and one the table's export permission does not admit each answer 404, as a view with no feed does",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a desk whose feed lists CSV only, its account present
      await startServerWithSchema(registrationsDesk({ formats: ['csv'] }), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // THEN: the right key answers (control), each wrong address answers 404
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(200)
      const noFeed = await request.get(
        '/api/tables/workshop_registrations/views/everyone/feed.csv?key=' + FEED_KEY
      )
      expect(noFeed.status()).toBe(404)
      const notFound = await noFeed.text()
      for (const address of [
        feedAddress('csv', `${FEED_KEY}x`),
        feedAddress('csv', ''),
        '/api/tables/workshop_registrations/views/confirmed/feed.csv',
        feedAddress('xlsx', FEED_KEY),
      ]) {
        const response = await request.get(address)
        expect(response.status(), address).toBe(404)
        expect(await response.text(), address).toBe(notFound)
      }

      // WHEN: the feed account is banned
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      const account = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
        FEED_ACCOUNT,
      ])
      await request.post('/api/auth/admin/ban-user', { data: { userId: account.rows[0]?.id } })

      // THEN: the feed answers 404
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)

      // WHEN: the key variable is unset, or the account is missing, or the export permission leaves it out
      await startServerWithSchema(registrationsDesk({ formats: ['csv'] }), {
        env: { REGISTRATIONS_FEED_KEY: '' },
        freshDatabase: true,
      })
      expect((await request.get(feedAddress('csv', ''))).status()).toBe(404)
      await startServerWithSchema(registrationsDesk({ formats: ['csv'] }), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
        freshDatabase: true,
      })
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)
      await startServerWithSchema(registrationsDesk({ formats: ['csv'], export: ['admin'] }), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
        freshDatabase: true,
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-143: A new value of the key variable moves the feed: after a restart the old address answers 404 and the new one the rows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the desk with its first key, read once
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(200)

      // WHEN: the operator moves the key and restarts
      const moved = 'moved-feed-key-for-the-new-workbook-2026-11'
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: moved },
        stopPreviousFirst: true,
      })

      // THEN: the old address answers 404 and the new one the rows
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)
      const fresh = await request.get(feedAddress('csv', moved))
      expect(fresh.status()).toBe(200)
      expect(await fresh.text()).toContain('Ana Lopes')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-144: A key variable shorter than 32 characters refuses the boot naming it, and a feed whose key is not an environment variable or whose readAs is not an address is refused at validate',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // WHEN: the desk boots with a short key
      const refusal = await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: 'short-key' },
      }).then(
        () => 'the boot was not refused',
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused naming the variable, never its value
      expect(refusal).toContain('REGISTRATIONS_FEED_KEY')
      expect(refusal).not.toContain('short-key')

      // GIVEN: a feed with a literal key, and one whose readAs is a template
      const literal = await createTempConfigFile(
        JSON.stringify(registrationsDesk({ key: 'a-literal-key-committed-to-git-00000' })),
        'json'
      )
      const templated = await createTempConfigFile(
        JSON.stringify(registrationsDesk({ readAs: '{{trigger.data.email}}' })),
        'json'
      )
      try {
        // WHEN: each is validated
        const literalResult = await captureCliCommand('validate', [literal])
        const templatedResult = await captureCliCommand('validate', [templated])

        // THEN: both are refused, naming key and readAs
        expect(literalResult.exitCode).not.toBe(0)
        expect(`${literalResult.stdout}${literalResult.stderr}`).toContain('key')
        expect(templatedResult.exitCode).not.toBe(0)
        expect(`${templatedResult.stdout}${templatedResult.stderr}`).toContain('readAs')
      } finally {
        await cleanupTempConfigFile(literal)
        await cleanupTempConfigFile(templated)
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-145: A feed answer is never cached, never indexed and sends no referrer, a view holding more rows than SOVRIUM_FEED_MAX_ROWS answers that many and says it was cut, and past 60 reads a minute a feed answers 429',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a desk bounded at one row per feed answer
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '1' },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // WHEN: the feed is read
      const response = await request.get(feedAddress('csv', FEED_KEY))

      // THEN: the answer carries its headers, one row, and says it was cut
      expect(response.status()).toBe(200)
      expect(response.headers()).toMatchObject({
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex',
        'referrer-policy': 'no-referrer',
        'x-sovrium-feed-truncated': 'true',
      })
      expect((await response.text()).trim().split(/\r?\n/)).toHaveLength(2)

      // WHEN: the feed is read sixty more times within the minute
      const statuses: number[] = []
      for (let read = 0; read < 60; read += 1) {
        statuses.push((await request.get(feedAddress('csv', FEED_KEY))).status())
      }

      // THEN: the sixty-first read of the minute answers 429 with Retry-After
      expect(statuses.slice(0, 59).every((status) => status === 200)).toBe(true)
      expect(statuses.at(-1)).toBe(429)
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-146: The server's request log never holds a feed key",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: the desk logging every request
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, LOG_LEVEL: 'debug' },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // WHEN: the feed is read with its key and with a wrong one
      await request.get(feedAddress('csv', FEED_KEY))
      await request.get(feedAddress('csv', 'a-wrong-key-that-is-long-enough-000000'))

      // THEN: the log names the feed path, and never either key
      await expect.poll(() => serverOutput()).toContain('/views/confirmed/feed.csv')
      expect(serverOutput()).not.toContain(FEED_KEY)
      expect(serverOutput()).not.toContain('a-wrong-key-that-is-long-enough-000000')
    }
  )

  // ─── A view emailed as a file (DEC-1482) ───────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-173: The feed of a view filtered on a relative date holds the rows of the day it is read: a CSV of the confirmed registrations since yesterday lists those and no older one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the registrations desk read on Wednesday 4 November 2026 at
      // 15:30 UTC, its feed view keeping the confirmed registrations since
      // yesterday, and four registrations from 1 to 4 November
      await startServerWithSchema(recentRegistrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_DEV_CLOCK: RECENT_DESK_NOW },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      // WHEN: the spreadsheet reads the feed's CSV address
      const response = await request.get(feedAddress('csv', FEED_KEY))

      // THEN: it holds the one confirmed registration of 3 November; Ana Lopes,
      // confirmed on the 2nd, is older than yesterday, and Chloé Martin, of
      // today, holds no seat
      expect(response.status()).toBe(200)
      expect((await response.text()).trim().split(/\r?\n/)).toEqual([
        'attendee,seats,registered_on',
        'Bruno Petit,1,2026-11-03',
      ])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-147: A reader of the table clicks Email this list, types two addresses, picks CSV and a message, and each address receives the view as a CSV attachment holding her rows, her message as text and her address as Reply-To',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery, mailpit }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER, name: 'Nora Vidal' })
      await verifyAddress(executeQuery, SENDER)
      const [first, second] = [mailpit.email('caterer'), mailpit.email('venue')]

      // WHEN: she emails the list from the page
      await page.goto('/registrations')
      await page.getByRole('button', { name: 'Email this list' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('To').fill(`${first}, ${second}`)
      await dialog.getByRole('radio', { name: 'CSV' }).check()
      await dialog.getByLabel('Message').fill('Numbers for Saturday <b>lunch</b>')
      await dialog.getByRole('button', { name: 'Send' }).click()

      // THEN: each address receives one mail with the CSV attached
      for (const address of [first, second]) {
        const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === address))
        expect(email.ReplyTo?.[0]?.Address).toBe(SENDER)
        expect(email.Subject).toContain('Nora Vidal')
        expect(email.Text).toContain('Numbers for Saturday <b>lunch</b>')
        expect(email.HTML).toContain('Numbers for Saturday &lt;b&gt;lunch&lt;/b&gt;')
        const [attachment] = await attachmentsOf(mailpit, email)
        expect(attachment?.FileName).toMatch(/^workshop_registrations-\d{4}-\d{2}-\d{2}\.csv$/)
        const csv = await attachmentText(email, attachment!)
        expect(csv.trim().split(/\r?\n/)).toEqual([
          'attendee,seats,registered_on',
          'Ana Lopes,2,2026-11-02',
          'Bruno Petit,1,2026-11-03',
        ])
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-148: The same send in xlsx attaches a workbook of the view',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER, name: 'Nora Vidal' })
      await verifyAddress(executeQuery, SENDER)
      const caterer = mailpit.email('caterer')

      // WHEN: she sends the view as a workbook
      const sent = await emailExport(request, { to: [caterer], format: 'xlsx', view: 'confirmed' })

      // THEN: the caterer receives a workbook of the view
      expect(sent).toBe(200)
      const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
      const [attachment] = await attachmentsOf(mailpit, email)
      expect(attachment?.FileName).toMatch(/\.xlsx$/)
      const sheets = readXlsx(await attachmentBytes(email, attachment!))
      expect(sheets[0]?.cells['A2']?.value).toBe('Ana Lopes')
      expect(sheets[0]?.rowCount).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-149: The attachment holds only what the sender may read: a field her role may not read is absent, and a row her row rule hides is absent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk, a member and an admin
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      const forMember = mailpit.email('member-copy')
      const forAdmin = mailpit.email('admin-copy')

      // WHEN: the member and the admin each send the whole table
      await createAuthenticatedMember({ email: SENDER })
      expect(await emailExport(request, { to: [forMember], format: 'csv' })).toBe(200)
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      expect(await emailExport(request, { to: [forAdmin], format: 'csv' })).toBe(200)

      // THEN: the admin's copy holds the internal note (control)
      const adminMail = await mailpit.waitForEmail((m) =>
        m.To.some((to) => to.Address === forAdmin)
      )
      const adminCsv = await attachmentText(
        adminMail,
        (await attachmentsOf(mailpit, adminMail))[0]!
      )
      expect(adminCsv).toContain('pays by invoice')

      // AND: the member's copy holds neither the note's column nor the staff-only row
      const memberMail = await mailpit.waitForEmail((m) =>
        m.To.some((to) => to.Address === forMember)
      )
      const memberCsv = await attachmentText(
        memberMail,
        (await attachmentsOf(mailpit, memberMail))[0]!
      )
      expect(memberCsv).toContain('Ana Lopes')
      expect(memberCsv).not.toContain('internal_note')
      expect(memberCsv).not.toContain('pays by invoice')
      expect(memberCsv).not.toContain('Diane Roux')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-150: The email export route answers 401 with no session, and 404 to an account that may not read the table or that its export permission does not admit, and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a desk whose export is for admins only, and nobody signed in
      await startServerWithSchema(registrationsDesk({ export: ['admin'] }))
      const target = mailpit.email('leak')

      // WHEN: the list is emailed with no session
      // THEN: it is answered 401
      expect(await emailExport(request, { to: [target], format: 'csv' })).toBe(401)

      // AND: a viewer, who may not read the table, and a member, whom export leaves out, are answered 404
      await createAuthenticatedViewer({ email: 'viewer@atelier-lefort.example' })
      expect(await emailExport(request, { to: [target], format: 'csv' })).toBe(404)
      await createAuthenticatedMember({ email: SENDER })
      expect(await emailExport(request, { to: [target], format: 'csv' })).toBe(404)

      // AND: an admin, whom export admits, sends the same list (control)
      await seedRegistrations(executeQuery)
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      const control = mailpit.email('control')
      expect(await emailExport(request, { to: [control], format: 'csv' })).toBe(200)
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === control))

      // AND: nothing was sent to the address the refused callers named
      expect(
        (await mailpit.getEmails()).filter((m) => m.To.some((to) => to.Address === target))
      ).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-151: More than ten addresses, an address holding a line break, or a malformed address is refused with 400 and nothing is sent, and past fifty addresses in an hour the sender is answered 429',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const eleven = Array.from({ length: 11 }, (_, n) => mailpit.email(`guest${String(n)}`))

      // THEN: eleven addresses, a line break and a malformed address are refused with 400
      expect(await emailExport(request, { to: eleven, format: 'csv' })).toBe(400)
      expect(
        await emailExport(request, {
          to: [`${mailpit.email('a')}\r\nBcc: victim@example.org`],
          format: 'csv',
        })
      ).toBe(400)
      expect(await emailExport(request, { to: ['not-an-address'], format: 'csv' })).toBe(400)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(await mailpit.getEmails()).toHaveLength(0)

      // WHEN: she sends to ten new addresses five times, then once more
      for (let send = 0; send < 5; send += 1) {
        const ten = Array.from({ length: 10 }, (_, n) =>
          mailpit.email(`guest${String(send)}-${String(n)}`)
        )
        expect(await emailExport(request, { to: ten, format: 'csv' })).toBe(200)
      }

      // THEN: the fifty-first address of the hour is refused with 429
      expect(await emailExport(request, { to: [mailpit.email('one-more')], format: 'csv' })).toBe(
        429
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-152: A view whose file exceeds SOVRIUM_EMAIL_EXPORT_MAX_BYTES is refused with 413 and nothing is sent, and a value of that variable outside its range refuses the boot naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a desk bounded at 64 KiB, holding 2,000 registrations
      await startServerWithSchema(registrationsDesk(), {
        env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '65536' },
      })
      await executeQuery(
        `INSERT INTO workshop_registrations (attendee, seats, registered_on, visibility)
         SELECT 'Attendee number ' || n || ' with a long enough name to weigh', 1, '2026-11-02', 'public'
           FROM generate_series(1, 2000) AS n`
      )
      await createAuthenticatedMember({ email: SENDER })
      const target = mailpit.email('large')

      // THEN: the send is refused with 413 and nothing is sent
      expect(await emailExport(request, { to: [target], format: 'csv' })).toBe(413)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(
        (await mailpit.getEmails()).filter((m) => m.To.some((to) => to.Address === target))
      ).toEqual([])

      // WHEN: the desk boots with a bound under 64 KiB
      const refusal = await startServerWithSchema(registrationsDesk(), {
        env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '1000' },
        freshDatabase: true,
      }).then(
        () => 'the boot was not refused',
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused naming the variable
      expect(refusal).toContain('SOVRIUM_EMAIL_EXPORT_MAX_BYTES')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-153: Each email export writes an audit entry naming the sender, the table, the view, the format and the number of addresses, and no address',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const to = [mailpit.email('caterer'), mailpit.email('venue')]

      // WHEN: she sends the confirmed view to two addresses
      expect(await emailExport(request, { to, format: 'xlsx', view: 'confirmed' })).toBe(200)

      // THEN: one audit entry names her, the table, the view, the format and two addresses
      const entries = await executeQuery(
        `SELECT actor_email, resource_name, metadata FROM system.audit_log WHERE action = 'records.export.emailed'`
      )
      expect(entries.rows).toHaveLength(1)
      const [entry] = entries.rows as {
        actor_email: string
        resource_name: string
        metadata: unknown
      }[]
      expect(entry?.actor_email).toBe(SENDER)
      expect(JSON.stringify(entry)).toContain('workshop_registrations')
      expect(entry?.metadata).toMatchObject({ view: 'confirmed', format: 'xlsx', recipients: 2 })

      // AND: no address is kept
      for (const address of to) expect(JSON.stringify(entry)).not.toContain(address)
    }
  )

  // ─── Invitations when a form opens (DEC-1483) ──────────────────────────────

  test(
    "APP-AUTOMATION-CONNECTION-154: A form trigger with event opened runs once when the form's opensAt passes, its data holding the form's name, its address on the instance's origin, its short links and its closing instant, and its loop emails every person of a table",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a feedback form opening while the server runs, a short link to it, and two people to invite
      const opensAt = new Date(Date.now() + OPENS_WHILE_RUNNING_MS).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt, closesAt: '2099-01-01T00:00:00.000Z' }), {
        env: { BASE_URL: ORIGIN },
      })
      const people = [mailpit.email('ana'), mailpit.email('bruno')]
      await seedInvitees(executeQuery, people)

      // WHEN: the opening instant passes
      // THEN: each person receives one invitation holding the short link on the instance's origin
      for (const address of people) {
        const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === address), {
          timeout: OPENING_REACHED_MS,
        })
        expect(email.Text).toContain(`${ORIGIN}/l/feedback`)
      }

      // AND: one run, whose data names the form, its address and its closing instant
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      const run = await getLatestRunByName(executeQuery, 'invite-to-survey')
      expect(triggerTextOf(run)).toContain('"workshop-feedback"')
      expect(triggerTextOf(run)).toContain(`${ORIGIN}/forms/workshop-feedback`)
      expect(triggerTextOf(run)).toContain('2099-01-01T00:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-155: Publishing a form the engine saw as a draft runs the opened automation once, and restarting the server does not run it again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the feedback form as a draft, seen by a first boot
      await startServerWithSchema(surveyDesk({ draft: true }), { env: { BASE_URL: ORIGIN } })
      const invitee = mailpit.email('ana')
      await seedInvitees(executeQuery, [invitee])
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)

      // WHEN: the form is published
      await startServerWithSchema(surveyDesk({}), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })

      // THEN: the invitation is sent once
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === invitee), {
        timeout: 30_000,
      })
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)

      // WHEN: the server restarts on the published form
      await startServerWithSchema(surveyDesk({}), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })
      await new Promise((resolve) => setTimeout(resolve, 20_000))

      // THEN: no second run
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-156: A form first seen already open runs nothing, and moving its opensAt to a later instant runs the opened automation once at that instant',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the form, open since yesterday, booted for the first time
      const yesterday = new Date(Date.now() - 86_400_000).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: yesterday }), { env: { BASE_URL: ORIGIN } })
      const invitee = mailpit.email('ana')
      await seedInvitees(executeQuery, [invitee])

      // WHEN: two sweeps go by
      await new Promise((resolve) => setTimeout(resolve, 35_000))

      // THEN: nothing ran
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)

      // WHEN: its opening is moved to a moment while the server runs
      const later = new Date(Date.now() + OPENS_WHILE_RUNNING_MS).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: later }), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })

      // THEN: it runs once at that instant
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === invitee), {
        timeout: OPENING_REACHED_MS,
      })
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-157: An opensAt passed while the server was stopped runs the opened automation at the next boot when the form is still open, and not once its closesAt has passed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the form, seen by a boot while it opens in an hour
      const inAnHour = new Date(Date.now() + 3_600_000).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: inAnHour }), { env: { BASE_URL: ORIGIN } })
      const invitee = mailpit.email('ana')
      await seedInvitees(executeQuery, [invitee])

      // WHEN: the next boot finds an opening instant already passed, the form still open
      const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: tenMinutesAgo }), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })

      // THEN: it runs at that boot
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === invitee), {
        timeout: 30_000,
      })
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)

      // WHEN: another passed opening is found on a form that has already closed
      const fiveMinutesAgo = new Date(Date.now() - 300_000).toISOString()
      await startServerWithSchema(
        surveyDesk({
          opensAt: fiveMinutesAgo,
          closesAt: new Date(Date.now() - 60_000).toISOString(),
        }),
        { env: { BASE_URL: ORIGIN }, stopPreviousFirst: true }
      )
      await new Promise((resolve) => setTimeout(resolve, 20_000))

      // THEN: nothing more ran
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-158: A form trigger without event runs on a submission and never on an opening, and one with event opened never runs on a submission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the form seen not open by a first boot, with an opened and a submitted automation
      const inAnHour = new Date(Date.now() + 3_600_000).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: inAnHour }), { env: { BASE_URL: ORIGIN } })
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)

      // WHEN: the form opens (its instant is past at the next boot, so no boot time decides it),
      // then a person answers it
      const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString()
      await startServerWithSchema(surveyDesk({ opensAt: tenMinutesAgo }), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })
      await expect
        .poll(() => countRunsByName(executeQuery, 'invite-to-survey'), {
          timeout: OPENING_REACHED_MS,
        })
        .toBe(1)
      const submitted = await request.post('/api/forms/workshop-feedback/submissions', {
        data: { rating: 'Very useful' },
      })
      expect(submitted.status()).toBeLessThan(300)

      // THEN: the submitted automation ran once, for the answer, not for the opening
      await expect.poll(() => countRunsByName(executeQuery, 'thank-respondent')).toBe(1)

      // AND: the opened automation did not run again for the answer
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
    }
  )

  // ─── Who may send, and how much (DEC-1485) ──────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-159: On an app whose pages declare no openEmailExport action for the table, the email export route answers 404 to an account the export permission admits and sends nothing, and the same send goes out once a page declares the action',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk with no email button on any page, and a member the export permission admits
      await startServerWithSchema(registrationsDesk({}, { buttons: [] }))
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const caterer = mailpit.email('caterer')

      // WHEN: she posts the email export of the table and of its confirmed view
      const table = await emailExport(request, { to: [caterer], format: 'csv' })
      const view = await emailExport(request, { to: [caterer], format: 'csv', view: 'confirmed' })

      // THEN: both are answered 404, and nothing is sent
      expect([table, view]).toEqual([404, 404])
      expect(await mailsTo(mailpit, caterer)).toEqual([])

      // WHEN: the same app declares the buttons, and the same send is posted
      await startServerWithSchema(registrationsDesk(), { stopPreviousFirst: true })
      const declared = await emailExport(request, { to: [caterer], format: 'csv' })

      // THEN: it goes out (control)
      expect(declared).toBe(200)
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-160: An action naming one view sends that view only: a send naming another view, or no view, answers 404, and a format the action does not list answers 404, each sending nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: one button, for the confirmed view, in CSV only
      await startServerWithSchema(
        registrationsDesk(
          {},
          { buttons: [{ label: 'Email this list', view: 'confirmed', formats: ['csv'] }] }
        )
      )
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const target = mailpit.email('other-view')

      // WHEN: she sends another view, the whole table, and the confirmed view as a workbook
      const otherView = await emailExport(request, {
        to: [target],
        format: 'csv',
        view: 'everyone',
      })
      const wholeTable = await emailExport(request, { to: [target], format: 'csv' })
      const unlisted = await emailExport(request, {
        to: [target],
        format: 'xlsx',
        view: 'confirmed',
      })

      // THEN: each is answered 404, and nothing is sent
      expect([otherView, wholeTable, unlisted]).toEqual([404, 404, 404])
      expect(await mailsTo(mailpit, target)).toEqual([])

      // AND: the confirmed view in CSV goes out (control)
      const control = mailpit.email('declared')
      expect(await emailExport(request, { to: [control], format: 'csv', view: 'confirmed' })).toBe(
        200
      )
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === control))
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-161: An account that may export the table but may not open the page declaring the action is answered 404 and nothing is sent, while one who may open the page sends',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the email buttons on a page only admins may open; members may still read and export the table
      await startServerWithSchema(registrationsDesk({}, { access: ['admin'] }))
      await seedRegistrations(executeQuery)
      const target = mailpit.email('page-audience')

      // WHEN: a member posts the send the page's button would make
      await createAuthenticatedMember({ email: SENDER })
      const member = await emailExport(request, { to: [target], format: 'csv', view: 'confirmed' })

      // THEN: she is answered 404, and nothing is sent
      expect(member).toBe(404)
      expect(await mailsTo(mailpit, target)).toEqual([])

      // AND: an admin, who may open the page, sends it (control)
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      expect(await emailExport(request, { to: [target], format: 'csv', view: 'confirmed' })).toBe(
        200
      )
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === target))
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-177: An email export button in a card's footer sends for the readers the page draws it for, in a container of that footer too, and a send by a reader it is not drawn for answers 404 and sends nothing",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a card whose footer emails the confirmed list for admins, and every registration for everybody
      await startServerWithSchema(registrationsDesk({}, { inCardFooter: true }))
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const caterer = mailpit.email('caterer')
      const florist = mailpit.email('florist')

      // WHEN: a member opens the page, then posts the send of each of the two buttons
      await page.goto('/registrations')
      await expect(page.getByRole('button', { name: 'Email every registration' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Email the confirmed list' })).toHaveCount(0)
      const confirmed = await emailExport(request, {
        to: [florist],
        format: 'csv',
        view: 'confirmed',
      })
      const everyone = await emailExport(request, { to: [caterer], format: 'csv' })

      // THEN: the one her page draws goes out, and the other is a table nobody declared
      expect({ confirmed, everyone }).toEqual({ confirmed: 404, everyone: 200 })
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
      expect(await mailsTo(mailpit, florist)).toEqual([])

      // AND: an admin, whose page draws both, sends the confirmed list (control)
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      expect(await emailExport(request, { to: [florist], format: 'csv', view: 'confirmed' })).toBe(
        200
      )
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === florist))
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-162: A send naming one address twice, in two cases, sends one mail and counts one address, and an address longer than 254 characters is refused with 400',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const caterer = mailpit.email('caterer')
      const [local, domain] = caterer.split('@') as [string, string]

      // WHEN: she sends the view to the caterer's address written twice, once in capitals
      const sent = await emailExport(request, {
        to: [caterer, `${local.toUpperCase()}@${domain.toUpperCase()}`],
        format: 'csv',
        view: 'confirmed',
      })

      // THEN: one mail reaches the caterer
      expect(sent).toBe(200)
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
      expect(await mailsTo(mailpit, caterer)).toHaveLength(1)

      // AND: the audit entry counts one address
      const entries = await executeQuery(
        `SELECT metadata FROM system.audit_log WHERE action = 'records.export.emailed'`
      )
      expect(entries.rows[0]?.metadata).toMatchObject({ recipients: 1 })

      // WHEN: an address of 263 characters is named
      const long = `${'a'.repeat(250)}@example.org`
      const refused = await emailExport(request, { to: [long], format: 'csv', view: 'confirmed' })

      // THEN: it is refused with 400
      expect(refused).toBe(400)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-163: Past three mails to one address in an hour, whoever sends them, a send to that address is answered 429 and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const venue = mailpit.email('venue')

      // WHEN: she sends the view to the venue three times
      for (let send = 0; send < 3; send += 1) {
        expect(await emailExport(request, { to: [venue], format: 'csv', view: 'confirmed' })).toBe(
          200
        )
      }
      await expect.poll(async () => (await mailsTo(mailpit, venue)).length).toBe(3)

      // THEN: a fourth send to the venue is answered 429, from her and from another member
      const fourth = await postEmailExport(request, {
        to: [venue],
        format: 'csv',
        view: 'confirmed',
      })
      expect(fourth.status()).toBe(429)
      expect(Number(fourth.headers()['retry-after'])).toBeGreaterThan(0)
      await createAuthenticatedMember({ email: 'paul.vidal@atelier-lefort.example' })
      expect(await emailExport(request, { to: [venue], format: 'csv', view: 'confirmed' })).toBe(
        429
      )

      // AND: the venue received three mails, no more
      expect(await mailsTo(mailpit, venue)).toHaveLength(3)

      // AND: another address still receives the view (control)
      const caterer = mailpit.email('caterer')
      expect(await emailExport(request, { to: [caterer], format: 'csv', view: 'confirmed' })).toBe(
        200
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-164: Past 200 addresses in an hour across every sender of the instance, a send is answered 429 before its file is built',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a desk bounded at 64 KiB holding 2,000 registrations, so every send of the table is refused 413
      await startServerWithSchema(registrationsDesk(), {
        env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '65536' },
      })
      await executeQuery(
        `INSERT INTO workshop_registrations (attendee, seats, registered_on, visibility)
         SELECT 'Attendee number ' || n || ' with a long enough name to weigh', 1, '2026-11-02', 'public'
           FROM generate_series(1, 2000) AS n`
      )

      // WHEN: four members each attempt five sends of ten new addresses: 200 addresses in all
      for (let member = 0; member < 4; member += 1) {
        await createAuthenticatedMember({ email: `sender${String(member)}@atelier-lefort.example` })
        for (let send = 0; send < 5; send += 1) {
          const to = unsentAddresses(`m${String(member)}-s${String(send)}`, 10)
          expect(await emailExport(request, { to, format: 'csv' })).toBe(413)
        }
      }

      // THEN: a fifth member's first send, to one new address, is answered 429
      await createAuthenticatedMember({ email: 'sender4@atelier-lefort.example' })
      const fifth = await postEmailExport(request, {
        to: unsentAddresses('m4', 1),
        format: 'csv',
      })
      expect(fifth.status()).toBe(429)
      expect(Number(fifth.headers()['retry-after'])).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-165: A send refused with 413 counts its addresses, so a sender who repeats it is answered 429 once her hour is spent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a desk bounded at 64 KiB holding 2,000 registrations, and a member signed in
      await startServerWithSchema(registrationsDesk(), {
        env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '65536' },
      })
      await executeQuery(
        `INSERT INTO workshop_registrations (attendee, seats, registered_on, visibility)
         SELECT 'Attendee number ' || n || ' with a long enough name to weigh', 1, '2026-11-02', 'public'
           FROM generate_series(1, 2000) AS n`
      )
      await createAuthenticatedMember({ email: SENDER })

      // WHEN: she repeats a send of ten new addresses five times, each refused 413
      for (let send = 0; send < 5; send += 1) {
        const to = unsentAddresses(`repeat-${String(send)}`, 10)
        expect(await emailExport(request, { to, format: 'csv' })).toBe(413)
      }

      // THEN: the sixth, to one more address, is answered 429: the fifty addresses were counted
      expect(
        await emailExport(request, { to: unsentAddresses('repeat-5', 1), format: 'csv' })
      ).toBe(429)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-166: A view holding more rows than SOVRIUM_FEED_MAX_ROWS is refused with 413 when emailed, and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a desk bounded at two rows; the whole table shows a member three, the confirmed view two
      await startServerWithSchema(registrationsDesk(), { env: { SOVRIUM_FEED_MAX_ROWS: '2' } })
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER })
      const target = mailpit.email('three-rows')

      // WHEN: she emails the whole table
      const whole = await emailExport(request, { to: [target], format: 'csv' })

      // THEN: it is refused with 413, and nothing is sent
      expect(whole).toBe(413)
      expect(await mailsTo(mailpit, target)).toEqual([])

      // AND: the confirmed view, two rows, goes out (control)
      const control = mailpit.email('two-rows')
      expect(await emailExport(request, { to: [control], format: 'csv', view: 'confirmed' })).toBe(
        200
      )
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === control))
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-167: A SOVRIUM_FEED_MAX_ROWS above 200000 refuses the boot naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the registrations desk
      // WHEN: it boots with a feed bound of 200,001 rows
      const refusal = await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '200001' },
      }).then(
        () => 'the boot was not refused',
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused naming the variable
      expect(refusal).toContain('SOVRIUM_FEED_MAX_ROWS')

      // AND: 200,000 rows boots (control)
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '200000' },
        freshDatabase: true,
      })
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-168: A feed's 60 reads a minute are counted once for its table and view, whichever spelling of its table or view the address uses",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the desk with its feed, and the feed's account
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)
      const key = `?key=${encodeURIComponent(FEED_KEY)}`
      const byName = `/api/tables/${encodeURIComponent('Workshop Registrations')}/views/Confirmed/feed.csv${key}`
      const mixed = `/api/tables/workshop_registrations/views/Confirmed/feed.csv${key}`

      // WHEN: the feed is read 40 times at its database-name address and 20 times at its name address
      const statuses: number[] = []
      for (let read = 0; read < 40; read += 1) {
        statuses.push((await request.get(feedAddress('csv', FEED_KEY))).status())
      }
      for (let read = 0; read < 20; read += 1) {
        statuses.push((await request.get(byName)).status())
      }

      // THEN: the sixty reads were answered
      expect(statuses.every((status) => status === 200)).toBe(true)

      // AND: a sixty-first read, at a third spelling, is answered 429
      expect((await request.get(mixed)).status()).toBe(429)
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-169: A feed whose readAs account's address is not verified answers 404, and answers the rows once the address is verified",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the desk with its feed, and the feed's account with its address not verified
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)
      await executeQuery('UPDATE auth.user SET email_verified = false WHERE email = $1', [
        FEED_ACCOUNT,
      ])

      // WHEN: the spreadsheet reads the feed
      const unverified = await request.get(feedAddress('csv', FEED_KEY))

      // THEN: it is answered 404, as a view with no feed is
      expect(unverified.status()).toBe(404)

      // WHEN: the address is verified, and the feed read again
      await executeQuery('UPDATE auth.user SET email_verified = true WHERE email = $1', [
        FEED_ACCOUNT,
      ])
      const verified = await request.get(feedAddress('csv', FEED_KEY))

      // THEN: it answers the rows (control)
      expect(verified.status()).toBe(200)
      expect(await verified.text()).toContain('Ana Lopes')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-170: A table whose name differs from its database name answers 404 at its database name on the records route and its rows at its name, while its feed answers at both',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the desk with its feed, and an admin signed in
      await startServerWithSchema(registrationsDesk({ readAs: 'ines@atelier-lefort.example' }), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY },
      })
      await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
      await verifyAddress(executeQuery, 'ines@atelier-lefort.example')
      await seedRegistrations(executeQuery)

      // WHEN: she lists the records at the table's database name and at its name
      const byDatabaseName = await request.get('/api/tables/workshop_registrations/records')
      const byName = await request.get(
        `/api/tables/${encodeURIComponent('Workshop Registrations')}/records`
      )

      // THEN: the database name is not an address of the records route; the name is
      expect(byDatabaseName.status()).toBe(404)
      expect(byName.status()).toBe(200)

      // AND: the feed answers at both spellings of its table
      const key = `?key=${encodeURIComponent(FEED_KEY)}`
      const feedByName = await request.get(
        `/api/tables/${encodeURIComponent('Workshop Registrations')}/views/confirmed/feed.csv${key}`
      )
      expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(200)
      expect(feedByName.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-171: An opening caught up at boot runs nothing when the form already holds its maxSubmissions answers, and runs once when the bound leaves room',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, mailpit }) => {
      test.setTimeout(120_000)
      const inAnHour = new Date(Date.now() + 3_600_000).toISOString()
      const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString()

      // GIVEN: a form bounded at one answer, seen opening in an hour, already holding one answer
      await startServerWithSchema(surveyDesk({ opensAt: inAnHour, maxSubmissions: 1 }), {
        env: { BASE_URL: ORIGIN },
      })
      const full = mailpit.email('full')
      await seedInvitees(executeQuery, [full])
      await executeQuery(insertAnswer())

      // WHEN: the next boot finds its opening instant passed while it was stopped
      await startServerWithSchema(surveyDesk({ opensAt: tenMinutesAgo, maxSubmissions: 1 }), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })
      await new Promise((resolve) => setTimeout(resolve, 20_000))

      // THEN: nothing ran and nobody was invited
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)
      expect(await mailsTo(mailpit, full)).toEqual([])

      // GIVEN: the same, on a fresh database, with a bound of two answers
      await startServerWithSchema(surveyDesk({ opensAt: inAnHour, maxSubmissions: 2 }), {
        env: { BASE_URL: ORIGIN },
        freshDatabase: true,
      })
      const room = mailpit.email('room')
      await seedInvitees(executeQuery, [room])
      await executeQuery(insertAnswer())

      // WHEN: the next boot finds its opening passed
      await startServerWithSchema(surveyDesk({ opensAt: tenMinutesAgo, maxSubmissions: 2 }), {
        env: { BASE_URL: ORIGIN },
        stopPreviousFirst: true,
      })

      // THEN: it runs once (control)
      await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === room), { timeout: 30_000 })
      expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-172: An email suppress step behind a form trigger with event opened validates, and behind a form trigger on submissions it is still refused',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the feedback desk with an automation that suppresses a bounced invitee, behind an opening and behind a submission
      const opened = await createTempConfigFile(
        JSON.stringify(surveyWithSuppress('opened')),
        'json'
      )
      const submitted = await createTempConfigFile(
        JSON.stringify(surveyWithSuppress('submitted')),
        'json'
      )
      try {
        // WHEN: each is validated
        const openedResult = await captureCliCommand('validate', [opened])
        const submittedResult = await captureCliCommand('validate', [submitted])

        // THEN: behind the opening it validates
        expect(openedResult.exitCode, `${openedResult.stdout}\n${openedResult.stderr}`).toBe(0)

        // AND: behind a submission it is refused naming the step (control)
        expect(submittedResult.exitCode).not.toBe(0)
        expect(`${submittedResult.stdout}${submittedResult.stderr}`).toContain('suppress')
      } finally {
        await cleanupTempConfigFile(opened)
        await cleanupTempConfigFile(submitted)
      }
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-176: An email export whose body holds a name the route does not know, viewId for view, is refused with 400 naming it and nothing is sent, and one naming its view sends that view',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the desk, four registrations of which two are confirmed, and a member signed in
      await startServerWithSchema(registrationsDesk())
      await seedRegistrations(executeQuery)
      await createAuthenticatedMember({ email: SENDER, name: 'Nora Vidal' })
      const caterer = mailpit.email('caterer')
      // WHEN: a request holds a name the route does not know
      // THEN: it is refused and changes nothing (in a helper, which the regression walks too)
      await expectUnknownNameSendsNothing(request, mailpit, caterer)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OFFICE-SUITES-REGRESSION: a support call is opened from its issue, for readers only',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      mockServer,
    }) => {
      const rooms = mockServer.getApiUrl('rooms')
      await startServerWithSchema(supportDesk, { env: { VIDEO_ROOM_URL: rooms } })
      const { refund, outage } = await seedIssues(executeQuery)

      await test.step('APP-AUTOMATION-CONNECTION-134: a visitor with no session is refused', async () => {
        expect((await callOf(request, refund)).status).toBe(401)
      })

      await test.step('APP-AUTOMATION-CONNECTION-133: a reader is sent to the record room', async () => {
        await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
        const first = await callOf(request, refund)
        const second = await callOf(request, outage)
        expect(first.location?.startsWith(`${rooms}/`)).toBe(true)
        expect(second.location).not.toBe(first.location)
      })

      await test.step('APP-AUTOMATION-CONNECTION-139: the redirect is not cached and sends no referrer', async () => {
        const response = await request.get(
          `/api/tables/customer_issues/records/${refund}/buttons/discuss/call`,
          { maxRedirects: 0 }
        )
        expect(response.headers()['cache-control']).toBe('no-store')
        expect(response.headers()['referrer-policy']).toBe('no-referrer')
      })

      await test.step('APP-AUTOMATION-CONNECTION-135: clicking the link opens the room', async () => {
        await page.goto('/issues')
        const [opened] = await Promise.all([
          page.context().waitForEvent('page'),
          page.getByRole('link', { name: 'Join the call' }).first().click(),
        ])
        await opened.waitForLoadState()
        expect(opened.url().startsWith(`${rooms}/`)).toBe(true)
      })

      await test.step('APP-AUTOMATION-CONNECTION-138: a member who may not read the button is refused', async () => {
        const [issues] = supportDesk.tables
        await startServerWithSchema(
          {
            ...supportDesk,
            tables: [
              {
                ...issues!,
                permissions: {
                  ...issues!.permissions,
                  fields: [{ field: 'discuss', read: ['admin'] as const }],
                },
              },
            ],
          },
          { env: { VIDEO_ROOM_URL: rooms }, freshDatabase: true }
        )
        const { refund: guarded } = await seedIssues(executeQuery)
        await createAuthenticatedMember({ email: 'nora.support@support-desk.example' })
        expect((await callOf(request, guarded)).status).toBe(404)
      })

      await test.step('APP-AUTOMATION-CONNECTION-137: a mistyped video service refuses the boot', async () => {
        await expect(
          startServerWithSchema(supportDesk, {
            env: { VIDEO_ROOM_URL: 'http://meet.support-desk.example' },
          })
        ).rejects.toThrow(/VIDEO_ROOM_URL/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-136: without a video service no call is drawn', async () => {
        await startServerWithSchema(supportDesk, {
          env: { VIDEO_ROOM_URL: '' },
          freshDatabase: true,
        })
        const { refund: unserved } = await seedIssues(executeQuery)
        await createAuthenticatedMember({ email: 'ian.support@support-desk.example' })
        await page.goto('/issues')
        await expect(
          page
            .getByRole('link', { name: 'Open docs' })
            .or(page.getByRole('button', { name: 'Open docs' }))
        ).toHaveCount(2)
        await expect(page.getByRole('link', { name: 'Join the call' })).toHaveCount(0)
        expect((await callOf(request, unserved)).status).toBe(404)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 30s — the support-call regression already boots seven configs; the feed, the email export and the form openings each boot their own desks (and the openings wait on 15-second sweeps), so they run here instead of growing that regression.
  test(
    'APP-AUTOMATION-CONNECTION-OFFICE-SUITES-REGRESSION-2: a view is read live by a spreadsheet, and emailed as a file, as its reader reads it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      executeQuery,
      serverOutput,
      mailpit,
    }) => {
      await startServerWithSchema(registrationsDesk(), {
        env: { REGISTRATIONS_FEED_KEY: FEED_KEY, LOG_LEVEL: 'debug' },
      })
      await createAuthenticatedMember({ email: FEED_ACCOUNT })
      await verifyAddress(executeQuery, FEED_ACCOUNT)
      await seedRegistrations(executeQuery)

      await test.step("APP-AUTOMATION-CONNECTION-140: the CSV holds the account's export of the view", async () => {
        const response = await request.get(feedAddress('csv', FEED_KEY))
        expect(response.status()).toBe(200)
        expect((await response.text()).trim().split(/\r?\n/)).toEqual([
          'attendee,seats,registered_on',
          'Ana Lopes,2,2026-11-02',
          'Bruno Petit,1,2026-11-03',
        ])
      })

      await test.step('APP-AUTOMATION-CONNECTION-141: the workbook types numbers and dates', async () => {
        const response = await request.get(feedAddress('xlsx', FEED_KEY))
        const sheets = readXlsx(new Uint8Array(await response.body()))
        expect(sheets[0]?.rowCount).toBe(3)
        expect(sheets[0]?.cells['B2']).toMatchObject({ value: 2, type: 'n' })
        expect(sheets[0]?.cells['C2']?.style).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-142: a wrong key answers the 404 of a view with no feed', async () => {
        const noFeed = await request.get(
          `/api/tables/workshop_registrations/views/everyone/feed.csv?key=${FEED_KEY}`
        )
        const wrong = await request.get(feedAddress('csv', `${FEED_KEY}x`))
        expect([noFeed.status(), wrong.status()]).toEqual([404, 404])
        expect(await wrong.text()).toBe(await noFeed.text())
      })

      await test.step('APP-AUTOMATION-CONNECTION-146: the log never holds a feed key', async () => {
        await expect.poll(() => serverOutput()).toContain('/views/confirmed/feed.csv')
        expect(serverOutput()).not.toContain(FEED_KEY)
      })

      await test.step('APP-AUTOMATION-CONNECTION-169: an unverified readAs address closes the feed', async () => {
        await executeQuery('UPDATE auth.user SET email_verified = false WHERE email = $1', [
          FEED_ACCOUNT,
        ])
        expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)
        await verifyAddress(executeQuery, FEED_ACCOUNT)
        expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-170: the database name addresses the feed only', async () => {
        const byName = encodeURIComponent('Workshop Registrations')
        expect((await request.get('/api/tables/workshop_registrations/records')).status()).toBe(404)
        expect((await request.get(`/api/tables/${byName}/records`)).status()).toBe(200)
        const key = `?key=${encodeURIComponent(FEED_KEY)}`
        expect(
          (await request.get(`/api/tables/${byName}/views/confirmed/feed.csv${key}`)).status()
        ).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-143: a new key moves the feed', async () => {
        const moved = 'moved-feed-key-for-the-new-workbook-2026-11'
        await startServerWithSchema(registrationsDesk(), {
          env: { REGISTRATIONS_FEED_KEY: moved },
          stopPreviousFirst: true,
        })
        expect((await request.get(feedAddress('csv', FEED_KEY))).status()).toBe(404)
        expect((await request.get(feedAddress('csv', moved))).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-173: the feed of a view filtered since yesterday holds the rows of the day it is read', async () => {
        await startServerWithSchema(recentRegistrationsDesk(), {
          env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_DEV_CLOCK: RECENT_DESK_NOW },
          freshDatabase: true,
        })
        await createAuthenticatedMember({ email: FEED_ACCOUNT })
        await verifyAddress(executeQuery, FEED_ACCOUNT)
        await seedRegistrations(executeQuery)
        const response = await request.get(feedAddress('csv', FEED_KEY))
        expect((await response.text()).trim().split(/\r?\n/)).toEqual([
          'attendee,seats,registered_on',
          'Bruno Petit,1,2026-11-03',
        ])
      })

      await test.step('APP-AUTOMATION-CONNECTION-145: the headers, the row bound and the read limit', async () => {
        await startServerWithSchema(registrationsDesk(), {
          env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '1' },
          freshDatabase: true,
        })
        await createAuthenticatedMember({ email: FEED_ACCOUNT })
        await verifyAddress(executeQuery, FEED_ACCOUNT)
        await seedRegistrations(executeQuery)
        const response = await request.get(feedAddress('csv', FEED_KEY))
        expect(response.headers()).toMatchObject({
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex',
          'referrer-policy': 'no-referrer',
          'x-sovrium-feed-truncated': 'true',
        })
        const statuses: number[] = []
        for (let read = 0; read < 60; read += 1) {
          statuses.push((await request.get(feedAddress('csv', FEED_KEY))).status())
        }
        expect(statuses.at(-1)).toBe(429)
      })

      await test.step('APP-AUTOMATION-CONNECTION-166: a view over the row bound is refused, never cut', async () => {
        const target = mailpit.email('one-row-bound')
        const sent = await emailExport(request, { to: [target], format: 'csv', view: 'confirmed' })
        expect(sent).toBe(413)
        expect(await mailsTo(mailpit, target)).toEqual([])
      })

      await test.step('APP-AUTOMATION-CONNECTION-167: a row bound above 200000 refuses the boot', async () => {
        await expect(
          startServerWithSchema(registrationsDesk(), {
            env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '200001' },
          })
        ).rejects.toThrow(/SOVRIUM_FEED_MAX_ROWS/)
        await startServerWithSchema(registrationsDesk(), {
          env: { REGISTRATIONS_FEED_KEY: FEED_KEY, SOVRIUM_FEED_MAX_ROWS: '200000' },
          freshDatabase: true,
        })
      })

      await test.step('APP-AUTOMATION-CONNECTION-168: the read budget is the feed, whatever the spelling', async () => {
        await createAuthenticatedMember({ email: FEED_ACCOUNT })
        await verifyAddress(executeQuery, FEED_ACCOUNT)
        await seedRegistrations(executeQuery)
        const key = `?key=${encodeURIComponent(FEED_KEY)}`
        const byName = `/api/tables/${encodeURIComponent('Workshop Registrations')}/views/Confirmed/feed.csv${key}`
        const statuses: number[] = []
        for (let read = 0; read < 60; read += 1) {
          const address = read % 2 === 0 ? feedAddress('csv', FEED_KEY) : byName
          statuses.push((await request.get(address)).status())
        }
        expect(statuses.every((status) => status === 200)).toBe(true)
        const mixed = `/api/tables/workshop_registrations/views/Confirmed/feed.csv${key}`
        expect((await request.get(mixed)).status()).toBe(429)
      })

      await test.step('APP-AUTOMATION-CONNECTION-150: no session is 401, a non-reader 404', async () => {
        await startServerWithSchema(registrationsDesk(), { freshDatabase: true })
        await seedRegistrations(executeQuery)
        expect(await emailExport(request, { to: [mailpit.email('x')], format: 'csv' })).toBe(401)
        await createAuthenticatedViewer({ email: 'viewer@atelier-lefort.example' })
        expect(await emailExport(request, { to: [mailpit.email('x')], format: 'csv' })).toBe(404)
      })

      await test.step('APP-AUTOMATION-CONNECTION-147: the page button emails the view as CSV', async () => {
        await createAuthenticatedMember({ email: SENDER, name: 'Nora Vidal' })
        await verifyAddress(executeQuery, SENDER)
        const caterer = mailpit.email('caterer')
        await page.goto('/registrations')
        await page.getByRole('button', { name: 'Email this list' }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByLabel('To').fill(caterer)
        await dialog.getByRole('radio', { name: 'CSV' }).check()
        await dialog.getByLabel('Message').fill('Numbers for Saturday')
        await dialog.getByRole('button', { name: 'Send' }).click()
        const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
        expect(email.ReplyTo?.[0]?.Address).toBe(SENDER)
        const csv = await attachmentText(email, (await attachmentsOf(mailpit, email))[0]!)
        expect(csv.trim().split(/\r?\n/)).toEqual([
          'attendee,seats,registered_on',
          'Ana Lopes,2,2026-11-02',
          'Bruno Petit,1,2026-11-03',
        ])
      })

      await test.step('APP-AUTOMATION-CONNECTION-148: the xlsx send attaches a workbook', async () => {
        const venue = mailpit.email('venue')
        const sent = await emailExport(request, { to: [venue], format: 'xlsx', view: 'confirmed' })
        expect(sent).toBe(200)
        const email = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === venue))
        const [attachment] = await attachmentsOf(mailpit, email)
        expect(readXlsx(await attachmentBytes(email, attachment!))[0]?.rowCount).toBe(3)
      })

      await test.step('APP-AUTOMATION-CONNECTION-149: the whole table holds only what she reads', async () => {
        const copy = mailpit.email('member-copy')
        expect(await emailExport(request, { to: [copy], format: 'csv' })).toBe(200)
        const mail = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === copy))
        const csv = await attachmentText(mail, (await attachmentsOf(mailpit, mail))[0]!)
        expect(csv).toContain('Ana Lopes')
        expect(csv).not.toContain('pays by invoice')
        expect(csv).not.toContain('Diane Roux')
      })

      await test.step('APP-AUTOMATION-CONNECTION-153: each send is audited with a count, no address', async () => {
        const entries = await executeQuery(
          `SELECT metadata FROM system.audit_log WHERE action = 'records.export.emailed' ORDER BY created_at`
        )
        expect(entries.rows).toHaveLength(3)
        expect(entries.rows[1]?.metadata).toMatchObject({ format: 'xlsx', recipients: 1 })
        expect(JSON.stringify(entries.rows)).not.toContain('@')
      })

      await test.step('APP-AUTOMATION-CONNECTION-151: a line break is 400, the fifty-first address 429', async () => {
        const injected = `${mailpit.email('a')}\r\nBcc: victim@example.org`
        expect(await emailExport(request, { to: [injected], format: 'csv' })).toBe(400)
        const tenFor = (send: number) =>
          Array.from({ length: 10 }, (_, n) => mailpit.email(`guest${String(send)}-${String(n)}`))
        for (let send = 0; send < 4; send += 1) {
          expect(await emailExport(request, { to: tenFor(send), format: 'csv' })).toBe(200)
        }
        expect(await emailExport(request, { to: tenFor(4), format: 'csv' })).toBe(429)
      })

      await test.step('APP-AUTOMATION-CONNECTION-162: an address named twice is one mail, an overlong one 400', async () => {
        const banquet = mailpit.email('banquet')
        const [local, domain] = banquet.split('@') as [string, string]
        const twice = [banquet, `${local.toUpperCase()}@${domain.toUpperCase()}`]
        expect(await emailExport(request, { to: twice, format: 'csv', view: 'confirmed' })).toBe(
          200
        )
        await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === banquet))
        expect(await mailsTo(mailpit, banquet)).toHaveLength(1)
        const last = await executeQuery(
          `SELECT metadata FROM system.audit_log WHERE action = 'records.export.emailed' ORDER BY created_at DESC LIMIT 1`
        )
        expect(last.rows[0]?.metadata).toMatchObject({ recipients: 1 })
        const long = `${'a'.repeat(250)}@example.org`
        expect(await emailExport(request, { to: [long], format: 'csv', view: 'confirmed' })).toBe(
          400
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-163: a fourth mail to one address in the hour is 429', async () => {
        const hall = mailpit.email('hall')
        for (let send = 0; send < 3; send += 1) {
          expect(await emailExport(request, { to: [hall], format: 'csv', view: 'confirmed' })).toBe(
            200
          )
        }
        const fourth = await postEmailExport(request, {
          to: [hall],
          format: 'csv',
          view: 'confirmed',
        })
        expect(fourth.status()).toBe(429)
        expect(Number(fourth.headers()['retry-after'])).toBeGreaterThan(0)
        await createAuthenticatedMember({ email: 'paul.vidal@atelier-lefort.example' })
        expect(await emailExport(request, { to: [hall], format: 'csv', view: 'confirmed' })).toBe(
          429
        )
        await expect.poll(async () => (await mailsTo(mailpit, hall)).length).toBe(3)
        const florist = mailpit.email('florist')
        expect(
          await emailExport(request, { to: [florist], format: 'csv', view: 'confirmed' })
        ).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-176: a name the route does not know is 400 and sends nothing', async () => {
        await expectUnknownNameSendsNothing(request, mailpit, mailpit.email('bakery'))
      })

      await test.step('APP-AUTOMATION-CONNECTION-159: an app with no email button has no email route', async () => {
        await startServerWithSchema(registrationsDesk({}, { buttons: [] }), { freshDatabase: true })
        await seedRegistrations(executeQuery)
        await createAuthenticatedMember({ email: SENDER })
        const target = mailpit.email('undeclared')
        const table = await emailExport(request, { to: [target], format: 'csv' })
        const view = await emailExport(request, { to: [target], format: 'csv', view: 'confirmed' })
        expect([table, view]).toEqual([404, 404])
        expect(await mailsTo(mailpit, target)).toEqual([])
      })

      await test.step("APP-AUTOMATION-CONNECTION-161: a sender the button's page leaves out is 404", async () => {
        await startServerWithSchema(
          registrationsDesk(
            {},
            {
              access: ['admin'],
              buttons: [{ label: 'Email this list', view: 'confirmed', formats: ['csv'] }],
            }
          ),
          { freshDatabase: true }
        )
        await seedRegistrations(executeQuery)
        await createAuthenticatedMember({ email: SENDER })
        const target = mailpit.email('page-audience')
        expect(await emailExport(request, { to: [target], format: 'csv', view: 'confirmed' })).toBe(
          404
        )
        expect(await mailsTo(mailpit, target)).toEqual([])
      })

      await test.step('APP-AUTOMATION-CONNECTION-160: only the view and the formats the button names', async () => {
        await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
        const target = mailpit.email('other-view')
        const refused = [
          await emailExport(request, { to: [target], format: 'csv', view: 'everyone' }),
          await emailExport(request, { to: [target], format: 'csv' }),
          await emailExport(request, { to: [target], format: 'xlsx', view: 'confirmed' }),
        ]
        expect(refused).toEqual([404, 404, 404])
        expect(await mailsTo(mailpit, target)).toEqual([])
        const declared = mailpit.email('declared')
        expect(
          await emailExport(request, { to: [declared], format: 'csv', view: 'confirmed' })
        ).toBe(200)
        await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === declared))
      })

      await test.step("APP-AUTOMATION-CONNECTION-177: the email buttons of a card's footer send for the readers they are drawn for", async () => {
        // The three steps after this one press the same footer's button for everybody.
        await startServerWithSchema(registrationsDesk({}, { inCardFooter: true }), {
          env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '65536' },
          freshDatabase: true,
        })
        await seedRegistrations(executeQuery)
        await createAuthenticatedMember({ email: 'lena@atelier-lefort.example' })
        const [caterer, florist] = [mailpit.email('footer'), mailpit.email('footer-kept')]
        await page.goto('/registrations')
        await expect(page.getByRole('button', { name: 'Email every registration' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Email the confirmed list' })).toHaveCount(0)
        const confirmed = { to: [florist], format: 'csv', view: 'confirmed' } as const
        expect(await emailExport(request, confirmed)).toBe(404)
        expect(await emailExport(request, { to: [caterer], format: 'csv' })).toBe(200)
        await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === caterer))
        expect(await mailsTo(mailpit, florist)).toEqual([])
        await createAuthenticatedAdmin({ email: 'ines@atelier-lefort.example' })
        expect(await emailExport(request, confirmed)).toBe(200)
      })

      await test.step('APP-AUTOMATION-CONNECTION-152: a file over the bound is 413', async () => {
        await executeQuery(
          `INSERT INTO workshop_registrations (attendee, seats, registered_on, visibility)
           SELECT 'Attendee number ' || n || ' with a long enough name to weigh', 1, '2026-11-02', 'public'
             FROM generate_series(1, 2000) AS n`
        )
        await createAuthenticatedMember({ email: SENDER })
        expect(await emailExport(request, { to: [mailpit.email('large')], format: 'csv' })).toBe(
          413
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-165: a send refused for its size still counts', async () => {
        // The 413 above counted one address; four more sends of ten bring her hour to 41.
        for (let send = 0; send < 4; send += 1) {
          const to = unsentAddresses(`repeat-${String(send)}`, 10)
          expect(await emailExport(request, { to, format: 'csv' })).toBe(413)
        }
        expect(
          await emailExport(request, { to: unsentAddresses('repeat-4', 10), format: 'csv' })
        ).toBe(429)
      })

      await test.step('APP-AUTOMATION-CONNECTION-164: past 200 addresses on the instance, 429', async () => {
        // The instance holds 43 addresses of this hour; three members add 150, a fourth 7.
        for (let member = 0; member < 4; member += 1) {
          await createAuthenticatedMember({
            email: `sender${String(member)}@atelier-lefort.example`,
          })
          const sends = member < 3 ? [10, 10, 10, 10, 10] : [7]
          for (const [send, count] of sends.entries()) {
            const to = unsentAddresses(`m${String(member)}-s${String(send)}`, count)
            expect(await emailExport(request, { to, format: 'csv' })).toBe(413)
          }
        }
        await createAuthenticatedMember({ email: 'sender4@atelier-lefort.example' })
        const fifth = await postEmailExport(request, {
          to: unsentAddresses('m4', 1),
          format: 'csv',
        })
        expect(fifth.status()).toBe(429)
        expect(Number(fifth.headers()['retry-after'])).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-152: a bound out of range refuses the boot', async () => {
        await expect(
          startServerWithSchema(registrationsDesk(), {
            env: { SOVRIUM_EMAIL_EXPORT_MAX_BYTES: '1000' },
            freshDatabase: true,
          })
        ).rejects.toThrow(/SOVRIUM_EMAIL_EXPORT_MAX_BYTES/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-144: a short key refuses the boot naming it', async () => {
        await expect(
          startServerWithSchema(registrationsDesk(), {
            env: { REGISTRATIONS_FEED_KEY: 'short-key' },
          })
        ).rejects.toThrow(/REGISTRATIONS_FEED_KEY/)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 78s — the form openings wait on 15-second sweeps and boot four desks; folded into the feed regression they would push it past a third of its timeout, so they run here.
  test(
    'APP-AUTOMATION-CONNECTION-OFFICE-SUITES-REGRESSION-3: invitations go out once when a form opens',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      test.setTimeout(300_000)
      const invitee = mailpit.email('ana')
      const invited = (address: string) =>
        mailpit.waitForEmail((m) => m.To.some((to) => to.Address === address), {
          timeout: OPENING_REACHED_MS,
        })
      const bootAt = async (opensAt: string, maxSubmissions: number, fresh: boolean) =>
        startServerWithSchema(surveyDesk({ opensAt, maxSubmissions }), {
          env: { BASE_URL: ORIGIN },
          ...(fresh ? { freshDatabase: true } : { stopPreviousFirst: true }),
        })

      await test.step('APP-AUTOMATION-CONNECTION-172: email suppress validates behind an opening only', async () => {
        const opened = await createTempConfigFile(
          JSON.stringify(surveyWithSuppress('opened')),
          'json'
        )
        const submitted = await createTempConfigFile(
          JSON.stringify(surveyWithSuppress('submitted')),
          'json'
        )
        try {
          expect((await captureCliCommand('validate', [opened])).exitCode).toBe(0)
          const refused = await captureCliCommand('validate', [submitted])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}${refused.stderr}`).toContain('suppress')
        } finally {
          await cleanupTempConfigFile(opened)
          await cleanupTempConfigFile(submitted)
        }
      })

      await test.step("APP-AUTOMATION-CONNECTION-154: the opening runs once with the form's data", async () => {
        const opensAt = new Date(Date.now() + OPENS_WHILE_RUNNING_MS).toISOString()
        await startServerWithSchema(surveyDesk({ opensAt, closesAt: '2099-01-01T00:00:00.000Z' }), {
          env: { BASE_URL: ORIGIN },
        })
        await seedInvitees(executeQuery, [invitee])
        expect((await invited(invitee)).Text).toContain(`${ORIGIN}/l/feedback`)
        const run = await getLatestRunByName(executeQuery, 'invite-to-survey')
        expect(triggerTextOf(run)).toContain(`${ORIGIN}/forms/workshop-feedback`)
      })

      await test.step('APP-AUTOMATION-CONNECTION-158: a submission runs the submitted automation only', async () => {
        const submitted = await request.post('/api/forms/workshop-feedback/submissions', {
          data: { rating: 'Very useful' },
        })
        expect(submitted.status()).toBeLessThan(300)
        await expect.poll(() => countRunsByName(executeQuery, 'thank-respondent')).toBe(1)
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-155: a published draft runs once, not again on restart', async () => {
        await startServerWithSchema(surveyDesk({ draft: true }), {
          env: { BASE_URL: ORIGIN },
          freshDatabase: true,
        })
        const reader = mailpit.email('bruno')
        await seedInvitees(executeQuery, [reader])
        await startServerWithSchema(surveyDesk({}), {
          env: { BASE_URL: ORIGIN },
          stopPreviousFirst: true,
        })
        await invited(reader)
        await startServerWithSchema(surveyDesk({}), {
          env: { BASE_URL: ORIGIN },
          stopPreviousFirst: true,
        })
        await new Promise((resolve) => setTimeout(resolve, 17_000))
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-157: an opensAt passed while stopped runs at the next boot', async () => {
        await startServerWithSchema(
          surveyDesk({ opensAt: new Date(Date.now() + 3_600_000).toISOString() }),
          { env: { BASE_URL: ORIGIN }, freshDatabase: true }
        )
        const late = mailpit.email('chloe')
        await seedInvitees(executeQuery, [late])
        await startServerWithSchema(
          surveyDesk({ opensAt: new Date(Date.now() - 600_000).toISOString() }),
          { env: { BASE_URL: ORIGIN }, stopPreviousFirst: true }
        )
        await invited(late)
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-171: an opening caught up on a full form runs nothing', async () => {
        const inAnHour = new Date(Date.now() + 3_600_000).toISOString()
        const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString()
        await bootAt(inAnHour, 1, true)
        const full = mailpit.email('full')
        await seedInvitees(executeQuery, [full])
        await executeQuery(insertAnswer())
        await bootAt(tenMinutesAgo, 1, false)
        await new Promise((resolve) => setTimeout(resolve, 17_000))
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)
        expect(await mailsTo(mailpit, full)).toEqual([])
        await bootAt(inAnHour, 2, true)
        const room = mailpit.email('room')
        await seedInvitees(executeQuery, [room])
        await executeQuery(insertAnswer())
        await bootAt(tenMinutesAgo, 2, false)
        await invited(room)
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-156: a form first seen open runs nothing, a moved opensAt runs once', async () => {
        await startServerWithSchema(
          surveyDesk({ opensAt: new Date(Date.now() - 86_400_000).toISOString() }),
          { env: { BASE_URL: ORIGIN }, freshDatabase: true }
        )
        const moved = mailpit.email('diane')
        await seedInvitees(executeQuery, [moved])
        await new Promise((resolve) => setTimeout(resolve, 17_000))
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(0)
        await startServerWithSchema(
          surveyDesk({ opensAt: new Date(Date.now() + OPENS_WHILE_RUNNING_MS).toISOString() }),
          { env: { BASE_URL: ORIGIN }, stopPreviousFirst: true }
        )
        await invited(moved)
        expect(await countRunsByName(executeQuery, 'invite-to-survey')).toBe(1)
      })
    }
  )
})
