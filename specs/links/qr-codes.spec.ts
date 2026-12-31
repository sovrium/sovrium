/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Link QR Codes
 *
 * Source: src/domain/models/app/links/qr-code-service.ts
 *
 * Validates: US-LINKS-QR-CODES
 * Every link has a QR code fetchable as a scalable SVG at /l/{slug}.svg, encoding a
 * marked URL so scans are counted separately from clicks.
 *
 * Encoder CORRECTNESS is deliberately not tested here: an E2E test
 * that decoded a QR would need a decoder dependency, which is exactly what the
 * zero-dependency encoder exists to avoid. Mode selection, version capacity,
 * error-correction blocks and mask penalties are asserted in co-located unit tests
 * against published spec vectors. This file tests the ENDPOINT contract.
 */

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'SecurePass123!', name: 'Admin User' }

/** One stored scan or click, as the `analytics_events` table holds it. */
interface StoredEvent {
  readonly visitor_hash: string
  readonly properties: Record<string, unknown>
}

/**
 * The events of one type and slug the store holds, oldest first, read from
 * `analytics_events` itself. Used wherever a criterion observes what the
 * DEFAULT `audience-only` profile stores: that profile lists no scan or click
 * through the admin events reader, so the store is read directly. A scan is
 * written after its redirect is answered, so callers poll.
 */
const storedEvents = async (
  executeQuery: ExecuteQueryFn,
  eventType: 'qr_scan' | 'link_click',
  slug?: string
): Promise<readonly StoredEvent[]> =>
  (
    await executeQuery(
      slug === undefined
        ? `SELECT visitor_hash, properties FROM system.analytics_events WHERE event_type = $1 ORDER BY "timestamp"`
        : `SELECT visitor_hash, properties FROM system.analytics_events WHERE event_type = $1 AND event_name = $2 ORDER BY "timestamp"`,
      slug === undefined ? [eventType] : [eventType, slug]
    )
  ).rows as readonly StoredEvent[]

