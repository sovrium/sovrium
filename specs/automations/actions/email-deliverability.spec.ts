/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Email Deliverability
 *
 * User Story: US-AUTOMATIONS-ACTIONS-EMAIL-DELIVERABILITY
 * Decisions: the headers and one-click unsubscribe of a bulk send, the
 * suppression list, bounces and complaints, open tracking and counts.
 *
 * Every send below goes through a webhook automation, so the run answers
 * synchronously and the test reads the run's steps through the runs API.
 */

test.use({ serverMode: 'inprocess' })

/** Secret the provider-bounce webhook is signed with (hex HMAC-SHA256 of the raw body). */
const BOUNCE_SECRET = 'whsec-deliverability-test-0c9f2e71b4a8'

/**
 * The raw headers Mailpit received for one message, by lower-case name.
 *
 * The Mailpit fixture exposes the summary of a message, not its headers. Its web port is derived
 * exactly as `specs/fixtures/email.ts` derives it; this helper only reads, so it cannot disturb
 * the shared container.
 */
const mailpitHeaders = async (id: string): Promise<Record<string, readonly string[]>> => {
  const smtpPort = process.env.MAILPIT_SMTP_PORT ? Number(process.env.MAILPIT_SMTP_PORT) : 1125
  const webPort = process.env.MAILPIT_WEB_PORT
    ? Number(process.env.MAILPIT_WEB_PORT)
    : smtpPort + 6900
  const response = await fetch(`http://127.0.0.1:${webPort}/api/v1/message/${id}/headers`)
  expect(response.ok).toBe(true)
  const raw = (await response.json()) as Record<string, readonly string[]>
  return Object.fromEntries(
    Object.entries(raw).map(([name, values]) => [name.toLowerCase(), values])
  )
}

/** The address inside a `List-Unsubscribe: <…>` header. */
const unsubscribeUrlOf = (headers: Record<string, readonly string[]>): string => {
  const value = headers['list-unsubscribe']?.[0] ?? ''
  const match = /<(https?:\/\/[^>]+)>/.exec(value)
  expect(match, `List-Unsubscribe carries an http(s) address: ${value}`).not.toBeNull()
  return match![1]!
}

/** The full message, HTML part included (the list endpoint carries no body). */
const fullMessage = async (mailpit: MailpitHelper, email: MailpitEmail) =>
  mailpit.getEmailById(email.ID)

/** One step of a run, read through the runs API. */
const stepOf = async (
  request: APIRequestContext,
  runId: string,
  name: string
): Promise<{ readonly status: string } & Record<string, unknown>> => {
  const run = await (await request.get(`/api/automations/runs/${runId}`)).json()
  const step = (
    run.steps as ReadonlyArray<{ readonly name: string; readonly status: string }>
  ).find((s) => s.name === name)
  expect(step, `step ${name} is in run ${runId}`).toBeDefined()
  return step as { readonly status: string } & Record<string, unknown>
}

/**
 * A club that mails its members. `newsletter` and `product-updates` are two
 * bulk categories; `receipt` is transactional (no category); `campaign-stats`
 * reads the counts; `provider-bounces` is the signed webhook a mail provider
 * reports bounces to; `digest-from-code` sends from a code step through
 * `context.actions.email.send`, with one extra header named by the request.
 */
const clubApp = (mailOptions: Record<string, unknown> = {}): AppEncoded => ({
  name: 'atelier-club',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  // A "leave our list" request anyone may file without signing in.
  tables: [
    {
      id: 1,
      name: 'leave_requests',
      fields: [{ id: 1, name: 'email', type: 'email' }],
      permissions: { create: 'all', read: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'newsletter',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.email}}',
            subject: 'October at the club, {{trigger.data.name}}',
            body: '<h1>October</h1><p>Pottery evenings start on the 12th.</p>',
            category: 'newsletter',
            campaign: 'october-newsletter',
            ...mailOptions,
          },
        },
      ],
    },
    {
      name: 'product-updates',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.email}}',
            subject: 'New booking calendar',
            body: '<p>You can now book a wheel online.</p>',
            category: 'product-updates',
          },
        },
      ],
    },
    {
      name: 'receipt',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.email}}',
            subject: 'Your receipt',
            body: '<p>Thank you for your payment of 45 EUR.</p>',
          },
        },
      ],
    },
    {
      name: 'campaign-stats',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'count',
          type: 'email',
          operator: 'stats',
          props: { campaign: '{{trigger.data.campaign}}' },
        },
      ],
    },
    {
      name: 'provider-bounces',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: {
          type: 'hmac',
          secret: BOUNCE_SECRET,
          header: 'X-Mail-Signature',
          prefix: 'sha256=',
        },
      },
      actions: [
        {
          name: 'recordBounce',
          type: 'email',
          operator: 'suppress',
          props: {
            address: '{{trigger.data.email}}',
            reason: 'bounce',
            messageId: '{{trigger.data.messageId}}',
          },
        },
      ],
    },
    {
      name: 'provider-complaints',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: {
          type: 'hmac',
          secret: BOUNCE_SECRET,
          header: 'X-Mail-Signature',
          prefix: 'sha256=',
        },
      },
      actions: [
        {
          name: 'recordComplaint',
          type: 'email',
          operator: 'suppress',
          props: { address: '{{trigger.data.email}}', reason: 'complaint' },
        },
      ],
    },
    // An admin puts a member back on the newsletter she left, at her written request.
    {
      name: 'put-back-on-newsletter',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [
        {
          name: 'putBack',
          type: 'email',
          operator: 'unsuppress',
          props: { address: '{{trigger.data.email}}', category: 'newsletter' },
        },
      ],
    },
    // An admin lifts every entry of an address, once without force and once with it.
    {
      name: 'lift-every-entry',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [
        {
          name: 'liftAll',
          type: 'email',
          operator: 'unsuppress',
          props: { address: '{{trigger.data.email}}' },
        },
      ],
    },
    {
      name: 'lift-every-entry-forced',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [
        {
          name: 'liftAll',
          type: 'email',
          operator: 'unsuppress',
          props: { address: '{{trigger.data.email}}', force: true },
        },
      ],
    },
    // An admin puts a member back through a shared helper the club calls from several places.
    {
      name: 'put-back-through-helper',
      trigger: { type: 'manual', requiredRole: 'admin' },
      actions: [
        {
          name: 'handOver',
          type: 'automation',
          operator: 'call',
          props: {
            name: 'newsletter-rejoin-helper',
            mode: 'sync',
            inputData: { email: '{{trigger.data.email}}' },
          },
        },
      ],
    },
    {
      name: 'newsletter-rejoin-helper',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'putBack',
          type: 'email',
          operator: 'unsuppress',
          props: { address: '{{trigger.input.email}}', category: 'newsletter' },
        },
      ],
    },
    // A shared helper that takes an address off the newsletter, called from two places below.
    {
      name: 'newsletter-leave-helper',
      trigger: { type: 'automation-call' },
      actions: [
        {
          name: 'recordLeave',
          type: 'email',
          operator: 'suppress',
          props: {
            address: '{{trigger.input.email}}',
            reason: 'unsubscribe',
            category: 'newsletter',
          },
        },
      ],
    },
    // An open "leave a list" webhook whose code step calls the helper: validate
    // reads no code, so only the run can tell which helper it reaches.
    {
      name: 'leave-any-list',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'handOver',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { email: '{{trigger.data.email}}' },
            code: `async function execute(context: CodeContext) {
              try {
                await context.actions.automation.call({
                  name: 'newsletter-leave-helper',
                  inputData: { email: context.inputData.email },
                })
                return { refusal: '' }
              } catch (error) {
                return { refusal: (error as Error).message }
              }
            }`,
          },
        },
      ],
    },
    // A manual automation any member may start, whose code step calls the
    // helper: validate reads no code, so only the run can judge the call.
    {
      name: 'member-leave-by-hand',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [
        {
          name: 'handOver',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { email: '{{trigger.data.email}}' },
            code: `async function execute(context: CodeContext) {
              try {
                await context.actions.automation.call({
                  name: 'newsletter-leave-helper',
                  inputData: { email: context.inputData.email },
                })
                return { refusal: '' }
              } catch (error) {
                return { refusal: (error as Error).message }
              }
            }`,
          },
        },
      ],
    },
    // Each new leave request, which a visitor files without signing in, is
    // handed to the helper from a code step, out of validate's sight.
    {
      name: 'leave-on-request',
      trigger: { type: 'record', table: 'leave_requests', events: ['create'] },
      actions: [
        {
          name: 'handOver',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: { email: '{{trigger.data.record.email}}' },
            code: `async function execute(context: CodeContext) {
              try {
                await context.actions.automation.call({
                  name: 'newsletter-leave-helper',
                  inputData: { email: context.inputData.email },
                })
                return { refusal: '' }
              } catch (error) {
                return { refusal: (error as Error).message }
              }
            }`,
          },
        },
      ],
    },
    // The mail provider's signed webhook, relaying an unsubscribe report to the same helper.
    {
      name: 'provider-unsubscribes',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: {
          type: 'hmac',
          secret: BOUNCE_SECRET,
          header: 'X-Mail-Signature',
          prefix: 'sha256=',
        },
      },
      actions: [
        {
          name: 'handOver',
          type: 'automation',
          operator: 'call',
          props: {
            name: 'newsletter-leave-helper',
            mode: 'sync',
            inputData: { email: '{{trigger.data.email}}' },
          },
        },
      ],
    },
    {
      name: 'digest-from-code',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'compose',
          type: 'code',
          operator: 'runTypescript',
          props: {
            inputData: {
              email: '{{trigger.data.email}}',
              header: '{{trigger.data.header}}',
              value: '{{trigger.data.value}}',
            },
            code: `async function execute(context: CodeContext) {
              const { email, header, value } = context.inputData
              await context.actions.email.send({
                to: email,
                subject: 'Your weekly digest',
                body: '<p>Three new classes this week.</p>',
                headers: { [header]: value },
              })
              return { sent: true }
            }`,
          },
        },
      ],
    },
  ],
})

/** The bearer token the club's mail relay posts each received message with. */
const CLUB_MAIL_TOKEN = 'relay-3d8a61f0c2b7e94a5f10-atelier-club-mail'

/**
 * A code step handing the address `email` reads to the leave helper through
 * `automation/call`: validate reads no code, so only the run can judge the call.
 */
const handOverFromCode = (email: string) => ({
  name: 'handOver',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: { email },
    code: `async function execute(context: CodeContext) {
      try {
        await context.actions.automation.call({
          name: 'newsletter-leave-helper',
          inputData: { email: context.inputData.email },
        })
        return { refusal: '' }
      } catch (error) {
        return { refusal: (error as Error).message }
      }
    }`,
  },
})

/**
 * The club, open to strangers: anyone may create an account, and its mail
 * server relays every message the club receives. Each new account, and each
 * received message, hands an address to the leave helper from a code step.
 */
const openClubApp = (): AppEncoded => {
  const club = clubApp()
  return {
    ...club,
    auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true },
    env: [{ key: 'CLUB_MAIL_TOKEN', description: 'Bearer token of the club mail relay' }],
    automations: [
      ...(club.automations ?? []),
      {
        name: 'welcome-leave',
        trigger: { type: 'auth', events: ['signUp'] },
        actions: [handOverFromCode('{{trigger.data.user.email}}')],
      },
      {
        name: 'leave-by-mail',
        trigger: { type: 'email', source: { type: 'relay', token: '$env.CLUB_MAIL_TOKEN' } },
        actions: [handOverFromCode('{{trigger.data.from.address}}')],
      },
    ],
  }
}

