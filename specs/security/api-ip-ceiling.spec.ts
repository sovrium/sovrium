/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect, countRunsByName } from '@/specs/fixtures'
import { followRunToEnd, runIdOfAnswer } from '@/specs/fixtures/automations'
import { activeDialect } from '@/specs/fixtures/default-database'
import {
  MCP_AUTH,
  asApiKey,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
} from '@/specs/fixtures/mcp'
import type { McpTestHelper } from '@/specs/fixtures/mcp'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for the per-address API ceiling
 *
 * Source: src/presentation/api/middleware/api-auth-guards.ts
 * User story: docs/user-stories/as-developer/security/api-ip-ceiling.md
 *
 * Every `/api/*` request that can reach a session lookup is counted against
 * ONE sliding window per client address, ahead of that lookup. The per-route
 * limits (sign-in, records, activity, …) keep applying beneath it, and a
 * signed-in caller's records budget stays their own.
 *
 * The ceiling is `API_IP_RATE_LIMIT` requests per `RATE_LIMIT_WINDOW_SECONDS`
 * window. Its production default sits above every per-route limit, so these
 * specs shrink it through that variable to keep each test short. Every test
 * opens a 60-second window, and the regression one as long as itself, so the
 * sliding window never rolls over mid-test on a slow runner.
 *
 * The same budget covers the MCP endpoint wherever it is mounted, and page and
 * console requests that carry a credential. Every limit — this one and the
 * per-route ones — keys an IPv6 client by its /64, and an IPv4-mapped IPv6
 * address as the IPv4 address it carries.
 *
 * Four more limits are about one request's body, whoever sends it. The
 * listener refuses one over the largest upload; the API refuses one over
 * `API_BODY_LIMIT_BYTES` unless it can carry a file to a route that takes one
 * (-013 to -020, -025, -027); an address that reads a token, a passkey answer or
 * the answer to a connection request holds a smaller, fixed one (-024, -026); and
 * a JSON body whose objects leave out too many whole numbers is refused whatever
 * its length (-021 to -023, -028), as is such a text given to a record field
 * (-029, -030, -033).
 *
 * The last ones are about files: a form takes as many as its fields say, sent or
 * named (-031, -036), holds each to its size on every road that sends it answers
 * (-038), and keeps none of a submission it refuses (-032); a bucket's addresses
 * say nothing of it to somebody signed out (-034, -037), nor to somebody signed in
 * who may not use it (-039); and a profile picture is held to its own limit as it
 * arrives (-035).
 */

/** An app whose API has routes no per-route limit covers. */
const DIRECTORY_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
} as const

/** The same app plus a products table, for the records limiter of -005. */
const CATALOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin' as const, 'member' as const] },
    },
  ],
  // A people page: what gives a signed-in member a reason to read the account
  // directory, the second endpoint -005 calls.
  pages: [
    {
      name: 'people',
      path: '/people',
      meta: { lang: 'en-US', title: 'People', description: 'The team' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            system: { endpoint: '/api/users/directory', rowsKey: 'users', idKey: 'id' },
          },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
} as const

/** An app that can issue API keys, so its MCP endpoint can be enabled. */
const MCP_APP = { name: 'crm', auth: MCP_AUTH } as const

/** An app with sign-in and one public page, for the page and console criterion. */
const PAGE_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Harbour Gazette' }],
    },
  ],
} as const

/** The token a surveyor's partner sends to the visits function of the field-visits app. */
const PARTNER_VISITS_TOKEN = 'vst_2b7e1c94d0a5f386'

/** The password the office gives to whoever may open its plans by short link. */
const SITE_PLANS_PASSWORD = 'Chantier-2026-Confluence'

/** What a signed-in member may do on the field-visits tables. */
const MEMBERS_WRITE = {
  read: 'authenticated' as const,
  create: 'authenticated' as const,
  update: 'authenticated' as const,
  delete: 'authenticated' as const,
}

/** One automation action writing what a webhook received to the partner log. */
const logPartnerVisit = {
  name: 'log',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'partner_log', data: { site: '{{trigger.data.site}}' } },
}

/**
 * A surveying office, with every road a body takes into an app: a public form
 * with a photo, a public form in two steps, the records API and its form posts,
 * a webhook, a function, a bucket and the MCP endpoint.
 */
const FIELD_VISITS_APP = {
  name: 'field-visits',
  auth: MCP_AUTH,
  env: [
    { key: 'PARTNER_VISITS_TOKEN', required: false, default: PARTNER_VISITS_TOKEN },
    { key: 'SITE_PLANS_PASSWORD', required: false, default: SITE_PLANS_PASSWORD },
  ],
  links: [
    {
      slug: 'site-plans',
      to: 'https://plans.fieldwork.example/2026',
      password: '$env.SITE_PLANS_PASSWORD',
    },
  ],
  buckets: [{ name: 'photos' as const }],
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const },
        { id: 2, name: 'notes', type: 'long-text' as const },
        { id: 3, name: 'photo', type: 'single-attachment' as const, bucket: 'photos' },
      ],
      permissions: MEMBERS_WRITE,
    },
    {
      id: 2,
      name: 'partner_log',
      fields: [{ id: 1, name: 'site', type: 'single-line-text' as const }],
      permissions: MEMBERS_WRITE,
    },
    {
      id: 3,
      name: 'meters',
      fields: [
        { id: 1, name: 'meter', type: 'single-line-text' as const },
        { id: 2, name: 'readings', type: 'json' as const },
      ],
      permissions: { ...MEMBERS_WRITE, comment: 'authenticated' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'visit-report',
      title: 'Visit report',
      submitTo: { table: 'visits' },
      saveAndResume: { enabled: true },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'site', required: true },
        { kind: 'table-field' as const, column: 'notes' },
        { kind: 'table-field' as const, column: 'photo' },
      ],
    },
    {
      id: 2,
      name: 'site-inspection',
      title: 'Site inspection',
      layout: 'multi-step' as const,
      submitTo: { table: 'visits' },
      steps: [
        { id: 'where', title: 'Where', fields: ['site'] },
        { id: 'what', title: 'What you saw', fields: ['notes'] },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'site', required: true },
        { kind: 'table-field' as const, column: 'notes' },
      ],
    },
    {
      id: 3,
      name: 'meter-report',
      title: 'Meter report',
      submitTo: { table: 'meters' },
      fields: [
        { kind: 'table-field' as const, column: 'meter', required: true },
        { kind: 'table-field' as const, column: 'readings' },
      ],
    },
  ],
  automations: [
    {
      name: 'partner-visits',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [logPartnerVisit],
    },
    {
      name: 'announce-visit',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        path: 'visits/announce',
        auth: { type: 'bearer' as const, token: '$env.PARTNER_VISITS_TOKEN' },
      },
      actions: [
        logPartnerVisit,
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { received: true } },
        },
      ],
    },
    {
      name: 'meter-push',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'keep',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'meters',
            data: { meter: '{{trigger.data.meter}}', readings: '{{trigger.data.readings}}' },
          },
        },
      ],
    },
  ],
} as const

/**
 * A surveying office that collects the pictures of a site through a public form:
 * one cover, at most three photos of 64 KiB, and plans whose number the form does
 * not say, in a bucket that takes 32 KiB a file.
 * Its crew has a form of its own, saved as it is filled. Each site has a reference
 * no other site may take.
 */
const SITE_ALBUM_APP = {
  name: 'site-album',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'album' as const }, { name: 'drawings' as const, maxFileSize: 32_768 }],
  tables: [
    {
      id: 1,
      name: 'sites',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'cover', type: 'single-attachment' as const, bucket: 'album' },
        {
          id: 3,
          name: 'photos',
          type: 'multiple-attachments' as const,
          bucket: 'album',
          maxFiles: 3,
        },
        { id: 4, name: 'plans', type: 'multiple-attachments' as const, bucket: 'drawings' },
      ],
      permissions: MEMBERS_WRITE,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'site-pictures',
      title: 'Pictures of a site',
      submitTo: { table: 'sites' },
      saveAndResume: { enabled: true },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'reference', required: true },
        { kind: 'table-field' as const, column: 'cover' },
        { kind: 'table-field' as const, column: 'photos', maxFileSize: 65_536 },
        { kind: 'table-field' as const, column: 'plans' },
      ],
    },
    {
      id: 2,
      name: 'crew-pictures',
      title: 'Pictures of a site, by the crew',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'sites' },
      saveAndResume: { enabled: true, autosave: true },
      fields: [
        { kind: 'table-field' as const, column: 'reference', required: true },
        { kind: 'table-field' as const, column: 'cover' },
        { kind: 'table-field' as const, column: 'photos', maxFileSize: 65_536 },
        { kind: 'table-field' as const, column: 'plans' },
      ],
    },
  ],
} as const

/**
 * The surveying office with two more buckets beside its photos, which anybody
 * signed in reads and fills and administrators alone sign for: its ledgers, for
 * administrators alone, and its leaflets, which are public.
 */
const LEDGER_OFFICE_APP = {
  ...FIELD_VISITS_APP,
  buckets: [
    ...FIELD_VISITS_APP.buckets,
    {
      name: 'ledgers' as const,
      permissions: {
        upload: ['admin'] as const,
        download: ['admin'] as const,
        delete: ['admin'] as const,
      },
    },
    { name: 'leaflets' as const, public: true },
  ],
}

/**
 * An accounts office whose invoices are read by AI: what was extracted, the
 * labels and the tone. A value typed by a person is kept as she typed it, and no
 * AI provider is connected here.
 */
const INVOICE_DESK_APP = {
  name: 'invoice-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'raw_text', type: 'long-text' as const },
        {
          id: 2,
          name: 'details',
          type: 'ai-extract' as const,
          sourceFields: ['raw_text'],
          schema: { type: 'object', properties: { total: { type: 'number' } } },
          computeOn: 'create' as const,
        },
        {
          id: 3,
          name: 'labels',
          type: 'ai-tag' as const,
          sourceFields: ['raw_text'],
          tags: ['works', 'supplies'],
          computeOn: 'create' as const,
        },
        {
          id: 4,
          name: 'tone',
          type: 'ai-sentiment' as const,
          sourceFields: ['raw_text'],
          computeOn: 'create' as const,
        },
      ],
      permissions: MEMBERS_WRITE,
    },
  ],
} as const

/** An API key no key row matches: resolving it is a lookup that finds nothing. */
const UNKNOWN_API_KEY = 'a-key-that-belongs-to-nobody-in-this-app'

/** A ceiling small enough to reach in a few dozen requests. */
const TEST_CEILING = 30

/**
 * How long the regression may take: it starts a server 23 times (21 boots, and
 * the two starts -011 expects to be refused), at some 14 seconds each with its
 * requests on a loaded machine. Its rate windows last as long, so none can roll
 * over inside a step however slow the machine is.
 */
const REGRESSION_TIMEOUT_SECONDS = 22 * 15

/** The bearer token a carrier shares with its one partner for the rate function of -015. */
const PARTNER_RATES_TOKEN = 'prt_7f2c9a41e8b3d605'

/** A JSON sign-in body whose password pads it to roughly `passwordLength` bytes. */
const signInBody = (passwordLength: number): Buffer =>
  Buffer.from(JSON.stringify({ email: 'nobody@example.com', password: 'p'.repeat(passwordLength) }))

/** A sign-in whose body also carries `history`, a JSON text. */
const signInCarrying = (history: string) => ({
  url: '/api/auth/sign-in/email',
  contentType: 'application/json',
  body: `{"email":"nobody@example.com","password":"Harbour-2026!","history":${history}}`,
})
/**
 * A sign-in carrying `history` reached its route: the size limit let the body through, and the
 * route read it and named the one it does not take. A body stopped before that answers 413.
 */
const expectReachedSignIn = async (answered: APIResponse, sent: string): Promise<void> => {
  expect(answered.status(), sent).toBe(400)
  expect(await answered.text(), sent).toContain("does not take the name 'history'")
}

/** One MCP `tools/list` call presenting `apiKey`, at `mountPath`. */
const callMcp = (
  caller: APIRequestContext,
  mountPath: string,
  apiKey: string,
  id: number
): Promise<APIResponse> =>
  caller.post(mountPath, {
    headers: buildMcpRequestHeaders('tools/list', {}, asApiKey(apiKey)),
    data: buildMcpRequestBody(id, 'tools/list', {}),
  })

/** One MCP `tools/list` call whose parameters also carry `extra`, a JSON text. */
const listToolsWith = (
  caller: APIRequestContext,
  apiKey: string,
  extra: string
): Promise<APIResponse> =>
  caller.post('/mcp', {
    headers: buildMcpRequestHeaders('tools/list', {}, asApiKey(apiKey)),
    data: Buffer.from(
      JSON.stringify(buildMcpRequestBody(1, 'tools/list', { extra: 0 })).replace(
        '"extra":0',
        () => `"extra":${extra}`
      )
    ),
  })

/** Assert the MCP endpoint's refusal of a body that is too large, in its JSON-RPC shape. */
const expectMcpTooLarge = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(413)
  const refusal = (await response.json()) as {
    readonly jsonrpc?: unknown
    readonly error?: { readonly message?: unknown }
  }
  expect(refusal.jsonrpc).toBe('2.0')
  expect(refusal.error?.message).toBe('Payload too large')
}

/** Assert the canonical rate-limit refusal: 429, a Retry-After, the shared envelope. */
const expectRateLimitedRefusal = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(429)
  const retryAfter = response.headers()['retry-after']
  expect(retryAfter).toBeDefined()
  expect(parseInt(retryAfter!)).toBeGreaterThan(0)
  const body = await response.json()
  expect(body.success).toBe(false)
  expect(body.code).toBe('RATE_LIMITED')
}

/**
 * Assert the MCP endpoint's rate refusal: 429, a `Retry-After`, and a JSON-RPC
 * error body, the shape every answer of that endpoint takes.
 */
const expectMcpRateRefusal = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(429)
  const retryAfter = response.headers()['retry-after']
  expect(retryAfter).toBeDefined()
  expect(parseInt(retryAfter!)).toBeGreaterThan(0)
  const body = (await response.json()) as {
    readonly jsonrpc?: unknown
    readonly error?: { readonly code?: unknown; readonly message?: unknown }
  }
  expect(body.jsonrpc).toBe('2.0')
  expect(body.error?.code).toBe(-32_603)
  expect(body.error?.message).toBe('Rate limit exceeded')
}

/** Send `count` directory reads from one address; return each status. */
const readDirectory = async (
  caller: APIRequestContext,
  count: number,
  headers: Readonly<Record<string, string>> = {}
): Promise<readonly number[]> => {
  const statuses: number[] = []
  for (let i = 0; i < count; i++) {
    statuses.push((await caller.get('/api/users/directory', { headers })).status())
  }
  return statuses
}

/** One wrong-password sign-in attempt, forwarded as coming from `address`. */
const attemptSignIn = (caller: APIRequestContext, address: string): Promise<APIResponse> =>
  caller.post('/api/auth/sign-in/email', {
    headers: { 'X-Forwarded-For': address },
    data: { email: 'margaux@example.com', password: 'Guess-attempt-2026' },
  })

/** The eight bytes every PNG starts with, so a photo is recognised as one. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Two MiB of field notes, over the API's default limit of 1 MiB. */
const LONG_NOTES = 'Cracked lintel, north side. '.repeat(Math.ceil((2 * 1024 * 1024) / 28))

/** POST or PUT `body` as raw bytes under `contentType`, so nothing re-encodes it. */
const sendRaw = (
  caller: APIRequestContext,
  send: {
    readonly method?: 'POST' | 'PUT'
    readonly url: string
    readonly contentType: string
    readonly body: string | Buffer
    readonly headers?: Readonly<Record<string, string>>
  }
): Promise<APIResponse> =>
  caller[send.method === 'PUT' ? 'put' : 'post'](send.url, {
    maxRedirects: 0,
    headers: { 'content-type': send.contentType, accept: 'application/json', ...send.headers },
    data: Buffer.from(send.body),
  })

/** Assert the refusal of a body that is too large, in the API's error shape. */
const expectTooLarge = async (response: APIResponse, road: string): Promise<void> => {
  expect(response.status(), road).toBe(413)
  const answered = (await response.json()) as { readonly code?: unknown }
  expect(answered.code, road).toBe('PAYLOAD_TOO_LARGE')
}

/**
 * POST `body` in chunked transfer encoding, so no `Content-Length` says how
 * long it is, and answer the status. Playwright always declares a length.
 */
const postChunked = (url: string, contentType: string, body: Buffer): Promise<number> =>
  new Promise((resolve, reject) => {
    const target = new URL(url)
    const answered = { status: 0 }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        headers: { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        answered.status = incoming.statusCode ?? 0
        incoming.resume()
        incoming.on('end', () => resolve(answered.status))
        incoming.on('error', () => resolve(answered.status))
      }
    )
    // A server that answers and closes mid-body makes a later write fail: its answer counts.
    outgoing.on('error', (cause) =>
      setTimeout(() => (answered.status === 0 ? reject(cause) : resolve(answered.status)), 200)
    )
    const slice = 64 * 1024
    for (let sent = 0; sent < body.length; sent += slice) {
      outgoing.write(body.subarray(sent, sent + slice))
    }
    outgoing.end()
  })

/** A whole picture, one pixel wide: what a profile picture is read as. */
const SMALL_PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** The boundary of the multipart posts written by hand below. */
const PARTS_BOUNDARY = 'fieldwork-parts-7c1f'

/** One text part of a multipart post. */
const textPart = (name: string, value: string): string =>
  `--${PARTS_BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`

/** A small picture as one file part of a multipart post, under `name`. */
const picturePart = (name: string, content: Buffer = PNG_SIGNATURE): Buffer =>
  Buffer.concat([
    Buffer.from(
      `--${PARTS_BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="quay.png"\r\nContent-Type: image/png\r\n\r\n`
    ),
    content,
    Buffer.from('\r\n'),
  ])

/** What begins as a PNG and is `bytes` long. */
const pictureOf = (bytes: number): Buffer =>
  Buffer.concat([PNG_SIGNATURE, Buffer.alloc(bytes - PNG_SIGNATURE.length, 0x2a)])

/** `count` small pictures, named as a browser names the files of one field. */
const picturesOf = (field: string, count: number): readonly Buffer[] =>
  Array.from({ length: count }, (_, i) => picturePart(`${field}[${i}]`))

/** A whole multipart post of `parts`. */
const partsPost = (url: string, parts: readonly (string | Buffer)[]) => ({
  url,
  contentType: `multipart/form-data; boundary=${PARTS_BOUNDARY}`,
  body: Buffer.concat([
    ...parts.map((part) => Buffer.from(part)),
    Buffer.from(`--${PARTS_BOUNDARY}--\r\n`),
  ]),
})

/**
 * Send `parts` and leave the request open: its end never comes. What the server
 * answers by then was decided on what had arrived; `undefined` when it is still
 * waiting for the rest after ten seconds.
 */
