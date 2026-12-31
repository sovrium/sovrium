/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, countRunsByName } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for who may reach a function endpoint, and what it answers
 *
 * Source story: docs/user-stories/as-developer/automations/triggers/webhook-function.md
 *   (US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION)
 * Decision: docs/user-stories/decisions.md DEC-1539
 *
 * Parent story: webhook.md, which holds the function endpoint itself (-041 to -046)
 *
 * A freight forwarder publishes its rate function at /fn/rates/quote for a partner's site. These
 * specs hold what that opens and what it does not: the refusals, the cross-site judgement limited
 * to declared paths, the headers the engine answers itself, and the calls held at once.
 */

test.use({ serverMode: 'inprocess' })

/** The token the forwarder shares with its one partner. */
const PARTNER_TOKEN = 'fwd_partner_3c81e9d07a54'

/** The partner's site, the one origin the rate function is opened to. */
const PARTNER_ORIGIN = 'https://shop.partner-freight.example'

/** A canonical origin that is not loopback, so the cross-site guard is armed. */
const PUBLIC_ORIGIN = 'https://rates.forwarder.example'

/** The rate function, guarded by the shared token and opened to the partner's site. */
const partnerRatesApp = {
  name: 'forwarder-rates',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'PARTNER_RATES_TOKEN', required: false, default: PARTNER_TOKEN }],
  automations: [
    {
      name: 'quote-rate',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        path: 'rates/quote',
        auth: { type: 'bearer' as const, token: '$env.PARTNER_RATES_TOKEN' },
        cors: { origins: [PARTNER_ORIGIN] },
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
}

/** A public quote function whose code step takes `waitMs` before it prices the parcel. */
const slowQuoteApp = (waitMs: number) => ({
  name: 'forwarder-rates',
  automations: [
    {
      name: 'carrier-quote',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        path: 'rates/carrier',
        auth: { type: 'public' as const },
      },
      actions: [
        {
          name: 'askCarrier',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: {},
            code: `async function execute(context: CodeContext) { await new Promise((resolve) => setTimeout(resolve, ${String(waitMs)})); return { rate: 3.9 } }`,
          },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { rate: '{{askCarrier.rate}}' } },
        },
      ],
    },
  ],
})

/** A site whose opening-hours page lives under /fn, and which declares no function endpoint. */
const menuSiteApp = {
  name: 'bistro-site',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'functions-menu',
      path: '/fn/menu',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Private functions menu' },
      ],
    },
  ],
}

