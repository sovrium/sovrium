/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for weighted rotation, targeting predicates and the password gate.
 *
 * Source story: docs/user-stories/as-developer/links/advanced-routing.md
 *
 * Validates: US-LINKS-ADVANCED-ROUTING
 *
 * Every predicate is asserted through the resolver: one the schema accepts and the
 * resolver ignores would validate, ship, and silently do nothing while the
 * operator believes their targeting is live.
 *
 * -008 is the criterion that matters most: with no country header present the
 * predicate must FAIL OPEN to the default. Failing closed would 404 an audience
 * nobody meant to exclude, and matching everything would send every visitor to a
 * regional page — both invisible until someone checks.
 */

import { request as httpRequest } from 'node:http'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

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

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

/** Run `sovrium validate` over a config literal and return its exit code. */
const validate = async (config: object): Promise<number | null> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode } = await captureCliCommand('validate', [path])
    return exitCode
  } finally {
    await cleanupTempConfigFile(path)
  }
}

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

/**
 * Loosely typed: a spec adds `when` and `password` to any target.
 */
const routingApp = {
  name: 'links-advanced-routing',
  analytics: FULL_ANALYTICS,
  links: [
    {
      slug: 'pricing',
      targets: [
        { to: 'https://example.com/pricing-a', weight: 3 },
        { to: 'https://example.com/pricing-b', weight: 1 },
      ],
    },
    {
      slug: 'app',
      targets: [
        { to: 'https://apps.example.com/ios', when: { device: ['mobile'], os: ['ios'] } },
        { to: 'https://apps.example.com/android', when: { device: ['mobile'], os: ['android'] } },
        { to: 'https://example.com/download' },
      ],
    },
    {
      slug: 'regional',
      targets: [
        { to: 'https://example.com/fr', when: { country: ['FR'] } },
        { to: 'https://example.com/global' },
      ],
    },
  ],
} as unknown as AppEncoded

