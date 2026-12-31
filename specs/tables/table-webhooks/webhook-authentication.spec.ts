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
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { WebhookPayload } from '@/specs/fixtures/webhook'

/**
 * E2E Tests for Webhook Authentication
 *
 * Every credential is asserted where it matters: on the request the RECEIVER
 * got. The delivery log is the operator's history, not a copy of the secret —
 * it records that a credential header was sent, never its value
 * (APP-TABLES-WEBHOOKS-069) — so these specs read header values off the
 * receiver and only header NAMES off the log.
 */

/**
 * The `<algorithm>=<hex>` signature a receiver computes over the exact body it
 * got with the secret it shares with the sender.
 */
const signatureFor = (
  received: WebhookPayload,
  secret: string,
  algorithm: 'sha256' | 'sha1'
): string => `${algorithm}=${createHmac(algorithm, secret).update(received.rawBody).digest('hex')}`

/**
 * Wait until the delivery log holds `count` rows of the webhook `webhookName`.
 * The receiver has the request before the engine logs its delivery, so a request
 * that arrived does not mean its row can be read yet.
 */
const awaitLogged = async (
  executeQuery: ExecuteQueryFn,
  webhookName: string,
  count = 1
): Promise<void> => {
  await expect
    .poll(
      async () =>
        (
          await executeQuery('SELECT id FROM _webhook_deliveries WHERE webhook_name = $1', [
            webhookName,
          ])
        ).rows.length,
      {
        message: `the delivery log never held ${count} row(s) of '${webhookName}'`,
        timeout: 20_000,
      }
    )
    .toBeGreaterThanOrEqual(count)
}

/**
 * A one-table app whose single webhook authenticates with a bearer token read
 * from `$env.OPS_RELAY_TOKEN`, a variable the app does NOT declare in
 * `app.env`. The OS sets it (see {@link UNDECLARED_OS_ENV}): the point of the
 * refusal is that config may not read an arbitrary operator variable, so the
 * variable being SET must change nothing.
 */
