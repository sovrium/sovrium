/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countSubmissionsByFormNameAndStatus,
  expect,
  getLatestSubmissionByFormName,
  test,
} from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Anti-Spam Controls
 *
 * User Story: US-FORMS-ANTI-SPAM
 *
 * Covers the protection every form carries (a honeypot, at most 10 answers per
 * visitor address and 1000 per form per 60-second window), ledger-only spam
 * writes, the refusal of the removed `antiSpam` option, IP hashing, and limiter
 * performance.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The answers every form takes from one visitor address per 60-second window. */
const PER_ADDRESS_LIMIT = 10

/** The answers every form takes from all addresses together per 60-second window. */
const PER_FORM_LIMIT = 1000

/** A contact form bound to `leads`, declaring nothing about spam. */
const contactForm = (name: string) => ({
  id: 1,
  name,
  title: 'Contact',
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'name', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
  ],
})

/** A contact app whose form carries `antiSpam`, as a 0.47 config could. */
const formWithAntiSpam = (antiSpam: Readonly<Record<string, unknown>>) => ({
  name: 'studio-contact',
  tables: [leadsTable],
  forms: [{ ...contactForm('contact'), antiSpam }],
})

/**
 * `total` answers to `formName`, ten from each of `total / 10` forwarded
 * addresses, sent in batches. The server must trust one proxy hop.
 */
const sendFromManyAddresses = async (
  request: APIRequestContext,
  formName: string,
  total: number
): Promise<void> => {
  const addresses = total / PER_ADDRESS_LIMIT
  for (let first = 0; first < addresses; first += 10) {
    const statuses = await Promise.all(
      Array.from({ length: Math.min(10, addresses - first) }, async (_, offset) => {
        const address = first + offset
        const ip = `10.${String(Math.floor(address / 250))}.${String(address % 250)}.1`
        const mine: number[] = []
        for (let i = 0; i < PER_ADDRESS_LIMIT; i++) {
          const r = await request.post(`/api/forms/${formName}/submissions`, {
            data: {
              name: `Visitor ${String(address)}-${String(i)}`,
              email: `v${String(address)}-${String(i)}@x.example`,
            },
            headers: { 'X-Forwarded-For': ip },
          })
          mine.push(r.status())
        }
        return mine
      })
    )
    expect(statuses.flat().every((status) => status === 201)).toBe(true)
  }
}

/**
 * Léa submits and her client replays it, then nine colleagues submit from the
 * same address, then one more: the replay is answered from its key and takes
 * no slot, so the ten new submissions are taken and the eleventh is refused
 * (APP-FORMS-334).
 */
