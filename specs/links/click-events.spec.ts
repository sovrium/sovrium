/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Link Click Events
 *
 * Source: src/domain/models/app/analytics/event-type.ts
 *
 * Validates: US-LINKS-CLICK-EVENTS A click is recorded in exactly ONE place — a row
 * in system.analytics_events — and read back through the six aggregation readers,
 * whose shared clause is parameterised by event type.
 *
 * The criteria that matter most here are -007 (clicks must not inflate page-view
 * figures) and -006 (nothing is recorded when analytics is off), because both fail
 * SILENTLY — the redirect keeps working either way.
 */

interface EventsResponse {
  readonly events: ReadonlyArray<{
    readonly event_type: string
    readonly event_name: string
    readonly visitor_hash: string
    readonly properties: Record<string, unknown>
  }>
}

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'SecurePass123!', name: 'Admin User' }

/**
 * Every analytics READER requires an explicit window. `API-ERRORS-005` pins a
 * canonical 400 for `/overview` called without `from`/`to`, so omitting them
 * here would contradict a shipped, passing spec rather than merely be laxer.
 */
/**
 * The rows of `/api/analytics/events` for a query string.
 *
 * A click is written fire-and-forget by design (the redirect never waits on
 * analytics), and a page view lands after the document that reported it. So
 * every read of an event written by the step itself is POLLED through this
 * reader: a single read races the writer and passes or fails on timing.
 */
const readEvents = async (
  request: APIRequestContext,
  query: string
): Promise<EventsResponse['events']> =>
  ((await (await request.get(`/api/analytics/events?${query}`)).json()) as EventsResponse).events

/**
 * The clicks the store holds for one slug, read from `analytics_events`
 * itself. The audience-only criteria are about what that profile STORES, and
 * the profile lists no click through the admin events reader, so the store
 * is read directly. Polled like {@link readEvents}: the write is
 * fire-and-forget.
 */
const storedClicks = async (
  executeQuery: ExecuteQueryFn,
  slug: string
): Promise<EventsResponse['events']> =>
  (
    await executeQuery(
      `SELECT event_type, event_name, visitor_hash, properties FROM system.analytics_events WHERE event_type = 'link_click' AND event_name = $1 ORDER BY "timestamp"`,
      [slug]
    )
  ).rows as EventsResponse['events']

/** The `pageViews` figure the overview reader returns for a query string. */
const readPageViews = async (request: APIRequestContext, query: string): Promise<number> =>
  (
    (await (await request.get(`/api/analytics/overview?${query}`)).json()) as {
      summary: { pageViews: number }
    }
  ).summary.pageViews

