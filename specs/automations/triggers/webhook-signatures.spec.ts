/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { WebhookTrigger } from '@/domain/models/app/automations/trigger/webhook'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for webhook signature schemes
 *
 * Source: docs/user-stories/as-developer/automations/triggers/webhook-signatures.md
 * User Story: US-AUTOMATIONS-TRIGGERS-WEBHOOK-SIGNATURES
 * Decision: DEC-158
 *
 * Every signature below is computed here, independently of the server, the
 * way the provider documents it — so a scheme implemented slightly wrong on
 * the server cannot agree with itself. Every refusal also asserts that NOTHING
 * ran: a 401 answered after the automation already ran would still create the
 * payment.
 */

const STRIPE_SECRET = 'whsec_atelierMarceauStripeSigning2026'
const SLACK_SECRET = 'atelier-marceau-slack-signing-secret'
const SHOPIFY_SECRET = 'atelier-marceau-shopify-webhook-secret'
/** Svix secrets are `whsec_` + the base64 of the key bytes. */
const SVIX_KEY = Buffer.from('atelier-marceau-svix-key-32bytes')
const SVIX_SECRET = `whsec_${SVIX_KEY.toString('base64')}`

/** A webhook that saves what it received into `events`, tagged with its name. */
const receiver = (
  name: string,
  auth: {
    readonly type: 'hmac'
    readonly scheme: 'base64' | 'stripe' | 'slack' | 'svix'
    readonly secret: string
    readonly header?: string
  }
) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const, auth },
  actions: [
    {
      name: 'save',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'events', data: { source: name, payload: '{{json trigger.data.body}}' } },
    },
  ],
})

/** One webhook per provider, each saving what it received into `events`. */
const signedApp = (): AppEncoded => {
  return {
    name: 'atelier-marceau',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'events',
        fields: [
          { id: 1, name: 'source', type: 'single-line-text' },
          { id: 2, name: 'payload', type: 'long-text' },
        ],
      },
    ],
    automations: [
      receiver('stripe-payments', { type: 'hmac', scheme: 'stripe', secret: STRIPE_SECRET }),
      receiver('slack-commands', { type: 'hmac', scheme: 'slack', secret: SLACK_SECRET }),
      receiver('clerk-users', { type: 'hmac', scheme: 'svix', secret: SVIX_SECRET }),
      receiver('shopify-orders', {
        type: 'hmac',
        scheme: 'base64',
        secret: SHOPIFY_SECRET,
        header: 'X-Shopify-Hmac-Sha256',
      }),
    ],
  }
}