const expectReplayTakesNoSlot = async (
  post: (data: Record<string, string>, key: string) => Promise<APIResponse>,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const lea = { name: 'Léa Fontaine', email: 'lea.fontaine@fr.example' }
  expect((await post(lea, 'contact-lea-0001-render-a')).status()).toBe(201)
  const duplicate = await post(lea, 'contact-lea-0001-render-a')
  expect(duplicate.status()).toBe(201)
  expect(duplicate.headers()['idempotency-replayed']).toBe('true')
  for (let i = 1; i < PER_ADDRESS_LIMIT; i++) {
    const colleague = { name: `Colleague ${String(i)}`, email: `colleague${String(i)}@fr.example` }
    expect(
      (await post(colleague, `contact-colleague-${String(i).padStart(4, '0')}`)).status()
    ).toBe(201)
  }
  const nora = { name: 'Nora Petit', email: 'nora.petit@fr.example' }
  expect((await post(nora, 'contact-nora-0011-render-c')).status()).toBe(429)
  const { rows } = await executeQuery(
    "SELECT count(*)::int AS n FROM leads WHERE name = 'Léa Fontaine' OR name LIKE 'Colleague %' OR name = 'Nora Petit'"
  )
  expect((rows[0] as { n: number }).n).toBe(PER_ADDRESS_LIMIT)
}

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
const expectValidateRefuses = async (
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-FORMS-ANTI-SPAM: Form Anti-Spam Controls', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-FORMS-094: every form renders a hidden honeypot input with aria-hidden, tabindex=-1, autocomplete=off, display:none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A contact form declaring nothing about spam
      await startServerWithSchema({
        name: 'honeypot-on-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A visitor fetches the form page
      const response = await request.get('/forms/contact')
      // THEN: HTML contains a hidden honeypot input with all four invisibility markers
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toMatch(/aria-hidden="true"/)
      expect(html).toMatch(/tabindex="-1"/)
      expect(html).toMatch(/autocomplete="off"/)
      expect(html).toMatch(/display:\s*none/)
    }
  )

  test(
    "APP-FORMS-095: filled honeypot returns 400 with { error: 'invalid request' }; ledger row has status=spam, status_reason=honeypot",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form (every form carries the honeypot)
      await startServerWithSchema({
        name: 'honeypot-trip-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: A bot fills the honeypot input (the field name is conventionally `_hp`)
      const r = await request.post('/api/forms/contact/submissions', {
        data: { email: 'bot@x.example', _hp: 'I am a bot' },
      })
      // THEN: 400 with the generic error body (no spam reason leaked to the client)
      expect(r.status()).toBe(400)
      const body = await r.json()
      expect(body.error).toBe('invalid request')

      // THEN: The ledger row records status=spam, status_reason=honeypot
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(row.status).toBe('spam')
      expect(row.status_reason).toBe('honeypot')
    }
  )

  test(
    'APP-FORMS-096: the 11th answer from one address within a minute returns 429 with Retry-After; ledger status_reason=rate_limit_per_ip',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form declaring nothing about spam
      await startServerWithSchema({
        name: 'rate-ip-app',
        tables: [leadsTable],
        forms: [contactForm('contact')],
      })

      // WHEN: 10 successful POSTs fire from the same address
      for (let i = 0; i < PER_ADDRESS_LIMIT; i++) {
        const ok = await request.post('/api/forms/contact/submissions', {
          data: { name: `User ${i}`, email: `user${i}@x.example` },
        })
        expect(ok.status()).toBe(201)
      }

      // WHEN: An 11th POST from the same address fires
      const overLimit = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Over', email: 'over@x.example' },
      })
      // THEN: 429 with Retry-After header
      expect(overLimit.status()).toBe(429)
      const headers = overLimit.headers()
      expect(parseInt(headers['retry-after'] ?? '0', 10)).toBeGreaterThan(0)

      // THEN: The 11th attempt's ledger row records rate_limit_per_ip
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(row.status).toBe('spam')
      expect(row.status_reason).toBe('rate_limit_per_ip')
    }
  )

  test(
    'APP-FORMS-097: once 1000 answers a minute have reached a form from every address together, the next is refused with 429 from a fresh address; ledger status_reason=rate_limit_per_form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      test.setTimeout(180_000)
      // GIVEN: A contact form behind one declared proxy, so each visitor is
      //        read from the address the proxy forwards
      await startServerWithSchema(
        { name: 'rate-form-app', tables: [leadsTable], forms: [contactForm('contact')] },
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // WHEN: 100 visitors each send 10 answers within the minute
      await sendFromManyAddresses(request, 'contact', PER_FORM_LIMIT)

      // AND: a visitor whose own address has sent nothing yet sends one more
      const overLimit = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Over', email: 'over@x.example' },
        headers: { 'X-Forwarded-For': '10.9.9.9' },
      })

      // THEN: 429 even though this address is fresh — the form's own limit trips
      expect(overLimit.status()).toBe(429)
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(row.status_reason).toBe('rate_limit_per_form')

      // AND: every one of the 1000 answers before it was stored
      const leads = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leads.rows[0] as { n: number }).n).toBe(PER_FORM_LIMIT)
    }
  )

  test(
    'APP-FORMS-098: spam submissions DO NOT write to bound table, fire automation, or count against availability cap',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to leads, with maxSubmissions: 5
      await startServerWithSchema({
        name: 'spam-isolation-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            availability: { maxSubmissions: 5 },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A spam submission fires (honeypot tripped)
      const spamResponse = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Bot', email: 'bot@x.example', _hp: 'caught' },
      })
      expect(spamResponse.status()).toBe(400)

      // THEN: leads table has zero rows
      const leadsCount = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leadsCount.rows[0] as { n: number }).n).toBe(0)

      // THEN: Ledger has the spam row but its status excludes it from the cap counter
      expect(
        await countSubmissionsByFormNameAndStatus(executeQuery, 'contact', [
          'received',
          'processing',
          'done',
        ])
      ).toBe(0)
    }
  )

  test(
    'APP-FORMS-099: antiSpam is refused when the config is read, naming the honeypot and the limits every form carries',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: forms written for 0.47 that turned the honeypot off, or raised
      //        the per-address limit
      const honeypotOff = formWithAntiSpam({ honeypot: false })
      const raisedLimit = formWithAntiSpam({ rateLimit: { perIp: 30, windowSeconds: 60 } })

      // WHEN: each config is validated
      // THEN: each is refused, naming the key and the protection that replaces it
      for (const config of [honeypotOff, raisedLimit]) {
        await expectValidateRefuses(config, [
          '`antiSpam` has been removed',
          'honeypot',
          '10 answers per visitor address',
        ])
      }
    }
  )

  test(
    'APP-FORMS-101: ledger.submitter_ip_hash is SHA-256 with app salt (64 hex chars); raw IP not persisted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A simple contact form
      await startServerWithSchema({
        name: 'ip-hash-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A submission lands from a known forwarded IP
      await request.post('/api/forms/contact/submissions', {
        data: { name: 'IP Test', email: 'ip@x.example' },
        headers: { 'X-Forwarded-For': '203.0.113.42' },
      })

      // THEN: Ledger column submitter_ip_hash is 64 hex chars and does NOT contain the raw IP
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(row.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(row.submitter_ip_hash).not.toContain('203.0.113.42')
      expect(JSON.stringify(row.data ?? {})).not.toContain('203.0.113.42')
    }
  )

  test(
    'APP-FORMS-102: limiter uses in-process token bucket; rate-limited requests do not balloon DB connections',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form declaring nothing about spam: 10 answers per address a minute
      await startServerWithSchema({
        name: 'limiter-perf-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: 50 sequential POSTs fire from the same IP (only the first 10 should be 201)
      const startTime = Date.now()
      let successCount = 0
      let rejectedCount = 0
      for (let i = 0; i < 50; i++) {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: `U${i}`, email: `u${i}@x.example` },
        })
        if (r.status() === 201) successCount++
        if (r.status() === 429) rejectedCount++
      }
      const elapsed = Date.now() - startTime

      // THEN: Most requests are throttled and the loop completes quickly (no DB slowdown)
      expect(successCount).toBe(PER_ADDRESS_LIMIT)
      expect(rejectedCount).toBe(50 - PER_ADDRESS_LIMIT)
      expect(elapsed).toBeLessThan(10_000)
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  test(
    'APP-FORMS-ANTI-SPAM-REGRESSION: honeypot, per-address and per-form limits, isolation, refusal and IP hashing end-to-end',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      browser,
      page,
      createAuthenticatedUser,
      signOut,
    }) => {
      test.setTimeout(300_000)

      await test.step('APP-FORMS-094 + APP-FORMS-095 + APP-FORMS-096 + APP-FORMS-098 + APP-FORMS-101 + APP-FORMS-102: Boot four forms declaring nothing about spam', async () => {
        await startServerWithSchema({
          name: 'antispam-regression',
          tables: [leadsTable],
          forms: [
            { ...contactForm('contact'), availability: { maxSubmissions: 20 } },
            { ...contactForm('isolation-contact'), id: 2, availability: { maxSubmissions: 5 } },
            { ...contactForm('limiter-contact'), id: 3 },
          ],
        })
        const booted = await request.get('/forms/contact')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-094: every form renders an input hidden from assistive tech and from the tab order', async () => {
        const html = await (await request.get('/forms/contact')).text()
        expect(html).toMatch(
          /aria-hidden="true"[\s\S]*tabindex="-1"|tabindex="-1"[\s\S]*aria-hidden="true"/
        )
      })

      await test.step('APP-FORMS-095: Honeypot trip returns 400 + ledger spam row + no leads row', async () => {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'B', email: 'b@x.example', _hp: 'bot' },
        })
        expect(r.status()).toBe(400)
        const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(row.status_reason).toBe('honeypot')
        const leads = await executeQuery('SELECT count(*)::int AS n FROM leads')
        expect((leads.rows[0] as { n: number }).n).toBe(0)
      })

      await test.step('APP-FORMS-096: the per-address limit refuses the 11th answer within a minute', async () => {
        for (let i = 0; i < PER_ADDRESS_LIMIT; i++) {
          const ok = await request.post('/api/forms/contact/submissions', {
            data: { name: `IP${i}`, email: `ip${i}@x.example` },
          })
          expect(ok.status()).toBe(201)
        }
        const over = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Over', email: 'over@x.example' },
        })
        expect(over.status()).toBe(429)
        const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(row.status_reason).toBe('rate_limit_per_ip')
      })

      await test.step('APP-FORMS-101: IP hashing: ledger column is 64 hex chars and excludes raw IP', async () => {
        const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(row.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)
      })

      await test.step('APP-FORMS-098: a spam submission writes neither the bound table nor the availability counter', async () => {
        const before = await executeQuery('SELECT count(*)::int AS n FROM leads')
        const spam = await request.post('/api/forms/isolation-contact/submissions', {
          data: { name: 'Bot', email: 'bot@x.example', _hp: 'caught' },
        })
        expect(spam.status()).toBe(400)

        const after = await executeQuery('SELECT count(*)::int AS n FROM leads')
        expect((after.rows[0] as { n: number }).n).toBe((before.rows[0] as { n: number }).n)
        expect(
          await countSubmissionsByFormNameAndStatus(executeQuery, 'isolation-contact', [
            'received',
            'processing',
            'done',
          ])
        ).toBe(0)
      })

      await test.step('APP-FORMS-102: the in-process token bucket rejects the overflow quickly and without extra DB work', async () => {
        const startTime = Date.now()
        let successCount = 0
        let rejectedCount = 0
        for (let i = 0; i < 50; i++) {
          const r = await request.post('/api/forms/limiter-contact/submissions', {
            data: { name: `L${i}`, email: `l${i}@x.example` },
          })
          if (r.status() === 201) successCount++
          if (r.status() === 429) rejectedCount++
        }
        const elapsed = Date.now() - startTime
        expect(successCount).toBe(PER_ADDRESS_LIMIT)
        expect(rejectedCount).toBe(50 - PER_ADDRESS_LIMIT)
        expect(elapsed).toBeLessThan(10_000)
      })

      await test.step('APP-FORMS-099: a form carrying antiSpam is refused, naming the protection always on', async () => {
        await expectValidateRefuses(formWithAntiSpam({ honeypot: false }), [
          '`antiSpam` has been removed',
          '10 answers per visitor address',
        ])
      })

      const post = (data: Record<string, string>, key: string) =>
        request.post('/api/forms/replay-contact/submissions', {
          data,
          headers: { 'Idempotency-Key': key },
        })

      await test.step('APP-FORMS-334: a replayed duplicate takes no rate-limit slot', async () => {
        // A fresh server: the limiter's buckets live in the process.
        await startServerWithSchema({
          name: 'antispam-replay-regression',
          tables: [leadsTable],
          forms: [contactForm('replay-contact')],
        })
        await expectReplayTakesNoSlot(post, executeQuery)
      })

      await test.step('APP-FORMS-409: a form posted without JavaScript past its rate limit is answered 429 with its page in its language', async () => {
        await startServerWithSchema(rateLimitedContactApp, { freshDatabase: true })
        await page.goto('/fr/contact')
        const context = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
          locale: 'fr-FR',
        })
        try {
          await expectRateLimitedNativePostAnswered(await context.newPage(), executeQuery)
        } finally {
          await context.close()
        }
      })

      await test.step('APP-FORMS-644: a form in steps carries the honeypot, and filling it is refused', async () => {
        await startServerWithSchema(
          { name: 'workshop-regression', tables: [leadsTable], forms: [workshopSignUp] },
          { freshDatabase: true }
        )
        const html = await (await request.get('/forms/workshop')).text()
        const honeypot = html.match(/<input[^>]*name="_hp"[^>]*>/)?.[0] ?? ''
        expect(honeypot).toContain('aria-hidden="true"')
        const bot = await request.post('/api/forms/workshop/submissions', {
          data: { email: 'bot@x.example', name: 'Bot', _hp: 'I fill everything' },
        })
        expect(bot.status()).toBe(400)
        const row = await getLatestSubmissionByFormName(executeQuery, 'workshop')
        expect(row.status_reason).toBe('honeypot')
      })

      await test.step('APP-FORMS-645: a signed-in member is counted on her account, a visitor on the address', async () => {
        await startServerWithSchema(
          {
            name: 'office-contact-regression',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            tables: [leadsTable],
            forms: [contactForm('contact')],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({
          email: 'ines@office.example',
          password: 'InesOffice2026!',
          name: 'Ines',
        })
        for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
          expect((await sendFromOffice(page, 'Ines', i)).status()).toBe(201)
        await signOut()
        await createAuthenticatedUser({
          email: 'theo@office.example',
          password: 'TheoOffice2026!',
          name: 'Theo',
        })
        for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
          expect((await sendFromOffice(page, 'Theo', i)).status()).toBe(201)
        expect((await sendFromOffice(page, 'Theo', PER_ADDRESS_LIMIT)).status()).toBe(429)
        await signOut()
        for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
          expect((await sendFromOffice(page, 'Guest', i)).status()).toBe(201)
        expect((await sendFromOffice(page, 'Guest', PER_ADDRESS_LIMIT)).status()).toBe(429)
      })

      await test.step('APP-FORMS-097: the per-form limit trips on a caller whose own per-address budget is untouched', async () => {
        // A spawned server behind one declared proxy: only then is each visitor
        // read from the address the proxy forwards.
        await startServerWithSchema(
          {
            name: 'antispam-per-form-regression',
            tables: [leadsTable],
            forms: [contactForm('contact')],
          },
          { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' }, freshDatabase: true }
        )
        await sendFromManyAddresses(request, 'contact', PER_FORM_LIMIT)
        const overLimit = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Over', email: 'pf-over@x.example' },
          headers: { 'X-Forwarded-For': '10.9.9.9' },
        })
        expect(overLimit.status()).toBe(429)
        const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(row.status_reason).toBe('rate_limit_per_form')
      })
    }
  )
})

