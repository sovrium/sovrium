/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ConnectionCallAction } from '@/domain/models/app/automations/actions/connection'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Connection Operations — reusable endpoint actions
 *
 * Source: docs/user-stories/as-developer/automations/connections/operations.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-OPERATIONS
 * Decision: DEC-159
 *
 * An operation is one endpoint of a service, declared once on its connection
 * with typed parameters, and called by name from an automation step
 * (`type: connection`, `operator: call`). These specs assert what reaches the
 * WIRE — the mock server records every request, raw query string included —
 * and what the NEXT step can read, never merely that a run was created: a run
 * is created whether the call succeeded, failed or did nothing.
 *
 * ONE SPEC PER RUNTIME SHAPE. Every generated operation of every provider is
 * one of these shapes: a parameter placed in the query, the path, the body or
 * a header; one of the four authentication types; a paginated read; a failed
 * answer; a rate-limited answer. Covering the shapes covers the catalogue.
 *
 * The `baseUrl` is the mock server's `/api` root, so an operation path
 * `/transactions` lands on `mockServer.getApiUrl('transactions')`.
 */

/** Read one run's steps the way an operator's tooling would. */
interface RunStep {
  readonly name: string
  readonly status: string
  readonly output?: Record<string, unknown>
  readonly error?: string
}

