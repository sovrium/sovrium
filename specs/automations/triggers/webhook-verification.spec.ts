/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the webhook verification handshake (Meta `hub.challenge`)
 *
 * Source: docs/user-stories/as-developer/automations/triggers/webhook-verification.md
 * User Story: US-AUTOMATIONS-TRIGGERS-WEBHOOK-VERIFICATION
 * Decision: DEC-158
 *
 * Meta subscribes a webhook only after a GET that echoes `hub.challenge`
 * back. Every spec asserts the NUMBER OF RUNS as well as the answer: a
 * handshake that ran the automation would answer correctly and still create a
 * lead from an empty body on every subscription check.
 */

const VERIFY_TOKEN = 'atelier-marceau-meta-verify-7f3a'
const APP_SECRET = 'atelier-marceau-meta-app-secret'

/** A lead-ads webhook: Meta handshake, Meta signature, one saved record. */
const leadsApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] } as const,
  tables: [
    { id: 1, name: 'leads', fields: [{ id: 1, name: 'payload', type: 'long-text' as const }] },
  ],
  automations: [
    {
      name: 'facebook-leads',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        verification: { style: 'meta' as const, verifyToken: VERIFY_TOKEN },
        auth: {
          type: 'hmac' as const,
          secret: APP_SECRET,
          header: 'X-Hub-Signature-256',
          prefix: 'sha256=',
        },
      },
      actions: [
        {
          name: 'saveLead',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'leads', data: { payload: '{{json trigger.data.body.entry}}' } },
        },
      ],
    },
  ],
}

/** How many runs the webhook automation has — the handshake must add none. */
async function runCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/api/automations/runs?automationName=facebook-leads')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly runs: readonly unknown[] }).runs.length
}

const handshake = (params: Readonly<Record<string, string>>): string =>
  `/api/automations/facebook-leads/webhook?${new URLSearchParams(params).toString()}`