// ============================================================================
// The honeypot on a form in steps, and a signed-in member counted on her
// account (APP-FORMS-644, APP-FORMS-645)
// ============================================================================

/** One answer to the office's contact form, from `who`, through `page`'s session. */
const sendFromOffice = (page: Page, who: string, i: number): Promise<APIResponse> =>
  page.request.post('/api/forms/contact/submissions', {
    data: { name: `${who} ${String(i)}`, email: `${who.toLowerCase()}${String(i)}@office.example` },
  })

/** A two-step workshop sign-up, declaring nothing about spam. */
const workshopSignUp = {
  id: 1,
  name: 'workshop',
  title: 'Join the pottery workshop',
  submitTo: { table: 'leads' },
  layout: 'multi-step' as const,
  fields: [
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
    { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
  ],
  steps: [
    { id: 'reach', title: 'How to reach you', fields: ['email'] },
    { id: 'you', title: 'About you', fields: ['name'] },
  ],
}

test.describe('US-FORMS-ANTI-SPAM: every form, in steps or signed in', () => {
  test(
    'APP-FORMS-644: a form in steps carries the hidden honeypot too, and a submission filling it is refused with 400 and stored as spam',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a two-step workshop sign-up declaring nothing about spam
      await startServerWithSchema({
        name: 'workshop-app',
        tables: [leadsTable],
        forms: [workshopSignUp],
      })

      // WHEN: a visitor opens it
      const html = await (await request.get('/forms/workshop')).text()

      // THEN: the hidden honeypot input is in the form, out of sight and out of the tab order
      expect(html).toMatch(/<input[^>]*name="_hp"[^>]*>/)
      const honeypot = html.match(/<input[^>]*name="_hp"[^>]*>/)![0]
      expect(honeypot).toContain('aria-hidden="true"')
      expect(honeypot).toContain('tabindex="-1"')

      // WHEN: a bot fills it on the final submission
      const bot = await request.post('/api/forms/workshop/submissions', {
        data: { email: 'bot@x.example', name: 'Bot', _hp: 'I fill everything' },
      })

      // THEN: it is refused as any form refuses it, and kept as spam only
      expect(bot.status()).toBe(400)
      const row = await getLatestSubmissionByFormName(executeQuery, 'workshop')
      expect(row.status_reason).toBe('honeypot')
      const leads = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leads.rows[0] as { n: number }).n).toBe(0)
    }
  )

  test(
    'APP-FORMS-645: a signed-in member is counted on her account, so two members writing from one office address each send ten answers in a minute, while a visitor who is not signed in is still counted on the address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, signOut }) => {
      // GIVEN: the studio's contact form, and two members behind the same office address
      await startServerWithSchema({
        name: 'office-contact-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [leadsTable],
        forms: [contactForm('contact')],
      })

      // WHEN: Inès, signed in, sends ten answers
      await createAuthenticatedUser({
        email: 'ines@office.example',
        password: 'InesOffice2026!',
        name: 'Ines',
      })
      for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
        expect((await sendFromOffice(page, 'Ines', i)).status()).toBe(201)

      // AND: Théo, signed in from the same office, sends ten more
      await signOut()
      await createAuthenticatedUser({
        email: 'theo@office.example',
        password: 'TheoOffice2026!',
        name: 'Theo',
      })
      for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
        expect((await sendFromOffice(page, 'Theo', i)).status()).toBe(201)

      // THEN: his eleventh is refused: the limit holds per account
      expect((await sendFromOffice(page, 'Theo', PER_ADDRESS_LIMIT)).status()).toBe(429)

      // AND: a visitor who is not signed in, from the same office, is counted on the address
      await signOut()
      for (let i = 0; i < PER_ADDRESS_LIMIT; i++)
        expect((await sendFromOffice(page, 'Guest', i)).status()).toBe(201)
      expect((await sendFromOffice(page, 'Guest', PER_ADDRESS_LIMIT)).status()).toBe(429)
    }
  )
})