const WINDOW = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`

test.describe('US-LINKS-CLICK-EVENTS: Clicks recorded once, on the store that already exists', () => {
  test(
    'APP-LINKS-CLICK-EVENTS-001: should record exactly one link_click event named for the slug',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app with analytics enabled and one declared link
      await startServerWithSchema({
        name: 'links-click-recorded',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'spring', to: 'https://example.com/pricing' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: one visitor follows the link once
      await request.get('/l/spring', { maxRedirects: 0 })

      // THEN: exactly one event, typed and named. Exactly ONE matters: a double
      // write would inflate every figure by a constant nobody would notice.
      await expect
        .poll(
          async () =>
            (await readEvents(request, 'event_type=link_click')).filter(
              (e) => e.event_name === 'spring'
            ).length
        )
        .toBe(1)
      const mine = (await readEvents(request, 'event_type=link_click')).filter(
        (e) => e.event_name === 'spring'
      )
      expect(mine).toHaveLength(1)
      expect(mine[0]?.event_type).toBe('link_click')
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-002: should record merged UTM, device, browser, OS and referrer on the event',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a campaign-tagged link on an analytics-enabled app
      await startServerWithSchema({
        name: 'links-click-properties',
        analytics: { profile: 'full' },
        auth: AUTH,
        links: [
          {
            slug: 'spring',
            to: 'https://example.com/pricing',
            utm: { source: 'linkedin', medium: 'social', campaign: 'q3' },
          },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor follows it
      await request.get('/l/spring', { maxRedirects: 0 })

      // THEN: the property KEYS match a page view's exactly. That is what lets
      // the existing device/referrer/campaign readers serve links with no
      // mapping layer — the reuse this whole feature is built on.
      await expect
        .poll(async () => (await readEvents(request, 'event_type=link_click')).length)
        .toBe(1)
      const properties = (await readEvents(request, 'event_type=link_click'))[0]?.properties ?? {}
      expect(properties['utmSource']).toBe('linkedin')
      expect(properties['utmCampaign']).toBe('q3')
      expect(properties).toHaveProperty('deviceType')
      expect(properties).toHaveProperty('browserName')
      expect(properties['slug']).toBe('spring')
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-003: should record a qr_scan for a marked arrival, and strip the marker',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an analytics-enabled app whose link is printed on a flyer
      await startServerWithSchema({
        name: 'links-scan',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'flyer', to: 'https://example.com/offer' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: someone arrives via the encoded QR URL
      const response = await request.get('/l/flyer?qr=1', { maxRedirects: 0 })

      // THEN: it is a scan, not a click — "did the flyer work, or the tweet?" is
      // the question an operator printing things always has
      await expect
        .poll(async () =>
          (await readEvents(request, 'event_type=qr_scan')).some((e) => e.event_name === 'flyer')
        )
        .toBe(true)

      // AND: the marker is ours, so it must not leak onto the destination
      expect(response.headers()['location']).not.toContain('qr=1')
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-004: should record targetIndex even for a single-destination link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a link with one destination
      await startServerWithSchema({
        name: 'links-target-index',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'single', to: 'https://example.com/only' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: it is followed once
      await request.get('/l/single', { maxRedirects: 0 })

      // THEN: the attribution key is present from the first click. Adding it
      // later would leave the earliest months of data unattributable — exactly
      // the window an A/B dashboard would most want to look back at.
      await expect
        .poll(async () => (await readEvents(request, 'event_type=link_click')).length)
        .toBe(1)
      const events = await readEvents(request, 'event_type=link_click')
      expect(events[0]?.properties['targetIndex']).toBe(0)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-005: should not record a DNT visitor, while still redirecting them',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app with analytics on (Do Not Track is always honoured)
      await startServerWithSchema({
        name: 'links-dnt',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'private', to: 'https://example.com/p' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor who has asked not to be tracked follows the link
      const response = await request.get('/l/private', {
        headers: { DNT: '1' },
        maxRedirects: 0,
      })

      // THEN: they still get where they were going. Privacy must not cost the
      // visitor the thing they clicked — declining to be measured is not
      // declining to be served.
      expect(response.status()).toBe(302)

      // AND: nothing about them is stored
      const body = (await (
        await request.get('/api/analytics/events?event_type=link_click')
      ).json()) as EventsResponse
      expect(body.events.some((e) => e.event_name === 'private')).toBe(false)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-006: should redirect with no analytics block declared, recording nothing',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an operator who never switched analytics on
      await startServerWithSchema({
        name: 'links-no-analytics',
        links: [{ slug: 'plain', to: 'https://example.com/p' }],
      })

      // WHEN: a visitor follows the link
      const response = await request.get('/l/plain', { maxRedirects: 0 })

      // THEN: it still works. Short links are a routing feature, and gating them
      // on analytics would fuse two features that should stand apart.
      expect(response.status()).toBe(302)

      // AND: the analytics API is not mounted at all.
      const events = await request.get('/api/analytics/events?event_type=link_click')
      expect(events.status()).toBe(404)

      // AND — the assertion that actually carries the privacy claim — no row
      // was WRITTEN. The 404 above proves only that the READ route is
      // unmounted; it says nothing about the redirect handler, which could be
      // stamping visitor hashes and user agents into `analytics_events`
      // unconditionally instead of gating on `app.analytics`. That table
      // exists regardless of the config flag, so it has to be read directly.
      //
      // Positive control: the same query shape returns a row (COUNT always
      // does), which distinguishes "the table is there and holds nothing" from
      // "the query never reached a table at all".
      const written = await executeQuery(
        "SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'link_click'"
      )
      expect(written).toHaveProperty('count')
      expect(Number(written.count)).toBe(0)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-007: should NOT inflate page-view figures with click events',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, page }) => {
      await startServerWithSchema({
        name: 'links-no-inflation',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'spring', to: 'https://example.com/pricing' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // GIVEN: a baseline page-view count, read once the view of `/` has landed
      const empty = await readPageViews(request, WINDOW)
      await page.goto('/')
      await expect.poll(() => readPageViews(request, WINDOW)).toBeGreaterThan(empty)
      const before = await readPageViews(request, WINDOW)

      // WHEN: several clicks are recorded, and have landed, so a reader that
      // blended them in would see them
      await request.get('/l/spring', { maxRedirects: 0 })
      await request.get('/l/spring', { maxRedirects: 0 })
      await expect
        .poll(
          async () => (await readEvents(request, 'event_type=link_click&event_name=spring')).length
        )
        .toBe(2)

      // THEN: page views are untouched. This is the highest-value assertion in
      // the file: the readers are shared, so a missing event-type filter would
      // silently blend two populations and every historical figure would move.
      expect(await readPageViews(request, WINDOW)).toBe(before)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-008: should return a click time series from the existing overview reader',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an analytics-enabled app with one clicked link
      await startServerWithSchema({
        name: 'links-overview-reuse',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'spring', to: 'https://example.com/p' }],
      })
      await createAuthenticatedAdmin(ADMIN)
      await request.get('/l/spring', { maxRedirects: 0 })

      // WHEN: the SAME endpoint that serves page views is asked for clicks
      const response = await request.get(`/api/analytics/overview?event_type=link_click&${WINDOW}`)

      // THEN: it answers, with no parallel endpoint having been built
      expect(response.status()).toBe(200)

      // POLLED, not read once: the click write is fire-and-forget by design (the
      // redirect must not wait on analytics), so a single read races the writer.
      // Asserting immediately would be a flake by construction — passing or
      // failing on timing rather than on behaviour.
      await expect
        .poll(async () => {
          const polled = await request.get(
            `/api/analytics/overview?event_type=link_click&${WINDOW}`
          )
          const body = (await polled.json()) as { summary: { pageViews: number } }
          return body.summary.pageViews
        })
        .toBeGreaterThan(0)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-009: should narrow every reader to one link via event_name',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: two links, clicked a different number of times each
      await startServerWithSchema({
        name: 'links-narrowing',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [
          { slug: 'alpha', to: 'https://example.com/a' },
          { slug: 'beta', to: 'https://example.com/b' },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)

      await request.get('/l/alpha', { maxRedirects: 0 })
      await request.get('/l/beta', { maxRedirects: 0 })
      await request.get('/l/beta', { maxRedirects: 0 })

      // WHEN: the raw reader is narrowed to one link
      await expect
        .poll(
          async () => (await readEvents(request, 'event_type=link_click&event_name=beta')).length
        )
        .toBe(2)
      const events = await readEvents(request, 'event_type=link_click&event_name=beta')

      // THEN: only that link's clicks come back
      expect(events).toHaveLength(2)
      expect(events.every((e) => e.event_name === 'beta')).toBe(true)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-010: should share a visitor hash between a click and a following page view',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, page }) => {
      // GIVEN: a link pointing back into the app, so a click is followed by a
      // page view from the same visitor
      await startServerWithSchema({
        name: 'links-visitor-join',
        analytics: { profile: 'full' },
        auth: AUTH,
        links: [{ slug: 'internal', to: '/' }],
      })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the same visitor clicks a link and then loads a page
      await page.goto('/l/internal')
      await expect
        .poll(async () => (await readEvents(request, 'event_type=link_click')).length)
        .toBe(1)
      await expect
        .poll(async () => (await readEvents(request, 'event_type=page_view')).length)
        .toBeGreaterThan(0)

      // THEN: both events carry the same visitor hash, so a funnel can be built
      // later without a second identity scheme
      const clicks = await readEvents(request, 'event_type=link_click')
      const views = await readEvents(request, 'event_type=page_view')
      expect(clicks[0]?.visitor_hash).toBeTruthy()
      expect(views[0]?.visitor_hash).toBe(clicks[0]?.visitor_hash)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-012: should return an EMPTY result for an unrecognised event_type',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app with both page views and clicks recorded
      await startServerWithSchema({
        name: 'links-unknown-event-type',
        analytics: FULL_ANALYTICS,
        auth: AUTH,
        links: [{ slug: 'spring', to: 'https://example.com/p' }],
      })
      await createAuthenticatedAdmin(ADMIN)
      await request.get('/l/spring', { maxRedirects: 0 })

      // WHEN: a reader is asked for a population that does not exist — a typo, or
      // a client built against a newer event type than the server knows
      const response = await request.get(`/api/analytics/overview?event_type=lnik_click&${WINDOW}`)

      // THEN: empty, not unfiltered. This is the fail-safe direction: an
      // unrecognised filter that silently fell back to "no filter" would return
      // the page-view totals under a click-shaped question, and the caller would
      // read a plausible number that answers something else entirely. Empty is
      // obviously wrong; plausible-and-wrong is not.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { summary: { pageViews: number } }
      expect(body.summary.pageViews).toBe(0)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-013: should never record a visitor sending Sec-GPC: 1, on every app, while redirecting every visitor',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      const app = {
        name: 'links-gpc',
        auth: AUTH,
        links: [
          { slug: 'webinar', to: 'https://example.com/webinar' },
          { slug: 'newsletter', to: 'https://example.com/newsletter' },
        ],
      } as const

      // GIVEN: an app with analytics on (no option reaches Global Privacy Control)
      await startServerWithSchema({ ...app, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor whose browser sends the Global Privacy Control signal
      // follows one link, then a visitor sending `Sec-GPC: 0` follows another
      const declined = await request.get('/l/webinar', {
        headers: { 'Sec-GPC': '1' },
        maxRedirects: 0,
      })
      const zero = await request.get('/l/newsletter', {
        headers: { 'Sec-GPC': '0' },
        maxRedirects: 0,
      })

      // THEN: both reach their destination; declining to be measured is not
      // declining to be served
      expect(declined.status()).toBe(302)
      expect(declined.headers()['location']).toBe('https://example.com/webinar')
      expect(zero.status()).toBe(302)

      // AND: `Sec-GPC: 0` is no signal, so that click is recorded (positive
      // control), and nothing is recorded for the signalled visitor
      await expect
        .poll(
          async () =>
            (await readEvents(request, 'event_type=link_click&event_name=newsletter')).length,
          {
            timeout: 5000,
          }
        )
        .toBe(1)
      expect(await readEvents(request, 'event_type=link_click&event_name=webinar')).toHaveLength(0)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-014: under the audience-only profile, a click stores the slug, the target, the device and the destination without its query string, with no referrer or campaign and one identifier shared by every visitor, and still counts toward maxClicks',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a campaign-tagged link capped at two clicks, whose destination
      // carries a personal coupon in its query string
      await startServerWithSchema({
        name: 'links-audience-only',
        analytics: { profile: 'audience-only' },
        auth: AUTH,
        links: [
          {
            slug: 'spring',
            to: 'https://example.com/pricing?coupon=CLAIRE-SPRING-10',
            utm: { source: 'linkedin', medium: 'social', campaign: 'q2-launch' },
            lifecycle: { maxClicks: 2 },
          },
        ],
      })

      // WHEN: two different visitors, each arriving from a social post, follow it
      const iphone =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
      const windows =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
      for (const userAgent of [iphone, windows]) {
        const response = await request.get('/l/spring', {
          headers: {
            'User-Agent': userAgent,
            Referer: 'https://www.linkedin.com/feed/update/urn:li:activity:7123',
          },
          maxRedirects: 0,
        })
        expect(response.status()).toBe(302)
      }

      // THEN: two clicks are stored, each with only the slug, the target, the
      // device and the destination stripped of its query string
      await expect
        .poll(async () => (await storedClicks(executeQuery, 'spring')).length, { timeout: 5000 })
        .toBe(2)
      const clicks = await storedClicks(executeQuery, 'spring')
      const devices = clicks.map((click) => click.properties['deviceType']).sort()
      expect(devices).toEqual(['desktop', 'mobile'])
      for (const click of clicks) {
        expect(Object.keys(click.properties).sort()).toEqual([
          'browserName',
          'destination',
          'deviceType',
          'osName',
          'slug',
          'targetIndex',
        ])
        expect(click.properties['slug']).toBe('spring')
        expect(click.properties['targetIndex']).toBe(0)
        expect(click.properties['destination']).toBe('https://example.com/pricing')
      }

      // AND: the two visitors share one identifier, so no click can be tied
      // back to the visitor who made it
      expect(clicks[0]?.visitor_hash).toBeTruthy()
      expect(clicks[1]?.visitor_hash).toBe(clicks[0]?.visitor_hash)

      // AND: those rows still count toward the cap, so the third click is refused
      const third = await request.get('/l/spring', { maxRedirects: 0 })
      expect(third.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-CLICK-EVENTS-REGRESSION: click, scan, DNT and analytics-off, read through the existing readers',
    { tag: ['@regression', '@domain:links'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      request,
      page,
      executeQuery,
    }) => {
      await startServerWithSchema({
        name: 'links-events-regression',
        analytics: { profile: 'full' },
        auth: AUTH,
        links: [
          { slug: 'spring', to: 'https://example.com/p', utm: { source: 'linkedin' } },
          { slug: 'flyer', to: 'https://example.com/f' },
          // Links are declared per-slug, so the remaining reader criteria are just
          // more entries in the SAME boot config.
          { slug: 'alpha', to: 'https://example.com/a' },
          { slug: 'beta', to: 'https://example.com/b' },
          // Points back into the app so a click is followed by a page view from
          // the same visitor (AC-010).
          { slug: 'internal', to: '/' },
          // Followed with and without the Global Privacy Control signal (AC-013).
          { slug: 'webinar', to: 'https://example.com/webinar' },
          { slug: 'newsletter', to: 'https://example.com/newsletter' },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)

      await test.step('APP-LINKS-CLICK-EVENTS-001: a click records one typed event', async () => {
        await request.get('/l/spring', { maxRedirects: 0 })
        await expect
          .poll(
            async () =>
              (await readEvents(request, 'event_type=link_click&event_name=spring')).length
          )
          .toBe(1)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-003: a marked arrival records a scan instead', async () => {
        await request.get('/l/flyer?qr=1', { maxRedirects: 0 })
        await expect
          .poll(
            async () => (await readEvents(request, 'event_type=qr_scan&event_name=flyer')).length
          )
          .toBe(1)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-005: a DNT visitor is served but not recorded', async () => {
        const response = await request.get('/l/spring', {
          headers: { DNT: '1' },
          maxRedirects: 0,
        })
        expect(response.status()).toBe(302)
        const body = (await (
          await request.get('/api/analytics/events?event_type=link_click&event_name=spring')
        ).json()) as EventsResponse
        expect(body.events).toHaveLength(1)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-013: a Sec-GPC:1 visitor is served but not recorded, a Sec-GPC:0 one is recorded', async () => {
        const declined = await request.get('/l/webinar', {
          headers: { 'Sec-GPC': '1' },
          maxRedirects: 0,
        })
        const zero = await request.get('/l/newsletter', {
          headers: { 'Sec-GPC': '0' },
          maxRedirects: 0,
        })
        expect(declined.status()).toBe(302)
        expect(declined.headers()['location']).toBe('https://example.com/webinar')
        expect(zero.status()).toBe(302)
        await expect
          .poll(
            async () =>
              (await readEvents(request, 'event_type=link_click&event_name=newsletter')).length,
            { timeout: 5000 }
          )
          .toBe(1)
        expect(await readEvents(request, 'event_type=link_click&event_name=webinar')).toHaveLength(
          0
        )
      })

      await test.step('APP-LINKS-CLICK-EVENTS-002: the campaign reader sees link clicks', async () => {
        await expect
          .poll(async () => {
            const report = await request.get(
              `/api/analytics/campaigns?event_type=link_click&${WINDOW}`
            )
            return JSON.stringify(await report.json())
          })
          .toContain('linkedin')
      })

      await test.step('APP-LINKS-CLICK-EVENTS-004: targetIndex is recorded even for a single-destination link', async () => {
        // Present from the FIRST click. Adding it later would leave the earliest
        // months unattributable -- the window an A/B dashboard most wants.
        const body = (await (
          await request.get('/api/analytics/events?event_type=link_click&event_name=spring')
        ).json()) as EventsResponse
        expect(body.events[0]?.properties['targetIndex']).toBe(0)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-009: event_name narrows every reader to one link', async () => {
        await request.get('/l/alpha', { maxRedirects: 0 })
        await request.get('/l/beta', { maxRedirects: 0 })
        await request.get('/l/beta', { maxRedirects: 0 })

        await expect
          .poll(
            async () => (await readEvents(request, 'event_type=link_click&event_name=beta')).length
          )
          .toBe(2)
        const beta = await readEvents(request, 'event_type=link_click&event_name=beta')
        expect(beta.every((e) => e.event_name === 'beta')).toBe(true)

        // Control that the narrowing is doing work: alpha was clicked once, so an
        // unfiltered reader would have returned more than two rows above.
        await expect
          .poll(
            async () => (await readEvents(request, 'event_type=link_click&event_name=alpha')).length
          )
          .toBe(1)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-008: the existing overview reader returns a click series', async () => {
        // Polled, not read once: the click write is fire-and-forget by design
        // (the redirect must not wait on analytics), so a single read races it.
        const response = await request.get(
          `/api/analytics/overview?event_type=link_click&${WINDOW}`
        )
        expect(response.status()).toBe(200)
        await expect
          .poll(async () => {
            const polled = await request.get(
              `/api/analytics/overview?event_type=link_click&${WINDOW}`
            )
            const body = (await polled.json()) as { summary: { pageViews: number } }
            return body.summary.pageViews
          })
          .toBeGreaterThan(0)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-012: an unrecognised event_type returns EMPTY, not unfiltered', async () => {
        // The fail-safe direction. A filter that silently fell back to "no filter"
        // would return page-view totals under a click-shaped question, and the
        // caller would read a plausible number answering something else.
        const response = await request.get(
          `/api/analytics/overview?event_type=lnik_click&${WINDOW}`
        )
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { summary: { pageViews: number } }
        expect(body.summary.pageViews).toBe(0)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-010: a click and a following page view share a visitor hash', async () => {
        await page.goto('/l/internal')
        await expect
          .poll(
            async () =>
              (await readEvents(request, 'event_type=link_click&event_name=internal')).length
          )
          .toBe(1)
        await expect
          .poll(async () => (await readEvents(request, 'event_type=page_view')).length)
          .toBeGreaterThan(0)

        const clicks = await readEvents(request, 'event_type=link_click&event_name=internal')
        const views = await readEvents(request, 'event_type=page_view')
        // Both carry the same hash, so a funnel can be built later without a
        // second identity scheme.
        expect(clicks[0]?.visitor_hash).toBeTruthy()
        expect(views[0]?.visitor_hash).toBe(clicks[0]?.visitor_hash)
      })

      await test.step('APP-LINKS-CLICK-EVENTS-007: clicks do not inflate page-view figures', async () => {
        // The highest-value assertion in the file: the readers are shared, so a
        // missing event-type filter would silently blend two populations and
        // every historical figure would move. Stated as a DELTA because this
        // regression shares one database with every step above it.
        // The baseline is read once the view of `/` has landed, and the clicks
        // once they have landed too, so a reader blending them in would see them.
        const earlier = await readPageViews(request, WINDOW)
        await page.goto('/')
        await expect.poll(() => readPageViews(request, WINDOW)).toBeGreaterThan(earlier)
        const before = await readPageViews(request, WINDOW)
        const clicked = (await readEvents(request, 'event_type=link_click&event_name=spring'))
          .length

        await request.get('/l/spring', { maxRedirects: 0 })
        await request.get('/l/spring', { maxRedirects: 0 })
        await expect
          .poll(
            async () =>
              (await readEvents(request, 'event_type=link_click&event_name=spring')).length
          )
          .toBe(clicked + 2)

        expect(await readPageViews(request, WINDOW)).toBe(before)
      })

      // Re-boots on the SAME database, so the admin is signed back IN.
      await test.step('APP-LINKS-CLICK-EVENTS-014: under audience-only a click keeps its slug, target, device and bare destination, on one shared identifier, and still counts toward maxClicks', async () => {
        await startServerWithSchema({
          name: 'links-events-regression-audience-only',
          analytics: { profile: 'audience-only' },
          auth: AUTH,
          links: [
            {
              slug: 'capped',
              to: 'https://example.com/pricing?coupon=CLAIRE-SPRING-10',
              utm: { source: 'linkedin', campaign: 'q2-launch' },
              lifecycle: { maxClicks: 2 },
            },
          ],
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (const userAgent of [
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        ]) {
          const response = await request.get('/l/capped', {
            headers: { 'User-Agent': userAgent, Referer: 'https://www.linkedin.com/feed/' },
            maxRedirects: 0,
          })
          expect(response.status()).toBe(302)
        }
        await expect
          .poll(async () => (await storedClicks(executeQuery, 'capped')).length, { timeout: 5000 })
          .toBe(2)
        const clicks = await storedClicks(executeQuery, 'capped')
        for (const click of clicks) {
          expect(Object.keys(click.properties).sort()).toEqual([
            'browserName',
            'destination',
            'deviceType',
            'osName',
            'slug',
            'targetIndex',
          ])
          expect(click.properties['destination']).toBe('https://example.com/pricing')
        }
        expect(clicks[1]?.visitor_hash).toBe(clicks[0]?.visitor_hash)
        expect((await request.get('/l/capped', { maxRedirects: 0 })).status()).toBe(410)
      })

      // LAST: this step RE-BOOTS with analytics switched off, which unmounts the
      // analytics API and ends the admin session every step above depends on.
      await test.step('APP-LINKS-CLICK-EVENTS-006: with no analytics block the link still redirects and records nothing', async () => {
        await startServerWithSchema({
          name: 'links-events-regression-no-analytics',
          links: [{ slug: 'plain', to: 'https://example.com/p' }],
        })

        // Short links are a routing feature; gating them on analytics would fuse
        // two features that should stand apart.
        expect((await request.get('/l/plain', { maxRedirects: 0 })).status()).toBe(302)

        // The analytics API is not mounted at all.
        expect((await request.get('/api/analytics/events?event_type=link_click')).status()).toBe(
          404
        )

        // ...and the assertion that actually carries the privacy claim: no row was
        // WRITTEN. The 404 proves only that the READ route is unmounted; it says
        // nothing about the redirect handler, which could be stamping visitor
        // hashes into `analytics_events` unconditionally. Scoped to `plain`
        // because this regression shares one database with the analytics-ON steps
        // above, which legitimately wrote link_click rows for other slugs.
        const written = await executeQuery(
          "SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'link_click' AND event_name = 'plain'"
        )
        expect(written).toHaveProperty('count')
        expect(Number(written.count)).toBe(0)

        // Positive control: the rows written while analytics was ON are still
        // there, so the zero above is a real absence and not a query that never
        // reached the table.
        const spring = await executeQuery(
          "SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'link_click' AND event_name = 'spring'"
        )
        expect(Number(spring.count)).toBeGreaterThan(0)
      })
    }
  )
})
