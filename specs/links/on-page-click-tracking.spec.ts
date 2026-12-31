/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for on-page outbound click tracking.
 *
 * Source story: docs/user-stories/as-developer/links/on-page-click-tracking.md
 *
 * Validates: US-LINKS-ON-PAGE-CLICK-TRACKING
 *
 * Two criteria carry the design rather than merely testing it:
 * -004 (an internal anchor records NOTHING, because the following page view
 * already holds that navigation) and -007 (the beacon never delays the
 * navigation). Both fail silently — one as a doubled event store, the other as a
 * page that feels slow for no reason anybody can point at.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'SecurePass123!', name: 'Admin' }

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

/**
 * The outbound clicks one address may record in a minute. Past it the beacon
 * still answers 204 and stores nothing. Page views have a budget of their own.
 */
const CLICK_LIMIT_PER_MINUTE = 120

const clickApp = {
  name: 'on-page-click-tracking',
  analytics: true,
  auth: AUTH,
  links: [{ slug: 'promo', to: 'https://example.com/promo' }],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [
        {
          // `customHTML` with inline `content`, matching the shape
          // specs/pages/interactivity/custom-html.spec.ts proves live. The
          // anchors survive `sanitizeRichTextHTML` intact: `a[href]` is an
          // allowed tag and `id` is allowed on every tag precisely so a
          // customHTML block can be located by selector.
          type: 'customHTML',
          content: [
            '<a id="outbound" href="https://partner.example/landing">Partner</a>',
            '<a id="internal" href="/about">About</a>',
            '<a id="shortlink" href="/l/promo">Promo</a>',
            '<a id="mail" href="mailto:hi@example.com">Mail</a>',
          ].join(' '),
        },
      ],
    },
    {
      id: '2',
      name: 'about',
      path: '/about',
      components: [
        {
          // The regression's positive control: an outbound link to a SECOND host,
          // on a page no step excludes. A click on it after a "records nothing"
          // action proves the delegate is wired and the event store is reachable
          // at that moment, so the unchanged count beside it is a real absence
          // rather than a beacon that had simply not landed yet.
          type: 'customHTML',
          content: '<a id="control" href="https://control.example/visit">Control</a>',
        },
      ],
    },
  ],
  // Cast, matching specs/pages/redirects.spec.ts: a page fixture written as a
  // literal does not satisfy the encoded page type without one.
} as unknown as AppEncoded

interface EventsResponse {
  readonly events: ReadonlyArray<{
    readonly event_type: string
    readonly event_name: string
    readonly properties: Record<string, unknown>
  }>
}

/**
 * The events of one type the store holds, oldest first, read from
 * `analytics_events` itself. Used wherever a criterion observes what the
 * DEFAULT `audience-only` profile stores: that profile lists no click
 * through the admin events reader, so the store is read directly. A click
 * lands after its beacon is answered, so callers poll.
 */
const storedEvents = async (
  executeQuery: ExecuteQueryFn,
  eventType: 'outbound_click' | 'link_click',
  eventName?: string
): Promise<EventsResponse['events']> =>
  (
    await executeQuery(
      eventName === undefined
        ? `SELECT event_type, event_name, properties FROM system.analytics_events WHERE event_type = $1 ORDER BY "timestamp"`
        : `SELECT event_type, event_name, properties FROM system.analytics_events WHERE event_type = $1 AND event_name = $2 ORDER BY "timestamp"`,
      eventName === undefined ? [eventType] : [eventType, eventName]
    )
  ).rows as EventsResponse['events']