const answerBeforeTheEnd = (
  url: string,
  parts: readonly (string | Buffer)[],
  options: { readonly method?: 'POST' | 'PUT'; readonly cookie?: string } = {}
): Promise<{ readonly status: number; readonly body: string } | undefined> =>
  new Promise((resolve) => {
    const target = new URL(url)
    const outgoing = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: options.method ?? 'POST',
      headers: {
        'content-type': `multipart/form-data; boundary=${PARTS_BOUNDARY}`,
        'transfer-encoding': 'chunked',
        accept: 'application/json',
        origin: target.origin,
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      },
    })
    const stillWaiting = setTimeout(() => {
      resolve(undefined)
      outgoing.destroy()
    }, 10_000)
    outgoing.on('response', (incoming) => {
      const received: Buffer[] = []
      const answered = () => {
        clearTimeout(stillWaiting)
        resolve({ status: incoming.statusCode ?? 0, body: Buffer.concat(received).toString() })
        outgoing.destroy()
      }
      incoming.on('data', (chunk: Buffer) => received.push(chunk))
      incoming.on('end', answered)
      incoming.on('error', answered)
    })
    // A server that answers and closes makes a later write fail: its answer counts.
    outgoing.on('error', () => undefined)
    for (const part of parts) outgoing.write(part)
  })

/** A JSON array repeating `unit` until its text is about `bytes` long. */
const listOf = (unit: string, bytes: number): string =>
  `[${Array.from({ length: Math.floor(bytes / (unit.length + 1)) }, () => unit).join(',')}]`

/** `{"999":{"999":…0}}`, `depth` objects one inside the other. */
const nested = (depth: number): string => `${'{"999":'.repeat(depth)}0${'}'.repeat(depth)}`

const KIB = 1024

/**
 * JSON texts under the API limit that are long lists of small objects, each
 * holding one or two whole-number keys in the hundreds and none of the numbers
 * below them. The bound counts the numbers each object leaves out below its
 * highest key under a thousand. One text per way of writing such a list.
 */
const SPARSE_LISTS: Readonly<Record<string, string>> = {
  'one high key': listOf('{"999":0}', 256 * KIB),
  'keys that vary': `[${Array.from({ length: 25_000 }, (_, i) => `{"${600 + (i % 400)}":0}`).join(',')}]`,
  'keys near a hundred': listOf('{"99":0}', 900 * KIB),
  'a high key after a named one': listOf('{"qty":0,"999":0}', 400 * KIB),
  'two high keys': listOf('{"998":0,"999":0}', 400 * KIB),
  'a key repeated': listOf('{"999":0,"999":0}', 400 * KIB),
  'a key written with escapes': listOf('{"\\u0039\\u0039\\u0039":0}', 500 * KIB),
  'objects inside objects': listOf(nested(40), 400 * KIB),
  'a high key holding a list': listOf('{"999":[]}', 256 * KIB),
}

/**
 * JSON texts of the same order of size that also hold whole-number keys, as
 * real programs write them: every number from zero up, numbers of a thousand and
 * more, or a few high numbers among other data.
 */
const ORDINARY_LISTS: Readonly<Record<string, string>> = {
  'spreadsheet rows, one key per column': `[${Array.from({ length: 4000 }, (_, row) =>
    JSON.stringify(Object.fromEntries(Array.from({ length: 20 }, (__, column) => [column, row])))
  ).join(',')}]`,
  'orders keyed by their number': JSON.stringify(
    Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [40_000 + i * 7, { qty: 2 }]))
  ),
  'yearly figures': listOf('{"2024":118,"2025":131,"2026":127}', 500 * KIB),
  'figures by day of the month': listOf('{"1":4,"15":9,"31":2}', 500 * KIB),
  'counts by status code': listOf(
    `{"200":4120,"404":12,"503":1,"page":"${'/visits/'.repeat(30)}"}`,
    500 * KIB
  ),
}

/** `count` rows of `row`, as the JSON text of a list. */
const rowsOf = (count: number, row: (index: number) => Readonly<Record<string, unknown>>): string =>
  JSON.stringify(Array.from({ length: count }, (_, i) => row(i)))

/**
 * Lists as other programs send them in one call, each keyed by a whole number
 * under a thousand: what the bound of -028 keeps.
 */
const SYNCED_LISTS: Readonly<Record<string, string>> = {
  '1,000 pages by status code': rowsOf(1000, (i) => ({ [[200, 301, 404, 503][i % 4]!]: i })),
  '1,000 parcels by department': rowsOf(1000, (i) => ({ [i % 5 === 0 ? 974 : 1 + (i % 95)]: 1 })),
  '1,000 visits by hour': rowsOf(1000, (i) => ({ [i % 24]: 3 })),
  '1,000 answers by percentage or age': rowsOf(1000, (i) => ({ [i % 101]: 1 })),
  '1,000 changes by record number': rowsOf(1000, (i) => ({ [i]: { paid: true } })),
  '4,000 spreadsheet rows, one filled column in five': rowsOf(4000, (i) => ({
    [i % 5]: 'x',
    [5 + (i % 20)]: 'x',
  })),
  '1,000 orders, their quantities and prices by product': rowsOf(1000, (i) => ({
    quantities: { [900 + (i % 100)]: 2 },
    prices: { [900 + (i % 100)]: 12.5 },
  })),
  '3,000 invoice lines split by cost centre': rowsOf(3000, (i) => ({
    label: `Line ${i}`,
    split: { [400 + (i % 200)]: 100 },
  })),
}

/** Where the answer to a connection request is posted. */
const CONSENT_URL = '/api/auth/oauth2/consent'

/**
 * The answer a person gives an app that asks to connect: the scopes, `claims`
 * profile fields as a JSON text, and the request it answers.
 */
const connectionAnswer = (claims: number) => ({
  accept: true,
  scope: Array.from({ length: 30 }, (_, i) => `visits:read:${i}`).join(' '),
  claims: JSON.stringify({
    userinfo: Object.fromEntries(
      Array.from({ length: claims }, (_, i) => [`profile_field_${i}`, null])
    ),
  }),
  oauth_query: new URLSearchParams({
    response_type: 'code',
    client_id: 'https://assistant.fieldwork.example/client.json',
    redirect_uri: 'http://localhost:33418/callback',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    state: 'c2l0ZS1wbGFucy1zdGF0ZQ',
  }).toString(),
})

/** Ways of writing one multipart label: its case, and the space around its type. */
const MULTIPART_LABELS: Readonly<Record<string, string>> = {
  'as browsers write it': 'multipart/form-data; boundary=x',
  'in capitals': 'Multipart/Form-Data; boundary=x',
  'with a no-break space ahead': '\u00A0multipart/form-data; boundary=x',
  'with a space before its parameter': 'multipart/form-data ; boundary=x',
}

/** The records of the meters table. */
const METERS = '/api/tables/meters/records'

/** One meter to write for each text of readings. */
const meterRows = (texts: readonly string[]) =>
  texts.map((readings, i) => ({ fields: { meter: `Meter ${i + 1}`, readings } }))

/** Assert a write refused for the value of `field`, in the records API's shape. */
const expectFieldRefused = async (
  response: APIResponse,
  field: string,
  road: string
): Promise<void> => {
  expect(response.status(), road).toBe(400)
  const refusal = (await response.json()) as { readonly code?: unknown; readonly field?: unknown }
  expect(refusal.code, road).toBe('VALIDATION_ERROR')
  expect(refusal.field, road).toBe(field)
}

/**
 * Assert that every road that writes a meter refuses a text of readings over the
 * bound, on an empty table of meters, signed in as the office's administrator
 * and with an AI client connected by `key`: a create, an update, a batch (its
 * texts added up), an import, a public form, a tool and an automation. Nothing
 * is stored but the two meters written within the bound.
 */