// ============================================================================
// A duplicate answered from its idempotency key is not a submission
// (APP-FORMS-334)
// ============================================================================

test.describe('US-FORMS-ANTI-SPAM: a replayed duplicate counts against no limit', () => {
  test(
    'APP-FORMS-334: a submission, its replayed duplicate and nine new submissions from one address are all accepted, and only the next new one is refused with 429',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a contact form taking ten answers per address a minute, as every form does
      await startServerWithSchema({
        name: 'replay-rate-app',
        tables: [leadsTable],
        forms: [contactForm('contact')],
      })
      const post = (data: Record<string, string>, key: string) =>
        request.post('/api/forms/contact/submissions', {
          data,
          headers: { 'Idempotency-Key': key },
        })

      // WHEN: Léa submits, her client sends the same submission again, nine
      //       colleagues submit from the same address, then one more
      // THEN: the duplicate is replayed, the ten new ones are taken, and the
      //       eleventh new one is the one over the limit
      await expectReplayTakesNoSlot(post, executeQuery)
    }
  )
})

// ============================================================================
// A rate-limited post from a browser without JavaScript gets a page
// ============================================================================

/** A bilingual studio contact page whose form takes ten submissions per address a minute, as every form does. */
const rateLimitedContactApp = {
  name: 'rate-limited-contact-app',
  tables: [leadsTable],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Nom', required: true },
        { kind: 'table-field' as const, column: 'email', label: 'E-mail', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'contact-en',
      path: '/en/contact',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Write to the studio' },
        { type: 'form' as const, formRef: 'contact' },
      ],
    },
    {
      name: 'contact-fr',
      path: '/fr/contact',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Écrire à l’atelier' },
        { type: 'form' as const, formRef: 'contact' },
      ],
    },
  ],
}