/** Trigger a manual automation and return its run detail. */
async function runAutomation(
  request: APIRequestContext,
  automation: string
): Promise<{ readonly status: string; readonly steps: readonly RunStep[] }> {
  const trigger = await request.post(`/api/automations/${automation}/trigger`)
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/automations/runs/${id}`)
  expect(detail.status()).toBe(200)
  return (await detail.json()) as { readonly status: string; readonly steps: readonly RunStep[] }
}

/** The mock server's API root, which every operation path is appended to. */
const apiRoot = (mockServer: { getApiUrl: (subpath?: string) => string }): string =>
  mockServer.getApiUrl('').replace(/\/$/, '')

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/**
 * An app with one connection and one manual automation whose first step calls
 * one of its operations — the shape every spec below varies one part of.
 * `after` appends steps that read the call's output.
 */
type ConnectionInput = NonNullable<AppEncoded['connections']>[number]
type ActionInput = NonNullable<AppEncoded['automations']>[number]['actions'][number]
type CallProps = ConnectionCallAction['props']

function callingApp(options: {
  readonly connection: ConnectionInput
  readonly call: CallProps
  readonly after?: ReadonlyArray<ActionInput>
}): AppEncoded {
  return {
    name: 'atelier-marceau',
    auth: AUTH,
    connections: [options.connection],
    automations: [
      {
        name: 'call-operation',
        trigger: { type: 'manual' },
        actions: [
          { name: 'fetch', type: 'connection', operator: 'call', props: options.call },
          ...(options.after ?? []),
        ],
      },
    ],
  }
}

/**
 * APP-AUTOMATION-CONNECTION-OPERATIONS-014 — the "last item" style: each next
 * page is asked for with the id of the last item already read
 * (`starting_after`), and the answer says whether more follow (`has_more`).
 * Three pages of Stripe-shaped customers, and a fourth page that must never be
 * requested because the third says `has_more: false`.
 */
async function seedCustomerPages(mockServer: Pick<MockServer, 'seedResponse'>): Promise<void> {
  const page = (after: string | undefined, ids: readonly string[], hasMore: boolean) =>
    mockServer.seedResponse(
      'v1/customers',
      {
        object: 'list',
        data: ids.map((id) => ({ id, email: `${id}@atelier.test` })),
        has_more: hasMore,
      },
      200,
      after === undefined ? {} : { query: { starting_after: after } }
    )
  await page(undefined, ['cus_marceau', 'cus_verlaine'], true)
  await page('cus_verlaine', ['cus_dupont', 'cus_moreau'], true)
  await page('cus_moreau', ['cus_arches'], false)
  await page('cus_arches', ['cus_never_read'], false)
}

const stripeCustomersCall = (root: string) =>
  callingApp({
    connection: {
      name: 'stripe',
      type: 'bearer',
      props: { token: 'rk_test_atelier_marceau' },
      baseUrl: root,
      operations: [
        {
          name: 'get-customers',
          method: 'GET',
          path: '/v1/customers',
          params: {
            limit: { in: 'query', type: 'integer' },
            starting_after: { in: 'query', type: 'string' },
          },
          pagination: {
            style: 'lastItem',
            afterParam: 'starting_after',
            hasMorePath: 'has_more',
            itemsPath: 'data',
          },
        },
      ],
    },
    call: {
      connection: 'stripe',
      operation: 'get-customers',
      params: { limit: 2 },
      paginate: 'all',
    },
  })

const EVERY_CUSTOMER = ['cus_marceau', 'cus_verlaine', 'cus_dupont', 'cus_moreau', 'cus_arches']

/**
 * APP-AUTOMATION-CONNECTION-OPERATIONS-015 to -019 — a body sent AS WRITTEN.
 *
 * The quote request a joinery exports to its accounting tool as CSV, and the
 * same quote uploaded to a Drive-like service with its metadata: JSON first,
 * the file's bytes second, as `multipart/related`. The file travels as a
 * `data:` URI so the bytes on the wire can be compared with the bytes sent,
 * without a storage round-trip.
 */
const QUOTE_TEXT = 'Devis 2026-118\nTable en chêne massif, 180 x 90 cm\nTotal TTC : 2 340,00 EUR\n'
const QUOTE_DATA_URI = `data:text/plain;base64,${Buffer.from(QUOTE_TEXT, 'utf-8').toString('base64')}`
/** A name holding a double quote, to prove a JSON part escapes what it inserts. */
const QUOTE_FILE_NAME = 'Devis "Marceau" 2026-118.txt'

const uploadOperation = {
  name: 'upload-file',
  method: 'POST',
  path: '/upload/files?uploadType=multipart',
  params: {
    name: { in: 'body', type: 'string', required: true },
    mimeType: { in: 'body', type: 'string', required: true },
    parents: { in: 'body', type: 'array', items: { type: 'string' }, required: true },
    file: { in: 'body', type: 'string', required: true },
  },
  body: {
    kind: 'multipart-related',
    parts: [
      {
        contentType: 'application/json; charset=UTF-8',
        content:
          '{"name": {{params.name}}, "mimeType": {{params.mimeType}}, "parents": {{params.parents}}}',
      },
      { contentType: '{{params.mimeType}}', file: '{{params.file}}' },
    ],
  },
} as const

const driveUploadCall = (root: string) =>
  callingApp({
    connection: {
      name: 'drive',
      type: 'bearer',
      props: { token: 'atelier-marceau-drive-token' },
      baseUrl: root,
      operations: [uploadOperation],
    },
    call: {
      connection: 'drive',
      operation: 'upload-file',
      params: {
        name: QUOTE_FILE_NAME,
        mimeType: 'text/plain',
        parents: ['1AtelierMarceauDevis'],
        file: QUOTE_DATA_URI,
      },
    },
  })

/** Split a multipart/related body into its parts' header block and body. */
const multipartParts = (
  rawBody: string,
  boundary: string
): ReadonlyArray<{ readonly headers: string; readonly body: string }> =>
  rawBody
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const part = chunk.replace(/^\r\n/, '').replace(/\r\n$/, '')
      const split = part.indexOf('\r\n\r\n')
      return { headers: part.slice(0, split), body: part.slice(split + 4) }
    })

/**
 * APP-AUTOMATION-CONNECTION-OPERATIONS-020 to -023 — a FILE parameter.
 *
 * The joinery sends the same quote to a prospect through a LinkedIn messaging
 * API (Unipile-shaped): as a file part of a multipart/form-data message, or
 * inlined as base64 in a JSON body. The file is named the way the `file`
 * actions name one — a storage key, an attachment field's value, a `data:`
 * URI — and what reaches the wire is compared byte for byte with the quote.
 */
const MESSAGING_KEY = 'unp_atelier_marceau_4821'
const QUOTE_UPLOAD_NAME = 'devis-2026-118.txt'
const QUOTE_MESSAGE = 'Bonjour Claire, voici le devis pour la table en chêne.'

/** Send a message with one attachment; `encoding` decides how the file travels. */
const sendMessageOperation = (body: 'multipart' | 'json', encoding?: 'base64') => ({
  name: 'send-message',
  method: 'POST' as const,
  path: '/v1/chats/{chat_id}/messages',
  params: {
    chat_id: { in: 'path' as const, type: 'string' as const },
    text: { in: 'body' as const, type: 'string' as const, required: true },
    attachments: {
      in: 'body' as const,
      type: 'file' as const,
      required: true,
      ...(encoding !== undefined ? { encoding } : {}),
    },
  },
  body,
})

const messagingConnection = (
  root: string,
  operation: ReturnType<typeof sendMessageOperation>
): ConnectionInput => ({
  name: 'linkedin',
  type: 'apiKey',
  props: { key: MESSAGING_KEY, header: 'X-API-KEY' },
  baseUrl: root,
  operations: [operation],
})

/**
 * A manual automation storing the quote first (`file/upload`, a data URI to a
 * storage key), then sending the key the upload returned as the attachment.
 * A second automation sends a key nothing was ever stored under.
 */
const storedQuoteApp = (root: string): AppEncoded => ({
  name: 'atelier-marceau',
  auth: AUTH,
  connections: [messagingConnection(root, sendMessageOperation('multipart'))],
  automations: [
    {
      name: 'send-stored-quote',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'store',
          type: 'file',
          operator: 'upload',
          props: {
            source: QUOTE_DATA_URI,
            path: `devis/${QUOTE_UPLOAD_NAME}`,
            contentType: 'text/plain',
          },
        },
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'linkedin',
            operation: 'send-message',
            params: {
              chat_id: 'chat_7Q2w',
              text: QUOTE_MESSAGE,
              attachments: '{{steps.store.key}}',
            },
          },
        },
      ],
    },
    {
      name: 'send-missing-quote',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'linkedin',
            operation: 'send-message',
            params: {
              chat_id: 'chat_7Q2w',
              text: QUOTE_MESSAGE,
              // A literal key: a file parameter never reads the trigger
              attachments: 'devis/jamais-televerse.txt',
            },
          },
        },
      ],
    },
  ],
})

/**
 * A quotes table whose `piece_jointe` attachment field holds the quote, and a
 * record-created automation sending that field's value as the attachment.
 */
const attachedQuoteApp = (root: string): AppEncoded => ({
  name: 'atelier-marceau',
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'devis',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' },
        { id: 2, name: 'piece_jointe', type: 'single-attachment' },
      ],
    },
  ],
  connections: [messagingConnection(root, sendMessageOperation('multipart'))],
  automations: [
    {
      name: 'send-attached-quote',
      trigger: { type: 'record', table: 'devis', events: ['create'] },
      actions: [
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'linkedin',
            operation: 'send-message',
            params: {
              chat_id: 'chat_7Q2w',
              text: QUOTE_MESSAGE,
              attachments: '{{trigger.data.record.piece_jointe}}',
            },
          },
        },
      ],
    },
  ],
})

/** The `Content-Disposition` name, and file name when present, of one part. */
const dispositionOf = (headers: string): { readonly name?: string; readonly filename?: string } => {
  const line = headers.split('\r\n').find((h) => /^content-disposition:/i.test(h)) ?? ''
  const name = /\bname="([^"]*)"/.exec(line)?.[1]
  const filename = /\bfilename="([^"]*)"/.exec(line)?.[1]
  return {
    ...(name !== undefined ? { name } : {}),
    ...(filename !== undefined ? { filename } : {}),
  }
}

/** The `Content-Type` of one part, lowercased. */
const partContentType = (headers: string): string =>
  (
    headers
      .split('\r\n')
      .find((h) => /^content-type:/i.test(h))
      ?.replace(/^content-type:\s*/i, '') ?? ''
  ).toLowerCase()

/** The parts of the last multipart/form-data request the mock received. */
async function lastFormDataParts(
  mockServer: Pick<MockServer, 'getApiRequests'>
): Promise<ReadonlyArray<{ readonly headers: string; readonly body: string }>> {
  const last = (await mockServer.getApiRequests()).at(-1)
  const contentType = last?.headers['content-type'] ?? ''
  expect(contentType).toMatch(/^multipart\/form-data;/)
  const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1] ?? ''
  return multipartParts(last!.rawBody, boundary)
}

/**
 * APP-AUTOMATION-CONNECTION-OPERATIONS-024 — where a file parameter may read
 * its value. A file is read with the system's own access to storage, so a
 * value the CALLER of a trigger chooses would let anyone who can reach the
 * trigger send any stored object to the service. One automation per source.
 */
type FileSourceTrigger = NonNullable<AppEncoded['automations']>[number]['trigger']

const forwardingApp = (
  root: string,
  trigger: FileSourceTrigger,
  attachments: string
): AppEncoded => ({
  name: 'atelier-marceau',
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'devis',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' },
        { id: 2, name: 'piece_jointe', type: 'single-attachment' },
        { id: 3, name: 'reference', type: 'single-line-text' },
      ],
    },
  ],
  connections: [messagingConnection(root, sendMessageOperation('multipart'))],
  automations: [
    {
      name: 'forward-inbound-file',
      trigger,
      actions: [
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'linkedin',
            operation: 'send-message',
            params: { chat_id: 'chat_7Q2w', text: QUOTE_MESSAGE, attachments },
          },
        },
      ],
    },
  ],
})

const WEBHOOK_TRIGGER: FileSourceTrigger = { type: 'webhook', method: 'POST' }
const QUOTE_CREATED: FileSourceTrigger = { type: 'record', table: 'devis', events: ['create'] }

/**
 * APP-AUTOMATION-CONNECTION-OPERATIONS-025 and -026 — an `object` or `array`
 * parameter filled with ONE whole `{{…}}` expression. A step builds the quote
 * the service expects, and the call passes it on: the parameter must receive
 * the object or the list itself, as the `record` actions do, never the text a
 * template renders it to.
 */
const QUOTE_LINES = [
  { label: 'Restauration fauteuil Louis XV', quantity: 1, unit_price: 840 },
  { label: 'Tissu velours, au mètre', quantity: 3.5, unit_price: 62 },
] as const

const quotingApp = (root: string, params: Readonly<Record<string, string>>): AppEncoded => ({
  name: 'atelier-marceau',
  auth: AUTH,
  connections: [
    {
      name: 'qonto',
      type: 'apiKey',
      props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
      baseUrl: root,
      operations: [
        {
          name: 'create-quote',
          method: 'POST',
          path: '/quotes',
          params: {
            payload: { in: 'body', type: 'object' },
            items: { in: 'body', type: 'array' },
          },
        },
      ],
    },
  ],
  automations: [
    {
      name: 'send-quote',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'build',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: `async function execute(context: CodeContext) { return { quote: { client_id: 'cli_7Q2w', currency: 'EUR', reference: 'DEV-2026-118', terms: { due_days: 30 } }, lines: ${JSON.stringify(QUOTE_LINES)} } }`,
          },
        },
        {
          name: 'fetch',
          type: 'connection',
          operator: 'call',
          props: { connection: 'qonto', operation: 'create-quote', params },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-CONNECTIONS-OPERATIONS: Call a Declared Endpoint by Name From Any Automation', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-001: URL-encodes query parameters and sends an array parameter as repeated keys',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Qonto-like connection declaring a transactions endpoint with a
      // string, a free-text and an array query parameter
      await startServerWithSchema({
        name: 'atelier-tresorerie',
        auth: AUTH,
        connections: [
          {
            name: 'qonto',
            type: 'apiKey',
            props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'list-transactions',
                method: 'GET',
                path: '/transactions',
                params: {
                  iban: { in: 'query', type: 'string', required: true },
                  label: { in: 'query', type: 'string' },
                  status: {
                    in: 'query',
                    type: 'array',
                    items: { type: 'string', enum: ['pending', 'completed', 'declined'] },
                  },
                },
              },
            ],
          },
        ],
        automations: [
          {
            name: 'rent-payments',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'qonto',
                  operation: 'list-transactions',
                  params: {
                    iban: 'FR7630006000011234567890189',
                    label: 'Loyer & charges',
                    status: ['pending', 'completed'],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'rent-payments')

      // THEN: The step succeeded and exactly one request reached the endpoint
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      const calls = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/api/transactions')
      )
      expect(calls).toHaveLength(1)

      // THEN: On the wire, the free text is encoded — the `&` inside it did not
      // split it into a second parameter — and the array is repeated keys
      const search = calls[0]!.search
      expect(search).toContain('iban=FR7630006000011234567890189')
      expect(search).toMatch(/label=Loyer(%20|\+)%26(%20|\+)charges/)
      expect(search.match(/(?:^\?|&)status=/g)).toHaveLength(2)
      expect(search).toContain('status=pending')
      expect(search).toContain('status=completed')
      expect(calls[0]!.method).toBe('GET')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-002: fills a path parameter into its segment of the path, encoded',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A catalogue endpoint addressing one product by its reference,
      // and a reference that holds a space and a slash
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'sellsy',
            type: 'bearer',
            props: { token: 'sellsy-token-atelier' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'get-product',
                method: 'GET',
                path: '/products/{reference}',
                params: { reference: { in: 'path', type: 'string', required: true } },
              },
            ],
          },
          call: {
            connection: 'sellsy',
            operation: 'get-product',
            params: { reference: 'REL 2026/042' },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')

      // THEN: The step succeeded
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The reference filled ONE segment — the slash inside it was
      // encoded rather than read as a second segment of the path
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.path).toMatch(/\/api\/products\/REL(%20|\+)2026%2F042$/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-003: sends body parameters as a JSON object and a header parameter as a request header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Brevo-like endpoint creating a contact from body parameters,
      // with an idempotency key sent as a header
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'brevo',
            type: 'apiKey',
            props: { key: 'xkeysib-atelier-4821', header: 'api-key' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'create-contact',
                method: 'POST',
                path: '/contacts',
                params: {
                  email: { in: 'body', type: 'string', required: true, format: 'email' },
                  listIds: { in: 'body', type: 'array', items: { type: 'integer' } },
                  updateEnabled: { in: 'body', type: 'boolean' },
                  'Idempotency-Key': { in: 'header', type: 'string' },
                },
              },
            ],
          },
          call: {
            connection: 'brevo',
            operation: 'create-contact',
            params: {
              email: 'claire.marceau@atelier-marceau.example',
              listIds: [7],
              updateEnabled: true,
              'Idempotency-Key': 'newsletter-2026-09-23-claire',
            },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: One POST carried exactly the body parameters, typed as declared —
      // the header parameter is NOT copied into the body
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.method).toBe('POST')
      expect(calls[0]!.headers['content-type']).toContain('application/json')
      expect(calls[0]!.body).toEqual({
        email: 'claire.marceau@atelier-marceau.example',
        listIds: [7],
        updateEnabled: true,
      })

      // THEN: The header parameter travelled as a header
      expect(calls[0]!.headers['idempotency-key']).toBe('newsletter-2026-09-23-claire')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-004: carries the API key of an API-key connection in the configured header',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Qonto's scheme — `login:secret` in the Authorization header, no
      // prefix — on a connection whose operation declares no auth of its own
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'qonto',
            type: 'apiKey',
            props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
            baseUrl: apiRoot(mockServer),
            operations: [{ name: 'get-organization', method: 'GET', path: '/organization' }],
          },
          call: { connection: 'qonto', operation: 'get-organization' },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The request carried the key exactly as configured
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.headers['authorization']).toBe('atelier-marceau:qonto-secret-4821')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-005: carries the encoded credentials of a basic connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A basic-auth connection (the scheme Lemlist and many ERPs use)
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'erp',
            type: 'basic',
            props: { username: 'atelier-marceau', password: 'reliure-2026' },
            baseUrl: apiRoot(mockServer),
            operations: [{ name: 'list-invoices', method: 'GET', path: '/invoices' }],
          },
          call: { connection: 'erp', operation: 'list-invoices' },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The request carried `Basic base64(username:password)`
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.headers['authorization']).toBe(
        `Basic ${Buffer.from('atelier-marceau:reliure-2026').toString('base64')}`
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-006: carries the token of a bearer connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A bearer connection — WhatsApp Cloud's system-user token scheme
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'whatsapp',
            type: 'bearer',
            props: { token: 'EAAG-atelier-system-user-token' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'send-message',
                method: 'POST',
                path: '/{phoneNumberId}/messages',
                params: {
                  phoneNumberId: { in: 'path', type: 'string', required: true },
                  to: { in: 'body', type: 'string', required: true },
                  type: { in: 'body', type: 'string', enum: ['text', 'template'] },
                },
              },
            ],
          },
          call: {
            connection: 'whatsapp',
            operation: 'send-message',
            params: { phoneNumberId: '109876543210', to: '33639981234', type: 'text' },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The request carried `Bearer <token>` to the right number's path
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.path).toMatch(/\/api\/109876543210\/messages$/)
      expect(calls[0]!.headers['authorization']).toBe('Bearer EAAG-atelier-system-user-token')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-007: refreshes an expired OAuth2 token before the call and sends the new token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A HubSpot-like OAuth2 connection whose stored token has already
      // expired (seeded by the test hint), with one contacts endpoint
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'hubspot',
            type: 'oauth2',
            props: {
              clientId: 'atelier-hubspot-client',
              clientSecret: 'atelier-hubspot-secret',
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenUrl: mockServer.getTokenUrl(),
              scopes: ['crm.objects.contacts.read'],
              redirectUri: 'https://atelier-marceau.example/api/connections/hubspot/callback',
              scope: 'user',
            },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'list-contacts',
                method: 'GET',
                path: '/crm/v3/objects/contacts',
                params: { limit: { in: 'query', type: 'integer' } },
              },
            ],
          },
          call: { connection: 'hubspot', operation: 'list-contacts', params: { limit: 50 } },
        }),
        { connectionTokenSeed: { hubspot: { expired: true } } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with the expired token
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: A refresh reached the token endpoint BEFORE the API call
      const refresh = await mockServer.waitForTokenRequest((r) => r.grantType === 'refresh_token')
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(new Date(calls[0]!.timestamp).getTime()).toBeGreaterThanOrEqual(
        new Date(refresh.timestamp).getTime()
      )

      // THEN: The call carried the freshly issued token (the mock issues JWTs)
      expect(calls[0]!.headers['authorization']).toMatch(/^Bearer eyJ/)
      expect(calls[0]!.search).toContain('limit=50')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-008: lets the next step read the decoded body as data and the response status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An organization endpoint answering a known body
      await mockServer.seedResponse('organization', {
        organization: { slug: 'atelier-marceau', legal_name: 'Atelier Marceau SARL' },
      })
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'qonto',
            type: 'apiKey',
            props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
            baseUrl: apiRoot(mockServer),
            operations: [{ name: 'get-organization', method: 'GET', path: '/organization' }],
          },
          call: { connection: 'qonto', operation: 'get-organization' },
          // AND: A second step that only reads what the call produced
          after: [
            {
              name: 'readResult',
              type: 'code',
              operator: 'runTypescript',
              props: {
                code: 'async function execute(context: CodeContext) { return { legalName: context.inputData.legalName, status: context.inputData.status } }',
                inputData: {
                  legalName: '{{steps.fetch.data.organization.legal_name}}',
                  status: '{{steps.fetch.response.status}}',
                },
              },
            },
          ],
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')

      // THEN: The call's own output holds the decoded body under `data`
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      expect(fetchStep?.output?.['data']).toEqual({
        organization: { slug: 'atelier-marceau', legal_name: 'Atelier Marceau SARL' },
      })

      // THEN: The next step read a body field and the status through templates
      const readResult = run.steps.find((step) => step.name === 'readResult')
      expect(readResult?.status, readResult?.error).toBe('completed')
      expect(readResult?.output?.['legalName']).toBe('Atelier Marceau SARL')
      expect(String(readResult?.output?.['status'])).toBe('200')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-009: reads every page with paginate all and returns their items as one array',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Three pages of transactions; the third says there is no next
      // page, and a fourth page exists that a reader must NOT reach
      const page = (n: number, next: number | null, labels: readonly string[]) =>
        mockServer.seedResponse(
          'transactions',
          {
            transactions: labels.map((label) => ({ label })),
            meta: { current_page: n, next_page: next },
          },
          200,
          // Page 1 is the plain seed: whether the first request names
          // `current_page=1` or omits it is the engine's choice
          n === 1 ? {} : { query: { current_page: String(n) } }
        )
      await page(1, 2, ['Papier Arches', 'Cuir de chèvre'])
      await page(2, 3, ["Feuille d'or", 'Colle de peau'])
      await page(3, null, ['Loyer septembre'])
      await page(4, null, ['NEVER READ'])
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'qonto',
            type: 'apiKey',
            props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'list-transactions',
                method: 'GET',
                path: '/transactions',
                params: { iban: { in: 'query', type: 'string', required: true } },
                pagination: {
                  style: 'page',
                  pageParam: 'current_page',
                  itemsPath: 'transactions',
                  nextPath: 'meta.next_page',
                },
              },
            ],
          },
          call: {
            connection: 'qonto',
            operation: 'list-transactions',
            params: { iban: 'FR7630006000011234567890189' },
            paginate: 'all',
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: `data` is the items of the three pages, in order, as one array
      expect(fetchStep?.output?.['data']).toEqual([
        { label: 'Papier Arches' },
        { label: 'Cuir de chèvre' },
        { label: "Feuille d'or" },
        { label: 'Colle de peau' },
        { label: 'Loyer septembre' },
      ])

      // THEN: Exactly three pages were requested — reading stopped where the
      // service said the last page was — each keeping the call's own params
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(3)
      for (const call of calls) expect(call.search).toContain('iban=FR7630006000011234567890189')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-010: stops after N pages with paginate N even when more remain',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A cursor-paginated contacts list whose every page names a next
      // cursor — without a bound, a reader would keep going
      await mockServer.seedResponse('contacts', {
        results: [{ email: 'claire.marceau@atelier-marceau.example' }],
        next_cursor: 'c2',
      })
      await mockServer.seedResponse(
        'contacts',
        { results: [{ email: 'paul.renard@reliures.example' }], next_cursor: 'c3' },
        200,
        { query: { cursor: 'c2' } }
      )
      await mockServer.seedResponse(
        'contacts',
        { results: [{ email: 'NEVER READ' }], next_cursor: 'c4' },
        200,
        { query: { cursor: 'c3' } }
      )
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'crm',
            type: 'bearer',
            props: { token: 'crm-token-atelier' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'list-contacts',
                method: 'GET',
                path: '/contacts',
                pagination: {
                  style: 'cursor',
                  cursorParam: 'cursor',
                  cursorPath: 'next_cursor',
                  itemsPath: 'results',
                },
              },
            ],
          },
          call: { connection: 'crm', operation: 'list-contacts', paginate: 2 },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with a bound of two pages
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: Two pages were read — the second through the first page's cursor
      // — and their items returned; the third page was never requested
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(2)
      expect(calls[0]!.search).not.toContain('cursor=')
      expect(calls[1]!.search).toContain('cursor=c2')
      expect(fetchStep?.output?.['data']).toEqual([
        { email: 'claire.marceau@atelier-marceau.example' },
        { email: 'paul.renard@reliures.example' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-011: fails the step on a non-2xx answer, naming the operation and the status',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A contact endpoint that answers 404 for the requested address
      // (seeded under both spellings of `@` a path encoder may produce)
      for (const path of [
        'contacts/inconnu%40atelier-marceau.example',
        'contacts/inconnu@atelier-marceau.example',
      ]) {
        await mockServer.seedResponse(
          path,
          { code: 'document_not_found', message: 'Contact does not exist' },
          404
        )
      }
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'brevo',
            type: 'apiKey',
            props: { key: 'xkeysib-atelier-4821', header: 'api-key' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'get-contact',
                method: 'GET',
                path: '/contacts/{identifier}',
                params: { identifier: { in: 'path', type: 'string', required: true } },
              },
            ],
          },
          call: {
            connection: 'brevo',
            operation: 'get-contact',
            params: { identifier: 'inconnu@atelier-marceau.example' },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')

      // THEN: The call reached the service once and was answered 404 ...
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)

      // THEN: ... so the step failed — not "completed" with an error body in
      // `data` — and its error names the operation and the status, which is
      // what an operator reading the run needs
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status).toBe('failed')
      expect(fetchStep?.error).toContain('get-contact')
      expect(fetchStep?.error).toContain('404')
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-012: retries a 429 carrying Retry-After after the delay and succeeds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A rate-limited endpoint that refuses the first request with
      // `Retry-After: 1` and accepts the next one
      await mockServer.seedResponse('contacts', { message: 'Too many requests' }, 429, {
        once: true,
        headers: { 'Retry-After': '1' },
      })
      await mockServer.seedResponse('contacts', { contacts: [{ id: 42 }] })
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'brevo',
            type: 'apiKey',
            props: { key: 'xkeysib-atelier-4821', header: 'api-key' },
            baseUrl: apiRoot(mockServer),
            operations: [{ name: 'list-contacts', method: 'GET', path: '/contacts' }],
          },
          call: { connection: 'brevo', operation: 'list-contacts' },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')

      // THEN: The step succeeded with the second answer
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')
      expect(fetchStep?.output?.['data']).toEqual({ contacts: [{ id: 42 }] })

      // THEN: It asked twice, and waited the second the service asked for
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(2)
      const waited =
        new Date(calls[1]!.timestamp).getTime() - new Date(calls[0]!.timestamp).getTime()
      expect(waited).toBeGreaterThanOrEqual(900)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-013: refuses to start an app whose call passes a literal of the wrong type, an undeclared parameter or an unknown operation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A Qonto connection declaring one endpoint with a required IBAN
      const qonto = {
        name: 'qonto',
        type: 'apiKey' as const,
        props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
        baseUrl: apiRoot(mockServer),
        operations: [
          {
            name: 'list-transactions',
            method: 'GET' as const,
            path: '/transactions',
            params: {
              iban: { in: 'query' as const, type: 'string' as const, required: true },
              per_page: { in: 'query' as const, type: 'integer' as const },
            },
          },
        ],
      }

      // WHEN / THEN: a literal of the wrong type is refused before the app
      // starts, naming the step and the parameter
      await expect(
        startServerWithSchema(
          callingApp({
            connection: qonto,
            call: {
              connection: 'qonto',
              operation: 'list-transactions',
              params: { iban: 'FR7630006000011234567890189', per_page: 'fifty' },
            },
          })
        )
      ).rejects.toThrow(/action 'fetch' parameter 'per_page' expects integer/)

      // WHEN / THEN: a parameter the operation does not declare is refused,
      // naming the ones it does
      await expect(
        startServerWithSchema(
          callingApp({
            connection: qonto,
            call: {
              connection: 'qonto',
              operation: 'list-transactions',
              params: { iban: 'FR7630006000011234567890189', sort_by: 'settled_at' },
            },
          })
        )
      ).rejects.toThrow(/passes parameter 'sort_by'[\s\S]*Accepted parameters: iban, per_page/)

      // WHEN / THEN: an operation the connection does not declare is refused
      await expect(
        startServerWithSchema(
          callingApp({
            connection: qonto,
            call: { connection: 'qonto', operation: 'list-invoices' },
          })
        )
      ).rejects.toThrow(
        /calls operation 'list-invoices'[\s\S]*Available operations: list-transactions/
      )

      // Positive control: the same connection with a call that fits boots
      await startServerWithSchema(
        callingApp({
          connection: qonto,
          call: {
            connection: 'qonto',
            operation: 'list-transactions',
            params: { iban: 'FR7630006000011234567890189', per_page: 50 },
          },
        })
      )
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────
  // One app, four connections, one automation per call. Generated from the 13
  // @spec tests above; the OAuth2 refresh case keeps its own boot because its
  // token is seeded per connection at user-create time.

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION: a developer can declare an endpoint once and call it from an automation, authenticated and paginated',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      mockServer,
      createAuthenticatedMember,
      signIn,
    }) => {
      test.setTimeout(180_000)

      const root = apiRoot(mockServer)
      const qonto = {
        name: 'qonto',
        type: 'apiKey' as const,
        props: { key: 'atelier-marceau:qonto-secret-4821', header: 'Authorization' },
        baseUrl: root,
        operations: [
          {
            name: 'list-transactions',
            method: 'GET' as const,
            path: '/transactions',
            params: {
              iban: { in: 'query' as const, type: 'string' as const, required: true },
              label: { in: 'query' as const, type: 'string' as const },
              status: {
                in: 'query' as const,
                type: 'array' as const,
                items: { type: 'string' as const, enum: ['pending', 'completed'] },
              },
            },
            pagination: {
              style: 'page' as const,
              pageParam: 'current_page',
              itemsPath: 'transactions',
              nextPath: 'meta.next_page',
            },
          },
        ],
      }

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-013: Refuse a call that does not fit', async () => {
        await expect(
          startServerWithSchema(
            callingApp({
              connection: qonto,
              call: { connection: 'qonto', operation: 'list-transactions', params: { iban: 42 } },
            })
          )
        ).rejects.toThrow(/parameter 'iban' expects string/)
      })

      await mockServer.seedResponse('transactions', {
        transactions: [{ label: 'Papier Arches' }],
        meta: { next_page: 2 },
      })
      await mockServer.seedResponse(
        'transactions',
        { transactions: [{ label: 'Loyer septembre' }], meta: { next_page: null } },
        200,
        { query: { current_page: '2' } }
      )
      await mockServer.seedResponse('contacts', { message: 'Too many requests' }, 429, {
        once: true,
        headers: { 'Retry-After': '1' },
      })
      await mockServer.seedResponse('contacts', { id: 42 })
      await mockServer.seedResponse('products/REL%202026%2F042', { message: 'gone' }, 404)

      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: AUTH,
        connections: [
          qonto,
          {
            name: 'brevo',
            type: 'apiKey',
            props: { key: 'xkeysib-atelier-4821', header: 'api-key' },
            baseUrl: root,
            operations: [
              {
                name: 'create-contact',
                method: 'POST',
                path: '/contacts',
                params: {
                  email: { in: 'body', type: 'string', required: true, format: 'email' },
                  'Idempotency-Key': { in: 'header', type: 'string' },
                },
              },
            ],
          },
          {
            name: 'erp',
            type: 'basic',
            props: { username: 'atelier-marceau', password: 'reliure-2026' },
            baseUrl: root,
            operations: [
              {
                name: 'get-product',
                method: 'GET',
                path: '/products/{reference}',
                params: { reference: { in: 'path', type: 'string', required: true } },
              },
            ],
          },
          {
            name: 'whatsapp',
            type: 'bearer',
            props: { token: 'EAAG-atelier-system-user-token' },
            baseUrl: root,
            operations: [{ name: 'get-profile', method: 'GET', path: '/profile' }],
          },
        ],
        automations: [
          {
            name: 'transactions',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'qonto',
                  operation: 'list-transactions',
                  params: {
                    iban: 'FR7630006000011234567890189',
                    label: 'Loyer & charges',
                    status: ['pending', 'completed'],
                  },
                  paginate: 'all',
                },
              },
              {
                name: 'readResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { status: context.inputData.status } }',
                  inputData: { status: '{{steps.fetch.response.status}}' },
                },
              },
            ],
          },
          {
            name: 'first-page',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'qonto',
                  operation: 'list-transactions',
                  params: { iban: 'FR7630006000011234567890189' },
                  paginate: 1,
                },
              },
            ],
          },
          {
            name: 'contact',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'brevo',
                  operation: 'create-contact',
                  params: {
                    email: 'claire.marceau@atelier-marceau.example',
                    'Idempotency-Key': 'k-1',
                  },
                },
              },
            ],
          },
          {
            name: 'product',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'erp',
                  operation: 'get-product',
                  params: { reference: 'REL 2026/042' },
                },
              },
            ],
          },
          {
            name: 'profile',
            trigger: { type: 'manual' },
            actions: [
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: { connection: 'whatsapp', operation: 'get-profile' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-009: Read every page', async () => {
        const run = await runAutomation(request, 'transactions')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        expect(fetchStep?.output?.['data']).toEqual([
          { label: 'Papier Arches' },
          { label: 'Loyer septembre' },
        ])
        const readResult = run.steps.find((step) => step.name === 'readResult')
        expect(String(readResult?.output?.['status'])).toBe('200')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-001: Encode the query, repeat array keys', async () => {
        const calls = (await mockServer.getApiRequests()).filter((r) =>
          r.path.endsWith('/api/transactions')
        )
        expect(calls).toHaveLength(2)
        expect(calls[0]!.search).toMatch(/label=Loyer(%20|\+)%26(%20|\+)charges/)
        expect(calls[0]!.search.match(/(?:^\?|&)status=/g)).toHaveLength(2)
        expect(calls[0]!.headers['authorization']).toBe('atelier-marceau:qonto-secret-4821')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-003: Send the body and the header parameter', async () => {
        const run = await runAutomation(request, 'contact')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        const calls = (await mockServer.getApiRequests()).filter((r) =>
          r.path.endsWith('/api/contacts')
        )
        expect(calls.at(-1)!.body).toEqual({ email: 'claire.marceau@atelier-marceau.example' })
        expect(calls.at(-1)!.headers['idempotency-key']).toBe('k-1')
        expect(calls.at(-1)!.headers['api-key']).toBe('xkeysib-atelier-4821')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-012: Retry after the 429 delay', async () => {
        const calls = (await mockServer.getApiRequests()).filter((r) =>
          r.path.endsWith('/api/contacts')
        )
        expect(calls).toHaveLength(2)
        const waited =
          new Date(calls[1]!.timestamp).getTime() - new Date(calls[0]!.timestamp).getTime()
        expect(waited).toBeGreaterThanOrEqual(900)
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-011: Fail on a 404, naming it', async () => {
        const run = await runAutomation(request, 'product')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status).toBe('failed')
        expect(fetchStep?.error).toContain('get-product')
        expect(fetchStep?.error).toContain('404')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-002: Fill the encoded path segment', async () => {
        const call = (await mockServer.getApiRequests()).find((r) => r.path.includes('/products/'))
        expect(call?.path).toMatch(/\/api\/products\/REL(%20|\+)2026%2F042$/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-005: Send basic credentials', async () => {
        const call = (await mockServer.getApiRequests()).find((r) => r.path.includes('/products/'))
        expect(call?.headers['authorization']).toBe(
          `Basic ${Buffer.from('atelier-marceau:reliure-2026').toString('base64')}`
        )
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-006: Send the bearer token', async () => {
        const run = await runAutomation(request, 'profile')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        const call = (await mockServer.getApiRequests()).find((r) => r.path.endsWith('/profile'))
        expect(call?.headers['authorization']).toBe('Bearer EAAG-atelier-system-user-token')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-004: Send the API key', async () => {
        const call = (await mockServer.getApiRequests()).find((r) =>
          r.path.endsWith('/transactions')
        )
        expect(call?.headers['authorization']).toBe('atelier-marceau:qonto-secret-4821')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-008: Expose data and status', async () => {
        const run = await runAutomation(request, 'profile')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.output?.['data']).toEqual({ ok: true, path: 'profile' })
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-010: Stop after N pages', async () => {
        const before = (await mockServer.getApiRequests()).length
        const run = await runAutomation(request, 'first-page')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        expect(fetchStep?.output?.['data']).toEqual([{ label: 'Papier Arches' }])
        expect((await mockServer.getApiRequests()).length - before).toBe(1)
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-007: Refresh an expired OAuth2 token first', async () => {
        await startServerWithSchema(
          callingApp({
            connection: {
              name: 'hubspot',
              type: 'oauth2',
              props: {
                clientId: 'atelier-hubspot-client',
                clientSecret: 'atelier-hubspot-secret',
                authorizationUrl: mockServer.getAuthorizationUrl(),
                tokenUrl: mockServer.getTokenUrl(),
                scopes: ['crm.objects.contacts.read'],
                redirectUri: 'https://atelier-marceau.example/api/connections/hubspot/callback',
                scope: 'user',
              },
              baseUrl: root,
              operations: [
                { name: 'list-contacts', method: 'GET', path: '/crm/v3/objects/contacts' },
              ],
            },
            call: { connection: 'hubspot', operation: 'list-contacts' },
          }),
          { connectionTokenSeed: { hubspot: { expired: true } } }
        )
        await createAuthenticatedAdmin()
        const run = await runAutomation(request, 'call-operation')
        const fetchStep = run.steps.find((step) => step.name === 'fetch')
        expect(fetchStep?.status, fetchStep?.error).toBe('completed')
        await mockServer.waitForTokenRequest((r) => r.grantType === 'refresh_token')
        const call = (await mockServer.getApiRequests()).find((r) =>
          r.path.endsWith('/crm/v3/objects/contacts')
        )
        expect(call?.headers['authorization']).toMatch(/^Bearer eyJ/)
      })

      // ── Story 2: APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-2: a developer reads a service that pages by last item id, to its last page', async () => {
          // The mock server keeps every request of the test; start this story's count at zero.
          await mockServer.clear()
          await seedCustomerPages(mockServer)
          await startServerWithSchema(stripeCustomersCall(apiRoot(mockServer)), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-014: reads every page of a last-item paginated operation, asking each page after the last id read, until has_more is false', async () => {
          const run = await runAutomation(request, 'call-operation')
          const fetchStep = run.steps.find((step) => step.name === 'fetch')
          const data = fetchStep?.output?.['data'] as ReadonlyArray<{ readonly id: string }>
          expect(data.map((customer) => customer.id)).toEqual(EVERY_CUSTOMER)
          expect(await mockServer.getApiRequests()).toHaveLength(3)
        })
      }

      // ── Story 3: APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-3: a developer sends a CSV line, a document and a file with its metadata exactly as each service expects', async () => {
          // The mock server keeps every request of the test; start this story's count at zero.
          await mockServer.clear()
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-018: Refuse an undeclared body placeholder', async () => {
          const app = driveUploadCall(apiRoot(mockServer))
          await expect(
            startServerWithSchema({
              ...app,
              connections: [
                {
                  name: 'drive',
                  type: 'bearer',
                  props: { token: 'atelier-marceau-drive-token' },
                  baseUrl: apiRoot(mockServer),
                  operations: [
                    {
                      ...uploadOperation,
                      body: {
                        kind: 'raw',
                        contentType: 'application/json',
                        content: '{"name": {{params.title}}}',
                      },
                    },
                  ],
                },
              ],
            } as const)
          ).rejects.toThrow(/upload-file[\s\S]*params\.title/)
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-019: Refuse a raw body with both content and file', async () => {
          const app = driveUploadCall(apiRoot(mockServer))
          await expect(
            startServerWithSchema({
              ...app,
              connections: [
                {
                  name: 'drive',
                  type: 'bearer',
                  props: { token: 'atelier-marceau-drive-token' },
                  baseUrl: apiRoot(mockServer),
                  operations: [
                    {
                      ...uploadOperation,
                      body: {
                        kind: 'raw',
                        contentType: 'text/plain',
                        content: 'Devis',
                        file: '{{params.file}}',
                      },
                    },
                  ],
                },
              ],
            } as const)
          ).rejects.toThrow(/upload-file[\s\S]*content/)
        })

        await startServerWithSchema(driveUploadCall(apiRoot(mockServer)), { freshDatabase: true })
        await createAuthenticatedAdmin()

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-017: Send metadata and bytes as multipart/related', async () => {
          const run = await runAutomation(request, 'call-operation')
          const fetchStep = run.steps.find((step) => step.name === 'fetch')
          expect(fetchStep?.status, fetchStep?.error).toBe('completed')
          const calls = await mockServer.getApiRequests()
          const contentType = calls.at(-1)!.headers['content-type'] ?? ''
          expect(contentType).toMatch(/^multipart\/related;/)
          const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1] ?? ''
          const parts = multipartParts(calls.at(-1)!.rawBody, boundary)
          expect(JSON.parse(parts[0]!.body)).toMatchObject({ name: QUOTE_FILE_NAME })
          expect(parts[1]!.body).toBe(QUOTE_TEXT)
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-015: Send a CSV line as written', async () => {
          await mockServer.clear()
          await startServerWithSchema(
            callingApp({
              connection: {
                name: 'compta',
                type: 'bearer',
                props: { token: 'cpt_atelier_marceau' },
                baseUrl: apiRoot(mockServer),
                operations: [
                  {
                    name: 'import-quote',
                    method: 'POST',
                    path: '/imports/quotes',
                    params: {
                      reference: { in: 'body', type: 'string', required: true },
                      amount: { in: 'body', type: 'number', required: true },
                    },
                    body: {
                      kind: 'raw',
                      contentType: 'text/csv; charset=utf-8',
                      content: 'reference;amount\n{{params.reference}};{{params.amount}}\n',
                    },
                  },
                ],
              },
              call: {
                connection: 'compta',
                operation: 'import-quote',
                params: { reference: 'DEV-2026-118', amount: 2340 },
              },
            }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await runAutomation(request, 'call-operation')
          const calls = await mockServer.getApiRequests()
          expect(calls[0]!.headers['content-type']).toBe('text/csv; charset=utf-8')
          expect(calls[0]!.rawBody).toBe('reference;amount\nDEV-2026-118;2340\n')
        })

        await test.step("APP-AUTOMATION-CONNECTION-OPERATIONS-016: Send a file's bytes as a raw body", async () => {
          await mockServer.clear()
          await startServerWithSchema(
            callingApp({
              connection: {
                name: 'archive',
                type: 'bearer',
                props: { token: 'arc_atelier_marceau' },
                baseUrl: apiRoot(mockServer),
                operations: [
                  {
                    name: 'store-document',
                    method: 'PUT',
                    path: '/documents/{reference}',
                    params: {
                      reference: { in: 'path', type: 'string', required: true },
                      mimeType: { in: 'body', type: 'string', required: true },
                      file: { in: 'body', type: 'string', required: true },
                    },
                    body: {
                      kind: 'raw',
                      contentType: '{{params.mimeType}}',
                      file: '{{params.file}}',
                    },
                  },
                ],
              },
              call: {
                connection: 'archive',
                operation: 'store-document',
                params: { reference: 'DEV-2026-118', mimeType: 'text/plain', file: QUOTE_DATA_URI },
              },
            }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await runAutomation(request, 'call-operation')
          const calls = await mockServer.getApiRequests()
          expect(calls[0]!.headers['content-type']).toBe('text/plain')
          expect(calls[0]!.rawBody).toBe(QUOTE_TEXT)
        })
      }

      // ── Story 4: APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-4: a developer sends a stored file, an attachment and an inlined file to a messaging service', async () => {
          // The steps below boot their own app; this marks where the story starts.
          expect(sendMessageOperation('multipart').params.attachments.type).toBe('file')
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-023: Refuse a file part in a JSON body', async () => {
          await expect(
            startServerWithSchema(
              callingApp({
                connection: messagingConnection(apiRoot(mockServer), sendMessageOperation('json')),
                call: {
                  connection: 'linkedin',
                  operation: 'send-message',
                  params: {
                    chat_id: 'chat_7Q2w',
                    text: QUOTE_MESSAGE,
                    attachments: QUOTE_DATA_URI,
                  },
                },
              })
            )
          ).rejects.toThrow(/send-message[\s\S]*attachments/)
        })

        await mockServer.clear()
        await startServerWithSchema(storedQuoteApp(apiRoot(mockServer)), { freshDatabase: true })
        await createAuthenticatedAdmin()

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-020: Send a stored file as a file part', async () => {
          const run = await runAutomation(request, 'send-stored-quote')
          const fetchStep = run.steps.find((step) => step.name === 'fetch')
          expect(fetchStep?.status, fetchStep?.error).toBe('completed')
          const parts = await lastFormDataParts(mockServer)
          const file = parts.find((part) => dispositionOf(part.headers).name === 'attachments')
          expect(dispositionOf(file!.headers).filename).toBe(QUOTE_UPLOAD_NAME)
          expect(file?.body).toBe(QUOTE_TEXT)
          const before = (await mockServer.getApiRequests()).length
          const trigger = await request.post('/api/automations/send-missing-quote/trigger')
          expect(trigger.status()).toBe(200)
          const { id } = (await trigger.json()) as { readonly id: string }
          const detail = await request.get(`/api/automations/runs/${id}`)
          const missing = (await detail.json()) as { readonly steps: readonly RunStep[] }
          const failed = missing.steps.find((step) => step.name === 'fetch')
          expect(failed?.status).toBe('failed')
          expect(failed?.error).toContain('devis/jamais-televerse.txt')
          expect(await mockServer.getApiRequests()).toHaveLength(before)
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-021: Send an attachment field value', async () => {
          await mockServer.clear()
          await startServerWithSchema(attachedQuoteApp(apiRoot(mockServer)), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const upload = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: QUOTE_UPLOAD_NAME,
                mimeType: 'text/plain',
                buffer: Buffer.from(QUOTE_TEXT, 'utf-8'),
              },
            },
          })
          const { key } = (await upload.json()) as { readonly key: string }
          await request.post('/api/tables/devis/records', {
            data: { fields: { client: 'Claire Marceau', piece_jointe: key } },
          })
          await mockServer.waitForApiRequest((r) => r.path.endsWith('/v1/chats/chat_7Q2w/messages'))
          const parts = await lastFormDataParts(mockServer)
          const file = parts.find((part) => dispositionOf(part.headers).name === 'attachments')
          expect(file?.body).toBe(QUOTE_TEXT)
          expect(dispositionOf(file!.headers).filename).toBe(QUOTE_UPLOAD_NAME)
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-022: Inline a file as base64 in JSON', async () => {
          await mockServer.clear()
          await startServerWithSchema(
            callingApp({
              connection: messagingConnection(
                apiRoot(mockServer),
                sendMessageOperation('json', 'base64')
              ),
              call: {
                connection: 'linkedin',
                operation: 'send-message',
                params: { chat_id: 'chat_7Q2w', text: QUOTE_MESSAGE, attachments: QUOTE_DATA_URI },
              },
            }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const run = await runAutomation(request, 'call-operation')
          expect(run.steps.find((step) => step.name === 'fetch')?.status).toBe('completed')
          const body = JSON.parse((await mockServer.getApiRequests()).at(-1)!.rawBody) as Record<
            string,
            unknown
          >
          expect(body['attachments']).toBe(Buffer.from(QUOTE_TEXT, 'utf-8').toString('base64'))
        })
      }

      // ── Story 5: APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-5
      {
        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-5: a developer cannot let a trigger caller choose which stored file is sent', async () => {
          // The steps below boot their own app; this marks where the story starts.
          expect(sendMessageOperation('multipart').params.attachments.type).toBe('file')
        })

        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-024: Refuse a file parameter read from the trigger', async () => {
          await expect(
            startServerWithSchema(forwardingApp(root, WEBHOOK_TRIGGER, '{{trigger.data.body.key}}'))
          ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)
          await expect(
            startServerWithSchema(
              forwardingApp(root, QUOTE_CREATED, '{{trigger.data.record.reference}}')
            )
          ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)
          await startServerWithSchema(
            forwardingApp(root, QUOTE_CREATED, '{{trigger.data.record.piece_jointe}}')
          )
        })
      }

      // ── Story 6: APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-6
      {
        await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-6: a developer passes the quote and the line items a step built to an operation as an object and a list', async () => {
          // The mock server keeps every request of the test; start this story's count at zero.
          await mockServer.clear()
          await startServerWithSchema(
            quotingApp(root, {
              payload: '{{steps.build.quote}}',
              items: '{{ steps.build.lines }}',
            }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step("APP-AUTOMATION-CONNECTION-OPERATIONS-025: Send a step's object as an object", async () => {
          const run = await runAutomation(request, 'send-quote')
          const fetchStep = run.steps.find((step) => step.name === 'fetch')
          expect(fetchStep?.status, fetchStep?.error).toBe('completed')
          const body = JSON.parse((await mockServer.getApiRequests()).at(-1)!.rawBody) as Record<
            string,
            unknown
          >
          expect(body['payload']).toEqual({
            client_id: 'cli_7Q2w',
            currency: 'EUR',
            reference: 'DEV-2026-118',
            terms: { due_days: 30 },
          })
        })

        await test.step("APP-AUTOMATION-CONNECTION-OPERATIONS-026: Send a step's line items as a list", async () => {
          const body = JSON.parse((await mockServer.getApiRequests()).at(-1)!.rawBody) as Record<
            string,
            unknown
          >
          expect(body['items']).toEqual(QUOTE_LINES)
        })
      }

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-027: a run someone started by hand sends no file a table field stores to a connection, named by key through a step, and a key nothing holds fails alike with nothing sent', async () => {
        await mockServer.clear()
        // GIVEN: the joinery, whose quotes are attached to quote records in
        // `quotes`, a `brochures` bucket no field stores into, and a "send a
        // document" tool any member may start by hand: a first step picks the
        // key she types, and the call sends that file to the prospect
        const root = apiRoot(mockServer)
        await startServerWithSchema(
          {
            name: 'atelier-marceau',
            auth: AUTH,
            buckets: [{ name: 'quotes' }, { name: 'brochures' }],
            tables: [
              {
                id: 1,
                name: 'devis',
                fields: [
                  { id: 1, name: 'client', type: 'single-line-text' },
                  { id: 2, name: 'piece_jointe', type: 'single-attachment', bucket: 'quotes' },
                ],
                permissions: { read: ['admin'], create: ['admin'] },
              },
            ],
            connections: [messagingConnection(root, sendMessageOperation('multipart'))],
            automations: [
              {
                name: 'send-document',
                trigger: { type: 'manual', label: 'Send a document', requiredRole: 'member' },
                actions: [
                  {
                    name: 'pick',
                    type: 'data',
                    operator: 'set',
                    props: { value: '{{trigger.data.key}}' },
                  },
                  {
                    name: 'fetch',
                    type: 'connection',
                    operator: 'call',
                    props: {
                      connection: 'linkedin',
                      operation: 'send-message',
                      params: {
                        chat_id: 'chat_7Q2w',
                        text: QUOTE_MESSAGE,
                        attachments: '{{steps.pick.value}}',
                      },
                    },
                  },
                ],
              },
            ],
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const uploadTo = async (bucket: string, name: string, text: string) => {
          const response = await request.post(`/api/buckets/${bucket}/files`, {
            multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(text) } },
          })
          expect(response.status()).toBe(201)
          return ((await response.json()) as { key: string }).key
        }
        const quoteKey = await uploadTo('quotes', QUOTE_UPLOAD_NAME, QUOTE_TEXT)
        const brochureKey = await uploadTo(
          'brochures',
          'brochure-atelier.txt',
          'Atelier Marceau — ébénisterie sur mesure'
        )
        const created = await request.post('/api/tables/devis/records', {
          data: { fields: { client: 'Claire Morel', piece_jointe: quoteKey } },
        })
        expect(created.status()).toBe(201)
        await createAuthenticatedMember({ email: 'nadia@marceau.example', password: 'Pass123!' })
        const send = async (key: string) => {
          const response = await request.post('/api/automations/send-document/trigger', {
            data: { key },
          })
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { status: string; error?: string }
          return { status: body.status, error: body.error }
        }
        const sent = async () =>
          (await mockServer.getApiRequests()).filter((r) => r.path.includes('/v1/chats/'))

        // WHEN: she sends Claire's quote by its key, then a key nothing holds
        const refused = await send(quoteKey)
        const missing = await send('quotes/devis-inexistant.txt')

        // THEN: both runs fail with Resource not found, word for word alike
        expect(refused).toEqual({ status: 'failed', error: 'Resource not found' })
        expect(missing).toEqual(refused)

        // AND: the service received nothing
        expect(await sent()).toHaveLength(0)

        // WHEN (control): she sends the brochure, in a bucket no field stores into
        const brochure = await send(brochureKey)

        // THEN (control): the service received the brochure, once
        expect(brochure.status).toBe('completed')
        const calls = await sent()
        expect(calls).toHaveLength(1)
        expect(calls[0]!.rawBody).toContain('ébénisterie sur mesure')
      })

      await test.step('APP-AUTOMATION-CONNECTION-OPERATIONS-REGRESSION-7 + APP-AUTOMATION-CONNECTION-OPERATIONS-028: a key nothing holds is named to an admin who started the run by hand, and reads Resource not found to a member, with nothing sent either way', async () => {
        // GIVEN: the joinery's "send the signed quote" tool, which any member may
        // start by hand and which sends a quote key written in its configuration,
        // a key nothing was ever stored under. Inès is an admin, Nadia a member
        await mockServer.clear()
        const app = storedQuoteApp(apiRoot(mockServer))
        await startServerWithSchema(
          {
            ...app,
            automations: (app.automations ?? []).map((automation) =>
              automation.name === 'send-missing-quote'
                ? {
                    ...automation,
                    trigger: {
                      type: 'manual',
                      label: 'Send the signed quote',
                      requiredRole: 'member',
                    },
                  }
                : automation
            ),
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@marceau.example', password: 'Pass123!' })
        await createAuthenticatedMember({ email: 'nadia@marceau.example', password: 'Pass123!' })
        const send = async () => {
          const response = await request.post('/api/automations/send-missing-quote/trigger')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { id: string; status: string; error?: string }
          const detail = await request.get(`/api/automations/runs/${body.id}`)
          expect(detail.status()).toBe(200)
          const run = (await detail.json()) as { readonly steps: readonly RunStep[] }
          return { answer: body, step: run.steps.find((step) => step.name === 'fetch') }
        }
        const sent = async () =>
          (await mockServer.getApiRequests()).filter((r) => r.path.includes('/v1/chats/'))

        // WHEN: Nadia starts it
        const member = await send()

        // THEN: the trigger answer and the run detail she reads say Resource not
        // found, and name no key
        expect(member.answer).toMatchObject({ status: 'failed', error: 'Resource not found' })
        expect(member.step).toMatchObject({ status: 'failed', error: 'Resource not found' })
        expect(JSON.stringify(member)).not.toContain('jamais-televerse')

        // WHEN: Inès, an admin, starts it
        await signIn({ email: 'ines@marceau.example', password: 'Pass123!' })
        const admin = await send()

        // THEN: the step fails naming the file, as for a run nobody started: she
        // may read every bucket and every record, so the name tells her nothing
        // she could not read
        expect(admin.answer.status).toBe('failed')
        expect(admin.step?.status).toBe('failed')
        expect(admin.step?.error).toContain('devis/jamais-televerse.txt')

        // AND: the service received nothing from either run
        expect(await sent()).toHaveLength(0)
      })
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-014: reads every page of a last-item paginated operation, asking each page after the last id read, until has_more is false',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: Three pages of customers paged the Stripe way, and a fourth page
      // behind a `has_more: false` that a reader must NOT reach
      await seedCustomerPages(mockServer)
      await startServerWithSchema(stripeCustomersCall(apiRoot(mockServer)))
      await createAuthenticatedAdmin()

      // WHEN: The automation reads every page
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: `data` holds the customers of the three pages, in order
      const data = fetchStep?.output?.['data'] as ReadonlyArray<{ readonly id: string }>
      expect(data.map((customer) => customer.id)).toEqual(EVERY_CUSTOMER)

      // AND: Exactly three requests were made: the first without a cursor,
      // each next one naming the last id of the page before it
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(3)
      expect(calls[0]!.search).not.toContain('starting_after')
      expect(calls[1]!.search).toContain('starting_after=cus_verlaine')
      expect(calls[2]!.search).toContain('starting_after=cus_moreau')
      for (const call of calls) expect(call.search).toContain('limit=2')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-015: sends a raw body exactly as written, with its placeholders filled and its content type',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An accounting import endpoint that takes one CSV line per quote
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'compta',
            type: 'bearer',
            props: { token: 'cpt_atelier_marceau' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'import-quote',
                method: 'POST',
                path: '/imports/quotes',
                params: {
                  reference: { in: 'body', type: 'string', required: true },
                  amount: { in: 'body', type: 'number', required: true },
                },
                body: {
                  kind: 'raw',
                  contentType: 'text/csv; charset=utf-8',
                  content: 'reference;amount\n{{params.reference}};{{params.amount}}\n',
                },
              },
            ],
          },
          call: {
            connection: 'compta',
            operation: 'import-quote',
            params: { reference: 'DEV-2026-118', amount: 2340 },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The body on the wire is the text as written, placeholders filled
      // as text — not a JSON object of the parameters
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.method).toBe('POST')
      expect(calls[0]!.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(calls[0]!.rawBody).toBe('reference;amount\nDEV-2026-118;2340\n')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-016: sends the bytes of a file named by a data URI as a raw body, unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: An endpoint that stores one document per request, its type in
      // the Content-Type header, its bytes as the body
      await startServerWithSchema(
        callingApp({
          connection: {
            name: 'archive',
            type: 'bearer',
            props: { token: 'arc_atelier_marceau' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'store-document',
                method: 'PUT',
                path: '/documents/{reference}',
                params: {
                  reference: { in: 'path', type: 'string', required: true },
                  mimeType: { in: 'body', type: 'string', required: true },
                  file: { in: 'body', type: 'string', required: true },
                },
                body: { kind: 'raw', contentType: '{{params.mimeType}}', file: '{{params.file}}' },
              },
            ],
          },
          call: {
            connection: 'archive',
            operation: 'store-document',
            params: { reference: 'DEV-2026-118', mimeType: 'text/plain', file: QUOTE_DATA_URI },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The body is the file's bytes, decoded from the data URI — not
      // the URI itself — under the content type the call named
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.path).toContain('/documents/DEV-2026-118')
      expect(calls[0]!.headers['content-type']).toBe('text/plain')
      expect(calls[0]!.rawBody).toBe(QUOTE_TEXT)
      expect(calls[0]!.rawBody).not.toContain('base64')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-017: sends a multipart-related body as ordered parts under a generated boundary, the JSON part escaping what it inserts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Drive-like upload taking JSON metadata then the file's bytes
      await startServerWithSchema(driveUploadCall(apiRoot(mockServer)))
      await createAuthenticatedAdmin()

      // WHEN: The automation uploads the quote
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: One request, typed multipart/related with a boundary and, as its
      // `type`, the first part's media type
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.search).toBe('?uploadType=multipart')
      const contentType = calls[0]!.headers['content-type'] ?? ''
      expect(contentType).toMatch(/^multipart\/related;/)
      expect(contentType).toContain('type="application/json"')
      const boundary = /boundary="?([^";]+)"?/.exec(contentType)?.[1] ?? ''
      expect(boundary.length).toBeGreaterThan(0)

      // THEN: The body closes with the boundary, and holds two parts in order
      expect(calls[0]!.rawBody.trimEnd().endsWith(`--${boundary}--`)).toBe(true)
      const parts = multipartParts(calls[0]!.rawBody, boundary)
      expect(parts).toHaveLength(2)

      // THEN: The first part is the metadata as JSON — the double quote in the
      // name escaped, the array inserted as an array
      expect(parts[0]!.headers).toMatch(/^Content-Type: application\/json; charset=UTF-8$/im)
      expect(JSON.parse(parts[0]!.body)).toEqual({
        name: QUOTE_FILE_NAME,
        mimeType: 'text/plain',
        parents: ['1AtelierMarceauDevis'],
      })

      // THEN: The second part is the file's bytes under the type the call named
      expect(parts[1]!.headers).toMatch(/^Content-Type: text\/plain$/im)
      expect(parts[1]!.body).toBe(QUOTE_TEXT)

      // THEN: The connection's own authentication still travels
      expect(calls[0]!.headers['authorization']).toBe('Bearer atelier-marceau-drive-token')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-018: refuses to start an app whose body placeholder names a parameter the operation does not declare in body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: The upload operation, its JSON part reading `params.title`,
      // which is declared nowhere — the metadata would always be sent empty
      const app = driveUploadCall(apiRoot(mockServer))
      const misnamed = {
        ...app,
        connections: [
          {
            name: 'drive',
            type: 'bearer',
            props: { token: 'atelier-marceau-drive-token' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                ...uploadOperation,
                body: {
                  kind: 'multipart-related',
                  parts: [
                    {
                      contentType: 'application/json; charset=UTF-8',
                      content: '{"name": {{params.title}}}',
                    },
                    { contentType: '{{params.mimeType}}', file: '{{params.file}}' },
                  ],
                },
              },
            ],
          },
        ],
      } as const

      // WHEN / THEN: Refused before it starts, naming the operation and the
      // placeholder
      await expect(startServerWithSchema(misnamed)).rejects.toThrow(
        /upload-file[\s\S]*params\.title/
      )
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-019: refuses to start an app whose raw body or part declares both content and file, or neither',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A raw body carrying both written text and a file
      const both = callingApp({
        connection: {
          name: 'archive',
          type: 'bearer',
          props: { token: 'arc_atelier_marceau' },
          baseUrl: apiRoot(mockServer),
          operations: [
            {
              name: 'store-document',
              method: 'POST',
              path: '/documents',
              params: { file: { in: 'body', type: 'string', required: true } },
              body: {
                kind: 'raw',
                contentType: 'text/plain',
                content: 'Devis 2026-118',
                file: '{{params.file}}',
              },
            },
          ],
        },
        call: {
          connection: 'archive',
          operation: 'store-document',
          params: { file: QUOTE_DATA_URI },
        },
      })

      // WHEN / THEN: Refused, naming the operation
      await expect(startServerWithSchema(both)).rejects.toThrow(/store-document[\s\S]*content/)

      // GIVEN / WHEN / THEN: A part carrying neither is refused too
      const neither = {
        ...both,
        connections: [
          {
            name: 'archive',
            type: 'bearer',
            props: { token: 'arc_atelier_marceau' },
            baseUrl: apiRoot(mockServer),
            operations: [
              {
                name: 'store-document',
                method: 'POST',
                path: '/documents',
                params: { file: { in: 'body', type: 'string', required: true } },
                body: {
                  kind: 'multipart-related',
                  parts: [{ contentType: 'application/json' }],
                },
              },
            ],
          },
        ],
      } as const
      await expect(startServerWithSchema(neither)).rejects.toThrow(/store-document/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-020: sends a file parameter named by a storage key as a multipart/form-data file part with its file name and content type, and fails the step on a key nothing is stored under',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A messaging connection whose send-message operation takes a
      // file parameter in a multipart body, and an automation that stores the
      // quote, then sends the key the upload returned
      await startServerWithSchema(storedQuoteApp(apiRoot(mockServer)))
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'send-stored-quote')

      // THEN: The call succeeded
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The service received one multipart/form-data message: the text
      // as a plain field, the quote as a file part carrying its name, its
      // content type and its exact bytes
      const parts = await lastFormDataParts(mockServer)
      const text = parts.find((part) => dispositionOf(part.headers).name === 'text')
      expect(text?.body).toBe(QUOTE_MESSAGE)
      expect(dispositionOf(text!.headers).filename).toBeUndefined()
      const file = parts.find((part) => dispositionOf(part.headers).name === 'attachments')
      expect(dispositionOf(file!.headers).filename).toBe(QUOTE_UPLOAD_NAME)
      expect(partContentType(file!.headers)).toMatch(/^text\/plain/)
      expect(file?.body).toBe(QUOTE_TEXT)
      const sent = (await mockServer.getApiRequests()).at(-1)
      expect(sent?.path).toMatch(/\/v1\/chats\/chat_7Q2w\/messages$/)
      expect(sent?.headers['x-api-key']).toBe(MESSAGING_KEY)

      // WHEN: Another automation sends a key nothing was ever stored under
      const before = (await mockServer.getApiRequests()).length
      const trigger = await request.post('/api/automations/send-missing-quote/trigger')
      expect(trigger.status()).toBe(200)
      const { id } = (await trigger.json()) as { readonly id: string }
      const detail = await request.get(`/api/automations/runs/${id}`)
      const missing = (await detail.json()) as { readonly steps: readonly RunStep[] }

      // THEN: The step fails naming the file, and nothing was sent with an
      // empty part in its place
      const failed = missing.steps.find((step) => step.name === 'fetch')
      expect(failed?.status).toBe('failed')
      expect(failed?.error).toContain('devis/jamais-televerse.txt')
      expect(await mockServer.getApiRequests()).toHaveLength(before)
    }
  )

  test(
    "APP-AUTOMATION-CONNECTION-OPERATIONS-021: sends an attachment field's value as a file part carrying the stored bytes, the uploaded file name and the attachment's content type",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A quotes table with an attachment field, and an automation that
      // sends the field's value as the attachment when a quote is created
      await startServerWithSchema(attachedQuoteApp(apiRoot(mockServer)))
      await createAuthenticatedAdmin()

      // WHEN: Someone files a quote with the document attached
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: QUOTE_UPLOAD_NAME,
            mimeType: 'text/plain',
            buffer: Buffer.from(QUOTE_TEXT, 'utf-8'),
          },
        },
      })
      expect(upload.status()).toBe(201)
      const { key } = (await upload.json()) as { readonly key: string }
      const created = await request.post('/api/tables/devis/records', {
        data: { fields: { client: 'Claire Marceau', piece_jointe: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: The service received the message with the quote as a file part:
      // the bytes stored for the attachment, the name it was uploaded under —
      // not the storage key — and its content type
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/v1/chats/chat_7Q2w/messages'))
      const parts = await lastFormDataParts(mockServer)
      const file = parts.find((part) => dispositionOf(part.headers).name === 'attachments')
      expect(file?.body).toBe(QUOTE_TEXT)
      expect(dispositionOf(file!.headers).filename).toBe(QUOTE_UPLOAD_NAME)
      expect(partContentType(file!.headers)).toMatch(/^text\/plain/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-022: inlines a file parameter declared encoding: base64 as one base64 string in a JSON body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: The same operation sending a JSON body, its file parameter
      // declared `encoding: base64`, called with the quote as a data URI
      await startServerWithSchema(
        callingApp({
          connection: messagingConnection(
            apiRoot(mockServer),
            sendMessageOperation('json', 'base64')
          ),
          call: {
            connection: 'linkedin',
            operation: 'send-message',
            params: { chat_id: 'chat_7Q2w', text: QUOTE_MESSAGE, attachments: QUOTE_DATA_URI },
          },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'call-operation')
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The service received a JSON object whose attachments field is
      // the base64 of the quote's bytes — which decodes back to the quote
      const sent = (await mockServer.getApiRequests()).at(-1)
      expect(sent?.headers['content-type']).toMatch(/^application\/json/)
      const body = JSON.parse(sent!.rawBody) as Record<string, unknown>
      expect(body['text']).toBe(QUOTE_MESSAGE)
      expect(body['attachments']).toBe(Buffer.from(QUOTE_TEXT, 'utf-8').toString('base64'))
      expect(Buffer.from(String(body['attachments']), 'base64').toString('utf-8')).toBe(QUOTE_TEXT)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-023: refuses to start an app whose file parameter is not in the body, whose encoding sits on another type, or whose file part has no multipart body to travel in',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      const root = apiRoot(mockServer)
      const call: CallProps = {
        connection: 'linkedin',
        operation: 'send-message',
        // A literal data URI, which the literal check accepts, so only the
        // operation's own rules can refuse the app
        params: { chat_id: 'chat_7Q2w', text: QUOTE_MESSAGE, attachments: QUOTE_DATA_URI },
      }
      const withOperation = (operation: ReturnType<typeof sendMessageOperation>): AppEncoded =>
        callingApp({ connection: messagingConnection(root, operation), call })
      const base = sendMessageOperation('multipart')

      // GIVEN: The messaging operation, each time with one rule broken
      // WHEN: Its file parameter is sent in the query string
      // THEN: The app is refused, naming the operation and the parameter
      await expect(
        startServerWithSchema(
          withOperation({
            ...base,
            params: { ...base.params, attachments: { in: 'query', type: 'file', required: true } },
          } as unknown as ReturnType<typeof sendMessageOperation>)
        )
      ).rejects.toThrow(/send-message[\s\S]*attachments/)

      // WHEN: `encoding` sits on a string parameter
      // THEN: Refused, naming `encoding`
      await expect(
        startServerWithSchema(
          withOperation({
            ...base,
            params: {
              ...base.params,
              text: { in: 'body', type: 'string', required: true, encoding: 'base64' },
            },
          } as unknown as ReturnType<typeof sendMessageOperation>)
        )
      ).rejects.toThrow(/send-message[\s\S]*encoding/)

      // WHEN: A file parameter without `encoding` sits in a JSON body, which
      // has no part to carry it
      // THEN: Refused, naming the parameter
      await expect(
        startServerWithSchema(withOperation(sendMessageOperation('json')))
      ).rejects.toThrow(/send-message[\s\S]*attachments/)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-024: refuses to start an app whose file parameter reads the trigger, except an attachment field of the record that started a record trigger',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      const root = apiRoot(mockServer)

      // GIVEN: A messaging operation whose `attachments` parameter is a file
      // WHEN: A webhook automation passes it a key from the request body
      // THEN: The app is refused, naming the automation, the parameter and the trigger
      await expect(
        startServerWithSchema(forwardingApp(root, WEBHOOK_TRIGGER, '{{trigger.data.body.key}}'))
      ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)

      // WHEN: A manual automation passes it a value of its run input
      // THEN: Refused too — any trigger path the caller fills is refused
      await expect(
        startServerWithSchema(forwardingApp(root, { type: 'manual' }, '{{trigger.data.key}}'))
      ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)

      // WHEN: The trigger value is only part of the template
      // THEN: Refused — the reference anywhere in the value is enough
      await expect(
        startServerWithSchema(
          forwardingApp(root, WEBHOOK_TRIGGER, 'devis/{{trigger.data.body.name}}.txt')
        )
      ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)

      // WHEN: A record automation passes it a TEXT field of the record, which
      // anyone who may write the record can fill with any key
      // THEN: Refused — only an attachment field is accepted from the record
      await expect(
        startServerWithSchema(
          forwardingApp(root, QUOTE_CREATED, '{{trigger.data.record.reference}}')
        )
      ).rejects.toThrow(/forward-inbound-file[\s\S]*attachments[\s\S]*trigger/)

      // WHEN: A record automation passes it the record's attachment field
      // THEN: The app starts — an attachment value is checked when it is written
      await startServerWithSchema(
        forwardingApp(root, QUOTE_CREATED, '{{trigger.data.record.piece_jointe}}')
      )

      // WHEN: The webhook automation passes it a literal key instead
      // THEN: The app starts — the operator chose the file, not the caller
      await startServerWithSchema(forwardingApp(root, WEBHOOK_TRIGGER, 'devis/devis-2026-118.txt'))
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-025: sends an object parameter filled with one whole template as the object a previous step produced, not as its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A create-quote endpoint whose `payload` body parameter is an
      // object, and a first step that builds the quote as an object
      await startServerWithSchema(
        quotingApp(apiRoot(mockServer), { payload: '{{steps.build.quote}}' })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs, passing the step's object as one whole template
      const run = await runAutomation(request, 'send-quote')

      // THEN: The call succeeded — the object passed the operation's type check
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The service received the object itself, nested values typed, and
      // not the string a template would have rendered it to
      const calls = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/api/quotes')
      )
      expect(calls).toHaveLength(1)
      expect(calls[0]!.headers['content-type']).toContain('application/json')
      expect(JSON.parse(calls[0]!.rawBody)).toEqual({
        payload: {
          client_id: 'cli_7Q2w',
          currency: 'EUR',
          reference: 'DEV-2026-118',
          terms: { due_days: 30 },
        },
      })
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-026: sends an array parameter filled with one whole template as the list of line items a previous step produced',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: The same endpoint, its `items` body parameter an array, called
      // with the line items the first step built
      await startServerWithSchema(
        quotingApp(apiRoot(mockServer), { items: '{{ steps.build.lines }}' })
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runAutomation(request, 'send-quote')

      // THEN: The call succeeded — the list passed the operation's type check
      const fetchStep = run.steps.find((step) => step.name === 'fetch')
      expect(fetchStep?.status, fetchStep?.error).toBe('completed')

      // THEN: The service received the line items as a JSON array, in order,
      // with their numbers still numbers
      const sent = (await mockServer.getApiRequests()).at(-1)
      const body = JSON.parse(sent!.rawBody) as Record<string, unknown>
      expect(body['items']).toEqual(QUOTE_LINES)
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-027: a run someone started by hand sends no file a table field stores to a connection, named by key through a step, and a key nothing holds fails alike with nothing sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      mockServer,
    }) => {
      // GIVEN: the joinery, whose quotes are attached to quote records in
      // `quotes`, a `brochures` bucket no field stores into, and a "send a
      // document" tool any member may start by hand: a first step picks the
      // key she types, and the call sends that file to the prospect
      const root = apiRoot(mockServer)
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: AUTH,
        buckets: [{ name: 'quotes' }, { name: 'brochures' }],
        tables: [
          {
            id: 1,
            name: 'devis',
            fields: [
              { id: 1, name: 'client', type: 'single-line-text' },
              { id: 2, name: 'piece_jointe', type: 'single-attachment', bucket: 'quotes' },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
        ],
        connections: [messagingConnection(root, sendMessageOperation('multipart'))],
        automations: [
          {
            name: 'send-document',
            trigger: { type: 'manual', label: 'Send a document', requiredRole: 'member' },
            actions: [
              {
                name: 'pick',
                type: 'data',
                operator: 'set',
                props: { value: '{{trigger.data.key}}' },
              },
              {
                name: 'fetch',
                type: 'connection',
                operator: 'call',
                props: {
                  connection: 'linkedin',
                  operation: 'send-message',
                  params: {
                    chat_id: 'chat_7Q2w',
                    text: QUOTE_MESSAGE,
                    attachments: '{{steps.pick.value}}',
                  },
                },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const uploadTo = async (bucket: string, name: string, text: string) => {
        const response = await request.post(`/api/buckets/${bucket}/files`, {
          multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(text) } },
        })
        expect(response.status()).toBe(201)
        return ((await response.json()) as { key: string }).key
      }
      const quoteKey = await uploadTo('quotes', QUOTE_UPLOAD_NAME, QUOTE_TEXT)
      const brochureKey = await uploadTo(
        'brochures',
        'brochure-atelier.txt',
        'Atelier Marceau — ébénisterie sur mesure'
      )
      const created = await request.post('/api/tables/devis/records', {
        data: { fields: { client: 'Claire Morel', piece_jointe: quoteKey } },
      })
      expect(created.status()).toBe(201)
      await createAuthenticatedMember({ email: 'nadia@marceau.example', password: 'Pass123!' })
      const send = async (key: string) => {
        const response = await request.post('/api/automations/send-document/trigger', {
          data: { key },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { status: string; error?: string }
        return { status: body.status, error: body.error }
      }
      const sent = async () =>
        (await mockServer.getApiRequests()).filter((r) => r.path.includes('/v1/chats/'))

      // WHEN: she sends Claire's quote by its key, then a key nothing holds
      const refused = await send(quoteKey)
      const missing = await send('quotes/devis-inexistant.txt')

      // THEN: both runs fail with Resource not found, word for word alike
      expect(refused).toEqual({ status: 'failed', error: 'Resource not found' })
      expect(missing).toEqual(refused)

      // AND: the service received nothing
      expect(await sent()).toHaveLength(0)

      // WHEN (control): she sends the brochure, in a bucket no field stores into
      const brochure = await send(brochureKey)

      // THEN (control): the service received the brochure, once
      expect(brochure.status).toBe('completed')
      const calls = await sent()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.rawBody).toContain('ébénisterie sur mesure')
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-OPERATIONS-028: a key nothing holds is named to an admin who started the run by hand, and reads Resource not found to a member, with nothing sent either way',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      mockServer,
    }) => {
      // GIVEN: the joinery's "send the signed quote" tool, which any member may
      // start by hand and which sends a quote key written in its configuration,
      // a key nothing was ever stored under. Inès is an admin, Nadia a member
      const app = storedQuoteApp(apiRoot(mockServer))
      await startServerWithSchema({
        ...app,
        automations: (app.automations ?? []).map((automation) =>
          automation.name === 'send-missing-quote'
            ? {
                ...automation,
                trigger: { type: 'manual', label: 'Send the signed quote', requiredRole: 'member' },
              }
            : automation
        ),
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', password: 'Pass123!' })
      await createAuthenticatedMember({ email: 'nadia@marceau.example', password: 'Pass123!' })
      const send = async () => {
        const response = await request.post('/api/automations/send-missing-quote/trigger')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { id: string; status: string; error?: string }
        const detail = await request.get(`/api/automations/runs/${body.id}`)
        expect(detail.status()).toBe(200)
        const run = (await detail.json()) as { readonly steps: readonly RunStep[] }
        return { answer: body, step: run.steps.find((step) => step.name === 'fetch') }
      }
      const sent = async () =>
        (await mockServer.getApiRequests()).filter((r) => r.path.includes('/v1/chats/'))

      // WHEN: Nadia starts it
      const member = await send()

      // THEN: the trigger answer and the run detail she reads say Resource not
      // found, and name no key
      expect(member.answer).toMatchObject({ status: 'failed', error: 'Resource not found' })
      expect(member.step).toMatchObject({ status: 'failed', error: 'Resource not found' })
      expect(JSON.stringify(member)).not.toContain('jamais-televerse')

      // WHEN: Inès, an admin, starts it
      await signIn({ email: 'ines@marceau.example', password: 'Pass123!' })
      const admin = await send()

      // THEN: the step fails naming the file, as for a run nobody started: she
      // may read every bucket and every record, so the name tells her nothing
      // she could not read
      expect(admin.answer.status).toBe('failed')
      expect(admin.step?.status).toBe('failed')
      expect(admin.step?.error).toContain('devis/jamais-televerse.txt')

      // AND: the service received nothing from either run
      expect(await sent()).toHaveLength(0)
    }
  )
})
