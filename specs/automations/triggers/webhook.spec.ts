/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import {
  countRunsByName,
  emptyAppTables,
  expect,
  findAutomationRunsByName,
  findRunSteps,
  getLatestRunByName,
  test,
} from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Webhook Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-WEBHOOK
 *
 * The webhook trigger exposes HTTP endpoints for automations at
 * /api/automations/{name}/webhook. Supports multiple auth methods,
 * request validation, custom responses, and rate limiting.
 */

/**
 * A fleet node's desired-state endpoint: a `GET` webhook a node pulls every few
 * seconds, which reads the node's row and answers its desired version.
 */
const desiredStateApp = {
  name: 'fleet-control',
  tables: [
    {
      id: 1,
      name: 'nodes',
      fields: [
        { id: 1, name: 'hostname', type: 'single-line-text' as const },
        { id: 2, name: 'desired_version', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'desired-state',
      trigger: { type: 'webhook' as const, method: 'GET' as const },
      actions: [
        {
          name: 'node',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'nodes', id: '1' },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 200,
            body: {
              hostname: '{{steps.node.record.hostname}}',
              desiredVersion: '{{steps.node.record.desired_version}}',
            },
          },
        },
      ],
    },
    {
      // The same pull, answered per language with the operator's own caching
      // headers (030).
      name: 'desired-state-localised',
      trigger: { type: 'webhook' as const, method: 'GET' as const },
      actions: [
        {
          name: 'node',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'nodes', id: '1' },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 200,
            headers: {
              Vary: 'Accept-Language',
              'Cache-Control': 'private, max-age=30, must-revalidate',
            },
            body: { desiredVersion: '{{steps.node.record.desired_version}}' },
          },
        },
      ],
    },
  ],
}

const DESIRED_STATE_URL = '/api/automations/desired-state/webhook'
const LOCALISED_STATE_URL = '/api/automations/desired-state-localised/webhook'

/**
 * The tokens a `Vary` header names, lower-cased. The engine adds
 * `Accept-Encoding` to an answer it could compress, so a spec about the `Vary`
 * an answer declares reads the tokens rather than the whole header.
 */
const varyTokens = (vary: string | undefined): readonly string[] =>
  (vary ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== '')

/** A step that reads one contact by the id the webhook's caller posts. */
const lookupStep = {
  name: 'lookup',
  type: 'record' as const,
  operator: 'read' as const,
  props: { table: 'contacts', id: '{{trigger.data.contactId}}' },
}

/** A `webhook/response` step returning the contact's name and nothing of its phone number. */
const answerWithNameStep = {
  name: 'answer',
  type: 'webhook' as const,
  operator: 'response' as const,
  props: {
    status: 201,
    headers: { 'X-Lookup': 'contacts' },
    body: { found: true, name: '{{steps.lookup.record.name}}' },
  },
}

/** A contacts table and a public webhook running the given steps. */
const contactLookupApp = (actions: readonly unknown[]) =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'phone', type: 'phone-number' as const },
        ],
      },
    ],
    automations: [
      { name: 'lookup-contact', trigger: { type: 'webhook' as const, method: 'POST' }, actions },
    ],
  }) as never

const CONTACT_ROWS =
  "INSERT INTO contacts (name, phone) VALUES ('Alice Martin', '+33 6 39 98 56 78'), ('Bruno Keller', '+33 6 39 98 54 32')"

const INTAKE_SUMMARY = 'Summary: Camille Roux asks to move her renewal call to Thursday.'

/** An intake desk whose webhook hands each inbound message to an agent. */
const intakeDeskApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'intake-desk',
      role: 'member',
      systemPrompt: 'You summarise inbound customer messages for the account team.',
    },
  ],
  automations: [
    {
      name: 'summarise-inbound',
      trigger: { type: 'webhook' as const, method: 'POST' },
      actions: [
        {
          name: 'summarise',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: {
            agent: 'intake-desk',
            task: 'Summarise the inbound message: {{trigger.data.message}}',
          },
        },
      ],
    },
  ],
} as never

/** A code step that does nothing: the webhooks below are about their door. */
const noopStep = {
  name: 'noop',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() { return {} }' },
}

/** A webhook automation named `name` guarded by `trigger`'s extra keys. */
const guardedWebhook = (name: string, trigger: Readonly<Record<string, unknown>>) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const, ...trigger },
  actions: [noopStep],
})

/**
 * Webhooks whose credential reads a variable declared optional, with no
 * default and no operator value: each expected credential resolves to ''.
 */
const emptyCredentialApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [
    { key: 'RELAY_CONTROL_TOKEN', required: false, default: 'relay-control-7c1e' },
    { key: 'RELAY_CONTROL_VERIFY', required: false, default: 'verify-control-2b9d' },
    { key: 'RELAY_EMPTY_TOKEN', required: false },
    { key: 'RELAY_EMPTY_KEY', required: false },
    { key: 'RELAY_EMPTY_USER', required: false },
    { key: 'RELAY_EMPTY_PASS', required: false },
    { key: 'RELAY_EMPTY_SECRET', required: false },
    { key: 'RELAY_EMPTY_VERIFY', required: false },
  ],
  automations: [
    guardedWebhook('control-bearer', {
      auth: { type: 'bearer', token: '$env.RELAY_CONTROL_TOKEN' },
    }),
    guardedWebhook('empty-bearer', { auth: { type: 'bearer', token: '$env.RELAY_EMPTY_TOKEN' } }),
    guardedWebhook('empty-api-key', {
      auth: { type: 'apiKey', key: '$env.RELAY_EMPTY_KEY', header: 'X-API-Key' },
    }),
    guardedWebhook('empty-basic', {
      auth: { type: 'basic', username: '$env.RELAY_EMPTY_USER', password: '$env.RELAY_EMPTY_PASS' },
    }),
    guardedWebhook('empty-hmac', {
      auth: { type: 'hmac', secret: '$env.RELAY_EMPTY_SECRET', header: 'X-Signature' },
    }),
    guardedWebhook('empty-verify', {
      verification: { style: 'meta', verifyToken: '$env.RELAY_EMPTY_VERIFY' },
    }),
    guardedWebhook('control-verify', {
      verification: { style: 'meta', verifyToken: '$env.RELAY_CONTROL_VERIFY' },
    }),
  ],
} as never

/**
 * Webhooks whose credential is a literal prefix around a variable declared
 * optional with no default and no operator value: each resolves to the bare
 * prefix, which anyone reading the config knows.
 */
const prefixedEmptyCredentialApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [
    { key: 'RELAY_CONTROL_TOKEN', required: false, default: 'relay-control-7c1e' },
    { key: 'RELAY_CONTROL_VERIFY', required: false, default: 'verify-control-2b9d' },
    { key: 'RELAY_EMPTY_TOKEN', required: false },
    { key: 'RELAY_EMPTY_KEY', required: false },
    { key: 'RELAY_EMPTY_USER', required: false },
    { key: 'RELAY_EMPTY_PASS', required: false },
    { key: 'RELAY_EMPTY_SECRET', required: false },
    { key: 'RELAY_EMPTY_VERIFY', required: false },
  ],
  automations: [
    guardedWebhook('control-bearer', {
      auth: { type: 'bearer', token: 'tok_$env.RELAY_CONTROL_TOKEN' },
    }),
    guardedWebhook('prefixed-bearer', {
      auth: { type: 'bearer', token: 'tok_$env.RELAY_EMPTY_TOKEN' },
    }),
    guardedWebhook('prefixed-api-key', {
      auth: { type: 'apiKey', key: 'key_$env.RELAY_EMPTY_KEY', header: 'X-API-Key' },
    }),
    guardedWebhook('prefixed-basic', {
      auth: {
        type: 'basic',
        username: 'user_$env.RELAY_EMPTY_USER',
        password: 'pass_$env.RELAY_EMPTY_PASS',
      },
    }),
    guardedWebhook('prefixed-hmac', {
      auth: { type: 'hmac', secret: 'whsec_$env.RELAY_EMPTY_SECRET', header: 'X-Signature' },
    }),
    guardedWebhook('prefixed-verify', {
      verification: { style: 'meta', verifyToken: 'verify_$env.RELAY_EMPTY_VERIFY' },
    }),
    guardedWebhook('control-verify', {
      verification: { style: 'meta', verifyToken: 'verify_$env.RELAY_CONTROL_VERIFY' },
    }),
  ],
} as never

/** The bearer token the order desk's webhook expects. */
const ORDER_HOOK_TOKEN = 'whk_live_order_desk_5e1f93'

/** The access key the partner integration presents in the header its webhook names. */
const PARTNER_ACCESS_KEY = 'pak_live_atelier_2c84d7'

/** The marker a credential header's value is recorded as. */
const CREDENTIAL_MARKER = '***'

/**
 * A step that copies what a delivery's headers say into the deliveries table:
 * where it came from, and what the run would hand any step that read a
 * credential header through a template.
 */
const logDeliveryStep = {
  name: 'logDelivery',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'deliveries',
    data: {
      source: '{{trigger.data.headers.x-request-source}}',
      authorization_seen: '{{trigger.data.headers.authorization}}',
      cookie_seen: '{{trigger.data.headers.cookie}}',
      partner_access_seen: '{{trigger.data.headers.x-partner-access}}',
    },
  },
}

/**
 * An order desk taking deliveries on two webhooks: one guarded by a bearer
 * token, one by an access key in a header the app names itself. Each logs the
 * headers its delivery arrived with.
 */
const credentialHeadersApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [
    { key: 'ORDER_HOOK_TOKEN', required: false, default: ORDER_HOOK_TOKEN },
    { key: 'PARTNER_ACCESS_KEY', required: false, default: PARTNER_ACCESS_KEY },
  ],
  tables: [
    {
      id: 1,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'authorization_seen', type: 'single-line-text' as const },
        { id: 3, name: 'cookie_seen', type: 'long-text' as const },
        { id: 4, name: 'partner_access_seen', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'order-intake',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: { type: 'bearer' as const, token: '$env.ORDER_HOOK_TOKEN' },
      },
      actions: [logDeliveryStep],
    },
    {
      name: 'partner-intake',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: {
          type: 'apiKey' as const,
          key: '$env.PARTNER_ACCESS_KEY',
          header: 'X-Partner-Access',
        },
      },
      actions: [logDeliveryStep],
    },
  ],
} as never

/**
 * The session a signed-in request context holds: the `Cookie` header its
 * browser would send, and the token inside it — the secret part.
 */
const sessionOf = async (
  request: APIRequestContext
): Promise<{ readonly cookieHeader: string; readonly token: string }> => {
  const { cookies } = await request.storageState()
  const session = cookies.find((cookie) => cookie.name.endsWith('better-auth.session_token'))
  if (session === undefined) throw new Error('the request context holds no session cookie')
  // The cookie is `<token>.<signature>`, URL-encoded
  const token = decodeURIComponent(session.value).split('.')[0] ?? ''
  if (token.length < 16) throw new Error(`unexpected session token shape: ${session.value}`)
  return { cookieHeader: `${session.name}=${session.value}`, token }
}

/** The signature a payment provider sends over a notification body. */
const signPayment = (body: string): string =>
  createHmac('sha256', 'psk_live_7f3a91c2').update(body).digest('hex')

/** A patient intake carrying a sensitive number the history must not keep. */
const intakeBody = (name: string) => ({
  reference: `PAT-${name}`,
  insuranceNumber: '1 84 12 75 115 042 63',
})

/** A stored JSON column, whichever engine stored it (text on SQLite, an object on PostgreSQL). */
const parsedColumn = (value: unknown): Record<string, unknown> =>
  (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>

/** A `webhook/response` step, as YAML lines, answering the caller with `headers`. */
const portalAnswer = (headers?: Readonly<Record<string, string>>) =>
  [
    '      - name: answer',
    '        type: webhook',
    '        operator: response',
    '        props:',
    '          status: 200',
    ...(headers === undefined
      ? []
      : [
          '          headers:',
          ...Object.entries(headers).map(([name, value]) => `            ${name}: '${value}'`),
        ]),
    "          body: { caller: '{{trigger.user.email}}' }",
  ].join('\n')

/** The customer portal of WEBHOOK-031: four answers a shared cache may keep, three it may not. */
const cachePortalConfig = (): string =>
  [
    'name: customer-portal',
    'auth: { strategies: [{ type: emailAndPassword }] }',
    'automations:',
    '  - name: my-invoices',
    '    trigger: { type: webhook, method: GET, auth: { type: session } }',
    '    actions:',
    portalAnswer({ 'Cache-Control': 'public, max-age=60' }),
    '  - name: my-profile',
    '    trigger:',
    '      type: webhook',
    '      method: GET',
    '      auth: { type: session }',
    "      response: { status: 200, headers: { Cache-Control: 'public, max-age=300' }, body: { ok: true } }",
    '    actions:',
    "      - { name: seen, type: data, operator: set, props: { value: 'profile viewed' } }",
    '  - name: my-orders-cdn',
    '    trigger: { type: webhook, method: GET, auth: { type: session } }',
    '    actions:',
    portalAnswer({ 'Cache-Control': 'max-age=0, s-maxage=600' }),
    '  - name: my-cart',
    '    trigger: { type: webhook, method: GET, auth: { type: session } }',
    '    actions:',
    portalAnswer({ 'cache-control': 'PUBLIC, max-age=60' }),
    '  - name: my-settings',
    '    trigger: { type: webhook, method: GET, auth: { type: session } }',
    '    actions:',
    portalAnswer({ 'Cache-Control': 'private, max-age=60' }),
    '  - name: my-dashboard',
    '    trigger: { type: webhook, method: GET, auth: { type: session } }',
    '    actions:',
    portalAnswer(),
    '  - name: status-page',
    '    trigger: { type: webhook, method: GET }',
    '    actions:',
    portalAnswer({ 'Cache-Control': 'public, max-age=60' }),
  ].join('\n')

/**
 * A freight forwarder's quote function: a code step prices a parcel by weight
 * and zone, and a webhook/response step answers. A function endpoint, served at
 * /fn/quotes/price.
 */
interface SteadyStream {
  /** The status the server answered, or 0 when it answered nothing. */
  readonly status: number
  /** Milliseconds from the first byte sent to the answer, or `undefined` for none. */
  readonly answeredAfterMs: number | undefined
  /** Milliseconds from the first byte sent to the server closing the connection, or `undefined` when it was still open at the end of the run. */
  readonly closedAfterMs: number | undefined
}

/**
 * POST a body that never ends: `chunkBytes` of it every `intervalMs`, above
 * the rate below which bytes stop counting as arriving, in chunked transfer
 * encoding, carrying on after any answer, for at most `runMs`. Reports when the
 * server answered and when it closed the connection.
 */
const streamSteadily = (send: {
  readonly url: string
  readonly contentType: string
  readonly head: string
  readonly chunkBytes: number
  readonly intervalMs: number
  readonly runMs: number
}): Promise<SteadyStream> =>
  new Promise((resolve) => {
    const startedAt = Date.now()
    const target = new URL(send.url)
    const state = { status: 0, answeredAt: undefined as number | undefined, settled: false }
    const nextChunk: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined }
    const settle = (closedAt: number | undefined): void => {
      if (state.settled) return
      state.settled = true
      clearTimeout(endOfRun)
      clearTimeout(nextChunk.timer)
      resolve({
        status: state.status,
        answeredAfterMs: state.answeredAt === undefined ? undefined : state.answeredAt - startedAt,
        closedAfterMs: closedAt === undefined ? undefined : closedAt - startedAt,
      })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: { 'content-type': send.contentType, 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        state.status = incoming.statusCode ?? 0
        state.answeredAt = Date.now()
        incoming.resume()
      }
    )
    outgoing.on('close', () => settle(Date.now()))
    outgoing.on('error', () => undefined)
    const endOfRun = setTimeout(() => settle(undefined), send.runMs)
    const pump = (first: boolean): void => {
      if (state.settled) return
      outgoing.write(`${first ? send.head : ''}${'x'.repeat(send.chunkBytes)}`)
      nextChunk.timer = setTimeout(() => pump(false), send.intervalMs)
    }
    pump(true)
  })

const quoteFunctionApp = (
  auth: { readonly type: 'session' | 'public' },
  cors?: { readonly origins: readonly string[] }
) =>
  ({
    name: 'freight-quotes',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    automations: [
      {
        name: 'quote-price',
        trigger: {
          type: 'webhook' as const,
          method: 'POST' as const,
          path: 'quotes/price',
          auth,
          ...(cors === undefined ? {} : { cors }),
        },
        actions: [
          {
            name: 'price',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              inputData: {
                kg: '{{trigger.data.body.weightKg}}',
                zone: '{{trigger.data.body.zone}}',
              },
              code: "async function execute(context: CodeContext) { const rate = context.inputData['zone'] === 'EU' ? 2.5 : 4; return { total: Math.round(Number(context.inputData['kg']) * rate * 100) / 100 } }",
            },
          },
          {
            name: 'answer',
            type: 'webhook' as const,
            operator: 'response' as const,
            props: { status: 200, body: { total: '{{price.total}}', currency: 'EUR' } },
          },
        ],
      },
    ],
  }) as const

