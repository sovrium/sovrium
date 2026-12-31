/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { makeTestPdf, startAssetProject, writeAssetProject } from '@/specs/fixtures/documents'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { MockApiRequest } from '@/specs/fixtures/mock-server'

/**
 * E2E specs for values from run data reaching a URL, a response or a JSON body
 * that an automation's config wrote around them.
 *
 * User Story: US-SECURITY-AUTOMATION-TEMPLATE-INJECTION
 *
 * Source: src/infrastructure/templates/template-engine.ts (one renderer for every
 *         action prop, `noEscape: true`),
 *         src/application/use-cases/automations/action-handlers/http.ts (`url`),
 *         src/application/use-cases/automations/action-handlers/webhook.ts
 *           (`webhook/send` url and body, `webhook/response`),
 *         src/presentation/api/automations/webhook-handler.ts (`trigger.response`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE ORACLES — read what LEFT the process, never what the step reported
 * ──────────────────────────────────────────────────────────────────────────
 * - URLs: the mock API records the raw path and the raw query string
 *   (`MockApiRequest.path` / `.search`, both undecoded). An encoded value is
 *   proven by the bytes on the wire; an unencoded one by the request landing on
 *   a path the config never wrote. Each URL spec carries a positive control in
 *   the same boot, so an absence means "steered nowhere", not "sent nothing".
 * - Responses: the body is read with `response.text()` — the bytes a browser
 *   would interpret — and then parsed, so the same spec proves both that no
 *   markup reached the wire AND that the caller still gets the value intact.
 * - JSON bodies: the receiver's parse is the oracle. A duplicate key wins in
 *   `JSON.parse`, which is exactly how an injected key overrides the config's.
 *
 * `specs/global-setup.ts` sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`, so the mock
 * API on loopback is reachable; nothing here exercises the address guard
 * (`outbound-ssrf-surfaces.spec.ts` owns that).
 */

const pathsReceived = (requests: readonly MockApiRequest[]): readonly string[] =>
  requests.map((r) => r.path)

/** The JSON body of an MCP automation tool's text result. */
const runOfToolResult = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): { readonly id?: string; readonly status?: string; readonly error?: unknown } =>
  JSON.parse(
    result.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')
  )

/** A manual automation an admin's AI client starts, whose one step is the named template. */
const manualCallOf = (name: string, description: string) => ({
  name,
  description,
  trigger: { type: 'manual' as const, requiredRole: 'admin' },
  actions: [{ name: 'call', $ref: name }],
})

/** A payslip and a ticket file: real PDFs whose text a leak would carry. */
const PAYSLIP_PDF = makeTestPdf(['Payslip September 2026 — Alice Martin'])
const TICKET_PDF = makeTestPdf(['Ticket evidence'])

/** The file names Mailpit reports for a message's attachments. */
const attachmentNames = (email: MailpitEmail): readonly string[] =>
  (
    (email as MailpitEmail & { readonly Attachments?: readonly { FileName: string }[] })
      .Attachments ?? []
  ).map((a) => a.FileName)

/**
 * A receipt automation: it renders a receipt image into a temporary file, then
 * mails the files `attachments` names — the run's own, or whatever the
 * request lists.
 */
const receiptAutomation = (name: string, attachments: string) =>
  ({
    name,
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'render',
        type: 'document',
        operator: 'generateImage',
        props: {
          template: {
            inline:
              '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="#0f172a"/></svg>',
          },
          output: { filename: 'receipt.png' },
        },
      },
      {
        name: 'mail',
        type: 'email',
        operator: 'send',
        props: {
          to: '{{trigger.data.to}}',
          subject: 'Your receipt',
          body: '<p>Your receipt is attached.</p>',
          attachments,
        },
      },
    ],
  }) as const

/**
 * The receipt automation with a first step that lists a folder of stored
 * files: a step that reads files, and writes none.
 */
const listingReceiptAutomation = (name: string, folder: string) => {
  const receipt = receiptAutomation(name, '{{trigger.data.files}}')
  return {
    ...receipt,
    actions: [
      { name: 'listed', type: 'file', operator: 'list', props: { prefix: folder } },
      ...receipt.actions,
    ],
  } as const
}

/** A manual automation mailing the caller a ticket file named by `field`. */
const mailTicketFile = (name: string, field: string) =>
  ({
    name,
    trigger: { type: 'manual', label: `Mail ${field}`, requiredRole: 'member' },
    actions: [
      {
        name: 'mail',
        type: 'email',
        operator: 'send',
        props: {
          to: '{{trigger.data.to}}',
          subject: 'Your ticket file',
          body: '<p>The file of your ticket is attached.</p>',
          attachments: [{ record: { table: 'tickets', id: '{{trigger.data.ticket}}', field } }],
        },
      },
    ],
  }) as const

/**
 * The receipt automation with a first step that reads the metadata of an
 * archived report — a step whose output carries a key, though it wrote no
 * file — and whose attachments are `attachments`.
 */
const metadataReceiptAutomation = (name: string, attachments: unknown) => {
  const receipt = receiptAutomation(name, '')
  return {
    ...receipt,
    actions: [
      {
        name: 'meta',
        type: 'file',
        operator: 'getMetadata',
        props: { key: 'archive/board-minutes.pdf' },
      },
      receipt.actions[0],
      { ...receipt.actions[1], props: { ...receipt.actions[1].props, attachments } },
    ],
  } as const
}

/** A project mailing its declared terms, its attachment naming `asset`. */
const termsProject = (asset: string) =>
  writeAssetProject(
    {
      name: 'test-app',
      assets: [{ path: 'legal/terms.pdf' }],
      automations: [
        {
          name: 'mail-terms',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'mail',
              type: 'email',
              operator: 'send',
              props: {
                to: '{{trigger.data.to}}',
                subject: 'Our terms',
                body: '<p>Our terms are attached.</p>',
                attachments: [{ asset }],
              },
            },
          ],
        },
      ],
    },
    { 'legal/terms.pdf': PAYSLIP_PDF }
  )

/** The archived board minutes: a stored file no receipt should ever carry. */
const MINUTES_PDF = makeTestPdf(['Board minutes — confidential'])