/**
 * Nine answers reach the form from one address, then two visitors write from
 * `/fr/contact` with no scripts: the tenth answer is accepted, the eleventh is
 * answered 429 with the French page, its limit message and a Retry-After
 * (APP-FORMS-409). `page` must run no JavaScript.
 */
const expectRateLimitedNativePostAnswered = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const send = async (name: string, email: string) => {
    await page.goto('/fr/contact')
    await page.getByLabel('Nom').fill(name)
    await page.getByLabel('E-mail').fill(email)
    const answer = page.waitForResponse(
      (r) => r.url().includes('/api/forms/contact/submissions') && r.request().method() === 'POST'
    )
    await page.locator('form button[type="submit"]').click()
    return answer
  }

  // GIVEN: nine visitors already wrote from this address within the minute
  for (let i = 1; i <= PER_ADDRESS_LIMIT - 1; i++) {
    const earlier = await page.request.post('/api/forms/contact/submissions', {
      data: { name: `Visiteur ${i}`, email: `visiteur${i}@fr.example` },
    })
    expect(earlier.status()).toBe(201)
  }

  // WHEN (control): a tenth visitor writes; the browser posts the form itself
  const first = await send('Léa Fontaine', 'lea.fontaine@fr.example')

  // THEN (control): it is accepted
  expect(first.status()).toBeLessThan(400)

  // WHEN: an eleventh visitor writes from the same address within the minute
  const second = await send('Yanis Moreau', 'yanis.moreau@fr.example')

  // THEN: the answer is a 429 telling when to retry, carrying a page, not JSON
  expect(second.status()).toBe(429)
  expect(Number(second.headers()['retry-after'])).toBeGreaterThan(0)
  expect(second.headers()['content-type']).toMatch(/text\/html/)

  // AND: the page is the French contact page, with the limit message in French
  await expect(page.getByRole('heading', { name: 'Écrire à l’atelier' })).toBeVisible()
  await expect(page.getByText('Trop d’envois. Réessayez dans quelques instants.')).toBeVisible()

  // AND: no English message and no raw JSON reach the visitor
  await expect(page.locator('body')).not.toContainText('Too many submissions')
  await expect(page.locator('body')).not.toContainText('RATE_LIMITED')

  // AND: Léa was stored, Yanis was not
  const { rows } = await executeQuery(
    "SELECT name FROM leads WHERE name IN ('Léa Fontaine', 'Yanis Moreau')"
  )
  expect(rows).toEqual([{ name: 'Léa Fontaine' }])
}

test.describe('US-FORMS-ANTI-SPAM: a rate-limited post without JavaScript', () => {
  test.use({ javaScriptEnabled: false, locale: 'fr-FR' })

  test(
    'APP-FORMS-409: a form posted without JavaScript past its rate limit is answered 429 with its page, in the request’s language, with the limit message and a Retry-After',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French contact page, its form taking ten submissions per address
      // a minute, in a browser that runs no scripts
      await startServerWithSchema(rateLimitedContactApp)
      // WHEN: eleven visitors write from the same address within the minute
      // THEN: the eleventh is answered 429 with the French page and message
      await expectRateLimitedNativePostAnswered(page, executeQuery)
    }
  )
})