/** A window wide enough to hold every event a criterion writes. */
const WINDOW = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`

test.describe('US-LINKS-QR-CODES: A scalable QR per link, with scans counted apart', () => {
  test(
    'APP-LINKS-QR-CODES-001: should return image/svg+xml for a declared link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app declaring one short link
      await startServerWithSchema({
        name: 'links-qr',
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: the QR image is requested
      const response = await request.get('/l/flyer.svg')

      // THEN: SVG, not PNG — a poster and a slide need different sizes from the
      // same asset, and a raster would have to guess which
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('image/svg+xml')
      expect(await response.text()).toContain('<svg')
    }
  )

  test(
    'APP-LINKS-QR-CODES-002: should be byte-identical across requests and never stored by a cache',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app declaring one short link
      await startServerWithSchema({
        name: 'links-qr-cache',
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: the same image is requested twice
      const first = await request.get('/l/flyer.svg')
      const second = await request.get('/l/flyer.svg')

      // THEN: deterministic output, no random ids and no timestamps, which lets
      // the unit tests assert exact strings
      expect(await first.text()).toBe(await second.text())

      // THEN: no cache keeps it, so the code answered is always the link's own today
      expect(first.headers()['cache-control']).toBe('no-store')
    }
  )

  // GIVEN: an app declaring one short link
  test(
    'APP-LINKS-QR-CODES-003: should encode the absolute short URL carrying the QR marker',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link whose QR will be printed rather than clicked
      await startServerWithSchema({
        name: 'links-qr-payload',
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: the emitted SVG is read
      const svg = await (await request.get('/l/flyer.svg')).text()

      // THEN: the accessible title names the marked short URL — a QR encoding the
      // DESTINATION rather than the short link would be unmeasurable and could
      // never be re-pointed, which defeats the entire point of printing it.
      expect(svg).toContain('/l/flyer')
      expect(svg).toContain('qr=1')
    }
  )
  // GIVEN: an app declaring one short link

  test(
    'APP-LINKS-QR-CODES-004: should record nothing when the QR image itself is fetched',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await startServerWithSchema({
        name: 'links-qr-no-event',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the image is fetched — by a designer, a CMS, or a preview crawler
      await request.get('/l/flyer.svg')

      // THEN: nothing is recorded. A render is not a scan; counting it would let
      // a page that embeds the QR manufacture scans on every page load.
      const body = (await (
        await request.get('/api/analytics/events?event_type=qr_scan')
      ).json()) as { events: readonly unknown[] }
      expect(body.events).toHaveLength(0)
    }
    // GIVEN: an app declaring one short link
  )

  test(
    'APP-LINKS-QR-CODES-005: should record a scan when the encoded URL is followed, and not forward the marker',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await startServerWithSchema({
        name: 'links-qr-scan',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a phone camera opens the encoded address
      const response = await request.get('/l/flyer?qr=1', { maxRedirects: 0 })

      // THEN: a scan is recorded, and the marker — which is ours, not the
      // destination's — is stripped before forwarding
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('https://example.com/offer')

      const body = (await (
        await request.get('/api/analytics/events?event_type=qr_scan&event_name=flyer')
      ).json()) as { events: readonly unknown[] }
      expect(body.events).toHaveLength(1)
      // GIVEN: an app declaring one short link
    }
  )

  test(
    'APP-LINKS-QR-CODES-006: should answer 404 for an unknown slug rather than a QR of a dead link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app whose link table does not contain the requested slug
      await startServerWithSchema({
        name: 'links-qr-unknown',
        links: [{ slug: 'known', to: 'https://example.com/a' }],
      })

      // WHEN: an image is requested for a slug that was never declared
      const response = await request.get('/l/never-existed.svg')

      // THEN: no image. Rendering a QR for a slug that resolves to nothing is the
      // worst outcome available here — it gets printed, and it fails silently in
      // the field long after anyone could fix it.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-LINKS-QR-CODES-007: should answer 410 for a dead link, consistent with its redirect',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link that has expired
      await startServerWithSchema({
        name: 'links-qr-expired',
        links: [
          {
            slug: 'ended',
            to: 'https://example.com/a',
            lifecycle: { validUntil: '2020-01-01T00:00:00Z' },
          },
        ],
      })

      // WHEN: its QR is requested
      const response = await request.get('/l/ended.svg')

      // THEN: the image endpoint agrees with the redirect endpoint. If the two
      // disagreed, an operator could print a QR for a link that no longer works.
      expect(response.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-QR-CODES-008: should never let the .svg suffix shadow a link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a slug ENDING in the letters svg, but with no dot — the schema
      // THEN: the contract above holds
      // forbids dots precisely so this split is exact
      await startServerWithSchema({
        name: 'links-qr-suffix',
        links: [{ slug: 'logosvg', to: 'https://example.com/logo' }],
      })

      // WHEN: the bare slug is requested
      const link = await request.get('/l/logosvg', { maxRedirects: 0 })

      // THEN: it resolves as a link, not as a QR request for `logo`
      expect(link.status()).toBe(302)
      expect(link.headers()['location']).toBe('https://example.com/logo')

      // GIVEN: an app declaring one short link
      // AND: its own QR is still reachable
      expect((await request.get('/l/logosvg.svg')).headers()['content-type']).toContain('svg')
    }
  )

  test(
    'APP-LINKS-QR-CODES-009: should record no scan for a visitor sending Sec-GPC: 1, while still forwarding them without the marker',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a printed flyer and a printed poster, analytics on with every
      // default
      await startServerWithSchema({
        name: 'links-qr-gpc',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [
          { slug: 'flyer', to: 'https://example.com/offer' },
          { slug: 'poster', to: 'https://example.com/event' },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)
      const scans = async (slug: string): Promise<number> =>
        (
          (await (
            await request.get(`/api/analytics/events?event_type=qr_scan&event_name=${slug}`)
          ).json()) as { events: readonly unknown[] }
        ).events.length

      // WHEN: a phone whose browser sends the Global Privacy Control signal
      // scans the flyer, then an ordinary phone scans the poster
      const declined = await request.get('/l/flyer?qr=1', {
        headers: { 'Sec-GPC': '1' },
        maxRedirects: 0,
      })
      const counted = await request.get('/l/poster?qr=1', { maxRedirects: 0 })

      // THEN: both are forwarded, and the marker never reaches the destination
      expect(declined.status()).toBe(302)
      expect(declined.headers()['location']).toBe('https://example.com/offer')
      expect(counted.status()).toBe(302)

      // AND: the ordinary scan is recorded (positive control) and the
      // signalled one is not
      await expect.poll(() => scans('poster'), { timeout: 5000 }).toBe(1)
      expect(await scans('flyer')).toBe(0)
    }
  )

  test(
    'APP-LINKS-QR-CODES-010: under the audience-only profile, a scan stores the slug, the target, the device and the destination without its query string, with one identifier shared by every visitor',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      const readScans = async (): Promise<readonly StoredEvent[]> =>
        storedEvents(executeQuery, 'qr_scan', 'poster')

      // GIVEN: a poster QR whose destination carries a tracking query
      await startServerWithSchema({
        name: 'links-qr-audience-only',
        analytics: { profile: 'audience-only' },
        auth: AUTH,
        links: [
          {
            slug: 'poster',
            to: 'https://example.com/festival?seat=B12&ref=poster-lyon',
            utm: { source: 'poster', campaign: 'summer-festival' },
          },
        ],
      })

      // WHEN: two different phones scan it
      for (const userAgent of [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      ]) {
        const response = await request.get('/l/poster?qr=1', {
          headers: { 'User-Agent': userAgent },
          maxRedirects: 0,
        })
        expect(response.status()).toBe(302)
      }

      // THEN: two scans are stored with the slug, the target, the device and
      // the destination stripped of its query string, and nothing else
      await expect.poll(async () => (await readScans()).length, { timeout: 5000 }).toBe(2)
      const stored = await readScans()
      for (const scan of stored) {
        expect(Object.keys(scan.properties).sort()).toEqual([
          'browserName',
          'destination',
          'deviceType',
          'osName',
          'slug',
          'targetIndex',
        ])
        expect(scan.properties['destination']).toBe('https://example.com/festival')
      }
      expect(stored.map((scan) => scan.properties['osName']).sort()).toEqual(['Android', 'iOS'])

      // AND: both phones share one identifier
      expect(stored[0]?.visitor_hash).toBeTruthy()
      expect(stored[1]?.visitor_hash).toBe(stored[0]?.visitor_hash)
    }
  )

  test(
    'API-LINKS-QR-CODES-001: should paint a quiet zone and carry an accessible title',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      await startServerWithSchema({
        name: 'links-qr-a11y',
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: the emitted SVG is read
      const svg = await (await request.get('/l/flyer.svg')).text()

      // THEN: a PAINTED quiet zone, not merely an empty one — a transparent QR
      // on a dark background is unscannable, and the failure only shows up on
      // the one page that happens to be dark
      // GIVEN: an app declaring one short link
      expect(svg).toContain('<rect')
      expect(svg).toContain('role="img"')
      expect(svg).toContain('<title')
    }
  )

  test(
    'API-LINKS-QR-CODES-002: should emit one merged path rather than a rect per module',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with authentication configured
      await startServerWithSchema({
        name: 'links-qr-path',
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: an anonymous visitor requests the image
      const svg = await (await request.get('/l/flyer.svg')).text()

      // THEN: run-merged geometry. A ~1000-module symbol drawn as rects is ~60 KB
      // and 1000 DOM nodes; merged it is ~12 KB and one — which matters most when
      // the component inlines it into a page.
      expect(svg).toContain('<path')
      const rects = svg.match(/<rect/g)?.length ?? 0
      expect(rects).toBeLessThanOrEqual(2)
    }
  )

  test(
    'API-LINKS-QR-CODES-003: should serve the QR publicly to an anonymous visitor',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an app with authentication configured
      await startServerWithSchema({
        name: 'links-qr-public',
        auth: AUTH,
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })

      // WHEN: an anonymous visitor requests the image
      const response = await request.get('/l/flyer.svg')

      // THEN: it is public. The QR is embedded in emails, PDFs and external
      // sites, none of which carry a session.
      expect(response.status()).toBe(200)
    }
  )

  test(
    "APP-LINKS-QR-CODES-011: should encode the instance's configured origin whatever host a request names",
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link printed on a poster, on an instance whose operator set its public address
      await startServerWithSchema(
        {
          name: 'links-qr-origin',
          links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
        },
        { env: { BASE_URL: 'https://go.bakery-lumiere.example' }, mode: 'spawn' }
      )

      // WHEN: its code is requested naming another host
      const svg = await (
        await request.get('/l/flyer.svg', {
          headers: { Host: 'elsewhere.example', 'X-Forwarded-Host': 'elsewhere.example' },
        })
      ).text()

      // THEN: the code encodes the configured origin, and no other host
      expect(svg).toContain('https://go.bakery-lumiere.example/l/flyer?qr=1')
      expect(svg).not.toContain('elsewhere.example')
    }
  )

  test(
    'APP-LINKS-QR-CODES-REGRESSION: fetch the image, follow the encoded URL, and see the scan counted apart',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, signOut, request, executeQuery }) => {
      // Boots on the DEFAULT profile. Every scan and click below is read from
      // the store itself, since that profile lists none through the admin
      // events reader; the admin session is kept for the sign-out step last.
      await startServerWithSchema({
        name: 'links-qr-regression',
        analytics: true,
        auth: AUTH,
        links: [
          { slug: 'flyer', to: 'https://example.com/offer' },
          // Links are declared per-slug, so the dead-link and suffix-shadowing
          // shapes are just more entries in the SAME boot config.
          {
            slug: 'ended',
            to: 'https://example.com/a',
            lifecycle: { validUntil: '2020-01-01T00:00:00Z' },
          },
          { slug: 'logosvg', to: 'https://example.com/logo' },
          // Scanned with and without the Global Privacy Control signal (AC-009).
          { slug: 'leaflet', to: 'https://example.com/leaflet' },
          { slug: 'poster', to: 'https://example.com/event' },
          // Scanned under the default audience-only profile (AC-010).
          { slug: 'festival', to: 'https://example.com/festival?seat=B12&ref=poster-lyon' },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)

      await test.step('APP-LINKS-QR-CODES-001: the image is a scalable SVG', async () => {
        const response = await request.get('/l/flyer.svg')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('image/svg+xml')
      })

      await test.step('APP-LINKS-QR-CODES-002: the image is byte-identical across requests and kept by no cache', async () => {
        const first = await request.get('/l/flyer.svg')
        const second = await request.get('/l/flyer.svg')
        expect(await first.text()).toBe(await second.text())
        expect(first.headers()['cache-control']).toBe('no-store')
      })

      await test.step('APP-LINKS-QR-CODES-003: the payload is the marked SHORT url, not the destination', async () => {
        const svg = await (await request.get('/l/flyer.svg')).text()
        // A QR encoding the DESTINATION would be unmeasurable and could never be
        // re-pointed -- which defeats the entire point of printing it.
        expect(svg).toContain('/l/flyer')
        expect(svg).toContain('qr=1')
        expect(svg).not.toContain('example.com/offer')
      })

      await test.step('API-LINKS-QR-CODES-001: a PAINTED quiet zone and an accessible title', async () => {
        const svg = await (await request.get('/l/flyer.svg')).text()
        // Painted, not merely empty: a transparent QR on a dark background is
        // unscannable, and it only fails on the one page that happens to be dark.
        expect(svg).toContain('<rect')
        expect(svg).toContain('role="img"')
        expect(svg).toContain('<title')
      })

      await test.step('API-LINKS-QR-CODES-002: one merged path rather than a rect per module', async () => {
        const svg = await (await request.get('/l/flyer.svg')).text()
        // A ~1000-module symbol drawn as rects is ~60 KB and 1000 DOM nodes;
        // merged it is ~12 KB and one.
        expect(svg).toContain('<path')
        const rects = svg.match(/<rect/g)?.length ?? 0
        expect(rects).toBeLessThanOrEqual(2)
      })

      await test.step('APP-LINKS-QR-CODES-004: fetching it records nothing', async () => {
        expect(await storedEvents(executeQuery, 'qr_scan')).toHaveLength(0)
      })

      await test.step('APP-LINKS-QR-CODES-005: following the encoded URL records a scan', async () => {
        await request.get('/l/flyer?qr=1', { maxRedirects: 0 })
        await expect
          .poll(async () => (await storedEvents(executeQuery, 'qr_scan', 'flyer')).length, {
            timeout: 5000,
          })
          .toBe(1)
      })

      await test.step('APP-LINKS-QR-CODES-005: an ordinary click is counted separately', async () => {
        await request.get('/l/flyer', { maxRedirects: 0 })
        await expect
          .poll(async () => (await storedEvents(executeQuery, 'link_click', 'flyer')).length, {
            timeout: 5000,
          })
          .toBe(1)
        expect(await storedEvents(executeQuery, 'qr_scan', 'flyer')).toHaveLength(1)
      })

      // How many scans of one slug the store holds.
      const scans = async (slug: string): Promise<number> =>
        (await storedEvents(executeQuery, 'qr_scan', slug)).length

      await test.step('APP-LINKS-QR-CODES-009: a Sec-GPC:1 scan is forwarded without the marker but not recorded', async () => {
        const declined = await request.get('/l/leaflet?qr=1', {
          headers: { 'Sec-GPC': '1' },
          maxRedirects: 0,
        })
        const counted = await request.get('/l/poster?qr=1', { maxRedirects: 0 })
        expect(declined.status()).toBe(302)
        expect(declined.headers()['location']).toBe('https://example.com/leaflet')
        expect(counted.status()).toBe(302)
        await expect.poll(() => scans('poster'), { timeout: 5000 }).toBe(1)
        expect(await scans('leaflet')).toBe(0)
      })

      // The scans of the `festival` link, as the store holds them.
      const readFestivalScans = async () => storedEvents(executeQuery, 'qr_scan', 'festival')

      await test.step('APP-LINKS-QR-CODES-010: under the default audience-only profile, a scan keeps its slug, target, device and bare destination, on one shared identifier', async () => {
        for (const userAgent of [
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
        ]) {
          const response = await request.get('/l/festival?qr=1', {
            headers: { 'User-Agent': userAgent },
            maxRedirects: 0,
          })
          expect(response.status()).toBe(302)
        }
        await expect.poll(async () => (await readFestivalScans()).length, { timeout: 5000 }).toBe(2)
        const stored = await readFestivalScans()
        for (const scan of stored) {
          expect(Object.keys(scan.properties).sort()).toEqual([
            'browserName',
            'destination',
            'deviceType',
            'osName',
            'slug',
            'targetIndex',
          ])
          expect(scan.properties['destination']).toBe('https://example.com/festival')
        }
        expect(stored.map((scan) => scan.properties['osName']).sort()).toEqual(['Android', 'iOS'])
        expect(stored[1]?.visitor_hash).toBe(stored[0]?.visitor_hash)
      })

      await test.step('APP-LINKS-QR-CODES-006: an unknown slug answers 404, not a QR of nothing', async () => {
        expect((await request.get('/l/never-existed.svg')).status()).toBe(404)
        // Positive control: the endpoint is reachable and DOES serve a real slug,
        // so the 404 above is about the slug and not about the route being absent.
        expect((await request.get('/l/flyer.svg')).status()).toBe(200)
      })

      await test.step('APP-LINKS-QR-CODES-007: a dead link answers 410, agreeing with its redirect', async () => {
        // If the image endpoint and the redirect endpoint disagreed, an operator
        // could print a QR for a link that no longer works.
        expect((await request.get('/l/ended.svg')).status()).toBe(410)
        expect((await request.get('/l/ended', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('APP-LINKS-QR-CODES-008: the .svg suffix never shadows a link', async () => {
        // `logosvg` ends in the letters svg but carries no dot -- the schema forbids
        // dots in a slug precisely so this split is exact.
        const link = await request.get('/l/logosvg', { maxRedirects: 0 })
        expect(link.status()).toBe(302)
        expect(link.headers()['location']).toBe('https://example.com/logo')

        // ...and its own QR is still reachable.
        expect((await request.get('/l/logosvg.svg')).headers()['content-type']).toContain('svg')
      })

      // Signing out ends the admin session; only the reboot on another origin comes after it.
      await test.step('API-LINKS-QR-CODES-003: the QR is served publicly to an anonymous visitor', async () => {
        // Control that the sign-out actually took effect -- otherwise this step
        // would still be measuring the admin session. The overview is a reader
        // the admin is answered on this profile, so the change of answer is the
        // session ending, not the reader refusing everyone.
        const overview = `/api/analytics/overview?${WINDOW}`
        expect((await request.get(overview)).status()).toBe(200)
        await signOut()
        expect((await request.get(overview)).status()).not.toBe(200)

        // The QR is embedded in emails, PDFs and external sites, none of which
        // carry a session.
        expect((await request.get('/l/flyer.svg')).status()).toBe(200)
      })

      await test.step("APP-LINKS-QR-CODES-011: the code encodes the instance's configured origin whatever host a request names", async () => {
        await startServerWithSchema(
          {
            name: 'links-qr-origin-regression',
            links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
          },
          { env: { BASE_URL: 'https://go.bakery-lumiere.example' }, mode: 'spawn' }
        )
        const svg = await (
          await request.get('/l/flyer.svg', {
            headers: { Host: 'elsewhere.example', 'X-Forwarded-Host': 'elsewhere.example' },
          })
        ).text()
        expect(svg).toContain('https://go.bakery-lumiere.example/l/flyer?qr=1')
        expect(svg).not.toContain('elsewhere.example')
      })
    }
  )
})