const undeclaredEnvWebhookApp = (url: string) => ({
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'total', type: 'decimal' as const, required: true }],
      webhooks: [
        {
          name: 'billing-relay',
          url,
          events: ['create' as const],
          auth: { type: 'bearer' as const, token: '$env.OPS_RELAY_TOKEN' },
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** The operator environment the undeclared-variable cases run under. */
const UNDECLARED_OS_ENV = { OPS_RELAY_TOKEN: 'os-value-config-must-not-read' }

/** The refusal names the variable and where to declare it. */
const UNDECLARED_REFUSAL = /declare OPS_RELAY_TOKEN in app\.env/

/** Run `sovrium validate` on `config` written to a temporary JSON file. */
const validateConfig = async (config: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath], { env: UNDECLARED_OS_ENV })
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-TABLES-TABLE-WEBHOOKS-002: Webhook Authentication', () => {
  test(
    'APP-TABLES-WEBHOOKS-011: HMAC auth computes signature of request body and includes in header',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A table with an HMAC-authenticated webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'secure-webhook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: 'test-webhook-secret-key',
                  algorithm: 'sha256',
                  header: 'X-Signature-256',
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created, triggering the webhook
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 250.0 } },
      })

      // THEN: The receiver gets an HMAC signature of the body it received, in the configured header
      const received = await webhook.waitForWebhook()
      expect(received.headers['x-signature-256']).toBe(
        signatureFor(received, 'test-webhook-secret-key', 'sha256')
      )

      // AND: The delivery log records that the signature header was sent
      await awaitLogged(executeQuery, 'secure-webhook')
      const delivery = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'secure-webhook' LIMIT 1"
      )
      expect(JSON.parse(delivery.request_headers)).toHaveProperty('X-Signature-256')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-012: HMAC supports sha256 and sha1 algorithms',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A table with two webhooks using different HMAC algorithms
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'hmac-sha256',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: 'secret256',
                  algorithm: 'sha256',
                  header: 'X-Sig-256',
                },
              },
              {
                name: 'hmac-sha1',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: { type: 'hmac', secret: 'secret1', algorithm: 'sha1', header: 'X-Sig-1' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 100.0 } },
      })

      // THEN: The receiver gets each delivery signed with its own algorithm and secret
      const sha256 = await webhook.waitForWebhook((p) => p.headers['x-sig-256'] !== undefined)
      expect(sha256.headers['x-sig-256']).toBe(signatureFor(sha256, 'secret256', 'sha256'))

      const sha1 = await webhook.waitForWebhook((p) => p.headers['x-sig-1'] !== undefined)
      expect(sha1.headers['x-sig-1']).toBe(signatureFor(sha1, 'secret1', 'sha1'))

      // AND: Each delivery log row records the header its webhook sent
      await awaitLogged(executeQuery, 'hmac-sha256')
      const sha256Del = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'hmac-sha256' LIMIT 1"
      )
      expect(JSON.parse(sha256Del.request_headers)).toHaveProperty('X-Sig-256')
      await awaitLogged(executeQuery, 'hmac-sha1')
      const sha1Del = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'hmac-sha1' LIMIT 1"
      )
      expect(JSON.parse(sha1Del.request_headers)).toHaveProperty('X-Sig-1')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-013: API key auth sends configured key in specified header',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A table with an API-key-authenticated webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'apikey-webhook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'apiKey',
                  key: 'orders-webhook-demo-key',
                  header: 'X-API-Key',
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 75.0 } },
      })

      // THEN: The receiver gets the API key in the specified header
      const received = await webhook.waitForWebhook()
      expect(received.headers['x-api-key']).toBe('orders-webhook-demo-key')

      // AND: The delivery log records that the header was sent
      await awaitLogged(executeQuery, 'apikey-webhook')
      const delivery = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'apikey-webhook' LIMIT 1"
      )
      expect(JSON.parse(delivery.request_headers)).toHaveProperty('X-API-Key')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-014: bearer auth sends token in Authorization header',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A table with a bearer-token-authenticated webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'bearer-webhook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'bearer',
                  token: 'eyJhbGciOiJIUzI1NiJ9.test-token',
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 400.0 } },
      })

      // THEN: The receiver gets the bearer token in the Authorization header
      const received = await webhook.waitForWebhook()
      expect(received.headers['authorization']).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.test-token')

      // AND: The delivery log records that the header was sent
      await awaitLogged(executeQuery, 'bearer-webhook')
      const delivery = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'bearer-webhook' LIMIT 1"
      )
      expect(JSON.parse(delivery.request_headers)).toHaveProperty('Authorization')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-015: webhooks without auth send no authentication headers',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, webhook }) => {
      // GIVEN: A table with a webhook that has no auth configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'public-webhook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                // no auth configured
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 60.0 } },
      })

      // THEN: The receiver gets the delivery with no authentication-related headers
      const received = await webhook.waitForWebhook()
      expect(received.headers['authorization']).toBeUndefined()
      expect(received.headers['x-signature']).toBeUndefined()
      expect(received.headers['x-signature-256']).toBeUndefined()
      expect(received.headers['x-api-key']).toBeUndefined()

      // AND: The delivery log records none either
      await awaitLogged(executeQuery, 'public-webhook')
      const delivery = await executeQuery(
        "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'public-webhook' LIMIT 1"
      )
      const headers = JSON.parse(delivery.request_headers)
      expect(headers).not.toHaveProperty('Authorization')
      expect(headers).not.toHaveProperty('X-Signature-256')
      expect(headers).not.toHaveProperty('X-API-Key')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-016: secrets support $env. references for environment variable injection',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: A webhook configuration using $env. references for secrets
      // WHEN: The server starts with the environment variable set
      // THEN: The configuration is accepted (env vars are resolved at runtime)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        // `$env` reads only variables the app declares (APP-TABLES-WEBHOOKS-041).
        env: [{ key: 'PARTNER_WEBHOOK_SECRET', default: 'partner-secret' }],
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
            webhooks: [
              {
                name: 'env-secret-webhook',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: '$env.PARTNER_WEBHOOK_SECRET',
                  algorithm: 'sha256',
                  header: 'X-Signature-256',
                },
              },
            ],
          },
        ],
      })

      // The server starts successfully — $env. references are valid schema values.
      // Listing a table's webhooks is an admin's (API-TABLES-WEBHOOKS-020).
      await createAuthenticatedAdmin()
      const listRes = await request.get('/api/tables/orders/webhooks')
      expect(listRes.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-017: schema validation error for HMAC auth without secret',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An HMAC webhook configuration missing the 'secret' field
      // WHEN: The server starts
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'bad-hmac',
                  url: 'https://hooks.example.com',
                  events: ['create'],
                  // @ts-expect-error — testing invalid schema: hmac auth without required secret
                  auth: {
                    type: 'hmac',
                    algorithm: 'sha256',
                    header: 'X-Sig',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/secret/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-018: schema validation error for API key auth without key or header',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An API key webhook configuration missing the 'key' field
      // WHEN: The server starts
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'bad-apikey',
                  url: 'https://hooks.example.com',
                  events: ['create'],
                  // @ts-expect-error — testing invalid schema: apiKey auth without required key
                  auth: {
                    type: 'apiKey',
                    header: 'X-API-Key',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/key/)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-040: a declared $env variable in webhook auth reaches the receiver with its value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, webhook }) => {
      // GIVEN: Two webhooks whose credentials are `$env` references to variables
      // the app declares — one set by the operator, one falling back to its
      // declared `default`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'BILLING_TOKEN' }, { key: 'RELAY_KEY', default: 'relay-default-key' }],
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'billing-bearer',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'bearer', token: '$env.BILLING_TOKEN' },
                },
                {
                  name: 'relay-apikey',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'apiKey', key: '$env.RELAY_KEY', header: 'X-Relay-Key' },
                },
              ],
            },
          ],
        },
        { env: { BILLING_TOKEN: 'billing-token-from-operator' } }
      )

      await createAuthenticatedUser({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created, firing both webhooks
      await request.post('/api/tables/orders/records', { data: { fields: { total: 42 } } })

      // THEN: The receiver gets the operator's value for the set variable…
      const bearer = await webhook.waitForWebhook((p) => p.headers['authorization'] !== undefined)
      expect(bearer.headers['authorization']).toBe('Bearer billing-token-from-operator')

      // …and the declared default for the one the operator left unset
      const apiKey = await webhook.waitForWebhook((p) => p.headers['x-relay-key'] !== undefined)
      expect(apiKey.headers['x-relay-key']).toBe('relay-default-key')
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-041: webhook auth reading an undeclared $env variable is refused at boot',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, webhook }) => {
      // GIVEN: A webhook whose bearer token reads `$env.OPS_RELAY_TOKEN`, which
      // the operator's environment sets but `app.env` does not declare
      // WHEN: The server starts
      // THEN: Boot is refused with a message naming the variable to declare
      await expect(
        startServerWithSchema(undeclaredEnvWebhookApp(webhook.getEndpointUrl()), {
          env: UNDECLARED_OS_ENV,
        })
      ).rejects.toThrow(UNDECLARED_REFUSAL)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-042: sovrium validate refuses webhook auth reading an undeclared $env variable',
    { tag: ['@spec', '@domain:tables'] },
    async ({ webhook }) => {
      // GIVEN: The same config, an undeclared `$env` reference in webhook auth
      // WHEN: `sovrium validate` checks it
      const result = await validateConfig(undeclaredEnvWebhookApp(webhook.getEndpointUrl()))

      // THEN: It exits non-zero and names the variable to declare
      expect(result.exitCode).not.toBe(0)
      expect(`${result.stdout}\n${result.stderr}`).toMatch(UNDECLARED_REFUSAL)
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-069: the delivery log stores every credential header a webhook sends redacted, whatever its name, while the receiver gets the real value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A ledger sync whose three partners each authenticate their own
      // way — one of them under a header name no generic rule would recognise
      await startServerWithSchema({
        name: 'ledger-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'number', type: 'single-line-text', required: true },
              { id: 2, name: 'amount', type: 'decimal', required: true },
            ],
            webhooks: [
              {
                name: 'accounting-bearer',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: { type: 'bearer', token: 'ledger-sync-token-7781' },
              },
              {
                name: 'partner-access',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: { type: 'apiKey', key: 'pk_live_partner_5521', header: 'X-Partner-Access' },
              },
              {
                name: 'audit-proof',
                url: webhook.getEndpointUrl(),
                events: ['create'],
                auth: {
                  type: 'hmac',
                  secret: 'ledger-hmac-secret',
                  algorithm: 'sha256',
                  header: 'X-Ledger-Proof',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'controller@ledger-sync.example' })

      // WHEN: An invoice is recorded, and the operator sends a test delivery to the custom-header partner
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-0412', amount: 1840 } },
      })
      expect(created.status()).toBe(201)
      const tested = await request.post('/api/tables/invoices/webhooks/partner-access/test')
      expect(tested.status()).toBe(200)

      // THEN (control): Each receiver got its real credential
      const bearer = await webhook.waitForWebhook((p) => p.headers['authorization'] !== undefined)
      expect(bearer.headers['authorization']).toBe('Bearer ledger-sync-token-7781')
      const keyed = await webhook.waitForWebhook((p) => p.headers['x-partner-access'] !== undefined)
      expect(keyed.headers['x-partner-access']).toBe('pk_live_partner_5521')
      const proved = await webhook.waitForWebhook((p) => p.headers['x-ledger-proof'] !== undefined)
      expect(proved.headers['x-ledger-proof']).toBe(
        signatureFor(proved, 'ledger-hmac-secret', 'sha256')
      )

      // AND: Every stored log row keeps each credential header's name with its value redacted
      // (the custom-header partner has two: the record delivery and the test send)
      await awaitLogged(executeQuery, 'accounting-bearer')
      await awaitLogged(executeQuery, 'partner-access', 2)
      await awaitLogged(executeQuery, 'audit-proof')
      const stored = await executeQuery(
        `SELECT webhook_name, is_test, request_headers FROM _webhook_deliveries
          WHERE table_name = 'invoices' ORDER BY id`
      )
      const rows = stored.rows as readonly {
        readonly webhook_name: string
        readonly is_test: boolean
        readonly request_headers: string | Record<string, string>
      }[]
      expect(rows).toHaveLength(4)
      const headersOf = (row: (typeof rows)[number]): Record<string, string> =>
        typeof row.request_headers === 'string'
          ? (JSON.parse(row.request_headers) as Record<string, string>)
          : row.request_headers
      const credentialHeaderOf: Readonly<Record<string, string>> = {
        'accounting-bearer': 'Authorization',
        'partner-access': 'X-Partner-Access',
        'audit-proof': 'X-Ledger-Proof',
      }
      for (const row of rows) {
        const headers = headersOf(row)
        expect(headers[credentialHeaderOf[row.webhook_name] ?? '']).toBe('***')
        // A header that is not a credential is kept as sent
        expect(headers['Content-Type']).toBe('application/json')
      }
      // The test send is stored the same way as a record delivery
      expect(rows.filter((row) => row.is_test)).toHaveLength(1)

      // AND: No stored row carries any credential value, nor the signature the receiver got
      const everything = JSON.stringify(rows)
      expect(everything).not.toContain('ledger-sync-token-7781')
      expect(everything).not.toContain('pk_live_partner_5521')
      expect(everything).not.toContain(String(proved.headers['x-ledger-proof']))

      // AND: Reading the custom-header partner's log through the API shows the redacted value
      const listed = await request.get('/api/tables/invoices/webhooks/partner-access/deliveries')
      expect(listed.status()).toBe(200)
      const { deliveries } = (await listed.json()) as {
        readonly deliveries: readonly { readonly requestHeaders: Record<string, string> }[]
      }
      expect(deliveries).toHaveLength(2)
      for (const delivery of deliveries) {
        expect(delivery.requestHeaders['X-Partner-Access']).toBe('***')
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-WEBHOOKS-AUTH-REGRESSION: developer configures webhook authentication methods',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery, webhook }) => {
      // GIVEN: A table with webhooks using different auth methods, one of them
      // reading a credential the app declares in `app.env`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'BILLING_TOKEN' }],
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'declared-env-hook',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'apiKey', key: '$env.BILLING_TOKEN', header: 'X-Billing' },
                },
                {
                  name: 'hmac-hook',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'hmac', secret: 'mysecret', algorithm: 'sha256', header: 'X-Sig' },
                },
                {
                  name: 'apikey-hook',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'apiKey', key: 'sk_test_abc', header: 'X-API-Key' },
                },
                {
                  name: 'bearer-hook',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                  auth: { type: 'bearer', token: 'test-bearer-token' },
                },
                {
                  name: 'public-hook',
                  url: webhook.getEndpointUrl(),
                  events: ['create'],
                },
              ],
            },
          ],
        },
        { env: { BILLING_TOKEN: 'billing-token-from-operator' } }
      )

      await createAuthenticatedAdmin({ email: 'user@test.example', password: 'Pass1234!' })

      // WHEN: A record is created, firing all webhooks
      await request.post('/api/tables/orders/records', {
        data: { fields: { total: 500 } },
      })

      await test.step('APP-TABLES-WEBHOOKS-011: HMAC signature in header', async () => {
        const signed = await webhook.waitForWebhook((p) => p.headers['x-sig'] !== undefined)
        expect(signed.headers['x-sig']).toBe(signatureFor(signed, 'mysecret', 'sha256'))
      })

      await test.step('APP-TABLES-WEBHOOKS-012: HMAC supports sha256 and sha1', async () => {
        // sha256 verified above; sha1 tested individually in dedicated @spec
        await awaitLogged(executeQuery, 'hmac-hook')
        const del = await executeQuery(
          "SELECT request_headers FROM _webhook_deliveries WHERE webhook_name = 'hmac-hook' LIMIT 1"
        )
        expect(JSON.parse(del.request_headers)).toHaveProperty('X-Sig')
      })

      await test.step('APP-TABLES-WEBHOOKS-013: API key in specified header', async () => {
        const keyed = await webhook.waitForWebhook((p) => p.headers['x-api-key'] !== undefined)
        expect(keyed.headers['x-api-key']).toBe('sk_test_abc')
      })

      await test.step('APP-TABLES-WEBHOOKS-014: Bearer token in Authorization header', async () => {
        const bearer = await webhook.waitForWebhook((p) => p.headers['authorization'] !== undefined)
        expect(bearer.headers['authorization']).toBe('Bearer test-bearer-token')
      })

      await test.step('APP-TABLES-WEBHOOKS-015: No auth headers when auth omitted', async () => {
        // Five webhooks share the receiver; exactly one delivery — the public one — carries no credential.
        await expect.poll(async () => (await webhook.getReceivedPayloads()).length).toBe(5)
        const credentialHeaders = ['authorization', 'x-sig', 'x-api-key', 'x-billing']
        const bare = (await webhook.getReceivedPayloads()).filter((p) =>
          credentialHeaders.every((name) => p.headers[name] === undefined)
        )
        expect(bare).toHaveLength(1)
      })

      await test.step('APP-TABLES-WEBHOOKS-016: $env. references accepted', async () => {
        // Validated at schema parse time — server started successfully with $env. references
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-017: HMAC without secret rejected', async () => {
        // Schema validation at startup — tested individually in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-018: API key without key rejected', async () => {
        // Schema validation at startup — tested individually in dedicated @spec
        const listRes = await request.get('/api/tables/orders/webhooks')
        expect(listRes.status()).toBe(200)
      })

      await test.step('APP-TABLES-WEBHOOKS-040: declared $env credential sent with its value', async () => {
        const billing = await webhook.waitForWebhook((p) => p.headers['x-billing'] !== undefined)
        expect(billing.headers['x-billing']).toBe('billing-token-from-operator')
      })

      await test.step('APP-TABLES-WEBHOOKS-069: the delivery log stores every credential header redacted, whatever its name', async () => {
        for (const name of [
          'declared-env-hook',
          'hmac-hook',
          'apikey-hook',
          'bearer-hook',
          'public-hook',
        ]) {
          await awaitLogged(executeQuery, name)
        }
        const stored = await executeQuery(
          "SELECT webhook_name, request_headers FROM _webhook_deliveries WHERE table_name = 'orders'"
        )
        const rows = stored.rows as readonly {
          readonly webhook_name: string
          readonly request_headers: string | Record<string, string>
        }[]
        const headersOf = (name: string): Record<string, string> => {
          const raw = rows.find((row) => row.webhook_name === name)?.request_headers ?? {}
          return typeof raw === 'string' ? (JSON.parse(raw) as Record<string, string>) : raw
        }
        expect(headersOf('declared-env-hook')['X-Billing']).toBe('***')
        expect(headersOf('hmac-hook')['X-Sig']).toBe('***')
        expect(headersOf('apikey-hook')['X-API-Key']).toBe('***')
        expect(headersOf('bearer-hook')['Authorization']).toBe('***')
        const everything = JSON.stringify(rows)
        expect(everything).not.toContain('billing-token-from-operator')
        expect(everything).not.toContain('sk_test_abc')
        expect(everything).not.toContain('test-bearer-token')
        const listed = await request.get('/api/tables/orders/webhooks/declared-env-hook/deliveries')
        const { deliveries } = (await listed.json()) as {
          readonly deliveries: readonly { readonly requestHeaders: Record<string, string> }[]
        }
        expect(deliveries[0]?.requestHeaders['X-Billing']).toBe('***')
      })

      await test.step('APP-TABLES-WEBHOOKS-042: validate refuses an undeclared $env credential', async () => {
        const result = await validateConfig(undeclaredEnvWebhookApp(webhook.getEndpointUrl()))
        expect(result.exitCode).not.toBe(0)
        expect(`${result.stdout}\n${result.stderr}`).toMatch(UNDECLARED_REFUSAL)
      })

      // Last: a refused boot leaves the running server in place, and nothing follows.
      await test.step('APP-TABLES-WEBHOOKS-041: boot refuses an undeclared $env credential', async () => {
        await expect(
          startServerWithSchema(undeclaredEnvWebhookApp(webhook.getEndpointUrl()), {
            env: UNDECLARED_OS_ENV,
          })
        ).rejects.toThrow(UNDECLARED_REFUSAL)
      })
    }
  )
})