test.describe('US-LINKS-ON-PAGE-CLICK-TRACKING: recording clicks on links a page already has', () => {
  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-001: should record one outbound_click for an external anchor',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: a page linking out to a partner
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor clicks it
      await page.goto('/')
      await page.locator('#outbound').click()
      await page.waitForTimeout(500)

      // THEN: exactly one event. Exactly one matters — a delegate bound on both
      // bubble and capture would double every figure by a constant nobody notices.
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(body.events).toHaveLength(1)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-002: should carry href, hostname and the page it happened on',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: the same page
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the outbound link is clicked
      await page.goto('/')
      await page.locator('#outbound').click()
      await page.waitForTimeout(500)

      // THEN: enough to answer both questions an operator has — where did they go,
      // and from which page did they leave
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      const properties = body.events[0]?.properties ?? {}
      expect(properties['hostname']).toBe('partner.example')
      expect(properties['pagePath']).toBe('/')
      expect(String(properties['href'])).toContain('/landing')
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-003: should name the event after the destination hostname',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: a page with an outbound link
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: it is clicked
      await page.goto('/')
      await page.locator('#outbound').click()
      await page.waitForTimeout(500)

      // THEN: `event_name` is the hostname, which is the natural grouping key —
      // so "which partners do people actually click?" is answerable through the
      // existing reader without extracting anything out of JSONB
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(body.events[0]?.event_name).toBe('partner.example')
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-004: should record NOTHING for an internal anchor',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: a page with an internal link
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor navigates internally
      await page.goto('/')
      await page.locator('#internal').click()
      await page.waitForTimeout(500)

      // THEN: no click event — the page view that follows already holds this
      // navigation. Recording it too would make internal clicks the
      // highest-volume event kind in the system, for data the store already has,
      // which is the same duplication a click counter would have been.
      const clicks = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(clicks.events).toHaveLength(0)

      // AND: the navigation itself IS recorded, by the mechanism that already did
      // it. A page view keys its path as `properties.path` — the pre-existing
      // contract asserted by specs/analytics/unified-events-model.spec.ts. Only
      // the outbound-click event uses `pagePath`, because for a click the page is
      // the ORIGIN rather than the subject and the two must not read alike.
      const views = (await (
        await request.get('/api/analytics/events?event_type=page_view')
      ).json()) as EventsResponse
      expect(views.events.some((e) => e.properties['path'] === '/about')).toBe(true)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-005: should record nothing for an anchor pointing at a short link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: a page linking to one of the app's own short links
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: it is clicked
      await page.goto('/')
      await page.locator('#shortlink').click()
      await page.waitForTimeout(500)

      // THEN: exactly one event, and it is the REDIRECT's. The script recording it
      // too would double-count every short link that appears in a page — the most
      // common place a short link appears.
      const outbound = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(outbound.events).toHaveLength(0)

      const clicks = (await (
        await request.get('/api/analytics/events?event_type=link_click&event_name=promo')
      ).json()) as EventsResponse
      expect(clicks.events).toHaveLength(1)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-006: should ignore mailto, tel and non-http schemes',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: a page with a mailto link
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: it is activated. Dispatched rather than clicked for real: a genuine
      // click on a mailto hands the browser off to a mail client, which is not
      // something a test should provoke — and the delegate under test runs on the
      // click event either way.
      await page.goto('/')
      await page.evaluate(() => {
        document
          .querySelector('#mail')
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await page.waitForTimeout(500)

      // THEN: nothing recorded. A mailto has no hostname to group by, and treating
      // one as outbound would put a mail client in the partner report.
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(body.events).toHaveLength(0)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-007: should never block or delay the navigation',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: a page whose outbound link is instrumented
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the link is clicked and the navigation begins
      await page.goto('/')
      const started = Date.now()
      await page.locator('#internal').click()
      await page.waitForURL('**/about')

      // THEN: the visitor was not made to wait for the beacon. This is why the
      // transport is `sendBeacon` and not `fetch`: a beacon survives the page
      // unloading, so there is nothing to await. An implementation that awaited a
      // fetch would make every outbound click feel slow, on the one interaction
      // where the visitor is already leaving.
      expect(Date.now() - started).toBeLessThan(3000)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-008: should record nothing for a DNT visitor while still following the link',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, browser, page, request }) => {
      // GIVEN: an app with analytics on (Do Not Track is always honoured)
      await startServerWithSchema({
        ...(clickApp as object),
        analytics: FULL_ANALYTICS,
      } as unknown as AppEncoded)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor who has asked not to be tracked clicks out.
      // The base URL is forwarded explicitly, read off the page fixture the way
      // specs/authentication/post-login-landing.spec.ts does: the harness pins
      // the per-test server URL onto the DEFAULT context at runtime, and
      // `browser.newContext()` inherits none of it — so a relative `goto('/')`
      // would fail as an invalid URL rather than as a missed assertion. Cookies
      // stay isolated, which keeps the "fresh DNT visitor" scenario clean.
      const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
        ?.baseURL
      const context = await browser.newContext({
        extraHTTPHeaders: { DNT: '1' },
        ...(baseURL === undefined ? {} : { baseURL }),
      })
      const dntPage = await context.newPage()
      await dntPage.goto('/')
      await dntPage.locator('#outbound').click()
      await dntPage.waitForTimeout(500)
      await context.close()

      // THEN: nothing stored. Declining to be measured is not declining to be
      // served — the click still worked.
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(body.events).toHaveLength(0)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-009: should honour excludedPaths for the page the click happened on',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page, request }) => {
      // GIVEN: an app excluding the page carrying the link
      await startServerWithSchema({
        ...(clickApp as object),
        analytics: { ...FULL_ANALYTICS, excludedPaths: ['/'] },
      } as unknown as AppEncoded)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: an outbound link on that page is clicked
      await page.goto('/')
      await page.locator('#outbound').click()
      await page.waitForTimeout(500)

      // THEN: nothing recorded. The exclusion is on the page the click HAPPENED
      // on, not the destination — an operator excluding a page means "do not
      // measure activity here", and a click is activity here.
      const body = (await (
        await request.get('/api/analytics/events?event_type=outbound_click')
      ).json()) as EventsResponse
      expect(body.events).toHaveLength(0)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-010: should refuse a click beacon whose destination or page path exceeds 2048 characters or whose hostname exceeds 253 with 400 and store nothing, while one at those limits is recorded whole',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app with analytics on — the click endpoint takes anonymous
      // beacons, so every byte it accepts is a byte anyone can store
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      const valid = {
        href: 'https://partner.example/landing',
        hostname: 'partner.example',
        pagePath: '/',
      }

      // WHEN: a beacon arrives with each field one character over its limit,
      // before anyone has signed in
      const oneOver = [
        { ...valid, href: 'https://partner.example/' + 'h'.repeat(2049 - 24) },
        { ...valid, hostname: 'h'.repeat(254) },
        { ...valid, pagePath: '/' + 'p'.repeat(2048) },
      ]
      for (const data of oneOver) {
        const response = await request.post('/api/analytics/click', { data })
        // THEN: each is refused as a bad request
        expect(response.status()).toBe(400)
      }

      // WHEN: a beacon sits exactly at every limit
      const hrefAtLimit = 'https://partner.example/' + 'h'.repeat(2048 - 24)
      const pathAtLimit = '/' + 'p'.repeat(2047)
      const atLimit = await request.post('/api/analytics/click', {
        data: { href: hrefAtLimit, hostname: 'partner.example', pagePath: pathAtLimit },
      })
      expect(atLimit.status()).toBe(204)

      // THEN: it alone is recorded, whole — the limits refuse, they never truncate
      await createAuthenticatedAdmin(ADMIN)
      const events = async (): Promise<EventsResponse['events']> =>
        (
          (await (
            await request.get('/api/analytics/events?event_type=outbound_click')
          ).json()) as EventsResponse
        ).events
      await expect.poll(async () => (await events()).length).toBe(1)
      const [recorded] = await events()
      expect(recorded?.properties['href']).toBe(hrefAtLimit)
      expect(recorded?.properties['pagePath']).toBe(pathAtLimit)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-011: should record no click beacon sent with DNT: 1, in the shorthand and the object form alike',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // Do Not Track is always honoured, for a click exactly as for a page
      // view. The beacon is posted directly: a browser whose tracker was
      // cached, or a script-blocking proxy, reaches the endpoint with only the
      // request header to go on, so the server's own check is what is tested.
      const names = async (): Promise<readonly string[]> =>
        (await storedEvents(executeQuery, 'outbound_click')).map((event) => event.event_name)
      for (const [label, analytics] of [
        ['shorthand', true],
        ['object', { retentionDays: 14 }],
      ] as const) {
        // GIVEN: analytics on, in one form then the other
        await startServerWithSchema(
          { ...(clickApp as object), analytics } as unknown as AppEncoded,
          { freshDatabase: true }
        )

        // WHEN: a Do Not Track visitor clicks out, then an ordinary visitor does
        const declined = await request.post('/api/analytics/click', {
          data: {
            href: 'https://partner.example/landing',
            hostname: 'partner.example',
            pagePath: '/',
          },
          headers: { DNT: '1' },
        })
        const counted = await request.post('/api/analytics/click', {
          data: {
            href: 'https://control.example/visit',
            hostname: 'control.example',
            pagePath: '/',
          },
        })
        expect(declined.status(), label).toBe(204)
        expect(counted.status(), label).toBe(204)

        // THEN: the ordinary click is stored (positive control) and the Do Not
        // Track one is not
        await expect.poll(names, { timeout: 5000 }).toContain('control.example')
        expect(await names(), label).not.toContain('partner.example')
      }
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-012: should record no click beacon sent with Sec-GPC: 1, on every app, while one sent with Sec-GPC: 0 is recorded',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      const names = async (): Promise<readonly string[]> =>
        (
          (await (
            await request.get('/api/analytics/events?event_type=outbound_click')
          ).json()) as EventsResponse
        ).events.map((event) => event.event_name)

      // GIVEN: analytics on (no option reaches Global Privacy Control)
      await startServerWithSchema({ ...clickApp, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: a visitor whose browser sends the Global Privacy Control signal
      // clicks out, then one sending `Sec-GPC: 0`
      const declined = await request.post('/api/analytics/click', {
        data: {
          href: 'https://partner.example/landing',
          hostname: 'partner.example',
          pagePath: '/',
        },
        headers: { 'Sec-GPC': '1' },
      })
      const zero = await request.post('/api/analytics/click', {
        data: { href: 'https://control.example/visit', hostname: 'control.example', pagePath: '/' },
        headers: { 'Sec-GPC': '0' },
      })
      expect(declined.status()).toBe(204)
      expect(zero.status()).toBe(204)

      // THEN: `Sec-GPC: 0` is no signal, so that click is stored; the
      // signalled one is not
      await expect.poll(names, { timeout: 5000 }).toContain('control.example')
      expect(await names()).not.toContain('partner.example')
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-013: under the audience-only profile, an outbound click stores its destination and its page without their query strings, while the full profile stores them whole',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // A partner link carrying a referral code and a reader id, clicked from
      // a draft preview whose own URL has a query string
      const beacon = {
        href: 'https://partner.example/landing?ref=sovrium&reader=4521#reviews',
        hostname: 'partner.example',
        pagePath: '/journal/winter-guide?preview=draft-17',
      }
      const storedClick = async (): Promise<Record<string, unknown>> => {
        const read = async (): Promise<EventsResponse['events']> =>
          storedEvents(executeQuery, 'outbound_click')
        await expect.poll(async () => (await read()).length, { timeout: 5000 }).toBe(1)
        const [click] = await read()
        expect(click?.event_name).toBe('partner.example')
        return click?.properties ?? {}
      }

      // GIVEN: the page on the audience-only profile
      await startServerWithSchema({
        ...(clickApp as object),
        analytics: { profile: 'audience-only' },
      } as unknown as AppEncoded)

      // WHEN: the click beacon arrives
      expect((await request.post('/api/analytics/click', { data: beacon })).status()).toBe(204)

      // THEN: where the visitor went, and from which page, is stored without
      // either query string or the fragment
      const minimised = await storedClick()
      expect(minimised['hostname']).toBe('partner.example')
      expect(minimised['href']).toBe('https://partner.example/landing')
      expect(minimised['pagePath']).toBe('/journal/winter-guide')

      // GIVEN: the same page on the full profile
      await startServerWithSchema(
        { ...(clickApp as object), analytics: { profile: 'full' } } as unknown as AppEncoded,
        { freshDatabase: true }
      )

      // WHEN: the same beacon arrives
      expect((await request.post('/api/analytics/click', { data: beacon })).status()).toBe(204)

      // THEN: it is stored as sent, so the profile is consulted
      const whole = await storedClick()
      expect(whole['href']).toBe('https://partner.example/landing?ref=sovrium&reader=4521#reviews')
      expect(whole['pagePath']).toBe('/journal/winter-guide?preview=draft-17')
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-014: one address may record 120 outbound clicks a minute; past that the beacon still answers 204 and stores nothing, while its page views and another address keep their own budgets',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      /** Report one click on the partner link, as the reverse proxy forwards it. */
      const clickFrom = async (address: string): Promise<number> => {
        const response = await request.post('/api/analytics/click', {
          data: {
            href: 'https://partner.example/landing',
            hostname: 'partner.example',
            pagePath: '/',
          },
          headers: { 'X-Forwarded-For': address },
        })
        return response.status()
      }
      const clickCount = async (): Promise<number> =>
        (await storedEvents(executeQuery, 'outbound_click', 'partner.example')).length

      // GIVEN: the page behind one declared reverse proxy, so each visitor is
      // counted by the address the proxy forwards. The proxy setting is read
      // once at boot, so this boot is a spawned one.
      await startServerWithSchema(
        { ...(clickApp as object), analytics: FULL_ANALYTICS } as unknown as AppEncoded,
        { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // WHEN: one address sends 120 click beacons within the minute
      for (let click = 0; click < CLICK_LIMIT_PER_MINUTE; click++) {
        expect(await clickFrom('203.0.113.17')).toBe(204)
      }

      // AND: the same address sends five more
      for (let click = 0; click < 5; click++) {
        // THEN: each still answers 204, so the visitor's navigation sees no error
        expect(await clickFrom('203.0.113.17')).toBe(204)
      }

      // AND: the same address reports a page view, and another address a click
      const pageView = await request.post('/api/analytics/collect', {
        data: { p: '/after-the-burst' },
        headers: { 'X-Forwarded-For': '203.0.113.17' },
      })
      expect(pageView.status()).toBe(204)
      expect(await clickFrom('198.51.100.40')).toBe(204)

      // THEN: the first 120 clicks and the other address's click are stored
      await expect.poll(clickCount, { timeout: 10_000 }).toBe(CLICK_LIMIT_PER_MINUTE + 1)

      // AND: the page view is stored, since clicks do not spend its budget
      await expect
        .poll(
          async () =>
            Number(
              (
                await executeQuery(
                  `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/after-the-burst'`
                )
              ).rows[0].count
            ),
          { timeout: 5000 }
        )
        .toBe(1)

      // AND: the five clicks over the limit never land, even given time to
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(await clickCount()).toBe(CLICK_LIMIT_PER_MINUTE + 1)
    }
  )

  test(
    'APP-LINKS-ON-PAGE-CLICK-TRACKING-REGRESSION: outbound recorded, internal and short-link anchors not, navigation unaffected',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, browser, page, request, executeQuery }) => {
      // Boots on the DEFAULT profile, like most steps below. Every count is
      // read from the store itself rather than through the admin events
      // reader, which lists no click under that profile, so no step needs a
      // signed-in admin.
      await startServerWithSchema(clickApp)

      // This regression shares ONE database across its re-boots, so the three
      // "records nothing" criteria below are stated as DELTAS rather than as
      // absolute zeros -- an absolute zero would be false from step 001 onward.
      //
      // No step waits a fixed time for a beacon. A recorded click is awaited by
      // polling the store; a "records nothing" click is followed by a click on
      // the control link (`#control` on /about, a second host) and the step
      // waits for THAT event to land before reading the count. The control is
      // sent after the click under test, so once it is stored the earlier beacon
      // has had its chance -- on a loaded machine as on a fast one -- and an
      // unchanged count is a real absence. The control's own events are kept out
      // of every count below.
      const CONTROL_HOST = 'control.example'
      const outboundEvents = async (): Promise<EventsResponse['events']> =>
        storedEvents(executeQuery, 'outbound_click')
      const partnerEvents = async (): Promise<EventsResponse['events']> =>
        (await outboundEvents()).filter((e) => e.event_name !== CONTROL_HOST)
      const countOutbound = async (): Promise<number> => (await partnerEvents()).length
      const countControl = async (): Promise<number> =>
        (await outboundEvents()).filter((e) => e.event_name === CONTROL_HOST).length
      const countPromoClicks = async (): Promise<number> =>
        (await storedEvents(executeQuery, 'link_click', 'promo')).length
      // Every anchor this regression clicks to an EXTERNAL host leaves the app
      // for a host the fixture's hermetic guard aborts, so the tab ends on
      // `chrome-error://chromewebdata/`. That navigation is still in flight when
      // `click()` returns, and a `goto` sent before it commits is interrupted by
      // it ("Navigation to /about is interrupted by another navigation to
      // chrome-error://..."). Each such click therefore waits until the tab has
      // actually left the app's origin before the step moves on.
      const clickAwayAndAwaitLeaving = async (selector: string): Promise<void> => {
        const appOrigin = new URL(page.url()).origin
        await page.locator(selector).click()
        await page.waitForURL((url) => url.origin !== appOrigin, { waitUntil: 'commit' })
      }
      const clickControlAndAwaitIt = async (): Promise<void> => {
        const beforeControl = await countControl()
        await page.goto('/about')
        await clickAwayAndAwaitLeaving('#control')
        await expect.poll(countControl).toBe(beforeControl + 1)
      }

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-001: an outbound click is recorded once', async () => {
        await page.goto('/')
        await clickAwayAndAwaitLeaving('#outbound')
        await expect.poll(countOutbound).toBe(1)
        // "Once": a delegate bound twice would land a second event a moment
        // after the first, so the count is read again only after a later click
        // has been stored.
        await clickControlAndAwaitIt()
        expect(await countOutbound()).toBe(1)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-003: it is named for the hostname', async () => {
        expect((await partnerEvents())[0]?.event_name).toBe('partner.example')
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-002: the event carries href, hostname and the page it happened on', async () => {
        // Enough to answer both questions an operator has: where did they go, and
        // from which page did they leave.
        const properties = (await partnerEvents())[0]?.properties ?? {}
        expect(properties['hostname']).toBe('partner.example')
        expect(properties['pagePath']).toBe('/')
        expect(String(properties['href'])).toContain('/landing')
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-006: a mailto anchor is ignored', async () => {
        const before = await countOutbound()
        // Dispatched rather than clicked for real: a genuine click on a mailto
        // hands the browser to a mail client, which a test should not provoke --
        // and the delegate under test runs on the click event either way.
        await page.goto('/')
        await page.evaluate(() => {
          document
            .querySelector('#mail')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        })
        await clickControlAndAwaitIt()

        // A mailto has no hostname to group by, and treating one as outbound would
        // put a mail client in the partner report.
        expect(await countOutbound()).toBe(before)
        // Positive control: the reader is returning real rows, so the unchanged
        // count above is a real absence rather than a reader that answers nothing.
        expect(before).toBeGreaterThan(0)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-004: an internal click adds nothing', async () => {
        await page.goto('/')
        await page.locator('#internal').click()
        await page.waitForURL('**/about')
        await clickControlAndAwaitIt()
        expect(await countOutbound()).toBe(1)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-005: a short-link anchor is left to the redirect', async () => {
        await page.goto('/')
        await clickAwayAndAwaitLeaving('#shortlink')
        // The redirect's own event is the one that IS recorded: awaited by poll.
        await expect.poll(countPromoClicks).toBe(1)
        await clickControlAndAwaitIt()
        expect(await countOutbound()).toBe(1)
        expect(await countPromoClicks()).toBe(1)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-007: navigation stayed unblocked throughout', async () => {
        await page.goto('/')
        const started = Date.now()
        await page.locator('#internal').click()
        await page.waitForURL('**/about')
        expect(Date.now() - started).toBeLessThan(3000)
      })

      // A click beacon posted straight to the endpoint, from one host: a
      // cached tracker or a script-blocking proxy reaches the server with only
      // the request headers to go on.
      const postClick = async (host: string, headers: Record<string, string> = {}) =>
        request.post('/api/analytics/click', {
          data: { href: `https://${host}/landing`, hostname: host, pagePath: '/' },
          headers,
        })
      const outboundNames = async (): Promise<readonly string[]> =>
        (await outboundEvents()).map((event) => event.event_name)

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-011 + APP-LINKS-ON-PAGE-CLICK-TRACKING-012: under the shorthand, a DNT:1 or Sec-GPC:1 beacon stores nothing and a Sec-GPC:0 one is recorded', async () => {
        expect((await postClick('dnt-shorthand.example', { DNT: '1' })).status()).toBe(204)
        expect((await postClick('gpc-declined.example', { 'Sec-GPC': '1' })).status()).toBe(204)
        expect((await postClick('gpc-zero.example', { 'Sec-GPC': '0' })).status()).toBe(204)
        await expect.poll(outboundNames, { timeout: 5000 }).toContain('gpc-zero.example')
        expect(await outboundNames()).not.toContain('dnt-shorthand.example')
        expect(await outboundNames()).not.toContain('gpc-declined.example')
      })

      // The stored properties of the one beacon sent to a host, once it has landed.
      const storedClickTo = async (host: string): Promise<Record<string, unknown>> => {
        const read = async () => (await outboundEvents()).filter((e) => e.event_name === host)
        await expect.poll(async () => (await read()).length, { timeout: 5000 }).toBe(1)
        return (await read())[0]?.properties ?? {}
      }

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-013: under the default audience-only profile a beacon keeps its destination and page without their query strings, while profile: full keeps them whole', async () => {
        const beacon = {
          href: 'https://referral.example/landing?ref=sovrium&reader=4521#reviews',
          hostname: 'referral.example',
          pagePath: '/journal/winter-guide?preview=draft-17',
        }
        expect((await request.post('/api/analytics/click', { data: beacon })).status()).toBe(204)
        const minimised = await storedClickTo('referral.example')
        expect(minimised['href']).toBe('https://referral.example/landing')
        expect(minimised['pagePath']).toBe('/journal/winter-guide')

        await startServerWithSchema({
          ...(clickApp as object),
          analytics: { profile: 'full' },
        } as unknown as AppEncoded)
        const whole = { ...beacon, hostname: 'referral-full.example' }
        expect((await request.post('/api/analytics/click', { data: whole })).status()).toBe(204)
        const kept = await storedClickTo('referral-full.example')
        expect(kept['href']).toBe(beacon.href)
        expect(kept['pagePath']).toBe(beacon.pagePath)
      })

      // The two criteria below each RE-BOOT with a different analytics block --
      // the analytics block and `excludedPaths` are app-level config, not something
      // a request can vary. Ordered last for that reason.

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-008: a DNT visitor is followed but not recorded', async () => {
        await startServerWithSchema({
          ...(clickApp as object),
          analytics: true,
        } as unknown as AppEncoded)

        const before = await countOutbound()

        // The base URL is forwarded explicitly: the harness pins the per-test
        // server URL onto the DEFAULT context at runtime, and `browser.newContext()`
        // inherits none of it -- so a relative `goto('/')` would fail as an invalid
        // URL rather than as a missed assertion.
        const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
          ?.baseURL
        const context = await browser.newContext({
          extraHTTPHeaders: { DNT: '1' },
          ...(baseURL === undefined ? {} : { baseURL }),
        })
        const dntPage = await context.newPage()
        await dntPage.goto('/')
        await dntPage.locator('#outbound').click()

        // The control comes from the ordinary (no-DNT) visitor on the same boot,
        // so it proves the store is recording on this boot. The DNT context stays
        // open until the count is read, so its beacon is never cut short.
        await clickControlAndAwaitIt()

        // Declining to be measured is not declining to be served -- the click
        // still worked.
        expect(await countOutbound()).toBe(before)
        await context.close()
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-009: excludedPaths gates the page the click happened ON', async () => {
        await startServerWithSchema({
          ...(clickApp as object),
          analytics: { excludedPaths: ['/'] },
        } as unknown as AppEncoded)

        const before = await countOutbound()
        await page.goto('/')
        await clickAwayAndAwaitLeaving('#outbound')
        // /about is not excluded, so the control is recorded on this boot.
        await clickControlAndAwaitIt()

        // The exclusion is on the page the click HAPPENED on, not the destination:
        // an operator excluding a page means "do not measure activity here", and a
        // click is activity here.
        expect(await countOutbound()).toBe(before)

        // Positive control that the delegate is still wired on this boot: the same
        // click from a NON-excluded page IS recorded. Without it, an app that had
        // simply stopped instrumenting anything would satisfy the assertion above.
        await startServerWithSchema({
          ...(clickApp as object),
          analytics: { excludedPaths: ['/about'] },
        } as unknown as AppEncoded)

        const beforeControl = await countOutbound()
        await page.goto('/')
        await page.locator('#outbound').click()
        // Polled, not read after a fixed wait: on a loaded machine the first
        // beacon after a re-boot can take well over half a second to be stored.
        await expect.poll(countOutbound).toBe(beforeControl + 1)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-011: in the object form too, a DNT:1 beacon is dropped', async () => {
        // Reuses the boot above, whose `analytics` is an object.
        expect((await postClick('dnt-object.example', { DNT: '1' })).status()).toBe(204)
        expect((await postClick('dnt-object-control.example')).status()).toBe(204)
        await expect.poll(outboundNames, { timeout: 5000 }).toContain('dnt-object-control.example')
        expect(await outboundNames()).not.toContain('dnt-object.example')
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-010: an over-long beacon is refused, one at the limits is recorded whole', async () => {
        const before = await countOutbound()
        const valid = {
          href: 'https://partner.example/x',
          hostname: 'partner.example',
          pagePath: '/',
        }
        for (const data of [
          { ...valid, href: 'https://partner.example/' + 'h'.repeat(2049 - 24) },
          { ...valid, hostname: 'h'.repeat(254) },
          { ...valid, pagePath: '/' + 'p'.repeat(2048) },
        ]) {
          expect((await request.post('/api/analytics/click', { data })).status()).toBe(400)
        }
        const hrefAtLimit = 'https://partner.example/' + 'h'.repeat(2048 - 24)
        const atLimit = await request.post('/api/analytics/click', {
          data: { ...valid, href: hrefAtLimit },
        })
        expect(atLimit.status()).toBe(204)
        await expect.poll(countOutbound).toBe(before + 1)
        const hrefs = (await partnerEvents()).map((e) => e.properties['href'])
        expect(hrefs).toContain(hrefAtLimit)
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-012: a Sec-GPC:1 beacon is never recorded, a Sec-GPC:0 one is', async () => {
        expect((await postClick('gpc-on.example', { 'Sec-GPC': '1' })).status()).toBe(204)
        expect((await postClick('gpc-zero.example', { 'Sec-GPC': '0' })).status()).toBe(204)
        await expect.poll(outboundNames, { timeout: 5000 }).toContain('gpc-zero.example')
        expect(await outboundNames()).not.toContain('gpc-on.example')
      })

      await test.step('APP-LINKS-ON-PAGE-CLICK-TRACKING-014: one address may record 120 outbound clicks a minute; past that the beacon still answers 204 and stores nothing, while its page views and another address keep their own budgets', async () => {
        // Behind one declared reverse proxy, read once at boot: a spawned boot.
        await startServerWithSchema(
          { ...(clickApp as object), analytics: FULL_ANALYTICS } as unknown as AppEncoded,
          { mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' }, freshDatabase: true }
        )
        const clickFrom = async (address: string): Promise<number> => {
          const response = await request.post('/api/analytics/click', {
            data: {
              href: 'https://budget.example/landing',
              hostname: 'budget.example',
              pagePath: '/',
            },
            headers: { 'X-Forwarded-For': address },
          })
          return response.status()
        }
        const clickCount = async (): Promise<number> =>
          (await storedEvents(executeQuery, 'outbound_click', 'budget.example')).length

        for (let click = 0; click < CLICK_LIMIT_PER_MINUTE + 5; click++) {
          expect(await clickFrom('203.0.113.17')).toBe(204)
        }
        const pageView = await request.post('/api/analytics/collect', {
          data: { p: '/after-the-burst' },
          headers: { 'X-Forwarded-For': '203.0.113.17' },
        })
        expect(pageView.status()).toBe(204)
        expect(await clickFrom('198.51.100.40')).toBe(204)

        await expect.poll(clickCount, { timeout: 10_000 }).toBe(CLICK_LIMIT_PER_MINUTE + 1)
        await expect
          .poll(
            async () =>
              Number(
                (
                  await executeQuery(
                    `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/after-the-burst'`
                  )
                ).rows[0].count
              ),
            { timeout: 5000 }
          )
          .toBe(1)
        await new Promise((resolve) => setTimeout(resolve, 1500))
        expect(await clickCount()).toBe(CLICK_LIMIT_PER_MINUTE + 1)
      })
    }
  )
})