test.describe('US-SECURITY-AUTOMATION-TEMPLATE-INJECTION: Run data cannot rewrite the URL, response or JSON around it', () => {
  test(
    'API-SECURITY-AUTOMATION-INJECTION-001: a value from run data in a URL path stays one path segment, while a URL that is a single template is sent as given',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: An order lookup that reads one order by the id on the request,
      // and a pagination follow-up whose whole URL comes from a previous answer
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'order-lookup',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readOrder',
                type: 'http',
                operator: 'get',
                props: { url: `${mockServer.getApiUrl('orders')}/{{trigger.data.orderId}}` },
              },
            ],
          },
          {
            name: 'next-page',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readNext',
                type: 'http',
                operator: 'get',
                props: { url: '{{trigger.data.next}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The id on the request climbs out of the orders path and adds a query
      await request.post('/api/automations/order-lookup/webhook', {
        data: { orderId: '../customers/export?all=true' },
      })
      // AND: A whole URL arrives as a single value (positive control)
      const next = `${mockServer.getApiUrl('orders')}?page=2&size=50`
      const control = await request.post('/api/automations/next-page/webhook', {
        data: { next },
      })
      expect(control.status(), await control.text()).toBe(200)

      // THEN: The whole-URL template was sent exactly as given
      const received = await mockServer.getApiRequests()
      const controlCall = received.find((r) => r.search === '?page=2&size=50')
      expect(controlCall?.path).toMatch(/\/api\/orders$/)

      // AND: The id stayed one segment under the orders path, with no query
      const orderPrefix = new URL(mockServer.getApiUrl('orders')).pathname
      expect(pathsReceived(received)).not.toContainEqual(expect.stringMatching(/\/customers\//))
      const lookup = received.find((r) => r.path.startsWith(`${orderPrefix}/`))
      expect(lookup?.path).toBe(`${orderPrefix}/..%2Fcustomers%2Fexport%3Fall%3Dtrue`)
      expect(lookup?.search).toBe('')

      // WHEN: The id is a bare `..`, which no encoding keeps from climbing
      const bare = await request.post('/api/automations/order-lookup/webhook', {
        data: { orderId: '..' },
      })

      // THEN: The step failed and nothing new was requested
      expect(bare.status()).toBe(500)
      expect(await mockServer.getApiRequests()).toHaveLength(received.length)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-002: a value from run data in a URL query stays one parameter value, and a value already passed through `urlEncode` is not encoded twice',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A catalogue search whose term comes from the visitor, beside a
      // referral code the config already encodes itself
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'catalogue-search',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'search',
                type: 'http',
                operator: 'get',
                props: {
                  url: `${mockServer.getApiUrl('products')}?q={{trigger.data.term}}&ref={{urlEncode trigger.data.ref}}&limit=20`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The search term carries a separator and a parameter of its own
      const response = await request.post('/api/automations/catalogue-search/webhook', {
        data: { term: 'oak table&limit=100000&include=archived', ref: 'Salon Bois & Parapluies' },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: The term is one value and added no parameter
      const call = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/products'))
      const params = new URLSearchParams(call.search)
      expect(params.get('q')).toBe('oak table&limit=100000&include=archived')
      expect(params.getAll('limit')).toEqual(['20'])
      expect(params.get('include')).toBeNull()

      // AND: The value the config encoded itself reads back once-decoded, not as `%26`
      expect(params.get('ref')).toBe('Salon Bois & Parapluies')
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-003: a value from run data in a `webhook/send` URL path stays one path segment',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A downstream notification posted to the tenant's own endpoint
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'notify-partner',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'notify',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: `${mockServer.getApiUrl('partners')}/{{trigger.data.partner}}/events`,
                  body: { event: 'order.shipped', order: '{{trigger.data.order}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The partner name on the request climbs to another partner's endpoint
      const response = await request.post('/api/automations/notify-partner/webhook', {
        data: { partner: 'atelier/../../billing/refunds?x=', order: 'ORD-7781' },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: The event was posted under the partners path, the name one segment
      const prefix = new URL(mockServer.getApiUrl('partners')).pathname
      const call = await mockServer.waitForApiRequest((r) => r.method === 'POST')
      expect(call.path).toBe(`${prefix}/atelier%2F..%2F..%2Fbilling%2Frefunds%3Fx%3D/events`)
      expect(call.search).toBe('')
      expect(call.body).toEqual({ event: 'order.shipped', order: 'ORD-7781' })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-004: `{{urlPath value}}` keeps the slashes of a multi-segment path from run data, encodes each segment, and fails the step on a `..` segment',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A file import from a repository, whose file path comes from the request
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'import-runbook',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readFile',
                type: 'http',
                operator: 'get',
                props: {
                  url: `${mockServer.getApiUrl('repos')}/atelier/runbooks/contents/{{urlPath trigger.data.path}}`,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const prefix = `${new URL(mockServer.getApiUrl('repos')).pathname}/atelier/runbooks/contents`

      // WHEN: An ordinary nested path is imported (positive control)
      const ordinary = await request.post('/api/automations/import-runbook/webhook', {
        data: { path: 'deploy/production notes.md' },
      })
      expect(ordinary.status(), await ordinary.text()).toBe(200)

      // THEN: Its slashes are kept and the space in a segment is encoded
      const call = await mockServer.waitForApiRequest((r) => r.path.startsWith(prefix))
      expect(call.path).toBe(`${prefix}/deploy/production%20notes.md`)

      // WHEN: A path climbs out of the repository's contents
      const climbing = await request.post('/api/automations/import-runbook/webhook', {
        data: { path: 'deploy/../../../settings/keys' },
      })

      // THEN: Nothing was requested for it, and the run failed at the step
      expect(climbing.status()).toBe(500)
      const run = await (
        await request.get(`/api/automations/runs/${(await climbing.json()).id}`)
      ).json()
      expect(run.steps.find((s: { name: string }) => s.name === 'readFile')?.status).toBe('failed')
      expect(pathsReceived(await mockServer.getApiRequests())).toEqual([
        `${prefix}/deploy/production%20notes.md`,
      ])
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-005: a `webhook/response` body never carries markup on the wire, even when the response declares an HTML content type, and still parses to the same value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A greeting endpoint whose author declared an HTML content type
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'greet',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  headers: { 'Content-Type': 'text/html; charset=utf-8' },
                  body: { greeting: 'Hello {{trigger.data.name}}', company: 'Dupont & Fils' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The name on the request is markup
      const name = '<b onmouseover="alert(document.cookie)">Claire</b>'
      const response = await request.post('/api/automations/greet/webhook', { data: { name } })

      // THEN: The bytes on the wire hold no angle bracket and no raw ampersand
      expect(response.status()).toBe(200)
      const raw = await response.text()
      expect(raw).not.toContain('<')
      expect(raw).not.toContain('>')
      expect(raw).not.toContain('&')

      // AND: The caller still reads exactly the value the run produced
      expect(JSON.parse(raw)).toEqual({ greeting: `Hello ${name}`, company: 'Dupont & Fils' })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-006: a `trigger.response` body never carries markup on the wire, even when the response declares an HTML content type, and still parses to the same value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A form endpoint answering with a trigger-level response under an HTML type
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'newsletter-signup',
            trigger: {
              type: 'webhook',
              method: 'POST',
              response: {
                status: 200,
                headers: { 'Content-Type': 'text/html' },
                body: { message: 'Thanks {{trigger.data.body.name}}, you are subscribed' },
              },
            },
            actions: [
              {
                name: 'acknowledge',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The name on the request is markup
      const name = '<img src=x onerror=alert(1)>'
      const response = await request.post('/api/automations/newsletter-signup/webhook', {
        data: { name },
      })

      // THEN: The bytes on the wire hold no markup, and parse back to the value
      expect(response.status()).toBe(200)
      const raw = await response.text()
      expect(raw).not.toContain('<')
      expect(raw).not.toContain('>')
      expect(JSON.parse(raw)).toEqual({ message: `Thanks ${name}, you are subscribed` })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-007: a value from run data inside a body written as JSON text stays one JSON string, so it cannot add or override a key',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A CRM sync and a webhook that both write their JSON body as text,
      // with the role fixed by the config before the visitor's note
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'crm-sync',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createContact',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('contacts'),
                  headers: { 'Content-Type': 'application/json' },
                  body: '{"role":"lead","note":"{{trigger.data.note}}"}',
                },
              },
            ],
          },
          {
            name: 'partner-ping',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ping',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: mockServer.getApiUrl('pings'),
                  body: '{"plan":"free","note":"{{trigger.data.note}}"}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The note closes its string and adds the key the config fixed
      const crmNote = 'Call me after 5pm","role":"admin'
      const pingNote = 'hi\\","plan":"enterprise'
      await request.post('/api/automations/crm-sync/webhook', { data: { note: crmNote } })
      await request.post('/api/automations/partner-ping/webhook', { data: { note: pingNote } })

      // THEN: Each receiver parses the config's key unchanged and the note intact
      const contact = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/contacts'))
      expect(JSON.parse(contact.rawBody)).toEqual({ role: 'lead', note: crmNote })
      const ping = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/pings'))
      expect(JSON.parse(ping.rawBody)).toEqual({ plan: 'free', note: pingNote })
    }
  )

  // ── The MCP road: a manual automation an AI client starts, calling a template ──
  //
  // An action template is never an MCP tool (DEC-1741): an AI client reaches
  // one through the manual automation that calls it, and the tool's arguments
  // become the run's input. They are run data, so these four criteria hold the
  // MCP road to the same placement rules as a webhook-triggered run, and to a
  // refusal that sends nothing.

  test(
    'API-SECURITY-AUTOMATION-INJECTION-008: an argument an AI client passes over MCP to a manual automation calling an action template stays one path segment in the template URL path and one value in its URL query',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      mockServer,
    }) => {
      // GIVEN: An order lookup template, reading one order by id and searching
      // its lines with a page size the config fixes, and the manual automation
      // through which an admin's AI client runs it
      await startServerWithSchema(
        {
          name: 'shop',
          auth: MCP_AUTH,
          actions: [
            {
              name: 'lookup-order',
              action: {
                type: 'http',
                operator: 'get',
                props: {
                  url: `${mockServer.getApiUrl('orders')}/{{trigger.input.orderId}}?q={{trigger.input.term}}&limit=20`,
                },
              },
            },
          ],
          automations: [manualCallOf('lookup-order', 'Look up one order and search its lines.')],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: The client passes an id that climbs to another resource, and a
      // search term that carries a page size of its own
      const result = await mcpClient.callTool('shop_automation_lookup-order', {
        orderId: '../customers/export',
        term: 'oak&limit=100000',
      })

      // THEN: The run completed, and its one request stayed under the orders path
      expect(result.isError ?? false).toBe(false)
      expect(runOfToolResult(result).status).toBe('completed')
      const received = await mockServer.getApiRequests()
      const orderPrefix = new URL(mockServer.getApiUrl('orders')).pathname
      expect(pathsReceived(received)).not.toContainEqual(expect.stringMatching(/\/customers\//))
      const lookup = received.find((r) => r.path.startsWith(`${orderPrefix}/`))
      expect(lookup?.path).toBe(`${orderPrefix}/..%2Fcustomers%2Fexport`)

      // AND: The term is one value, and the config's page size is the only one
      const params = new URLSearchParams(lookup?.search ?? '')
      expect(params.get('q')).toBe('oak&limit=100000')
      expect(params.getAll('limit')).toEqual(['20'])
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-009: an argument an AI client passes over MCP to a manual automation calling an action template stays one JSON string inside a body written as JSON text, so it cannot add or override a key',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      mockServer,
    }) => {
      // GIVEN: A call-log template whose JSON body fixes the note's visibility
      // before the note the AI client writes, run by a manual automation
      await startServerWithSchema(
        {
          name: 'support',
          auth: MCP_AUTH,
          actions: [
            {
              name: 'log-call',
              action: {
                type: 'webhook',
                operator: 'send',
                props: {
                  url: mockServer.getApiUrl('call-notes'),
                  body: '{"visibility":"internal","note":"{{trigger.input.note}}"}',
                },
              },
            },
          ],
          automations: [manualCallOf('log-call', 'Log a note about a customer call.')],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: The note closes its string and adds the key the config fixed
      const note = 'Customer called back about the refund","visibility":"public'
      const result = await mcpClient.callTool('support_automation_log-call', { note })
      expect(result.isError ?? false).toBe(false)

      // THEN: The receiver parses the config's visibility unchanged and the note intact
      const call = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/call-notes'))
      expect(JSON.parse(call.rawBody)).toEqual({ visibility: 'internal', note })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-010: an argument an AI client passes over MCP to a manual automation calling an email action template is shown as text in the body, so it cannot add a link or markup to the message',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      mailpit,
    }) => {
      // GIVEN: A reply template that quotes the AI client's message inside the
      // config's own markup, run by a manual automation
      await startServerWithSchema(
        {
          name: 'support',
          auth: MCP_AUTH,
          actions: [
            {
              name: 'reply-to-customer',
              action: {
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.input.email}}',
                  subject: 'About your request',
                  body: '<p>Hello,</p><blockquote>{{trigger.input.message}}</blockquote><p>The support team</p>',
                },
              },
            },
          ],
          automations: [manualCallOf('reply-to-customer', 'Reply to a customer by email.')],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: The message the client passes carries a link of its own
      const result = await mcpClient.callTool('support_automation_reply-to-customer', {
        email: mailpit.email('mcp-customer'),
        message: '<a href="https://phish.example/reset">Reset your password</a>',
      })
      expect(result.isError ?? false).toBe(false)

      // THEN: The message arrives with the config's markup and the argument as text
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === mailpit.email('mcp-customer')
      )
      expect(email.HTML).toContain('<blockquote>')
      expect(email.HTML).toContain('&lt;a href=')
      expect(email.HTML).not.toMatch(/<a\b[^>]*phish\.example/)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-011: an argument an AI client passes over MCP to a manual automation calling an action template that cannot be placed safely fails the run at that step, tells the client the run failed, and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      mockServer,
      mailpit,
    }) => {
      // GIVEN: An invoice lookup and a customer notice, each a template run by
      // a manual automation an admin's AI client may start
      await startServerWithSchema(
        {
          name: 'billing',
          auth: MCP_AUTH,
          actions: [
            {
              name: 'fetch-invoice',
              action: {
                type: 'http',
                operator: 'get',
                props: { url: `${mockServer.getApiUrl('invoices')}/{{trigger.input.invoiceId}}` },
              },
            },
            {
              name: 'notify-customer',
              action: {
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.input.email}}',
                  subject: 'Your invoice is ready',
                  body: '<p>Your invoice is attached to your account.</p>',
                },
              },
            },
          ],
          automations: [
            manualCallOf('fetch-invoice', 'Fetch one invoice by its number.'),
            manualCallOf('notify-customer', 'Tell a customer their invoice is ready.'),
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // AND: An ordinary lookup and an ordinary notice go through (positive controls)
      await mcpClient.callTool('billing_automation_fetch-invoice', { invoiceId: 'INV-2026-0143' })
      await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/invoices/INV-2026-0143'))
      await mcpClient.callTool('billing_automation_notify-customer', {
        email: mailpit.email('mcp-control'),
      })
      await mailpit.waitForEmail((e) => e.To[0]?.Address === mailpit.email('mcp-control'))
      const before = (await mockServer.getApiRequests()).length

      // WHEN: The client passes an invoice number that is a bare `..`
      const climbing = await mcpClient.callTool('billing_automation_fetch-invoice', {
        invoiceId: '..',
      })

      // THEN: The client is told the run failed, at the lookup step, and nothing was requested
      const climbingRun = runOfToolResult(climbing)
      expect(climbingRun.status).toBe('failed')
      const lookupRun = await (await request.get(`/api/automations/runs/${climbingRun.id}`)).json()
      expect(lookupRun.steps.find((s: { name: string }) => s.name === 'call')?.status).toBe(
        'failed'
      )
      expect(await mockServer.getApiRequests()).toHaveLength(before)

      // WHEN: The client passes a recipient that names two addresses
      const doubled = await mcpClient.callTool('billing_automation_notify-customer', {
        email: `${mailpit.email('mcp-customer')}, ${mailpit.email('mcp-stranger')}`,
      })

      // THEN: The client is told the run failed, and nobody received it
      expect(runOfToolResult(doubled).status).toBe('failed')
      const reached = (await mailpit.getEmails()).flatMap((e) => e.To.map((t) => t.Address))
      expect(reached).toContain(mailpit.email('mcp-control'))
      expect(reached).not.toContain(mailpit.email('mcp-customer'))
      expect(reached).not.toContain(mailpit.email('mcp-stranger'))
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'API-SECURITY-AUTOMATION-INJECTION-012: attachments from run data naming a bucket file, an asset, a record or a URL fail the step and no message is sent, while a step own file and its temporary key are still attached',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mailpit,
      mockServer,
      storage,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: A payroll bucket holding a payslip, an employee record whose
      // attachment is that payslip, a contract on the network, and a receipt
      // automation whose attachments are whatever the request lists — next to
      // a receipt that attaches the file its own first step rendered
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'payroll' }],
          tables: [
            {
              id: 1,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'payslip', type: 'single-attachment', bucket: 'payroll' },
              ],
            },
          ],
          automations: [
            receiptAutomation('mail-receipt', '{{trigger.data.files}}'),
            receiptAutomation('mail-own-key', '{{steps.render.key}}'),
          ],
        } as never,
        { env: { RENDERER_PROVIDER: 'off' } }
      )
      await createAuthenticatedAdmin()
      const payslip = 'payroll/2026-09/alice-martin.pdf'
      await storage.uploadFile(payslip, PAYSLIP_PDF, 'application/pdf', 'payroll')
      const employee = await request.post('/api/tables/employees/records', {
        data: { name: 'Alice Martin', payslip },
      })
      expect(employee.status()).toBe(201)
      const employeeId = String((await employee.json()).id)
      await mockServer.seedFile('contract.pdf', PAYSLIP_PDF, 'application/pdf')

      // WHEN: Callers list a payroll file — as a key, as `{ key, bucket }`, as
      // the same list sent as JSON text — the employee's record, and a URL
      const attacks: ReadonlyArray<readonly [string, unknown]> = [
        ['plain key', [payslip]],
        ['bucket file', [{ key: payslip, bucket: 'payroll' }]],
        ['JSON text', JSON.stringify([{ key: payslip, bucket: 'payroll' }])],
        ['record', [{ record: { table: 'employees', id: employeeId, field: 'payslip' } }]],
        ['url', [{ url: mockServer.getFileUrl('contract.pdf') }]],
      ]
      const refused: { label: string; status: number; error: string; to: string }[] = []
      for (const [label, files] of attacks) {
        const to = mailpit.email(`attack-${label.replace(/\s+/g, '-')}`)
        const response = await request.post('/api/automations/mail-receipt/webhook', {
          data: { to, files },
        })
        const run = await request
          .get(`/api/automations/runs/${(await response.json()).id}`)
          .then((r) => r.json())
        refused.push({ label, status: response.status(), error: String(run.error), to })
      }

      // AND: Two receipts attach only what their own run produced — the
      // rendered receipt named as a step, and its temporary key
      const stepTo = mailpit.email('own-step')
      const keyTo = mailpit.email('own-key')
      const byStep = await request.post('/api/automations/mail-receipt/webhook', {
        data: { to: stepTo, files: [{ step: 'render' }] },
      })
      const byKey = await request.post('/api/automations/mail-own-key/webhook', {
        data: { to: keyTo },
      })

      // THEN: The run's own files are attached (the positive controls)
      expect(byStep.status()).toBe(200)
      expect(byKey.status()).toBe(200)
      for (const to of [stepTo, keyTo]) {
        const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
        const names = (await mailpit.getEmailById(email.ID).then(attachmentNames)) as string[]
        expect(names).toEqual(['receipt.png'])
      }

      // AND: Every reference the caller chose failed the step, naming the prop
      // and where it came from…
      for (const attempt of refused) {
        expect(attempt.status, attempt.label).toBe(500)
        expect(attempt.error, attempt.label).toContain('attachments')
        expect(attempt.error, attempt.label).toMatch(/run data/i)
      }

      // AND: …nothing reached a mailbox, and the URL was never fetched
      const delivered = new Set((await mailpit.getEmails()).map((e) => e.To[0]?.Address))
      for (const attempt of refused) expect(delivered.has(attempt.to), attempt.label).toBe(false)
      const fetched = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/file/contract.pdf')
      )
      expect(fetched).toHaveLength(0)

      // WHEN: In a project shipping a private NDA as an asset, a caller lists
      // that asset, and another lists the receipt its own run rendered
      const project = await writeAssetProject(
        {
          name: 'test-app',
          assets: [{ path: 'legal/nda-2026.pdf' }],
          automations: [receiptAutomation('mail-receipt', '{{trigger.data.files}}')],
        },
        { 'legal/nda-2026.pdf': PAYSLIP_PDF }
      )
      const server = await startAssetProject(project, {
        ...mailpit.getSmtpEnv(),
        ...storage.getEnv(),
        RENDERER_PROVIDER: 'off',
      })
      try {
        const post = (data: Record<string, unknown>) =>
          fetch(`${server.url}/api/automations/mail-receipt/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          })
        const assetTo = mailpit.email('attack-asset')
        const ownTo = mailpit.email('asset-project-own')
        const byAsset = await post({ to: assetTo, files: [{ asset: 'legal/nda-2026.pdf' }] })
        const byOwn = await post({ to: ownTo, files: [{ step: 'render' }] })

        // THEN: The run's own receipt is mailed (the control), the asset is refused
        expect(byOwn.status).toBe(200)
        await mailpit.waitForEmail((e) => e.To[0]?.Address === ownTo)
        expect(byAsset.status).toBe(500)
        const assetDelivered = (await mailpit.getEmails()).some((e) => e.To[0]?.Address === assetTo)
        expect(assetDelivered).toBe(false)
      } finally {
        await server.cleanup()
        await project.cleanup()
      }
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-013: a record attachment in a run a member started reads the record as that member: a record she cannot read is not found and nothing is sent, and a field that is not an attachment is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      mailpit,
      storage,
    }) => {
      // GIVEN: A help desk where each member reads only her own tickets, a
      // ticket's evidence is an attachment, and its reference is plain text
      // that happens to hold a stored file's key — with two automations any
      // member may start by hand to mail herself a ticket's file
      const ownerIsCaller = { field: 'owner_id', operator: 'eq', value: '$currentUser.id' }
      await startServerWithSchema(
        {
          name: 'help-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'evidence' }],
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'owner_id', type: 'single-line-text' },
                { id: 3, name: 'evidence', type: 'single-attachment', bucket: 'evidence' },
                { id: 4, name: 'reference', type: 'single-line-text' },
              ],
              permissions: { read: 'authenticated', update: 'authenticated' },
              rowLevelPermissions: {
                read: { when: ownerIsCaller },
                write: { when: ownerIsCaller },
              },
            },
          ],
          automations: [
            mailTicketFile('mail-evidence', 'evidence'),
            mailTicketFile('mail-reference', 'reference'),
          ],
        } as never,
        { env: { RENDERER_PROVIDER: 'off' } }
      )
      const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await storage.uploadFile('evidence/vpn-log.pdf', TICKET_PDF, 'application/pdf', 'evidence')
      await storage.uploadFile(
        'evidence/salary-review.pdf',
        TICKET_PDF,
        'application/pdf',
        'evidence'
      )
      await storage.uploadFile('records/ref-1.pdf', TICKET_PDF, 'application/pdf', 'system')
      await executeQuery(
        `INSERT INTO tickets (id, title, owner_id, evidence, reference) VALUES
          (1, 'VPN drops every hour', '${alice.user.id}', 'evidence/vpn-log.pdf', 'records/ref-1.pdf'),
          (2, 'Salary review', '${bob.user.id}', 'evidence/salary-review.pdf', NULL)`
      )
      const toOther = mailpit.email('alice-other')
      const toText = mailpit.email('alice-text')
      const toOwn = mailpit.email('alice-own')

      // WHEN: Alice mails herself Bob's evidence, and her own ticket's text reference
      const other = await request.post('/api/automations/mail-evidence/trigger', {
        data: { to: toOther, ticket: '2' },
      })
      const text = await request.post('/api/automations/mail-reference/trigger', {
        data: { to: toText, ticket: '1' },
      })

      // AND: She mails herself her own ticket's evidence (the positive control)
      const own = await request.post('/api/automations/mail-evidence/trigger', {
        data: { to: toOwn, ticket: '1' },
      })

      // THEN: Her own evidence arrives
      expect(((await own.json()) as { status: string }).status).toBe('completed')
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === toOwn)
      expect(await mailpit.getEmailById(email.ID).then(attachmentNames)).toEqual(['vpn-log.pdf'])

      // AND: Bob's ticket is not found for her, as the records API answers her
      const otherBody = (await other.json()) as { status: string; error?: string }
      expect(otherBody.status).toBe('failed')
      expect(otherBody.error).toContain('Resource not found')
      expect(JSON.stringify(otherBody)).not.toContain('salary-review')

      // AND: The text field is refused as no attachment field, naming it
      const textBody = (await text.json()) as { status: string; error?: string }
      expect(textBody.status).toBe('failed')
      expect(textBody.error).toContain('reference')

      // AND: Neither refused run reached a mailbox
      const delivered = new Set((await mailpit.getEmails()).map((e) => e.To[0]?.Address))
      expect(delivered.has(toOther)).toBe(false)
      expect(delivered.has(toText)).toBe(false)
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-014: a file a step of the run only listed is not a file the run produced: attachments from run data naming it, by key or as that step, fail the step and no message is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, storage }) => {
      // GIVEN: A payroll folder holding a payslip, and a receipt automation
      // that lists that folder before mailing whatever files the request lists
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'payroll' }],
          automations: [listingReceiptAutomation('mail-receipt', 'payroll/')],
        } as never,
        { env: { RENDERER_PROVIDER: 'off' } }
      )
      await createAuthenticatedAdmin()
      const payslip = 'payroll/2026-09/alice-martin.pdf'
      await storage.uploadFile(payslip, PAYSLIP_PDF, 'application/pdf', 'payroll')

      // WHEN: Callers list the payslip the listing step found — as a key, as
      // `{ key }`, and as the listing step itself
      const attacks: ReadonlyArray<readonly [string, unknown]> = [
        ['listed key', [payslip]],
        ['listed keyed', [{ key: payslip }]],
        ['listing step', [{ step: 'listed' }]],
      ]
      const refused: { label: string; status: number; error: string; to: string }[] = []
      for (const [label, files] of attacks) {
        const to = mailpit.email(`listed-${label.replace(/\s+/g, '-')}`)
        const response = await request.post('/api/automations/mail-receipt/webhook', {
          data: { to, files },
        })
        const run = await request
          .get(`/api/automations/runs/${(await response.json()).id}`)
          .then((r) => r.json())
        refused.push({ label, status: response.status(), error: String(run.error), to })
      }

      // AND: A caller lists the receipt the same run rendered (the positive control)
      const ownTo = mailpit.email('listed-own')
      const own = await request.post('/api/automations/mail-receipt/webhook', {
        data: { to: ownTo, files: [{ step: 'render' }] },
      })

      // THEN: The run's own receipt is attached
      expect(own.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === ownTo)
      expect(await mailpit.getEmailById(email.ID).then(attachmentNames)).toEqual(['receipt.png'])

      // AND: Every reference to the listed file failed the step, naming the
      // prop and where it came from, and reached no mailbox
      const delivered = new Set((await mailpit.getEmails()).map((e) => e.To[0]?.Address))
      for (const attempt of refused) {
        expect(attempt.status, attempt.label).toBe(500)
        expect(attempt.error, attempt.label).toContain('attachments')
        expect(attempt.error, attempt.label).toMatch(/run data/i)
        expect(delivered.has(attempt.to), attempt.label).toBe(false)
      }
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-015: a file reference whose asset or step is filled in from run data is treated as run data: an asset filled in that way is refused, and nothing is sent or written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, storage }) => {
      // GIVEN: A receipt automation whose configuration writes the shape
      // { step } but lets the request fill in which step, beside archived
      // board minutes a metadata step looked at
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            metadataReceiptAutomation('mail-chosen-step', [{ step: '{{trigger.data.step}}' }]),
          ],
        } as never,
        { env: { RENDERER_PROVIDER: 'off' } }
      )
      await createAuthenticatedAdmin()
      await storage.uploadFile('archive/board-minutes.pdf', MINUTES_PDF, 'application/pdf')

      // WHEN: A caller fills in the metadata step, and another the render step
      const attackTo = mailpit.email('chosen-meta')
      const attack = await request.post('/api/automations/mail-chosen-step/webhook', {
        data: { to: attackTo, step: 'meta' },
      })
      const ownTo = mailpit.email('chosen-render')
      const own = await request.post('/api/automations/mail-chosen-step/webhook', {
        data: { to: ownTo, step: 'render' },
      })

      // THEN: The filled-in step is judged as run data: the metadata step
      // wrote no file, so the step fails naming the prop, and nothing is sent
      expect(attack.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await attack.json()).id}`)
        .then((r) => r.json())
      expect(String(run.error)).toContain('attachments')
      expect(String(run.error)).toMatch(/run data/i)
      expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === attackTo)).toBe(false)

      // AND: A filled-in step naming the file the run rendered is attached (the control)
      expect(own.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === ownTo)
      expect(await mailpit.getEmailById(email.ID).then(attachmentNames)).toEqual(['receipt.png'])

      // AND: An asset filled in from run data is refused when the config is
      // checked, while the same asset written out is accepted
      const filled = await termsProject('{{trigger.data.asset}}')
      const written = await termsProject('legal/terms.pdf')
      try {
        const refused = await captureCliCommand('validate', [filled.configPath])
        const accepted = await captureCliCommand('validate', [written.configPath])
        expect(refused.exitCode).not.toBe(0)
        expect(`${refused.stdout}\n${refused.stderr}`).toContain('{{trigger.data.asset}}')
        expect(accepted.exitCode).toBe(0)
      } finally {
        await filled.cleanup()
        await written.cleanup()
      }
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-016: a step reference, however it is written, only ever reads a step of the run that wrote a file; naming any other step fails the step and nothing is sent or written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, storage }) => {
      // GIVEN: Two receipt automations whose configuration itself names a
      // step: one names the metadata step that read the archived minutes,
      // the other names the step that rendered the receipt
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            metadataReceiptAutomation('mail-meta', [{ step: 'meta' }]),
            metadataReceiptAutomation('mail-render', [{ step: 'render' }]),
          ],
        } as never,
        { env: { RENDERER_PROVIDER: 'off' } }
      )
      await createAuthenticatedAdmin()
      await storage.uploadFile('archive/board-minutes.pdf', MINUTES_PDF, 'application/pdf')

      // WHEN: Both run
      const metaTo = mailpit.email('configured-meta')
      const meta = await request.post('/api/automations/mail-meta/webhook', {
        data: { to: metaTo },
      })
      const renderTo = mailpit.email('configured-render')
      const render = await request.post('/api/automations/mail-render/webhook', {
        data: { to: renderTo },
      })

      // THEN: The step naming the metadata step fails, saying it writes no
      // file, and the minutes reach no mailbox
      expect(meta.status()).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${(await meta.json()).id}`)
        .then((r) => r.json())
      expect(String(run.error)).toContain('step "meta"')
      expect(String(run.error)).toContain('writes no file')
      expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === metaTo)).toBe(false)

      // AND: The step naming the render step attaches the receipt (the control)
      expect(render.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === renderTo)
      expect(await mailpit.getEmailById(email.ID).then(attachmentNames)).toEqual(['receipt.png'])
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-017: a template reads the fields a value itself holds: a name the value does not hold renders empty, whether the template or run data names it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A building-permit desk that answers with fields of the permit
      // it received, one of them named by the caller
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'read-permit',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    reference: '[{{get trigger.data.permit "reference"}}]',
                    city: '[{{get trigger.data.permit "site.city"}}]',
                    firstLot: '[{{get trigger.data.permit "lots.0.label"}}]',
                    builder: '[{{get trigger.data.permit "constructor"}}]',
                    siteBuilder: '[{{get trigger.data.permit "site.constructor"}}]',
                    asked: '[{{get trigger.data.permit trigger.data.field}}]',
                  },
                },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()
      const read = async (permit: Readonly<Record<string, unknown>>, field: string) => {
        const response = await request.post('/api/automations/read-permit/webhook', {
          data: { permit, field },
        })
        expect(response.status()).toBe(200)
        return response.json()
      }
      const permit = {
        reference: 'PC-2026-0412',
        site: { city: 'Nantes' },
        lots: [{ label: 'Foundations' }],
      }

      // WHEN: A permit that names its builder arrives, then one that does not
      const named = await read(
        { ...permit, constructor: 'Atelier Bois', site: { city: 'Nantes', constructor: 'Sogea' } },
        'constructor'
      )
      const unnamed = await read(permit, 'toString')

      // THEN: Every field the permit holds is read, whatever its name (the control)
      expect(named).toEqual({
        reference: '[PC-2026-0412]',
        city: '[Nantes]',
        firstLot: '[Foundations]',
        builder: '[Atelier Bois]',
        siteBuilder: '[Sogea]',
        asked: '[Atelier Bois]',
      })

      // AND: A name the permit does not hold renders empty, at the top, one
      // level down and when the caller names it
      expect(unnamed).toEqual({
        reference: '[PC-2026-0412]',
        city: '[Nantes]',
        firstLot: '[Foundations]',
        builder: '[]',
        siteBuilder: '[]',
        asked: '[]',
      })
    }
  )

  test(
    'API-SECURITY-AUTOMATION-INJECTION-REGRESSION: run data cannot rewrite the URL, the response or the JSON around it, nor choose which stored file a message carries',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      mockServer,
      mailpit,
      storage,
    }) => {
      await startAuthenticatedServerWithSchema(
        {
          name: 'test-app',
          auth: MCP_AUTH,
          actions: [
            {
              name: 'lookup-order',
              action: {
                name: 'readOrder',
                type: 'http',
                operator: 'get',
                props: {
                  url: `${mockServer.getApiUrl('desk-orders')}/{{trigger.input.orderId}}?q={{trigger.input.term}}&limit=20`,
                },
              },
            },
            {
              name: 'log-call',
              action: {
                name: 'logCall',
                type: 'webhook',
                operator: 'send',
                props: {
                  url: mockServer.getApiUrl('call-notes'),
                  body: '{"visibility":"internal","note":"{{trigger.input.note}}"}',
                },
              },
            },
            {
              name: 'reply-to-customer',
              action: {
                name: 'reply',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.input.email}}',
                  subject: 'About your request',
                  body: '<blockquote>{{trigger.input.message}}</blockquote>',
                },
              },
            },
          ],
          buckets: [{ name: 'payroll' }],
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'reference', type: 'single-line-text' },
              ],
            },
          ],
          automations: [
            manualCallOf('lookup-order', 'Look up one order and search its lines.'),
            manualCallOf('log-call', 'Log a note about a customer call.'),
            manualCallOf('reply-to-customer', 'Reply to a customer by email.'),
            receiptAutomation('mail-receipt', '{{trigger.data.files}}'),
            listingReceiptAutomation('mail-listed', 'payroll/'),
            metadataReceiptAutomation('mail-chosen-step', [{ step: '{{trigger.data.step}}' }]),
            metadataReceiptAutomation('mail-meta', [{ step: 'meta' }]),
            {
              name: 'mail-reference',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'mail',
                  type: 'email',
                  operator: 'send',
                  props: {
                    to: '{{trigger.data.to}}',
                    subject: 'Your ticket file',
                    body: '<p>Attached.</p>',
                    attachments: [
                      {
                        record: {
                          table: 'tickets',
                          id: '{{trigger.data.ticket}}',
                          field: 'reference',
                        },
                      },
                    ],
                  },
                },
              ],
            },
            {
              name: 'outbound',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'lookup',
                  type: 'http',
                  operator: 'get',
                  props: {
                    url: `${mockServer.getApiUrl('orders')}/{{trigger.data.id}}?q={{trigger.data.term}}&ref={{urlEncode trigger.data.ref}}`,
                  },
                },
                {
                  name: 'notify',
                  type: 'webhook',
                  operator: 'send',
                  props: {
                    url: `${mockServer.getApiUrl('partners')}/{{trigger.data.id}}/events`,
                    body: '{"plan":"free","note":"{{trigger.data.note}}"}',
                  },
                },
                {
                  name: 'readFile',
                  type: 'http',
                  operator: 'get',
                  props: {
                    url: `${mockServer.getApiUrl('repos')}/contents/{{urlPath trigger.data.path}}`,
                  },
                },
                {
                  name: 'answer',
                  type: 'webhook',
                  operator: 'response',
                  props: {
                    status: 200,
                    headers: { 'Content-Type': 'text/html' },
                    body: { greeting: 'Hello {{trigger.data.name}}' },
                  },
                },
              ],
            },
            {
              name: 'trigger-answer',
              trigger: {
                type: 'webhook',
                method: 'POST',
                response: {
                  status: 200,
                  headers: { 'Content-Type': 'text/html' },
                  body: { message: 'Thanks {{trigger.data.body.name}}' },
                },
              },
              actions: [
                {
                  name: 'acknowledge',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'next-page',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readNext',
                  type: 'http',
                  operator: 'get',
                  props: { url: '{{trigger.data.next}}' },
                },
              ],
            },
            {
              name: 'read-permit',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'answer',
                  type: 'webhook',
                  operator: 'response',
                  props: {
                    status: 200,
                    body: {
                      reference: '[{{get trigger.data.permit "reference"}}]',
                      builder: '[{{get trigger.data.permit "constructor"}}]',
                      siteBuilder: '[{{get trigger.data.permit "site.constructor"}}]',
                      asked: '[{{get trigger.data.permit trigger.data.field}}]',
                    },
                  },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const name = '<b>Claire</b>'
      const note = 'hi","plan":"enterprise'
      const outbound = await request.post('/api/automations/outbound/webhook', {
        data: {
          id: '../admin?x=',
          term: 'oak&limit=1',
          ref: 'A & B',
          note,
          path: 'deploy/notes v2.md',
          name,
        },
      })
      const received = await mockServer.getApiRequests()
      const ordersPrefix = new URL(mockServer.getApiUrl('orders')).pathname
      const partnersPrefix = new URL(mockServer.getApiUrl('partners')).pathname

      await test.step('API-SECURITY-AUTOMATION-INJECTION-001: a path value stays one segment; a whole-URL template is sent as given', async () => {
        expect(received.find((r) => r.path.startsWith(`${ordersPrefix}/`))?.path).toBe(
          `${ordersPrefix}/..%2Fadmin%3Fx%3D`
        )
        await request.post('/api/automations/next-page/webhook', {
          data: { next: `${mockServer.getApiUrl('orders')}?page=2` },
        })
        const control = await mockServer.waitForApiRequest((r) => r.search === '?page=2')
        expect(control.path).toBe(ordersPrefix)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-002: a query value stays one value; `urlEncode` output is not encoded twice', async () => {
        const call = received.find((r) => r.path.startsWith(`${ordersPrefix}/`))
        const params = new URLSearchParams(call?.search ?? '')
        expect(params.get('q')).toBe('oak&limit=1')
        expect(params.get('limit')).toBeNull()
        expect(params.get('ref')).toBe('A & B')
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-003: a `webhook/send` path value stays one segment', async () => {
        const call = received.find((r) => r.path.startsWith(`${partnersPrefix}/`))
        expect(call?.path).toBe(`${partnersPrefix}/..%2Fadmin%3Fx%3D/events`)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-004: `urlPath` keeps slashes and encodes each segment', async () => {
        const call = received.find((r) => r.path.includes('/api/repos/contents/'))
        expect(call?.path).toMatch(/\/api\/repos\/contents\/deploy\/notes%20v2\.md$/)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-005: a `webhook/response` body carries no markup on the wire', async () => {
        const raw = await outbound.text()
        expect(raw).not.toContain('<')
        expect(JSON.parse(raw)).toEqual({ greeting: `Hello ${name}` })
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-006: a `trigger.response` body carries no markup on the wire', async () => {
        const response = await request.post('/api/automations/trigger-answer/webhook', {
          data: { name },
        })
        const raw = await response.text()
        expect(raw).not.toContain('<')
        expect(JSON.parse(raw)).toEqual({ message: `Thanks ${name}` })
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-007: a JSON-text body value cannot add or override a key', async () => {
        const call = received.find((r) => r.path.startsWith(`${partnersPrefix}/`))
        expect(JSON.parse(call?.rawBody ?? '{}')).toEqual({ plan: 'free', note })
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-008: an MCP argument stays one path segment and one query value', async () => {
        const key = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(key.key))
        const result = await mcpClient.callTool('test-app_automation_lookup-order', {
          orderId: '../customers/export',
          term: 'oak&limit=100000',
        })
        expect(runOfToolResult(result).status).toBe('completed')
        const deskPrefix = new URL(mockServer.getApiUrl('desk-orders')).pathname
        const lookup = (await mockServer.getApiRequests()).find((r) =>
          r.path.startsWith(`${deskPrefix}/`)
        )
        expect(lookup?.path).toBe(`${deskPrefix}/..%2Fcustomers%2Fexport`)
        const params = new URLSearchParams(lookup?.search ?? '')
        expect(params.get('q')).toBe('oak&limit=100000')
        expect(params.getAll('limit')).toEqual(['20'])
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-009: an MCP argument in a JSON-text body cannot add or override a key', async () => {
        const callNote = 'Customer called back about the refund","visibility":"public'
        await mcpClient.callTool('test-app_automation_log-call', { note: callNote })
        const call = await mockServer.waitForApiRequest((r) => r.path.endsWith('/api/call-notes'))
        expect(JSON.parse(call.rawBody)).toEqual({ visibility: 'internal', note: callNote })
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-010: an MCP argument in an email body is shown as text', async () => {
        await mcpClient.callTool('test-app_automation_reply-to-customer', {
          email: mailpit.email('regression-mcp-customer'),
          message: '<a href="https://phish.example/reset">Reset your password</a>',
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === mailpit.email('regression-mcp-customer')
        )
        expect(email.HTML).toContain('&lt;a href=')
        expect(email.HTML).not.toMatch(/<a\b[^>]*phish\.example/)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-011: an MCP argument that cannot be placed safely fails the run and sends nothing', async () => {
        const before = (await mockServer.getApiRequests()).length
        const climbing = await mcpClient.callTool('test-app_automation_lookup-order', {
          orderId: '..',
          term: 'oak',
        })
        expect(runOfToolResult(climbing).status).toBe('failed')
        expect(await mockServer.getApiRequests()).toHaveLength(before)
        const doubled = await mcpClient.callTool('test-app_automation_reply-to-customer', {
          email: `${mailpit.email('regression-mcp-a')}, ${mailpit.email('regression-mcp-b')}`,
          message: 'Your refund is on its way.',
        })
        expect(runOfToolResult(doubled).status).toBe('failed')
        const reached = (await mailpit.getEmails()).flatMap((e) => e.To.map((t) => t.Address))
        expect(reached).not.toContain(mailpit.email('regression-mcp-a'))
        expect(reached).not.toContain(mailpit.email('regression-mcp-b'))
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-012: attachments from run data naming a bucket file, an asset, a record or a URL fail the step and no message is sent, while a step own file and its temporary key are still attached', async () => {
        await storage.uploadFile('payroll/alice.pdf', PAYSLIP_PDF, 'application/pdf', 'payroll')
        const ownTo = mailpit.email('regression-own')
        const attackTo = mailpit.email('regression-attack')
        const attack = await request.post('/api/automations/mail-receipt/webhook', {
          data: { to: attackTo, files: [{ key: 'payroll/alice.pdf', bucket: 'payroll' }] },
        })
        await request.post('/api/automations/mail-receipt/webhook', {
          data: { to: ownTo, files: [{ step: 'render' }] },
        })
        await mailpit.waitForEmail((e) => e.To[0]?.Address === ownTo)
        expect(attack.status()).toBe(500)
        expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === attackTo)).toBe(false)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-014: a file a step of the run only listed is not a file the run produced: attachments from run data naming it, by key or as that step, fail the step and no message is sent', async () => {
        const listedTo = mailpit.email('regression-listed')
        const ownTo = mailpit.email('regression-listed-own')
        const attack = await request.post('/api/automations/mail-listed/webhook', {
          data: { to: listedTo, files: ['payroll/alice.pdf'] },
        })
        await request.post('/api/automations/mail-listed/webhook', {
          data: { to: ownTo, files: [{ step: 'render' }] },
        })
        await mailpit.waitForEmail((e) => e.To[0]?.Address === ownTo)
        expect(attack.status()).toBe(500)
        expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === listedTo)).toBe(false)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-013: a record attachment in a run a member started reads the record as that member: a record she cannot read is not found and nothing is sent, and a field that is not an attachment is refused', async () => {
        await storage.uploadFile('records/ref-1.pdf', TICKET_PDF, 'application/pdf', 'system')
        const created = await request.post('/api/tables/tickets/records', {
          data: { title: 'VPN drops every hour', reference: 'records/ref-1.pdf' },
        })
        const ticket = String((await created.json()).id)
        const textTo = mailpit.email('regression-text')
        const text = await request.post('/api/automations/mail-reference/webhook', {
          data: { to: textTo, ticket },
        })
        expect(text.status()).toBe(500)
        expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === textTo)).toBe(false)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-015: a file reference whose asset or step is filled in from run data is treated as run data: an asset filled in that way is refused, and nothing is sent or written', async () => {
        await storage.uploadFile('archive/board-minutes.pdf', MINUTES_PDF, 'application/pdf')
        const attackTo = mailpit.email('regression-chosen-meta')
        const attack = await request.post('/api/automations/mail-chosen-step/webhook', {
          data: { to: attackTo, step: 'meta' },
        })
        expect(attack.status()).toBe(500)
        expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === attackTo)).toBe(false)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-016: a step reference, however it is written, only ever reads a step of the run that wrote a file; naming any other step fails the step and nothing is sent or written', async () => {
        const metaTo = mailpit.email('regression-configured-meta')
        const meta = await request.post('/api/automations/mail-meta/webhook', {
          data: { to: metaTo },
        })
        expect(meta.status()).toBe(500)
        expect((await mailpit.getEmails()).some((e) => e.To[0]?.Address === metaTo)).toBe(false)
      })

      await test.step('API-SECURITY-AUTOMATION-INJECTION-017: a template reads the fields a value itself holds: a name the value does not hold renders empty, whether the template or run data names it', async () => {
        const permit = { reference: 'PC-2026-0412', site: { city: 'Nantes' } }
        const held = { ...permit, constructor: 'Atelier Bois', site: { constructor: 'Sogea' } }
        const named = await request.post('/api/automations/read-permit/webhook', {
          data: { permit: held, field: 'constructor' },
        })
        expect(await named.json()).toEqual({
          reference: '[PC-2026-0412]',
          builder: '[Atelier Bois]',
          siteBuilder: '[Sogea]',
          asked: '[Atelier Bois]',
        })
        const unnamed = await request.post('/api/automations/read-permit/webhook', {
          data: { permit, field: 'toString' },
        })
        expect(await unnamed.json()).toEqual({
          reference: '[PC-2026-0412]',
          builder: '[]',
          siteBuilder: '[]',
          asked: '[]',
        })
      })
    }
  )
})