/** `sovrium validate` on a config written to a temp file: its exit code and everything it printed. */
const validateConfig = async (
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

/** The public quote function, its answer declaring one more header. */
const quoteAnswering = (headers: Readonly<Record<string, string>>, path?: string) => ({
  name: 'forwarder-rates',
  automations: [
    {
      name: 'quote-rate',
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        ...(path === undefined ? {} : { path, auth: { type: 'public' as const } }),
      },
      actions: [
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, headers, body: { rate: 4.2 } },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION: A function endpoint that only the callers I meant can reach', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-001: a function endpoint answers a wrong shared secret with 401 and a preflight naming a declared origin with 204 whatever its auth, and neither starts a run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the forwarder's rate function, guarded by the token shared with
      // its partner and opened to the partner's site
      const server = await startServerWithSchema(partnerRatesApp)

      // WHEN: a caller presents a token that is not the partner's
      const wrongToken = await request.post('/fn/rates/quote', {
        headers: { Authorization: 'Bearer fwd_partner_000000000000' },
        data: { weightKg: 4, zone: 'EU' },
      })
      // THEN: it is refused as a wrong shared secret, as on every webhook
      expect(wrongToken.status()).toBe(401)

      // WHEN: the partner's site asks the browser's permission to call, with no token
      const preflight = await request.fetch(`${server.url}/fn/rates/quote`, {
        method: 'OPTIONS',
        headers: {
          Origin: PARTNER_ORIGIN,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization, content-type',
        },
      })
      // THEN: the preflight is answered, naming the partner's origin back
      expect(preflight.status()).toBe(204)
      expect(preflight.headers()['access-control-allow-origin']).toBe(PARTNER_ORIGIN)

      // AND: neither request started a run
      expect(await countRunsByName(executeQuery, 'quote-rate')).toBe(0)

      // WHEN (control): the partner calls with its token
      const partner = await request.post('/fn/rates/quote', {
        headers: { Authorization: `Bearer ${PARTNER_TOKEN}` },
        data: { weightKg: 4, zone: 'EU' },
      })
      // THEN: the function answers and one run is recorded
      expect(partner.status()).toBe(200)
      expect(await countRunsByName(executeQuery, 'quote-rate')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-002: on a public deployment declaring no function endpoint, a signed-in visitor following a link from another site to a page under /fn is served the page',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, signUp }) => {
      // GIVEN: a public bistro site whose menu page lives at /fn/menu, with no
      // function endpoint declared, and a reader signed in to it
      await startServerWithSchema(menuSiteApp, { env: { BASE_URL: PUBLIC_ORIGIN } })
      await signUp({
        name: 'Lucia Ferrante',
        email: 'lucia.ferrante@example.com',
        password: 'Basil-Terrace-58!',
      })
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const openMenu = (headers: Readonly<Record<string, string>>) =>
        request.get('/fn/menu', { headers })

      // WHEN (control): she opens the menu from the site's own pages
      const fromSite = await openMenu({
        cookie,
        origin: PUBLIC_ORIGIN,
        'sec-fetch-site': 'same-origin',
      })
      // THEN: the page is served
      expect(fromSite.status()).toBe(200)
      expect(await fromSite.text()).toContain('Private functions menu')

      // WHEN: she follows a link to it from a food blog, a top-level navigation
      // her browser marks cross-site, with her cookie
      const fromBlog = await openMenu({ cookie, 'sec-fetch-site': 'cross-site' })

      // THEN: the page is served as any page is
      expect(fromBlog.status()).toBe(200)
      expect(await fromBlog.text()).toContain('Private functions menu')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-003: a function answer carries X-Content-Type-Options nosniff and Cross-Origin-Resource-Policy same-origin, and sovrium validate refuses a function answer declaring Cross-Origin-Resource-Policy, naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the rate function, answering with no header of its own
      await startServerWithSchema(partnerRatesApp)

      // WHEN: the partner calls it
      const answer = await request.post('/fn/rates/quote', {
        headers: { Authorization: `Bearer ${PARTNER_TOKEN}` },
        data: { weightKg: 9, zone: 'EU' },
      })

      // THEN: the engine's own headers are on the answer
      expect(answer.status()).toBe(200)
      expect(answer.headers()['x-content-type-options']).toBe('nosniff')
      expect(answer.headers()['cross-origin-resource-policy']).toBe('same-origin')

      // WHEN: a function's answer declares the resource policy itself
      const declared = await validateConfig(
        quoteAnswering({ 'Cross-Origin-Resource-Policy': 'cross-origin' }, 'rates/quote')
      )
      // THEN: it is refused, naming the header
      expect(declared.exitCode).toBe(1)
      expect(declared.output).toContain('Cross-Origin-Resource-Policy')

      // WHEN (control): the same answer on a webhook without path
      const plainWebhook = await validateConfig(
        quoteAnswering({ 'Cross-Origin-Resource-Policy': 'cross-origin' })
      )
      // THEN: it validates, unchanged
      expect(plainWebhook.exitCode, plainWebhook.output).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-004: a function endpoint holding twice its concurrency answers the next call 503 with Retry-After, and the calls it refuses start no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: a public quote function whose carrier takes 4 seconds to answer,
      // on the default concurrency of 5 runs at once
      await startServerWithSchema(slowQuoteApp(4000))

      // WHEN: 14 shops ask for a quote at the same moment
      const answers = await Promise.all(
        Array.from({ length: 14 }, (_, index) =>
          request.post('/fn/rates/carrier', {
            data: { weightKg: 3 + index, zone: 'EU' },
            timeout: 60_000,
          })
        )
      )
      const statuses = answers.map((answer) => answer.status())

      // THEN: the calls past twice the concurrency are refused with 503 and a Retry-After
      const refused = answers.filter((answer) => answer.status() === 503)
      expect(refused.length).toBeGreaterThanOrEqual(4)
      refused.forEach((answer) => {
        expect(Number(answer.headers()['retry-after'])).toBeGreaterThan(0)
      })
      // AND: every other call was answered by the function
      expect(statuses.filter((status) => status !== 503).every((status) => status === 200)).toBe(
        true
      )
      // AND: only the answered calls started a run
      expect(await countRunsByName(executeQuery, 'carrier-quote')).toBe(
        statuses.filter((status) => status === 200).length
      )
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-REGRESSION: a partner site calls a function endpoint, and every refusal around it holds',
    { tag: ['@regression', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, executeQuery, signUp }) => {
      test.setTimeout(90_000)
      const server = await startServerWithSchema(partnerRatesApp)

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-001: a wrong shared secret is 401 and a declared preflight is 204, neither runs', async () => {
        const wrongToken = await request.post('/fn/rates/quote', {
          headers: { Authorization: 'Bearer fwd_partner_000000000000' },
          data: { weightKg: 4, zone: 'EU' },
        })
        expect(wrongToken.status()).toBe(401)
        const preflight = await request.fetch(`${server.url}/fn/rates/quote`, {
          method: 'OPTIONS',
          headers: { Origin: PARTNER_ORIGIN, 'Access-Control-Request-Method': 'POST' },
        })
        expect(preflight.status()).toBe(204)
        expect(await countRunsByName(executeQuery, 'quote-rate')).toBe(0)
        const partner = await request.post('/fn/rates/quote', {
          headers: { Authorization: `Bearer ${PARTNER_TOKEN}` },
          data: { weightKg: 4, zone: 'EU' },
        })
        expect(partner.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-003: a function answer carries nosniff and a same-origin resource policy, and validate refuses one declaring the policy', async () => {
        const answer = await request.post('/fn/rates/quote', {
          headers: { Authorization: `Bearer ${PARTNER_TOKEN}` },
          data: { weightKg: 9, zone: 'EU' },
        })
        expect(answer.status()).toBe(200)
        expect(answer.headers()['x-content-type-options']).toBe('nosniff')
        expect(answer.headers()['cross-origin-resource-policy']).toBe('same-origin')
        const declared = await validateConfig(
          quoteAnswering({ 'Cross-Origin-Resource-Policy': 'cross-origin' }, 'rates/quote')
        )
        expect(declared.exitCode).toBe(1)
        expect(declared.output).toContain('Cross-Origin-Resource-Policy')
        const plainWebhook = await validateConfig(
          quoteAnswering({ 'Cross-Origin-Resource-Policy': 'cross-origin' })
        )
        expect(plainWebhook.exitCode, plainWebhook.output).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-002: a page under /fn of an app with no function endpoint is served to a cross-site link', async () => {
        // Reboot: a public site keeping a page under /fn, no function endpoint
        await startServerWithSchema(menuSiteApp, { env: { BASE_URL: PUBLIC_ORIGIN } })
        await signUp({
          name: 'Lucia Ferrante',
          email: 'lucia.ferrante@example.com',
          password: 'Basil-Terrace-58!',
        })
        const cookie = (await page.context().cookies())
          .map(({ name, value }) => `${name}=${value}`)
          .join('; ')
        const fromBlog = await request.get('/fn/menu', {
          headers: { cookie, 'sec-fetch-site': 'cross-site' },
        })
        expect(fromBlog.status()).toBe(200)
        expect(await fromBlog.text()).toContain('Private functions menu')
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-004: past twice its concurrency, a function endpoint answers 503 with Retry-After and starts no run', async () => {
        // Reboot: a public quote function whose carrier takes 4 seconds, default concurrency 5
        await startServerWithSchema(slowQuoteApp(4000), { freshDatabase: true })
        const answers = await Promise.all(
          Array.from({ length: 14 }, (_, index) =>
            request.post('/fn/rates/carrier', {
              data: { weightKg: 3 + index, zone: 'EU' },
              timeout: 60_000,
            })
          )
        )
        const statuses = answers.map((answer) => answer.status())
        const refused = answers.filter((answer) => answer.status() === 503)
        expect(refused.length).toBeGreaterThanOrEqual(4)
        refused.forEach((answer) => {
          expect(Number(answer.headers()['retry-after'])).toBeGreaterThan(0)
        })
        expect(statuses.filter((status) => status !== 503).every((status) => status === 200)).toBe(
          true
        )
        expect(await countRunsByName(executeQuery, 'carrier-quote')).toBe(
          statuses.filter((status) => status === 200).length
        )
      })
    }
  )
})