/** How many runs an automation has — every refusal must add none. */
async function runCount(request: APIRequestContext, automation: string): Promise<number> {
  const response = await request.get(`/api/automations/runs?automationName=${automation}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly unknown[] }).runs.length
}

/** Post a raw JSON body, exactly the bytes that were signed. */
const postRaw = (
  request: APIRequestContext,
  automation: string,
  body: string,
  headers: Readonly<Record<string, string>>
) =>
  request.post(`/api/automations/${automation}/webhook`, {
    data: Buffer.from(body),
    headers: { 'Content-Type': 'application/json', ...headers },
  })

const nowSeconds = (): number => Math.floor(Date.now() / 1000)

const hmacHex = (secret: string | Buffer, payload: string): string =>
  createHmac('sha256', secret).update(payload).digest('hex')

const hmacBase64 = (secret: string | Buffer, payload: string): string =>
  createHmac('sha256', secret).update(payload).digest('base64')

/** Stripe: `t=<t>,v1=<hex of "<t>.<body>">`. */
const stripeSignature = (body: string, timestamp: number): string =>
  `t=${timestamp},v1=${hmacHex(STRIPE_SECRET, `${timestamp}.${body}`)}`

/** Slack: `v0=<hex of "v0:<t>:<body>">`, with the timestamp in its own header. */
const slackHeaders = (body: string, timestamp: number): Record<string, string> => ({
  'X-Slack-Request-Timestamp': String(timestamp),
  'X-Slack-Signature': `v0=${hmacHex(SLACK_SECRET, `v0:${timestamp}:${body}`)}`,
})

/** Svix: `v1,<base64 of "<id>.<t>.<body>">`, keyed by the decoded secret. */
const svixHeaders = (body: string, id: string, timestamp: number): Record<string, string> => ({
  'svix-id': id,
  'svix-timestamp': String(timestamp),
  'svix-signature': `v1,${hmacBase64(SVIX_KEY, `${id}.${timestamp}.${body}`)}`,
})

const PAYMENT_EVENT = JSON.stringify({
  id: 'evt_1Q2w3E4r',
  type: 'payment_intent.succeeded',
  data: { object: { id: 'pi_3Atelier', amount: 18_900, currency: 'eur' } },
})

/**
 * APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-008 to -012 — `scheme:
 * hmac-timestamp`: the Stripe layout under a header the operator names, and
 * the Paddle layout, each computed here the way its sender documents it.
 */
const CALENDLY_KEY = 'atelier-marceau-calendly-signing-key'
const PADDLE_SECRET = 'pdl_ntfset_atelierMarceau2026'

/** Calendly: `t=<t>,v1=<hex of "<t>.<body>">` in `Calendly-Webhook-Signature`. */
const calendlySignature = (body: string, timestamp: number, key = CALENDLY_KEY): string =>
  `t=${timestamp},v1=${hmacHex(key, `${timestamp}.${body}`)}`

/** Paddle Billing: `ts=<t>;h1=<hex of "<t>:<body>">` in `Paddle-Signature`. */
const paddleSignature = (body: string, timestamp: number): string =>
  `ts=${timestamp};h1=${hmacHex(PADDLE_SECRET, `${timestamp}:${body}`)}`

/** The one step every timestamped receiver runs: save what it received. */
const save = (source: string) => [
  {
    name: 'save',
    type: 'record' as const,
    operator: 'create' as const,
    props: { table: 'events', data: { source, payload: '{{json trigger.data.body}}' } },
  },
]

/** A booking receiver and a Paddle receiver, both on `hmac-timestamp`. */
const timestampedApp = (): AppEncoded => {
  const base = signedApp()
  return {
    ...base,
    automations: [
      {
        name: 'calendly-bookings',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'Calendly-Webhook-Signature',
            format: 't=<ts>,v1=<sig>',
            secret: CALENDLY_KEY,
            tolerance: 180,
          },
        },
        actions: save('calendly-bookings'),
      },
      {
        name: 'paddle-subscriptions',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'Paddle-Signature',
            format: 'ts=<ts>;h1=<sig>',
            secret: PADDLE_SECRET,
          },
        },
        actions: save('paddle-subscriptions'),
      },
    ],
  }
}

const BOOKING_EVENT = JSON.stringify({
  event: 'invitee.created',
  created_at: '2026-10-06T09:12:44.000000Z',
  payload: {
    name: 'Claire Marceau',
    email: 'claire.marceau@atelier-marceau.example',
    uri: 'https://api.calendly.com/scheduled_events/EV7Q/invitees/INV42',
    scheduled_event: {
      name: 'Visite atelier — 30 min',
      start_time: '2026-10-14T08:00:00.000000Z',
      end_time: '2026-10-14T08:30:00.000000Z',
    },
  },
})

const SUBSCRIPTION_EVENT = JSON.stringify({
  event_id: 'evt_01hv8x2a',
  event_type: 'subscription.activated',
  data: { id: 'sub_01hv8wz', status: 'active' },
})

/** The booking receiver with another `auth` block, for the refusal specs. */
const withAuth = (auth: NonNullable<WebhookTrigger['auth']>): AppEncoded => {
  const app = timestampedApp()
  const [first] = app.automations ?? []
  return {
    ...app,
    automations: [
      {
        ...first!,
        name: 'calendly-bookings',
        trigger: { type: 'webhook', method: 'POST', auth },
      },
    ],
  }
}

/**
 * APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-013 to -016 — a sender whose
 * layout is neither Stripe's nor Paddle's. An inbox relay signs a message
 * event with `inbox-signature: t=<unix>,v0=<hex>` over `<t>.<raw body>`: the
 * Stripe string under a `v0` tag. It is declared once with the `format`
 * preset, and once with the layout spelled out key by key.
 */
const INBOX_SECRET = 'atelier-marceau-inbox-webhook-secret'

/** The inbox relay: `t=<t>,v0=<hex of "<t>.<body>">` in `inbox-signature`. */
const inboxSignature = (body: string, timestamp: number, tag = 'v0'): string =>
  `t=${timestamp},${tag}=${hmacHex(INBOX_SECRET, `${timestamp}.${body}`)}`

/** Two LinkedIn inboxes, the same sender declared by preset and by keys. */
const inboxApp = (): AppEncoded => {
  const base = signedApp()
  return {
    ...base,
    automations: [
      {
        name: 'linkedin-messages',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'inbox-signature',
            format: 't=<ts>,v0=<sig>',
            secret: INBOX_SECRET,
          },
        },
        actions: save('linkedin-messages'),
      },
      {
        name: 'linkedin-invitations',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'inbox-signature',
            timestampKey: 't',
            signatureKey: 'v0',
            secret: INBOX_SECRET,
            tolerance: 120,
          },
        },
        actions: save('linkedin-invitations'),
      },
      {
        name: 'atelier-relay',
        trigger: {
          type: 'webhook',
          method: 'POST',
          auth: {
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'X-Relay-Signature',
            timestampKey: 'ts',
            signatureKey: 'h1',
            separator: ';',
            join: ':',
            secret: PADDLE_SECRET,
          },
        },
        actions: save('atelier-relay'),
      },
    ],
  }
}

const MESSAGE_EVENT = JSON.stringify({
  event: 'message_received',
  account_id: 'acc_AtelierMarceau',
  chat_id: 'chat_7Q2w',
  message: 'Bonjour, la table en chêne est-elle disponible en 200 cm ?',
  sender: { attendee_name: 'Claire Marceau' },
})

const INVITATION_EVENT = JSON.stringify({
  event: 'new_relation',
  account_id: 'acc_AtelierMarceau',
  user_full_name: 'Hugo Verlaine',
  user_provider_id: 'ACoAAB1x2y3',
})

/** The first LinkedIn receiver with another `auth` block, for the refusal spec. */
const withInboxAuth = (auth: NonNullable<WebhookTrigger['auth']>): AppEncoded => {
  const app = inboxApp()
  const [first] = app.automations ?? []
  return {
    ...app,
    automations: [
      { ...first!, name: 'linkedin-messages', trigger: { type: 'webhook', method: 'POST', auth } },
    ],
  }
}

test.describe("US-AUTOMATIONS-TRIGGERS-WEBHOOK-SIGNATURES: Verify a Provider's Signature by Naming Its Scheme", () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-001: runs for a base64 digest of the raw body in the declared header, and refuses a hex digest there',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A Shopify orders webhook declaring the base64 scheme
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()
      const order = JSON.stringify({ id: 5_512_348, total_price: '189.00' })

      // WHEN: Shopify posts an order signed the way it signs — base64
      const signed = await postRaw(request, 'shopify-orders', order, {
        'X-Shopify-Hmac-Sha256': hmacBase64(SHOPIFY_SECRET, order),
      })

      // THEN: The order ran the automation and was saved
      expect(signed.status()).toBe(200)
      const saved = await executeQuery("SELECT payload FROM events WHERE source = 'shopify-orders'")
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('189.00')

      // WHEN: The same digest arrives hex-encoded, as the default scheme writes it
      const hex = await postRaw(request, 'shopify-orders', order, {
        'X-Shopify-Hmac-Sha256': hmacHex(SHOPIFY_SECRET, order),
      })

      // THEN: It is refused, and nothing more ran
      expect(hex.status()).toBe(401)
      expect(await runCount(request, 'shopify-orders')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-002: runs for a Stripe-signed event, including when one of several v1 signatures matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A payments webhook declaring the Stripe scheme
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()

      // WHEN: Stripe posts a payment signed over "<t>.<body>"
      const signed = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
        'Stripe-Signature': stripeSignature(PAYMENT_EVENT, nowSeconds()),
      })

      // THEN: The payment ran the automation and was saved
      expect(signed.status()).toBe(200)
      const saved = await executeQuery(
        "SELECT payload FROM events WHERE source = 'stripe-payments'"
      )
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('pi_3Atelier')

      // WHEN: During a secret rotation Stripe sends two v1 signatures — the
      // first from the retired secret, the second from the current one
      const timestamp = nowSeconds()
      const retired = hmacHex('whsec_retiredAtelierSecret', `${timestamp}.${PAYMENT_EVENT}`)
      const current = hmacHex(STRIPE_SECRET, `${timestamp}.${PAYMENT_EVENT}`)
      const rotated = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
        'Stripe-Signature': `t=${timestamp},v1=${retired},v1=${current}`,
      })

      // THEN: The matching entry is enough
      expect(rotated.status()).toBe(200)
      expect(await runCount(request, 'stripe-payments')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-003: answers 401 to a Stripe signature older than the tolerance, running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A payments webhook declaring the Stripe scheme, with the default
      // five-minute tolerance
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()

      // Control: the same event signed now is accepted, so the refusal below
      // is about the timestamp and not about a scheme that accepts nothing
      const fresh = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
        'Stripe-Signature': stripeSignature(PAYMENT_EVENT, nowSeconds()),
      })
      expect(fresh.status()).toBe(200)

      // WHEN: A genuine event signed ten minutes ago is posted again — a
      // captured request replayed by someone who does not hold the secret
      const tenMinutesAgo = nowSeconds() - 600
      const replayed = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
        'Stripe-Signature': stripeSignature(PAYMENT_EVENT, tenMinutesAgo),
      })

      // THEN: The valid-but-stale signature is refused, and only the control ran
      expect(replayed.status()).toBe(401)
      expect(await runCount(request, 'stripe-payments')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-004: answers 401 to a Stripe signature computed over another body, running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A payments webhook declaring the Stripe scheme
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()

      // Control: the signature is accepted with the body it was computed over
      const timestamp = nowSeconds()
      const genuine = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
        'Stripe-Signature': stripeSignature(PAYMENT_EVENT, timestamp),
      })
      expect(genuine.status()).toBe(200)

      // WHEN: The same fresh signature arrives with a body that is not the one
      // it signs — the amount was changed in transit
      const tampered = PAYMENT_EVENT.replace('18900', '1890000')
      const response = await postRaw(request, 'stripe-payments', tampered, {
        'Stripe-Signature': stripeSignature(PAYMENT_EVENT, timestamp),
      })

      // THEN: The request is refused, and only the control ran
      expect(response.status()).toBe(401)
      expect(await runCount(request, 'stripe-payments')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-005: runs for a Slack-signed request and refuses the same request past the tolerance',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A Slack events webhook declaring the Slack scheme
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()
      const message = JSON.stringify({
        type: 'event_callback',
        event: { type: 'message', channel: 'C024BE91L', text: 'Commande 4412 livrée' },
      })

      // WHEN: Slack posts an event signed over "v0:<timestamp>:<body>"
      const fresh = await postRaw(
        request,
        'slack-commands',
        message,
        slackHeaders(message, nowSeconds())
      )

      // THEN: The event ran the automation and was saved
      expect(fresh.status()).toBe(200)
      const saved = await executeQuery("SELECT payload FROM events WHERE source = 'slack-commands'")
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('Commande 4412')

      // WHEN: The same message arrives with a correct signature over a
      // timestamp six minutes old
      const stale = await postRaw(
        request,
        'slack-commands',
        message,
        slackHeaders(message, nowSeconds() - 360)
      )

      // THEN: It is refused as a replay, and nothing more ran
      expect(stale.status()).toBe(401)
      expect(await runCount(request, 'slack-commands')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-006: runs for a Svix-signed request with a whsec secret, and refuses a replay under another message id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A user-sync webhook from a Svix sender (Clerk), whose secret is
      // `whsec_` followed by the base64 of the signing key
      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()
      const userCreated = JSON.stringify({
        type: 'user.created',
        data: {
          id: 'user_2Atelier',
          email_addresses: [{ email_address: 'claire@atelier.example' }],
        },
      })
      const timestamp = nowSeconds()
      const headers = svixHeaders(userCreated, 'msg_2AtelierA1', timestamp)

      // WHEN: The sender posts it with an unrelated signature listed first,
      // as Svix does while a secret is being rotated
      const signed = await postRaw(request, 'clerk-users', userCreated, {
        ...headers,
        'svix-signature': `v1,${hmacBase64('other-key', 'x')} ${headers['svix-signature']}`,
      })

      // THEN: The decoded key verified it, and the user was saved
      expect(signed.status()).toBe(200)
      const saved = await executeQuery("SELECT payload FROM events WHERE source = 'clerk-users'")
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('claire@atelier.example')

      // WHEN: The captured signature is replayed under another message id —
      // the id is part of what Svix signs
      const replayed = await postRaw(request, 'clerk-users', userCreated, {
        ...headers,
        'svix-id': 'msg_2AtelierB2',
      })

      // THEN: It is refused, and nothing more ran
      expect(replayed.status()).toBe(401)
      expect(await runCount(request, 'clerk-users')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-007: refuses to start an app declaring a header, prefix or algorithm beside a named scheme',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A Stripe webhook that also names a header — which the Stripe
      // scheme would ignore, so the operator believes a check that never runs
      const app = signedApp()
      const misconfigured: AppEncoded = {
        ...app,
        automations: [
          {
            name: 'stripe-payments',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: {
                type: 'hmac',
                scheme: 'stripe',
                secret: STRIPE_SECRET,
                header: 'X-Stripe-Signature',
              },
            },
            actions: [
              {
                name: 'save',
                type: 'record',
                operator: 'create',
                props: { table: 'events', data: { source: 'stripe-payments' } },
              },
            ],
          },
        ],
      }

      // WHEN / THEN: The app is refused before it starts, naming the
      // automation and the property the scheme does not take
      await expect(startServerWithSchema(misconfigured)).rejects.toThrow(
        /stripe-payments[\s\S]*header/
      )
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION: webhooks from Stripe, Slack, Shopify and Svix senders are verified by naming their scheme',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-007: Refuse a header beside a named scheme', async () => {
        const app = signedApp()
        await expect(
          startServerWithSchema({
            ...app,
            automations: [
              {
                name: 'stripe-payments',
                trigger: {
                  type: 'webhook',
                  method: 'POST',
                  auth: { type: 'hmac', scheme: 'stripe', secret: STRIPE_SECRET, prefix: 'v1=' },
                },
                actions: [
                  {
                    name: 'save',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'events', data: { source: 'stripe-payments' } },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/stripe-payments[\s\S]*prefix/)
      })

      await startServerWithSchema(signedApp())
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-001: Verify a base64 digest', async () => {
        const order = JSON.stringify({ id: 5_512_348, total_price: '189.00' })
        const signed = await postRaw(request, 'shopify-orders', order, {
          'X-Shopify-Hmac-Sha256': hmacBase64(SHOPIFY_SECRET, order),
        })
        expect(signed.status()).toBe(200)
        const hex = await postRaw(request, 'shopify-orders', order, {
          'X-Shopify-Hmac-Sha256': hmacHex(SHOPIFY_SECRET, order),
        })
        expect(hex.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-002: Verify a Stripe signature', async () => {
        const signed = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
          'Stripe-Signature': stripeSignature(PAYMENT_EVENT, nowSeconds()),
        })
        expect(signed.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-003: Refuse a stale Stripe signature', async () => {
        const replayed = await postRaw(request, 'stripe-payments', PAYMENT_EVENT, {
          'Stripe-Signature': stripeSignature(PAYMENT_EVENT, nowSeconds() - 600),
        })
        expect(replayed.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-004: Refuse a tampered body', async () => {
        const response = await postRaw(
          request,
          'stripe-payments',
          PAYMENT_EVENT.replace('18900', '1890000'),
          { 'Stripe-Signature': stripeSignature(PAYMENT_EVENT, nowSeconds()) }
        )
        expect(response.status()).toBe(401)
        expect(await runCount(request, 'stripe-payments')).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-005: Verify a Slack signature', async () => {
        const message = JSON.stringify({ type: 'event_callback', event: { type: 'message' } })
        const fresh = await postRaw(
          request,
          'slack-commands',
          message,
          slackHeaders(message, nowSeconds())
        )
        expect(fresh.status()).toBe(200)
        const stale = await postRaw(
          request,
          'slack-commands',
          message,
          slackHeaders(message, nowSeconds() - 360)
        )
        expect(stale.status()).toBe(401)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-006: Verify a Svix signature', async () => {
        const userCreated = JSON.stringify({ type: 'user.created', data: { id: 'user_2Atelier' } })
        const headers = svixHeaders(userCreated, 'msg_2AtelierA1', nowSeconds())
        const signed = await postRaw(request, 'clerk-users', userCreated, headers)
        expect(signed.status()).toBe(200)
        const replayed = await postRaw(request, 'clerk-users', userCreated, {
          ...headers,
          'svix-id': 'msg_2AtelierB2',
        })
        expect(replayed.status()).toBe(401)
        expect(await runCount(request, 'clerk-users')).toBe(1)
      })

      // ── Story 2: APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-2: webhooks from Calendly and Paddle are verified by naming their header and format', async () => {
          // The steps below boot their own app; this marks where the story starts.
          expect(timestampedApp().automations).toHaveLength(2)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-012: Refuse hmac-timestamp without a header', async () => {
          const app = timestampedApp()
          await expect(
            startServerWithSchema({
              ...app,
              automations: [
                {
                  name: 'calendly-bookings',
                  trigger: {
                    type: 'webhook',
                    method: 'POST',
                    auth: {
                      type: 'hmac',
                      scheme: 'hmac-timestamp',
                      format: 't=<ts>,v1=<sig>',
                      secret: CALENDLY_KEY,
                    },
                  },
                  actions: [
                    {
                      name: 'save',
                      type: 'record',
                      operator: 'create',
                      props: { table: 'events', data: { source: 'calendly-bookings' } },
                    },
                  ],
                },
              ],
            })
          ).rejects.toThrow(/calendly-bookings[\s\S]*header/)
        })

        await startServerWithSchema(timestampedApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-008: Verify a Calendly signature', async () => {
          const signed = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
            'Calendly-Webhook-Signature': calendlySignature(BOOKING_EVENT, nowSeconds()),
          })
          expect(signed.status()).toBe(200)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-009: Refuse another secret', async () => {
          const forged = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
            'Calendly-Webhook-Signature': calendlySignature(BOOKING_EVENT, nowSeconds(), 'forged'),
          })
          expect(forged.status()).toBe(401)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-010: Refuse a stale signature', async () => {
          const stale = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
            'Calendly-Webhook-Signature': calendlySignature(BOOKING_EVENT, nowSeconds() - 240),
          })
          expect(stale.status()).toBe(401)
          expect(await runCount(request, 'calendly-bookings')).toBe(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-011: Honour the header and the format', async () => {
          const wrongHeader = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
            'Stripe-Signature': calendlySignature(BOOKING_EVENT, nowSeconds()),
          })
          expect(wrongHeader.status()).toBe(401)
          const paddle = await postRaw(request, 'paddle-subscriptions', SUBSCRIPTION_EVENT, {
            'Paddle-Signature': paddleSignature(SUBSCRIPTION_EVENT, nowSeconds()),
          })
          expect(paddle.status()).toBe(200)
        })
      }

      // ── Story 3: APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-3: webhooks from an inbox relay and a custom relay are verified by a preset or a spelled-out layout', async () => {
          // The steps below boot their own app; this marks where the story starts.
          expect(inboxApp().automations).toHaveLength(3)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-016: Refuse a format beside spelled-out keys', async () => {
          await expect(
            startServerWithSchema(
              withInboxAuth({
                type: 'hmac',
                scheme: 'hmac-timestamp',
                header: 'inbox-signature',
                format: 't=<ts>,v0=<sig>',
                timestampKey: 't',
                signatureKey: 'v0',
                secret: INBOX_SECRET,
              })
            )
          ).rejects.toThrow(/linkedin-messages[\s\S]*timestampKey/)
        })

        await startServerWithSchema(inboxApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-013: Verify the v0 preset', async () => {
          const now = nowSeconds()
          const signed = await postRaw(request, 'linkedin-messages', MESSAGE_EVENT, {
            'inbox-signature': inboxSignature(MESSAGE_EVENT, now),
          })
          expect(signed.status()).toBe(200)
          const wrongTag = await postRaw(request, 'linkedin-messages', MESSAGE_EVENT, {
            'inbox-signature': inboxSignature(MESSAGE_EVENT, now, 'v1'),
          })
          expect(wrongTag.status()).toBe(401)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-014: Verify spelled-out keys and refuse a replay', async () => {
          const now = nowSeconds()
          const signed = await postRaw(request, 'linkedin-invitations', INVITATION_EVENT, {
            'inbox-signature': inboxSignature(INVITATION_EVENT, now),
          })
          expect(signed.status()).toBe(200)
          const stale = await postRaw(request, 'linkedin-invitations', INVITATION_EVENT, {
            'inbox-signature': inboxSignature(INVITATION_EVENT, now - 180),
          })
          expect(stale.status()).toBe(401)
          expect(await runCount(request, 'linkedin-invitations')).toBe(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-015: Honour the separator and the join', async () => {
          const now = nowSeconds()
          const relayed = await postRaw(request, 'atelier-relay', SUBSCRIPTION_EVENT, {
            'X-Relay-Signature': paddleSignature(SUBSCRIPTION_EVENT, now),
          })
          expect(relayed.status()).toBe(200)
          const wrongJoin = await postRaw(request, 'atelier-relay', SUBSCRIPTION_EVENT, {
            'X-Relay-Signature': `ts=${now};h1=${hmacHex(PADDLE_SECRET, `${now}.${SUBSCRIPTION_EVENT}`)}`,
          })
          expect(wrongJoin.status()).toBe(401)
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-008: runs for a Calendly delivery signed with hmac-timestamp in the header it names, including when one of several v1 signatures matches',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A booking receiver verifying Calendly-Webhook-Signature
      await startServerWithSchema(timestampedApp())
      await createAuthenticatedAdmin()
      const now = nowSeconds()

      // WHEN: Calendly delivers a booking signed with the current key, the
      // header also carrying a v1 from a rotated-out key
      const response = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
        'Calendly-Webhook-Signature': `${calendlySignature(BOOKING_EVENT, now, 'old-calendly-key')},v1=${hmacHex(CALENDLY_KEY, `${now}.${BOOKING_EVENT}`)}`,
      })

      // THEN: The delivery is accepted and the automation saved it
      expect(response.status()).toBe(200)
      await expect(async () => {
        const rows = await executeQuery(
          "SELECT payload FROM events WHERE source = 'calendly-bookings'"
        )
        expect(rows.rowCount).toBe(1)
        expect(String(rows.rows[0].payload)).toContain('claire.marceau@atelier-marceau.example')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-009: answers 401 to an hmac-timestamp signature made with another secret, running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The booking receiver
      await startServerWithSchema(timestampedApp())
      await createAuthenticatedAdmin()

      // WHEN: A delivery is signed with a key that is not the configured one
      const response = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
        'Calendly-Webhook-Signature': calendlySignature(
          BOOKING_EVENT,
          nowSeconds(),
          'someone-elses-signing-key'
        ),
      })

      // THEN: Refused, and no run was created
      expect(response.status()).toBe(401)
      expect(await runCount(request, 'calendly-bookings')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-010: answers 401 to an hmac-timestamp signature older than its tolerance, running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The booking receiver, whose tolerance is 180 seconds
      await startServerWithSchema(timestampedApp())
      await createAuthenticatedAdmin()

      // WHEN: A correctly signed delivery is replayed four minutes later
      const response = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
        'Calendly-Webhook-Signature': calendlySignature(BOOKING_EVENT, nowSeconds() - 240),
      })

      // THEN: Refused as a replay, however valid its signature
      expect(response.status()).toBe(401)
      expect(await runCount(request, 'calendly-bookings')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-011: reads the hmac-timestamp signature only from the header it names, in the format it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: The booking receiver and a Paddle receiver
      await startServerWithSchema(timestampedApp())
      await createAuthenticatedAdmin()
      const now = nowSeconds()

      // WHEN: A valid Calendly signature arrives under Stripe's header name
      const wrongHeader = await postRaw(request, 'calendly-bookings', BOOKING_EVENT, {
        'Stripe-Signature': calendlySignature(BOOKING_EVENT, now),
      })

      // THEN: Refused — the configured header is the only one read
      expect(wrongHeader.status()).toBe(401)

      // WHEN: Paddle signs `<ts>:<body>` in its own layout and header
      const paddle = await postRaw(request, 'paddle-subscriptions', SUBSCRIPTION_EVENT, {
        'Paddle-Signature': paddleSignature(SUBSCRIPTION_EVENT, now),
      })

      // THEN: Accepted
      expect(paddle.status()).toBe(200)

      // WHEN: The same Paddle digest is laid out the Stripe way instead
      const wrongFormat = await postRaw(request, 'paddle-subscriptions', SUBSCRIPTION_EVENT, {
        'Paddle-Signature': `t=${now},v1=${hmacHex(PADDLE_SECRET, `${now}:${SUBSCRIPTION_EVENT}`)}`,
      })

      // THEN: Refused — the format decides how the header is read
      expect(wrongFormat.status()).toBe(401)
      expect(await runCount(request, 'calendly-bookings')).toBe(0)
      expect(await runCount(request, 'paddle-subscriptions')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-012: refuses to start an app declaring hmac-timestamp without a header or a format, or a format beside another scheme',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Three receivers, each missing or misplacing one property
      // WHEN / THEN: No header — refused, naming the automation and `header`
      await expect(
        startServerWithSchema(
          withAuth({
            type: 'hmac',
            scheme: 'hmac-timestamp',
            format: 't=<ts>,v1=<sig>',
            secret: CALENDLY_KEY,
          })
        )
      ).rejects.toThrow(/calendly-bookings[\s\S]*header/)

      // WHEN / THEN: No format — refused, naming `format`
      await expect(
        startServerWithSchema(
          withAuth({
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'Calendly-Webhook-Signature',
            secret: CALENDLY_KEY,
          })
        )
      ).rejects.toThrow(/calendly-bookings[\s\S]*format/)

      // WHEN / THEN: A format beside the Stripe scheme — refused, naming `format`
      await expect(
        startServerWithSchema(
          withAuth({
            type: 'hmac',
            scheme: 'stripe',
            format: 't=<ts>,v1=<sig>',
            secret: STRIPE_SECRET,
          })
        )
      ).rejects.toThrow(/calendly-bookings[\s\S]*format/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-013: runs for a delivery signed t=<ts>,v0=<sig> under the format preset, and refuses the same digest under a v1 tag',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A LinkedIn message receiver declaring the v0 preset
      await startServerWithSchema(inboxApp())
      await createAuthenticatedAdmin()
      const now = nowSeconds()

      // WHEN: The relay delivers a message event signed over "<t>.<body>" under v0
      const signed = await postRaw(request, 'linkedin-messages', MESSAGE_EVENT, {
        'inbox-signature': inboxSignature(MESSAGE_EVENT, now),
      })

      // THEN: The event ran the automation and was saved
      expect(signed.status()).toBe(200)
      const saved = await executeQuery(
        "SELECT payload FROM events WHERE source = 'linkedin-messages'"
      )
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('table en chêne')

      // WHEN: The same valid digest arrives under the v1 tag Stripe uses
      const wrongTag = await postRaw(request, 'linkedin-messages', MESSAGE_EVENT, {
        'inbox-signature': inboxSignature(MESSAGE_EVENT, now, 'v1'),
      })

      // THEN: Refused — the preset reads only v0 entries — and nothing more ran
      expect(wrongTag.status()).toBe(401)
      expect(await runCount(request, 'linkedin-messages')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-014: runs for a delivery verified by a layout spelled out with timestampKey and signatureKey, and refuses it past the tolerance or with another body',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An invitation receiver naming the keys t and v0, separator and
      // join left to their defaults, with a two-minute tolerance
      await startServerWithSchema(inboxApp())
      await createAuthenticatedAdmin()
      const now = nowSeconds()

      // WHEN: The relay delivers an accepted invitation, signed now
      const signed = await postRaw(request, 'linkedin-invitations', INVITATION_EVENT, {
        'inbox-signature': inboxSignature(INVITATION_EVENT, now),
      })

      // THEN: It ran the automation and was saved
      expect(signed.status()).toBe(200)
      const saved = await executeQuery(
        "SELECT payload FROM events WHERE source = 'linkedin-invitations'"
      )
      expect(saved.rows).toHaveLength(1)
      expect(String(saved.rows[0]!['payload'])).toContain('Hugo Verlaine')

      // WHEN: A genuine signature from three minutes ago is replayed
      const stale = await postRaw(request, 'linkedin-invitations', INVITATION_EVENT, {
        'inbox-signature': inboxSignature(INVITATION_EVENT, now - 180),
      })

      // THEN: Refused as a replay, however valid its signature
      expect(stale.status()).toBe(401)

      // WHEN: A fresh signature arrives with a body it does not sign
      const tampered = await postRaw(
        request,
        'linkedin-invitations',
        INVITATION_EVENT.replace('Hugo Verlaine', 'Mallory'),
        { 'inbox-signature': inboxSignature(INVITATION_EVENT, now) }
      )

      // THEN: Refused, and only the first delivery ran
      expect(tampered.status()).toBe(401)
      expect(await runCount(request, 'linkedin-invitations')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-015: reads a spelled-out layout with the separator and the join it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A relay receiver whose header is `ts=<t>;h1=<hex of "<t>:<body>">`
      await startServerWithSchema(inboxApp())
      await createAuthenticatedAdmin()
      const now = nowSeconds()

      // WHEN: The relay signs `<t>:<body>` and lays the entries out with `;`
      const relayed = await postRaw(request, 'atelier-relay', SUBSCRIPTION_EVENT, {
        'X-Relay-Signature': paddleSignature(SUBSCRIPTION_EVENT, now),
      })

      // THEN: Accepted
      expect(relayed.status()).toBe(200)

      // WHEN: The same entries arrive separated by `,` instead
      const wrongSeparator = await postRaw(request, 'atelier-relay', SUBSCRIPTION_EVENT, {
        'X-Relay-Signature': `ts=${now},h1=${hmacHex(PADDLE_SECRET, `${now}:${SUBSCRIPTION_EVENT}`)}`,
      })

      // THEN: Refused — the separator decides how the header is split
      expect(wrongSeparator.status()).toBe(401)

      // WHEN: The signature is computed over `<t>.<body>` instead of `<t>:<body>`
      const wrongJoin = await postRaw(request, 'atelier-relay', SUBSCRIPTION_EVENT, {
        'X-Relay-Signature': `ts=${now};h1=${hmacHex(PADDLE_SECRET, `${now}.${SUBSCRIPTION_EVENT}`)}`,
      })

      // THEN: Refused — the join decides which string was signed — and only
      // the first delivery ran
      expect(wrongJoin.status()).toBe(401)
      expect(await runCount(request, 'atelier-relay')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-016: refuses to start an app declaring a format beside spelled-out keys, one key without the other, or a key beside another scheme',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Receivers each declaring the layout twice, half, or where no
      // layout is read
      // WHEN / THEN: A preset AND keys — refused, naming both
      await expect(
        startServerWithSchema(
          withInboxAuth({
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'inbox-signature',
            format: 't=<ts>,v0=<sig>',
            timestampKey: 't',
            signatureKey: 'v0',
            secret: INBOX_SECRET,
          })
        )
      ).rejects.toThrow(
        /linkedin-messages[\s\S]*format[\s\S]*timestampKey|linkedin-messages[\s\S]*timestampKey[\s\S]*format/
      )

      // WHEN / THEN: A timestamp key with no signature key — refused, naming `signatureKey`
      await expect(
        startServerWithSchema(
          withInboxAuth({
            type: 'hmac',
            scheme: 'hmac-timestamp',
            header: 'inbox-signature',
            timestampKey: 't',
            secret: INBOX_SECRET,
          })
        )
      ).rejects.toThrow(/linkedin-messages[\s\S]*signatureKey/)

      // WHEN / THEN: A signature key beside the Stripe scheme — refused, naming it
      await expect(
        startServerWithSchema(
          withInboxAuth({
            type: 'hmac',
            scheme: 'stripe',
            signatureKey: 'v0',
            secret: STRIPE_SECRET,
          })
        )
      ).rejects.toThrow(/linkedin-messages[\s\S]*signatureKey/)

      // WHEN / THEN: A join beside the hex scheme, which signs no timestamp
      await expect(
        startServerWithSchema(
          withInboxAuth({
            type: 'hmac',
            secret: INBOX_SECRET,
            header: 'X-Signature',
            join: ':',
          })
        )
      ).rejects.toThrow(/linkedin-messages[\s\S]*join/)
    }
  )
})