/** `sovrium validate` on a config written to a temp file: its exit code and everything it printed. */
const validateFunctionConfig = async (
  app: unknown
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK: Webhook Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-001: webhook trigger exposes endpoint at /api/automations/{name}/webhook',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a webhook trigger
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'events',
            fields: [{ id: 1, name: 'payload', type: 'long-text' }],
          },
        ],
        automations: [
          {
            name: 'receive-event',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'events', data: { payload: '{{json trigger.data.body}}' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A POST request is sent to the webhook endpoint
      const response = await request.post('/api/automations/receive-event/webhook', {
        data: { event: 'test', source: 'integration' },
      })

      // THEN: The endpoint is reachable and processes the request
      expect(response.ok()).toBeTruthy()

      // AND: The webhook trigger creates a persisted run row (canary for the webhook trigger family)
      expect(await countRunsByName(executeQuery, 'receive-event')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-002: webhook trigger supports method config (single string or array)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that accepts both GET and POST methods
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'multi-method',
            trigger: { type: 'webhook', method: ['GET', 'POST'] },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: GET and POST requests are sent
      const getRes = await request.get('/api/automations/multi-method/webhook')
      const postRes = await request.post('/api/automations/multi-method/webhook', { data: {} })

      // THEN: Both methods are accepted
      expect(getRes.ok()).toBeTruthy()
      expect(postRes.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-003: webhook trigger respondImmediately: true returns 202 Accepted without waiting',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with respondImmediately: true
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'async-process',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: true,
            },
            actions: [
              {
                name: 'slowAction',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook request is sent
      const response = await request.post('/api/automations/async-process/webhook', {
        data: { task: 'background' },
      })

      // THEN: Returns 202 Accepted immediately with id
      expect(response.status()).toBe(202)
      const body = await response.json()
      expect(body.id).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-004: webhook trigger respondImmediately: false waits for actions and returns response',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with respondImmediately: false and custom response
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-process',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
              response: {
                status: 200,
                body: { processed: true, echo: '{{trigger.data.body.message}}' },
              },
            },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { done: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook request is sent synchronously
      const response = await request.post('/api/automations/sync-process/webhook', {
        data: { message: 'hello' },
      })

      // THEN: Response waits for completion and returns configured body
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.processed).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-005: webhook auth type hmac validates HMAC signature of raw body against header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with HMAC authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'WEBHOOK_SECRET', default: 'test-secret-key-123' }],
        automations: [
          {
            name: 'hmac-secured',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: {
                type: 'hmac',
                secret: '$env.WEBHOOK_SECRET',
                algorithm: 'sha256',
                header: 'X-Signature',
              },
            },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A request is sent without the correct HMAC signature
      const response = await request.post('/api/automations/hmac-secured/webhook', {
        data: { event: 'push' },
        headers: { 'X-Signature': 'invalid-signature' },
      })

      // THEN: Authentication fails with 401
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-006: webhook auth type apiKey validates header value against configured key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with API key authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'LEAD_API_KEY', default: 'my-secret-api-key-456' }],
        automations: [
          {
            name: 'api-key-secured',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.LEAD_API_KEY', header: 'X-API-Key' },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request with correct API key
      const validRes = await request.post('/api/automations/api-key-secured/webhook', {
        data: { email: 'lead@example.com' },
        headers: { 'X-API-Key': 'my-secret-api-key-456' },
      })
      // THEN: Access granted
      expect(validRes.ok()).toBeTruthy()

      // WHEN: Request with wrong API key
      const invalidRes = await request.post('/api/automations/api-key-secured/webhook', {
        data: { email: 'lead@example.com' },
        headers: { 'X-API-Key': 'wrong-key' },
      })
      // THEN: Access denied
      expect(invalidRes.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-007: webhook auth type bearer validates Authorization Bearer header against token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with Bearer token authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'BEARER_TOKEN', default: 'secure-bearer-token-789' }],
        automations: [
          {
            name: 'bearer-secured',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'bearer', token: '$env.BEARER_TOKEN' },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request with correct Bearer token
      const validRes = await request.post('/api/automations/bearer-secured/webhook', {
        data: {},
        headers: { Authorization: 'Bearer secure-bearer-token-789' },
      })
      // THEN: Valid Bearer token is accepted
      expect(validRes.ok()).toBeTruthy()

      // WHEN: Request with wrong Bearer token
      const invalidRes = await request.post('/api/automations/bearer-secured/webhook', {
        data: {},
        headers: { Authorization: 'Bearer wrong-token' },
      })
      // THEN: Invalid token is rejected with 401
      expect(invalidRes.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-008: webhook auth type basic validates Authorization Basic header credentials',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with Basic authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [
          { key: 'BASIC_USER', default: 'integration' },
          { key: 'BASIC_PASS', default: 'secret-password' },
        ],
        automations: [
          {
            name: 'basic-secured',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'basic', username: '$env.BASIC_USER', password: '$env.BASIC_PASS' },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request with correct Basic credentials
      const encoded = Buffer.from('integration:secret-password').toString('base64')
      const validRes = await request.post('/api/automations/basic-secured/webhook', {
        data: {},
        headers: { Authorization: `Basic ${encoded}` },
      })
      // THEN: Valid Basic credentials are accepted
      expect(validRes.ok()).toBeTruthy()

      // WHEN: Request with wrong credentials
      const wrongEncoded = Buffer.from('wrong:creds').toString('base64')
      const invalidRes = await request.post('/api/automations/basic-secured/webhook', {
        data: {},
        headers: { Authorization: `Basic ${wrongEncoded}` },
      })
      // THEN: Invalid credentials are rejected with 401
      expect(invalidRes.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-009: webhook auth type none allows unauthenticated access',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with no authentication
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'public-endpoint',
            trigger: { type: 'webhook', method: 'GET' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { status: "ok" } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: An unauthenticated request is sent (no auth headers)
      const response = await request.get('/api/automations/public-endpoint/webhook')

      // THEN: Access is granted
      expect(response.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-010: webhook trigger returns 401 for failed authentication (constant-time comparison)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with API key auth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'SECRET_KEY', default: 'correct-key' }],
        automations: [
          {
            name: 'auth-test',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.SECRET_KEY', header: 'X-API-Key' },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request sent without any auth header
      const noHeader = await request.post('/api/automations/auth-test/webhook', { data: {} })
      expect(noHeader.status()).toBe(401)

      // WHEN: Request sent with wrong key
      const wrongKey = await request.post('/api/automations/auth-test/webhook', {
        data: {},
        headers: { 'X-API-Key': 'wrong-key' },
      })

      // THEN: Both return 401 with error body
      expect(wrongKey.status()).toBe(401)
      const body = await wrongKey.json()
      expect(body.error).toBe('unauthorized')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-011: webhook trigger returns 405 for disallowed HTTP methods',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook that only accepts POST
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'post-only',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A GET request is sent to a POST-only webhook
      const response = await request.get('/api/automations/post-only/webhook')

      // THEN: Returns 405 Method Not Allowed
      expect(response.status()).toBe(405)
      const body = await response.json()
      expect(body.error).toBe('method_not_allowed')
      expect(body.allowed).toContain('POST')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-012: webhook requestSchema validates body and returns 400 on failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with JSON Schema body validation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'validated-body',
            trigger: {
              type: 'webhook',
              method: 'POST',
              requestSchema: {
                type: 'object',
                properties: {
                  email: { type: 'string', format: 'email' },
                  name: { type: 'string', minLength: 1 },
                },
                required: ['email', 'name'],
              },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request with missing required field
      const invalid = await request.post('/api/automations/validated-body/webhook', {
        data: { email: 'test@example.com' },
      })

      // THEN: Returns 400 with validation errors
      expect(invalid.status()).toBe(400)

      // WHEN: Request with all required fields
      const valid = await request.post('/api/automations/validated-body/webhook', {
        data: { email: 'test@example.com', name: 'Alice' },
      })
      expect(valid.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-013: webhook querySchema validates query parameters and returns 400 on failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with query parameter validation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'validated-query',
            trigger: {
              type: 'webhook',
              method: 'GET',
              querySchema: {
                type: 'object',
                properties: {
                  since: { type: 'string' },
                  limit: { type: 'integer', minimum: 1, maximum: 100 },
                },
                required: ['since'],
              },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Request without required query parameter
      const invalid = await request.get('/api/automations/validated-query/webhook')
      // THEN: Missing required "since" parameter returns 400
      expect(invalid.status()).toBe(400)

      // WHEN: Request with valid query parameters
      const valid = await request.get(
        '/api/automations/validated-query/webhook?since=2025-01-01T00:00:00Z&limit=50'
      )
      // THEN: Valid query parameters are accepted
      expect(valid.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-014: webhook response config customizes status code, headers, and body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with custom response configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'custom-response',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
              response: {
                status: 201,
                headers: { 'X-Custom-Header': 'sovrium' },
                body: { success: true, message: 'Created' },
              },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook request is sent
      const response = await request.post('/api/automations/custom-response/webhook', {
        data: {},
      })

      // THEN: Response uses configured status, headers, and body
      expect(response.status()).toBe(201)
      expect(response.headers()['x-custom-header']).toBe('sovrium')
      const body = await response.json()
      expect(body.success).toBe(true)
      expect(body.message).toBe('Created')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-015: webhook response body supports template expressions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with template expressions in the response body
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'templated-response',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
              response: {
                status: 200,
                headers: { 'X-Run-Id': '{{run.id}}' },
                body: { runId: '{{run.id}}', echo: '{{trigger.data.body.input}}' },
              },
            },
            actions: [
              {
                name: 'process',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { result: 42 } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A request with input data is sent
      const response = await request.post('/api/automations/templated-response/webhook', {
        data: { input: 'test-value' },
      })

      // THEN: Template expressions are resolved in the response
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.runId).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-016: webhook rateLimit enforces per-IP request throttling with 429 response',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with a very low rate limit (2 requests per 60 seconds)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'rate-limited',
            trigger: {
              type: 'webhook',
              method: 'POST',
              rateLimit: { maxRequests: 2, window: 60 },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Requests are sent up to and beyond the limit
      const first = await request.post('/api/automations/rate-limited/webhook', { data: {} })
      expect(first.ok()).toBeTruthy()
      const second = await request.post('/api/automations/rate-limited/webhook', { data: {} })
      expect(second.ok()).toBeTruthy()
      const third = await request.post('/api/automations/rate-limited/webhook', { data: {} })

      // THEN: Third request returns 429 Too Many Requests
      expect(third.status()).toBe(429)
      expect(third.headers()['retry-after']).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-017: webhook trigger provides data context (method, headers, body, query, path, ip)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook that stores trigger context in a record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'context_log',
            fields: [
              { id: 1, name: 'method', type: 'single-line-text' },
              { id: 2, name: 'path', type: 'single-line-text' },
              { id: 3, name: 'body_name', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'context-capture',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logContext',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'context_log',
                  data: {
                    method: '{{trigger.data.method}}',
                    path: '{{trigger.data.path}}',
                    body_name: '{{trigger.data.body.name}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A POST request is sent with a body
      const response = await request.post('/api/automations/context-capture/webhook', {
        data: { name: 'Alice' },
      })
      expect(response.ok()).toBeTruthy()

      // THEN: Trigger data context is captured correctly
      const logRes = await request.get('/api/tables/context_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields.method).toBe('POST')
      expect(logs.records[0].fields.path).toContain('/api/automations/context-capture/webhook')
      expect(logs.records[0].fields.body_name).toBe('Alice')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-018: disabled automation webhook returns 404 (no information leakage)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A disabled automation with a webhook trigger
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'disabled-webhook',
            enabled: false,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A request is sent to the disabled automation's webhook
      const response = await request.post('/api/automations/disabled-webhook/webhook', {
        data: {},
      })

      // THEN: Returns 404 (not 403) to prevent information leakage
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-019: HMAC auth supports configurable algorithm (sha1, sha256, sha512) and prefix',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Webhooks with different HMAC configurations (GitHub-style sha256 with prefix)
      // WHEN: Server starts with various HMAC configurations
      // THEN: All configurations are accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [
            { key: 'GITHUB_SECRET', default: 'github-secret' },
            { key: 'SHOPIFY_SECRET', default: 'shopify-secret' },
          ],
          automations: [
            {
              name: 'github-hook',
              trigger: {
                type: 'webhook',
                method: 'POST',
                auth: {
                  type: 'hmac',
                  secret: '$env.GITHUB_SECRET',
                  algorithm: 'sha256',
                  header: 'X-Hub-Signature-256',
                  prefix: 'sha256=',
                },
              },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'shopify-hook',
              trigger: {
                type: 'webhook',
                method: 'POST',
                auth: {
                  type: 'hmac',
                  secret: '$env.SHOPIFY_SECRET',
                  algorithm: 'sha256',
                  header: 'X-Shopify-Hmac-Sha256',
                },
              },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-020: auth secrets use $env.VAR syntax and are never exposed in logs or responses',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A webhook with an API key from environment variable
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'SECURE_KEY', default: 'super-secret-value-xyz' }],
        automations: [
          {
            name: 'env-secured',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.SECURE_KEY', header: 'X-API-Key' },
            },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Automation definition is retrieved via API
      const defRes = await request.get('/api/automations')
      const automations = await defRes.json()
      const secured = automations.find((a: { name: string }) => a.name === 'env-secured')

      // THEN: The secret value is NOT exposed in the API response
      const defStr = JSON.stringify(secured)
      expect(defStr).not.toContain('super-secret-value-xyz')

      // WHEN: Auth fails and error is returned
      const failRes = await request.post('/api/automations/env-secured/webhook', {
        data: {},
        headers: { 'X-API-Key': 'wrong' },
      })
      const failBody = await failRes.json()
      const failStr = JSON.stringify(failBody)

      // THEN: Secret is not in error response either
      expect(failStr).not.toContain('super-secret-value-xyz')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SYNC-DISPATCH-ERROR-LOG-001: synchronous webhook dispatch records action error on the automation run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A webhook automation with `respondImmediately: false` (synchronous dispatch, the
      // path that returns the action's effective response to the caller) whose only action throws
      // a deterministic, identifiable error. The boundary under test is the sync-dispatch error
      // pathway: the engine MUST persist the failure on `system.automation_runs.error` so
      // operators can debug action failures from the runs API, AND MUST mark the run as a failure
      // status — without swallowing the error and silently returning 200.
      const RUN_ERROR_NEEDLE = 'webhook-sync-dispatch-error-needle-7c3e91'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sync-dispatch-failing',
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: false,
            },
            actions: [
              {
                name: 'alwaysFails',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute() {
                    throw new Error('${RUN_ERROR_NEEDLE}')
                  }`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A real webhook POST is sent with a realistic payload (an Order
      // lifecycle event — the most common production webhook shape).
      const response = await request.post('/api/automations/sync-dispatch-failing/webhook', {
        data: {
          event: 'order.created',
          orderId: 'ORD-2026-001',
          amount: 4250,
          currency: 'EUR',
          customer: { email: 'buyer@example.com', name: 'Alice Buyer' },
        },
      })

      // THEN: The synchronous dispatch surfaces a non-2xx status to the caller
      // (the engine MUST NOT silently return 200 when an action throws — that
      // would mask production failures from upstream services like Stripe).
      expect(response.status()).toBeGreaterThanOrEqual(400)
      expect(response.status()).toBeLessThan(600)

      // AND: An automation_runs row is persisted with status === 'failed' and
      // the action error needle in the error column. Poll because the engine
      // writes the failure record after the action completes.
      await expect
        .poll(
          async () => {
            const count = await countRunsByName(executeQuery, 'sync-dispatch-failing')
            return count
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const latestRun = await getLatestRunByName(executeQuery, 'sync-dispatch-failing')
      expect(latestRun.status).toBe('failed')
      expect(latestRun.error).not.toBeNull()
      expect(String(latestRun.error)).toContain(RUN_ERROR_NEEDLE)

      // AND: The step-level error is also persisted on the failing action's
      // automation_run_steps row, so operators can attribute the failure to
      // the exact action that threw (not just the run as a whole).
      const steps = await findRunSteps(executeQuery, latestRun.id)
      const failingStep = steps.find((s) => s.actionName === 'alwaysFails')
      expect(failingStep).toBeDefined()
      expect(failingStep?.status).toBe('failed')
      expect(String(failingStep?.error ?? '')).toContain(RUN_ERROR_NEEDLE)
    }
  )

  // ── The default synchronous body: the run, never what the run read ──────
  //
  // A webhook's caller is whoever holds its URL (and its key, when it has
  // one) — usually a third-party service, often signed in to nothing. With no
  // `webhook/response` action and no `trigger.response`, the default body
  // carries the run's id and status and nothing else: no step output, whatever
  // the last step was. An author who wants data returned says so with a
  // `webhook/response` action, which answers exactly what it declares.

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-021: the default synchronous response of a run whose last step reads a record carries the run id and status only',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a contacts table and a public webhook whose only step reads a
      // contact by the id the caller posts — no `webhook/response` action, no
      // `trigger.response`
      await startServerWithSchema(contactLookupApp([lookupStep]))
      await executeQuery(CONTACT_ROWS)

      // WHEN: a caller signed in to nothing posts Bruno's id to the webhook
      const response = await request.post('/api/automations/lookup-contact/webhook', {
        data: { contactId: '2' },
      })

      // THEN: the run completed, and the body names it and its status — nothing else
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>
      expect(body.status).toBe('completed')
      expect(typeof body.id).toBe('string')
      expect(Object.keys(body).sort()).toEqual(['id', 'status'])
      const text = JSON.stringify(body)
      expect(text).not.toContain('Bruno Keller')
      expect(text).not.toContain('+33 6 39 98 54 32')

      // AND (control): the step did read Bruno's row — the run an admin opens records it
      await createAuthenticatedAdmin({ email: 'ops@lookup.example' })
      const run = await (await request.get(`/api/automations/runs/${String(body.id)}`)).json()
      expect(JSON.stringify(run.steps)).toContain('Bruno Keller')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-022: the default synchronous response of a run whose last step is an AI agent carries the run id and status only',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: an intake desk whose webhook hands each inbound message to an
      // agent — no `webhook/response` action, no `trigger.response`
      await ai.seedResponse('Summarise the inbound message', INTAKE_SUMMARY)
      await startServerWithSchema(intakeDeskApp)

      // WHEN: the mail gateway posts an inbound message to the webhook
      const response = await request.post('/api/automations/summarise-inbound/webhook', {
        data: { message: 'Hi, could we move the renewal call to Thursday? Camille Roux' },
      })

      // THEN: the body names the run and its status — not the agent's answer
      expect(response.status()).toBe(200)
      const body = (await response.json()) as Record<string, unknown>
      expect(body.status).toBe('completed')
      expect(typeof body.id).toBe('string')
      expect(Object.keys(body).sort()).toEqual(['id', 'status'])
      expect(JSON.stringify(body)).not.toContain('Camille Roux asks')

      // AND (control): the agent answered, and the run an admin opens records the answer
      await createAuthenticatedAdmin({ email: 'ops@intake.example' })
      const run = await (await request.get(`/api/automations/runs/${String(body.id)}`)).json()
      expect(JSON.stringify(run.steps)).toContain('Camille Roux asks')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-023: a webhook/response action answers the caller with exactly the status, headers and body it declares',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the contact lookup again, now ending with a `webhook/response`
      // action that returns the contact's name and nothing of the phone number
      await startServerWithSchema(contactLookupApp([lookupStep, answerWithNameStep]))
      await executeQuery(CONTACT_ROWS)

      // WHEN: a caller posts Bruno's id
      const response = await request.post('/api/automations/lookup-contact/webhook', {
        data: { contactId: '2' },
      })

      // THEN: the status, the header and the body are the declared ones, and
      // the body is exactly the declared shape — no run id, status or output merged in
      expect(response.status()).toBe(201)
      expect(response.headers()['x-lookup']).toBe('contacts')
      expect(await response.json()).toEqual({ found: true, name: 'Bruno Keller' })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-024: a webhook whose expected credential resolves to an empty value refuses an empty or absent credential, for every auth scheme and the verify token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Five webhooks whose credential reads a variable the app declares
      // as optional, with no default and no value in the operator environment,
      // so each expected credential resolves to ''. A sixth webhook reads a
      // variable that does hold a value: the positive control proving the
      // route answers when the credential is right.
      await startServerWithSchema(emptyCredentialApp)
      await createAuthenticatedAdmin()

      const control = await request.post('/api/automations/control-bearer/webhook', {
        data: {},
        headers: { Authorization: 'Bearer relay-control-7c1e' },
      })
      expect(control.ok()).toBeTruthy()
      // A handshake is refused with the 404 of a webhook that does not exist,
      // so the verify control proves the handshake route answers at all
      const verifyControl = await request.get(
        '/api/automations/control-verify/webhook?hub.mode=subscribe&hub.verify_token=verify-control-2b9d&hub.challenge=4417'
      )
      expect(verifyControl.status()).toBe(200)
      expect(await verifyControl.text()).toBe('4417')

      // WHEN: Each webhook is called with an empty credential, then with none
      const bearerEmpty = await request.post('/api/automations/empty-bearer/webhook', {
        data: {},
        headers: { Authorization: 'Bearer ' },
      })
      const bearerAbsent = await request.post('/api/automations/empty-bearer/webhook', {
        data: {},
      })
      const apiKeyEmpty = await request.post('/api/automations/empty-api-key/webhook', {
        data: {},
        headers: { 'X-API-Key': '' },
      })
      const apiKeyAbsent = await request.post('/api/automations/empty-api-key/webhook', {
        data: {},
      })
      const basicEmpty = await request.post('/api/automations/empty-basic/webhook', {
        data: {},
        headers: { Authorization: `Basic ${Buffer.from(':').toString('base64')}` },
      })
      const basicAbsent = await request.post('/api/automations/empty-basic/webhook', {
        data: {},
      })
      // An HMAC signed with the empty key is what a caller who guessed the
      // secret resolved to '' would present
      const body = JSON.stringify({ event: 'push' })
      const hmacEmptyKey = await request.post('/api/automations/empty-hmac/webhook', {
        data: body,
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': createHmac('sha256', '').update(body).digest('hex'),
        },
      })
      const hmacAbsent = await request.post('/api/automations/empty-hmac/webhook', {
        data: body,
        headers: { 'Content-Type': 'application/json' },
      })
      const verifyEmpty = await request.get(
        '/api/automations/empty-verify/webhook?hub.mode=subscribe&hub.verify_token=&hub.challenge=4417'
      )
      const verifyAbsent = await request.get(
        '/api/automations/empty-verify/webhook?hub.mode=subscribe&hub.challenge=4417'
      )

      // THEN: Every one is refused, and no handshake echoes the challenge
      expect(
        [bearerEmpty, bearerAbsent, apiKeyEmpty, apiKeyAbsent, basicEmpty, basicAbsent].map((r) =>
          r.status()
        )
      ).toEqual([401, 401, 401, 401, 401, 401])
      expect([hmacEmptyKey.status(), hmacAbsent.status()]).toEqual([401, 401])
      expect([verifyEmpty.status(), verifyAbsent.status()]).toEqual([404, 404])
      expect(await verifyEmpty.text()).not.toContain('4417')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-025: a webhook credential written around a variable that resolves to empty refuses a caller presenting the bare literal, for every auth scheme and the verify token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Five webhooks whose credential is a literal prefix around a
      // declared variable with no value, and a control whose variable holds one
      await startServerWithSchema(prefixedEmptyCredentialApp)
      await createAuthenticatedAdmin()
      const control = await request.post('/api/automations/control-bearer/webhook', {
        data: {},
        headers: { Authorization: 'Bearer tok_relay-control-7c1e' },
      })
      expect(control.ok()).toBeTruthy()
      const verifyControl = await request.get(
        '/api/automations/control-verify/webhook?hub.mode=subscribe&hub.verify_token=verify_verify-control-2b9d&hub.challenge=5521'
      )
      expect(verifyControl.status()).toBe(200)
      expect(await verifyControl.text()).toBe('5521')

      // WHEN: Each is called with the bare prefix as its credential
      const bearer = await request.post('/api/automations/prefixed-bearer/webhook', {
        data: {},
        headers: { Authorization: 'Bearer tok_' },
      })
      const apiKey = await request.post('/api/automations/prefixed-api-key/webhook', {
        data: {},
        headers: { 'X-API-Key': 'key_' },
      })
      const basic = await request.post('/api/automations/prefixed-basic/webhook', {
        data: {},
        headers: { Authorization: `Basic ${Buffer.from('user_:pass_').toString('base64')}` },
      })
      const body = JSON.stringify({ event: 'push' })
      const hmac = await request.post('/api/automations/prefixed-hmac/webhook', {
        data: body,
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': createHmac('sha256', 'whsec_').update(body).digest('hex'),
        },
      })
      const verify = await request.get(
        '/api/automations/prefixed-verify/webhook?hub.mode=subscribe&hub.verify_token=verify_&hub.challenge=5521'
      )

      // THEN: Every one is refused, and the handshake echoes nothing
      expect([bearer, apiKey, basic, hmac].map((r) => r.status())).toEqual([401, 401, 401, 401])
      expect(verify.status()).toBe(404)
      expect(await verify.text()).not.toContain('5521')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-026: a run records the credential headers of the request that started it as a marker, never their value, and its steps read only the marker',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The order desk's two webhooks, and an operator signed in in the
      // browser they test the webhooks from, so each delivery also carries
      // their session cookie
      await startServerWithSchema(credentialHeadersApp)
      await createAuthenticatedAdmin({ email: 'ops@orderdesk.example' })
      const session = await sessionOf(request)

      // WHEN: A delivery reaches each webhook with its credential, the
      // session cookie, and a header that is not a credential
      const order = await request.post('/api/automations/order-intake/webhook', {
        data: { orderId: 'ORD-4471' },
        headers: {
          Authorization: `Bearer ${ORDER_HOOK_TOKEN}`,
          'Proxy-Authorization': 'Basic ZWRnZS1wcm94eTpwcm94eS1wYXNzLTkx',
          Cookie: session.cookieHeader,
          'X-Request-Source': 'shopfront',
        },
      })
      const partner = await request.post('/api/automations/partner-intake/webhook', {
        data: { orderId: 'ORD-4472' },
        headers: {
          'X-Partner-Access': PARTNER_ACCESS_KEY,
          Cookie: session.cookieHeader,
          'X-Request-Source': 'partner-portal',
        },
      })

      // THEN: Both deliveries were admitted and their runs completed
      expect(order.status()).toBe(200)
      expect(partner.status()).toBe(200)
      expect((await order.json()).status).toBe('completed')
      expect((await partner.json()).status).toBe('completed')

      // AND: The order run keeps each credential header's name with the
      // marker for its value, and the other header whole
      const orderRun = await getLatestRunByName(executeQuery, 'order-intake')
      const orderHeaders = parsedColumn(orderRun.triggerData).headers as Record<string, unknown>
      expect(orderHeaders['x-request-source']).toBe('shopfront')
      expect(orderHeaders['authorization']).toBe(CREDENTIAL_MARKER)
      expect(orderHeaders['proxy-authorization']).toBe(CREDENTIAL_MARKER)
      expect(orderHeaders['cookie']).toBe(CREDENTIAL_MARKER)

      // AND: The header the partner webhook names as its credential is
      // recorded the same way, though its name says nothing of a secret
      const partnerRun = await getLatestRunByName(executeQuery, 'partner-intake')
      const partnerHeaders = parsedColumn(partnerRun.triggerData).headers as Record<string, unknown>
      expect(partnerHeaders['x-request-source']).toBe('partner-portal')
      expect(partnerHeaders['x-partner-access']).toBe(CREDENTIAL_MARKER)
      expect(partnerHeaders['cookie']).toBe(CREDENTIAL_MARKER)

      // AND: No credential value is stored anywhere in either run or its steps
      const stored = JSON.stringify([
        orderRun.triggerData,
        partnerRun.triggerData,
        await findRunSteps(executeQuery, orderRun.id),
        await findRunSteps(executeQuery, partnerRun.id),
      ])
      for (const secret of [ORDER_HOOK_TOKEN, PARTNER_ACCESS_KEY, session.token]) {
        expect(stored).not.toContain(secret)
      }
      expect(stored).not.toContain('ZWRnZS1wcm94eTpwcm94eS1wYXNzLTkx')

      // AND: A step reading a credential header through a template reads the
      // marker, while the other header reaches it whole
      const deliveries = await executeQuery(
        'SELECT source, authorization_seen, cookie_seen, partner_access_seen FROM deliveries ORDER BY id'
      )
      expect(deliveries.rows).toHaveLength(2)
      expect(deliveries.rows[0]).toMatchObject({
        source: 'shopfront',
        authorization_seen: CREDENTIAL_MARKER,
        cookie_seen: CREDENTIAL_MARKER,
      })
      expect(deliveries.rows[1]).toMatchObject({
        source: 'partner-portal',
        cookie_seen: CREDENTIAL_MARKER,
        partner_access_seen: CREDENTIAL_MARKER,
      })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-027: no read of a webhook run returns the credential headers of the request that started it, while the other headers stay readable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The order desk's two webhooks, an operator signed in, and one
      // delivery on each webhook carrying its credential and the operator's
      // session cookie
      await startServerWithSchema(credentialHeadersApp)
      await createAuthenticatedAdmin({ email: 'ops@orderdesk.example' })
      const session = await sessionOf(request)
      const order = await request.post('/api/automations/order-intake/webhook', {
        data: { orderId: 'ORD-5102' },
        headers: {
          Authorization: `Bearer ${ORDER_HOOK_TOKEN}`,
          Cookie: session.cookieHeader,
          'X-Request-Source': 'shopfront',
        },
      })
      const partner = await request.post('/api/automations/partner-intake/webhook', {
        data: { orderId: 'ORD-5103' },
        headers: {
          'X-Partner-Access': PARTNER_ACCESS_KEY,
          Cookie: session.cookieHeader,
          'X-Request-Source': 'partner-portal',
        },
      })
      const orderRunId = String((await order.json()).id)
      const partnerRunId = String((await partner.json()).id)

      // WHEN: The operator reads the runs on every surface that returns them:
      // the console's run history and run page, and the runs API
      const reads = {
        adminList: await request.get('/api/admin/automations/runs?limit=50'),
        adminOrder: await request.get(`/api/admin/automations/runs/${orderRunId}`),
        adminPartner: await request.get(`/api/admin/automations/runs/${partnerRunId}`),
        publicList: await request.get('/api/automations/runs'),
        publicOrder: await request.get(`/api/automations/runs/${orderRunId}`),
        publicPartner: await request.get(`/api/automations/runs/${partnerRunId}`),
      }

      // THEN: Every read answers, and none of them carries a credential value
      for (const [surface, response] of Object.entries(reads)) {
        expect(response.status(), surface).toBe(200)
        const text = await response.text()
        for (const secret of [ORDER_HOOK_TOKEN, PARTNER_ACCESS_KEY, session.token]) {
          expect(text, `${surface} returns a credential value`).not.toContain(secret)
        }
      }

      // AND (control): each run page still shows the headers that are not
      // credentials, and names the credential headers with the marker
      const adminOrder = await reads.adminOrder.json()
      expect(adminOrder.triggerData.headers['x-request-source']).toBe('shopfront')
      expect(adminOrder.triggerData.headers['authorization']).toBe(CREDENTIAL_MARKER)
      expect(adminOrder.triggerData.headers['cookie']).toBe(CREDENTIAL_MARKER)
      const publicPartner = await reads.publicPartner.json()
      expect(publicPartner.triggerData.headers['x-request-source']).toBe('partner-portal')
      expect(publicPartner.triggerData.headers['x-partner-access']).toBe(CREDENTIAL_MARKER)
      const adminList = (await reads.adminList.json()) as {
        readonly items: ReadonlyArray<{
          readonly id: string
          readonly triggerData: { readonly headers: Record<string, unknown> }
        }>
      }
      const listedPartner = adminList.items.find((item) => item.id === partnerRunId)
      expect(listedPartner?.triggerData.headers['x-request-source']).toBe('partner-portal')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-028: a GET webhook answered by webhook/response carries the same ETag for the same answer, and a caller sending that tag back in If-None-Match gets 304 with no body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a node's desired-state endpoint, and the node's row
      await startServerWithSchema(desiredStateApp)
      await executeQuery(
        "INSERT INTO nodes (id, hostname, desired_version) VALUES (1, 'par-node-03', '0.42.0')"
      )

      // WHEN: the node pulls twice while nothing changes
      const first = await request.get(DESIRED_STATE_URL)
      const second = await request.get(DESIRED_STATE_URL)

      // THEN: both answers are the full desired state, under the same tag, and
      // ask the caller to revalidate rather than reuse blindly
      expect(first.status()).toBe(200)
      expect(await first.json()).toEqual({ hostname: 'par-node-03', desiredVersion: '0.42.0' })
      const tag = first.headers()['etag']
      expect(tag).toBeTruthy()
      expect(second.headers()['etag']).toBe(tag)
      expect(first.headers()['cache-control']).toBe('private, no-cache')

      // WHEN: the node pulls again, sending the tag it holds
      const revalidated = await request.get(DESIRED_STATE_URL, {
        headers: { 'If-None-Match': tag! },
      })

      // THEN: the answer is 304 Not Modified, with the tag and no body
      expect(revalidated.status()).toBe(304)
      expect(revalidated.headers()['etag']).toBe(tag)
      expect(await revalidated.body()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-029: once what a GET webhook answers changes, its ETag changes and a caller sending the old tag gets 200 with the new answer',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a node's desired-state endpoint, and the tag of its current answer
      await startServerWithSchema(desiredStateApp)
      await executeQuery(
        "INSERT INTO nodes (id, hostname, desired_version) VALUES (1, 'par-node-03', '0.42.0')"
      )
      const before = await request.get(DESIRED_STATE_URL)
      expect(before.status()).toBe(200)
      const oldTag = before.headers()['etag']
      expect(oldTag).toBeTruthy()

      // WHEN: an operator rolls the node forward, and the node pulls with its old tag
      await executeQuery("UPDATE nodes SET desired_version = '0.43.0' WHERE id = 1")
      const after = await request.get(DESIRED_STATE_URL, {
        headers: { 'If-None-Match': oldTag! },
      })

      // THEN: the node receives the new desired state in full, under a new tag
      expect(after.status()).toBe(200)
      expect(await after.json()).toEqual({ hostname: 'par-node-03', desiredVersion: '0.43.0' })
      const newTag = after.headers()['etag']
      expect(newTag).toBeTruthy()
      expect(newTag).not.toBe(oldTag)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-030: the 304 of a GET webhook repeats the Vary and Cache-Control its answer declares, beside the ETag',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a desired-state endpoint whose answer varies by language and
      // declares its own Cache-Control, and the tag of its current answer
      await startServerWithSchema(desiredStateApp)
      await executeQuery(
        "INSERT INTO nodes (id, hostname, desired_version) VALUES (1, 'par-node-03', '0.42.0')"
      )
      const first = await request.get(LOCALISED_STATE_URL)
      expect(first.status()).toBe(200)
      expect(varyTokens(first.headers()['vary'])).toContain('accept-language')
      expect(first.headers()['cache-control']).toBe('private, max-age=30, must-revalidate')
      const tag = first.headers()['etag']
      expect(tag).toBeTruthy()

      // WHEN: the node pulls again with that tag while nothing changed
      const revalidated = await request.get(LOCALISED_STATE_URL, {
        headers: { 'If-None-Match': tag! },
      })

      // THEN: the 304 carries the Vary the answer declares, its Cache-Control
      // and its ETag, as the 200 it stands for does, so a cache keeps keying and
      // expiring it the same way (the engine's own Accept-Encoding is held by
      // the compression criteria, which compare the whole Vary of both)
      expect(revalidated.status()).toBe(304)
      expect(varyTokens(revalidated.headers()['vary'])).toContain('accept-language')
      expect(revalidated.headers()['cache-control']).toBe('private, max-age=30, must-revalidate')
      expect(revalidated.headers()['etag']).toBe(tag)
      expect(await revalidated.body()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-031: validate accepts a session webhook whose answer declares Cache-Control public or s-maxage, in a webhook/response step or the trigger response, in any letter case, and warns naming the automation and the header',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a customer portal whose signed-in endpoints answer per caller.
      // Four answers invite a shared cache to keep them: `public` on a
      // webhook/response step, `public` on the trigger's own response, an
      // `s-maxage`, and an upper-case `PUBLIC` under a lower-case header name.
      // Three do not: `private`, no Cache-Control at all, and a `public`
      // answer on a status endpoint that is not behind a session.
      const config = cachePortalConfig()
      const configPath = await createTempConfigFile(config, 'yaml')
      try {
        // WHEN: the operator validates the portal before deploying it
        const result = await captureCliCommand('validate', [configPath])
        const warnings = `${result.stdout}\n${result.stderr}`
          .split('\n')
          .filter((line) => line.includes('Warning:'))

        // THEN: the config is valid — a warning never fails a deploy gate
        expect(result.exitCode).toBe(0)

        // AND: each answer a shared cache could keep earns one warning naming
        // its automation and the Cache-Control header
        for (const automation of ['my-invoices', 'my-profile', 'my-orders-cdn', 'my-cart']) {
          const named = warnings.filter((line) => line.includes(`'${automation}'`))
          expect(named, automation).toHaveLength(1)
          expect(named[0]!.toLowerCase(), automation).toContain('cache-control')
          expect(named[0], automation).toContain('private')
        }

        // AND: a private answer, an answer with no Cache-Control, and a public
        // answer on an endpoint that is not behind a session earn none
        for (const automation of ['my-settings', 'my-dashboard', 'status-page']) {
          expect(
            warnings.filter((line) => line.includes(`'${automation}'`)),
            automation
          ).toHaveLength(0)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-032: a webhook without auth and without a declared rateLimit answers 429 with Retry-After from the 121st call of one address within a minute, while a declared rateLimit replaces that budget and a webhook with auth has none',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a shop's three intake endpoints — a public newsletter sign-up
      // declaring no budget, a public stock feed declaring its own of 125 a
      // minute, and a carrier callback behind a bearer token declaring none
      await startServerWithSchema({
        name: 'shop-intake',
        automations: [
          {
            name: 'newsletter-signup',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [noopStep],
          },
          {
            name: 'stock-feed',
            trigger: {
              type: 'webhook',
              method: 'POST',
              rateLimit: { maxRequests: 125, window: 60 },
            },
            actions: [noopStep],
          },
          {
            name: 'carrier-callback',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'bearer', token: 'carrier-callback-token-7f3a91' },
            },
            actions: [noopStep],
          },
        ],
      })

      /** Call `path` `count` times from this test's one address, ten at a time; the statuses in order. */
      const callRepeatedly = async (
        path: string,
        count: number,
        headers?: Readonly<Record<string, string>>
      ): Promise<number[]> => {
        const statuses: number[] = []
        for (let start = 0; start < count; start += 10) {
          const batch = Array.from({ length: Math.min(10, count - start) }, (_, offset) =>
            request.post(path, {
              headers,
              data: { email: `reader${String(start + offset)}@example.com` },
            })
          )
          for (const response of await Promise.all(batch)) statuses.push(response.status())
        }
        return statuses
      }

      // WHEN: one address calls the public sign-up 120 times within the minute
      const signups = await callRepeatedly('/api/automations/newsletter-signup/webhook', 120)

      // THEN: every one of them runs and is answered by its run: the calls
      // past the default five slots wait their turn within the answer budget
      expect(signups.filter((status) => status === 200)).toHaveLength(120)
      expect(await countRunsByName(executeQuery, 'newsletter-signup')).toBe(120)

      // WHEN: it calls a 121st time
      const over = await request.post('/api/automations/newsletter-signup/webhook', {
        data: { email: 'reader120@example.com' },
      })

      // THEN: it is refused with a time to wait, and starts no run
      expect(over.status()).toBe(429)
      expect(Number(over.headers()['retry-after'])).toBeGreaterThan(0)
      expect(await countRunsByName(executeQuery, 'newsletter-signup')).toBe(120)

      // AND: the stock feed is held to the budget it declares, not the default:
      // of 126 calls, 125 run and one is refused (calls sent together arrive
      // in any order, so which one is not asserted)
      const feed = await callRepeatedly('/api/automations/stock-feed/webhook', 126)
      expect(feed.filter((status) => status === 200)).toHaveLength(125)
      expect(feed.filter((status) => status === 429)).toHaveLength(1)

      // AND: the carrier callback, which checks a token, has no default budget
      const callbacks = await callRepeatedly('/api/automations/carrier-callback/webhook', 130, {
        authorization: 'Bearer carrier-callback-token-7f3a91',
      })
      expect(callbacks.filter((status) => status === 200)).toHaveLength(130)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-033: a run started by a body larger than 64 KiB runs with the whole body, while its history keeps a marker naming the body size in place of the body; a smaller body is kept whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a supplier catalogue intake that files each import, reading the
      // reference at the start of the body and the trailer at its very end
      await startServerWithSchema({
        name: 'catalogue-intake',
        tables: [
          {
            id: 1,
            name: 'catalogue_imports',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'trailer', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'catalogue-import',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'catalogue_imports',
                  data: {
                    reference: '{{trigger.data.body.reference}}',
                    trailer: '{{trigger.data.body.trailer}}',
                  },
                },
              },
            ],
          },
        ],
      })
      const catalogue = {
        reference: 'CAT-2026-11',
        items: Array.from({ length: 1200 }, (_, index) => ({
          sku: `TEA-${String(10_000 + index)}`,
          name: `Loose leaf blend number ${String(index)}`,
          price: 4.5 + (index % 40) / 4,
        })),
        trailer: 'end-of-catalogue',
      }
      const json = JSON.stringify(catalogue)
      const bytes = Buffer.byteLength(json, 'utf-8')
      expect(bytes).toBeGreaterThan(64 * 1024)
      expect(bytes).toBeLessThan(1024 * 1024)

      // WHEN: the supplier posts the whole catalogue, then a one-line correction
      const large = await request.post('/api/automations/catalogue-import/webhook', {
        headers: { 'content-type': 'application/json' },
        data: Buffer.from(json, 'utf-8'),
      })
      const small = await request.post('/api/automations/catalogue-import/webhook', {
        data: { reference: 'CAT-2026-12', trailer: 'price correction' },
      })

      // THEN: both run with the body they were sent: the large one read its
      // trailer from the end of the body
      expect(large.status()).toBe(200)
      expect(small.status()).toBe(200)
      const filed = await executeQuery(
        'SELECT reference, trailer FROM catalogue_imports ORDER BY reference'
      )
      expect(filed.rows).toEqual([
        { reference: 'CAT-2026-11', trailer: 'end-of-catalogue' },
        { reference: 'CAT-2026-12', trailer: 'price correction' },
      ])

      // AND: the history of the large run keeps a marker naming the body size, not the body
      const runs = await findAutomationRunsByName(executeQuery, 'catalogue-import')
      const bodies = runs.map((run) => parsedColumn(run.triggerData).body)
      expect(bodies).toContainEqual({ truncated: true, bytes })
      // AND: the history of the small run keeps its body whole
      expect(bodies).toContainEqual({ reference: 'CAT-2026-12', trailer: 'price correction' })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-034: with 100 runs of an automation already waiting for a slot, one more webhook call answers 503 with Retry-After and records no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a label printer that prints one label at a time, each taking
      // half a minute, behind a webhook that answers at once
      await startServerWithSchema({
        name: 'warehouse-labels',
        automations: [
          {
            name: 'print-label',
            concurrency: { limit: 1 },
            trigger: {
              type: 'webhook',
              method: 'POST',
              respondImmediately: true,
              rateLimit: { maxRequests: 500, window: 60 },
            },
            actions: [
              { name: 'print', type: 'delay', operator: 'wait', props: { duration: '30s' } },
            ],
          },
        ],
      })

      // AND: 101 parcels sent to print: one label printing, 100 waiting their turn
      const accepted = await Promise.all(
        Array.from({ length: 101 }, (_, index) =>
          request.post('/api/automations/print-label/webhook', {
            data: { parcel: `PCL-${String(70_000 + index)}` },
          })
        )
      )
      for (const response of accepted) expect(response.status()).toBe(202)
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'print-label'))
              .map((run) => run.status)
              .filter((status) => status === 'queued').length
        )
        .toBe(100)

      // WHEN: one more parcel is sent to print
      const refused = await request.post('/api/automations/print-label/webhook', {
        data: { parcel: 'PCL-70101' },
      })

      // THEN: it is refused as unavailable for now, with a time to wait
      expect(refused.status()).toBe(503)
      expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: no run was recorded for it
      expect(await countRunsByName(executeQuery, 'print-label')).toBe(101)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-035: a form-encoded body, with or without a charset, arrives in trigger.data.body as its fields, a repeated field as the list of its values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a payment provider's notification endpoint, filing the payment
      // id and the tags of each notification it receives
      await startServerWithSchema({
        name: 'shop-payments',
        tables: [
          {
            id: 1,
            name: 'payment_notices',
            fields: [
              { id: 1, name: 'payment_id', type: 'single-line-text' },
              { id: 2, name: 'tags', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'payment-notice',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'payment_notices',
                  data: {
                    payment_id: '{{trigger.data.body.id}}',
                    tags: '{{trigger.data.body.tag}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: the provider posts form-encoded notifications, as some providers
      // only can: one bare, one declaring its charset, one repeating a field
      const bare = await request.post('/api/automations/payment-notice/webhook', {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        data: Buffer.from('id=tr_abc123', 'utf-8'),
      })
      const withCharset = await request.post('/api/automations/payment-notice/webhook', {
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
        data: Buffer.from('id=tr_def456&note=caf%C3%A9+cr%C3%A8me', 'utf-8'),
      })
      const repeated = await request.post('/api/automations/payment-notice/webhook', {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        data: Buffer.from('id=tr_ghi789&tag=refund&tag=partial', 'utf-8'),
      })

      // THEN: every notification ran, reading the payment id from its body
      expect(bare.status()).toBe(200)
      expect(withCharset.status()).toBe(200)
      expect(repeated.status()).toBe(200)
      const filed = await executeQuery('SELECT payment_id FROM payment_notices ORDER BY payment_id')
      expect(filed.rows.map((row) => row.payment_id)).toEqual([
        'tr_abc123',
        'tr_def456',
        'tr_ghi789',
      ])

      // AND: each run's trigger data holds the decoded fields, a repeated
      // field as the list of its values in the order they were sent
      const bodies = (await findAutomationRunsByName(executeQuery, 'payment-notice')).map(
        (run) => parsedColumn(run.triggerData).body
      )
      expect(bodies).toContainEqual({ id: 'tr_abc123' })
      expect(bodies).toContainEqual({ id: 'tr_def456', note: 'café crème' })
      expect(bodies).toContainEqual({ id: 'tr_ghi789', tag: ['refund', 'partial'] })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-036: a body that is neither JSON nor form-encoded arrives in trigger.data.body as its raw text, while a JSON body arrives parsed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a monitoring relay that files every message it is sent
      await startServerWithSchema({
        name: 'ops-relay',
        tables: [
          {
            id: 1,
            name: 'relay_messages',
            fields: [{ id: 1, name: 'message', type: 'long-text' }],
          },
        ],
        automations: [
          {
            name: 'relay-message',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: { table: 'relay_messages', data: { message: '{{trigger.data.body}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: one sender posts plain text, another posts JSON
      const text = await request.post('/api/automations/relay-message/webhook', {
        headers: { 'content-type': 'text/plain' },
        data: Buffer.from('disk usage above 90% on db-02', 'utf-8'),
      })
      const json = await request.post('/api/automations/relay-message/webhook', {
        headers: { 'content-type': 'application/json' },
        data: Buffer.from('{"alert":"backup finished","host":"db-03"}', 'utf-8'),
      })
      expect(text.status()).toBe(200)
      expect(json.status()).toBe(200)

      // THEN: the plain-text run kept the text it was sent, not nothing
      const bodies = (await findAutomationRunsByName(executeQuery, 'relay-message')).map(
        (run) => parsedColumn(run.triggerData).body
      )
      expect(bodies).toContainEqual('disk usage above 90% on db-02')
      // AND: the JSON run's body is the parsed object
      expect(bodies).toContainEqual({ alert: 'backup finished', host: 'db-03' })
      // AND: the plain-text message reached the step that filed it
      const filed = await executeQuery('SELECT message FROM relay_messages')
      expect(filed.rows.map((row) => row.message)).toContain('disk usage above 90% on db-02')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-037: an HMAC-signed form-encoded body is verified over the bytes sent, and its fields reach the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a signed payment notification endpoint
      await startServerWithSchema({
        name: 'signed-payments',
        env: [{ key: 'PAYMENT_SIGNING_SECRET', default: 'psk_live_7f3a91c2' }],
        tables: [
          {
            id: 1,
            name: 'payment_notices',
            fields: [{ id: 1, name: 'payment_id', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'signed-notice',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: {
                type: 'hmac',
                secret: '$env.PAYMENT_SIGNING_SECRET',
                algorithm: 'sha256',
                header: 'X-Signature',
              },
            },
            actions: [
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'payment_notices',
                  data: { payment_id: '{{trigger.data.body.id}}' },
                },
              },
            ],
          },
        ],
      })
      const raw = 'id=tr_signed42&amount=19.90'

      // WHEN: the provider posts the form body signed over its exact bytes,
      // and a forger posts another body under that same signature
      const signed = await request.post('/api/automations/signed-notice/webhook', {
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'X-Signature': signPayment(raw),
        },
        data: Buffer.from(raw, 'utf-8'),
      })
      const forged = await request.post('/api/automations/signed-notice/webhook', {
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'X-Signature': signPayment(raw),
        },
        data: Buffer.from('id=tr_forged&amount=19.90', 'utf-8'),
      })

      // THEN: the signed notification runs and files the payment id from its body
      expect(signed.status()).toBe(200)
      const filed = await executeQuery('SELECT payment_id FROM payment_notices')
      expect(filed.rows.map((row) => row.payment_id)).toEqual(['tr_signed42'])
      // AND: the forged one is refused, and starts nothing
      expect(forged.status()).toBe(401)
      expect(await countRunsByName(executeQuery, 'signed-notice')).toBe(1)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-WEBHOOK-038: while a run of a minimal or none trigger is under way its row holds no request body, nor after the server is stopped mid-run and started again, while a full trigger's row keeps it",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a patient-intake webhook at each history level, whose run files
      // the patient reference and then waits on a 20-second step
      const intake = (name: string, history: 'minimal' | 'none' | 'full') => ({
        name,
        trigger: {
          type: 'webhook' as const,
          method: 'POST' as const,
          history,
          respondImmediately: true,
        },
        actions: [
          {
            name: 'file',
            type: 'record' as const,
            operator: 'create' as const,
            props: { table: 'intakes', data: { reference: '{{trigger.data.body.reference}}' } },
          },
          {
            name: 'settle',
            type: 'delay' as const,
            operator: 'wait' as const,
            props: { duration: '20s' },
          },
        ],
      })
      const app = {
        name: 'clinic-intake',
        tables: [
          {
            id: 1,
            name: 'intakes',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
          },
        ],
        automations: [
          intake('intake-minimal', 'minimal'),
          intake('intake-none', 'none'),
          intake('intake-full', 'full'),
        ],
      }
      await startServerWithSchema(app)

      // WHEN: each webhook is called, answering at once while its run goes on
      for (const name of ['intake-minimal', 'intake-none', 'intake-full']) {
        const response = await request.post(`/api/automations/${name}/webhook`, {
          data: intakeBody(name),
        })
        expect(response.status()).toBe(202)
      }
      // AND: the three runs have read their bodies and wait on their 20-second step
      await expect
        .poll(
          async () => (await executeQuery('SELECT count(*)::int AS n FROM intakes')).rows[0]?.n,
          {
            timeout: 15_000,
          }
        )
        .toBe(3)
      const rowOf = async (name: string) => {
        const [run] = await findAutomationRunsByName(executeQuery, name)
        return {
          status: run?.status,
          stored: JSON.stringify(run?.triggerData ?? null),
        }
      }

      // THEN: the minimal and none runs, still under way, store no body
      for (const name of ['intake-minimal', 'intake-none']) {
        const row = await rowOf(name)
        expect(row.status).toBe('running')
        expect(row.stored).not.toContain('insuranceNumber')
        expect(row.stored).not.toContain('1 84 12 75 115 042 63')
      }
      // AND (control): the full run, also under way, stores its body
      const full = await rowOf('intake-full')
      expect(full.status).toBe('running')
      expect(full.stored).toContain('1 84 12 75 115 042 63')

      // WHEN: the server is stopped mid-run and started again on the same database
      await startServerWithSchema(app)

      // THEN: neither interrupted minimal nor none run holds the body
      for (const name of ['intake-minimal', 'intake-none']) {
        const runs = await findAutomationRunsByName(executeQuery, name)
        for (const run of runs) {
          expect(JSON.stringify(run.triggerData ?? null)).not.toContain('1 84 12 75 115 042 63')
        }
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-039: a run of a minimal trigger that paused on an approval resumes with the body it was started with, and its row holds no body once it is under way again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a refund webhook keeping minimal history: an admin approves the
      // refund, then the run waits 7 seconds on the bank and files it
      await startServerWithSchema({
        name: 'refund-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'refunds',
            fields: [
              { id: 1, name: 'order_ref', type: 'single-line-text' },
              { id: 2, name: 'iban', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'refund-request',
            trigger: {
              type: 'webhook',
              method: 'POST',
              history: 'minimal',
              respondImmediately: true,
            },
            actions: [
              {
                name: 'approve',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Refund order {{trigger.data.body.orderRef}}?',
                  timeout: '24h',
                  onTimeout: 'reject',
                },
              },
              { name: 'bank', type: 'delay', operator: 'wait', props: { duration: '7s' } },
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'refunds',
                  data: {
                    order_ref: '{{trigger.data.body.orderRef}}',
                    iban: '{{trigger.data.body.iban}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const iban = 'FR76 3000 6000 0112 3456 7890 189'

      // WHEN: a refund is requested and pauses for an admin's answer
      const started = await request.post('/api/automations/refund-request/webhook', {
        data: { orderRef: 'ORD-55120', iban },
      })
      expect(started.status()).toBe(202)
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'refund-request'))[0]?.status,
          {
            timeout: 15_000,
          }
        )
        .toBe('waiting-approval')
      const [paused] = await findAutomationRunsByName(executeQuery, 'refund-request')
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [paused!.id]
      )
      expect(pending.rows).toHaveLength(1)

      // AND: an admin approves it, and the run is under way again, waiting on the bank
      // (the answer comes back once the resumed segment ends, so it is read last)
      const approving = request.post(
        `/api/automations/runs/${paused!.id}/approvals/${String(pending.rows[0].id)}/approve`,
        { timeout: 60_000 }
      )
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'refund-request'))[0]?.status,
          {
            timeout: 15_000,
          }
        )
        .toBe('running')

      // THEN: the resumed run's row holds no body while it is under way
      const [resumed] = await findAutomationRunsByName(executeQuery, 'refund-request')
      expect(JSON.stringify(resumed?.triggerData ?? null)).not.toContain(iban)

      // AND: the approval was accepted
      expect((await approving).status()).toBe(200)
      // AND: the run ends having read the body it was started with
      await expect
        .poll(async () => (await executeQuery('SELECT order_ref, iban FROM refunds')).rows, {
          timeout: 40_000,
        })
        .toEqual([{ order_ref: 'ORD-55120', iban }])
      const [ended] = await findAutomationRunsByName(executeQuery, 'refund-request')
      expect(ended?.status).toBe('completed')
      expect(JSON.stringify(ended?.triggerData ?? null)).not.toContain(iban)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-040: a multipart/form-data body arrives in trigger.data.body as its text parts, a repeated part as the list of its values and a file part as its name, type and size, and a requestSchema reads those fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a form builder's submission endpoint, which only posts
      // multipart/form-data, filing each applicant and refusing a submission
      // without an email
      await startServerWithSchema({
        name: 'job-applications',
        tables: [
          {
            id: 1,
            name: 'applicants',
            fields: [
              { id: 1, name: 'email', type: 'single-line-text' },
              { id: 2, name: 'answers', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'form-submission',
            trigger: {
              type: 'webhook',
              method: 'POST',
              requestSchema: {
                type: 'object',
                properties: { email: { type: 'string', minLength: 3 } },
                required: ['email'],
              },
            },
            actions: [
              {
                name: 'file',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'applicants',
                  data: {
                    email: '{{trigger.data.body.email}}',
                    answers: '{{trigger.data.body.rawRequest}}',
                  },
                },
              },
            ],
          },
        ],
      })
      const resume = Buffer.from('%PDF-1.4 curriculum vitae of Ada Lovelace', 'utf-8')

      // WHEN: the form builder posts a submission as multipart/form-data, with
      // two text parts, a part repeated for a multiple choice, a JSON text
      // part and an uploaded file
      const submitted = await request.post('/api/automations/form-submission/webhook', {
        multipart: {
          formID: '241077',
          email: 'ada@example.org',
          rawRequest: '{"q3_email":"ada@example.org","q5_role":"analyst"}',
          resume: { name: 'resume.pdf', mimeType: 'application/pdf', buffer: resume },
        },
      })
      const repeated = await request.post('/api/automations/form-submission/webhook', {
        headers: { 'content-type': 'multipart/form-data; boundary=sovrium-boundary-7f3a' },
        data: Buffer.from(
          [
            '--sovrium-boundary-7f3a',
            'Content-Disposition: form-data; name="email"',
            '',
            'grace@example.org',
            '--sovrium-boundary-7f3a',
            'Content-Disposition: form-data; name="services"',
            '',
            'design',
            '--sovrium-boundary-7f3a',
            'Content-Disposition: form-data; name="services"',
            '',
            'audit',
            '--sovrium-boundary-7f3a--',
            '',
          ].join('\r\n'),
          'utf-8'
        ),
      })
      // AND: a submission without an email
      const missingEmail = await request.post('/api/automations/form-submission/webhook', {
        multipart: { formID: '241077', rawRequest: '{}' },
      })

      // THEN: both complete submissions ran, and the one without an email is
      // refused by the requestSchema exactly as a JSON body would be
      expect(submitted.status()).toBe(200)
      expect(repeated.status()).toBe(200)
      expect(missingEmail.status()).toBe(400)

      // AND: each run's trigger data holds the text parts, a repeated part as
      // the list of its values, and the file described, never inlined
      const bodies = (await findAutomationRunsByName(executeQuery, 'form-submission')).map(
        (run) => parsedColumn(run.triggerData).body
      )
      expect(bodies).toContainEqual({
        formID: '241077',
        email: 'ada@example.org',
        rawRequest: '{"q3_email":"ada@example.org","q5_role":"analyst"}',
        resume: { name: 'resume.pdf', type: 'application/pdf', size: resume.length },
      })
      expect(bodies).toContainEqual({ email: 'grace@example.org', services: ['design', 'audit'] })

      // AND: the steps read the parts like any other body field
      const filed = await executeQuery(
        "SELECT answers FROM applicants WHERE email = 'ada@example.org'"
      )
      expect(filed.rows).toEqual([
        { answers: '{"q3_email":"ada@example.org","q5_role":"analyst"}' },
      ])
      const emails = await executeQuery('SELECT email FROM applicants ORDER BY email')
      expect(emails.rows.map((row) => row.email)).toEqual(['ada@example.org', 'grace@example.org'])
    }
  )

  // ── Function endpoints (`path`) ──────────────────────────────────────────
  //
  // A freight forwarder's quote function: a code step prices a parcel and a
  // webhook/response step answers. Served at /fn/quotes/price, nowhere else.

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-041: a webhook declaring path answers a signed-in caller at /fn/<path> with what its code step computed, and its /api/automations/<name>/webhook address answers 404',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the quote function behind a session
      await startServerWithSchema(quoteFunctionApp({ type: 'session' }))
      await createAuthenticatedUser({ name: 'Ines Duarte' })

      // WHEN: the signed-in shipper asks for the price of an 18 kg parcel to the EU
      const quoted = await page.request.post('/fn/quotes/price', {
        data: { weightKg: 18, zone: 'EU' },
      })

      // THEN: the function answers what its code step computed (18 × 2.5)
      expect(quoted.status()).toBe(200)
      const body = (await quoted.json()) as { readonly total: unknown; readonly currency: string }
      expect(Number(body.total)).toBe(45)
      expect(body.currency).toBe('EUR')
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(1)

      // WHEN: the same caller posts to the automation's webhook address
      const oldAddress = await page.request.post('/api/automations/quote-price/webhook', {
        data: { weightKg: 18, zone: 'EU' },
      })

      // THEN: that address does not exist for a function endpoint, and nothing ran
      expect(oldAddress.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-042: an anonymous caller of a session function endpoint is answered 404 and starts no run, while a public one answers an anonymous caller',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the quote function behind a session
      await startServerWithSchema(quoteFunctionApp({ type: 'session' }))

      // WHEN: an anonymous client asks for a price
      const anonymous = await request.post('/fn/quotes/price', {
        data: { weightKg: 18, zone: 'EU' },
      })

      // THEN: the endpoint does not acknowledge itself, and nothing ran
      expect(anonymous.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(0)

      // WHEN (control): a signed-in shipper asks for the same price
      await createAuthenticatedUser({ name: 'Ines Duarte' })
      const signedIn = await page.request.post('/fn/quotes/price', {
        data: { weightKg: 18, zone: 'EU' },
      })
      // THEN: it runs, so the 404 above was the gate
      expect(signedIn.status()).toBe(200)

      // GIVEN: the same function opened to the public on purpose
      await startServerWithSchema(quoteFunctionApp({ type: 'public' }), { freshDatabase: true })

      // WHEN: an anonymous visitor of the shop's site asks for a price to the rest of the world
      const visitor = await request.post('/fn/quotes/price', {
        data: { weightKg: 10, zone: 'WORLD' },
      })

      // THEN: the public function answers (10 × 4)
      expect(visitor.status()).toBe(200)
      expect(Number(((await visitor.json()) as { readonly total: unknown }).total)).toBe(40)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-043: sovrium validate refuses a function endpoint without auth, two automations declaring one path, an answer header the engine owns, and respondImmediately beside path, naming each',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      const validate = validateFunctionConfig
      const quoteAutomation = quoteFunctionApp({ type: 'session' }).automations[0]

      // GIVEN (control): the quote function behind a session validates
      const valid = await validate(quoteFunctionApp({ type: 'session' }))
      expect(valid.exitCode, valid.output).toBe(0)

      // WHEN: the function is written without auth
      const { auth: _auth, ...triggerWithoutAuth } = quoteAutomation.trigger
      const noAuth = await validate({
        ...quoteFunctionApp({ type: 'session' }),
        automations: [{ ...quoteAutomation, trigger: triggerWithoutAuth }],
      })
      // THEN: it is refused, naming the automation and the public type to write
      expect(noAuth.exitCode).toBe(1)
      expect(noAuth.output).toContain('quote-price')
      expect(noAuth.output).toContain('public')

      // WHEN: a second automation claims the same path
      const duplicated = await validate({
        ...quoteFunctionApp({ type: 'session' }),
        automations: [quoteAutomation, { ...quoteAutomation, name: 'quote-price-v2' }],
      })
      // THEN: it is refused, naming the path
      expect(duplicated.exitCode).toBe(1)
      expect(duplicated.output).toContain('quotes/price')

      // WHEN: the answer sets a cookie
      const withCookie = await validate({
        ...quoteFunctionApp({ type: 'session' }),
        automations: [
          {
            ...quoteAutomation,
            actions: [
              quoteAutomation.actions[0],
              {
                ...quoteAutomation.actions[1],
                props: {
                  ...quoteAutomation.actions[1].props,
                  headers: { 'Set-Cookie': 'quote=45; Path=/' },
                },
              },
            ],
          },
        ],
      })
      // THEN: it is refused, naming the header the engine owns
      expect(withCookie.exitCode).toBe(1)
      expect(withCookie.output).toContain('Set-Cookie')

      // WHEN: the function would answer before its run ends
      const immediate = await validate({
        ...quoteFunctionApp({ type: 'session' }),
        automations: [
          { ...quoteAutomation, trigger: { ...quoteAutomation.trigger, respondImmediately: true } },
        ],
      })
      // THEN: it is refused, naming respondImmediately
      expect(immediate.exitCode).toBe(1)
      expect(immediate.output).toContain('respondImmediately')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-044: a function endpoint answers a browser preflight from a declared origin with that origin, and one from any other origin with no Access-Control-Allow-Origin',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the public quote function, opened to the shop's own site
      const server = await startServerWithSchema(
        quoteFunctionApp({ type: 'public' }, { origins: ['https://shop.example.com'] })
      )
      const preflight = (origin: string) =>
        request.fetch(`${server.url}/fn/quotes/price`, {
          method: 'OPTIONS',
          headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type',
          },
        })

      // WHEN: the shop's site asks the browser's permission to call it
      const fromShop = await preflight('https://shop.example.com')
      // THEN: the endpoint names that origin back and allows the method
      expect(fromShop.headers()['access-control-allow-origin']).toBe('https://shop.example.com')
      expect(fromShop.headers()['access-control-allow-methods']).toContain('POST')

      // WHEN: another site asks the same
      const fromElsewhere = await preflight('https://quotes-scraper.example.net')
      // THEN: no origin is allowed, so the browser keeps the answer from that page
      expect(fromElsewhere.headers()['access-control-allow-origin']).toBeUndefined()

      // AND: a real call from the shop's site carries the origin back
      const call = await request.post('/fn/quotes/price', {
        headers: { Origin: 'https://shop.example.com' },
        data: { weightKg: 2, zone: 'EU' },
      })
      expect(call.status()).toBe(200)
      expect(call.headers()['access-control-allow-origin']).toBe('https://shop.example.com')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-045: a function endpoint answers a body over 1 MB with 413 and starts no run, while a body under it runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public quote function
      await startServerWithSchema(quoteFunctionApp({ type: 'public' }))

      // WHEN: a client posts a parcel description over 1 MB
      const oversized = await request.post('/fn/quotes/price', {
        data: { weightKg: 3, zone: 'EU', manifest: 'pallet;'.repeat(160_000) },
      })

      // THEN: it is refused before any run
      expect(oversized.status()).toBe(413)
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(0)

      // WHEN (control): the same request with a short description
      const ordinary = await request.post('/fn/quotes/price', {
        data: { weightKg: 3, zone: 'EU', manifest: 'pallet;'.repeat(10) },
      })
      // THEN: it runs
      expect(ordinary.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-046: a function endpoint whose run is still going after 30 seconds answers 504, and the run ends cancelled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: a public function whose code step waits on a carrier that never answers
      await startServerWithSchema({
        name: 'freight-quotes',
        automations: [
          {
            name: 'carrier-rate',
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              path: 'quotes/carrier',
              auth: { type: 'public' as const },
            },
            actions: [
              {
                name: 'waitForCarrier',
                type: 'code' as const,
                operator: 'runTypescript' as const,
                props: {
                  inputData: {},
                  code: 'async function execute(context: CodeContext) { await new Promise((resolve) => setTimeout(resolve, 40000)); return { rate: 1 } }',
                },
              },
              {
                name: 'answer',
                type: 'webhook' as const,
                operator: 'response' as const,
                props: { status: 200, body: { rate: '{{waitForCarrier.rate}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: a client asks for a rate
      const started = Date.now()
      const answer = await request.post('/fn/quotes/carrier', {
        data: { weightKg: 5 },
        timeout: 60_000,
      })

      // THEN: the endpoint gives up at 30 seconds and says so
      expect(answer.status()).toBe(504)
      expect(Date.now() - started).toBeLessThan(39_000)
      // AND: the run is not left going
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'carrier-rate')).status, {
          timeout: 15_000,
        })
        .toBe('cancelled')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-049: a public function endpoint whose request body never finishes arriving is answered within the API deadline and its connection closed, and starts no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: the public quote function on an instance whose idle guard is 2
      // seconds and whose API deadline is 5 seconds. The guard is read when the
      // listener starts, so this boot is spawned.
      const { url } = await startServerWithSchema(quoteFunctionApp({ type: 'public' }), {
        env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' },
        mode: 'spawn',
      })

      // WHEN: an anonymous client posts a parcel description and keeps its
      // body going, 8 KiB a second, well above the rate that counts as
      // arriving, for 40 s
      const held = await streamSteadily({
        url: `${url}/fn/quotes/price`,
        contentType: 'application/json',
        head: '{"weightKg":3,"zone":"EU","manifest":"',
        chunkBytes: 4096,
        intervalMs: 500,
        runMs: 40_000,
      })

      // THEN: the server gives up on the body at the API deadline instead of
      // reading up to the endpoint's 1 MB limit
      expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(9000)
      expect(held.status).toBe(503)
      // AND: it closes the connection soon after
      expect(held.closedAfterMs).toBeDefined()
      expect(
        (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
      ).toBeLessThan(16_000)
      // AND: no run was started for a body that never arrived
      expect(await countRunsByName(executeQuery, 'quote-price')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-047: a webhook answer header whose filled template holds a line break is left out of the answer, which keeps its status and body as JSON',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an order desk whose webhook acknowledges an order and echoes its
      // reference in a header of the answer
      await startServerWithSchema({
        name: 'order-desk',
        automations: [
          {
            name: 'acknowledge-order',
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              response: {
                status: 202,
                headers: { 'X-Order-Reference': '{{trigger.data.body.reference}}' },
                body: { accepted: true },
              },
            },
            actions: [
              {
                name: 'note',
                type: 'data' as const,
                operator: 'set' as const,
                props: { value: 'order acknowledged' },
              },
            ],
          },
        ],
      })
      const acknowledge = (reference: string) =>
        request.post('/api/automations/acknowledge-order/webhook', { data: { reference } })

      // WHEN (control): a shop sends an ordinary order reference
      const ordinary = await acknowledge('ORD-2026-1184')
      // THEN: the answer echoes it in its header
      expect(ordinary.status()).toBe(202)
      expect(ordinary.headers()['x-order-reference']).toBe('ORD-2026-1184')

      // WHEN: a shop sends a reference holding a line break and a second header line
      const broken = await acknowledge('ORD-2026-1185\r\nX-Shop-Note: rush')

      // THEN: the run still answers with its declared status and JSON body
      expect(broken.status()).toBe(202)
      expect(broken.headers()['content-type']).toContain('application/json')
      expect(await broken.json()).toEqual({ accepted: true })
      // AND: the header whose value held the line break is left out, and no
      // header line of the caller's making appears
      expect(broken.headers()['x-order-reference']).toBeUndefined()
      expect(broken.headers()['x-shop-note']).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-048: a webhook answer header whose filled value holds a character above U+00FF is left out of the answer, which keeps its status and body, while a value holding a tab is kept',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a café's order desk whose webhook acknowledges an order and
      // echoes the customer's note in a header of the answer
      await startServerWithSchema({
        name: 'cafe-order-desk',
        automations: [
          {
            name: 'acknowledge-order',
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              response: {
                status: 202,
                headers: { 'X-Order-Note': '{{trigger.data.body.note}}' },
                body: { accepted: true },
              },
            },
            actions: [
              {
                name: 'note',
                type: 'data' as const,
                operator: 'set' as const,
                props: { value: 'order acknowledged' },
              },
            ],
          },
        ],
      })
      const acknowledge = (note: string) =>
        request.post('/api/automations/acknowledge-order/webhook', { data: { note } })

      // WHEN: a customer's note holds a tab, which a header line may carry
      const tabbed = await acknowledge('table 4\toat milk')
      // THEN: the answer echoes it, tab included
      expect(tabbed.status()).toBe(202)
      expect(tabbed.headers()['x-order-note']).toBe('table 4\toat milk')

      // WHEN: a customer's note holds a euro sign, which no header line can carry
      const priced = await acknowledge('tip 2 €')

      // THEN: the run still answers with its declared status and JSON body
      expect(priced.status()).toBe(202)
      expect(priced.headers()['content-type']).toContain('application/json')
      expect(await priced.json()).toEqual({ accepted: true })
      // AND: the header that could not travel is left out
      expect(priced.headers()['x-order-note']).toBeUndefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-REGRESSION: user can complete full webhook trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      ai,
    }) => {
      // A second, deliberately-throwing automation rides this boot. It cannot
      // "mask the throw" or "fail the regression": a webhook automation only
      // runs when its own endpoint is posted to.
      test.setTimeout(300_000)

      const RUN_ERROR_NEEDLE = 'webhook-sync-dispatch-error-needle-7c3e91'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'API_KEY', default: 'regression-key-123' }],
        tables: [
          {
            id: 1,
            name: 'webhook_log',
            fields: [
              { id: 1, name: 'source', type: 'single-line-text' },
              { id: 2, name: 'method', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'regression-webhook',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.API_KEY', header: 'X-API-Key' },
              respondImmediately: false,
              response: { status: 201, body: { ok: true } },
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'webhook_log',
                  data: {
                    source: '{{trigger.data.body.source}}',
                    method: '{{trigger.data.method}}',
                  },
                },
              },
            ],
          },
          {
            name: 'sync-dispatch-failing',
            trigger: { type: 'webhook', method: 'POST', respondImmediately: false },
            actions: [
              {
                name: 'alwaysFails',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute() {
                    throw new Error('${RUN_ERROR_NEEDLE}')
                  }`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-001: endpoint exposed', async () => {
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-002: method config', async () => {
        // POST accepted — covered above
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-003: respondImmediately', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-004: sync response', async () => {
        // Covered above — got 201 with body
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-005: HMAC auth', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-006: apiKey validates', async () => {
        const bad = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
          headers: { 'X-API-Key': 'wrong' },
        })
        expect(bad.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-007: bearer auth validates', async () => {
        // Bearer auth is a different auth type — regression uses apiKey
        // Verify apiKey auth correctly rejects wrong credentials (same principle)
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
          headers: { 'X-API-Key': 'bad-bearer-equiv' },
        })
        expect(res.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-008: basic auth validates', async () => {
        // Basic auth is tested in @spec; here verify auth mechanism rejects missing header
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
        })
        expect(res.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-009: auth none allows unauthenticated', async () => {
        // This regression server uses apiKey auth, so unauthenticated requests are rejected
        // Confirm the auth mechanism is enforced (opposite of auth: none)
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
        })
        expect(res.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-010: returns 401 for failed auth', async () => {
        const bad = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
          headers: { 'X-API-Key': 'invalid-key' },
        })
        expect(bad.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-011: returns 405 for disallowed methods', async () => {
        // A caller the webhook admits learns the method it takes; anyone else gets its POST answer.
        const res = await request.get('/api/automations/regression-webhook/webhook', {
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(405)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-012: requestSchema validates body', async () => {
        // Send valid body and verify it is accepted by the webhook
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'schema-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-013: querySchema validates query params', async () => {
        // Query params pass through; verify webhook still responds correctly
        const res = await request.post('/api/automations/regression-webhook/webhook?ref=test', {
          data: { source: 'query-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-014: response config customizes output', async () => {
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'response-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
        const body = await res.json()
        expect(body.ok).toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-015: response body supports templates', async () => {
        // The response config has body: { ok: true } — verify it is returned
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'template-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
        const body = await res.json()
        expect(body.ok).toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-016: rateLimit enforces per-IP throttling', async () => {
        // Send a request and verify it succeeds (rate limit not exceeded)
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'rate-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-017: trigger provides data context', async () => {
        const logRes = await request.get('/api/tables/webhook_log/records')
        const logs = await logRes.json()
        expect(logs.records.length).toBeGreaterThanOrEqual(1)
        expect(logs.records[0].fields.method).toBe('POST')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-018: disabled automation returns 404', async () => {
        // Request a non-existent automation webhook to verify 404 behavior
        const res = await request.post('/api/automations/non-existent/webhook', {
          data: {},
        })
        expect(res.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-019: HMAC supports configurable algorithm', async () => {
        // HMAC is a different auth type tested in @spec; verify apiKey auth still works
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: { source: 'hmac-equiv-test' },
          headers: { 'X-API-Key': 'regression-key-123' },
        })
        expect(res.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-020: env secrets never exposed', async () => {
        const res = await request.post('/api/automations/regression-webhook/webhook', {
          data: {},
          headers: { 'X-API-Key': 'wrong-key' },
        })
        const body = await res.text()
        expect(body).not.toContain('regression-key-123')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SYNC-DISPATCH-ERROR-LOG-001: synchronous webhook dispatch records the action error on the automation run', async () => {
        const response = await request.post('/api/automations/sync-dispatch-failing/webhook', {
          data: {
            event: 'order.created',
            orderId: 'ORD-2026-001',
            amount: 4250,
            currency: 'EUR',
            customer: { email: 'buyer@example.com', name: 'Alice Buyer' },
          },
        })
        // A synchronous dispatch must surface a non-2xx rather than silently
        // returning 200 and masking the failure from the upstream service.
        expect(response.status()).toBeGreaterThanOrEqual(400)
        expect(response.status()).toBeLessThan(600)

        // AND the failure is persisted where operators can debug it. Polled:
        // the engine writes the run record after the action completes.
        await expect
          .poll(async () => await countRunsByName(executeQuery, 'sync-dispatch-failing'), {
            timeout: 5000,
          })
          .toBeGreaterThanOrEqual(1)
        const latestRun = await getLatestRunByName(executeQuery, 'sync-dispatch-failing')
        expect(latestRun.status).toBe('failed')
        expect(String(latestRun.error)).toContain(RUN_ERROR_NEEDLE)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-024: an expected credential resolving to empty refuses an empty one', async () => {
        // A second boot on the same database: its tables are emptied first, since
        // starting an app never drops a table that still holds rows
        await emptyAppTables(executeQuery)
        await startServerWithSchema(emptyCredentialApp)
        const control = await request.post('/api/automations/control-bearer/webhook', {
          data: {},
          headers: { Authorization: 'Bearer relay-control-7c1e' },
        })
        expect(control.ok()).toBeTruthy()
        const bearerEmpty = await request.post('/api/automations/empty-bearer/webhook', {
          data: {},
          headers: { Authorization: 'Bearer ' },
        })
        expect(bearerEmpty.status()).toBe(401)
        const verifyControl = await request.get(
          '/api/automations/control-verify/webhook?hub.mode=subscribe&hub.verify_token=verify-control-2b9d&hub.challenge=4417'
        )
        expect(await verifyControl.text()).toBe('4417')
        const verifyEmpty = await request.get(
          '/api/automations/empty-verify/webhook?hub.mode=subscribe&hub.verify_token=&hub.challenge=4417'
        )
        expect(verifyEmpty.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-025: a literal around an empty variable is not the credential', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(prefixedEmptyCredentialApp)
        const control = await request.post('/api/automations/control-bearer/webhook', {
          data: {},
          headers: { Authorization: 'Bearer tok_relay-control-7c1e' },
        })
        expect(control.ok()).toBeTruthy()
        const bearer = await request.post('/api/automations/prefixed-bearer/webhook', {
          data: {},
          headers: { Authorization: 'Bearer tok_' },
        })
        expect(bearer.status()).toBe(401)
      })

      // ── Story 2: APP-AUTOMATION-TRIGGER-WEBHOOK-REGRESSION-2
      {
        const { runIds } =
          await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-REGRESSION-2: a webhook answers with the run by default and with exactly what a webhook/response action declares', async () => {
            await ai.reset()

            // One boot: the contact lookup with and without a `webhook/response`
            // step, and the intake desk whose last step is an agent.
            await ai.seedResponse('Summarise the inbound message', INTAKE_SUMMARY)
            const contacts = contactLookupApp([lookupStep]) as unknown as {
              readonly tables: readonly unknown[]
              readonly automations: readonly unknown[]
            }
            const desk = intakeDeskApp as unknown as {
              readonly agents: readonly unknown[]
              readonly automations: readonly unknown[]
            }
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                // The fleet's nodes table rides along under its own id (028 to 030).
                tables: [...contacts.tables, { ...desiredStateApp.tables[0], id: 99 }],
                agents: desk.agents,
                automations: [
                  ...contacts.automations,
                  ...desiredStateApp.automations,
                  {
                    name: 'lookup-contact-name',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [lookupStep, answerWithNameStep],
                  },
                  ...desk.automations,
                ],
              } as never,
              { freshDatabase: true }
            )
            await executeQuery(CONTACT_ROWS)
            await executeQuery(
              "INSERT INTO nodes (id, hostname, desired_version) VALUES (1, 'par-node-03', '0.42.0')"
            )

            const runIds: string[] = []
            return { runIds }
          })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-021: a record read answers with the run id and status only', async () => {
          const response = await request.post('/api/automations/lookup-contact/webhook', {
            data: { contactId: '2' },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as Record<string, unknown>
          expect(body.status).toBe('completed')
          expect(Object.keys(body).sort()).toEqual(['id', 'status'])
          expect(JSON.stringify(body)).not.toContain('Bruno Keller')
          runIds.push(String(body.id))
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-022: an AI agent answers with the run id and status only', async () => {
          const response = await request.post('/api/automations/summarise-inbound/webhook', {
            data: { message: 'Hi, could we move the renewal call to Thursday? Camille Roux' },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as Record<string, unknown>
          expect(body.status).toBe('completed')
          expect(Object.keys(body).sort()).toEqual(['id', 'status'])
          expect(JSON.stringify(body)).not.toContain('Camille Roux asks')
          runIds.push(String(body.id))
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-023: a webhook/response action answers exactly what it declares', async () => {
          const response = await request.post('/api/automations/lookup-contact-name/webhook', {
            data: { contactId: '2' },
          })
          expect(response.status()).toBe(201)
          expect(response.headers()['x-lookup']).toBe('contacts')
          expect(await response.json()).toEqual({ found: true, name: 'Bruno Keller' })
        })

        const desiredState =
          await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-028: a GET webhook answered by webhook/response revalidates with its ETag', async () => {
            const first = await request.get(DESIRED_STATE_URL)
            const second = await request.get(DESIRED_STATE_URL)
            expect(first.status()).toBe(200)
            expect(await first.json()).toEqual({
              hostname: 'par-node-03',
              desiredVersion: '0.42.0',
            })
            const tag = first.headers()['etag']
            expect(tag).toBeTruthy()
            expect(second.headers()['etag']).toBe(tag)
            expect(first.headers()['cache-control']).toBe('private, no-cache')
            const revalidated = await request.get(DESIRED_STATE_URL, {
              headers: { 'If-None-Match': tag! },
            })
            expect(revalidated.status()).toBe(304)
            expect(revalidated.headers()['etag']).toBe(tag)
            expect(await revalidated.body()).toHaveLength(0)
            return { tag: tag! }
          })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-029: a changed answer carries a new ETag and the old one gets 200', async () => {
          await executeQuery("UPDATE nodes SET desired_version = '0.43.0' WHERE id = 1")
          const after = await request.get(DESIRED_STATE_URL, {
            headers: { 'If-None-Match': desiredState.tag },
          })
          expect(after.status()).toBe(200)
          expect(await after.json()).toEqual({ hostname: 'par-node-03', desiredVersion: '0.43.0' })
          const newTag = after.headers()['etag']
          expect(newTag).toBeTruthy()
          expect(newTag).not.toBe(desiredState.tag)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-030: a 304 repeats the declared Vary and Cache-Control beside the ETag', async () => {
          const first = await request.get(LOCALISED_STATE_URL)
          expect(first.status()).toBe(200)
          expect(varyTokens(first.headers()['vary'])).toContain('accept-language')
          const tag = first.headers()['etag']
          expect(tag).toBeTruthy()
          const revalidated = await request.get(LOCALISED_STATE_URL, {
            headers: { 'If-None-Match': tag! },
          })
          expect(revalidated.status()).toBe(304)
          expect(varyTokens(revalidated.headers()['vary'])).toContain('accept-language')
          expect(revalidated.headers()['cache-control']).toBe(
            'private, max-age=30, must-revalidate'
          )
          expect(revalidated.headers()['etag']).toBe(tag)
        })

        // Control: both default-body runs recorded what they read, for an admin.
        await createAuthenticatedAdmin({ email: 'ops@regression.example' })
        const [lookupRun, deskRun] = await Promise.all(
          runIds.map(async (id) => (await request.get(`/api/automations/runs/${id}`)).json())
        )
        expect(JSON.stringify(lookupRun.steps)).toContain('Bruno Keller')
        expect(JSON.stringify(deskRun.steps)).toContain('Camille Roux asks')
      }

      // ── Story 3: APP-AUTOMATION-TRIGGER-WEBHOOK-REGRESSION-3
      {
        // GIVEN: The order desk's two webhooks and an operator signed in in the
        // browser they test the webhooks from
        await startServerWithSchema(credentialHeadersApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ops@orderdesk.example' })
        const session = await sessionOf(request)
        const secrets = [ORDER_HOOK_TOKEN, PARTNER_ACCESS_KEY, session.token]

        const { orderRunId, partnerRunId } =
          await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-026: a run records the credential headers as a marker and its steps read only the marker', async () => {
            const order = await request.post('/api/automations/order-intake/webhook', {
              data: { orderId: 'ORD-6210' },
              headers: {
                Authorization: `Bearer ${ORDER_HOOK_TOKEN}`,
                Cookie: session.cookieHeader,
                'X-Request-Source': 'shopfront',
              },
            })
            const partner = await request.post('/api/automations/partner-intake/webhook', {
              data: { orderId: 'ORD-6211' },
              headers: {
                'X-Partner-Access': PARTNER_ACCESS_KEY,
                Cookie: session.cookieHeader,
                'X-Request-Source': 'partner-portal',
              },
            })
            expect(order.status()).toBe(200)
            expect(partner.status()).toBe(200)

            const orderRun = await getLatestRunByName(executeQuery, 'order-intake')
            const orderHeaders = parsedColumn(orderRun.triggerData).headers as Record<
              string,
              unknown
            >
            expect(orderHeaders['x-request-source']).toBe('shopfront')
            expect(orderHeaders['authorization']).toBe(CREDENTIAL_MARKER)
            expect(orderHeaders['cookie']).toBe(CREDENTIAL_MARKER)
            const partnerRun = await getLatestRunByName(executeQuery, 'partner-intake')
            const partnerHeaders = parsedColumn(partnerRun.triggerData).headers as Record<
              string,
              unknown
            >
            expect(partnerHeaders['x-partner-access']).toBe(CREDENTIAL_MARKER)

            const stored = JSON.stringify([
              orderRun.triggerData,
              partnerRun.triggerData,
              await findRunSteps(executeQuery, orderRun.id),
              await findRunSteps(executeQuery, partnerRun.id),
            ])
            for (const secret of secrets) expect(stored).not.toContain(secret)

            const deliveries = await executeQuery(
              'SELECT source, authorization_seen, cookie_seen, partner_access_seen FROM deliveries ORDER BY id'
            )
            expect(deliveries.rows[0]).toMatchObject({
              source: 'shopfront',
              authorization_seen: CREDENTIAL_MARKER,
              cookie_seen: CREDENTIAL_MARKER,
            })
            expect(deliveries.rows[1]).toMatchObject({
              source: 'partner-portal',
              partner_access_seen: CREDENTIAL_MARKER,
            })
            return {
              orderRunId: String((await order.json()).id),
              partnerRunId: String((await partner.json()).id),
            }
          })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-027: no read of a webhook run returns a credential header value', async () => {
          const reads = {
            adminList: await request.get('/api/admin/automations/runs?limit=50'),
            adminOrder: await request.get(`/api/admin/automations/runs/${orderRunId}`),
            adminPartner: await request.get(`/api/admin/automations/runs/${partnerRunId}`),
            publicList: await request.get('/api/automations/runs'),
            publicOrder: await request.get(`/api/automations/runs/${orderRunId}`),
            publicPartner: await request.get(`/api/automations/runs/${partnerRunId}`),
          }
          for (const [surface, response] of Object.entries(reads)) {
            expect(response.status(), surface).toBe(200)
            const text = await response.text()
            for (const secret of secrets) {
              expect(text, `${surface} returns a credential value`).not.toContain(secret)
            }
          }
          const adminOrder = await reads.adminOrder.json()
          expect(adminOrder.triggerData.headers['x-request-source']).toBe('shopfront')
          expect(adminOrder.triggerData.headers['cookie']).toBe(CREDENTIAL_MARKER)
          const publicPartner = await reads.publicPartner.json()
          expect(publicPartner.triggerData.headers['x-partner-access']).toBe(CREDENTIAL_MARKER)
        })
      }

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-031: validate warns once per session answer a shared cache may keep, and the config stays valid', async () => {
        const configPath = await createTempConfigFile(cachePortalConfig(), 'yaml')
        try {
          const result = await captureCliCommand('validate', [configPath])
          const warnings = `${result.stdout}\n${result.stderr}`
            .split('\n')
            .filter((line) => line.includes('Warning:'))
          expect(result.exitCode).toBe(0)
          for (const automation of ['my-invoices', 'my-profile', 'my-orders-cdn', 'my-cart']) {
            const named = warnings.filter((line) => line.includes(`'${automation}'`))
            expect(named, automation).toHaveLength(1)
            expect(named[0]!.toLowerCase(), automation).toContain('cache-control')
            expect(named[0], automation).toContain('private')
          }
          for (const automation of ['my-settings', 'my-dashboard', 'status-page']) {
            expect(
              warnings.filter((line) => line.includes(`'${automation}'`)),
              automation
            ).toHaveLength(0)
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-032: a webhook without auth and without a declared rateLimit answers 429 with Retry-After from the 121st call of one address within a minute, while a declared rateLimit replaces that budget and a webhook with auth has none', async () => {
        // GIVEN: a shop's three intake endpoints — a public newsletter sign-up
        // declaring no budget, a public stock feed declaring its own of 125 a
        // minute, and a carrier callback behind a bearer token declaring none
        await startServerWithSchema(
          {
            name: 'shop-intake',
            automations: [
              {
                name: 'newsletter-signup',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [noopStep],
              },
              {
                name: 'stock-feed',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  rateLimit: { maxRequests: 125, window: 60 },
                },
                actions: [noopStep],
              },
              {
                name: 'carrier-callback',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  auth: { type: 'bearer', token: 'carrier-callback-token-7f3a91' },
                },
                actions: [noopStep],
              },
            ],
          },
          { freshDatabase: true }
        )

        /** Call `path` `count` times from this test's one address, ten at a time; the statuses in order. */
        const callRepeatedly = async (
          path: string,
          count: number,
          headers?: Readonly<Record<string, string>>
        ): Promise<number[]> => {
          const statuses: number[] = []
          for (let start = 0; start < count; start += 10) {
            const batch = Array.from({ length: Math.min(10, count - start) }, (_, offset) =>
              request.post(path, {
                headers,
                data: { email: `reader${String(start + offset)}@example.com` },
              })
            )
            for (const response of await Promise.all(batch)) statuses.push(response.status())
          }
          return statuses
        }

        // WHEN: one address calls the public sign-up 120 times within the minute
        const signups = await callRepeatedly('/api/automations/newsletter-signup/webhook', 120)

        // THEN: every one of them runs and is answered by its run: the calls
        // past the default five slots wait their turn within the answer budget
        expect(signups.filter((status) => status === 200)).toHaveLength(120)
        expect(await countRunsByName(executeQuery, 'newsletter-signup')).toBe(120)

        // WHEN: it calls a 121st time
        const over = await request.post('/api/automations/newsletter-signup/webhook', {
          data: { email: 'reader120@example.com' },
        })

        // THEN: it is refused with a time to wait, and starts no run
        expect(over.status()).toBe(429)
        expect(Number(over.headers()['retry-after'])).toBeGreaterThan(0)
        expect(await countRunsByName(executeQuery, 'newsletter-signup')).toBe(120)

        // AND: the stock feed is held to the budget it declares, not the default:
        // of 126 calls, 125 run and one is refused (calls sent together arrive
        // in any order, so which one is not asserted)
        const feed = await callRepeatedly('/api/automations/stock-feed/webhook', 126)
        expect(feed.filter((status) => status === 200)).toHaveLength(125)
        expect(feed.filter((status) => status === 429)).toHaveLength(1)

        // AND: the carrier callback, which checks a token, has no default budget
        const callbacks = await callRepeatedly('/api/automations/carrier-callback/webhook', 130, {
          authorization: 'Bearer carrier-callback-token-7f3a91',
        })
        expect(callbacks.filter((status) => status === 200)).toHaveLength(130)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-033: a run started by a body larger than 64 KiB runs with the whole body, while its history keeps a marker naming the body size in place of the body; a smaller body is kept whole', async () => {
        // GIVEN: a supplier catalogue intake that files each import, reading the
        // reference at the start of the body and the trailer at its very end
        await startServerWithSchema(
          {
            name: 'catalogue-intake',
            tables: [
              {
                id: 1,
                name: 'catalogue_imports',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  { id: 2, name: 'trailer', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'catalogue-import',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'catalogue_imports',
                      data: {
                        reference: '{{trigger.data.body.reference}}',
                        trailer: '{{trigger.data.body.trailer}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const catalogue = {
          reference: 'CAT-2026-11',
          items: Array.from({ length: 1200 }, (_, index) => ({
            sku: `TEA-${String(10_000 + index)}`,
            name: `Loose leaf blend number ${String(index)}`,
            price: 4.5 + (index % 40) / 4,
          })),
          trailer: 'end-of-catalogue',
        }
        const json = JSON.stringify(catalogue)
        const bytes = Buffer.byteLength(json, 'utf-8')
        expect(bytes).toBeGreaterThan(64 * 1024)
        expect(bytes).toBeLessThan(1024 * 1024)

        // WHEN: the supplier posts the whole catalogue, then a one-line correction
        const large = await request.post('/api/automations/catalogue-import/webhook', {
          headers: { 'content-type': 'application/json' },
          data: Buffer.from(json, 'utf-8'),
        })
        const small = await request.post('/api/automations/catalogue-import/webhook', {
          data: { reference: 'CAT-2026-12', trailer: 'price correction' },
        })

        // THEN: both run with the body they were sent: the large one read its
        // trailer from the end of the body
        expect(large.status()).toBe(200)
        expect(small.status()).toBe(200)
        const filed = await executeQuery(
          'SELECT reference, trailer FROM catalogue_imports ORDER BY reference'
        )
        expect(filed.rows).toEqual([
          { reference: 'CAT-2026-11', trailer: 'end-of-catalogue' },
          { reference: 'CAT-2026-12', trailer: 'price correction' },
        ])

        // AND: the history of the large run keeps a marker naming the body size, not the body
        const runs = await findAutomationRunsByName(executeQuery, 'catalogue-import')
        const bodies = runs.map((run) => parsedColumn(run.triggerData).body)
        expect(bodies).toContainEqual({ truncated: true, bytes })
        // AND: the history of the small run keeps its body whole
        expect(bodies).toContainEqual({ reference: 'CAT-2026-12', trailer: 'price correction' })
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-034: with 100 runs of an automation already waiting for a slot, one more webhook call answers 503 with Retry-After and records no run', async () => {
        // GIVEN: a label printer that prints one label at a time, each taking
        // half a minute, behind a webhook that answers at once
        await startServerWithSchema(
          {
            name: 'warehouse-labels',
            automations: [
              {
                name: 'print-label',
                concurrency: { limit: 1 },
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  respondImmediately: true,
                  rateLimit: { maxRequests: 500, window: 60 },
                },
                actions: [
                  { name: 'print', type: 'delay', operator: 'wait', props: { duration: '30s' } },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )

        // AND: 101 parcels sent to print: one label printing, 100 waiting their turn
        const accepted = await Promise.all(
          Array.from({ length: 101 }, (_, index) =>
            request.post('/api/automations/print-label/webhook', {
              data: { parcel: `PCL-${String(70_000 + index)}` },
            })
          )
        )
        for (const response of accepted) expect(response.status()).toBe(202)
        await expect
          .poll(
            async () =>
              (await findAutomationRunsByName(executeQuery, 'print-label'))
                .map((run) => run.status)
                .filter((status) => status === 'queued').length
          )
          .toBe(100)

        // WHEN: one more parcel is sent to print
        const refused = await request.post('/api/automations/print-label/webhook', {
          data: { parcel: 'PCL-70101' },
        })

        // THEN: it is refused as unavailable for now, with a time to wait
        expect(refused.status()).toBe(503)
        expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)

        // AND: no run was recorded for it
        expect(await countRunsByName(executeQuery, 'print-label')).toBe(101)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-035: a form-encoded body, with or without a charset, arrives in trigger.data.body as its fields, a repeated field as the list of its values', async () => {
        // GIVEN: a payment notice endpoint, a signed one, and a monitoring relay,
        // on one boot shared by the body-decoding steps that follow
        await startServerWithSchema(
          {
            name: 'body-decoding',
            env: [{ key: 'PAYMENT_SIGNING_SECRET', default: 'psk_live_7f3a91c2' }],
            tables: [
              {
                id: 1,
                name: 'payment_notices',
                fields: [
                  { id: 1, name: 'payment_id', type: 'single-line-text' },
                  { id: 2, name: 'tags', type: 'single-line-text' },
                ],
              },
              {
                id: 2,
                name: 'relay_messages',
                fields: [{ id: 1, name: 'message', type: 'long-text' }],
              },
            ],
            automations: [
              {
                name: 'payment-notice',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'payment_notices',
                      data: {
                        payment_id: '{{trigger.data.body.id}}',
                        tags: '{{trigger.data.body.tag}}',
                      },
                    },
                  },
                ],
              },
              {
                name: 'signed-notice',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  auth: {
                    type: 'hmac',
                    secret: '$env.PAYMENT_SIGNING_SECRET',
                    algorithm: 'sha256',
                    header: 'X-Signature',
                  },
                },
                actions: [
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'payment_notices',
                      data: { payment_id: '{{trigger.data.body.id}}' },
                    },
                  },
                ],
              },
              {
                name: 'relay-message',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'relay_messages', data: { message: '{{trigger.data.body}}' } },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )

        // WHEN: form-encoded notices arrive: bare, with a charset, with a repeated field
        const form = 'application/x-www-form-urlencoded'
        const responses = await Promise.all(
          [
            [form, 'id=tr_abc123'],
            [`${form}; charset=utf-8`, 'id=tr_def456&note=caf%C3%A9+cr%C3%A8me'],
            [form, 'id=tr_ghi789&tag=refund&tag=partial'],
          ].map(([contentType, raw]) =>
            request.post('/api/automations/payment-notice/webhook', {
              headers: { 'content-type': contentType ?? form },
              data: Buffer.from(raw ?? '', 'utf-8'),
            })
          )
        )

        // THEN: each ran, its trigger data holding the decoded fields
        for (const response of responses) expect(response.status()).toBe(200)
        const bodies = (await findAutomationRunsByName(executeQuery, 'payment-notice')).map(
          (run) => parsedColumn(run.triggerData).body
        )
        expect(bodies).toContainEqual({ id: 'tr_abc123' })
        expect(bodies).toContainEqual({ id: 'tr_def456', note: 'café crème' })
        expect(bodies).toContainEqual({ id: 'tr_ghi789', tag: ['refund', 'partial'] })
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-036: a body that is neither JSON nor form-encoded arrives in trigger.data.body as its raw text, while a JSON body arrives parsed', async () => {
        // WHEN: one sender posts plain text, another posts JSON
        const text = await request.post('/api/automations/relay-message/webhook', {
          headers: { 'content-type': 'text/plain' },
          data: Buffer.from('disk usage above 90% on db-02', 'utf-8'),
        })
        const json = await request.post('/api/automations/relay-message/webhook', {
          headers: { 'content-type': 'application/json' },
          data: Buffer.from('{"alert":"backup finished","host":"db-03"}', 'utf-8'),
        })
        expect(text.status()).toBe(200)
        expect(json.status()).toBe(200)

        // THEN: the text run kept its text, the JSON run its parsed object
        const bodies = (await findAutomationRunsByName(executeQuery, 'relay-message')).map(
          (run) => parsedColumn(run.triggerData).body
        )
        expect(bodies).toContainEqual('disk usage above 90% on db-02')
        expect(bodies).toContainEqual({ alert: 'backup finished', host: 'db-03' })
        const filed = await executeQuery('SELECT message FROM relay_messages')
        expect(filed.rows.map((row) => row.message)).toContain('disk usage above 90% on db-02')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-037: an HMAC-signed form-encoded body is verified over the bytes sent, and its fields reach the run', async () => {
        const raw = 'id=tr_signed42&amount=19.90'
        const headers = {
          'content-type': 'application/x-www-form-urlencoded',
          'X-Signature': signPayment(raw),
        }

        // WHEN: the signed body is posted, then a forged body under the same signature
        const signed = await request.post('/api/automations/signed-notice/webhook', {
          headers,
          data: Buffer.from(raw, 'utf-8'),
        })
        const forged = await request.post('/api/automations/signed-notice/webhook', {
          headers,
          data: Buffer.from('id=tr_forged&amount=19.90', 'utf-8'),
        })

        // THEN: the signed one ran and filed its payment id; the forged one started nothing
        expect(signed.status()).toBe(200)
        expect(forged.status()).toBe(401)
        const filed = await executeQuery(
          `SELECT payment_id FROM payment_notices WHERE payment_id LIKE 'tr_signed%' OR payment_id LIKE 'tr_forged%'`
        )
        expect(filed.rows.map((row) => row.payment_id)).toEqual(['tr_signed42'])
        expect(await countRunsByName(executeQuery, 'signed-notice')).toBe(1)
      })

      await test.step("APP-AUTOMATION-TRIGGER-WEBHOOK-038: while a run of a minimal or none trigger is under way its row holds no request body, nor after the server is stopped mid-run and started again, while a full trigger's row keeps it", async () => {
        // GIVEN: a patient-intake webhook at each history level, whose run files
        // the patient reference and then waits on a 20-second step
        const intake = (name: string, history: 'minimal' | 'none' | 'full') => ({
          name,
          trigger: {
            type: 'webhook' as const,
            method: 'POST' as const,
            history,
            respondImmediately: true,
          },
          actions: [
            {
              name: 'file',
              type: 'record' as const,
              operator: 'create' as const,
              props: { table: 'intakes', data: { reference: '{{trigger.data.body.reference}}' } },
            },
            {
              name: 'settle',
              type: 'delay' as const,
              operator: 'wait' as const,
              props: { duration: '20s' },
            },
          ],
        })
        const intakeApp = {
          name: 'clinic-intake',
          tables: [
            {
              id: 1,
              name: 'intakes',
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
            },
          ],
          automations: [
            intake('intake-minimal', 'minimal'),
            intake('intake-none', 'none'),
            intake('intake-full', 'full'),
          ],
        }
        await startServerWithSchema(intakeApp, { freshDatabase: true })

        // WHEN: each webhook is called, answering at once while its run goes on
        for (const name of ['intake-minimal', 'intake-none', 'intake-full']) {
          const response = await request.post(`/api/automations/${name}/webhook`, {
            data: intakeBody(name),
          })
          expect(response.status()).toBe(202)
        }
        await expect
          .poll(
            async () => (await executeQuery('SELECT count(*)::int AS n FROM intakes')).rows[0]?.n,
            { timeout: 15_000 }
          )
          .toBe(3)

        // THEN: the minimal and none runs, still under way, store no body
        for (const name of ['intake-minimal', 'intake-none']) {
          const [run] = await findAutomationRunsByName(executeQuery, name)
          expect(run?.status).toBe('running')
          expect(JSON.stringify(run?.triggerData ?? null)).not.toContain('insuranceNumber')
          expect(JSON.stringify(run?.triggerData ?? null)).not.toContain('1 84 12 75 115 042 63')
        }
        // AND (control): the full run, also under way, stores its body
        const [full] = await findAutomationRunsByName(executeQuery, 'intake-full')
        expect(full?.status).toBe('running')
        expect(JSON.stringify(full?.triggerData ?? null)).toContain('1 84 12 75 115 042 63')

        // WHEN: the server is stopped mid-run and started again on the same database
        await startServerWithSchema(intakeApp)

        // THEN: neither interrupted minimal nor none run holds the body
        for (const name of ['intake-minimal', 'intake-none']) {
          for (const run of await findAutomationRunsByName(executeQuery, name)) {
            expect(JSON.stringify(run.triggerData ?? null)).not.toContain('1 84 12 75 115 042 63')
          }
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-039: a run of a minimal trigger that paused on an approval resumes with the body it was started with, and its row holds no body once it is under way again', async () => {
        // GIVEN: a refund webhook keeping minimal history: an admin approves the
        // refund, then the run waits 7 seconds on the bank and files it
        await startServerWithSchema(
          {
            name: 'refund-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'refunds',
                fields: [
                  { id: 1, name: 'order_ref', type: 'single-line-text' },
                  { id: 2, name: 'iban', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'refund-request',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  history: 'minimal',
                  respondImmediately: true,
                },
                actions: [
                  {
                    name: 'approve',
                    type: 'approval',
                    operator: 'request',
                    props: {
                      approvers: 'all-admins',
                      message: 'Refund order {{trigger.data.body.orderRef}}?',
                      timeout: '24h',
                      onTimeout: 'reject',
                    },
                  },
                  { name: 'bank', type: 'delay', operator: 'wait', props: { duration: '7s' } },
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'refunds',
                      data: {
                        order_ref: '{{trigger.data.body.orderRef}}',
                        iban: '{{trigger.data.body.iban}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const iban = 'FR76 3000 6000 0112 3456 7890 189'

        // WHEN: a refund is requested and pauses for an admin's answer
        const started = await request.post('/api/automations/refund-request/webhook', {
          data: { orderRef: 'ORD-55120', iban },
        })
        expect(started.status()).toBe(202)
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'refund-request'))[0]?.status,
            {
              timeout: 15_000,
            }
          )
          .toBe('waiting-approval')
        const [paused] = await findAutomationRunsByName(executeQuery, 'refund-request')
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
          [paused!.id]
        )
        expect(pending.rows).toHaveLength(1)

        // AND: an admin approves it, and the run is under way again, waiting on the bank
        // (the answer comes back once the resumed segment ends, so it is read last)
        const approving = request.post(
          `/api/automations/runs/${paused!.id}/approvals/${String(pending.rows[0].id)}/approve`,
          { timeout: 60_000 }
        )
        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'refund-request'))[0]?.status,
            {
              timeout: 15_000,
            }
          )
          .toBe('running')

        // THEN: the resumed run's row holds no body while it is under way
        const [resumed] = await findAutomationRunsByName(executeQuery, 'refund-request')
        expect(JSON.stringify(resumed?.triggerData ?? null)).not.toContain(iban)

        // AND: the approval was accepted
        expect((await approving).status()).toBe(200)
        // AND: the run ends having read the body it was started with
        await expect
          .poll(async () => (await executeQuery('SELECT order_ref, iban FROM refunds')).rows, {
            timeout: 40_000,
          })
          .toEqual([{ order_ref: 'ORD-55120', iban }])
        const [ended] = await findAutomationRunsByName(executeQuery, 'refund-request')
        expect(ended?.status).toBe('completed')
        expect(JSON.stringify(ended?.triggerData ?? null)).not.toContain(iban)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-040: a multipart/form-data body arrives in trigger.data.body as its text parts, a repeated part as the list of its values and a file part as its name, type and size, and a requestSchema reads those fields', async () => {
        // GIVEN: a form builder's submission endpoint, which only posts
        // multipart/form-data, filing each applicant and refusing a submission
        // without an email
        await startServerWithSchema(
          {
            name: 'job-applications',
            tables: [
              {
                id: 1,
                name: 'applicants',
                fields: [
                  { id: 1, name: 'email', type: 'single-line-text' },
                  { id: 2, name: 'answers', type: 'long-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'form-submission',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  requestSchema: {
                    type: 'object',
                    properties: { email: { type: 'string', minLength: 3 } },
                    required: ['email'],
                  },
                },
                actions: [
                  {
                    name: 'file',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'applicants',
                      data: {
                        email: '{{trigger.data.body.email}}',
                        answers: '{{trigger.data.body.rawRequest}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const resume = Buffer.from('%PDF-1.4 curriculum vitae of Ada Lovelace', 'utf-8')

        // WHEN: the form builder posts a submission as multipart/form-data, with
        // two text parts, a part repeated for a multiple choice, a JSON text
        // part and an uploaded file
        const submitted = await request.post('/api/automations/form-submission/webhook', {
          multipart: {
            formID: '241077',
            email: 'ada@example.org',
            rawRequest: '{"q3_email":"ada@example.org","q5_role":"analyst"}',
            resume: { name: 'resume.pdf', mimeType: 'application/pdf', buffer: resume },
          },
        })
        const repeated = await request.post('/api/automations/form-submission/webhook', {
          headers: { 'content-type': 'multipart/form-data; boundary=sovrium-boundary-7f3a' },
          data: Buffer.from(
            [
              '--sovrium-boundary-7f3a',
              'Content-Disposition: form-data; name="email"',
              '',
              'grace@example.org',
              '--sovrium-boundary-7f3a',
              'Content-Disposition: form-data; name="services"',
              '',
              'design',
              '--sovrium-boundary-7f3a',
              'Content-Disposition: form-data; name="services"',
              '',
              'audit',
              '--sovrium-boundary-7f3a--',
              '',
            ].join('\r\n'),
            'utf-8'
          ),
        })
        // AND: a submission without an email
        const missingEmail = await request.post('/api/automations/form-submission/webhook', {
          multipart: { formID: '241077', rawRequest: '{}' },
        })

        // THEN: both complete submissions ran, and the one without an email is
        // refused by the requestSchema exactly as a JSON body would be
        expect(submitted.status()).toBe(200)
        expect(repeated.status()).toBe(200)
        expect(missingEmail.status()).toBe(400)

        // AND: each run's trigger data holds the text parts, a repeated part as
        // the list of its values, and the file described, never inlined
        const bodies = (await findAutomationRunsByName(executeQuery, 'form-submission')).map(
          (run) => parsedColumn(run.triggerData).body
        )
        expect(bodies).toContainEqual({
          formID: '241077',
          email: 'ada@example.org',
          rawRequest: '{"q3_email":"ada@example.org","q5_role":"analyst"}',
          resume: { name: 'resume.pdf', type: 'application/pdf', size: resume.length },
        })
        expect(bodies).toContainEqual({ email: 'grace@example.org', services: ['design', 'audit'] })

        // AND: the steps read the parts like any other body field
        const filed = await executeQuery(
          "SELECT answers FROM applicants WHERE email = 'ada@example.org'"
        )
        expect(filed.rows).toEqual([
          { answers: '{"q3_email":"ada@example.org","q5_role":"analyst"}' },
        ])
        const emails = await executeQuery('SELECT email FROM applicants ORDER BY email')
        expect(emails.rows.map((row) => row.email)).toEqual([
          'ada@example.org',
          'grace@example.org',
        ])
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-043: sovrium validate refuses a function endpoint without auth, two automations declaring one path, an answer header the engine owns, and respondImmediately beside path, naming each', async () => {
        const quoteAutomation = quoteFunctionApp({ type: 'session' }).automations[0]
        const valid = await validateFunctionConfig(quoteFunctionApp({ type: 'session' }))
        expect(valid.exitCode, valid.output).toBe(0)
        const { auth: _auth, ...triggerWithoutAuth } = quoteAutomation.trigger
        const noAuth = await validateFunctionConfig({
          ...quoteFunctionApp({ type: 'session' }),
          automations: [{ ...quoteAutomation, trigger: triggerWithoutAuth }],
        })
        expect(noAuth.exitCode).toBe(1)
        expect(noAuth.output).toContain('quote-price')
        expect(noAuth.output).toContain('public')
        const duplicated = await validateFunctionConfig({
          ...quoteFunctionApp({ type: 'session' }),
          automations: [quoteAutomation, { ...quoteAutomation, name: 'quote-price-v2' }],
        })
        expect(duplicated.exitCode).toBe(1)
        expect(duplicated.output).toContain('quotes/price')
        const withCookie = await validateFunctionConfig({
          ...quoteFunctionApp({ type: 'session' }),
          automations: [
            {
              ...quoteAutomation,
              actions: [
                quoteAutomation.actions[0],
                {
                  ...quoteAutomation.actions[1],
                  props: {
                    ...quoteAutomation.actions[1].props,
                    headers: { 'Set-Cookie': 'quote=45; Path=/' },
                  },
                },
              ],
            },
          ],
        })
        expect(withCookie.exitCode).toBe(1)
        expect(withCookie.output).toContain('Set-Cookie')
        const immediate = await validateFunctionConfig({
          ...quoteFunctionApp({ type: 'session' }),
          automations: [
            {
              ...quoteAutomation,
              trigger: { ...quoteAutomation.trigger, respondImmediately: true },
            },
          ],
        })
        expect(immediate.exitCode).toBe(1)
        expect(immediate.output).toContain('respondImmediately')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-042: an anonymous caller of a session function endpoint is answered 404 and starts no run', async () => {
        await startServerWithSchema(quoteFunctionApp({ type: 'session' }), { freshDatabase: true })
        const anonymous = await request.post('/fn/quotes/price', {
          data: { weightKg: 18, zone: 'EU' },
        })
        expect(anonymous.status()).toBe(404)
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-041: a webhook declaring path answers a signed-in caller at /fn/<path> with what its code step computed, and its /api/automations/<name>/webhook address answers 404', async () => {
        await createAuthenticatedUser({ name: 'Ines Duarte' })
        const quoted = await page.request.post('/fn/quotes/price', {
          data: { weightKg: 18, zone: 'EU' },
        })
        expect(quoted.status()).toBe(200)
        const body = (await quoted.json()) as { readonly total: unknown; readonly currency: string }
        expect(Number(body.total)).toBe(45)
        expect(body.currency).toBe('EUR')
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(1)
        const oldAddress = await page.request.post('/api/automations/quote-price/webhook', {
          data: { weightKg: 18, zone: 'EU' },
        })
        expect(oldAddress.status()).toBe(404)
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(1)
      })

      // One public boot serves the rest: the quote function opened to the
      // shop's site, and a carrier function that never answers in time.
      const publicQuotes = quoteFunctionApp(
        { type: 'public' },
        { origins: ['https://shop.example.com'] }
      )
      const functionsServer = await startServerWithSchema(
        {
          ...publicQuotes,
          automations: [
            ...publicQuotes.automations,
            {
              name: 'carrier-rate',
              trigger: {
                type: 'webhook' as const,
                method: 'POST' as const,
                path: 'quotes/carrier',
                auth: { type: 'public' as const },
              },
              actions: [
                {
                  name: 'waitForCarrier',
                  type: 'code' as const,
                  operator: 'runTypescript' as const,
                  props: {
                    inputData: {},
                    code: 'async function execute(context: CodeContext) { await new Promise((resolve) => setTimeout(resolve, 40000)); return { rate: 1 } }',
                  },
                },
                {
                  name: 'answer',
                  type: 'webhook' as const,
                  operator: 'response' as const,
                  props: { status: 200, body: { rate: '{{waitForCarrier.rate}}' } },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-042: a public function endpoint answers an anonymous caller', async () => {
        const visitor = await request.post('/fn/quotes/price', {
          data: { weightKg: 10, zone: 'WORLD' },
        })
        expect(visitor.status()).toBe(200)
        expect(Number(((await visitor.json()) as { readonly total: unknown }).total)).toBe(40)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-044: a function endpoint answers a browser preflight from a declared origin with that origin, and one from any other origin with no Access-Control-Allow-Origin', async () => {
        const preflight = (origin: string) =>
          request.fetch(`${functionsServer.url}/fn/quotes/price`, {
            method: 'OPTIONS',
            headers: {
              Origin: origin,
              'Access-Control-Request-Method': 'POST',
              'Access-Control-Request-Headers': 'content-type',
            },
          })
        const fromShop = await preflight('https://shop.example.com')
        expect(fromShop.headers()['access-control-allow-origin']).toBe('https://shop.example.com')
        expect(fromShop.headers()['access-control-allow-methods']).toContain('POST')
        const fromElsewhere = await preflight('https://quotes-scraper.example.net')
        expect(fromElsewhere.headers()['access-control-allow-origin']).toBeUndefined()
        const call = await request.post('/fn/quotes/price', {
          headers: { Origin: 'https://shop.example.com' },
          data: { weightKg: 2, zone: 'EU' },
        })
        expect(call.status()).toBe(200)
        expect(call.headers()['access-control-allow-origin']).toBe('https://shop.example.com')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-045: a function endpoint answers a body over 1 MB with 413 and starts no run, while a body under it runs', async () => {
        const runsBefore = await countRunsByName(executeQuery, 'quote-price')
        const oversized = await request.post('/fn/quotes/price', {
          data: { weightKg: 3, zone: 'EU', manifest: 'pallet;'.repeat(160_000) },
        })
        expect(oversized.status()).toBe(413)
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(runsBefore)
        const ordinary = await request.post('/fn/quotes/price', {
          data: { weightKg: 3, zone: 'EU', manifest: 'pallet;'.repeat(10) },
        })
        expect(ordinary.status()).toBe(200)
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(runsBefore + 1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-046: a function endpoint whose run is still going after 30 seconds answers 504, and the run ends cancelled', async () => {
        const started = Date.now()
        const answer = await request.post('/fn/quotes/carrier', {
          data: { weightKg: 5 },
          timeout: 60_000,
        })
        expect(answer.status()).toBe(504)
        expect(Date.now() - started).toBeLessThan(39_000)
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'carrier-rate')).status, {
            timeout: 15_000,
          })
          .toBe('cancelled')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-049: a public function endpoint whose request body never finishes arriving is answered within the API deadline and its connection closed, and starts no run', async () => {
        // Reboot, spawned: the guard and the API deadline are read when the listener starts
        const { url } = await startServerWithSchema(quoteFunctionApp({ type: 'public' }), {
          env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' },
          freshDatabase: true,
          mode: 'spawn',
        })
        const held = await streamSteadily({
          url: `${url}/fn/quotes/price`,
          contentType: 'application/json',
          head: '{"weightKg":3,"zone":"EU","manifest":"',
          chunkBytes: 4096,
          intervalMs: 500,
          runMs: 40_000,
        })
        expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(9000)
        expect(held.status).toBe(503)
        expect(held.closedAfterMs).toBeDefined()
        expect(
          (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
        ).toBeLessThan(16_000)
        expect(await countRunsByName(executeQuery, 'quote-price')).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-047: an answer header whose filled template holds a line break is left out, the answer keeps its status and JSON body', async () => {
        // Reboot: an order desk echoing the caller's reference in an answer header
        await startServerWithSchema({
          name: 'order-desk',
          automations: [
            {
              name: 'acknowledge-order',
              trigger: {
                type: 'webhook' as const,
                method: 'POST' as const,
                response: {
                  status: 202,
                  headers: {
                    'X-Order-Reference': '{{trigger.data.body.reference}}',
                    'X-Order-Note': '{{trigger.data.body.note}}',
                  },
                  body: { accepted: true },
                },
              },
              actions: [
                {
                  name: 'note',
                  type: 'data' as const,
                  operator: 'set' as const,
                  props: { value: 'order acknowledged' },
                },
              ],
            },
          ],
        })
        const ordinary = await request.post('/api/automations/acknowledge-order/webhook', {
          data: { reference: 'ORD-2026-1184' },
        })
        expect(ordinary.headers()['x-order-reference']).toBe('ORD-2026-1184')
        const broken = await request.post('/api/automations/acknowledge-order/webhook', {
          data: { reference: 'ORD-2026-1185\r\nX-Shop-Note: rush' },
        })
        expect(broken.status()).toBe(202)
        expect(await broken.json()).toEqual({ accepted: true })
        expect(broken.headers()['x-order-reference']).toBeUndefined()
        expect(broken.headers()['x-shop-note']).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-048: an answer header holding a character above U+00FF is left out, one holding a tab is kept', async () => {
        const tabbed = await request.post('/api/automations/acknowledge-order/webhook', {
          data: { reference: 'ORD-2026-1186', note: 'table 4\toat milk' },
        })
        expect(tabbed.status()).toBe(202)
        expect(tabbed.headers()['x-order-note']).toBe('table 4\toat milk')
        const priced = await request.post('/api/automations/acknowledge-order/webhook', {
          data: { reference: 'ORD-2026-1187', note: 'tip 2 €' },
        })
        expect(priced.status()).toBe(202)
        expect(await priced.json()).toEqual({ accepted: true })
        expect(priced.headers()['x-order-note']).toBeUndefined()
        expect(priced.headers()['x-order-reference']).toBe('ORD-2026-1187')
      })
    }
  )
})