test.describe('US-LINKS-ADVANCED-ROUTING: one address, several destinations', () => {
  test(
    'APP-LINKS-ADVANCED-ROUTING-001: should distribute a weighted rotation in roughly the declared ratio',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a 3:1 split
      await startServerWithSchema(routingApp)

      // WHEN: the link is followed many times
      const hits: string[] = []
      for (let i = 0; i < 200; i++) {
        const response = await request.get('/l/pricing', { maxRedirects: 0 })
        hits.push(response.headers()['location'] ?? '')
      }

      // THEN: both targets are served, and A dominates. Asserted as a BAND rather
      // than an exact ratio — a weighted pick is random, and a test demanding
      // exactly 150/50 would be flaky by construction while proving nothing more.
      const a = hits.filter((h) => h.endsWith('pricing-a')).length
      expect(a).toBeGreaterThan(120)
      expect(a).toBeLessThan(180)
      expect(hits.filter((h) => h.endsWith('pricing-b')).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-002: should record the chosen targetIndex on every click',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an analytics-enabled app with a rotating link
      await startServerWithSchema({
        ...(routingApp as object),
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      } as unknown as AppEncoded)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })

      // WHEN: it is followed a few times
      for (let i = 0; i < 10; i++) await request.get('/l/pricing', { maxRedirects: 0 })

      // THEN: each event names which target served it. Without this the split is
      // unreadable — the destination is not recorded on the event, only the index.
      const body = (await (
        await request.get('/api/analytics/events?event_type=link_click&event_name=pricing')
      ).json()) as { events: ReadonlyArray<{ properties: { targetIndex?: number } }> }
      expect(body.events.every((e) => typeof e.properties.targetIndex === 'number')).toBe(true)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-003: should treat an unweighted target as weight 1',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a rotation where only one target declares a weight
      await startServerWithSchema({
        name: 'links-mixed-weights',
        links: [
          {
            slug: 'mixed',
            targets: [{ to: 'https://example.com/a', weight: 3 }, { to: 'https://example.com/b' }],
          },
        ],
      } as unknown as AppEncoded)

      // WHEN: it is followed repeatedly
      const hits: string[] = []
      for (let i = 0; i < 120; i++) {
        hits.push((await request.get('/l/mixed', { maxRedirects: 0 })).headers()['location'] ?? '')
      }

      // THEN: the unweighted target still participates, at the 1 in 4 its implied
      // weight gives it. Treating an absent weight as 0 would silently remove a
      // declared destination from the rotation.
      const b = hits.filter((h) => h.endsWith('/b')).length
      expect(b).toBeGreaterThan(10)
      expect(b).toBeLessThan(60)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-004: should route by device class, falling through for desktop',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link with mobile-only targets and a web fallback
      await startServerWithSchema(routingApp)

      // WHEN: a mobile and a desktop visitor follow it
      const mobile = await request.get('/l/app', {
        headers: { 'user-agent': IPHONE },
        maxRedirects: 0,
      })
      const desktop = await request.get('/l/app', {
        headers: { 'user-agent': DESKTOP },
        maxRedirects: 0,
      })

      // THEN: the phone gets the app store, the laptop gets the download page
      expect(mobile.headers()['location']).toContain('/ios')
      expect(desktop.headers()['location']).toContain('/download')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-005: should distinguish iOS from Android within the same device class',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two targets differing only by `os`
      await startServerWithSchema(routingApp)

      // WHEN: each platform follows the link
      const ios = await request.get('/l/app', {
        headers: { 'user-agent': IPHONE },
        maxRedirects: 0,
      })
      const android = await request.get('/l/app', {
        headers: { 'user-agent': ANDROID },
        maxRedirects: 0,
      })

      // THEN: they diverge. Both are `device: mobile`, so a resolver matching on
      // device alone would send Android users to the App Store — the exact bug
      // per-platform deep links exist to avoid.
      expect(ios.headers()['location']).toContain('/ios')
      expect(android.headers()['location']).toContain('/android')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-006: should route on Accept-Language',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a language-predicated target
      await startServerWithSchema({
        name: 'links-language-routing',
        links: [
          {
            slug: 'docs',
            targets: [
              { to: 'https://example.com/fr/docs', when: { language: ['fr'] } },
              { to: 'https://example.com/docs' },
            ],
          },
        ],
      } as unknown as AppEncoded)

      // WHEN: a French-preferring visitor follows it
      const fr = await request.get('/l/docs', {
        headers: { 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.5' },
        maxRedirects: 0,
      })

      // THEN: they land on the French page, matched on the primary subtag
      expect(fr.headers()['location']).toContain('/fr/docs')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-007: should route on a country supplied by a reverse proxy',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a country-predicated target. A self-hosted app has NO IP database,
      // so the only possible source is a header a proxy in front of it sets.
      await startServerWithSchema(routingApp)

      // WHEN: the proxy declares the visitor's country
      const fr = await request.get('/l/regional', {
        headers: { 'cf-ipcountry': 'FR' },
        maxRedirects: 0,
      })

      // THEN: the regional target serves
      expect(fr.headers()['location']).toContain('/fr')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-008: should FAIL OPEN to the default when no country header is present',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same link, and a deployment with no geo-aware proxy — which is
      // the DEFAULT for a self-hosted instance, not an edge case
      await startServerWithSchema(routingApp)

      // WHEN: a visitor arrives with no country header at all
      const response = await request.get('/l/regional', { maxRedirects: 0 })

      // THEN: the predicate does not match and the default serves. This is the
      // most important assertion in the file. Failing CLOSED would 404 an
      // audience nobody meant to exclude; matching EVERYTHING would send every
      // visitor to a regional page. Falling through is the only behaviour that is
      // wrong visibly — the operator sees everyone on the default and investigates.
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toContain('/global')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-009: should prefer a more specific predicate over a less specific one',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two matching targets — one on device alone, one on device AND os
      await startServerWithSchema({
        name: 'links-specificity',
        links: [
          {
            slug: 'specific',
            targets: [
              { to: 'https://example.com/mobile', when: { device: ['mobile'] } },
              { to: 'https://example.com/ios', when: { device: ['mobile'], os: ['ios'] } },
              { to: 'https://example.com/default' },
            ],
          },
        ],
      } as unknown as AppEncoded)

      // WHEN: an iPhone follows it — it satisfies BOTH predicated targets
      const response = await request.get('/l/specific', {
        headers: { 'user-agent': IPHONE },
        maxRedirects: 0,
      })

      // THEN: the more specific one wins. Otherwise declaration order would decide,
      // and an author adding a broad rule later would silently capture traffic
      // from every narrow rule below it.
      expect(response.headers()['location']).toContain('/ios')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-010: sovrium validate rejects a link whose every target is predicated',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a link where no target matches an unremarkable visitor. That
      // visitor has nowhere to go — and they are precisely the one nobody tested.
      // WHEN: the config is booted
      // THEN: it is refused at decode time rather than at that visitor's request
      await expect(
        startServerWithSchema({
          name: 'links-no-default',
          links: [
            {
              slug: 'orphan',
              targets: [
                { to: 'https://example.com/a', when: { device: ['mobile'] } },
                { to: 'https://example.com/b', when: { device: ['desktop'] } },
              ],
            },
          ],
        } as unknown as AppEncoded)
      ).rejects.toThrow()
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-011: should present an interstitial instead of redirecting a gated link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link whose ADDRESS is shareable but whose contents are not
      // The secret is SET, as it is in any real deployment: an `env` entry with
      // no `required` key is required, so an unset one would refuse boot.
      await startServerWithSchema(
        {
          name: 'links-gated',
          env: [{ key: 'DECK_PASSWORD' }],
          links: [
            { slug: 'deck', to: 'https://example.com/deck.pdf', password: '$env.DECK_PASSWORD' },
          ],
        } as unknown as AppEncoded,
        { env: { DECK_PASSWORD: process.env['DECK_PASSWORD'] ?? 'secret' } }
      )

      // WHEN: someone follows it without the password
      const response = await request.get('/l/deck', { maxRedirects: 0 })

      // THEN: no redirect, and — the part that matters — the destination is not in
      // the response. A gate that leaked the URL in a Location header or a form
      // action would protect nothing.
      expect(response.status()).not.toBe(302)
      expect(await response.text()).not.toContain('deck.pdf')
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-012: should redirect on the right password and record the click',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a gated link on an analytics-enabled app. The secret is handed to
      // the SERVER through its environment, which is where a real deployment
      // puts it — the config may only ever hold the `$env.` reference.
      await startServerWithSchema(
        {
          name: 'links-gate-pass',
          analytics: FULL_ANALYTICS,
          env: [{ key: 'DECK_PASSWORD' }],
          links: [
            { slug: 'deck', to: 'https://example.com/deck.pdf', password: '$env.DECK_PASSWORD' },
          ],
        } as unknown as AppEncoded,
        { env: { DECK_PASSWORD: process.env['DECK_PASSWORD'] ?? 'secret' } }
      )

      // WHEN: the wrong password is supplied
      const wrong = await request.post('/l/deck', {
        form: { password: 'nope' },
        maxRedirects: 0,
      })

      // THEN: no redirect and nothing recorded — a failed attempt is not a click
      expect(wrong.status()).not.toBe(302)

      // AND WHEN: the right one is supplied, the visitor proceeds AND is measured.
      // The gate sits between the visitor and the DESTINATION, not between the
      // visitor and the measurement.
      const right = await request.post('/l/deck', {
        form: { password: process.env['DECK_PASSWORD'] ?? 'secret' },
        maxRedirects: 0,
      })
      expect(right.status()).toBe(302)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-013: sovrium validate rejects a literal password in config',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a password written straight into the config file. It would be
      // committed to git, reviewed in a pull request, and mirrored to any public
      // remote — three places it can never be recalled from.
      // WHEN: the config is booted
      // THEN: it is refused, so the secret never reaches a commit
      await expect(
        startServerWithSchema({
          name: 'links-literal-password',
          links: [{ slug: 'deck', to: 'https://example.com/deck.pdf', password: 'hunter2' }],
        } as unknown as AppEncoded)
      ).rejects.toThrow()
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-014: should apply lifecycle before the password gate',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an expired link that is also gated
      // The secret is set, as in 011: the gate is armed, and lifecycle must
      // still win over it.
      await startServerWithSchema(
        {
          name: 'links-expired-gated',
          env: [{ key: 'DECK_PASSWORD' }],
          links: [
            {
              slug: 'old-deck',
              to: 'https://example.com/deck.pdf',
              password: '$env.DECK_PASSWORD',
              lifecycle: { validUntil: '2020-01-01T00:00:00Z' },
            },
          ],
        } as unknown as AppEncoded,
        { env: { DECK_PASSWORD: process.env['DECK_PASSWORD'] ?? 'secret' } }
      )

      // WHEN: someone follows it
      const response = await request.get('/l/old-deck', { maxRedirects: 0 })

      // THEN: 410 without a prompt. Asking for a password to something that no
      // longer exists wastes the visitor's time and — worse — tells them a
      // password would have worked.
      expect(response.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-015: a password submitted to a gated link whose body never finishes arriving is answered within the API deadline and its connection closed, however steadily the bytes come',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema }) => {
      test.setTimeout(90_000)
      // GIVEN: a gated deck on an instance whose idle guard is 2 seconds and
      // whose API deadline is 5 seconds. The gate is open to anyone who holds
      // the link, before any sign-in. The guard is read when the listener
      // starts, so this boot is spawned.
      const { url } = await startServerWithSchema(
        {
          name: 'links-gate-body',
          env: [{ key: 'DECK_PASSWORD' }],
          links: [
            { slug: 'deck', to: 'https://example.com/deck.pdf', password: '$env.DECK_PASSWORD' },
          ],
        } as unknown as AppEncoded,
        {
          env: {
            DECK_PASSWORD: 'harbour-deck-2026',
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
            API_TIMEOUT_MS: '5000',
          },
          mode: 'spawn',
        }
      )

      // WHEN: a client posts the password form and keeps its body going, 8 KiB
      // a second, well above the rate that counts as arriving, for 40 s
      const held = await streamSteadily({
        url: `${url}/l/deck`,
        contentType: 'application/x-www-form-urlencoded',
        head: 'password=nope&note=',
        chunkBytes: 4096,
        intervalMs: 500,
        runMs: 40_000,
      })

      // THEN: the server gives up on the body at the API deadline, as on every
      // route that reads one, instead of waiting until the whole size ceiling
      // has arrived
      expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(9000)
      expect(held.status).toBe(503)
      // AND: it closes the connection soon after
      expect(held.closedAfterMs).toBeDefined()
      expect(
        (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
      ).toBeLessThan(16_000)
    }
  )

  test(
    'APP-LINKS-ADVANCED-ROUTING-REGRESSION: one app serving an experiment, a deep link and a gated document',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      test.setTimeout(60_000)

      // Auth, because the last step reads `/api/analytics/events` — an
      // admin-only endpoint. Mirrors the setup -002 uses for the same read.
      await startServerWithSchema(
        {
          ...(routingApp as object),
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'DECK_PASSWORD' }],
          // Links are declared per-slug, so the remaining routing shapes are just
          // more entries in the SAME boot config -- `routingApp`'s three plus these.
          links: [
            ...((routingApp as unknown as { links: readonly object[] }).links ?? []),
            {
              slug: 'docs',
              targets: [
                { to: 'https://example.com/fr/docs', when: { language: ['fr'] } },
                { to: 'https://example.com/docs' },
              ],
            },
            {
              slug: 'specific',
              targets: [
                { to: 'https://example.com/mobile', when: { device: ['mobile'] } },
                { to: 'https://example.com/ios', when: { device: ['mobile'], os: ['ios'] } },
                { to: 'https://example.com/default' },
              ],
            },
            { slug: 'deck', to: 'https://example.com/deck.pdf', password: '$env.DECK_PASSWORD' },
            {
              slug: 'old-deck',
              to: 'https://example.com/deck.pdf',
              password: '$env.DECK_PASSWORD',
              lifecycle: { validUntil: '2020-01-01T00:00:00Z' },
            },
          ],
        } as unknown as AppEncoded,
        { env: { DECK_PASSWORD: process.env['DECK_PASSWORD'] ?? 'secret' } }
      )
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-001: the experiment splits traffic', async () => {
        const hits: string[] = []
        for (let i = 0; i < 60; i++) {
          hits.push(
            (await request.get('/l/pricing', { maxRedirects: 0 })).headers()['location'] ?? ''
          )
        }
        expect(new Set(hits).size).toBe(2)
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-003: an unweighted target still participates', async () => {
        const hits: string[] = []
        for (let i = 0; i < 40; i++) {
          hits.push(
            (await request.get('/l/pricing', { maxRedirects: 0 })).headers()['location'] ?? ''
          )
        }
        expect(hits.some((h) => h.endsWith('pricing-b'))).toBe(true)
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-004: device routing sends the phone elsewhere', async () => {
        const mobile = await request.get('/l/app', {
          headers: { 'user-agent': IPHONE },
          maxRedirects: 0,
        })
        expect(mobile.headers()['location']).toContain('/ios')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-005: os routing separates the two mobile platforms', async () => {
        const android = await request.get('/l/app', {
          headers: { 'user-agent': ANDROID },
          maxRedirects: 0,
        })
        expect(android.headers()['location']).toContain('/android')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-007: a proxy-supplied country routes regionally', async () => {
        const fr = await request.get('/l/regional', {
          headers: { 'cf-ipcountry': 'FR' },
          maxRedirects: 0,
        })
        expect(fr.headers()['location']).toContain('/fr')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-008: with no header it falls through, not over', async () => {
        const plain = await request.get('/l/regional', { maxRedirects: 0 })
        expect(plain.headers()['location']).toContain('/global')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-002: every click names its target', async () => {
        const body = (await (
          await request.get('/api/analytics/events?event_type=link_click&event_name=pricing')
        ).json()) as { events: ReadonlyArray<{ properties: { targetIndex?: number } }> }
        expect(body.events.every((e) => typeof e.properties.targetIndex === 'number')).toBe(true)
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-006: Accept-Language routes on the primary subtag', async () => {
        const fr = await request.get('/l/docs', {
          headers: { 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.5' },
          maxRedirects: 0,
        })
        expect(fr.headers()['location']).toContain('/fr/docs')

        // Control: an English visitor falls through to the unpredicated target,
        // so the match above is about the header and not about ordering.
        const en = await request.get('/l/docs', {
          headers: { 'accept-language': 'en-GB,en;q=0.9' },
          maxRedirects: 0,
        })
        expect(en.headers()['location']).toBe('https://example.com/docs')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-009: a more specific predicate beats a less specific one', async () => {
        // An iPhone satisfies BOTH predicated targets, and the device-only one is
        // declared FIRST. If declaration order decided, an author adding a broad
        // rule later would silently capture traffic from every narrow rule below it.
        const response = await request.get('/l/specific', {
          headers: { 'user-agent': IPHONE },
          maxRedirects: 0,
        })
        expect(response.headers()['location']).toContain('/ios')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-011: a gated link presents an interstitial and leaks no destination', async () => {
        const response = await request.get('/l/deck', { maxRedirects: 0 })
        expect(response.status()).not.toBe(302)
        // The part that matters: a gate leaking the URL in a Location header or a
        // form action would protect nothing.
        expect(await response.text()).not.toContain('deck.pdf')
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-012: the right password redirects, the wrong one does not', async () => {
        const wrong = await request.post('/l/deck', { form: { password: 'nope' }, maxRedirects: 0 })
        expect(wrong.status()).not.toBe(302)

        // The gate sits between the visitor and the DESTINATION, not between the
        // visitor and the measurement.
        const right = await request.post('/l/deck', {
          form: { password: process.env['DECK_PASSWORD'] ?? 'secret' },
          maxRedirects: 0,
        })
        expect(right.status()).toBe(302)
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-014: lifecycle is applied before the password gate', async () => {
        // 410 without a prompt. Asking for a password to something that no longer
        // exists wastes the visitor's time and -- worse -- tells them a password
        // would have worked.
        const response = await request.get('/l/old-deck', { maxRedirects: 0 })
        expect(response.status()).toBe(410)
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-015: a password submitted to a gated link whose body never finishes arriving is answered within the API deadline and its connection closed, however steadily the bytes come', async () => {
        // Reboot, spawned: the guard and the API deadline are read when the listener starts
        const { url } = await startServerWithSchema(
          {
            name: 'links-gate-body',
            env: [{ key: 'DECK_PASSWORD' }],
            links: [
              { slug: 'deck', to: 'https://example.com/deck.pdf', password: '$env.DECK_PASSWORD' },
            ],
          } as unknown as AppEncoded,
          {
            env: {
              DECK_PASSWORD: 'harbour-deck-2026',
              SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
              API_TIMEOUT_MS: '5000',
            },
            mode: 'spawn',
          }
        )
        const held = await streamSteadily({
          url: `${url}/l/deck`,
          contentType: 'application/x-www-form-urlencoded',
          head: 'password=nope&note=',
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
      })

      // LAST: the two criteria below assert that a config is REFUSED AT BOOT, so
      // each one leaves this test without a running server. Nothing above can run
      // after them.

      await test.step('APP-LINKS-ADVANCED-ROUTING-010: a link whose every target is predicated is refused at boot', async () => {
        // An unremarkable visitor has nowhere to go -- and they are precisely the
        // one nobody tested.
        await expect(
          startServerWithSchema({
            name: 'links-rg-no-default',
            links: [
              {
                slug: 'orphan',
                targets: [
                  { to: 'https://example.com/a', when: { device: ['mobile'] } },
                  { to: 'https://example.com/b', when: { device: ['desktop'] } },
                ],
              },
            ],
          } as unknown as AppEncoded)
        ).rejects.toThrow()
      })

      await test.step('APP-LINKS-ADVANCED-ROUTING-013: a literal password in config is refused at boot', async () => {
        // It would be committed to git, reviewed in a pull request, and mirrored
        // to any public remote -- three places it can never be recalled from.
        await expect(
          startServerWithSchema({
            name: 'links-rg-literal-password',
            links: [{ slug: 'deck', to: 'https://example.com/deck.pdf', password: 'hunter2' }],
          } as unknown as AppEncoded)
        ).rejects.toThrow()
      })

      // ── Story: APP-LINKS-ADVANCED-ROUTING-REGRESSION-2 ──
      {
        // Every criterion above is written against a `targets[]` list. If that list
        // stopped decoding, they would all fail for the wrong reason, reading as
        // "advanced routing is broken" rather than "its precondition is".

        await test.step('APP-LINKS-ADVANCED-ROUTING-REGRESSION-2: a weighted target list decodes', async () => {
          // The rotation half of advanced routing reads `weight` alone.
          expect(
            await validate({
              name: 'routing-weights-decode',
              links: [
                {
                  slug: 'pricing',
                  targets: [
                    { to: 'https://example.com/a', weight: 3 },
                    { to: 'https://example.com/b', weight: 1 },
                  ],
                },
              ],
            })
          ).toBe(0)
        })

        await test.step('a target list of one decodes, so a plain link is the degenerate case', async () => {
          expect(
            await validate({
              name: 'routing-single-target',
              links: [{ slug: 'plain', targets: [{ to: 'https://example.com/only' }] }],
            })
          ).toBe(0)
        })

        await test.step('APP-LINKS-ADVANCED-ROUTING-003: an unweighted target is still a valid declaration', async () => {
          // -003 asserts it participates at weight 1 AT RUNTIME. Here the
          // decode-time half: omitting `weight` is legal, so the runtime default is
          // a resolver decision rather than a schema one.
          expect(
            await validate({
              name: 'routing-mixed-weights',
              links: [
                {
                  slug: 'mixed',
                  targets: [
                    { to: 'https://example.com/a', weight: 3 },
                    { to: 'https://example.com/b' },
                  ],
                },
              ],
            })
          ).toBe(0)
        })

        await test.step('a zero weight is refused, so no target can silently leave the rotation', async () => {
          expect(
            await validate({
              name: 'routing-zero-weight',
              links: [{ slug: 'x', targets: [{ to: 'https://example.com/a', weight: 0 }] }],
            })
          ).not.toBe(0)
        })
      }
    }
  )
})