/** Relay one plain message from `from` to the club's `leave-by-mail` automation; returns the run id. */
const mailTheClub = async (request: APIRequestContext, from: string): Promise<string> => {
  const raw = [
    `From: ${from}`,
    'To: leave@atelier-club.example',
    'Subject: Please take me off the newsletter',
    'Date: Mon, 30 Nov 2026 09:12:00 +0100',
    `Message-ID: <leave-${Date.now()}@client.example>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'I no longer wish to receive the October newsletter.',
  ].join('\r\n')
  const response = await request.post('/api/automations/leave-by-mail/email', {
    data: Buffer.from(raw),
    headers: { 'Content-Type': 'message/rfc822', Authorization: `Bearer ${CLUB_MAIL_TOKEN}` },
  })
  expect(response.ok(), await response.text()).toBe(true)
  const { runId } = (await response.json()) as { runId?: string }
  expect(runId, 'the message started a run').toBeDefined()
  return runId!
}

/** Post a provider's bounce report, signed as the provider signs it. */
const reportBounce = async (
  request: APIRequestContext,
  report: { readonly email: string; readonly messageId?: string }
) => {
  const body = JSON.stringify(report)
  const signature = `sha256=${createHmac('sha256', BOUNCE_SECRET).update(body).digest('hex')}`
  return request.post('/api/automations/provider-bounces/webhook', {
    data: Buffer.from(body),
    headers: { 'Content-Type': 'application/json', 'X-Mail-Signature': signature },
  })
}

/**
 * The counts `email/stats` returned for a campaign, read from the `count`
 * step of the run (a webhook's default answer carries no step output).
 */
const campaignCounts = async (
  request: APIRequestContext,
  campaign: string
): Promise<Record<string, unknown> | undefined> => {
  const response = await request.post('/api/automations/campaign-stats/webhook', {
    data: { campaign },
  })
  expect(response.status()).toBe(200)
  const step = await stepOf(request, (await response.json()).id as string, 'count')
  return step['output'] as Record<string, unknown> | undefined
}

/** Post a provider's unsubscribe report to its signed relay; returns the run id. */
const reportUnsubscribe = async (request: APIRequestContext, email: string): Promise<string> => {
  const body = JSON.stringify({ email })
  const signature = `sha256=${createHmac('sha256', BOUNCE_SECRET).update(body).digest('hex')}`
  const response = await request.post('/api/automations/provider-unsubscribes/webhook', {
    data: Buffer.from(body),
    headers: { 'Content-Type': 'application/json', 'X-Mail-Signature': signature },
  })
  expect(response.status()).toBe(200)
  return (await response.json()).id as string
}

/** Send the October newsletter to one member; returns the run id. */
const sendNewsletter = async (
  request: APIRequestContext,
  member: { readonly email: string; readonly name: string }
): Promise<string> => {
  const response = await request.post('/api/automations/newsletter/webhook', { data: member })
  expect(response.status()).toBe(200)
  return (await response.json()).id as string
}

/** Post a provider's complaint report, signed as the provider signs it. */
const reportComplaint = async (request: APIRequestContext, email: string) => {
  const body = JSON.stringify({ email })
  const signature = `sha256=${createHmac('sha256', BOUNCE_SECRET).update(body).digest('hex')}`
  return request.post('/api/automations/provider-complaints/webhook', {
    data: Buffer.from(body),
    headers: { 'Content-Type': 'application/json', 'X-Mail-Signature': signature },
  })
}

/**
 * Start an admin's manual automation for `email` and wait for its one step to
 * settle; answers the run id and that step.
 */
const runByHand = async (
  request: APIRequestContext,
  automation: string,
  stepName: string,
  email: string
) => {
  const started = await request.post(`/api/automations/${automation}/trigger`, {
    data: { email },
  })
  expect(started.ok(), `${automation} started`).toBe(true)
  const runId = ((await started.json()) as { id: string }).id
  await expect
    .poll(async () => (await stepOf(request, runId, stepName)).status)
    .toMatch(/^(completed|failed)$/)
  return { runId, step: await stepOf(request, runId, stepName) }
}

/** The audit-log entries of one action, as an admin reads them. */
const auditEntries = async (request: APIRequestContext, action: string) => {
  const response = await request.get(`/api/admin/audit-log?action=${action}`)
  expect(response.status()).toBe(200)
  return (
    (await response.json()) as {
      readonly items: ReadonlyArray<{
        readonly actor: { readonly id: string | null; readonly type: string }
        readonly resource: { readonly type: string; readonly id: string }
        readonly metadata?: Readonly<Record<string, unknown>>
      }>
    }
  ).items
}

/** How many messages one address received. */
const receivedBy = async (mailpit: MailpitHelper, address: string): Promise<number> =>
  (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === address).length

/** The admin the suppression-route specs sign in as (bootstrapped, so a member can be created first). */
const CLUB_ADMIN = {
  email: 'office@atelier-club.example',
  password: 'ClubOffice2026!',
  name: 'Club Office',
}

/** A config whose `email/unsuppress` step sits behind the given trigger lines. */
const unsuppressYaml = (trigger: readonly string[], extra: readonly string[] = []): string =>
  [
    'name: atelier-club',
    ...extra,
    'automations:',
    '  - name: put-back-on-newsletter',
    ...trigger,
    '    actions:',
    '      - name: putBack',
    '        type: email',
    '        operator: unsuppress',
    '        props:',
    "          address: '{{trigger.data.email}}'",
    '          category: newsletter',
  ].join('\n')

/** An `auth` block that lets anyone create an account. */
const OPEN_SIGN_UP = 'auth: { strategies: [{ type: emailAndPassword }], allowSignUp: true }'

/** An inbound mail trigger, relayed by the club's mail server. */
const INBOUND_TRIGGER = '{ type: email, source: { type: relay, token: $env.CLUB_MAIL_TOKEN } }'

/** The declaration of the relay's token, which an inbound mail trigger reads. */
const CLUB_MAIL_ENV = [
  'env:',
  '  - { key: CLUB_MAIL_TOKEN, description: Bearer token of the club mail relay }',
] as const

/**
 * What starts the automation that hands an address to the helper, and its
 * name; `preamble` lines are the app-level keys that start needs.
 */
const STARTERS = {
  form: {
    caller: 'preferences-form',
    trigger: '    trigger: { type: form, form: newsletter-preferences }',
  },
  'unsigned-webhook': {
    caller: 'leave-webhook',
    trigger: '    trigger: { type: webhook, method: POST }',
  },
  'signed-webhook': {
    caller: 'provider-relay',
    trigger: `    trigger: { type: webhook, method: POST, auth: { type: hmac, secret: ${BOUNCE_SECRET}, header: X-Mail-Signature, prefix: 'sha256=' } }`,
  },
  cron: {
    caller: 'nightly-cleanup',
    trigger: "    trigger: { type: cron, expression: '0 6 * * *' }",
  },
  'member-manual': {
    caller: 'member-cleanup',
    trigger: '    trigger: { type: manual, requiredRole: member }',
  },
  'open-sign-up': {
    caller: 'welcome-cleanup',
    trigger: '    trigger: { type: auth, events: [signUp] }',
    preamble: [OPEN_SIGN_UP],
  },
  'inbound-mail': {
    caller: 'leave-by-mail',
    trigger: `    trigger: ${INBOUND_TRIGGER}`,
    preamble: CLUB_MAIL_ENV,
  },
} as const

/**
 * A config whose `email/suppress` step runs on the record events of
 * `leave_requests`, a table with the given permissions line; with `openForm`,
 * a form open to everyone also files its submissions into that table.
 */
const recordSuppressYaml = (options: {
  readonly permissions?: string
  readonly openForm?: boolean
  readonly events: string
}): string =>
  [
    'name: atelier-club',
    'auth: { strategies: [{ type: emailAndPassword }] }',
    'tables:',
    '  - id: 1',
    '    name: leave_requests',
    '    fields: [{ id: 1, name: email, type: email }]',
    ...(options.permissions === undefined ? [] : [`    permissions: ${options.permissions}`]),
    ...(options.openForm === true
      ? [
          'forms:',
          '  - id: 1',
          '    name: leave-our-list',
          '    title: Leave our list',
          '    submitTo: { table: leave_requests }',
          '    fields:',
          '      - { kind: table-field, column: email }',
        ]
      : []),
    'automations:',
    '  - name: leave-on-request',
    `    trigger: { type: record, table: leave_requests, events: ${options.events} }`,
    '    actions:',
    '      - name: recordLeave',
    '        type: email',
    '        operator: suppress',
    "        props: { address: '{{trigger.data.record.email}}', reason: unsubscribe, category: newsletter }",
  ].join('\n')

/**
 * An automation that hands an address, through `automation/call`, to a helper
 * holding the given list operator; by default a members' form starts it. With
 * `relay`, the caller calls a relay asynchronously, and the relay calls the
 * helper: the step sits two calls away from the starter.
 */
const calledHelperYaml = (
  operator: 'suppress' | 'unsuppress',
  options: { readonly relay?: boolean; readonly starter?: keyof typeof STARTERS } = {}
): string => {
  const starter = STARTERS[options.starter ?? 'form']
  const helper = operator === 'unsuppress' ? 'rejoin-helper' : 'leave-helper'
  const firstTarget = options.relay === true ? 'list-relay' : helper
  const step =
    operator === 'unsuppress'
      ? [
          '      - name: putBack',
          '        type: email',
          '        operator: unsuppress',
          "        props: { address: '{{trigger.input.email}}', category: newsletter }",
        ]
      : [
          '      - name: recordLeave',
          '        type: email',
          '        operator: suppress',
          "        props: { address: '{{trigger.input.email}}', reason: unsubscribe, category: newsletter }",
        ]
  return [
    'name: atelier-club',
    ...('preamble' in starter ? starter.preamble : []),
    'tables:',
    '  - { id: 1, name: members, fields: [{ id: 1, name: email, type: email }] }',
    'forms:',
    '  - id: 1',
    '    name: newsletter-preferences',
    '    title: Newsletter preferences',
    '    submitTo: { table: members }',
    '    fields:',
    '      - { kind: table-field, column: email }',
    'automations:',
    `  - name: ${starter.caller}`,
    starter.trigger,
    '    actions:',
    '      - name: handOver',
    '        type: automation',
    '        operator: call',
    '        props:',
    `          name: ${firstTarget}`,
    `          mode: ${options.relay === true ? 'async' : 'sync'}`,
    "          inputData: { email: '{{trigger.data.email}}' }",
    ...(options.relay === true
      ? [
          '  - name: list-relay',
          '    trigger: { type: automation-call }',
          '    actions:',
          '      - name: passOn',
          '        type: automation',
          '        operator: call',
          '        props:',
          `          name: ${helper}`,
          "          inputData: { email: '{{trigger.input.email}}' }",
        ]
      : []),
    `  - name: ${helper}`,
    '    trigger: { type: automation-call }',
    '    actions:',
    ...step,
  ].join('\n')
}

/** A config whose one `email/send` step carries the given extra prop lines. */
const emailStepYaml = (props: readonly string[]): string =>
  [
    'name: atelier-club',
    'automations:',
    '  - name: newsletter',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: mail',
    '        type: email',
    '        operator: send',
    '        props:',
    "          to: '{{trigger.data.email}}'",
    "          subject: 'October at the club'",
    "          body: '<p>Pottery evenings start on the 12th.</p>'",
    ...props,
  ].join('\n')

/** A config whose `email/suppress` step sits behind the given trigger lines. */
const suppressYaml = (trigger: readonly string[], extra: readonly string[] = []): string =>
  [
    'name: atelier-club',
    ...extra,
    'automations:',
    '  - name: provider-bounces',
    ...trigger,
    '    actions:',
    '      - name: recordBounce',
    '        type: email',
    '        operator: suppress',
    '        props:',
    "          address: '{{trigger.data.email}}'",
    '          reason: bounce',
  ].join('\n')

/** The trigger lines of a session webhook with the given `auth` value. */
const sessionTrigger = (auth: string): readonly string[] => [
  '    trigger:',
  '      type: webhook',
  '      method: POST',
  `      auth: ${auth}`,
]

/** A config whose list-changing step sits behind the given manual trigger line. */
const manualListYaml = (operator: 'suppress' | 'unsuppress', trigger: string): string =>
  (operator === 'suppress' ? suppressYaml : unsuppressYaml)(
    [trigger],
    ['auth: { strategies: [{ type: emailAndPassword }] }']
  )

/**
 * A members' form whose automation routes each submission through a branch:
 * a bounce-coded email is suppressed, any other is only acknowledged. The
 * `email/suppress` step sits inside the branch's first path, not at the top.
 */
const branchedFormSuppressYaml = (): string =>
  [
    'name: atelier-club',
    'tables:',
    '  - { id: 1, name: members, fields: [{ id: 1, name: email, type: email }] }',
    'forms:',
    '  - id: 1',
    '    name: leave-list',
    '    title: Leave the list',
    '    submitTo: { table: members }',
    '    fields:',
    '      - { kind: table-field, column: email }',
    'automations:',
    '  - name: provider-bounces',
    '    trigger: { type: form, form: leave-list }',
    '    actions:',
    '      - name: route',
    '        type: path',
    '        operator: branch',
    '        props:',
    '          paths:',
    '            - name: bounced',
    '              condition:',
    "                conditions: [{ field: '{{trigger.data.email}}', operator: contains, value: bounce }]",
    '              actions:',
    '                - name: recordBounce',
    '                  type: email',
    '                  operator: suppress',
    "                  props: { address: '{{trigger.data.email}}', reason: bounce }",
    '            - name: acknowledged',
    '              actions:',
    '                - name: acknowledge',
    '                  type: email',
    '                  operator: send',
    "                  props: { to: '{{trigger.data.email}}', subject: 'Noted', body: 'Thanks.' }",
  ].join('\n')

test.describe('US-AUTOMATIONS-ACTIONS-EMAIL-DELIVERABILITY: Email deliverability', () => {
  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-001: A send with a category carries a List-Unsubscribe link to the app unsubscribe address and the one-click List-Unsubscribe-Post header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A club whose newsletter is a bulk send in the `newsletter` category
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()

      // WHEN: The newsletter is sent to one member
      await sendNewsletter(request, { email: mailpit.email('lea'), name: 'Léa' })

      // THEN: The delivered message carries a List-Unsubscribe link pointing at
      // the app's own unsubscribe address, with a token…
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('lea'))
      const headers = await mailpitHeaders(email.ID)
      const link = new URL(unsubscribeUrlOf(headers))
      expect(link.pathname).toBe('/api/email/unsubscribe')
      expect(link.searchParams.get('token')?.length ?? 0).toBeGreaterThan(20)
      // …and the RFC 8058 one-click header
      expect(headers['list-unsubscribe-post']?.[0]).toBe('List-Unsubscribe=One-Click')
      // AND: the token names no address in clear text
      expect(link.toString()).not.toContain('lea')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-002: A send without a category carries no List-Unsubscribe header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same club, whose receipt is transactional (no category)
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()

      // WHEN: A receipt and, as the control, a newsletter are sent to the same member
      expect(
        (
          await request.post('/api/automations/receipt/webhook', {
            data: { email: mailpit.email('marc') },
          })
        ).status()
      ).toBe(200)
      await sendNewsletter(request, { email: mailpit.email('marc'), name: 'Marc' })

      // THEN: The newsletter carries the header (the control)…
      const newsletter = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('marc') && e.Subject.startsWith('October')
      )
      expect((await mailpitHeaders(newsletter.ID))['list-unsubscribe']).toBeDefined()
      // …and the receipt carries neither unsubscribe header
      const receipt = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('marc') && e.Subject === 'Your receipt'
      )
      const headers = await mailpitHeaders(receipt.ID)
      expect(headers['list-unsubscribe']).toBeUndefined()
      expect(headers['list-unsubscribe-post']).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-003: After a one-click POST to the unsubscribe link the next send of that category to that recipient is skipped and the run names the suppression',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who received the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      await sendNewsletter(request, { email: mailpit.email('ines'), name: 'Inès' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('ines'))
      const link = unsubscribeUrlOf(await mailpitHeaders(first.ID))

      // WHEN: Her mailbox provider posts the one-click unsubscribe (RFC 8058 body)
      const unsubscribed = await request.post(link, {
        form: { 'List-Unsubscribe': 'One-Click' },
      })
      expect(unsubscribed.status()).toBe(200)

      // AND: the newsletter is sent again, to her and to another member as the control
      const runId = await sendNewsletter(request, { email: mailpit.email('ines'), name: 'Inès' })
      await sendNewsletter(request, { email: mailpit.email('paul'), name: 'Paul' })

      // THEN: The control is delivered…
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('paul'))
      // …she received only the first message…
      const toInes = (await mailpit.getEmails()).filter(
        (e) => e.To[0]?.Address === mailpit.email('ines')
      )
      expect(toInes).toHaveLength(1)
      // …and the run recorded her send as skipped, naming the category
      const step = await stepOf(request, runId, 'mail')
      expect(step.status).toBe('skipped')
      expect(JSON.stringify(step)).toContain(
        'recipient is suppressed for category \\"newsletter\\"'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-004: A recipient who left one category still receives a send of another category',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who unsubscribed from the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      await sendNewsletter(request, { email: mailpit.email('chloe'), name: 'Chloé' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('chloe'))
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )

      // WHEN: A product update (another category) and a receipt (no category) are sent to her
      expect(
        (
          await request.post('/api/automations/product-updates/webhook', {
            data: { email: mailpit.email('chloe') },
          })
        ).status()
      ).toBe(200)
      expect(
        (
          await request.post('/api/automations/receipt/webhook', {
            data: { email: mailpit.email('chloe') },
          })
        ).status()
      ).toBe(200)

      // THEN: Both reach her
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('chloe') && e.Subject === 'New booking calendar'
      )
      await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('chloe') && e.Subject === 'Your receipt'
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-005: A POST with a forged or altered token answers 404 and changes nothing so the next send is still delivered',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who received the newsletter, and her real unsubscribe link
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      await sendNewsletter(request, { email: mailpit.email('hugo'), name: 'Hugo' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('hugo'))
      const real = new URL(unsubscribeUrlOf(await mailpitHeaders(first.ID)))
      const token = real.searchParams.get('token') ?? ''

      // WHEN: Someone posts a token altered by one character, and one made up
      const altered = new URL(real)
      altered.searchParams.set('token', `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)
      const madeUp = new URL(real)
      madeUp.searchParams.set('token', 'eyJhZGRyZXNzIjoiaHVnb0B0ZXN0LmxvY2FsIn0.forged')

      // THEN: Both answer 404, saying nothing about the recipient
      for (const url of [altered, madeUp]) {
        const response = await request.post(url.toString())
        expect(response.status()).toBe(404)
        expect(await response.text()).not.toContain(mailpit.email('hugo'))
      }

      // AND: the next newsletter still reaches him
      await sendNewsletter(request, { email: mailpit.email('hugo'), name: 'Hugo' })
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('hugo'))
              .length
        )
        .toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-006: A GET on the unsubscribe link shows a confirmation page and unsubscribes nobody until its button posts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who received the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      await sendNewsletter(request, { email: mailpit.email('sarah'), name: 'Sarah' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('sarah'))
      const link = unsubscribeUrlOf(await mailpitHeaders(first.ID))

      // WHEN: A mail scanner follows the link with a GET
      const scanned = await request.get(link)

      // THEN: It answers a page, and the next newsletter is still delivered
      expect(scanned.status()).toBe(200)
      await sendNewsletter(request, { email: mailpit.email('sarah'), name: 'Sarah' })
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === mailpit.email('sarah'))
              .length
        )
        .toBe(2)

      // WHEN: She opens the link herself and presses the confirmation button
      await page.goto(link)
      await page.getByRole('button', { name: /unsubscribe/i }).click()
      await expect(page.getByText(/unsubscribed/i)).toBeVisible()

      // THEN: The next newsletter to her is skipped
      const runId = await sendNewsletter(request, { email: mailpit.email('sarah'), name: 'Sarah' })
      expect((await stepOf(request, runId, 'mail')).status).toBe('skipped')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-007: Accepted extra headers reach the delivered message with their values filled from the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A newsletter that adds a campaign header filled from the run and a list id
      await startServerWithSchema(
        clubApp({
          headers: {
            'X-Campaign': 'october-{{trigger.data.name}}',
            'List-Id': 'Atelier club news <news.atelier-club.example>',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: It is sent to one member
      await sendNewsletter(request, { email: mailpit.email('nora'), name: 'Nora' })

      // THEN: Both headers reach the message, the template filled
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('nora'))
      const headers = await mailpitHeaders(email.ID)
      expect(headers['x-campaign']?.[0]).toBe('october-Nora')
      expect(headers['list-id']?.[0]).toBe('Atelier club news <news.atelier-club.example>')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-008: Validate refuses a header the action owns or does not allow a category beside cc and a List-Unsubscribe header beside a category naming the header or the rule',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Four configs whose one email step breaks one rule, and a correct one
      const cases = [
        { props: ['          headers: { To: someone@example.com }'], says: 'use `to` instead' },
        {
          props: ['          headers: { Content-Type: text/plain }'],
          says: 'header "Content-Type" is not allowed',
        },
        {
          props: ['          category: newsletter', '          cc: board@atelier-club.example'],
          says: 'remove `cc` and `bcc`',
        },
        {
          props: [
            '          category: newsletter',
            "          headers: { List-Unsubscribe: '<mailto:leave@atelier-club.example>' }",
          ],
          says: 'header "List-Unsubscribe" is written by the engine',
        },
      ]
      const files = await Promise.all(
        cases.map(async (c) => createTempConfigFile(emailStepYaml(c.props), 'yaml'))
      )
      const correct = await createTempConfigFile(
        emailStepYaml([
          '          category: newsletter',
          '          headers: { X-Campaign: october }',
        ]),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        // THEN: Each broken one is refused, naming the header or the rule…
        for (const [index, file] of files.entries()) {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain(cases[index]!.says)
        }
        // …and the correct one validates (the control)
        expect((await captureCliCommand('validate', [correct])).exitCode).toBe(0)
      } finally {
        for (const file of [...files, correct]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-009: A header value from run data containing a line break fails the step naming the header and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A newsletter whose X-Campaign header is filled from the request
      await startServerWithSchema(clubApp({ headers: { 'X-Campaign': '{{trigger.data.name}}' } }))
      await createAuthenticatedAdmin()

      // WHEN: A request smuggles a Bcc line into the header value, then a
      // well-formed request follows as the control
      const response = await request.post('/api/automations/newsletter/webhook', {
        data: { email: mailpit.email('target'), name: `Eve\r\nBcc: ${mailpit.email('stranger')}` },
      })
      const runId = (await response.json()).id as string
      await sendNewsletter(request, { email: mailpit.email('control'), name: 'Control' })

      // THEN: The control is delivered…
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('control'))
      // …the smuggled message reached nobody…
      const reached = (await mailpit.getEmails()).flatMap((e) =>
        [...e.To, ...(e.Cc ?? []), ...(e.Bcc ?? [])].map((a) => a.Address)
      )
      expect(reached).not.toContain(mailpit.email('target'))
      expect(reached).not.toContain(mailpit.email('stranger'))
      // …and its step failed naming the header
      const step = await stepOf(request, runId, 'mail')
      expect(step.status).toBe('failed')
      expect(JSON.stringify(step)).toContain('X-Campaign')
    }
  )

  test(
    "APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-010: The data export lists the categories the caller's address left and erasing the account deletes them so a later send of that category is delivered",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: A member with an account who unsubscribed from the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin({
        email: 'admin@atelier-club.example',
        password: 'AdminPass123!',
      })
      const member = mailpit.email('camille')
      const { user } = await signUp({ email: member, password: 'CamillePass123!', name: 'Camille' })
      await sendNewsletter(request, { email: member, name: 'Camille' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === member)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )

      // WHEN: She downloads her data
      await signIn({ email: member, password: 'CamillePass123!' })
      const exported = await (await page.request.get('/api/account/export')).json()

      // THEN: The export lists the category she left, and why
      expect(exported.emailSuppressions).toEqual([
        expect.objectContaining({ category: 'newsletter', reason: 'unsubscribe' }),
      ])

      // WHEN: She deletes her account and the erasure runs
      expect(
        (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [user.id]
      )
      expect(
        (
          await page.request.post('/api/account/purge-due', {
            headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
          })
        ).status()
      ).toBe(200)

      // THEN: Nothing of her suppression remains, so a later newsletter to the
      // address is delivered again
      await signIn({ email: 'admin@atelier-club.example', password: 'AdminPass123!' })
      await sendNewsletter(request, { email: member, name: 'Camille' })
      await expect
        .poll(
          async () => (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === member).length
        )
        .toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-011: A bounce recorded by email/suppress from a signed webhook makes the next send of any category to that address skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A club whose mail provider reports bounces to a signed webhook
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const bounced = mailpit.email('old-address')

      // WHEN: The provider reports a hard bounce for an address, signed
      const report = await reportBounce(request, { email: bounced })
      expect(report.status()).toBe(200)

      // AND: the newsletter and a product update are sent to it, then a
      // newsletter to another member as the control
      const newsletterRun = await sendNewsletter(request, { email: bounced, name: 'Old' })
      const updateResponse = await request.post('/api/automations/product-updates/webhook', {
        data: { email: bounced },
      })
      const updateRun = (await updateResponse.json()).id as string
      await sendNewsletter(request, { email: mailpit.email('julie'), name: 'Julie' })

      // THEN: The control is delivered, the bounced address received nothing,
      // and both bulk steps were skipped
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('julie'))
      expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === bounced)).toBe(false)
      expect((await stepOf(request, newsletterRun, 'mail')).status).toBe('skipped')
      expect((await stepOf(request, updateRun, 'mail')).status).toBe('skipped')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-012: Validate refuses email/suppress in an automation started by a webhook without auth or by a form naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: The suppress step behind an unsigned webhook, behind a form, and
      // behind a signed webhook (the control)
      const unsigned = await createTempConfigFile(
        suppressYaml(['    trigger: { type: webhook, method: POST }']),
        'yaml'
      )
      const fromForm = await createTempConfigFile(
        suppressYaml(
          ['    trigger: { type: form, form: leave-list }'],
          [
            'tables:',
            '  - { id: 1, name: members, fields: [{ id: 1, name: email, type: email }] }',
            'forms:',
            '  - id: 1',
            '    name: leave-list',
            '    title: Leave the list',
            '    submitTo: { table: members }',
            '    fields:',
            '      - { kind: table-field, column: email }',
          ]
        ),
        'yaml'
      )
      const signed = await createTempConfigFile(
        suppressYaml([
          '    trigger:',
          '      type: webhook',
          '      method: POST',
          "      auth: { type: hmac, secret: whsec-a, header: X-Mail-Signature, prefix: 'sha256=' }",
        ]),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        // THEN: The unsigned webhook and the form are refused, naming the step…
        for (const file of [unsigned, fromForm]) {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('recordBounce')
          expect(`${result.stdout}\n${result.stderr}`).toContain('email/suppress')
        }
        // …and the signed webhook validates (the control)
        expect((await captureCliCommand('validate', [signed])).exitCode).toBe(0)
      } finally {
        for (const file of [unsigned, fromForm, signed]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-013: With trackOpens the message carries one pixel of the app and loading it twice counts one open in email/stats',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A newsletter with open tracking on
      await startServerWithSchema(clubApp({ trackOpens: true }))
      await createAuthenticatedAdmin()

      // WHEN: It is sent to two members
      await sendNewsletter(request, { email: mailpit.email('anna'), name: 'Anna' })
      await sendNewsletter(request, { email: mailpit.email('theo'), name: 'Théo' })

      // THEN: Anna's message carries exactly one image pointing at the app's open address
      const summary = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('anna'))
      const html = (await fullMessage(mailpit, summary)).HTML
      const pixels = [...html.matchAll(/<img[^>]+src="([^"]*\/api\/email\/open\/[^"]+)"/g)]
      expect(pixels).toHaveLength(1)
      const pixel = pixels[0]![1]!

      // WHEN: Her mail client loads the image twice
      for (const attempt of [1, 2]) {
        const loaded = await request.get(pixel)
        expect(loaded.status(), `load ${attempt}`).toBe(200)
        expect(loaded.headers()['content-type']).toBe('image/gif')
        expect(loaded.headers()['cache-control']).toContain('no-store')
      }

      // THEN: The campaign counts two messages sent and one opened
      expect(await campaignCounts(request, 'october-newsletter')).toEqual(
        expect.objectContaining({ sent: 2, opened: 1 })
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-014: Without trackOpens the delivered message carries no image pointing at the app',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The newsletter with open tracking left at its default
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()

      // WHEN: It is sent to one member
      await sendNewsletter(request, { email: mailpit.email('rose'), name: 'Rose' })

      // THEN: The message has its content and no image at all pointing at the app
      const summary = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('rose'))
      const html = (await fullMessage(mailpit, summary)).HTML
      expect(html).toContain('Pottery evenings start on the 12th.')
      expect(html).not.toContain('/api/email/open/')
      expect(html).not.toMatch(/<img/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-015: The open address with an unknown token answers the same transparent image and counts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: One tracked newsletter sent, and its real pixel
      await startServerWithSchema(clubApp({ trackOpens: true }))
      await createAuthenticatedAdmin()
      await sendNewsletter(request, { email: mailpit.email('yann'), name: 'Yann' })
      const summary = await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('yann'))
      const real = /src="([^"]*\/api\/email\/open\/[^"]+)"/.exec(
        (await fullMessage(mailpit, summary)).HTML
      )![1]!

      // WHEN: Someone loads the open address with a made-up token
      const forged = await request.get(real.replace(/\/open\/[^/?"]+/, '/open/not-a-real-token'))

      // THEN: It answers a transparent GIF…
      expect(forged.status()).toBe(200)
      expect(forged.headers()['content-type']).toBe('image/gif')
      // …and the campaign counts no open
      const countOpens = async () => campaignCounts(request, 'october-newsletter')
      expect(await countOpens()).toEqual(expect.objectContaining({ sent: 1, opened: 0 }))

      // WHEN: The real pixel is loaded (the positive control)
      const genuine = await request.get(real)

      // THEN: It answers the very same image, and this one counts
      expect((await forged.body()).equals(await genuine.body())).toBe(true)
      expect(await countOpens()).toEqual(expect.objectContaining({ sent: 1, opened: 1 }))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-016: email/stats counts the sent messages of a campaign a bounce linked by its Message-ID and an unsubscribe and leaves a skipped recipient out of sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The October newsletter sent to three members
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const members = ['alix', 'basile', 'cyril'].map((name) => ({
        email: mailpit.email(name),
        name,
      }))
      const runs: string[] = []
      for (const member of members) runs.push(await sendNewsletter(request, member))

      // WHEN: Alix unsubscribes in one click…
      const toAlix = await mailpit.waitForEmail((e) => e.To[0]?.Address === members[0]!.email)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(toAlix.ID)))).status()).toBe(
        200
      )
      // …the provider reports that the message to Basile bounced, naming its
      // Message-ID (the step's output)…
      const basileStep = await stepOf(request, runs[1]!, 'mail')
      const messageId = (basileStep['output'] as { readonly messageId: string }).messageId
      expect((await reportBounce(request, { email: members[1]!.email, messageId })).status()).toBe(
        200
      )
      // …and the newsletter is sent to Alix again, who is now skipped
      const skippedRun = await sendNewsletter(request, members[0]!)
      expect((await stepOf(request, skippedRun, 'mail')).status).toBe('skipped')

      // THEN: The campaign counts three sent, one bounce, one unsubscribe, no
      // complaint and no open — the skipped send is not a fourth
      expect(await campaignCounts(request, 'october-newsletter')).toEqual({
        sent: 3,
        opened: 0,
        bounced: 1,
        complained: 0,
        unsubscribed: 1,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-017: Validate refuses email/suppress behind a session webhook unless its requiredRole is admin-equivalent naming the step and requiredRole',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An app with sign-in, whose suppress step sits behind a session
      // webhook with no requiredRole, one requiring the role every sign-up
      // receives, and one requiring admin (the control)
      const withAuth = ['auth: { strategies: [{ type: emailAndPassword }] }']
      const anyMember = await createTempConfigFile(
        suppressYaml(sessionTrigger('{ type: session }'), withAuth),
        'yaml'
      )
      const memberRole = await createTempConfigFile(
        suppressYaml(sessionTrigger('{ type: session, requiredRole: member }'), withAuth),
        'yaml'
      )
      const adminRole = await createTempConfigFile(
        suppressYaml(sessionTrigger('{ type: session, requiredRole: admin }'), withAuth),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        // THEN: The two a signed-in member could call are refused, naming the
        // step, the action and requiredRole…
        for (const file of [anyMember, memberRole]) {
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode).not.toBe(0)
          expect(output).toContain('recordBounce')
          expect(output).toContain('email/suppress')
          expect(output).toContain('requiredRole')
        }
        // …and the one only an admin can call validates (the control)
        expect((await captureCliCommand('validate', [adminRole])).exitCode).toBe(0)
      } finally {
        for (const file of [anyMember, memberRole, adminRole]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-018: A bulk send whose recipient is written with a display name is skipped when the bare address is suppressed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The club, and a provider's signed report that Ann's bare
      // address bounced
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const ann = mailpit.email('ann')
      expect((await reportBounce(request, { email: ann })).status()).toBe(200)

      // WHEN: The newsletter is sent to "Ann <address>", and to Bruno written
      // the same way (the control)
      const toAnn = await sendNewsletter(request, { email: `Ann <${ann}>`, name: 'Ann' })
      await sendNewsletter(request, { email: `Bruno <${mailpit.email('bruno')}>`, name: 'Bruno' })

      // THEN: Bruno receives it at his bare address…
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('bruno'))
      // …and the send to Ann is skipped as suppressed, and nothing reached her
      const step = await stepOf(request, toAnn, 'mail')
      expect(step.status).toBe('skipped')
      expect(JSON.stringify(step)).toContain('recipient is suppressed')
      expect((await mailpit.getEmails()).map((e) => e.To[0]?.Address)).not.toContain(ann)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-019: A bulk send whose to is a list of addresses written in the config fails the step and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A newsletter, a bulk send of the newsletter category, whose to
      // is written in the config as two addresses (validate accepts the text)
      const chloe = mailpit.email('chloe')
      const denis = mailpit.email('denis')
      await startServerWithSchema(clubApp({ to: `${chloe}, ${denis}` }))
      await createAuthenticatedAdmin()

      // WHEN: The newsletter runs, then a receipt is sent as the control
      const listResponse = await request.post('/api/automations/newsletter/webhook', {
        data: { name: 'All' },
      })
      const listRun = (await listResponse.json()).id as string
      await request.post('/api/automations/receipt/webhook', {
        data: { email: mailpit.email('elise') },
      })

      // THEN: The receipt is delivered…
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('elise'))
      // …the newsletter reached neither address…
      const reached = (await mailpit.getEmails()).flatMap((e) => e.To.map((a) => a.Address))
      expect(reached).not.toContain(chloe)
      expect(reached).not.toContain(denis)
      // …and its step failed saying a bulk send goes to exactly one address
      const step = await stepOf(request, listRun, 'mail')
      expect(step.status).toBe('failed')
      expect(JSON.stringify(step)).toContain('with `category` sends to exactly one address')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-020: A code step calling actions.email.send with a header name validate refuses fails and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A code step that sends a digest with one header the request names
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const fanny = mailpit.email('fanny')
      const stranger = mailpit.email('code-stranger')

      // WHEN: The code step is asked to add a Bcc header, which config
      // validation would refuse
      const refused = await request.post('/api/automations/digest-from-code/webhook', {
        data: { email: fanny, header: 'Bcc', value: stranger },
      })
      const refusedRunId = (await refused.json()).id as string
      // …then to add an X- header, which is allowed (the control)
      await request.post('/api/automations/digest-from-code/webhook', {
        data: { email: mailpit.email('gael'), header: 'X-Digest', value: 'week-43' },
      })

      // THEN: The control is delivered with its header…
      const delivered = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('gael')
      )
      expect((await mailpitHeaders(delivered.ID))['x-digest']?.[0]).toBe('week-43')
      // …the refused send reached nobody…
      const reached = (await mailpit.getEmails()).flatMap((e) =>
        [...e.To, ...(e.Cc ?? []), ...(e.Bcc ?? [])].map((a) => a.Address)
      )
      expect(reached).not.toContain(fanny)
      expect(reached).not.toContain(stranger)
      // …and the code step failed naming the header
      const step = await stepOf(request, refusedRunId, 'compose')
      expect(step.status).toBe('failed')
      expect(JSON.stringify(step)).toContain('Bcc')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-021: Validate refuses email/suppress inside a branch path of an automation started by a form naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A form automation whose suppress step is nested in a path of a
      // branch step rather than written at the top level
      const branched = await createTempConfigFile(branchedFormSuppressYaml(), 'yaml')

      try {
        // WHEN: It is validated
        const result = await captureCliCommand('validate', [branched])
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: It is refused exactly as a top-level suppress behind a form is,
        // naming the nested step, the action and the form-trigger rule
        expect(result.exitCode).not.toBe(0)
        expect(output).toContain('recordBounce')
        expect(output).toContain('email/suppress')
        expect(output).toContain('cannot run behind a form trigger')
      } finally {
        await cleanupTempConfigFile(branched)
      }
    }
  )

  // `email/unsuppress` takes an address off the suppression list, so a member who left a list by
  // mistake can be mailed it again.
  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-022: An email/unsuppress step an admin starts puts back an address that left a category so the next send of that category is delivered and email/stats counts it as sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who received the October newsletter, then left it in one click
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const nora = mailpit.email('nora')
      await sendNewsletter(request, { email: nora, name: 'Nora' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === nora)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )
      // (control: while she is suppressed the newsletter skips her)
      const skippedRun = await sendNewsletter(request, { email: nora, name: 'Nora' })
      expect((await stepOf(request, skippedRun, 'mail')).status).toBe('skipped')

      // WHEN: She writes to ask for it back, and an admin runs the automation
      // that puts her back on the newsletter
      const { step } = await runByHand(request, 'put-back-on-newsletter', 'putBack', nora)

      // THEN: The step succeeded and says one entry was lifted for the newsletter
      expect(step.status).toBe('completed')
      expect(step['output']).toMatchObject({ lifted: 1, category: 'newsletter' })

      // AND: the next newsletter reaches her
      const resentRun = await sendNewsletter(request, { email: nora, name: 'Nora' })
      expect((await stepOf(request, resentRun, 'mail')).status).toBe('completed')
      await expect.poll(async () => receivedBy(mailpit, nora)).toBe(2)

      // AND: the campaign counts both messages she received as sent, and not the skipped one
      expect(await campaignCounts(request, 'october-newsletter')).toMatchObject({ sent: 2 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-023: Without force email/unsuppress refuses to lift a bounce entry so the step fails naming the reason the entry stays and the next send is still skipped while with force it is lifted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An address the mail provider reported as a hard bounce
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const moved = mailpit.email('moved-away')
      expect((await reportBounce(request, { email: moved })).status()).toBe(200)

      // WHEN: An admin lifts every entry of that address without force
      const refused = await runByHand(request, 'lift-every-entry', 'liftAll', moved)

      // THEN: The step failed, naming the bounce
      expect(refused.step.status).toBe('failed')
      expect(JSON.stringify(refused.step)).toContain('bounce')

      // AND: the entry stays: the newsletter still skips the address
      const stillSkipped = await sendNewsletter(request, { email: moved, name: 'Moved' })
      expect((await stepOf(request, stillSkipped, 'mail')).status).toBe('skipped')

      // WHEN: The admin, having checked the address works again, lifts it with force
      const forced = await runByHand(request, 'lift-every-entry-forced', 'liftAll', moved)

      // THEN: It is lifted and the next newsletter reaches the address
      expect(forced.step.status).toBe('completed')
      expect(forced.step['output']).toMatchObject({ lifted: 1, category: null })
      const delivered = await sendNewsletter(request, { email: moved, name: 'Moved' })
      expect((await stepOf(request, delivered, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === moved)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-024: Validate refuses email/unsuppress in an automation started by a webhook without auth or by a form naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: The unsuppress step behind an unsigned webhook, behind a form,
      // and behind a manual trigger only an admin may start (the control)
      const unsigned = await createTempConfigFile(
        unsuppressYaml(['    trigger: { type: webhook, method: POST }']),
        'yaml'
      )
      const fromForm = await createTempConfigFile(
        unsuppressYaml(
          ['    trigger: { type: form, form: rejoin-list }'],
          [
            'tables:',
            '  - { id: 1, name: members, fields: [{ id: 1, name: email, type: email }] }',
            'forms:',
            '  - id: 1',
            '    name: rejoin-list',
            '    title: Join the newsletter again',
            '    submitTo: { table: members }',
            '    fields:',
            '      - { kind: table-field, column: email }',
          ]
        ),
        'yaml'
      )
      const byAdmin = await createTempConfigFile(
        unsuppressYaml(
          ['    trigger: { type: manual, requiredRole: admin }'],
          ['auth: { strategies: [{ type: emailAndPassword }] }']
        ),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        // THEN: The unsigned webhook and the form are refused, naming the step
        // and the action: a stranger must not put someone back on a list…
        for (const file of [unsigned, fromForm]) {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('putBack')
          expect(`${result.stdout}\n${result.stderr}`).toContain('email/unsuppress')
        }
        // …and the admin's manual trigger validates (the control)
        expect((await captureCliCommand('validate', [byAdmin])).exitCode).toBe(0)
      } finally {
        for (const file of [unsigned, fromForm, byAdmin]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-025: Each lift by email/unsuppress writes an audit-log entry naming the automation its run and the category and never the address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A member who left the newsletter in one click
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin()
      const oscar = mailpit.email('oscar')
      await sendNewsletter(request, { email: oscar, name: 'Oscar' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === oscar)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )

      // WHEN: An admin's automation puts him back on the newsletter
      const { runId, step } = await runByHand(request, 'put-back-on-newsletter', 'putBack', oscar)
      expect(step.status).toBe('completed')

      // THEN: The audit log holds one lift, made by that automation in that run,
      // for the newsletter
      const lifts = await auditEntries(request, 'email.suppression.lifted')
      expect(lifts).toHaveLength(1)
      expect(lifts[0]!.actor.type).toBe('automation')
      expect(lifts[0]!.resource.type).toBe('email.suppression')
      expect(lifts[0]!.metadata).toMatchObject({
        automation: 'put-back-on-newsletter',
        runId,
        category: 'newsletter',
        lifted: 1,
      })

      // AND: the entry never names the address, which an erasure could not reach there
      expect(JSON.stringify(lifts).toLowerCase()).not.toContain(oscar.toLowerCase())
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-026: DELETE /api/admin/email/suppressions lets an admin put an address back on a category and the audit log names the admin and the category never the address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: A member who left the newsletter in one click, and the club's admin signed in
      await startServerWithSchema(clubApp(), { adminBootstrap: CLUB_ADMIN })
      await signIn({ email: CLUB_ADMIN.email, password: CLUB_ADMIN.password })
      const pia = mailpit.email('pia')
      await sendNewsletter(request, { email: pia, name: 'Pia' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === pia)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )

      // WHEN: The admin takes her newsletter entry off the list, the address in the body
      const lifted = await request.delete('/api/admin/email/suppressions', {
        data: { address: pia.toUpperCase(), category: 'newsletter' },
      })

      // THEN: The route answers how many entries went, for which category
      expect(lifted.status()).toBe(200)
      expect(await lifted.json()).toEqual({ lifted: 1, category: 'newsletter' })

      // AND: the next newsletter reaches her
      const resentRun = await sendNewsletter(request, { email: pia, name: 'Pia' })
      expect((await stepOf(request, resentRun, 'mail')).status).toBe('completed')
      await expect.poll(async () => receivedBy(mailpit, pia)).toBe(2)

      // AND: the audit log names the admin who lifted it and the category, never her address
      const lifts = await auditEntries(request, 'email.suppression.lifted')
      expect(lifts).toHaveLength(1)
      expect(lifts[0]!.actor.type).toBe('user')
      expect(lifts[0]!.actor.id).toEqual(expect.any(String))
      expect(lifts[0]!.metadata).toMatchObject({ category: 'newsletter', lifted: 1 })
      expect(JSON.stringify(lifts).toLowerCase()).not.toContain(pia.toLowerCase())
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-027: The suppression route answers a member and a caller with no session the 404 an unknown route gets and lifts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, mailpit }) => {
      // GIVEN: A member who left the newsletter in one click
      await startServerWithSchema(clubApp(), { adminBootstrap: CLUB_ADMIN })
      const quinn = mailpit.email('quinn')
      await sendNewsletter(request, { email: quinn, name: 'Quinn' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === quinn)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )
      const body = { address: quinn, category: 'newsletter' }

      // WHEN: A caller with no session, then a signed-in member, try to put her back
      const anonymous = await request.delete('/api/admin/email/suppressions', { data: body })
      await createAuthenticatedUser({
        email: 'rafael@atelier-club.example',
        password: 'MemberPass2026!',
        name: 'Rafael',
      })
      const member = await request.delete('/api/admin/email/suppressions', { data: body })

      // THEN: Both get the 404 an unknown route gets, never 401 or 403
      const unknown = await request.delete('/api/admin/email/no-such-route', { data: body })
      expect(unknown.status()).toBe(404)
      expect(anonymous.status()).toBe(404)
      expect(member.status()).toBe(404)

      // AND: nothing was lifted: the newsletter still reaches the control and skips her
      await sendNewsletter(request, { email: mailpit.email('sven'), name: 'Sven' })
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('sven'))
      expect(await receivedBy(mailpit, quinn)).toBe(1)

      // AND (control): the same request from the admin lifts her entry
      await signIn({ email: CLUB_ADMIN.email, password: CLUB_ADMIN.password })
      const byAdmin = await request.delete('/api/admin/email/suppressions', { data: body })
      expect(byAdmin.status()).toBe(200)
      expect(await byAdmin.json()).toEqual({ lifted: 1, category: 'newsletter' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-028: The suppression route refuses a complaint entry without force with 409 naming the reason keeps it and lifts it with force',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: An address the mail provider reported for a spam complaint, and the admin signed in
      await startServerWithSchema(clubApp(), { adminBootstrap: CLUB_ADMIN })
      await signIn({ email: CLUB_ADMIN.email, password: CLUB_ADMIN.password })
      const tess = mailpit.email('tess')
      expect((await reportComplaint(request, tess)).status()).toBe(200)

      // WHEN: The admin lifts her entries without force
      const refused = await request.delete('/api/admin/email/suppressions', {
        data: { address: tess },
      })

      // THEN: 409, naming the complaint
      expect(refused.status()).toBe(409)
      expect(JSON.stringify(await refused.json())).toContain('complaint')

      // AND: the entry stays: the newsletter still skips her
      const stillSkipped = await sendNewsletter(request, { email: tess, name: 'Tess' })
      expect((await stepOf(request, stillSkipped, 'mail')).status).toBe('skipped')

      // WHEN: The admin lifts it with force
      const forced = await request.delete('/api/admin/email/suppressions', {
        data: { address: tess, force: true },
      })

      // THEN: It is lifted, and the next newsletter reaches her
      expect(forced.status()).toBe(200)
      expect(await forced.json()).toEqual({ lifted: 1, category: null })
      const delivered = await sendNewsletter(request, { email: tess, name: 'Tess' })
      expect((await stepOf(request, delivered, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === tess)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-029: Validate refuses an automation a form submission starts that reaches email/unsuppress through automation/call and an admin manual automation calling the same helper lifts the entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A preferences form whose submission is handed to a helper that
      // lifts the newsletter entry, once directly and once through an
      // asynchronous relay, so the step sits one or two calls away from the form
      const direct = await createTempConfigFile(calledHelperYaml('unsuppress'), 'yaml')
      const relayed = await createTempConfigFile(
        calledHelperYaml('unsuppress', { relay: true }),
        'yaml'
      )

      try {
        // WHEN: Each is validated
        // THEN: Both are refused, naming the form's automation, the helper's
        // step and the action: a visitor must not put back on a list someone
        // who left it, however many calls stand between the form and the step
        for (const file of [direct, relayed]) {
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode).not.toBe(0)
          expect(output).toContain('preferences-form')
          expect(output).toContain('putBack')
          expect(output).toContain('email/unsuppress')
        }
      } finally {
        for (const file of [direct, relayed]) await cleanupTempConfigFile(file)
      }

      // GIVEN: The club, whose admin-only manual automation hands a member to
      // the same kind of helper, and a member who left the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      const olga = mailpit.email('olga')
      await sendNewsletter(request, { email: olga, name: 'Olga' })
      const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === olga)
      expect((await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()).toBe(
        200
      )

      // WHEN: The admin runs it, at her written request
      const { step } = await runByHand(request, 'put-back-through-helper', 'handOver', olga)

      // THEN: The call completes (the chain was started by an admin), and the
      // next newsletter reaches her
      expect(step.status).toBe('completed')
      const resent = await sendNewsletter(request, { email: olga, name: 'Olga' })
      expect((await stepOf(request, resent, 'mail')).status).toBe('completed')
      await expect.poll(async () => receivedBy(mailpit, olga)).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-030: Validate refuses an automation a form submission or a webhook without auth starts that reaches email/suppress through automation/call naming the caller the step and the action',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A helper that takes an address off the newsletter, handed the
      // address by a members' form or by a webhook without auth, once directly
      // and once two calls away through an asynchronous relay
      const cases = [
        { starter: 'form', caller: 'preferences-form', relay: false },
        { starter: 'form', caller: 'preferences-form', relay: true },
        { starter: 'unsigned-webhook', caller: 'leave-webhook', relay: false },
        { starter: 'unsigned-webhook', caller: 'leave-webhook', relay: true },
      ] as const
      const files = await Promise.all(
        cases.map((c) =>
          createTempConfigFile(
            calledHelperYaml('suppress', { starter: c.starter, relay: c.relay }),
            'yaml'
          )
        )
      )

      try {
        for (const [index, file] of files.entries()) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It is refused: a stranger must not stop the app mailing
          // someone, however many calls stand between the starter and the step…
          expect(result.exitCode, output).not.toBe(0)
          // …and the message names the starting automation, the step and the action
          expect(output).toContain(cases[index]!.caller)
          expect(output).toContain('recordLeave')
          expect(output).toContain('email/suppress')
          // …and announces no later release: the path is refused
          expect(output).not.toContain('0.49.0')
        }
      } finally {
        for (const file of files) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-031: An email/suppress step a code step reaches through a call in an automation a webhook without auth starts is refused when it runs and suppresses nobody',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The club, whose open "leave a list" webhook hands the address to
      // the helper from a code step (validate reads no code, so only the run can
      // judge the call), and a member who still receives the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      const uma = mailpit.email('uma')

      // WHEN: A stranger posts her address to the open webhook
      const response = await request.post('/api/automations/leave-any-list/webhook', {
        data: { email: uma },
      })
      expect(response.status()).toBe(200)
      const runId = (await response.json()).id as string

      // THEN: The code step ran to its end (it reads any refusal itself)…
      expect((await stepOf(request, runId, 'handOver')).status).toBe('completed')

      // …and she was not taken off the list: the helper's step is judged on
      // the webhook that started the chain, so the next newsletter reaches her
      const next = await sendNewsletter(request, { email: uma, name: 'Uma' })
      expect((await stepOf(request, next, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === uma)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-032: A signed webhook or a schedule may still reach email/suppress through automation/call and the signed relay suppresses the address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same helper, handed the address by the provider's signed
      // webhook and by a nightly schedule, directly and through a relay
      const cases = [
        { starter: 'signed-webhook', relay: false },
        { starter: 'signed-webhook', relay: true },
        { starter: 'cron', relay: false },
      ] as const
      const files = await Promise.all(
        cases.map((c) =>
          createTempConfigFile(
            calledHelperYaml('suppress', { starter: c.starter, relay: c.relay }),
            'yaml'
          )
        )
      )

      try {
        for (const file of files) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It validates, with no word about email/suppress: the gate
          // judges who started the chain, not that a call stands in between
          expect(result.exitCode, output).toBe(0)
          expect(output).not.toContain('email/suppress')
        }
      } finally {
        for (const file of files) await cleanupTempConfigFile(file)
      }

      // GIVEN: The club, whose mail provider relays unsubscribe reports through
      // a signed webhook to the shared helper
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      const vera = mailpit.email('vera')

      // WHEN: The provider reports that she unsubscribed
      const runId = await reportUnsubscribe(request, vera)

      // THEN: The call completes, and the next newsletter skips her
      expect((await stepOf(request, runId, 'handOver')).status).toBe('completed')
      const next = await sendNewsletter(request, { email: vera, name: 'Vera' })
      expect((await stepOf(request, next, 'mail')).status).toBe('skipped')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-033: Validate refuses email/suppress and email/unsuppress behind a manual trigger whose requiredRole is not an admin role, directly or through automation/call, naming the step and requiredRole',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Steps that change who the app mails, started by hand by any
      // member: directly, for each of the two actions, and through a call to
      // a helper
      const refused = [
        {
          yaml: manualListYaml('suppress', '    trigger: { type: manual, requiredRole: member }'),
          names: ['provider-bounces', 'recordBounce', 'email/suppress'],
        },
        {
          yaml: manualListYaml('unsuppress', '    trigger: { type: manual, requiredRole: member }'),
          names: ['put-back-on-newsletter', 'putBack', 'email/unsuppress'],
        },
        {
          yaml: calledHelperYaml('suppress', { starter: 'member-manual' }),
          names: ['member-cleanup', 'recordLeave', 'email/suppress'],
        },
      ]
      // …and the same steps started by hand by an admin, named or by default
      // (the controls)
      const accepted = [
        manualListYaml('suppress', '    trigger: { type: manual, requiredRole: admin }'),
        manualListYaml('suppress', '    trigger: { type: manual }'),
        manualListYaml('unsuppress', '    trigger: { type: manual, requiredRole: admin }'),
      ]
      const refusedFiles = await Promise.all(
        refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
      )
      const acceptedFiles = await Promise.all(
        accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
      )

      try {
        for (const [index, file] of refusedFiles.entries()) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It is refused, naming the automation, the step, the action
          // and the key to change: a member must not change who the app mails
          expect(result.exitCode, output).not.toBe(0)
          for (const name of refused[index]!.names) expect(output).toContain(name)
          expect(output).toContain('requiredRole')
        }
        for (const file of acceptedFiles) {
          // WHEN: A start only an admin can make is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It validates
          expect(result.exitCode, output).toBe(0)
        }
      } finally {
        for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-034: Validate refuses email/suppress started by the creation of a record in a table a visitor can add rows to, through the records API or an open form, naming the table',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A suppress step started each time a leave request is filed,
      // where anyone may file one without signing in: through the records API
      // (create open to everyone, alone or beside updates) or through a form
      // open to everyone
      const refused = [
        recordSuppressYaml({ permissions: '{ create: all }', events: '[create]' }),
        recordSuppressYaml({ openForm: true, events: '[create]' }),
        recordSuppressYaml({ permissions: '{ create: all }', events: '[create, update]' }),
      ]
      // …and the controls: a table only admins add rows to, and a trigger on
      // updates alone, which a visitor never makes
      const accepted = [
        recordSuppressYaml({ permissions: '{ create: [admin] }', events: '[create]' }),
        recordSuppressYaml({ permissions: '{ create: all }', events: '[update]' }),
      ]
      const refusedFiles = await Promise.all(
        refused.map((yaml) => createTempConfigFile(yaml, 'yaml'))
      )
      const acceptedFiles = await Promise.all(
        accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
      )

      try {
        for (const file of refusedFiles) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It is refused, naming the automation, the step, the action
          // and the table: a stranger must not stop the app mailing someone
          expect(result.exitCode, output).not.toBe(0)
          expect(output).toContain('leave-on-request')
          expect(output).toContain('recordLeave')
          expect(output).toContain('email/suppress')
          expect(output).toContain('leave_requests')
        }
        for (const file of acceptedFiles) {
          // WHEN: A trigger no visitor can fire is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It validates
          expect(result.exitCode, output).toBe(0)
        }
      } finally {
        for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-035: A member starting a manual automation open to members whose code step calls an email/suppress helper is refused when it runs and suppresses nobody',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      mailpit,
    }) => {
      // GIVEN: The club, whose manual "leave a list" automation any member may
      // start hands the address to the helper from a code step (validate reads
      // no code, so only the run can judge the call), and a member who still
      // receives the newsletter
      await startServerWithSchema(clubApp())
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      const wanda = mailpit.email('wanda')

      // WHEN: Another member starts it with her address
      await createAuthenticatedUser({
        email: 'yves@atelier-club.example',
        password: 'ClubMember2026!',
        name: 'Yves',
      })
      const started = await request.post('/api/automations/member-leave-by-hand/trigger', {
        data: { email: wanda },
      })
      expect(started.ok(), 'a member may start it').toBe(true)
      const runId = ((await started.json()) as { id: string }).id

      // THEN: The code step ran to its end (it reads any refusal itself)…
      await signIn({ email: 'office@atelier-club.example', password: 'ClubOffice2026!' })
      await expect
        .poll(async () => (await stepOf(request, runId, 'handOver')).status)
        .toBe('completed')

      // …and she was not taken off the list: the helper's step is judged on
      // the member's start at the root of the chain, so the next newsletter
      // reaches her
      const next = await sendNewsletter(request, { email: wanda, name: 'Wanda' })
      expect((await stepOf(request, next, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === wanda)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-036: A leave request a visitor files without signing in whose record automation calls an email/suppress helper from a code step is refused when it runs and suppresses nobody',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The club, whose leave requests anyone may file without signing
      // in, and whose automation hands each new request's address to the
      // helper from a code step
      await startServerWithSchema(clubApp())
      const xena = mailpit.email('xena')

      // WHEN: A visitor who is not signed in files a request in her name
      const filed = await request.post('/api/tables/leave_requests/records', {
        data: { fields: { email: xena } },
      })
      expect(filed.status(), 'a visitor may file a request').toBe(201)

      // THEN: The automation's code step ran to its end…
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      await expect
        .poll(async () => {
          const response = await request.get(
            '/api/automations/runs?automationName=leave-on-request'
          )
          const runs = ((await response.json()) as { runs?: ReadonlyArray<{ id: string }> }).runs
          const runId = runs?.[0]?.id
          return runId === undefined ? 'none' : (await stepOf(request, runId, 'handOver')).status
        })
        .toBe('completed')

      // …and she was not taken off the list: the helper's step is judged on
      // the record event at the root of the chain, which a visitor can fire,
      // so the next newsletter reaches her
      const next = await sendNewsletter(request, { email: xena, name: 'Xena' })
      expect((await stepOf(request, next, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === xena)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-037: Validate refuses email/suppress and email/unsuppress behind an auth trigger on signUp signIn or signOut while self-registration is open directly or through automation/call naming the events',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Steps that change who the app mails, run when an account is
      // made, signed into or signed out of, in an app where anyone may create
      // an account with any address: directly, for each of the two actions,
      // and through a call to a helper
      const refused = [
        {
          yaml: suppressYaml(['    trigger: { type: auth, events: [signUp] }'], [OPEN_SIGN_UP]),
          names: ['provider-bounces', 'recordBounce', 'email/suppress', 'signUp'],
        },
        {
          yaml: unsuppressYaml(['    trigger: { type: auth, events: [signIn] }'], [OPEN_SIGN_UP]),
          names: ['put-back-on-newsletter', 'putBack', 'email/unsuppress', 'signIn'],
        },
        {
          yaml: suppressYaml(
            ['    trigger: { type: auth, events: [emailVerified, signOut] }'],
            [OPEN_SIGN_UP]
          ),
          names: ['provider-bounces', 'recordBounce', 'email/suppress', 'signOut'],
        },
        {
          yaml: calledHelperYaml('suppress', { starter: 'open-sign-up' }),
          names: ['welcome-cleanup', 'recordLeave', 'email/suppress', 'signUp'],
        },
      ]
      // …and the controls: the same sign-up start where only an admin or an
      // invitation makes accounts, an event that proves the address, and a
      // magic link, which makes the account only once its link is followed
      const accepted = [
        suppressYaml(
          ['    trigger: { type: auth, events: [signUp] }'],
          ['auth: { strategies: [{ type: emailAndPassword }] }']
        ),
        suppressYaml(['    trigger: { type: auth, events: [emailVerified] }'], [OPEN_SIGN_UP]),
        unsuppressYaml(
          ['    trigger: { type: auth, events: [invitationAccepted, passwordReset] }'],
          [OPEN_SIGN_UP]
        ),
        suppressYaml(
          ['    trigger: { type: auth, events: [signUp] }'],
          ['auth: { strategies: [{ type: magicLink, allowSignUp: true }] }']
        ),
      ]
      const refusedFiles = await Promise.all(
        refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
      )
      const acceptedFiles = await Promise.all(
        accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
      )

      try {
        for (const [index, file] of refusedFiles.entries()) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It is refused, naming the automation, the step, the action
          // and the event: a stranger must not change who the app mails by
          // registering someone else's address
          expect(result.exitCode, output).not.toBe(0)
          for (const name of refused[index]!.names) expect(output).toContain(name)
          expect(output).toContain('emailVerified')
        }
        for (const file of acceptedFiles) {
          // WHEN: A start no stranger can make with another person's address is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It validates
          expect(result.exitCode, output).toBe(0)
        }
      } finally {
        for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-038: Validate refuses email/suppress and email/unsuppress behind an inbound email trigger directly or through automation/call naming the step and the action',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Steps that change who the app mails, run for each message the
      // club's mail server relays: directly, for each of the two actions, and
      // through a call to a helper
      const refused = [
        {
          yaml: suppressYaml([`    trigger: ${INBOUND_TRIGGER}`], [...CLUB_MAIL_ENV]),
          names: ['provider-bounces', 'recordBounce', 'email/suppress'],
        },
        {
          yaml: unsuppressYaml([`    trigger: ${INBOUND_TRIGGER}`], [...CLUB_MAIL_ENV]),
          names: ['put-back-on-newsletter', 'putBack', 'email/unsuppress'],
        },
        {
          yaml: calledHelperYaml('unsuppress', { starter: 'inbound-mail' }),
          names: ['leave-by-mail', 'putBack', 'email/unsuppress'],
        },
      ]
      // …and the control: the same inbound automation filing each message
      // into a table, with no list-changing step
      const accepted = [
        [
          'name: atelier-club',
          ...CLUB_MAIL_ENV,
          'tables:',
          '  - { id: 1, name: leave_requests, fields: [{ id: 1, name: email, type: email }] }',
          'automations:',
          '  - name: leave-by-mail',
          `    trigger: ${INBOUND_TRIGGER}`,
          '    actions:',
          '      - name: file',
          '        type: record',
          '        operator: create',
          "        props: { table: leave_requests, data: { email: '{{trigger.data.from.address}}' } }",
        ].join('\n'),
      ]
      const refusedFiles = await Promise.all(
        refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
      )
      const acceptedFiles = await Promise.all(
        accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
      )

      try {
        for (const [index, file] of refusedFiles.entries()) {
          // WHEN: It is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It is refused, naming the automation, the step and the
          // action: anyone who can mail the app writes the message
          expect(result.exitCode, output).not.toBe(0)
          for (const name of refused[index]!.names) expect(output).toContain(name)
        }
        for (const file of acceptedFiles) {
          // WHEN: An inbound automation that changes no list is validated
          const result = await captureCliCommand('validate', [file])
          const output = `${result.stdout}\n${result.stderr}`

          // THEN: It validates
          expect(result.exitCode, output).toBe(0)
        }
      } finally {
        for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-039: A stranger who registers someone else's address whose sign-up automation calls an email/suppress helper from a code step is refused when it runs and suppresses nobody",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      mailpit,
    }) => {
      // GIVEN: The club, open to anyone who creates an account, whose sign-up
      // automation hands the new account's address to the helper from a code
      // step, and an admin who reads the runs
      await startServerWithSchema(openClubApp(), { env: { CLUB_MAIL_TOKEN } })
      const admin = { email: 'office@atelier-club.example', password: 'ClubOffice2026!' }
      await createAuthenticatedAdmin(admin)
      const welcomeRuns = async (): Promise<ReadonlyArray<{ id: string }>> => {
        const response = await request.get('/api/automations/runs?automationName=welcome-leave')
        return ((await response.json()) as { runs?: ReadonlyArray<{ id: string }> }).runs ?? []
      }
      const before = (await welcomeRuns()).length
      const zoe = mailpit.email('zoe')

      // WHEN: A stranger creates an account with Zoé's address
      await signUp({ email: zoe, password: 'NotZoe2026!', name: 'Not Zoé' })

      // THEN: The sign-up automation ran for that account, and its code step
      // ran to its end…
      await signIn(admin)
      await expect
        .poll(async () => {
          const runs = await welcomeRuns()
          const statuses = await Promise.all(
            runs.map(async (run) => {
              const read = (await (
                await request.get(`/api/automations/runs/${run.id}`)
              ).json()) as { steps?: ReadonlyArray<{ name: string; status: string }> }
              return read.steps?.find((s) => s.name === 'handOver')?.status ?? 'pending'
            })
          )
          return runs.length > before && statuses.every((status) => status === 'completed')
        })
        .toBe(true)

      // …and Zoé was not taken off the list: the helper's step is judged on
      // the sign-up at the root of the chain, which anyone can make with any
      // address, so the next newsletter reaches her
      const next = await sendNewsletter(request, { email: zoe, name: 'Zoé' })
      expect((await stepOf(request, next, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === zoe)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-040: A message mailed to the app in someone else's name whose inbound automation calls an email/suppress helper from a code step is refused when it runs and suppresses nobody",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The club, whose mail server relays every message it receives
      // to an automation that hands the sender's address to the helper from
      // a code step, and an admin who reads the runs
      await startServerWithSchema(openClubApp(), { env: { CLUB_MAIL_TOKEN } })
      await createAuthenticatedAdmin({
        email: 'office@atelier-club.example',
        password: 'ClubOffice2026!',
      })
      const yann = mailpit.email('yann')

      // WHEN: Someone mails the club, writing Yann as the sender
      const runId = await mailTheClub(request, `Yann <${yann}>`)

      // THEN: The inbound automation's code step ran to its end…
      await expect
        .poll(async () => {
          const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
            steps?: ReadonlyArray<{ name: string; status: string }>
          }
          return run.steps?.find((s) => s.name === 'handOver')?.status ?? 'pending'
        })
        .toBe('completed')

      // …and Yann was not taken off the list: the helper's step is judged on
      // the received message at the root of the chain, whose sender anyone
      // can write, so the next newsletter reaches him
      const next = await sendNewsletter(request, { email: yann, name: 'Yann' })
      expect((await stepOf(request, next, 'mail')).status).toBe('completed')
      await mailpit.waitForEmail((e) => e.To[0]?.Address === yann)
    }
  )

  // ── The file's ONE @regression test.
  test(
    'APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-REGRESSION: A developer sends a tracked bulk campaign a recipient unsubscribes in one click a provider reports a bounce and the next send skips both while the counts add up',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signUp,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // One boot serves every runtime step but 039-040, which reboot onto the
      // club open to sign-up and relayed mail, and 019, which reboots last with
      // its own config (3 boots); the validate steps run the CLI and need no server.
      await startServerWithSchema(
        clubApp({
          trackOpens: true,
          headers: { 'X-Campaign': 'october-{{trigger.data.name}}' },
        })
      )
      const admin = { email: 'admin@atelier-club.example', password: 'AdminPass123!' }
      await createAuthenticatedAdmin(admin)
      const lea = { email: mailpit.email('reg-lea'), name: 'Lea' }
      const marc = { email: mailpit.email('reg-marc'), name: 'Marc' }
      const bounced = { email: mailpit.email('reg-bounced'), name: 'Old' }
      const runs: Record<string, string> = {}
      /** The `handOver` step's status, `pending` until the run records it. */
      const handOverStatus = async (runId: string): Promise<string> => {
        const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          steps?: ReadonlyArray<{ name: string; status: string }>
        }
        return run.steps?.find((s) => s.name === 'handOver')?.status ?? 'pending'
      }

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-001: A bulk send carries the one-click unsubscribe headers', async () => {
        runs['lea'] = await sendNewsletter(request, lea)
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        const headers = await mailpitHeaders(email.ID)
        expect(new URL(unsubscribeUrlOf(headers)).pathname).toBe('/api/email/unsubscribe')
        expect(headers['list-unsubscribe-post']?.[0]).toBe('List-Unsubscribe=One-Click')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-002: A transactional send carries no unsubscribe header', async () => {
        await request.post('/api/automations/receipt/webhook', { data: { email: marc.email } })
        const receipt = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === marc.email && e.Subject === 'Your receipt'
        )
        expect((await mailpitHeaders(receipt.ID))['list-unsubscribe']).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-007: Extra headers reach the message filled from the run', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        expect((await mailpitHeaders(email.ID))['x-campaign']?.[0]).toBe('october-Lea')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-013: One pixel per message, one open counted for two loads', async () => {
        const summary = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        const pixel = /src="([^"]*\/api\/email\/open\/[^"]+)"/.exec(
          (await fullMessage(mailpit, summary)).HTML
        )![1]!
        await request.get(pixel)
        await request.get(pixel)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-006: A GET shows a confirmation page and unsubscribes nobody', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        const link = unsubscribeUrlOf(await mailpitHeaders(email.ID))
        expect((await request.get(link)).status()).toBe(200)
        await page.goto(link)
        await expect(page.getByRole('button', { name: /unsubscribe/i })).toBeVisible()
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-005: A forged token answers 404', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        const forged = new URL(unsubscribeUrlOf(await mailpitHeaders(email.ID)))
        forged.searchParams.set('token', 'forged-token')
        expect((await request.post(forged.toString())).status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-003: A one-click POST makes the next send skipped', async () => {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea.email)
        const link = unsubscribeUrlOf(await mailpitHeaders(email.ID))
        expect(
          (await request.post(link, { form: { 'List-Unsubscribe': 'One-Click' } })).status()
        ).toBe(200)
        const runId = await sendNewsletter(request, lea)
        const step = await stepOf(request, runId, 'mail')
        expect(step.status).toBe('skipped')
        expect(JSON.stringify(step)).toContain(
          'recipient is suppressed for category \\"newsletter\\"'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-004: Another category still reaches her', async () => {
        await request.post('/api/automations/product-updates/webhook', {
          data: { email: lea.email },
        })
        await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === lea.email && e.Subject === 'New booking calendar'
        )
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-011: A signed bounce report skips every category', async () => {
        runs['bounced'] = await sendNewsletter(request, bounced)
        const step = await stepOf(request, runs['bounced'], 'mail')
        const messageId = (step['output'] as { readonly messageId: string }).messageId
        expect((await reportBounce(request, { email: bounced.email, messageId })).status()).toBe(
          200
        )
        const again = await sendNewsletter(request, bounced)
        expect((await stepOf(request, again, 'mail')).status).toBe('skipped')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-016: The campaign counts add up', async () => {
        expect(await campaignCounts(request, 'october-newsletter')).toEqual({
          sent: 2,
          opened: 1,
          bounced: 1,
          complained: 0,
          unsubscribed: 1,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-018: A display-name recipient is matched on the bare address', async () => {
        const ann = mailpit.email('reg-ann')
        expect((await reportBounce(request, { email: ann })).status()).toBe(200)
        const runId = await sendNewsletter(request, { email: `Ann <${ann}>`, name: 'Ann' })
        expect((await stepOf(request, runId, 'mail')).status).toBe('skipped')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-020: A code step sending a refused header fails and sends nothing', async () => {
        const target = mailpit.email('reg-fanny')
        const response = await request.post('/api/automations/digest-from-code/webhook', {
          data: { email: target, header: 'Bcc', value: mailpit.email('reg-stranger') },
        })
        const step = await stepOf(request, (await response.json()).id as string, 'compose')
        expect(step.status).toBe('failed')
        expect(JSON.stringify(step)).toContain('Bcc')
        expect((await mailpit.getEmails()).map((e) => e.To[0]?.Address)).not.toContain(target)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-009: A line break in a header value fails the step', async () => {
        const response = await request.post('/api/automations/newsletter/webhook', {
          data: { email: mailpit.email('reg-target'), name: 'Eve\r\nBcc: x@example.com' },
        })
        const step = await stepOf(request, (await response.json()).id, 'mail')
        expect(step.status).toBe('failed')
        expect(JSON.stringify(step)).toContain('X-Campaign')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-014: Without trackOpens no image points at the app', async () => {
        await request.post('/api/automations/product-updates/webhook', {
          data: { email: marc.email },
        })
        const summary = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === marc.email && e.Subject === 'New booking calendar'
        )
        expect((await fullMessage(mailpit, summary)).HTML).not.toContain('/api/email/open/')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-015: An unknown open token answers a GIF and counts nothing', async () => {
        const response = await request.get('/api/email/open/not-a-real-token')
        expect(response.headers()['content-type']).toBe('image/gif')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-008: Validate refuses a header the action owns', async () => {
        const file = await createTempConfigFile(
          [
            'name: atelier-club',
            'automations:',
            '  - name: newsletter',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: mail',
            '        type: email',
            '        operator: send',
            '        props:',
            "          to: '{{trigger.data.email}}'",
            "          subject: 'October'",
            "          body: '<p>October</p>'",
            '          headers: { To: someone@example.com }',
          ].join('\n'),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('use `to` instead')
        } finally {
          await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-012: Validate refuses email/suppress behind an unsigned webhook', async () => {
        const file = await createTempConfigFile(
          [
            'name: atelier-club',
            'automations:',
            '  - name: provider-bounces',
            '    trigger: { type: webhook, method: POST }',
            '    actions:',
            '      - name: recordBounce',
            '        type: email',
            '        operator: suppress',
            "        props: { address: '{{trigger.data.email}}', reason: bounce }",
          ].join('\n'),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('recordBounce')
        } finally {
          await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-017: Validate refuses email/suppress behind a session webhook without an admin requiredRole', async () => {
        const withAuth = ['auth: { strategies: [{ type: emailAndPassword }] }']
        const anyMember = await createTempConfigFile(
          suppressYaml(sessionTrigger('{ type: session }'), withAuth),
          'yaml'
        )
        const adminRole = await createTempConfigFile(
          suppressYaml(sessionTrigger('{ type: session, requiredRole: admin }'), withAuth),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [anyMember])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('requiredRole')
          expect((await captureCliCommand('validate', [adminRole])).exitCode).toBe(0)
        } finally {
          await cleanupTempConfigFile(anyMember)
          await cleanupTempConfigFile(adminRole)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-021: Validate refuses email/suppress nested in a branch behind a form', async () => {
        const file = await createTempConfigFile(branchedFormSuppressYaml(), 'yaml')
        try {
          const result = await captureCliCommand('validate', [file])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('recordBounce')
          expect(`${result.stdout}\n${result.stderr}`).toContain('cannot run behind a form trigger')
        } finally {
          await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-010: The export lists the suppression and erasure deletes it', async () => {
        const member = mailpit.email('reg-camille')
        const { user } = await signUp({
          email: member,
          password: 'CamillePass123!',
          name: 'Camille',
        })
        await signIn(admin)
        await sendNewsletter(request, { email: member, name: 'Camille' })
        const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === member)
        expect(
          (await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()
        ).toBe(200)
        await signIn({ email: member, password: 'CamillePass123!' })
        const exported = await (await page.request.get('/api/account/export')).json()
        expect(exported.emailSuppressions).toEqual([
          expect.objectContaining({ category: 'newsletter', reason: 'unsubscribe' }),
        ])
        expect(
          (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE auth."user" SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
          [user.id]
        )
        expect(
          (
            await page.request.post('/api/account/purge-due', {
              headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
            })
          ).status()
        ).toBe(200)
        await signIn(admin)
        await sendNewsletter(request, { email: member, name: 'Camille' })
        await expect
          .poll(
            async () =>
              (await mailpit.getEmails()).filter((e) => e.To[0]?.Address === member).length
          )
          .toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-022: An email/unsuppress step an admin starts puts a member back on the newsletter', async () => {
        const nora = mailpit.email('reg-nora')
        await sendNewsletter(request, { email: nora, name: 'Nora' })
        const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === nora)
        expect(
          (await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()
        ).toBe(200)
        const { runId, step } = await runByHand(request, 'put-back-on-newsletter', 'putBack', nora)
        runs['putBack'] = runId
        expect(step.status).toBe('completed')
        expect(step['output']).toMatchObject({ lifted: 1, category: 'newsletter' })
        const resent = await sendNewsletter(request, { email: nora, name: 'Nora' })
        expect((await stepOf(request, resent, 'mail')).status).toBe('completed')
        await expect.poll(async () => receivedBy(mailpit, nora)).toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-025: A lift by the step is audited by automation, run and category, never the address', async () => {
        const lift = (await auditEntries(request, 'email.suppression.lifted')).find(
          (entry) => entry.metadata?.['runId'] === runs['putBack']
        )
        expect(lift?.actor.type).toBe('automation')
        expect(lift?.resource.type).toBe('email.suppression')
        expect(lift?.metadata).toMatchObject({
          automation: 'put-back-on-newsletter',
          category: 'newsletter',
          lifted: 1,
        })
        expect(JSON.stringify(lift).toLowerCase()).not.toContain('reg-nora')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-023: A bounce entry is lifted only with force', async () => {
        const moved = mailpit.email('reg-moved')
        expect((await reportBounce(request, { email: moved })).status()).toBe(200)
        const refused = await runByHand(request, 'lift-every-entry', 'liftAll', moved)
        expect(refused.step.status).toBe('failed')
        expect(JSON.stringify(refused.step)).toContain('bounce')
        const skipped = await sendNewsletter(request, { email: moved, name: 'Moved' })
        expect((await stepOf(request, skipped, 'mail')).status).toBe('skipped')
        const forced = await runByHand(request, 'lift-every-entry-forced', 'liftAll', moved)
        expect(forced.step.status).toBe('completed')
        expect(forced.step['output']).toMatchObject({ lifted: 1, category: null })
        const delivered = await sendNewsletter(request, { email: moved, name: 'Moved' })
        expect((await stepOf(request, delivered, 'mail')).status).toBe('completed')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-026: The admin route lifts a category and the audit names the admin, never the address', async () => {
        const pia = mailpit.email('reg-pia')
        await sendNewsletter(request, { email: pia, name: 'Pia' })
        const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === pia)
        expect(
          (await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()
        ).toBe(200)
        const lifted = await request.delete('/api/admin/email/suppressions', {
          data: { address: pia.toUpperCase(), category: 'newsletter' },
        })
        expect(lifted.status()).toBe(200)
        expect(await lifted.json()).toEqual({ lifted: 1, category: 'newsletter' })
        const resent = await sendNewsletter(request, { email: pia, name: 'Pia' })
        expect((await stepOf(request, resent, 'mail')).status).toBe('completed')
        const byAdmin = (await auditEntries(request, 'email.suppression.lifted')).filter(
          (entry) => entry.actor.type === 'user'
        )
        expect(byAdmin).toHaveLength(1)
        expect(byAdmin[0]!.metadata).toMatchObject({ category: 'newsletter', lifted: 1 })
        expect(JSON.stringify(byAdmin).toLowerCase()).not.toContain('reg-pia')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-028: The route refuses a complaint without force with 409 and lifts it with force', async () => {
        const tess = mailpit.email('reg-tess')
        expect((await reportComplaint(request, tess)).status()).toBe(200)
        const refused = await request.delete('/api/admin/email/suppressions', {
          data: { address: tess },
        })
        expect(refused.status()).toBe(409)
        expect(JSON.stringify(await refused.json())).toContain('complaint')
        const forced = await request.delete('/api/admin/email/suppressions', {
          data: { address: tess, force: true },
        })
        expect(forced.status()).toBe(200)
        expect(await forced.json()).toEqual({ lifted: 1, category: null })
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-027: A member and a caller with no session get the 404 an unknown route gets', async () => {
        const quinn = mailpit.email('reg-quinn')
        expect((await reportBounce(request, { email: quinn })).status()).toBe(200)
        const body = { address: quinn, force: true }
        const unknown = await page.request.delete('/api/admin/email/no-such-route', { data: body })
        expect(unknown.status()).toBe(404)
        await page.context().clearCookies()
        expect(
          (await page.request.delete('/api/admin/email/suppressions', { data: body })).status()
        ).toBe(404)
        await createAuthenticatedUser({
          email: 'reg-rafael@atelier-club.example',
          password: 'MemberPass2026!',
          name: 'Rafael',
        })
        expect(
          (await request.delete('/api/admin/email/suppressions', { data: body })).status()
        ).toBe(404)
        await signIn(admin)
        const stillSkipped = await sendNewsletter(request, { email: quinn, name: 'Quinn' })
        expect((await stepOf(request, stillSkipped, 'mail')).status).toBe('skipped')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-024: Validate refuses email/unsuppress behind an unsigned webhook', async () => {
        const unsigned = await createTempConfigFile(
          unsuppressYaml(['    trigger: { type: webhook, method: POST }']),
          'yaml'
        )
        try {
          const result = await captureCliCommand('validate', [unsigned])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toContain('email/unsuppress')
        } finally {
          await cleanupTempConfigFile(unsigned)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-029: Validate refuses a form reaching email/unsuppress through a call, and an admin manual helper call lifts the entry', async () => {
        const direct = await createTempConfigFile(calledHelperYaml('unsuppress'), 'yaml')
        const relayed = await createTempConfigFile(
          calledHelperYaml('unsuppress', { relay: true }),
          'yaml'
        )
        try {
          for (const file of [direct, relayed]) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode).not.toBe(0)
            expect(output).toContain('preferences-form')
            expect(output).toContain('putBack')
            expect(output).toContain('email/unsuppress')
          }
        } finally {
          for (const file of [direct, relayed]) await cleanupTempConfigFile(file)
        }
        const olga = mailpit.email('reg-olga')
        await sendNewsletter(request, { email: olga, name: 'Olga' })
        const first = await mailpit.waitForEmail((e) => e.To[0]?.Address === olga)
        expect(
          (await request.post(unsubscribeUrlOf(await mailpitHeaders(first.ID)))).status()
        ).toBe(200)
        const { step } = await runByHand(request, 'put-back-through-helper', 'handOver', olga)
        expect(step.status).toBe('completed')
        const resent = await sendNewsletter(request, { email: olga, name: 'Olga' })
        expect((await stepOf(request, resent, 'mail')).status).toBe('completed')
        await expect.poll(async () => receivedBy(mailpit, olga)).toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-030: Validate refuses a form or an unsigned webhook reaching email/suppress through a call', async () => {
        const cases = [
          { starter: 'form', caller: 'preferences-form', relay: false },
          { starter: 'form', caller: 'preferences-form', relay: true },
          { starter: 'unsigned-webhook', caller: 'leave-webhook', relay: false },
          { starter: 'unsigned-webhook', caller: 'leave-webhook', relay: true },
        ] as const
        const files = await Promise.all(
          cases.map((c) =>
            createTempConfigFile(
              calledHelperYaml('suppress', { starter: c.starter, relay: c.relay }),
              'yaml'
            )
          )
        )
        try {
          for (const [index, file] of files.entries()) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            expect(output).toContain(cases[index]!.caller)
            expect(output).toContain('recordLeave')
            expect(output).toContain('email/suppress')
            expect(output).not.toContain('0.49.0')
          }
        } finally {
          for (const file of files) await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-031: A code step calling the helper from an unsigned webhook cannot suppress', async () => {
        const uma = mailpit.email('reg-uma')
        const response = await request.post('/api/automations/leave-any-list/webhook', {
          data: { email: uma },
        })
        expect(response.status()).toBe(200)
        const runId = (await response.json()).id as string
        expect((await stepOf(request, runId, 'handOver')).status).toBe('completed')
        const next = await sendNewsletter(request, { email: uma, name: 'Uma' })
        expect((await stepOf(request, next, 'mail')).status).toBe('completed')
        await mailpit.waitForEmail((e) => e.To[0]?.Address === uma)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-032: A signed webhook or a schedule still reaches email/suppress through a call', async () => {
        const cases = [
          { starter: 'signed-webhook', relay: false },
          { starter: 'signed-webhook', relay: true },
          { starter: 'cron', relay: false },
        ] as const
        const files = await Promise.all(
          cases.map((c) =>
            createTempConfigFile(
              calledHelperYaml('suppress', { starter: c.starter, relay: c.relay }),
              'yaml'
            )
          )
        )
        try {
          for (const file of files) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).toBe(0)
            expect(output).not.toContain('email/suppress')
          }
        } finally {
          for (const file of files) await cleanupTempConfigFile(file)
        }
        const vera = mailpit.email('reg-vera')
        const runId = await reportUnsubscribe(request, vera)
        expect((await stepOf(request, runId, 'handOver')).status).toBe('completed')
        const next = await sendNewsletter(request, { email: vera, name: 'Vera' })
        expect((await stepOf(request, next, 'mail')).status).toBe('skipped')
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-033: Validate refuses a list change a member starts by hand, naming requiredRole', async () => {
        const member = '    trigger: { type: manual, requiredRole: member }'
        const refused = [
          { yaml: manualListYaml('suppress', member), names: ['recordBounce', 'email/suppress'] },
          { yaml: manualListYaml('unsuppress', member), names: ['putBack', 'email/unsuppress'] },
          {
            yaml: calledHelperYaml('suppress', { starter: 'member-manual' }),
            names: ['member-cleanup', 'recordLeave', 'email/suppress'],
          },
        ]
        const accepted = [
          manualListYaml('suppress', '    trigger: { type: manual, requiredRole: admin }'),
          manualListYaml('suppress', '    trigger: { type: manual }'),
        ]
        const refusedFiles = await Promise.all(
          refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
        )
        const acceptedFiles = await Promise.all(
          accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
        )
        try {
          for (const [index, file] of refusedFiles.entries()) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            for (const name of refused[index]!.names) expect(output).toContain(name)
            expect(output).toContain('requiredRole')
          }
          for (const file of acceptedFiles) {
            const result = await captureCliCommand('validate', [file])
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
          }
        } finally {
          for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-034: Validate refuses email/suppress on new rows of a table a visitor can add rows to, naming the table', async () => {
        const refused = [
          recordSuppressYaml({ permissions: '{ create: all }', events: '[create]' }),
          recordSuppressYaml({ openForm: true, events: '[create]' }),
        ]
        const accepted = [
          recordSuppressYaml({ permissions: '{ create: [admin] }', events: '[create]' }),
          recordSuppressYaml({ permissions: '{ create: all }', events: '[update]' }),
        ]
        const refusedFiles = await Promise.all(
          refused.map((yaml) => createTempConfigFile(yaml, 'yaml'))
        )
        const acceptedFiles = await Promise.all(
          accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
        )
        try {
          for (const file of refusedFiles) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            expect(output).toContain('leave-on-request')
            expect(output).toContain('recordLeave')
            expect(output).toContain('email/suppress')
            expect(output).toContain('leave_requests')
          }
          for (const file of acceptedFiles) {
            const result = await captureCliCommand('validate', [file])
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
          }
        } finally {
          for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-037: Validate refuses a list change started by a sign-up, sign-in or sign-out while anyone may create an account, naming the event', async () => {
        const refused = [
          {
            yaml: suppressYaml(['    trigger: { type: auth, events: [signUp] }'], [OPEN_SIGN_UP]),
            names: ['provider-bounces', 'recordBounce', 'email/suppress', 'signUp'],
          },
          {
            yaml: unsuppressYaml(['    trigger: { type: auth, events: [signIn] }'], [OPEN_SIGN_UP]),
            names: ['put-back-on-newsletter', 'putBack', 'email/unsuppress', 'signIn'],
          },
          {
            yaml: suppressYaml(
              ['    trigger: { type: auth, events: [emailVerified, signOut] }'],
              [OPEN_SIGN_UP]
            ),
            names: ['provider-bounces', 'recordBounce', 'email/suppress', 'signOut'],
          },
          {
            yaml: calledHelperYaml('suppress', { starter: 'open-sign-up' }),
            names: ['welcome-cleanup', 'recordLeave', 'email/suppress', 'signUp'],
          },
        ]
        const accepted = [
          suppressYaml(
            ['    trigger: { type: auth, events: [signUp] }'],
            ['auth: { strategies: [{ type: emailAndPassword }] }']
          ),
          suppressYaml(['    trigger: { type: auth, events: [emailVerified] }'], [OPEN_SIGN_UP]),
          unsuppressYaml(
            ['    trigger: { type: auth, events: [invitationAccepted, passwordReset] }'],
            [OPEN_SIGN_UP]
          ),
          suppressYaml(
            ['    trigger: { type: auth, events: [signUp] }'],
            ['auth: { strategies: [{ type: magicLink, allowSignUp: true }] }']
          ),
        ]
        const refusedFiles = await Promise.all(
          refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
        )
        const acceptedFiles = await Promise.all(
          accepted.map((yaml) => createTempConfigFile(yaml, 'yaml'))
        )
        try {
          for (const [index, file] of refusedFiles.entries()) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            for (const name of refused[index]!.names) expect(output).toContain(name)
            expect(output).toContain('emailVerified')
          }
          for (const file of acceptedFiles) {
            const result = await captureCliCommand('validate', [file])
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
          }
        } finally {
          for (const file of [...refusedFiles, ...acceptedFiles]) await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-038: Validate refuses a list change started by a received email, naming the step and the action', async () => {
        const refused = [
          {
            yaml: suppressYaml([`    trigger: ${INBOUND_TRIGGER}`], [...CLUB_MAIL_ENV]),
            names: ['provider-bounces', 'recordBounce', 'email/suppress'],
          },
          {
            yaml: unsuppressYaml([`    trigger: ${INBOUND_TRIGGER}`], [...CLUB_MAIL_ENV]),
            names: ['put-back-on-newsletter', 'putBack', 'email/unsuppress'],
          },
          {
            yaml: calledHelperYaml('unsuppress', { starter: 'inbound-mail' }),
            names: ['leave-by-mail', 'putBack', 'email/unsuppress'],
          },
        ]
        const accepted = [
          'name: atelier-club',
          ...CLUB_MAIL_ENV,
          'tables:',
          '  - { id: 1, name: leave_requests, fields: [{ id: 1, name: email, type: email }] }',
          'automations:',
          '  - name: leave-by-mail',
          `    trigger: ${INBOUND_TRIGGER}`,
          '    actions:',
          '      - name: file',
          '        type: record',
          '        operator: create',
          "        props: { table: leave_requests, data: { email: '{{trigger.data.from.address}}' } }",
        ].join('\n')
        const refusedFiles = await Promise.all(
          refused.map((c) => createTempConfigFile(c.yaml, 'yaml'))
        )
        const acceptedFile = await createTempConfigFile(accepted, 'yaml')
        try {
          for (const [index, file] of refusedFiles.entries()) {
            const result = await captureCliCommand('validate', [file])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            for (const name of refused[index]!.names) expect(output).toContain(name)
          }
          const result = await captureCliCommand('validate', [acceptedFile])
          expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
        } finally {
          for (const file of [...refusedFiles, acceptedFile]) await cleanupTempConfigFile(file)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-035: A member starting a manual automation that calls the helper from a code step suppresses nobody', async () => {
        const wanda = mailpit.email('reg-wanda')
        await createAuthenticatedUser({
          email: 'reg-yves@atelier-club.example',
          password: 'MemberPass2026!',
          name: 'Yves',
        })
        const started = await request.post('/api/automations/member-leave-by-hand/trigger', {
          data: { email: wanda },
        })
        expect(started.ok(), 'a member may start it').toBe(true)
        const runId = ((await started.json()) as { id: string }).id
        await signIn(admin)
        await expect
          .poll(async () => (await stepOf(request, runId, 'handOver')).status)
          .toBe('completed')
        const next = await sendNewsletter(request, { email: wanda, name: 'Wanda' })
        expect((await stepOf(request, next, 'mail')).status).toBe('completed')
        await mailpit.waitForEmail((e) => e.To[0]?.Address === wanda)
      })

      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-036: A leave request a visitor files, whose record automation calls the helper from a code step, suppresses nobody', async () => {
        const xena = mailpit.email('reg-xena')
        await page.context().clearCookies()
        const filed = await page.request.post('/api/tables/leave_requests/records', {
          data: { fields: { email: xena } },
        })
        expect(filed.status(), 'a visitor may file a request').toBe(201)
        await signIn(admin)
        await expect
          .poll(async () => {
            const response = await request.get(
              '/api/automations/runs?automationName=leave-on-request'
            )
            const runs = ((await response.json()) as { runs?: ReadonlyArray<{ id: string }> }).runs
            const runId = runs?.[0]?.id
            if (runId === undefined) return 'none'
            const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
              steps?: ReadonlyArray<{ name: string; status: string }>
            }
            return run.steps?.find((s) => s.name === 'handOver')?.status ?? 'pending'
          })
          .toBe('completed')
        const next = await sendNewsletter(request, { email: xena, name: 'Xena' })
        expect((await stepOf(request, next, 'mail')).status).toBe('completed')
        await mailpit.waitForEmail((e) => e.To[0]?.Address === xena)
      })

      // A reboot: 039 and 040 need the club open to sign-up and to relayed mail.
      await test.step("APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-039: A sign-up with someone else's address whose automation calls the helper from a code step suppresses nobody", async () => {
        await startServerWithSchema(openClubApp(), {
          env: { CLUB_MAIL_TOKEN },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin(admin)
        const welcomeRuns = async (): Promise<ReadonlyArray<{ id: string }>> => {
          const response = await request.get('/api/automations/runs?automationName=welcome-leave')
          return ((await response.json()) as { runs?: ReadonlyArray<{ id: string }> }).runs ?? []
        }
        const before = (await welcomeRuns()).length
        const zoe = mailpit.email('reg-zoe')
        await signUp({ email: zoe, password: 'NotZoe2026!', name: 'Not Zoé' })
        await signIn(admin)
        await expect
          .poll(async () => {
            const welcome = await welcomeRuns()
            const statuses = await Promise.all(welcome.map((run) => handOverStatus(run.id)))
            return welcome.length > before && statuses.every((status) => status === 'completed')
          })
          .toBe(true)
        const next = await sendNewsletter(request, { email: zoe, name: 'Zoé' })
        expect((await stepOf(request, next, 'mail')).status).toBe('completed')
        await mailpit.waitForEmail((e) => e.To[0]?.Address === zoe)
      })

      await test.step("APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-040: A message mailed in someone else's name whose automation calls the helper from a code step suppresses nobody", async () => {
        const yann = mailpit.email('reg-yann')
        const runId = await mailTheClub(request, `Yann <${yann}>`)
        await expect.poll(() => handOverStatus(runId)).toBe('completed')
        const next = await sendNewsletter(request, { email: yann, name: 'Yann' })
        expect((await stepOf(request, next, 'mail')).status).toBe('completed')
        await mailpit.waitForEmail((e) => e.To[0]?.Address === yann)
      })

      // A reboot: 019 needs a newsletter whose `to` is written in the config.
      await test.step('APP-AUTOMATION-ACTION-EMAIL-DELIVERABILITY-019: A configured list in a bulk to fails and sends nothing', async () => {
        const chloe = mailpit.email('reg-chloe')
        const denis = mailpit.email('reg-denis')
        await startServerWithSchema(clubApp({ to: `${chloe}, ${denis}` }), {
          freshDatabase: true,
        })
        await createAuthenticatedAdmin(admin)
        const response = await request.post('/api/automations/newsletter/webhook', {
          data: { name: 'All' },
        })
        const step = await stepOf(request, (await response.json()).id as string, 'mail')
        expect(step.status).toBe('failed')
        const reached = (await mailpit.getEmails()).flatMap((e) => e.To.map((a) => a.Address))
        expect(reached).not.toContain(chloe)
        expect(reached).not.toContain(denis)
      })
    }
  )
})