const expectMeterRoadsBounded = async (
  {
    request,
    mcpClient,
  }: { readonly request: APIRequestContext; readonly mcpClient: McpTestHelper },
  key: string,
  engine: string
): Promise<void> => {
  const kept = await request.post(METERS, {
    data: { fields: { meter: 'Quai de Saône 14', readings: '[{"12":4}]' } },
  })
  expect(kept.status(), engine).toBe(201)
  const meter = (await kept.json()) as {
    readonly id: string | number
    readonly fields: Readonly<Record<string, unknown>>
  }
  expect(meter.fields['readings']).toEqual([{ 12: 4 }])

  // WHEN: she writes a text over the bound on each road of the records API
  const over = rowsOf(2100, () => ({ 999: 0 }))
  const third = rowsOf(900, () => ({ 999: 0 }))

  // THEN: each is refused, naming the field
  for (const [road, answered] of Object.entries({
    'a create': await request.post(METERS, { data: meterRows([over])[0] }),
    'an update': await request.patch(`${METERS}/${meter.id}`, {
      data: { fields: { readings: over } },
    }),
    'a batch': await request.post(`${METERS}/batch`, {
      data: { records: meterRows([over]) },
    }),
    'a batch whose texts add up past it': await request.post(`${METERS}/batch`, {
      data: { records: meterRows([third, third, third]) },
    }),
    'an import': await request.post(`${METERS}/import`, {
      data: { strategy: 'create', records: meterRows([over]) },
    }),
  })) {
    await expectFieldRefused(answered, 'readings', `${engine}: ${road}`)
  }

  // AND: a public form and an AI client's tool are refused as well
  const byForm = await request.post('/api/forms/meter-report/submissions', {
    data: { meter: 'Rue Mercière 8', readings: over },
  })
  expect(byForm.status(), `${engine}: a public form`).toBe(422)
  await mcpClient.connect('http', asApiKey(key))
  const byTool = await mcpClient.callToolRaw('field-visits_meters_create', {
    data: { meter: 'Rue Mercière 8', readings: over },
  })
  const toolSaid = 'error' in byTool ? byTool.error.message : 'stored'
  expect(toolSaid, `${engine}: a tool`).toContain('readings')

  // AND: an automation that writes what a webhook received fails its run
  const pushed = await request.post('/api/automations/meter-push/webhook', {
    data: { meter: 'Rue Mercière 8', readings: over },
  })
  const runId = runIdOfAnswer((await pushed.json()) as Record<string, unknown>)
  const run = await followRunToEnd(request, runId!, { startedBy: 'meter-push' })
  expect(run.status, `${engine}: an automation`).toBe('failed')

  // AND: nothing was stored, and the first meter reads as before
  const listed = (await (await request.get(METERS)).json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  expect(listed.records.map(({ fields }) => fields['readings'])).toEqual([[{ 12: 4 }]])

  // AND (control): each third of that batch is stored when it is sent alone
  const alone = await request.post(METERS, { data: meterRows([third])[0] })
  expect(alone.status(), engine).toBe(201)
}

/** What the field office's sign-in with Microsoft and Google is given by its operator. */
const SOCIAL_SIGN_IN_ENV = {
  MICROSOFT_CLIENT_ID: '6cb04018-a3f5-46a7-b995-940c78f5aef3',
  MICROSOFT_CLIENT_SECRET: 'field-office-microsoft-secret',
} as const

/**
 * A surveying office people sign in to with a password, a passkey or their
 * Microsoft account, and which newcomers join through an invite link.
 */
const FIELD_OFFICE_APP = {
  name: 'field-office',
  auth: {
    strategies: [
      { type: 'emailAndPassword' as const, requireEmailVerification: false },
      { type: 'oauth' as const, providers: ['microsoft' as const] },
    ],
    passkeys: true,
    inviteLinks: { roles: ['member'], creators: ['admin'] },
  },
} as const

/** The fixed limit, in bytes, of an address that reads a token or a passkey answer. */
const SIGNED_VALUE_LIMIT = 64 * KIB

/** A JSON value as a token or a passkey answer carries it. */
const packed = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * An identity token as Microsoft issues one to a member of `groups` groups. It
 * names an algorithm Microsoft does not sign with, so the route turns it down
 * itself, without asking Microsoft for its keys.
 */
const identityToken = (groups: number): string =>
  [
    packed({ typ: 'JWT', alg: 'ES256', kid: 'nOo3ZDrODXEK1jKWhXslHR_KXEg' }),
    packed({
      iss: 'https://login.microsoftonline.com/9122040d-6c67-4c5b-b112-36a304b66dad/v2.0',
      aud: SOCIAL_SIGN_IN_ENV.MICROSOFT_CLIENT_ID,
      sub: 'AAAAAAAAAAAAAAAAAAAAAIkzqFVrSaSaFHy782bbtaQ',
      name: 'Amel Haddad',
      email: 'amel.haddad@fieldwork.example',
      groups: Array.from(
        { length: groups },
        (_, i) => `3f2504e0-4f89-41d3-9a0c-${String(i).padStart(12, '0')}`
      ),
    }),
    Buffer.alloc(256, 7).toString('base64url'),
  ].join('.')

/** What a browser answers a passkey prompt with, its client data holding `note`. */
const passkeyAnswer = (note: string) => ({
  id: 'mR0kq3bT5xV2nL8wYc1dEg',
  rawId: 'mR0kq3bT5xV2nL8wYc1dEg',
  type: 'public-key',
  clientExtensionResults: {},
  response: {
    clientDataJSON: packed({
      type: 'webauthn.get',
      challenge: 'c2l0ZS1wbGFucy1jaGFsbGVuZ2U',
      origin: 'https://office.fieldwork.example',
      crossOrigin: false,
      other_keys_can_be_added_here: note,
    }),
    authenticatorData: Buffer.alloc(164, 5).toString('base64url'),
    signature: Buffer.alloc(71, 9).toString('base64url'),
  },
})

/** A post of `value` as JSON to `url`. */
const jsonPost = (url: string, value: unknown) => ({
  url,
  contentType: 'application/json',
  body: JSON.stringify(value),
})

/** A form post of `fields` to `url`. */
const formPost = (url: string, fields: Readonly<Record<string, string>>) => ({
  url,
  contentType: 'application/x-www-form-urlencoded',
  body: new URLSearchParams(fields).toString(),
})

/**
 * Every address that reads a token or a passkey answer from the body, as a
 * caller who is not signed in reaches it: how the value is sent, and what the
 * address itself answers an ordinary one.
 */
const SIGNED_VALUE_ROADS = [
  {
    road: 'signing in with an identity token',
    send: (token: string) =>
      jsonPost('/api/auth/sign-in/social', { provider: 'microsoft', idToken: { token } }),
    answers: 401,
  },
  {
    road: 'linking an account with an identity token',
    send: (token: string) =>
      jsonPost('/api/auth/link-social', { provider: 'microsoft', idToken: { token } }),
    answers: 401,
  },
  {
    road: 'the token endpoint',
    send: (token: string) =>
      formPost('/api/auth/oauth2/token', {
        grant_type: 'client_credentials',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: token,
      }),
    answers: 400,
  },
  {
    road: 'token introspection',
    send: (token: string) => formPost('/api/auth/oauth2/introspect', { token }),
    answers: 401,
  },
  {
    road: 'token revocation',
    send: (token: string) => formPost('/api/auth/oauth2/revoke', { token }),
    answers: 401,
  },
  {
    road: 'the profile endpoint',
    send: (token: string) => formPost('/api/auth/oauth2/userinfo', { access_token: token }),
    answers: 401,
  },
  {
    road: 'signing out of a connected app',
    send: (token: string) => formPost('/api/auth/oauth2/end-session', { id_token_hint: token }),
    answers: 400,
  },
] as const

/** The two addresses a browser posts its passkey answer to. */
const PASSKEY_ROADS = [
  {
    road: 'signing in with a passkey',
    url: '/api/auth/passkey/verify-authentication',
    answers: 400,
  },
  { road: 'adding a passkey', url: '/api/auth/passkey/verify-registration', answers: 401 },
] as const

/** The cookies of the signed-in browser context, for a request that sends raw bytes. */
const cookieOf = async (page: Page): Promise<string> =>
  (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')

/**
 * What a page's live connection hears when it sends an ordinary ping, then
 * `heavy`: the pongs, and the code it was closed with.
 */
const pingsHeard = (
  page: Page,
  heavy: string
): Promise<{ readonly pongs: number; readonly closedWith: number | undefined }> =>
  page.evaluate(
    (second) =>
      new Promise<{ readonly pongs: number; readonly closedWith: number | undefined }>(
        (resolve) => {
          const seen = { pongs: 0 }
          const socket = new WebSocket(
            `${location.origin.replace('http', 'ws')}/api/realtime/connection`
          )
          socket.addEventListener('open', () => socket.send('{"type":"ping"}'))
          socket.addEventListener('message', (event) => {
            const frame = JSON.parse(String(event.data)) as { readonly type?: string }
            if (frame.type !== 'pong') return
            seen.pongs += 1
            if (seen.pongs === 1) socket.send(second)
            else resolve({ pongs: seen.pongs, closedWith: undefined })
          })
          socket.addEventListener('close', (event) =>
            resolve({ pongs: seen.pongs, closedWith: event.code })
          )
        }
      ),
    heavy
  )

type CountRows = (query: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>

/** How many rows `table` holds. */
const countOf = async (executeQuery: CountRows, table: string): Promise<number> =>
  Number((await executeQuery(`SELECT COUNT(*) AS count FROM ${table}`)).rows[0]?.['count'])

/** How many files are stored. The table is named at each count: a test may change database. */
const countStoredFiles = (executeQuery: CountRows): Promise<number> =>
  countOf(
    executeQuery,
    activeDialect() === 'sqlite' ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
  )

/** The photos the site `reference` holds: SQLite answers a list as its JSON text. */
const photosHeldBy = async (
  executeQuery: CountRows,
  reference: string
): Promise<readonly unknown[]> => {
  const { rows } = await executeQuery(`SELECT photos FROM sites WHERE reference = '${reference}'`)
  const photos = rows[0]?.['photos']
  return (typeof photos === 'string' ? JSON.parse(photos) : photos) as readonly unknown[]
}

/** What `bucket` answers to an upload, a post that is no form, a delete and a signature. */
const bucketAnswers = async (request: APIRequestContext, bucket: string) => {
  const files = `/api/buckets/${bucket}/files`
  const sign = { operation: 'upload', path: 'quay.png' }
  const answers = [
    await sendRaw(request, partsPost(files, [picturePart('file')])),
    await sendRaw(request, jsonPost(files, { name: 'quay.png' })),
    await request.delete(`${files}/quay.png`),
    await sendRaw(request, jsonPost(`/api/buckets/${bucket}/sign`, sign)),
  ]
  return Promise.all(answers.map(async (answer) => [answer.status(), await answer.text()] as const))
}

/** What each address of `bucket` answers, by what is asked of it. */
const everyBucketAnswer = async (request: APIRequestContext, bucket: string) => {
  const files = `/api/buckets/${bucket}/files`
  const sign = `/api/buckets/${bucket}/sign`
  const wanted = { operation: 'upload', path: 'quay.png' }
  const answers = {
    'to read a file': await request.get(`${files}/quay.png`),
    'to list its files': await request.get(files),
    'to store a file': await sendRaw(request, partsPost(files, [picturePart('file')])),
    'to store what is no form': await sendRaw(request, jsonPost(files, { name: 'quay.png' })),
    'to delete a file': await request.delete(`${files}/quay.png`),
    'to sign an address': await sendRaw(request, jsonPost(sign, wanted)),
    'to sign several addresses': await sendRaw(
      request,
      jsonPost(`${sign}/batch`, { operation: 'download', paths: ['quay.png'] })
    ),
  }
  const read = await Promise.all(
    Object.entries(answers).map(
      async ([asked, answer]) =>
        [asked, { status: answer.status(), body: await answer.text() }] as const
    )
  )
  return Object.fromEntries(read)
}

/** The names of `count` files nobody stored. */
const fileNames = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, i) => `north-quay-${i + 1}.png`)

/**
 * What the signed address of `bucket` answers to a read and to a store: with
 * nothing to check, with a signature made up, and with the one `signedUrl`
 * carries for another bucket.
 */
const signedAddressAnswers = async (
  request: APIRequestContext,
  bucket: string,
  signedUrl: string
) => {
  const address = `/api/buckets/${bucket}/signed`
  const { searchParams } = new URL(signedUrl)
  const madeUp = new URLSearchParams(searchParams)
  madeUp.set('token', 'a'.repeat(64))
  const madeUpRead = new URLSearchParams({
    path: 'quay.png',
    expires: searchParams.get('expires') ?? '',
    token: 'a'.repeat(64),
  })
  const store = (query: URLSearchParams | '') =>
    sendRaw(request, {
      method: 'PUT',
      url: `${address}?${query}`,
      contentType: 'image/png',
      body: PNG_SIGNATURE,
    })
  const answers = {
    'a read with nothing to check': await request.get(address),
    'a read with a made-up signature': await request.get(`${address}?${madeUpRead}`),
    'a read with the address of a store': await request.get(`${address}?${searchParams}`),
    'a store with nothing to check': await store(''),
    'a store with a made-up signature': await store(madeUp),
    'a store with the signature of another bucket': await store(searchParams),
  }
  return Promise.all(
    Object.entries(answers).map(async ([road, answer]) => ({
      road,
      status: answer.status(),
      body: await answer.text(),
    }))
  )
}

test.describe('US-SECURITY-API-IP-CEILING: Per-address API ceiling', () => {
  test(
    'API-SECURITY-IP-CEILING-001: a route with no limiter of its own refuses the request past the ceiling with 429 and Retry-After',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app whose user directory has no rate limit of its own, and a
      // per-address ceiling of 30 requests per window
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
      })

      // WHEN: a caller who is not signed in sends 30 directory reads
      const withinCeiling = await readDirectory(request, TEST_CEILING)

      // THEN: every one of them reaches the route, which answers 401 itself
      expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))

      // WHEN: the same caller sends the 31st
      const pastCeiling = await request.get('/api/users/directory')

      // THEN: it is refused before any session lookup, in the shape every
      // other limiter answers with
      await expectRateLimitedRefusal(pastCeiling)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-002: the ceiling is one budget per address shared by every API endpoint',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the same ceiling of 30 requests per window
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
      })

      // WHEN: one address spreads 30 requests over three endpoints, none of
      // which it calls more than 10 times
      const spread: number[] = []
      for (let i = 0; i < 10; i++) {
        spread.push((await request.get('/api/users/directory')).status())
        spread.push((await request.get('/api/automations')).status())
        spread.push((await request.get('/api/recent')).status())
      }

      // THEN: none of the 30 is refused for rate
      expect(spread).not.toContain(429)

      // WHEN: it sends a 31st request to a fourth endpoint it never called
      const fourthEndpoint = await request.get('/api/favorites')

      // THEN: it is refused — the budget belongs to the address, not the endpoint
      await expectRateLimitedRefusal(fourthEndpoint)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-003: an address that has spent the ceiling does not refuse a different address',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a deployment behind one declared reverse proxy, which appends
      // the real client address to X-Forwarded-For, and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
      })
      const firstClient = { 'X-Forwarded-For': '198.51.100.10' }
      const secondClient = { 'X-Forwarded-For': '198.51.100.11' }

      // WHEN: the first client spends the whole ceiling
      await readDirectory(request, TEST_CEILING, firstClient)

      // THEN: its next request is refused — the control that proves the
      // window is still open and the budget really is spent
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', { headers: firstClient })
      )

      // WHEN: a second client behind the same proxy calls the same route
      const other = await request.get('/api/users/directory', { headers: secondClient })

      // THEN: it reaches the route, which answers 401 itself
      expect(other.status()).toBe(401)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-004: rotating a forged forwarding header does not buy a fresh ceiling when no proxy is trusted',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the zero-config posture — no trusted proxy, so no forwarding
      // header may be believed — and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
      })

      // WHEN: one caller sends 30 requests, each claiming a different address
      for (let i = 0; i < TEST_CEILING; i++) {
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
        })
      }

      // THEN: the 31st, claiming yet another address, is still refused — all
      // 31 were counted against the connecting peer
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '203.0.113.254' },
        })
      )
    }
  )

  test(
    'API-SECURITY-IP-CEILING-005: a lower per-route limit still refuses first, and the ceiling still binds a signed-in caller',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a products table, a signed-in member, and a ceiling of 150 —
      // above the member's own read ceiling, set to 100 record reads per
      // window through RATE_LIMIT_READS (its default, 600, sits above any
      // ceiling a spec would set)
      const ceiling = 150
      await startServerWithSchema(CATALOG_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(ceiling), RATE_LIMIT_READS: '100' },
      })
      await createAuthenticatedUser({ email: 'claire@example.com', name: 'Claire' })

      // WHEN: the member spends her whole record-read budget
      for (let i = 0; i < 100; i++) {
        await request.get('/api/tables/1/records')
      }

      // THEN: her next record read is refused by the records limit, which is
      // lower than the ceiling and so trips first
      await expectRateLimitedRefusal(await request.get('/api/tables/1/records'))

      // AND: another endpoint still serves her — the address has not reached
      // the ceiling, so the refusal above was her records budget and nothing else
      expect((await request.get('/api/users/directory')).status()).toBe(200)

      // WHEN: she keeps calling that other endpoint
      const statuses: number[] = []
      for (let i = 0; i < ceiling; i++) {
        const status = (await request.get('/api/users/directory')).status()
        statuses.push(status)
        if (status === 429) break
      }

      // THEN: the ceiling refuses her too, no later than the 151st request
      // from her address — being signed in does not lift it
      expect(statuses).toContain(429)
      expect(100 + 1 + 1 + statuses.length).toBeLessThanOrEqual(ceiling + 1)
      expect(statuses.filter((status) => status === 200).length).toBeGreaterThan(0)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-006: requests to the MCP endpoint count against the ceiling, ahead of their API-key lookup, and the refusal is a JSON-RPC error',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app with its MCP endpoint enabled at the default /mcp, and a
      // per-address ceiling of 30 requests per window
      await startServerWithSchema(MCP_APP, {
        rateLimitWindowSeconds: 60,
        env: { MCP_ENABLED: 'true', API_IP_RATE_LIMIT: String(TEST_CEILING) },
      })

      // WHEN: one address sends 30 MCP calls, each presenting an API key that
      // matches no key — every one of them costs a key lookup
      const withinCeiling: number[] = []
      for (let i = 0; i < TEST_CEILING; i++) {
        withinCeiling.push((await callMcp(request, '/mcp', UNKNOWN_API_KEY, i + 1)).status())
      }

      // THEN: each reaches the MCP endpoint, which refuses the unknown key itself
      expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))

      // WHEN: the same address sends a 31st MCP call
      const pastCeiling = await callMcp(request, '/mcp', UNKNOWN_API_KEY, TEST_CEILING + 1)

      // THEN: the ceiling refuses it before the key is looked up, as a JSON-RPC
      // error, the shape every answer of the MCP endpoint takes
      await expectMcpRateRefusal(pastCeiling)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-007: the MCP endpoint shares the one per-address budget with the API, wherever it is mounted, each refusing in its own shape',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the MCP endpoint mounted outside /api, at /agents/mcp, and a
      // ceiling of 30
      await startServerWithSchema(MCP_APP, {
        rateLimitWindowSeconds: 60,
        env: {
          MCP_ENABLED: 'true',
          MCP_MOUNT_PATH: '/agents/mcp',
          API_IP_RATE_LIMIT: String(TEST_CEILING),
        },
      })

      // WHEN: one address alternates 15 directory reads and 15 MCP calls
      const spread: number[] = []
      for (let i = 0; i < TEST_CEILING / 2; i++) {
        spread.push((await request.get('/api/users/directory')).status())
        spread.push((await callMcp(request, '/agents/mcp', UNKNOWN_API_KEY, i + 1)).status())
      }

      // THEN: none of the 30 is refused for rate
      expect(spread).not.toContain(429)

      // WHEN: it sends a 31st request, to the MCP endpoint
      // THEN: it is refused, as a JSON-RPC error — the MCP calls and the API
      // reads drew on one budget
      await expectMcpRateRefusal(
        await callMcp(request, '/agents/mcp', UNKNOWN_API_KEY, TEST_CEILING + 1)
      )

      // AND: the API refuses the address too, for the same spent budget, in
      // the shape every other limit answers with
      await expectRateLimitedRefusal(await request.get('/api/users/directory'))
    }
  )

  test(
    'API-SECURITY-IP-CEILING-008: every IPv6 address inside one /64 draws on one budget, and another /64 keeps its own',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a deployment behind one declared reverse proxy and a ceiling of
      // 30 — a home or hosting connection is handed a whole IPv6 /64, so one
      // client can pick a fresh address inside it for every request
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
      })

      // WHEN: that client sends 30 requests, each from a different address in
      // 2001:db8:4a1:7c0::/64
      const withinCeiling: number[] = []
      for (let i = 0; i < TEST_CEILING; i++) {
        const address = `2001:db8:4a1:7c0::${(i + 1).toString(16)}`
        withinCeiling.push(
          (
            await request.get('/api/users/directory', { headers: { 'X-Forwarded-For': address } })
          ).status()
        )
      }
      expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))

      // THEN: a 31st from yet another address in the same /64 — written out
      // in full, in capitals — is refused: the budget belongs to the /64
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '2001:0DB8:04A1:07C0:FFFF:0000:0000:0001' },
        })
      )

      // AND: a client in the neighbouring /64 reaches the route, which
      // answers 401 itself
      const neighbour = await request.get('/api/users/directory', {
        headers: { 'X-Forwarded-For': '2001:db8:4a1:7c1::1' },
      })
      expect(neighbour.status()).toBe(401)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-009: an IPv4 address written as IPv4-mapped IPv6 is the same client as its IPv4 form, and its IPv4 neighbour is not',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a deployment behind one declared reverse proxy and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
      })

      // WHEN: a client forwarded as ::ffff:198.51.100.20 spends the ceiling
      await readDirectory(request, TEST_CEILING, { 'X-Forwarded-For': '::ffff:198.51.100.20' })

      // THEN: the same client forwarded in its IPv4 form is refused — the two
      // spellings are one address
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '198.51.100.20' },
        })
      )

      // AND: the next IPv4 address, also written as mapped IPv6, is a
      // different client and reaches the route — mapped addresses are keyed as
      // IPv4, not folded into one shared /64
      const neighbour = await request.get('/api/users/directory', {
        headers: { 'X-Forwarded-For': '::ffff:198.51.100.21' },
      })
      expect(neighbour.status()).toBe(401)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-010: a per-route limit keys IPv6 by /64 too — rotating addresses inside one /64 buys no fresh sign-in attempts',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app with email sign-in behind one declared reverse proxy,
      // whose sign-in limit is 20 attempts per window per client address
      await startServerWithSchema(DIRECTORY_APP, {
        rateLimitWindowSeconds: 60,
        env: { TRUSTED_PROXY_HOPS: '1' },
      })

      // WHEN: one client makes 20 wrong-password attempts, each from a
      // different address in 2001:db8:77:e10::/64
      const attempts: number[] = []
      for (let i = 0; i < 20; i++) {
        attempts.push(
          (await attemptSignIn(request, `2001:db8:77:e10::${(i + 1).toString(16)}`)).status()
        )
      }
      expect(attempts).toEqual(Array.from({ length: 20 }, () => 401))

      // THEN: a 21st attempt from another address in the same /64 is refused
      // by the sign-in limit
      await expectRateLimitedRefusal(await attemptSignIn(request, '2001:db8:77:e10:9f3a::2'))

      // AND: an attempt from a different /64 still reaches sign-in, which
      // refuses the wrong password itself
      expect((await attemptSignIn(request, '2001:db8:77:e11::1')).status()).toBe(401)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-011: a rate-limit window that is not a whole number of seconds above zero refuses to start the server, naming the variable and the value',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an app whose operator mistyped the rate-limit window
      // WHEN: the server starts with RATE_LIMIT_WINDOW_SECONDS=abc
      // THEN: it refuses to start, naming the variable and the value, instead
      // of running every limit on a window that is not a number
      await expect(
        startServerWithSchema(DIRECTORY_APP, { env: { RATE_LIMIT_WINDOW_SECONDS: 'abc' } })
      ).rejects.toThrow(/RATE_LIMIT_WINDOW_SECONDS[\s\S]*"abc"/)

      // WHEN: the server starts with RATE_LIMIT_WINDOW_SECONDS=0
      // THEN: it refuses as well — a zero-second window would switch every
      // limit off
      await expect(
        startServerWithSchema(DIRECTORY_APP, { env: { RATE_LIMIT_WINDOW_SECONDS: '0' } })
      ).rejects.toThrow(/RATE_LIMIT_WINDOW_SECONDS[\s\S]*"0"/)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-012: a page or console request that carries a credential counts against the same budget, and one that carries none is neither counted nor refused',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app with sign-in, a public home page, and a ceiling of 30
      await startServerWithSchema(PAGE_APP, {
        rateLimitWindowSeconds: 60,
        env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
      })
      const withKey = { 'x-api-key': UNKNOWN_API_KEY }

      // WHEN: one address spends 30 requests that each present an API key —
      // 10 page views, 10 console visits, 10 API reads
      const spread: number[] = []
      for (let i = 0; i < 10; i++) {
        spread.push((await request.get('/', { headers: withKey })).status())
        spread.push((await request.get('/_admin', { headers: withKey, maxRedirects: 0 })).status())
        spread.push((await request.get('/api/users/directory', { headers: withKey })).status())
      }

      // THEN: none of them is refused for rate
      expect(spread).not.toContain(429)

      // WHEN: it asks for the page a 31st time, still presenting the key
      // THEN: it is refused — the page views and console visits were each a
      // lookup, and drew on the same budget as the API reads
      await expectRateLimitedRefusal(await request.get('/', { headers: withKey }))

      // AND: the same address asking for the page with no credential at all
      // is served — such a request triggers no lookup, so it is not counted
      const anonymous = await request.get('/')
      expect(anonymous.status()).toBe(200)
      await expect(anonymous.text()).resolves.toContain('Harbour Gazette')
    }
  )

  test(
    'API-SECURITY-IP-CEILING-013: a request body larger than the largest upload the deployment allows plus 1 MiB is refused with 413 before any route reads it, while a body under that ceiling and an upload just under the file limit are served',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A deployment whose uploads are capped at 1 MiB and whose JSON
      // API is capped at 2 MiB, so no legitimate request body exceeds 2 MiB —
      // 1 MiB of file plus the multipart envelope, or the JSON limit itself
      await startServerWithSchema(
        {
          name: 'body-ceiling-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_MAX_FILE_SIZE: '1048576', API_BODY_LIMIT_BYTES: '2097152' } }
      )
      // WHEN: An anonymous client posts a 3 MiB body to a route that reads its
      // body before any session exists
      const oversized = await request.post('/api/auth/sign-in/email', {
        headers: { 'content-type': 'application/json' },
        data: signInBody(3 * 1024 * 1024),
      })
      // THEN: The server refuses it as too large, without the route reading it
      expect(oversized.status()).toBe(413)

      // CONTROL: a 1.5 MiB body is under the ceiling and reaches the route,
      // which answers it on its own terms — so the 413 above is the ceiling
      const underCeiling = await request.post('/api/auth/sign-in/email', {
        headers: { 'content-type': 'application/json' },
        data: signInBody(1536 * 1024),
      })
      expect(underCeiling.status()).not.toBe(413)
      expect(underCeiling.status()).toBeLessThan(500)

      // AND: The ceiling leaves room for the largest legitimate upload — a
      // file one byte under the 1 MiB limit, in its multipart envelope
      await createAuthenticatedUser()
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'quarterly-report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.alloc(1_048_575, 0x25),
          },
        },
      })
      expect(upload.status()).toBe(201)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-014: with the default limits, a JSON body over 1 MiB is refused with 413 (PAYLOAD_TOO_LARGE) on sign-in and on the records API before it is read, while a 2 MiB file upload is accepted',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A deployment on the default limits — files up to 100 MiB, so the
      // listener itself accepts bodies up to 101 MiB — with a field-reports table
      await startServerWithSchema({
        name: 'field-reports',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'reports',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
          },
        ],
      })

      // WHEN: An anonymous client posts a 2 MiB sign-in body
      const oversizedSignIn = await request.post('/api/auth/sign-in/email', {
        headers: { 'content-type': 'application/json' },
        data: signInBody(2 * 1024 * 1024),
      })

      // THEN: It is refused as too large by the route, in the API's error shape
      expect(oversizedSignIn.status()).toBe(413)
      expect((await oversizedSignIn.json()).code).toBe('PAYLOAD_TOO_LARGE')

      // AND (control): a 512 KiB sign-in body reaches the route, which answers
      // it on its own terms — so the 413 above is the size, not the route
      const ordinarySignIn = await request.post('/api/auth/sign-in/email', {
        headers: { 'content-type': 'application/json' },
        data: signInBody(512 * 1024),
      })
      expect(ordinarySignIn.status()).not.toBe(413)
      expect(ordinarySignIn.status()).toBeLessThan(500)

      // AND: A signed-in member's 2 MiB record is refused the same way, and
      // nothing is written
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const oversizedRecord = await request.post('/api/tables/reports/records', {
        headers: { cookie, 'content-type': 'application/json' },
        data: Buffer.from(
          JSON.stringify({
            fields: { title: 'Site visit, Lyon', notes: 'n'.repeat(2 * 1024 * 1024) },
          })
        ),
      })
      expect(oversizedRecord.status()).toBe(413)
      expect((await oversizedRecord.json()).code).toBe('PAYLOAD_TOO_LARGE')
      expect(await countOf(executeQuery, 'reports')).toBe(0)

      // AND: A 2 MiB file uploaded to a bucket is accepted — the upload routes
      // keep the limit set by the largest file the deployment allows
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'site-visit-lyon.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.alloc(2 * 1024 * 1024, 0x25),
          },
        },
      })
      expect(upload.status()).toBe(201)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-015: requests to a function endpoint under /fn/ count against the per-address ceiling before their credential is checked, and are refused past it with the same 429 answer, a wrong shared secret included',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a carrier's rate function served at /fn/rates/quote, guarded by
      // a bearer token shared with one partner, and a per-address ceiling of
      // 30 requests per window
      await startServerWithSchema(
        {
          name: 'freight-rates',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          env: [{ key: 'PARTNER_RATES_TOKEN', required: false, default: PARTNER_RATES_TOKEN }],
          automations: [
            {
              name: 'quote-rate',
              trigger: {
                type: 'webhook' as const,
                method: 'POST' as const,
                path: 'rates/quote',
                auth: { type: 'bearer' as const, token: '$env.PARTNER_RATES_TOKEN' },
              },
              actions: [
                {
                  name: 'answer',
                  type: 'webhook' as const,
                  operator: 'response' as const,
                  props: { status: 200, body: { rate: 4.2, currency: 'EUR' } },
                },
              ],
            },
          ],
        },
        {
          rateLimitWindowSeconds: 60,
          env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
        }
      )
      const quote = (token: string) =>
        request.post('/fn/rates/quote', {
          headers: { Authorization: `Bearer ${token}` },
          data: { weightKg: 12, zone: 'EU' },
        })

      // WHEN: one address sends 30 quotes, each with a token that is not the partner's
      const withinCeiling: number[] = []
      for (let i = 0; i < TEST_CEILING; i++) {
        withinCeiling.push((await quote(`guess-${String(i).padStart(4, '0')}`)).status())
      }

      // THEN: each reaches the endpoint, which refuses the wrong secret itself
      expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))

      // WHEN: the same address sends a 31st quote, this time with the partner's token
      const pastCeiling = await quote(PARTNER_RATES_TOKEN)

      // THEN: the ceiling refuses it before the endpoint is reached, in the
      // shape every other limit answers with
      await expectRateLimitedRefusal(pastCeiling)

      // AND: none of the 31 requests started a run of the function
      expect(await countRunsByName(executeQuery, 'quote-rate')).toBe(0)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-016: a JSON answer over the API limit is refused with 413 on every road into a public form, with nothing kept, while an answer carrying a 2 MiB photo is accepted',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a surveying office on the default limits, whose visit report and
      // two-step inspection are open to anyone, and one report already sent in
      await startServerWithSchema(FIELD_VISITS_APP)
      const sent = await request.post('/api/forms/visit-report/submissions', {
        data: { site: 'Quai de Saône 14', notes: 'Scaffolding removed.' },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      const editRoad = `/api/forms/visit-report/submissions/edit/${editUrl.split('/').at(-1)}`

      // WHEN: a visitor sends 2 MiB of notes as JSON down each road of the forms
      const answer = { site: 'Rue Mercière 8', notes: LONG_NOTES }
      const roads = [
        { url: '/api/forms/visit-report/submissions', data: answer },
        {
          url: '/api/forms/visit-report/drafts',
          data: { email: 'lea.garnier@fieldwork.example', data: answer },
        },
        { url: editRoad, data: answer },
        { url: editRoad, data: answer, method: 'PUT' as const },
        { url: '/api/forms/site-inspection/steps/where/advance', data: answer },
      ]

      // THEN: each is refused as too large, as the records API refuses it
      for (const { url, data, method } of roads) {
        const refused = await sendRaw(request, {
          url,
          contentType: 'application/json',
          body: JSON.stringify(data),
          ...(method === undefined ? {} : { method }),
        })
        await expectTooLarge(refused, `${method ?? 'POST'} ${url}`)
      }

      // AND: the report sent earlier is the only one, and reads as it was sent
      const kept = await executeQuery('SELECT site, notes FROM visits')
      expect(kept.rows).toEqual([{ site: 'Quai de Saône 14', notes: 'Scaffolding removed.' }])

      // AND (control): 512 KiB of notes in JSON are taken, so the refusals above
      // are the size, not the road
      const ordinary = await request.post('/api/forms/visit-report/submissions', {
        data: { site: 'Rue Mercière 8', notes: LONG_NOTES.slice(0, 512 * 1024) },
      })
      expect(ordinary.status()).toBe(201)

      // AND: a report carrying a 2 MiB photo is taken too: a file keeps its own limit
      const withPhoto = await request.post('/api/forms/visit-report/submissions', {
        multipart: {
          site: 'Place Bellecour 3',
          photo: {
            name: 'facade.png',
            mimeType: 'image/png',
            buffer: Buffer.concat([PNG_SIGNATURE, Buffer.alloc(2 * 1024 * 1024, 0x25)]),
          },
        },
      })
      expect(withPhoto.status(), await withPhoto.text()).toBe(201)
      expect(await countOf(executeQuery, 'visits')).toBe(3)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-017: only a multipart post raises the limit of a public form: a URL-encoded answer, a multipart label with no boundary and a body sent without its length are held to the API limit, and a post labelled multipart is never read as JSON',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the surveying office on the default limits
      const { url } = await startServerWithSchema(FIELD_VISITS_APP)
      const road = '/api/forms/visit-report/submissions'
      const answer = JSON.stringify({ site: 'Rue Mercière 8', notes: LONG_NOTES })

      // WHEN: 2 MiB of notes arrive URL-encoded, which carries no file
      const encoded = await sendRaw(request, {
        url: road,
        contentType: 'application/x-www-form-urlencoded',
        body: `site=Rue+Merciere+8&notes=${'n'.repeat(2 * 1024 * 1024)}`,
      })

      // THEN: they are refused as too large
      await expectTooLarge(encoded, 'URL-encoded')

      // WHEN: the same notes arrive under a multipart label that names no boundary
      const unbounded = await sendRaw(request, {
        url: road,
        contentType: 'multipart/form-data',
        body: answer,
      })

      // THEN: they are refused as too large: no part can be told from another
      await expectTooLarge(unbounded, 'multipart with no boundary')

      // WHEN: the notes arrive as JSON sent in chunks, with no length declared
      const chunked = await postChunked(
        new URL(road, url).href,
        'application/json',
        Buffer.from(answer)
      )

      // THEN: they are refused as too large once the limit is passed
      expect(chunked).toBe(413)

      // WHEN: a short JSON answer arrives under a multipart label whose boundary
      // spells a JSON type
      const relabelled = await sendRaw(request, {
        url: road,
        contentType: 'multipart/form-data; boundary=application/json',
        body: JSON.stringify({ site: 'Montée du Gourguillon 2', notes: 'Gate locked.' }),
      })

      // THEN: it is not read as JSON, so no report is made of it
      expect(relabelled.status()).toBeGreaterThanOrEqual(400)
      expect(relabelled.status()).toBeLessThan(500)
      expect(await countOf(executeQuery, 'visits')).toBe(0)

      // AND (control): the same short answer labelled JSON is taken
      const labelled = await sendRaw(request, {
        url: road,
        contentType: 'application/json',
        body: JSON.stringify({ site: 'Montée du Gourguillon 2', notes: 'Gate locked.' }),
      })
      expect(labelled.status()).toBe(201)
      expect(await countOf(executeQuery, 'visits')).toBe(1)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-018: a record import and the bulk form posts of a table are held to the API limit, with nothing written, while a record form post carrying a 2 MiB photo is accepted',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the surveying office on the default limits, and a signed-in
      // surveyor with one visit
      await startServerWithSchema(FIELD_VISITS_APP)
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const cookie = await cookieOf(page)
      const created = await request.post('/api/tables/visits/records', {
        data: { fields: { site: 'Quai de Saône 14', notes: 'Scaffolding removed.' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }
      const records = '/api/tables/visits/records'
      const asForm = 'application/x-www-form-urlencoded'
      const change = (notes: string) =>
        new URLSearchParams({
          _ids: JSON.stringify([String(id)]),
          _data: JSON.stringify({ notes }),
        }).toString()

      // WHEN: she imports two visits whose notes make a 2 MiB body, then posts a
      // bulk update and a bulk delete padded to the same size
      const roads = [
        {
          url: `${records}/import`,
          contentType: 'application/json',
          body: JSON.stringify({
            strategy: 'create',
            records: [
              { fields: { site: 'Rue Mercière 8', notes: LONG_NOTES } },
              { fields: { site: 'Place Bellecour 3', notes: 'Paint sample taken.' } },
            ],
          }),
        },
        { url: `${records}/bulk-update`, contentType: asForm, body: change(LONG_NOTES) },
        {
          url: `${records}/bulk-delete`,
          contentType: asForm,
          body: `${change('')}&padding=${'n'.repeat(2 * 1024 * 1024)}`,
        },
        {
          url: `${records}/${id}/delete`,
          contentType: asForm,
          body: `padding=${'n'.repeat(2 * 1024 * 1024)}`,
        },
      ]

      // THEN: each is refused as too large
      for (const road of roads) {
        await expectTooLarge(await sendRaw(request, { ...road, headers: { cookie } }), road.url)
      }

      // AND: her visit is the only one and reads as she wrote it
      const kept = await executeQuery('SELECT site, notes FROM visits')
      expect(kept.rows).toEqual([{ site: 'Quai de Saône 14', notes: 'Scaffolding removed.' }])

      // AND (control): a bulk update and an import of ordinary size are written
      const renamed = await sendRaw(request, {
        url: `${records}/bulk-update`,
        contentType: asForm,
        body: change('Scaffolding removed, site clean.'),
        headers: { cookie },
      })
      expect(renamed.status()).toBeLessThan(400)
      const imported = await request.post(`${records}/import`, {
        data: { strategy: 'create', records: [{ fields: { site: 'Rue Mercière 8' } }] },
      })
      expect(imported.status()).toBe(200)

      // AND: the record's own form post still takes a 2 MiB photo
      const withPhoto = await request.post(`${records}/${id}/update`, {
        multipart: {
          notes: 'Photo added.',
          photo: {
            name: 'facade.png',
            mimeType: 'image/png',
            buffer: Buffer.concat([PNG_SIGNATURE, Buffer.alloc(2 * 1024 * 1024, 0x25)]),
          },
        },
        maxRedirects: 0,
      })
      expect(withPhoto.status(), await withPhoto.text()).toBeLessThan(400)
      const after = await executeQuery(`SELECT notes FROM visits ORDER BY id`)
      expect(after.rows).toEqual([{ notes: 'Photo added.' }, { notes: null }])
    }
  )

  test(
    'API-SECURITY-IP-CEILING-019: a route that takes a file holds a JSON body to the API limit, while a 2 MiB JSON file sent as a file or to a signed upload address is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the surveying office on the default limits, and its administrator
      await startServerWithSchema(FIELD_VISITS_APP)
      await createAuthenticatedAdmin()
      const cookie = await cookieOf(page)
      const readings = JSON.stringify({ readings: LONG_NOTES })

      // WHEN: 2 MiB of JSON is posted where a file is expected
      const roads = [
        '/api/buckets/photos/files',
        '/api/buckets/system/files',
        '/api/admin/buckets/photos/files',
        '/api/account/avatar',
      ]

      // THEN: each refuses it as too large
      for (const url of roads) {
        const refused = await sendRaw(request, {
          url,
          contentType: 'application/json',
          body: readings,
          headers: { cookie },
        })
        await expectTooLarge(refused, url)
      }

      // AND: the same JSON sent as a file of a multipart post is stored
      const asFile = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'readings-2026.json',
            mimeType: 'application/json',
            buffer: Buffer.from(readings),
          },
        },
      })
      expect(asFile.status(), await asFile.text()).toBe(201)

      // AND: it is stored at a signed upload address, where the body IS the file
      // whatever its type says
      const signed = await request.post('/api/buckets/system/sign', {
        data: { path: 'readings/2026.json', operation: 'upload' },
      })
      const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
      const stored = await sendRaw(request, {
        method: 'PUT',
        url: signedUrl,
        contentType: 'application/json',
        body: readings,
      })
      expect(stored.status(), await stored.text()).toBe(200)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-020: an address outside /api that reads a body holds it to the same limit: the MCP endpoint and the password prompt of a short link refuse one over it with 413',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the surveying office with its MCP endpoint on, and an API key
      await startServerWithSchema(FIELD_VISITS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const { key } = await createApiKey({ name: 'office-assistant' })
      const listTools = (padding: string) => listToolsWith(request, key, JSON.stringify(padding))

      // WHEN: an AI client sends a 2 MiB request to the MCP endpoint
      const oversized = await listTools(LONG_NOTES)

      // THEN: it is refused as too large, in the shape that endpoint answers with
      await expectMcpTooLarge(oversized)

      // AND (control): the same request with 512 KiB of padding is answered
      const ordinary = await listTools(LONG_NOTES.slice(0, 512 * 1024))
      expect(ordinary.status(), await ordinary.text()).toBe(200)

      // WHEN: a visitor posts a 2 MiB form to a short link that asks for a password
      const padded = await sendRaw(request, {
        url: '/l/site-plans',
        contentType: 'application/x-www-form-urlencoded',
        body: `password=${SITE_PLANS_PASSWORD}&padding=${'n'.repeat(2 * 1024 * 1024)}`,
      })

      // THEN: it is refused as too large before the password is read
      expect(padded.status()).toBe(413)

      // AND (control): the password alone opens the link
      const opened = await sendRaw(request, {
        url: '/l/site-plans',
        contentType: 'application/x-www-form-urlencoded',
        body: `password=${SITE_PLANS_PASSWORD}`,
      })
      expect(opened.status()).toBe(302)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-021: a sign-in body under the size limit made of a long list of objects keyed by high whole numbers alone is refused with 413 before it is read, however it is written, while bodies of the same size keyed by ordinary numbers reach the route',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app on the default limits, and nobody signed in
      await startServerWithSchema(DIRECTORY_APP)
      const signIn = (list: string) =>
        sendRaw(request, {
          url: '/api/auth/sign-in/email',
          contentType: 'application/json',
          body: `{"email":"nobody@example.com","password":"Harbour-2026!","history":${list}}`,
        })

      // WHEN: a client signs in with each of the sparse lists beside its password
      // THEN: each is refused as too large, in the API's error shape
      for (const [written, list] of Object.entries(SPARSE_LISTS)) {
        await expectTooLarge(await signIn(list), written)
      }

      // AND: so is a list cut short, which is no JSON at all: the refusal comes
      // before the body is read
      const cutShort = await sendRaw(request, {
        url: '/api/auth/sign-in/email',
        contentType: 'application/json',
        body: `{"email":"nobody@example.com","history":${listOf('{"999":0}', 256 * KIB).slice(0, -1)}`,
      })
      await expectTooLarge(cutShort, 'a list cut short')

      // AND (control): each ordinary list reaches the route, which reads it and
      // names the one it does not take
      for (const [written, list] of Object.entries(ORDINARY_LISTS)) {
        await expectReachedSignIn(await signIn(list), written)
      }
    }
  )

  test(
    'API-SECURITY-IP-CEILING-022: every road that reads JSON refuses such a body with the same 413, signed in or not and whatever its label, with nothing written: a public form, the records API, a webhook, a function and the MCP endpoint, while a file holding the same JSON is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: the surveying office with its MCP endpoint on
      await startServerWithSchema(FIELD_VISITS_APP, { env: { MCP_ENABLED: 'true' } })
      const sparse = listOf('{"999":0}', 256 * KIB)
      const ordinary = ORDINARY_LISTS['orders keyed by their number']!
      const partner = { authorization: `Bearer ${PARTNER_VISITS_TOKEN}` }
      const visitorRoads = [
        {
          road: 'a public form',
          send: (list: string) => ({
            url: '/api/forms/visit-report/submissions',
            contentType: 'application/json',
            body: `{"site":"Rue Mercière 8","readings":${list}}`,
          }),
        },
        {
          road: 'a webhook',
          send: (list: string) => ({
            url: '/api/automations/partner-visits/webhook',
            contentType: 'application/json',
            body: `{"site":"Rue Mercière 8","readings":${list}}`,
          }),
        },
        {
          road: 'a webhook sent as plain text',
          send: (list: string) => ({
            url: '/api/automations/partner-visits/webhook',
            contentType: 'text/plain',
            body: `{"site":"Rue Mercière 8","readings":${list}}`,
          }),
        },
        {
          road: 'a function',
          send: (list: string) => ({
            url: '/fn/visits/announce',
            contentType: 'application/json',
            headers: partner,
            body: `{"site":"Rue Mercière 8","readings":${list}}`,
          }),
        },
      ]

      // WHEN: nobody signed in sends the sparse list down each public road
      // THEN: each is refused as too large
      for (const { road, send } of visitorRoads) {
        await expectTooLarge(await sendRaw(request, send(sparse)), road)
      }

      // WHEN: the signed-in administrator writes a record and a batch with it
      await createAuthenticatedAdmin()
      const cookie = await cookieOf(page)
      const write = (url: string, body: string) =>
        sendRaw(request, { url, contentType: 'application/json', headers: { cookie }, body })
      const record = await write(
        '/api/tables/visits/records',
        `{"fields":{"site":"Place Bellecour 3"},"readings":${sparse}}`
      )
      const batch = await write(
        '/api/tables/visits/records/batch',
        `{"records":[{"fields":{"site":"Place Bellecour 3"}}],"readings":${sparse}}`
      )

      // THEN: both are refused the same way
      await expectTooLarge(record, 'a record')
      await expectTooLarge(batch, 'a batch')

      // WHEN: an AI client lists the tools with the sparse list among its parameters
      const { key } = await createApiKey({ name: 'office-assistant' })
      const listed = await listToolsWith(request, key, sparse)

      // THEN: the MCP endpoint refuses it in its own shape
      await expectMcpTooLarge(listed)

      // AND: nothing was written by any of them
      expect(await countOf(executeQuery, 'visits')).toBe(0)
      expect(await countRunsByName(executeQuery, 'partner-visits')).toBe(0)
      expect(await countRunsByName(executeQuery, 'announce-visit')).toBe(0)

      // AND (control): a longer list keyed by order numbers is taken on each public road
      for (const { road, send } of visitorRoads) {
        const taken = await sendRaw(request, send(ordinary))
        expect(taken.status(), road).toBeGreaterThanOrEqual(200)
        expect(taken.status(), road).toBeLessThan(300)
      }
      expect(await countOf(executeQuery, 'visits')).toBe(1)
      const answered = await listToolsWith(request, key, ordinary)
      expect(answered.status(), await answered.text()).toBe(200)

      // AND: the sparse list itself is stored when it is a file sent to a signed
      // upload address, since the server never reads a file as JSON
      const signed = await request.post('/api/buckets/system/sign', {
        data: { path: 'readings/sparse.json', operation: 'upload' },
      })
      const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
      const stored = await sendRaw(request, {
        method: 'PUT',
        url: signedUrl,
        contentType: 'application/json',
        body: sparse,
      })
      expect(stored.status(), await stored.text()).toBe(200)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-023: JSON carried inside another body is held to the same bound: a bulk form post whose change is such a list is refused with 413 and changes nothing, and a live connection that sends one is closed with code 1009',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the surveying office, and a signed-in surveyor with one visit
      await startServerWithSchema(FIELD_VISITS_APP)
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const cookie = await cookieOf(page)
      const created = await request.post('/api/tables/visits/records', {
        data: { fields: { site: 'Quai de Saône 14', notes: 'Scaffolding removed.' } },
      })
      const { id } = (await created.json()) as { readonly id: string | number }
      const sparse = listOf('{"999":0}', 128 * KIB)

      // WHEN: she posts a bulk update whose change holds the sparse list
      const changed = await sendRaw(request, {
        url: '/api/tables/visits/records/bulk-update',
        contentType: 'application/x-www-form-urlencoded',
        headers: { cookie },
        body: new URLSearchParams({
          _ids: JSON.stringify([String(id)]),
          _data: `{"notes":"Site clean.","readings":${sparse}}`,
        }).toString(),
      })

      // THEN: it is refused as too large, and her visit reads as before
      await expectTooLarge(changed, 'a bulk form post')
      const kept = await executeQuery('SELECT notes FROM visits')
      expect(kept.rows).toEqual([{ notes: 'Scaffolding removed.' }])

      // WHEN: her page's live connection sends an ordinary ping, then one
      // holding the sparse list
      await page.goto('/forms/visit-report')
      const heard = await pingsHeard(page, `{"type":"ping","seen":${sparse}}`)

      // THEN: the first is answered, and the second closes the connection as a
      // message too big to read
      expect(heard).toEqual({ pongs: 1, closedWith: 1009 })
    }
  )

  test(
    'API-SECURITY-IP-CEILING-024: an address that reads a token or a passkey answer from the body refuses one over 64 KiB with 413 before it is read, as JSON or as a form post, while the token of a person in 200 groups and an ordinary passkey answer get the answer of the address itself',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the field office on the default limits, and nobody signed in
      await startServerWithSchema(FIELD_OFFICE_APP, { env: SOCIAL_SIGN_IN_ENV })
      const ordinary = identityToken(200)
      const long = identityToken(2000)

      // WHEN: a client sends each address a token of about 100 KiB
      // THEN: each refuses it as too large, in the API's error shape
      for (const { road, send } of SIGNED_VALUE_ROADS) {
        await expectTooLarge(await sendRaw(request, send(long)), road)
      }

      // AND: so do the two passkey addresses, for an answer as long
      for (const { road, url } of PASSKEY_ROADS) {
        const answer = { response: passkeyAnswer('n'.repeat(75 * KIB)) }
        await expectTooLarge(await sendRaw(request, jsonPost(url, answer)), road)
      }

      // AND: a body that does not say how long it is is counted as it arrives
      await page.goto('/')
      const signInUrl = new URL('/api/auth/sign-in/social', page.url()).href
      const { contentType, body } = SIGNED_VALUE_ROADS[0].send(long)
      expect(await postChunked(signInUrl, contentType, Buffer.from(body))).toBe(413)

      // AND (control): the token of a person in 200 groups reaches each address,
      // which gives its own answer
      for (const { road, send, answers } of SIGNED_VALUE_ROADS) {
        expect((await sendRaw(request, send(ordinary))).status(), road).toBe(answers)
      }

      // AND: so does an ordinary passkey answer
      for (const { road, url, answers } of PASSKEY_ROADS) {
        const answered = await sendRaw(request, jsonPost(url, { response: passkeyAnswer('') }))
        expect(answered.status(), road).toBe(answers)
      }

      // AND: a body of exactly 64 KiB is taken, and one byte more is refused
      const padded = (bytes: number) => {
        const bare = SIGNED_VALUE_ROADS[0].send(ordinary)
        return { ...bare, body: bare.body.padEnd(bytes, ' ') }
      }
      expect((await sendRaw(request, padded(SIGNED_VALUE_LIMIT))).status()).toBe(401)
      await expectTooLarge(await sendRaw(request, padded(SIGNED_VALUE_LIMIT + 1)), 'one byte more')

      // AND: an address that reads neither keeps the ordinary limit
      const signIn = await sendRaw(request, {
        url: '/api/auth/sign-in/email',
        contentType: 'application/json',
        body: signInBody(100 * KIB),
      })
      expect(signIn.status()).toBeLessThan(500)
      expect(signIn.status()).not.toBe(413)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-025: the page of an invite link and the authorization endpoints refuse a body over the API limit with 413 before it is read, while an ordinary one gets the answer of the address itself',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the field office, and an invite link its administrator made
      await startServerWithSchema(FIELD_OFFICE_APP, { env: SOCIAL_SIGN_IN_ENV })
      await createAuthenticatedAdmin()
      const made = await request.post('/api/auth/invite-links', { data: { role: 'member' } })
      expect(made.status(), await made.text()).toBe(201)
      const invitePage = new URL(((await made.json()) as { readonly url: string }).url).pathname

      // WHEN: a visitor posts 2 MiB to the link's page, as its form does and as a script does
      const asForm = await sendRaw(
        request,
        formPost(invitePage, { email: 'lucie.morel@fieldwork.example', note: LONG_NOTES })
      )
      const asScript = await sendRaw(
        request,
        jsonPost(invitePage, { email: 'lucie.morel@fieldwork.example', note: LONG_NOTES })
      )

      // THEN: both are refused as too large
      expect(asForm.status(), 'the form of the page').toBe(413)
      expect(asScript.status(), 'a script').toBe(413)

      // WHEN: a client posts 2 MiB to the endpoints an authorization goes through
      // THEN: each refuses it the same way
      for (const [endpoint, body] of [
        ['consent', { accept: true, note: LONG_NOTES }],
        ['continue', { selected: true, note: LONG_NOTES }],
        ['register', { redirect_uris: ['http://localhost:33418/callback'], note: LONG_NOTES }],
      ] as const) {
        const answered = await sendRaw(request, jsonPost(`/api/auth/oauth2/${endpoint}`, body))
        await expectTooLarge(answered, endpoint)
      }

      // AND (control): an ordinary ask through the link is taken
      const asked = await sendRaw(
        request,
        jsonPost(invitePage, { email: 'lucie.morel@fieldwork.example' })
      )
      expect(asked.status(), await asked.text()).toBe(202)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-026: the address that records the answer to a connection request refuses a body over 64 KiB with 413 before it is read, as JSON or as a form post, while an ordinary answer gets the answer of the address itself',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the field office on the default limits, and nobody signed in
      await startServerWithSchema(FIELD_OFFICE_APP, { env: SOCIAL_SIGN_IN_ENV })

      // WHEN: a client answers a connection request with about 100 KiB of claims
      // THEN: it is refused as too large, as JSON and as a form post
      const long = connectionAnswer(4000)
      await expectTooLarge(await sendRaw(request, jsonPost(CONSENT_URL, long)), 'as JSON')
      const { accept, ...texts } = long
      const asForm = formPost(CONSENT_URL, { ...texts, accept: String(accept) })
      await expectTooLarge(await sendRaw(request, asForm), 'as a form post')

      // AND (control): an answer naming thirty scopes and forty claims reaches the
      // address, which says itself that the request it answers was not signed here
      const ordinary = await sendRaw(request, jsonPost(CONSENT_URL, connectionAnswer(40)))
      expect(ordinary.status()).toBe(400)
      expect(((await ordinary.json()) as { readonly error?: unknown }).error).toBe(
        'invalid_signature'
      )
    }
  )

  test(
    'API-SECURITY-IP-CEILING-027: a comment labelled multipart is read as multipart or refused, however its label is written, while the same comment labelled JSON is posted',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the surveying office, and a signed-in surveyor with one meter
      await startServerWithSchema(FIELD_VISITS_APP)
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const cookie = await cookieOf(page)
      const created = await request.post(METERS, {
        data: { fields: { meter: 'Quai de Saône 14' } },
      })
      const { id } = (await created.json()) as { readonly id: string | number }
      const comments = `${METERS}/${id}/comments`
      const comment = (contentType: string) =>
        sendRaw(request, {
          ...jsonPost(comments, { content: 'Gate locked, key at the bakery.' }),
          contentType,
          headers: { cookie },
        })

      // WHEN: she posts a comment as JSON under each way of writing a multipart label
      // THEN: each is refused, as a multipart post that holds no field
      for (const [written, label] of Object.entries(MULTIPART_LABELS)) {
        expect((await comment(label)).status(), written).toBe(400)
      }

      // AND (control): the same comment labelled JSON is posted, and is the only one
      expect((await comment('application/json')).status()).toBe(201)
      const listed = (await (await request.get(comments)).json()) as {
        readonly comments: readonly { readonly content: string }[]
      }
      expect(listed.comments.map(({ content }) => content)).toEqual([
        'Gate locked, key at the bakery.',
      ])
    }
  )

  test(
    'API-SECURITY-IP-CEILING-028: the objects of one body may leave out 2,097,152 whole numbers and no more: a list one object over it is refused with 413, while the longest list under it and the lists other programs send by the thousand reach the route',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app on the default limits, and nobody signed in
      await startServerWithSchema(DIRECTORY_APP)

      // WHEN: a sign-in carries 2,100 objects that each leave out 999 numbers
      const over = await sendRaw(request, signInCarrying(rowsOf(2100, () => ({ 999: 0 }))))

      // THEN: it is refused as too large
      await expectTooLarge(over, '2,100 objects keyed by 999')

      // AND: 2,099 of them reach the route, which names the list it does not take
      const under = await sendRaw(request, signInCarrying(rowsOf(2099, () => ({ 999: 0 }))))
      await expectReachedSignIn(under, '2,099 objects keyed by 999')

      // AND: so does each list another program sends in one call
      for (const [sent, list] of Object.entries(SYNCED_LISTS)) {
        await expectReachedSignIn(await sendRaw(request, signInCarrying(list)), sent)
      }
    }
  )

  test(
    'API-SECURITY-IP-CEILING-029: JSON written as text into a record field is held to the same bound on every road that writes a record: the write is refused and nothing is stored, the records API naming the field with 400, the texts of one write counted together, on both databases',
    { tag: ['@spec', '@domain:security'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
    }) => {
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the surveying office with its MCP endpoint on, its administrator
        // signed in, and one meter whose readings came in as a text
        await startServerWithSchema(FIELD_VISITS_APP, {
          env: { MCP_ENABLED: 'true' },
          databaseEngine,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const { key } = await createApiKey({ name: 'office-assistant' })
        // WHEN: a text over the bound is written on each road
        // THEN: each is refused, and nothing is stored
        await expectMeterRoadsBounded({ request, mcpClient }, key, databaseEngine)
      }
    }
  )

  test(
    'API-SECURITY-IP-CEILING-030: a record that already holds a JSON text over the bound stays readable: on SQLite that one field reads as the text that was stored, in the record and in a list, and its other fields and the records beside it read whole',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the surveying office on SQLite, and two meters stored before the
      // bound, one of them holding a text over it
      await startServerWithSchema(FIELD_VISITS_APP, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin()
      const over = rowsOf(2100, () => ({ 999: 0 }))
      await executeQuery(
        `INSERT INTO meters (meter, readings) VALUES ('Quai de Saône 14', '${over}'), ('Rue Mercière 8', '[{"12":4}]')`
      )

      // WHEN: she lists the meters
      const listed = (await (await request.get(`${METERS}?sort=id:asc`)).json()) as {
        readonly records: readonly {
          readonly id: string | number
          readonly fields: Readonly<Record<string, unknown>>
        }[]
      }

      // THEN: the first reads as the text that was stored, the second as JSON
      expect(listed.records.map(({ fields }) => fields['meter'])).toEqual([
        'Quai de Saône 14',
        'Rue Mercière 8',
      ])
      expect(listed.records[0]?.fields['readings']).toBe(over)
      expect(listed.records[1]?.fields['readings']).toEqual([{ 12: 4 }])

      // AND: so does the first one read alone, and it can be corrected
      const url = `${METERS}/${listed.records[0]?.id}`
      const read = (await (await request.get(url)).json()) as {
        readonly fields: Readonly<Record<string, unknown>>
      }
      expect(read.fields['meter']).toBe('Quai de Saône 14')
      expect(read.fields['readings']).toBe(over)
      const renamed = await request.patch(url, { data: { fields: { meter: 'Quai 14' } } })
      expect(renamed.status(), await renamed.text()).toBe(200)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-031: a form takes as many files as its fields say: the file past what a field takes, and a file under a name the form does not declare, are refused with 400 as they start to arrive, on a submission, an edit, a draft and an autosave, and nothing is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the office's public form, and nobody signed in
      const { url } = await startServerWithSchema(SITE_ALBUM_APP)
      const form = `${url}/api/forms/site-pictures`

      // AND (control): a submission with as many files as each field takes is
      // kept, a hundred of them on the field that does not say how many
      const full = await sendRaw(
        request,
        partsPost('/api/forms/site-pictures/submissions', [
          textPart('reference', 'QS-14'),
          picturePart('cover'),
          ...picturesOf('photos', 3),
          ...picturesOf('plans', 100),
        ])
      )
      expect(full.status(), await full.text()).toBe(201)
      const { editUrl } = (await full.json()) as { readonly editUrl: string }
      expect(await countStoredFiles(executeQuery)).toBe(104)

      // WHEN: somebody starts to send one file more than a field takes, and the
      // rest of the post never comes
      const reference = textPart('reference', 'RM-08')
      for (const { field, takes, files } of [
        {
          field: 'cover',
          takes: 'takes one file',
          files: [picturePart('cover'), picturePart('cover')],
        },
        { field: 'photos', takes: 'takes at most 3 files', files: picturesOf('photos', 4) },
        { field: 'plans', takes: 'takes at most 100 files', files: picturesOf('plans', 101) },
      ]) {
        const answered = await answerBeforeTheEnd(`${form}/submissions`, [reference, ...files])

        // THEN: the answer comes at once, naming the field and how many it takes
        expect(answered?.status, field).toBe(400)
        expect(answered?.body, field).toContain(`${field} ${takes}`)
      }

      // WHEN: a file starts to arrive under a name the form does not declare
      const stray = await answerBeforeTheEnd(`${form}/submissions`, [
        reference,
        picturePart('brochure[0]'),
      ])

      // THEN: it is refused at once too, in words that do not repeat the name
      expect(stray?.status).toBe(400)
      expect(stray?.body).not.toContain('brochure')

      // AND: an edit and a draft are held to the same count, and so is the
      // autosave of the crew's form, which a signed-in member fills
      const twoCovers = [reference, picturePart('cover'), picturePart('cover')]
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const autosave = { method: 'PUT' as const, cookie: await cookieOf(page) }
      for (const [road, address, options] of [
        ['an edit', `${form}/submissions/edit/${editUrl.split('/').at(-1)}`, {}],
        ['a draft', `${form}/drafts`, {}],
        ['an autosave', `${url}/api/forms/crew-pictures/autosave`, autosave],
      ] as const) {
        const answered = await answerBeforeTheEnd(address, twoCovers, options)
        expect(answered?.status, road).toBe(400)
        expect(answered?.body, road).toContain('cover takes one file')
      }

      // AND: nothing of them was stored
      expect(await countOf(executeQuery, 'sites')).toBe(1)
      expect(await countStoredFiles(executeQuery)).toBe(104)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-032: a form submission or an edit that is refused leaves none of its files in storage, whether an answer is missing or the database refuses a value another record holds, while the files of a submission that is kept stay',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the office's public form, two sites sent through it, and the
      // cover of the first one
      await startServerWithSchema(SITE_ALBUM_APP)
      const submissions = '/api/forms/site-pictures/submissions'
      const first = await sendRaw(
        request,
        partsPost(submissions, [textPart('reference', 'QS-14'), picturePart('cover')])
      )
      expect(first.status(), await first.text()).toBe(201)
      const second = await sendRaw(
        request,
        partsPost(submissions, [textPart('reference', 'RM-08')])
      )
      expect(second.status()).toBe(201)
      const { editUrl } = (await second.json()) as { readonly editUrl: string }
      const stored = () => countStoredFiles(executeQuery)
      expect(await stored()).toBe(1)

      // WHEN: a post with three photos gives no reference, one gives the
      // reference of the first site, and the second site is edited to take it
      for (const { sent, url, parts } of [
        { sent: 'no reference', url: submissions, parts: picturesOf('photos', 3) },
        {
          sent: 'a reference already taken',
          url: submissions,
          parts: [textPart('reference', 'QS-14'), ...picturesOf('photos', 3)],
        },
        {
          sent: 'an edit to a reference already taken',
          url: `${submissions}/edit/${editUrl.split('/').at(-1)}`,
          parts: [textPart('reference', 'QS-14'), ...picturesOf('photos', 3)],
        },
      ]) {
        const refused = await sendRaw(request, partsPost(url, parts))

        // THEN: it is refused, and none of its photos stays in storage
        expect(refused.status(), sent).toBeGreaterThanOrEqual(400)
        expect(refused.status(), sent).toBeLessThan(500)
        await expect.poll(stored, { message: sent }).toBe(1)
      }

      // AND: the two sites are as they were sent, the first with its cover
      const sites = await executeQuery('SELECT reference, cover FROM sites ORDER BY id')
      expect(sites.rows.map((site) => site['reference'])).toEqual(['QS-14', 'RM-08'])
      expect(sites.rows[0]?.['cover']).not.toBeNull()

      // AND (control): the same photos are kept with a reference of their own
      const kept = await sendRaw(
        request,
        partsPost(submissions, [textPart('reference', 'PB-21'), ...picturesOf('photos', 3)])
      )
      expect(kept.status(), await kept.text()).toBe(201)
      expect(await stored()).toBe(4)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-033: a value typed as text into a field AI fills with an extraction, tags or a tone is held to the same bound as any JSON a record keeps: the create or the update is refused with 400 naming the field, on both databases',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: the accounts office, its administrator signed in, and one
        // invoice whose three values she typed herself
        await startServerWithSchema(INVOICE_DESK_APP, { databaseEngine, freshDatabase: true })
        await createAuthenticatedAdmin()
        const invoices = '/api/tables/invoices/records'
        const typed = await request.post(invoices, {
          data: {
            fields: {
              raw_text: 'Invoice 2026-118, timber for the north quay',
              details: { total: 1840 },
              labels: ['works'],
              tone: { label: 'neutral', score: 0.1 },
            },
          },
        })
        expect(typed.status(), await typed.text()).toBe(201)
        const { id } = (await typed.json()) as { readonly id: string | number }
        const kept = async (): Promise<unknown> =>
          ((await (await request.get(invoices)).json()) as { readonly records: unknown }).records
        const before = await kept()
        expect(before, databaseEngine).toHaveLength(1)

        // WHEN: she types a text over the bound into each of them
        const over = rowsOf(2100, () => ({ 999: 0 }))
        for (const field of ['details', 'labels', 'tone']) {
          const fields = { raw_text: 'Invoice 2026-119', [field]: over }
          const created = await request.post(invoices, { data: { fields } })
          const updated = await request.patch(`${invoices}/${id}`, {
            data: { fields: { [field]: over } },
          })

          // THEN: both writes are refused, naming the field
          await expectFieldRefused(created, field, `${databaseEngine}: a create of ${field}`)
          await expectFieldRefused(updated, field, `${databaseEngine}: an update of ${field}`)
        }

        // AND: her one invoice reads as it did before
        expect(await kept(), databaseEngine).toEqual(before)
      }
    }
  )

  test(
    'API-SECURITY-IP-CEILING-034: to somebody signed out, uploading to a bucket, deleting from it and asking it for a signed address answer the same whether the app has that bucket or not',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the surveying office, whose photos bucket is private, and nobody
      // signed in
      await startServerWithSchema(FIELD_VISITS_APP)

      // WHEN: she asks the photos bucket, and one the office does not have
      const asked = async (bucket: string) => {
        const files = `/api/buckets/${bucket}/files`
        const answers = {
          upload: await sendRaw(request, partsPost(files, [picturePart('file')])),
          'upload that is no form': await sendRaw(request, jsonPost(files, { name: 'quay.png' })),
          delete: await request.delete(`${files}/quay.png`),
          'signed address': await sendRaw(
            request,
            jsonPost(`/api/buckets/${bucket}/sign`, { operation: 'upload', path: 'quay.png' })
          ),
        }
        return Promise.all(
          Object.entries(answers).map(async ([road, answer]) => ({
            road,
            status: answer.status(),
            body: await answer.text(),
          }))
        )
      }
      const existing = await asked('photos')
      const missing = await asked('blueprints')

      // THEN: the two cannot be told apart, and an upload asks her to sign in
      expect(missing).toEqual(existing)
      expect(existing[0]?.status).toBe(401)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-035: a profile picture over its own limit is refused with 413 while it is still arriving, without the server waiting for the rest of it, while one within it is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an app on the default limits, and a signed-in member
      const { url } = await startServerWithSchema(DIRECTORY_APP)
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const cookie = await cookieOf(page)

      // WHEN: 6 MiB of a picture arrive, over the 5 MiB a profile picture may
      // have, and the rest never comes
      const picture = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(6 * KIB * KIB, 0x2a)])
      const answered = await answerBeforeTheEnd(
        `${url}/api/account/avatar`,
        [picturePart('file', picture)],
        { cookie }
      )

      // THEN: it is refused as too large without waiting for the rest
      expect(answered?.status).toBe(413)
      expect(answered?.body).toContain('PAYLOAD_TOO_LARGE')

      // AND (control): a small picture is stored as hers
      const small = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: SMALL_PICTURE } },
      })
      expect(small.status(), await small.text()).toBe(201)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-036: a form counts the stored files an answer names as it counts the files it is sent: more names than a field takes are refused with 400 naming the field before any of them is looked up, on a submission and on an edit, where files already held count too',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the office's public form, nobody signed in, and a site sent with
      // its three photos
      await startServerWithSchema(SITE_ALBUM_APP)
      const submissions = '/api/forms/site-pictures/submissions'
      const sent = await sendRaw(
        request,
        partsPost(submissions, [textPart('reference', 'QS-14'), ...picturesOf('photos', 3)])
      )
      expect(sent.status(), await sent.text()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      const edit = `${submissions}/edit/${editUrl.split('/').at(-1)}`

      for (const { field, count, takes } of [
        { field: 'cover', count: 2, takes: 'takes one file' },
        { field: 'photos', count: 4, takes: 'takes at most 3 files' },
        { field: 'plans', count: 101, takes: 'takes at most 100 files' },
      ]) {
        // WHEN: a visitor names one file more than the field takes, none of them
        // stored, as JSON and as the text answers of a form post
        const names = fileNames(count)
        for (const [written, post] of Object.entries({
          'as JSON': jsonPost(submissions, { reference: 'RM-08', [field]: names }),
          'as text': partsPost(submissions, [
            textPart('reference', 'RM-08'),
            ...names.map((name) => textPart(field, name)),
          ]),
        })) {
          const answered = await sendRaw(request, post)

          // THEN: she is told how many the field takes, and not that she may not
          // name those files, which takes looking them up
          expect(answered.status(), `${field} ${written}`).toBe(400)
          expect(await answered.text(), `${field} ${written}`).toContain(`${field} ${takes}`)
        }
      }

      // AND (control): as many names as the field takes are looked up, and
      // refused because nobody stored such files
      const within = await sendRaw(
        request,
        jsonPost(submissions, { reference: 'RM-08', photos: fileNames(3) })
      )
      expect(within.status()).toBe(400)
      const refusal = await within.text()
      expect(refusal).toContain('photos')
      expect(refusal).not.toContain('takes at most')

      // WHEN: the first site is edited, its three photos sent back as it holds them
      const photos = await photosHeldBy(executeQuery, 'QS-14')
      expect(photos).toHaveLength(3)
      const editWith = (names: readonly unknown[]) =>
        sendRaw(request, jsonPost(edit, { reference: 'QS-14', photos: names }))

      // THEN (control): the edit is kept
      const sentBack = await editWith(photos)
      expect(sentBack.status(), await sentBack.text()).toBe(200)

      // WHEN: a fourth name comes with them
      const fourth = await editWith([...photos, ...fileNames(1)])

      // THEN: the three she kept count, and the edit is refused for its number
      expect(fourth.status()).toBe(400)
      expect(await fourth.text()).toContain('photos takes at most 3 files')

      // AND: the one site is as it was
      expect(await countOf(executeQuery, 'sites')).toBe(1)
      expect(await photosHeldBy(executeQuery, 'QS-14')).toEqual(photos)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-037: a signed address that carries no valid signature answers somebody signed out the same whether the app has that bucket or not, to read a file and to store one',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the surveying office, whose photos bucket is private, and an
      // address its administrator got to store a picture in another bucket
      await startServerWithSchema(FIELD_VISITS_APP)
      await createAuthenticatedAdmin()
      const signed = await request.post('/api/buckets/system/sign', {
        data: { path: 'quay.png', operation: 'upload' },
      })
      expect(signed.status(), await signed.text()).toBe(200)
      const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }

      // AND: nobody is signed in any more
      await signOut()

      // WHEN: somebody uses signed addresses of the photos bucket, and of one the
      // office does not have, that nobody signed for them
      const existing = await signedAddressAnswers(request, 'photos', signedUrl)
      const missing = await signedAddressAnswers(request, 'blueprints', signedUrl)

      // THEN: the two cannot be told apart, and none of them is served
      expect(missing).toEqual(existing)
      for (const { road, status } of existing) {
        expect(status, road).toBeGreaterThanOrEqual(400)
        expect(status, road).toBeLessThan(404)
      }

      // AND (control): the address as it was signed takes the picture
      const stored = await sendRaw(request, {
        method: 'PUT',
        url: signedUrl,
        contentType: 'image/png',
        body: PNG_SIGNATURE,
      })
      expect(stored.status(), await stored.text()).toBe(200)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-038: a file sent to a form, under the name of its field or an indexed one, is held to the size its field takes and to the size its bucket takes: past either, it is refused with 413 naming the field while it is still arriving, on a submission, an edit, a draft and an autosave, and nothing is stored',
    { tag: ['@spec', '@domain:security'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(120_000)
      // GIVEN: the office's public form, whose photos are held to 64 KiB by their
      // field and whose plans are held to 32 KiB by their bucket
      const { url } = await startServerWithSchema(SITE_ALBUM_APP)
      const form = '/api/forms/site-pictures'

      // AND (control): a photo and a plan of exactly the size allowed are kept
      const reference = textPart('reference', 'RM-08')
      const allowed = [
        picturePart('photos[0]', pictureOf(65_536)),
        picturePart('plans[0]', pictureOf(32_768)),
      ]
      const within = await sendRaw(
        request,
        partsPost(`${form}/submissions`, [reference, ...allowed])
      )
      expect(within.status(), await within.text()).toBe(201)
      expect(await countStoredFiles(executeQuery)).toBe(2)
      const { editUrl } = (await within.json()) as { readonly editUrl: string }
      const edit = `${form}/submissions/edit/${editUrl.split('/').at(-1)}`

      // AND: a member of the crew, whose own form saves her answers as she types
      await createAuthenticatedUser({ email: 'amel.haddad@fieldwork.example', name: 'Amel Haddad' })
      const crew = { method: 'PUT' as const, cookie: await cookieOf(page) }
      const autosave = '/api/forms/crew-pictures/autosave'

      for (const [road, address, sent, options] of [
        ['a submission', `${form}/submissions`, [reference], {}],
        ['an edit', edit, [reference], {}],
        ['a draft', `${form}/drafts`, [textPart('email', 'nora.vidal@quays.example')], {}],
        ['an autosave', autosave, [reference], crew],
      ] as const) {
        for (const [field, name] of [
          ['photos', 'photos'],
          ['photos', 'photos[0]'],
          ['plans', 'plans'],
          ['plans', 'plans[0]'],
        ] as const) {
          // WHEN: a file of 1 MiB is sent on that road under the name of the field,
          // or as the first one of the field, and the request is left open
          const parts = [...sent, picturePart(name, pictureOf(KIB * KIB))]
          const answered = await answerBeforeTheEnd(`${url}${address}`, parts, options)

          // THEN: it is refused as too large before the end, naming the field and
          // not the position
          expect(answered?.status, `${road}, ${name}`).toBe(413)
          expect(answered?.body, `${road}, ${name}`).toContain(field)
          expect(answered?.body, `${road}, ${name}`).not.toContain(`${field}[0]`)
        }
      }

      // AND: nothing of them was stored
      expect(await countOf(executeQuery, 'sites')).toBe(1)
      expect(await countStoredFiles(executeQuery)).toBe(2)

      // AND (control): an edit, a draft and an autosave with files of the size
      // allowed are taken as before, and the edit's files replace the first ones
      const edited = await sendRaw(request, partsPost(edit, [reference, ...allowed]))
      expect(edited.status(), await edited.text()).toBe(200)
      const drafted = await sendRaw(
        request,
        partsPost(`${form}/drafts`, [textPart('email', 'nora.vidal@quays.example'), ...allowed])
      )
      expect(drafted.status(), await drafted.text()).toBe(201)
      await page.goto('/forms/crew-pictures')
      const saved = await page.evaluate(async (address) => {
        const answers = new FormData()
        answers.append('reference', 'RM-08')
        answers.append('photos[0]', new File([new Uint8Array(65_536)], 'north-quay.png'))
        answers.append('plans[0]', new File([new Uint8Array(32_768)], 'north-quay.png'))
        return (await fetch(address, { method: 'PUT', body: answers })).status
      }, autosave)
      expect(saved).toBe(204)
    }
  )

  test(
    'API-SECURITY-IP-CEILING-039: every address of a bucket answers a person who may not use it as it answers for a bucket the app does not have: reading, listing, storing, deleting and signing, signed in without the right as well as signed out, while a public bucket and a bucket she may use keep their answers',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signOut }) => {
      // GIVEN: the surveying office, whose ledgers are for administrators, and a
      // member signed in
      await startServerWithSchema(LEDGER_OFFICE_APP)
      await createAuthenticatedMember()

      // WHEN: she asks every address of the ledgers, of the photos she may read and
      // fill, of the public leaflets, and of a bucket the office does not have
      const missing = await everyBucketAnswer(request, 'blueprints')
      const ledgers = await everyBucketAnswer(request, 'ledgers')
      const photos = await everyBucketAnswer(request, 'photos')
      const leaflets = await everyBucketAnswer(request, 'leaflets')

      // THEN: the ledgers answer as the bucket that does not exist, everywhere
      expect(ledgers).toEqual(missing)
      for (const [asked, { status }] of Object.entries(missing)) {
        expect(status, asked).toBe(404)
      }

      // AND: so do the photos where she may not use them, to sign their addresses
      for (const asked of ['to sign an address', 'to sign several addresses']) {
        expect(photos[asked], asked).toEqual(missing[asked])
      }

      // AND (control): what she may ask of the photos and of the leaflets is
      // answered as before, a file that is not there included
      expect(photos['to store a file']?.status).toBe(201)
      for (const bucket of [photos, leaflets]) {
        expect(bucket['to read a file']?.status).toBe(404)
        expect(bucket['to read a file']?.body).toContain('File not found')
      }

      // WHEN: she signs out and asks the same again
      await signOut()
      const missingToAnyone = await everyBucketAnswer(request, 'blueprints')

      // THEN: neither bucket can be told from the one that does not exist, while
      // the public one still says which file it does not have
      expect(await everyBucketAnswer(request, 'ledgers')).toEqual(missingToAnyone)
      expect(await everyBucketAnswer(request, 'photos')).toEqual(missingToAnyone)
      const leaflet = (await everyBucketAnswer(request, 'leaflets'))['to read a file']
      expect(leaflet?.body).toContain('File not found')
    }
  )

  test(
    'API-SECURITY-IP-CEILING-REGRESSION: one address has one API budget ahead of every session lookup',
    { tag: ['@regression', '@domain:security'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signOut,
      executeQuery,
      mcpClient,
    }) => {
      test.setTimeout(REGRESSION_TIMEOUT_SECONDS * 1000)

      await test.step('API-SECURITY-IP-CEILING-001: an unlimited route refuses past the ceiling', async () => {
        await startServerWithSchema(DIRECTORY_APP, {
          rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
          env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
        })
        const withinCeiling = await readDirectory(request, TEST_CEILING)
        expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))
        await expectRateLimitedRefusal(await request.get('/api/users/directory'))
      })

      await test.step('API-SECURITY-IP-CEILING-002: one budget across every endpoint', async () => {
        // Re-boot: each criterion needs a fresh in-memory IP budget
        await startServerWithSchema(DIRECTORY_APP, {
          rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
          env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
        })
        const spread: number[] = []
        for (let i = 0; i < 10; i++) {
          spread.push((await request.get('/api/users/directory')).status())
          spread.push((await request.get('/api/automations')).status())
          spread.push((await request.get('/api/recent')).status())
        }
        expect(spread).not.toContain(429)
        await expectRateLimitedRefusal(await request.get('/api/favorites'))
      })

      await test.step('API-SECURITY-IP-CEILING-003: another address is unaffected', async () => {
        await startServerWithSchema(DIRECTORY_APP, {
          rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
          env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
        })
        const firstClient = { 'X-Forwarded-For': '198.51.100.10' }
        await readDirectory(request, TEST_CEILING, firstClient)
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', { headers: firstClient })
        )
        const other = await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '198.51.100.11' },
        })
        expect(other.status()).toBe(401)
      })

      await test.step('API-SECURITY-IP-CEILING-004: a forged header buys no fresh budget', async () => {
        // Re-boot: each criterion needs a fresh in-memory IP budget
        await startServerWithSchema(DIRECTORY_APP, {
          rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
          env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
        })
        for (let i = 0; i < TEST_CEILING; i++) {
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` },
          })
        }
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '203.0.113.254' },
          })
        )
      })

      await test.step('API-SECURITY-IP-CEILING-005: route limits trip first, ceiling binds members', async () => {
        const ceiling = 150
        await startServerWithSchema(CATALOG_APP, {
          rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
          env: { API_IP_RATE_LIMIT: String(ceiling), RATE_LIMIT_READS: '100' },
        })
        await createAuthenticatedUser({ email: 'claire@example.com', name: 'Claire' })
        for (let i = 0; i < 100; i++) {
          await request.get('/api/tables/1/records')
        }
        await expectRateLimitedRefusal(await request.get('/api/tables/1/records'))
        expect((await request.get('/api/users/directory')).status()).toBe(200)
        const statuses: number[] = []
        for (let i = 0; i < ceiling; i++) {
          const status = (await request.get('/api/users/directory')).status()
          statuses.push(status)
          if (status === 429) break
        }
        expect(statuses).toContain(429)
        expect(100 + 1 + 1 + statuses.length).toBeLessThanOrEqual(ceiling + 1)
      })

      // ── Story: API-SECURITY-IP-CEILING-REGRESSION-2 ──
      {
        await test.step('API-SECURITY-IP-CEILING-REGRESSION-2: the ceiling reaches the MCP endpoint and credentialed pages, keys IPv6 by /64, and refuses a broken window — API-SECURITY-IP-CEILING-006: MCP calls count ahead of their key lookup', async () => {
          await startServerWithSchema(MCP_APP, {
            freshDatabase: true,
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: { MCP_ENABLED: 'true', API_IP_RATE_LIMIT: String(TEST_CEILING) },
          })
          const withinCeiling: number[] = []
          for (let i = 0; i < TEST_CEILING; i++) {
            withinCeiling.push((await callMcp(request, '/mcp', UNKNOWN_API_KEY, i + 1)).status())
          }
          expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))
          await expectMcpRateRefusal(
            await callMcp(request, '/mcp', UNKNOWN_API_KEY, TEST_CEILING + 1)
          )
        })

        await test.step('API-SECURITY-IP-CEILING-007: MCP and the API share one budget at any mount', async () => {
          await startServerWithSchema(MCP_APP, {
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: {
              MCP_ENABLED: 'true',
              MCP_MOUNT_PATH: '/agents/mcp',
              API_IP_RATE_LIMIT: String(TEST_CEILING),
            },
          })
          const spread: number[] = []
          for (let i = 0; i < TEST_CEILING / 2; i++) {
            spread.push((await request.get('/api/users/directory')).status())
            spread.push((await callMcp(request, '/agents/mcp', UNKNOWN_API_KEY, i + 1)).status())
          }
          expect(spread).not.toContain(429)
          await expectMcpRateRefusal(
            await callMcp(request, '/agents/mcp', UNKNOWN_API_KEY, TEST_CEILING + 1)
          )
          await expectRateLimitedRefusal(await request.get('/api/users/directory'))
        })

        await test.step('API-SECURITY-IP-CEILING-008: one /64 is one budget', async () => {
          // Re-boot: each criterion needs a fresh in-memory IP budget
          await startServerWithSchema(DIRECTORY_APP, {
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
          })
          for (let i = 0; i < TEST_CEILING; i++) {
            await request.get('/api/users/directory', {
              headers: { 'X-Forwarded-For': `2001:db8:4a1:7c0::${(i + 1).toString(16)}` },
            })
          }
          await expectRateLimitedRefusal(
            await request.get('/api/users/directory', {
              headers: { 'X-Forwarded-For': '2001:0DB8:04A1:07C0:FFFF:0000:0000:0001' },
            })
          )
          const neighbour = await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '2001:db8:4a1:7c1::1' },
          })
          expect(neighbour.status()).toBe(401)
        })

        await test.step('API-SECURITY-IP-CEILING-009: IPv4-mapped IPv6 is keyed as IPv4', async () => {
          // Re-boot: each criterion needs a fresh in-memory IP budget
          await startServerWithSchema(DIRECTORY_APP, {
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: { API_IP_RATE_LIMIT: String(TEST_CEILING), TRUSTED_PROXY_HOPS: '1' },
          })
          await readDirectory(request, TEST_CEILING, { 'X-Forwarded-For': '::ffff:198.51.100.20' })
          await expectRateLimitedRefusal(
            await request.get('/api/users/directory', {
              headers: { 'X-Forwarded-For': '198.51.100.20' },
            })
          )
          const neighbour = await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '::ffff:198.51.100.21' },
          })
          expect(neighbour.status()).toBe(401)
        })

        await test.step('API-SECURITY-IP-CEILING-010: the sign-in limit keys IPv6 by /64', async () => {
          await startServerWithSchema(DIRECTORY_APP, {
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: { TRUSTED_PROXY_HOPS: '1' },
          })
          for (let i = 0; i < 20; i++) {
            await attemptSignIn(request, `2001:db8:77:e10::${(i + 1).toString(16)}`)
          }
          await expectRateLimitedRefusal(await attemptSignIn(request, '2001:db8:77:e10:9f3a::2'))
          expect((await attemptSignIn(request, '2001:db8:77:e11::1')).status()).toBe(401)
        })

        await test.step('API-SECURITY-IP-CEILING-011: a broken window refuses to start', async () => {
          await expect(
            startServerWithSchema(DIRECTORY_APP, { env: { RATE_LIMIT_WINDOW_SECONDS: 'abc' } })
          ).rejects.toThrow(/RATE_LIMIT_WINDOW_SECONDS[\s\S]*"abc"/)
          await expect(
            startServerWithSchema(DIRECTORY_APP, { env: { RATE_LIMIT_WINDOW_SECONDS: '0' } })
          ).rejects.toThrow(/RATE_LIMIT_WINDOW_SECONDS[\s\S]*"0"/)
        })

        await test.step('API-SECURITY-IP-CEILING-012: credentialed page and console requests count', async () => {
          await startServerWithSchema(PAGE_APP, {
            rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
            env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
          })
          const withKey = { 'x-api-key': UNKNOWN_API_KEY }
          const spread: number[] = []
          for (let i = 0; i < 10; i++) {
            spread.push((await request.get('/', { headers: withKey })).status())
            spread.push(
              (await request.get('/_admin', { headers: withKey, maxRedirects: 0 })).status()
            )
            spread.push((await request.get('/api/users/directory', { headers: withKey })).status())
          }
          expect(spread).not.toContain(429)
          await expectRateLimitedRefusal(await request.get('/', { headers: withKey }))
          const anonymous = await request.get('/')
          expect(anonymous.status()).toBe(200)
          await expect(anonymous.text()).resolves.toContain('Harbour Gazette')
        })
      }

      // ── Story: API-SECURITY-IP-CEILING-REGRESSION-3 ──
      {
        await test.step('API-SECURITY-IP-CEILING-REGRESSION-3: an oversized body is refused by the listener, a legitimate upload is not', async () => {
          await startServerWithSchema(
            {
              name: 'body-ceiling-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            {
              env: { STORAGE_MAX_FILE_SIZE: '1048576', API_BODY_LIMIT_BYTES: '2097152' },
              freshDatabase: true,
            }
          )
        })

        await test.step('API-SECURITY-IP-CEILING-013: 3 MiB is refused with 413, an upload under the file limit is served', async () => {
          const oversized = await request.post('/api/auth/sign-in/email', {
            headers: { 'content-type': 'application/json' },
            data: signInBody(3 * 1024 * 1024),
          })
          expect(oversized.status()).toBe(413)
          await createAuthenticatedUser()
          const upload = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: 'quarterly-report.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.alloc(1_048_575, 0x25),
              },
            },
          })
          expect(upload.status()).toBe(201)
        })

        await test.step('API-SECURITY-IP-CEILING-014: on the default limits a 2 MiB JSON body is refused with 413, a 2 MiB upload is accepted', async () => {
          // Reboot: the default limits, with a records table
          await startServerWithSchema(
            {
              name: 'field-reports',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'reports',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'notes', type: 'long-text' },
                  ],
                  permissions: { read: 'authenticated', create: 'authenticated' },
                },
              ],
            },
            { freshDatabase: true }
          )
          const oversizedSignIn = await request.post('/api/auth/sign-in/email', {
            headers: { 'content-type': 'application/json' },
            data: signInBody(2 * 1024 * 1024),
          })
          expect(oversizedSignIn.status()).toBe(413)
          expect((await oversizedSignIn.json()).code).toBe('PAYLOAD_TOO_LARGE')
          await createAuthenticatedUser({
            email: 'amel.haddad@fieldwork.example',
            name: 'Amel Haddad',
          })
          const cookie = (await page.context().cookies())
            .map(({ name, value }) => `${name}=${value}`)
            .join('; ')
          const oversizedRecord = await request.post('/api/tables/reports/records', {
            headers: { cookie, 'content-type': 'application/json' },
            data: Buffer.from(
              JSON.stringify({
                fields: { title: 'Site visit, Lyon', notes: 'n'.repeat(2 * 1024 * 1024) },
              })
            ),
          })
          expect(oversizedRecord.status()).toBe(413)
          expect(await countOf(executeQuery, 'reports')).toBe(0)
          const upload = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: 'site-visit-lyon.pdf',
                mimeType: 'application/pdf',
                buffer: Buffer.alloc(2 * 1024 * 1024, 0x25),
              },
            },
          })
          expect(upload.status()).toBe(201)
        })

        await test.step('API-SECURITY-IP-CEILING-015: function endpoint calls count ahead of their credential check', async () => {
          // Reboot: a function endpoint guarded by a shared bearer token
          await startServerWithSchema(
            {
              name: 'freight-rates',
              auth: { strategies: [{ type: 'emailAndPassword' as const }] },
              env: [{ key: 'PARTNER_RATES_TOKEN', required: false, default: PARTNER_RATES_TOKEN }],
              automations: [
                {
                  name: 'quote-rate',
                  trigger: {
                    type: 'webhook' as const,
                    method: 'POST' as const,
                    path: 'rates/quote',
                    auth: { type: 'bearer' as const, token: '$env.PARTNER_RATES_TOKEN' },
                  },
                  actions: [
                    {
                      name: 'answer',
                      type: 'webhook' as const,
                      operator: 'response' as const,
                      props: { status: 200, body: { rate: 4.2, currency: 'EUR' } },
                    },
                  ],
                },
              ],
            },
            {
              rateLimitWindowSeconds: REGRESSION_TIMEOUT_SECONDS,
              env: { API_IP_RATE_LIMIT: String(TEST_CEILING) },
              freshDatabase: true,
            }
          )
          const quote = { url: '/fn/rates/quote', data: { weightKg: 12, zone: 'EU' } }
          const withinCeiling: number[] = []
          for (let i = 0; i < TEST_CEILING; i++) {
            const guess = `guess-${String(i).padStart(4, '0')}`
            const refused = await request.post(quote.url, {
              headers: { Authorization: `Bearer ${guess}` },
              data: quote.data,
            })
            withinCeiling.push(refused.status())
          }
          expect(withinCeiling).toEqual(Array.from({ length: TEST_CEILING }, () => 401))
          await expectRateLimitedRefusal(
            await request.post(quote.url, {
              headers: { Authorization: `Bearer ${PARTNER_RATES_TOKEN}` },
              data: quote.data,
            })
          )
          expect(await countRunsByName(executeQuery, 'quote-rate')).toBe(0)
        })
      }

      // ── The surveying office: what a body is held to on every road ──
      {
        const visitUrl = '/api/forms/visit-report/submissions'
        const records = '/api/tables/visits/records'
        const json = 'application/json'
        const asForm = 'application/x-www-form-urlencoded'
        const sparse = listOf('{"999":0}', 128 * KIB)
        const padding = 'n'.repeat(2 * 1024 * 1024)
        const photo = {
          name: 'facade.png',
          mimeType: 'image/png',
          buffer: Buffer.concat([PNG_SIGNATURE, Buffer.alloc(2 * 1024 * 1024, 0x25)]),
        }
        /** Whether each of `sends` is refused as too large, in the API's error shape. */
        const allTooLarge = async (
          sends: Readonly<Record<string, Parameters<typeof sendRaw>[1]>>
        ): Promise<void> => {
          for (const [road, send] of Object.entries(sends)) {
            await expectTooLarge(await sendRaw(request, send), road)
          }
        }
        /** Store `body` at a signed upload address, labelled JSON; return the status. */
        const storeSigned = async (path: string, body: string): Promise<number> => {
          const signed = await request.post('/api/buckets/system/sign', {
            data: { path, operation: 'upload' },
          })
          const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
          const send = { method: 'PUT' as const, url: signedUrl, contentType: json, body }
          return (await sendRaw(request, send)).status()
        }

        await test.step('API-SECURITY-IP-CEILING-016: 2 MiB of JSON is refused on every road into a public form, a 2 MiB photo accepted', async () => {
          // Reboot: the default limits, public forms, a function and the MCP endpoint
          await startServerWithSchema(FIELD_VISITS_APP, {
            env: { MCP_ENABLED: 'true' },
            freshDatabase: true,
          })
          const sent = await request.post(visitUrl, {
            data: { site: 'Quai de Saône 14', notes: 'Scaffolding removed.' },
          })
          expect(sent.status()).toBe(201)
          const { editUrl } = (await sent.json()) as { readonly editUrl: string }
          const editRoad = `${visitUrl}/edit/${editUrl.split('/').at(-1)}`
          const long = { site: 'Rue Mercière 8', notes: LONG_NOTES }
          await allTooLarge({
            'an answer': jsonPost(visitUrl, long),
            'a draft': jsonPost('/api/forms/visit-report/drafts', {
              email: 'lea.garnier@fieldwork.example',
              data: long,
            }),
            'an edit posted': jsonPost(editRoad, long),
            'an edit put': { ...jsonPost(editRoad, long), method: 'PUT' },
            'a step': jsonPost('/api/forms/site-inspection/steps/where/advance', long),
          })
          const kept = await executeQuery('SELECT site, notes FROM visits')
          expect(kept.rows).toEqual([{ site: 'Quai de Saône 14', notes: 'Scaffolding removed.' }])
          const ordinary = await request.post(visitUrl, {
            data: { site: 'Rue Mercière 8', notes: LONG_NOTES.slice(0, 512 * KIB) },
          })
          expect(ordinary.status()).toBe(201)
          const withPhoto = await request.post(visitUrl, {
            multipart: { site: 'Place Bellecour 3', photo },
          })
          expect(withPhoto.status()).toBe(201)
          expect(await countOf(executeQuery, 'visits')).toBe(3)
        })

        await test.step('API-SECURITY-IP-CEILING-017: only a multipart post raises the limit, and none is read as JSON', async () => {
          const long = JSON.stringify({ site: 'Rue Mercière 8', notes: LONG_NOTES })
          await allTooLarge({
            'URL-encoded': {
              url: visitUrl,
              contentType: asForm,
              body: `site=Rue+Merciere+8&notes=${padding}`,
            },
            'multipart with no boundary': {
              url: visitUrl,
              contentType: 'multipart/form-data',
              body: long,
            },
          })
          await page.goto('/forms/visit-report')
          const address = new URL(visitUrl, page.url()).href
          expect(await postChunked(address, json, Buffer.from(long))).toBe(413)
          const short = { site: 'Montée du Gourguillon 2', notes: 'Gate locked.' }
          const relabelled = await sendRaw(request, {
            ...jsonPost(visitUrl, short),
            contentType: 'multipart/form-data; boundary=application/json',
          })
          expect(relabelled.status()).toBeGreaterThanOrEqual(400)
          expect(relabelled.status()).toBeLessThan(500)
          expect(await countOf(executeQuery, 'visits')).toBe(3)
          expect((await sendRaw(request, jsonPost(visitUrl, short))).status()).toBe(201)
          expect(await countOf(executeQuery, 'visits')).toBe(4)
        })

        await test.step('API-SECURITY-IP-CEILING-021: a sign-in body listing objects keyed by high numbers alone is refused before it is read', async () => {
          for (const [written, list] of Object.entries(SPARSE_LISTS)) {
            await expectTooLarge(await sendRaw(request, signInCarrying(list)), written)
          }
          const whole = signInCarrying(listOf('{"999":0}', 256 * KIB))
          await allTooLarge({ 'a list cut short': { ...whole, body: whole.body.slice(0, -2) } })
          for (const [written, list] of Object.entries(ORDINARY_LISTS)) {
            await expectReachedSignIn(await sendRaw(request, signInCarrying(list)), written)
          }
        })

        await test.step('API-SECURITY-IP-CEILING-028: the objects of one body may leave out 2,097,152 whole numbers and no more', async () => {
          const over = signInCarrying(rowsOf(2100, () => ({ 999: 0 })))
          await allTooLarge({ '2,100 objects keyed by 999': over })
          const under = signInCarrying(rowsOf(2099, () => ({ 999: 0 })))
          await expectReachedSignIn(await sendRaw(request, under), '2,099 objects keyed by 999')
          for (const [sent, list] of Object.entries(SYNCED_LISTS)) {
            await expectReachedSignIn(await sendRaw(request, signInCarrying(list)), sent)
          }
        })

        const apiKey =
          await test.step('API-SECURITY-IP-CEILING-022: every road that reads JSON refuses such a list, a file holding it is stored', async () => {
            await executeQuery('DELETE FROM visits')
            const report = (url: string, list: string) => ({
              url,
              contentType: json,
              body: `{"site":"Rue Mercière 8","readings":${list}}`,
            })
            const webhook = '/api/automations/partner-visits/webhook'
            const headers = { authorization: `Bearer ${PARTNER_VISITS_TOKEN}` }
            const publicRoads = (list: string) => ({
              'a public form': report(visitUrl, list),
              'a webhook': report(webhook, list),
              'a webhook sent as plain text': {
                ...report(webhook, list),
                contentType: 'text/plain',
              },
              'a function': { ...report('/fn/visits/announce', list), headers },
            })
            await allTooLarge(publicRoads(sparse))

            await createAuthenticatedAdmin()
            const signedIn = { contentType: json, headers: { cookie: await cookieOf(page) } }
            const visit = '{"fields":{"site":"Place Bellecour 3"}}'
            await allTooLarge({
              'a record': {
                ...signedIn,
                url: records,
                body: `${visit.slice(0, -1)},"readings":${sparse}}`,
              },
              'a batch': {
                ...signedIn,
                url: `${records}/batch`,
                body: `{"records":[${visit}],"readings":${sparse}}`,
              },
            })
            const { key } = await createApiKey({ name: 'office-assistant' })
            await expectMcpTooLarge(await listToolsWith(request, key, sparse))
            expect(await countOf(executeQuery, 'visits')).toBe(0)
            expect(await countRunsByName(executeQuery, 'partner-visits')).toBe(0)
            expect(await countRunsByName(executeQuery, 'announce-visit')).toBe(0)

            const ordinary = ORDINARY_LISTS['orders keyed by their number']!
            for (const [road, send] of Object.entries(publicRoads(ordinary))) {
              const taken = await sendRaw(request, send)
              expect(taken.status(), road).toBeGreaterThanOrEqual(200)
              expect(taken.status(), road).toBeLessThan(300)
            }
            expect(await countOf(executeQuery, 'visits')).toBe(1)
            expect((await listToolsWith(request, key, ordinary)).status()).toBe(200)
            expect(await storeSigned('readings/sparse.json', sparse)).toBe(200)
            return key
          })

        await test.step('API-SECURITY-IP-CEILING-019: a route that takes a file holds a JSON body to the API limit, a 2 MiB JSON file is stored', async () => {
          const readings = JSON.stringify({ readings: LONG_NOTES })
          const headers = { cookie: await cookieOf(page) }
          for (const url of [
            '/api/buckets/photos/files',
            '/api/buckets/system/files',
            '/api/admin/buckets/photos/files',
            '/api/account/avatar',
          ]) {
            await allTooLarge({ [url]: { url, contentType: json, body: readings, headers } })
          }
          const asFile = await request.post('/api/buckets/system/files', {
            multipart: {
              file: { name: 'readings-2026.json', mimeType: json, buffer: Buffer.from(readings) },
            },
          })
          expect(asFile.status()).toBe(201)
          expect(await storeSigned('readings/2026.json', readings)).toBe(200)
        })

        await test.step('API-SECURITY-IP-CEILING-020: the MCP endpoint and a short link refuse 2 MiB as well', async () => {
          const listTools = (notes: string) => listToolsWith(request, apiKey, JSON.stringify(notes))
          await expectMcpTooLarge(await listTools(LONG_NOTES))
          expect((await listTools(LONG_NOTES.slice(0, 512 * KIB))).status()).toBe(200)
          const password = `password=${SITE_PLANS_PASSWORD}`
          const prompt = { url: '/l/site-plans', contentType: asForm }
          const padded = await sendRaw(request, { ...prompt, body: `${password}&more=${padding}` })
          expect(padded.status()).toBe(413)
          expect((await sendRaw(request, { ...prompt, body: password })).status()).toBe(302)
        })

        await test.step('API-SECURITY-IP-CEILING-029: JSON written as text into a record field is held to the bound on every road that writes a record', async () => {
          await expectMeterRoadsBounded({ request, mcpClient }, apiKey, 'postgres')
        })

        const surveyor =
          await test.step('API-SECURITY-IP-CEILING-018: an import and the bulk form posts are held to the API limit, a 2 MiB photo accepted', async () => {
            await executeQuery('DELETE FROM visits')
            await createAuthenticatedUser({
              email: 'amel.haddad@fieldwork.example',
              name: 'Amel Haddad',
            })
            const headers = { cookie: await cookieOf(page) }
            const first = { site: 'Quai de Saône 14', notes: 'Scaffolding removed.' }
            const created = await request.post(records, { data: { fields: first } })
            expect(created.status()).toBe(201)
            const { id } = (await created.json()) as { readonly id: string | number }
            const change = (notes: string) => ({
              ...formPost(`${records}/bulk-update`, {
                _ids: JSON.stringify([String(id)]),
                _data: JSON.stringify({ notes }),
              }),
              headers,
            })
            const imported = (notes: string) => ({
              ...jsonPost(`${records}/import`, {
                strategy: 'create',
                records: [{ fields: { site: 'Rue Mercière 8', notes } }],
              }),
              headers,
            })
            const ids = new URLSearchParams({ _ids: JSON.stringify([String(id)]) }).toString()
            await allTooLarge({
              'an import': imported(LONG_NOTES),
              'a bulk update': change(LONG_NOTES),
              'a bulk delete': {
                url: `${records}/bulk-delete`,
                contentType: asForm,
                body: `${ids}&padding=${padding}`,
                headers,
              },
              'a delete': {
                url: `${records}/${id}/delete`,
                contentType: asForm,
                body: `padding=${padding}`,
                headers,
              },
            })
            const kept = await executeQuery('SELECT site, notes FROM visits')
            expect(kept.rows).toEqual([first])
            expect((await sendRaw(request, change('Site clean.'))).status()).toBeLessThan(400)
            expect((await sendRaw(request, imported('Paint sample.'))).status()).toBe(200)
            const withPhoto = await request.post(`${records}/${id}/update`, {
              multipart: { notes: 'Photo added.', photo },
              maxRedirects: 0,
            })
            expect(withPhoto.status()).toBeLessThan(400)
            const after = await executeQuery('SELECT notes FROM visits ORDER BY id')
            expect(after.rows).toEqual([{ notes: 'Photo added.' }, { notes: 'Paint sample.' }])
            return { id, headers }
          })

        await test.step('API-SECURITY-IP-CEILING-027: a comment labelled multipart is refused when it holds no field, however its label is written', async () => {
          const created = await request.post(METERS, {
            data: { fields: { meter: 'Quai de Saône 14' } },
          })
          const { id } = (await created.json()) as { readonly id: string | number }
          const comments = `${METERS}/${id}/comments`
          const comment = (contentType: string) =>
            sendRaw(request, {
              ...jsonPost(comments, { content: 'Gate locked, key at the bakery.' }),
              contentType,
              headers: surveyor.headers,
            })
          for (const [written, label] of Object.entries(MULTIPART_LABELS)) {
            expect((await comment(label)).status(), written).toBe(400)
          }
          expect((await comment(json)).status()).toBe(201)
          const listed = (await (await request.get(comments)).json()) as {
            readonly comments: readonly { readonly content: string }[]
          }
          expect(listed.comments.map(({ content }) => content)).toEqual([
            'Gate locked, key at the bakery.',
          ])
        })

        await test.step('API-SECURITY-IP-CEILING-023: JSON inside a form post or a live message is held to the same bound', async () => {
          await allTooLarge({
            'a bulk form post': {
              ...formPost(`${records}/bulk-update`, {
                _ids: JSON.stringify([String(surveyor.id)]),
                _data: `{"notes":"Site clean.","readings":${sparse}}`,
              }),
              headers: surveyor.headers,
            },
          })
          const kept = await executeQuery('SELECT notes FROM visits ORDER BY id')
          expect(kept.rows).toEqual([{ notes: 'Photo added.' }, { notes: 'Paint sample.' }])
          await page.goto('/forms/visit-report')
          const heard = await pingsHeard(page, `{"type":"ping","seen":${sparse}}`)
          expect(heard).toEqual({ pongs: 1, closedWith: 1009 })
        })
      }

      // ── The field office: the addresses that read a token, and those beside them ──
      {
        await test.step('API-SECURITY-IP-CEILING-024: an address that reads a token or a passkey answer refuses one over 64 KiB', async () => {
          // Reboot: passkeys, a Microsoft sign-in and invite links
          await startServerWithSchema(FIELD_OFFICE_APP, {
            env: SOCIAL_SIGN_IN_ENV,
            freshDatabase: true,
          })
          const ordinary = identityToken(200)
          const long = identityToken(2000)
          for (const { road, send, answers } of SIGNED_VALUE_ROADS) {
            await expectTooLarge(await sendRaw(request, send(long)), road)
            expect((await sendRaw(request, send(ordinary))).status(), road).toBe(answers)
          }
          for (const { road, url, answers } of PASSKEY_ROADS) {
            const answerOf = (note: string) => jsonPost(url, { response: passkeyAnswer(note) })
            await expectTooLarge(await sendRaw(request, answerOf('n'.repeat(75 * KIB))), road)
            expect((await sendRaw(request, answerOf(''))).status(), road).toBe(answers)
          }
          await page.goto('/')
          const { url, contentType, body } = SIGNED_VALUE_ROADS[0].send(long)
          const signInUrl = new URL(url, page.url()).href
          expect(await postChunked(signInUrl, contentType, Buffer.from(body))).toBe(413)
          const bare = SIGNED_VALUE_ROADS[0].send(ordinary)
          const padded = (bytes: number) => ({ ...bare, body: bare.body.padEnd(bytes, ' ') })
          expect((await sendRaw(request, padded(SIGNED_VALUE_LIMIT))).status()).toBe(401)
          await expectTooLarge(await sendRaw(request, padded(SIGNED_VALUE_LIMIT + 1)), 'one more')
          const signIn = await sendRaw(request, {
            url: '/api/auth/sign-in/email',
            contentType: 'application/json',
            body: signInBody(100 * KIB),
          })
          expect(signIn.status()).toBeLessThan(500)
          expect(signIn.status()).not.toBe(413)
        })

        await test.step('API-SECURITY-IP-CEILING-026: the answer to a connection request is held to 64 KiB, an ordinary one gets the answer of the address', async () => {
          const long = connectionAnswer(4000)
          await expectTooLarge(await sendRaw(request, jsonPost(CONSENT_URL, long)), 'as JSON')
          const { accept, ...texts } = long
          const asForm = formPost(CONSENT_URL, { ...texts, accept: String(accept) })
          await expectTooLarge(await sendRaw(request, asForm), 'as a form post')
          const ordinary = await sendRaw(request, jsonPost(CONSENT_URL, connectionAnswer(40)))
          expect(ordinary.status()).toBe(400)
          expect(((await ordinary.json()) as { readonly error?: unknown }).error).toBe(
            'invalid_signature'
          )
        })

        await test.step('API-SECURITY-IP-CEILING-025: the page of an invite link and the authorization endpoints refuse a body over the API limit', async () => {
          await createAuthenticatedAdmin()
          const made = await request.post('/api/auth/invite-links', { data: { role: 'member' } })
          expect(made.status()).toBe(201)
          const invitePage = new URL(((await made.json()) as { readonly url: string }).url).pathname
          const asked = { email: 'lucie.morel@fieldwork.example' }
          const long = { ...asked, note: LONG_NOTES }
          for (const send of [formPost(invitePage, long), jsonPost(invitePage, long)]) {
            expect((await sendRaw(request, send)).status(), send.contentType).toBe(413)
          }
          for (const [endpoint, fields] of Object.entries({
            consent: { accept: true },
            continue: { selected: true },
            register: { redirect_uris: ['http://localhost:33418/callback'] },
          })) {
            const send = jsonPost(`/api/auth/oauth2/${endpoint}`, { ...fields, note: LONG_NOTES })
            await expectTooLarge(await sendRaw(request, send), endpoint)
          }
          expect((await sendRaw(request, jsonPost(invitePage, asked))).status()).toBe(202)
        })
      }

      // ── The surveying office on SQLite ──
      {
        await test.step('API-SECURITY-IP-CEILING-030: on SQLite a record already holding such a text stays readable, that field as the text stored', async () => {
          // Reboot: the other database
          await startServerWithSchema(FIELD_VISITS_APP, {
            env: { MCP_ENABLED: 'true' },
            databaseEngine: 'sqlite',
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const over = rowsOf(2100, () => ({ 999: 0 }))
          await executeQuery(
            `INSERT INTO meters (meter, readings) VALUES ('Quai de Saône 14', '${over}'), ('Rue Mercière 8', '[{"12":4}]')`
          )
          const listed = (await (await request.get(`${METERS}?sort=id:asc`)).json()) as {
            readonly records: readonly {
              readonly id: string | number
              readonly fields: Readonly<Record<string, unknown>>
            }[]
          }
          expect(listed.records.map(({ fields }) => [fields['meter'], fields['readings']])).toEqual(
            [
              ['Quai de Saône 14', over],
              ['Rue Mercière 8', [{ 12: 4 }]],
            ]
          )
          const url = `${METERS}/${listed.records[0]?.id}`
          const read = (await (await request.get(url)).json()) as {
            readonly fields: Readonly<Record<string, unknown>>
          }
          expect([read.fields['meter'], read.fields['readings']]).toEqual([
            'Quai de Saône 14',
            over,
          ])
          const renamed = await request.patch(url, { data: { fields: { meter: 'Quai 14' } } })
          expect(renamed.status()).toBe(200)
        })

        await test.step('API-SECURITY-IP-CEILING-029: the same roads refuse the same text on SQLite', async () => {
          await executeQuery('DELETE FROM meters')
          const { key } = await createApiKey({ name: 'office-assistant' })
          await expectMeterRoadsBounded({ request, mcpClient }, key, 'sqlite')
        })

        await test.step('API-SECURITY-IP-CEILING-037: signed out, a signed address nobody signed answers the same for a bucket the app has and one it does not have', async () => {
          const signed = await request.post('/api/buckets/system/sign', {
            data: { path: 'quay.png', operation: 'upload' },
          })
          expect(signed.status()).toBe(200)
          const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
          await signOut()
          const existing = await signedAddressAnswers(request, 'photos', signedUrl)
          expect(await signedAddressAnswers(request, 'blueprints', signedUrl)).toEqual(existing)
          for (const { road, status } of existing) {
            expect(status, road).toBeGreaterThanOrEqual(400)
            expect(status, road).toBeLessThan(404)
          }
          const stored = await sendRaw(request, {
            method: 'PUT',
            url: signedUrl,
            contentType: 'image/png',
            body: PNG_SIGNATURE,
          })
          expect(stored.status()).toBe(200)
        })

        // Still signed out, as the step before left it.
        await test.step('API-SECURITY-IP-CEILING-034: signed out, a bucket the app has and one it does not have answer the same', async () => {
          const existing = await bucketAnswers(request, 'photos')
          expect(await bucketAnswers(request, 'blueprints')).toEqual(existing)
          expect(existing[0]?.[0]).toBe(401)
        })
      }

      // ── The office that collects the pictures of its sites ──
      {
        const submissions = '/api/forms/site-pictures/submissions'

        const origin =
          await test.step('API-SECURITY-IP-CEILING-032: a refused submission or edit leaves none of its files, a kept one keeps them', async () => {
            // Reboot: another app
            const { url: address } = await startServerWithSchema(SITE_ALBUM_APP, {
              freshDatabase: true,
            })
            const first = [textPart('reference', 'QS-14'), picturePart('cover')]
            expect((await sendRaw(request, partsPost(submissions, first))).status()).toBe(201)
            const second = await sendRaw(
              request,
              partsPost(submissions, [textPart('reference', 'RM-08')])
            )
            expect(second.status()).toBe(201)
            const { editUrl } = (await second.json()) as { readonly editUrl: string }
            const edit = `${submissions}/edit/${editUrl.split('/').at(-1)}`
            const photos = picturesOf('photos', 3)
            for (const [url, parts] of [
              [submissions, photos],
              [submissions, [textPart('reference', 'QS-14'), ...photos]],
              [edit, [textPart('reference', 'QS-14'), ...photos]],
            ] as const) {
              const refused = await sendRaw(request, partsPost(url, parts))
              expect(refused.status(), url).toBeGreaterThanOrEqual(400)
              expect(refused.status(), url).toBeLessThan(500)
              await expect.poll(() => countStoredFiles(executeQuery), { message: url }).toBe(1)
            }
            const own = [textPart('reference', 'PB-21'), ...photos]
            expect((await sendRaw(request, partsPost(submissions, own))).status()).toBe(201)
            expect(await countStoredFiles(executeQuery)).toBe(4)
            return address
          })

        const member =
          await test.step('API-SECURITY-IP-CEILING-031: a file past what its field takes, or under an undeclared name, is refused as it starts to arrive', async () => {
            const sites = await countOf(executeQuery, 'sites')
            const full = await sendRaw(
              request,
              partsPost(submissions, [
                textPart('reference', 'CX-03'),
                picturePart('cover'),
                ...picturesOf('photos', 3),
                ...picturesOf('plans', 100),
              ])
            )
            expect(full.status()).toBe(201)
            const { editUrl } = (await full.json()) as { readonly editUrl: string }
            const stored = await countStoredFiles(executeQuery)
            expect(stored).toBe(108)
            const reference = textPart('reference', 'VS-11')
            const twoCovers = [reference, picturePart('cover'), picturePart('cover')]
            for (const { sent, says } of [
              { sent: twoCovers, says: 'cover takes one file' },
              {
                sent: [reference, ...picturesOf('photos', 4)],
                says: 'photos takes at most 3 files',
              },
              {
                sent: [reference, ...picturesOf('plans', 101)],
                says: 'plans takes at most 100 files',
              },
            ]) {
              const answered = await answerBeforeTheEnd(`${origin}${submissions}`, sent)
              expect(answered?.status, says).toBe(400)
              expect(answered?.body).toContain(says)
            }
            const stray = await answerBeforeTheEnd(`${origin}${submissions}`, [
              reference,
              picturePart('brochure[0]'),
            ])
            expect(stray?.status).toBe(400)
            expect(stray?.body).not.toContain('brochure')
            await createAuthenticatedUser({
              email: 'amel.haddad@fieldwork.example',
              name: 'Amel Haddad',
            })
            const cookie = await cookieOf(page)
            for (const [road, address, options] of [
              ['an edit', `${submissions}/edit/${editUrl.split('/').at(-1)}`, {}],
              ['a draft', '/api/forms/site-pictures/drafts', {}],
              ['an autosave', '/api/forms/crew-pictures/autosave', { method: 'PUT', cookie }],
            ] as const) {
              const answered = await answerBeforeTheEnd(`${origin}${address}`, twoCovers, options)
              expect(answered?.status, road).toBe(400)
              expect(answered?.body, road).toContain('cover takes one file')
            }
            expect(await countOf(executeQuery, 'sites')).toBe(sites + 1)
            expect(await countStoredFiles(executeQuery)).toBe(stored)
            return { cookie, edit: `${submissions}/edit/${editUrl.split('/').at(-1)}` }
          })

        await test.step('API-SECURITY-IP-CEILING-036: the stored files an answer names count as the files it is sent, on a submission and on an edit', async () => {
          for (const { field, count, takes } of [
            { field: 'cover', count: 2, takes: 'takes one file' },
            { field: 'photos', count: 4, takes: 'takes at most 3 files' },
            { field: 'plans', count: 101, takes: 'takes at most 100 files' },
          ]) {
            const names = fileNames(count)
            for (const post of [
              jsonPost(submissions, { reference: 'VS-11', [field]: names }),
              partsPost(submissions, [
                textPart('reference', 'VS-11'),
                ...names.map((name) => textPart(field, name)),
              ]),
            ]) {
              const answered = await sendRaw(request, post)
              expect(answered.status(), `${field}, ${post.contentType}`).toBe(400)
              expect(await answered.text()).toContain(`${field} ${takes}`)
            }
          }
          const within = { reference: 'VS-11', photos: fileNames(3) }
          const unknown = await sendRaw(request, jsonPost(submissions, within))
          expect(unknown.status()).toBe(400)
          expect(await unknown.text()).not.toContain('takes at most')
          const photos = await photosHeldBy(executeQuery, 'CX-03')
          expect(photos).toHaveLength(3)
          const editWith = (names: readonly unknown[]) =>
            sendRaw(request, jsonPost(member.edit, { reference: 'CX-03', photos: names }))
          expect((await editWith(photos)).status()).toBe(200)
          const fourth = await editWith([...photos, ...fileNames(1)])
          expect(fourth.status()).toBe(400)
          expect(await fourth.text()).toContain('photos takes at most 3 files')
          expect(await photosHeldBy(executeQuery, 'CX-03')).toEqual(photos)
        })

        await test.step('API-SECURITY-IP-CEILING-038: a file past the size of its field or of its bucket is refused as it arrives, under the name of the field or an indexed one', async () => {
          const stored = await countStoredFiles(executeQuery)
          const reference = textPart('reference', 'TR-06')
          const email = textPart('email', 'nora.vidal@quays.example')
          const drafts = '/api/forms/site-pictures/drafts'
          for (const [address, sent, options] of [
            [submissions, reference, {}],
            [member.edit, reference, {}],
            [drafts, email, {}],
            [
              '/api/forms/crew-pictures/autosave',
              reference,
              { method: 'PUT', cookie: member.cookie },
            ],
          ] as const) {
            for (const [field, name] of [
              ['photos', 'photos'],
              ['photos', 'photos[0]'],
              ['plans', 'plans'],
              ['plans', 'plans[0]'],
            ] as const) {
              const parts = [sent, picturePart(name, pictureOf(KIB * KIB))]
              const answered = await answerBeforeTheEnd(`${origin}${address}`, parts, options)
              expect(answered?.status, `${address}, ${name}`).toBe(413)
              expect(answered?.body, `${address}, ${name}`).toContain(field)
              expect(answered?.body, `${address}, ${name}`).not.toContain(`${field}[0]`)
            }
          }
          expect(await countStoredFiles(executeQuery)).toBe(stored)
          const allowed = [
            picturePart('photos[0]', pictureOf(65_536)),
            picturePart('plans[0]', pictureOf(32_768)),
          ]
          const drafted = await sendRaw(request, partsPost(drafts, [email, ...allowed]))
          expect(drafted.status()).toBe(201)
          const within = await sendRaw(request, partsPost(submissions, [reference, ...allowed]))
          expect(within.status()).toBe(201)
          expect(await countStoredFiles(executeQuery)).toBe(stored + 2)
        })

        await test.step('API-SECURITY-IP-CEILING-035: a profile picture over its limit is refused while it arrives, one within it is stored', async () => {
          const picture = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(6 * KIB * KIB, 0x2a)])
          const answered = await answerBeforeTheEnd(
            `${origin}/api/account/avatar`,
            [picturePart('file', picture)],
            { cookie: member.cookie }
          )
          expect(answered?.status).toBe(413)
          expect(answered?.body).toContain('PAYLOAD_TOO_LARGE')
          const small = await page.request.post('/api/account/avatar', {
            multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: SMALL_PICTURE } },
          })
          expect(small.status()).toBe(201)
        })
      }

      // ── The surveying office that keeps its ledgers to its administrators ──
      {
        await test.step('API-SECURITY-IP-CEILING-039: a bucket somebody may not use answers as one the app does not have, at every address, signed in or not', async () => {
          // Reboot: another app
          await startServerWithSchema(LEDGER_OFFICE_APP, { freshDatabase: true })
          await createAuthenticatedMember()
          const missing = await everyBucketAnswer(request, 'blueprints')
          expect(await everyBucketAnswer(request, 'ledgers')).toEqual(missing)
          for (const [asked, { status }] of Object.entries(missing)) {
            expect(status, asked).toBe(404)
          }
          const photos = await everyBucketAnswer(request, 'photos')
          for (const asked of ['to sign an address', 'to sign several addresses']) {
            expect(photos[asked], asked).toEqual(missing[asked])
          }
          expect(photos['to store a file']?.status).toBe(201)
          const leaflets = await everyBucketAnswer(request, 'leaflets')
          for (const bucket of [photos, leaflets]) {
            expect(bucket['to read a file']?.body).toContain('File not found')
          }
          await signOut()
          const missingToAnyone = await everyBucketAnswer(request, 'blueprints')
          expect(await everyBucketAnswer(request, 'ledgers')).toEqual(missingToAnyone)
          expect(await everyBucketAnswer(request, 'photos')).toEqual(missingToAnyone)
          const leaflet = (await everyBucketAnswer(request, 'leaflets'))['to read a file']
          expect(leaflet?.body).toContain('File not found')
        })
      }

      // ── The accounts office whose invoices AI reads, on both databases ──
      {
        await test.step('API-SECURITY-IP-CEILING-033: a text typed into a field AI fills is held to the bound of any JSON a record keeps, on both databases', async () => {
          for (const databaseEngine of ['postgres', 'sqlite'] as const) {
            // Reboot: another app, then the other database
            await startServerWithSchema(INVOICE_DESK_APP, { databaseEngine, freshDatabase: true })
            await createAuthenticatedAdmin()
            const invoices = '/api/tables/invoices/records'
            const typed = await request.post(invoices, {
              data: {
                fields: {
                  raw_text: 'Invoice 2026-118, timber for the north quay',
                  details: { total: 1840 },
                  labels: ['works'],
                  tone: { label: 'neutral', score: 0.1 },
                },
              },
            })
            expect(typed.status(), databaseEngine).toBe(201)
            const { id } = (await typed.json()) as { readonly id: string | number }
            const kept = async (): Promise<unknown> =>
              ((await (await request.get(invoices)).json()) as { readonly records: unknown })
                .records
            const before = await kept()
            const over = rowsOf(2100, () => ({ 999: 0 }))
            for (const field of ['details', 'labels', 'tone']) {
              const sent = { data: { fields: { [field]: over } } }
              const created = await request.post(invoices, sent)
              await expectFieldRefused(created, field, `${databaseEngine}: a create of ${field}`)
              const updated = await request.patch(`${invoices}/${id}`, sent)
              await expectFieldRefused(updated, field, `${databaseEngine}: an update of ${field}`)
            }
            expect(await kept(), databaseEngine).toEqual(before)
          }
        })
      }
    }
  )
})