test.describe("US-AUTOMATIONS-TRIGGERS-WEBHOOK-VERIFICATION: Answer a Provider's Subscription Handshake", () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-001: answers a handshake with the right verify token with the challenge as plain text, running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A lead-ads webhook declaring Meta's handshake
      await startServerWithSchema(leadsApp)
      await createAuthenticatedAdmin()

      // WHEN: Meta sends its subscription check
      const response = await request.get(
        handshake({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '1158201444',
        })
      )

      // THEN: The answer is 200 with the challenge, verbatim, as plain text —
      // not JSON-quoted, which Meta would reject
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('text/plain')
      expect(await response.text()).toBe('1158201444')

      // THEN: The check did not run the automation
      expect(await runCount(request)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-002: answers 404 to a handshake with a wrong verify token, echoing nothing and running nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A lead-ads webhook declaring Meta's handshake
      await startServerWithSchema(leadsApp)
      await createAuthenticatedAdmin()

      // Positive control: the right token IS answered, so the 404 below is
      // about the token and not about a route that answers nothing
      const control = await request.get(
        handshake({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '42',
        })
      )
      expect(control.status()).toBe(200)

      // WHEN: Someone else tries to subscribe the endpoint with a guessed token
      const response = await request.get(
        handshake({
          'hub.mode': 'subscribe',
          'hub.verify_token': 'guessed-token',
          'hub.challenge': '9876543210',
        })
      )

      // THEN: 404 — the same answer as an endpoint that does not exist — with
      // the challenge nowhere in the body, and no run
      expect(response.status()).toBe(404)
      expect(await response.text()).not.toContain('9876543210')
      expect(await runCount(request)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-003: answers 404 to a handshake whose mode is not subscribe',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: A lead-ads webhook declaring Meta's handshake
      await startServerWithSchema(leadsApp)
      await createAuthenticatedAdmin()

      // Positive control: `subscribe` with the right token is answered
      const control = await request.get(
        handshake({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '42',
        })
      )
      expect(control.status()).toBe(200)

      // WHEN: The right token arrives with another mode
      const response = await request.get(
        handshake({
          'hub.mode': 'unsubscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '555',
        })
      )

      // THEN: It is not echoed
      expect(response.status()).toBe(404)
      expect(await response.text()).not.toContain('555')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-004: still runs the automation for a signed event posted to the same webhook',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The webhook, subscribed through the handshake
      await startServerWithSchema(leadsApp)
      await createAuthenticatedAdmin()
      const subscribed = await request.get(
        handshake({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '42',
        })
      )
      expect(subscribed.status()).toBe(200)

      // WHEN: Meta posts a lead, signed with the app secret
      const body = JSON.stringify({
        object: 'page',
        entry: [{ id: '104857', changes: [{ field: 'leadgen', value: { leadgen_id: '4455' } }] }],
      })
      const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`
      const response = await request.post('/api/automations/facebook-leads/webhook', {
        data: Buffer.from(body),
        headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
      })

      // THEN: The event ran the automation once and the lead was saved
      expect(response.status()).toBe(200)
      expect(await runCount(request)).toBe(1)
      const leads = await executeQuery('SELECT payload FROM leads')
      expect(leads.rows).toHaveLength(1)
      expect(String(leads.rows[0]!['payload'])).toContain('4455')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-005: the automation listing an admin reads redacts the verify token and a top-level signing secret, as it redacts the auth block',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: the lead-ads webhook beside a payments webhook whose signing
      // secret is written at the top of its trigger — both literal values,
      // as an author pasting them from a provider console would write them
      const STRIPE_SECRET = 'whsec_atelier_marceau_51Hq8x'
      await startServerWithSchema({
        ...leadsApp,
        automations: [
          ...leadsApp.automations,
          {
            name: 'stripe-payments',
            trigger: { type: 'webhook' as const, method: 'POST' as const, secret: STRIPE_SECRET },
            actions: [
              {
                name: 'saveLead',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'leads', data: { payload: '{{json trigger.data.body}}' } },
              },
            ],
          },
        ],
      })
      // The reader is an admin: she is the one reader the listing shows a
      // webhook automation to, so the redaction is judged where it can fail.
      await createAuthenticatedAdmin({
        email: 'lea@atelier-marceau.test',
        password: 'AdminPass123!',
        name: 'Léa Fontaine',
      })

      // WHEN: an admin lists the automations
      const response = await request.get('/api/automations')
      expect(response.status()).toBe(200)
      const listing = (await response.json()) as ReadonlyArray<{
        readonly name: string
        readonly trigger: Readonly<Record<string, unknown>>
      }>
      const leads = listing.find((a) => a.name === 'facebook-leads')
      const payments = listing.find((a) => a.name === 'stripe-payments')

      // THEN: no secret value is anywhere in the listing
      const raw = JSON.stringify(listing)
      expect(raw).not.toContain(VERIFY_TOKEN)
      expect(raw).not.toContain(STRIPE_SECRET)
      expect(raw).not.toContain(APP_SECRET)

      // AND: each secret is replaced as the auth block's secret already is,
      // while what is not secret stays readable
      expect((leads?.trigger['auth'] as Record<string, unknown>)['secret']).toBe('[redacted]')
      expect(leads?.trigger['verification']).toEqual({
        style: 'meta',
        verifyToken: '[redacted]',
      })
      expect(payments?.trigger['secret']).toBe('[redacted]')
      expect(payments?.trigger['method']).toBe('POST')
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-REGRESSION: a Meta webhook can be subscribed and then receive signed events',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema(leadsApp)
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-001: Echo the challenge', async () => {
        const response = await request.get(
          handshake({
            'hub.mode': 'subscribe',
            'hub.verify_token': VERIFY_TOKEN,
            'hub.challenge': '1158201444',
          })
        )
        expect(response.status()).toBe(200)
        expect(await response.text()).toBe('1158201444')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-002: Refuse a wrong token', async () => {
        const response = await request.get(
          handshake({
            'hub.mode': 'subscribe',
            'hub.verify_token': 'guessed',
            'hub.challenge': '9',
          })
        )
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-003: Refuse another mode', async () => {
        const response = await request.get(
          handshake({
            'hub.mode': 'unsubscribe',
            'hub.verify_token': VERIFY_TOKEN,
            'hub.challenge': '5',
          })
        )
        expect(response.status()).toBe(404)
        expect(await runCount(request)).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-004: Run a signed event', async () => {
        const body = JSON.stringify({ object: 'page', entry: [{ id: '104857' }] })
        const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`
        const response = await request.post('/api/automations/facebook-leads/webhook', {
          data: Buffer.from(body),
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
        })
        expect(response.status()).toBe(200)
        expect(await runCount(request)).toBe(1)
        const leads = await executeQuery('SELECT payload FROM leads')
        expect(leads.rows).toHaveLength(1)
      })

      // story 2: an admin reads the listing
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-REGRESSION-2: the automation listing never carries a webhook secret', async () => {
        await createAuthenticatedAdmin({
          email: 'lea@atelier-marceau.test',
          password: 'AdminPass123!',
          name: 'Léa Fontaine',
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-005: the verify token is redacted from the listing', async () => {
        const response = await request.get('/api/automations')
        expect(response.status()).toBe(200)
        const raw = await response.text()
        expect(raw).not.toContain(VERIFY_TOKEN)
        expect(raw).not.toContain(APP_SECRET)
      })
    }
  )
})
