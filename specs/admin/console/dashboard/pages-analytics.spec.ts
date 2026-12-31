/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Data-tab Analytics page** — the
 * app-wide page-analytics dashboard at `/_admin/analytics`
 * (US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/pages-analytics.md
 * Source: src/admin/config/pages/data/pages.ts
 * Related: US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV (the Data workspace this page lives in),
 *          US-ADMIN-DASHBOARD-SHELL (the persistent shell this page renders inside),
 *          US-ANALYTICS-PAGE-ANALYTICS (the analytics backend this page composes)
 *
 * SCOPE: the admin analytics surface is a read-only operational data console rendered from GENERIC
 * Sovrium config (per ADR-022) with a BAKED default 30-day window — there is NO interactive period
 * selector.
 *
 * UX — a page-analytics dashboard over the analytics backend, composed from generic config over the
 * baked window: KPI strip region "Indicateurs d’audience" (Pages vues / Visiteurs uniques /
 * Sessions) chart img "Audience trend" (reused MultiAreaChart timeseries) top pages table
 * "Most-viewed pages" (Page / Vues / Visiteurs)
 *   no audience    no audience is drawn (analytics block absent — a notice says it is off —
 *                  or a caller without `administer-accounts`), and no audience read is sent;
 *                  there is no tab strip, and Footprint is a page of its own
 *   empty          region "No data" (analytics enabled but no views on the window)
 *
 * The reads compose the analytics backend (both require from/to + granularity):
 *   overview  GET /api/analytics/overview?from&to&granularity  (admin only)
 *   top pages GET /api/analytics/pages?from&to                 (admin only)
 *   seed      POST /api/analytics/collect { p, t?, sw?, sh? }  (public, 204)
 *
 * CRUCIAL BACKEND GATE: the whole `/api/analytics/*` group is registered ONLY when
 * the app declares an `analytics` block, and every reader answers 404 to a caller
 * without `administer-accounts`. Absent either → no audience is drawn and no
 * audience reader is asked (a notice says analytics is off when it is). So the disabled-state spec boots an
 * app WITHOUT analytics; the populated specs boot `analytics: true` + seed views via
 * the public collect endpoint. The page-active assertion rides the shared shell
 * contract (the flat data-nav-analytics sidebar row) — the dashboard is a pure
 * operational Data console (config code-only, ADR-022): the sidebar is the flat
 * Data-nav list, with no Config/Data segmented control.
 */

import { signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

/**
 * How many grid rules a mounted chart draws in each direction. A rule is a
 * `[data-chart-gridline]` line: horizontal when its two ends share a `y`,
 * vertical when they share an `x`.
 */
async function gridRules(chart: Locator): Promise<{ horizontal: number; vertical: number }> {
  return chart.evaluate((root) => {
    const rules = [...root.querySelectorAll('[data-chart-gridline]')]
    return {
      horizontal: rules.filter(
        (r) =>
          r.getAttribute('y1') === r.getAttribute('y2') &&
          r.getAttribute('x1') !== r.getAttribute('x2')
      ).length,
      vertical: rules.filter(
        (r) =>
          r.getAttribute('x1') === r.getAttribute('x2') &&
          r.getAttribute('y1') !== r.getAttribute('y2')
      ).length,
    }
  })
}

/** What the empty campaign list says will fill it (`-014`). */
const CAMPAIGN_GUIDANCE =
  'A campaign appears when a visitor follows a link tagged with utm_campaign.'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * Analytics carries no sub-view strip: on a host declaring analytics it IS the
 * audience, and Footprint is a page of its own (`/_admin/footprint`). The strip
 * is addressed by name so a strip drawn here fails.
 */
const subviewStrip = (page: Page): Locator =>
  page.getByRole('tablist', { name: 'Analytics sub-views' })

/** The page is the audience: no strip, the audience strip drawn, no Footprint body. */
async function expectAudienceOpen(page: Page): Promise<void> {
  await expect(page.getByRole('region', { name: 'Audience metrics' })).toBeVisible()
  await expect(subviewStrip(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Storage' })).toHaveCount(0)
}

/**
 * The page holds no audience at all: no strip, no audience region and no
 * Footprint body standing in for it. Two shapes reach this: an app that
 * declares no `analytics` (every `/api/analytics/*` reader is unregistered),
 * and a console caller who does not hold `administer-accounts` (every reader
 * answers her 404).
 */
async function expectNoAudience(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
  await expect(subviewStrip(page)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Audience metrics' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
}

/**
 * On an app with analytics off, the page says so in a card under its title,
 * painted, with the key that turns it on (`-013` holds the card's words).
 */
async function expectLedePainted(page: Page): Promise<void> {
  const off = page.getByRole('main').getByText('Analytics is off for this app.', { exact: true })
  await expect(off).toHaveCount(1)
  await expect(off).toBeVisible()
  const box = await off.boundingBox()
  // `toBeVisible()` alone passes on a 1px `sr-only` clip; a painted line of
  // text an eye can read is wider and taller than that
  expect(box !== null && box.width > 1 && box.height > 1, 'the notice paints no box').toBe(true)
  await expect(page.getByRole('main').getByText('analytics: true', { exact: true })).toBeVisible()
}

/**
 * Record every READ the page sends to `/api/analytics/*`.
 *
 * The public collect beacon (`POST /api/analytics/collect`) is excluded: it is
 * how a page reports its own view, not a read of the audience, and whether a
 * console page beacons is not this criterion's subject. Everything else under
 * the prefix is an audience reader, and each one answers 404 to a host without
 * `analytics` and to a caller without `administer-accounts`.
 */
function recordAnalyticsReads(page: Page): string[] {
  const reads: string[] = []
  page.on('request', (req) => {
    const { pathname } = new URL(req.url())
    if (pathname.startsWith('/api/analytics/') && pathname !== '/api/analytics/collect') {
      reads.push(`${req.method()} ${pathname}`)
    }
  })
  return reads
}

/**
 * An auth-enabled app WITH analytics: the dashboard auto-mounts (ADR-021), the
 * `/api/analytics/*` group is registered, and the Analytics page can query the
 * audience. A page seeds the analytics surface but is not required.
 */
const analyticsApp = {
  name: 'admin-dashboard-pages-analytics-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  analytics: true,
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/**
 * The SAME app WITHOUT an `analytics` block — every `/api/analytics/*` endpoint
 * 404s, so Analytics draws no audience, and says analytics is off.
 */
const noAnalyticsApp = {
  name: 'admin-dashboard-pages-analytics-disabled-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/** Seed `count` page-views for `path` via the public collect endpoint (204 each). */
async function seedPageViews(
  request: { post: (url: string, opts: { data: unknown }) => Promise<{ status: () => number }> },
  path: string,
  count: number
): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await request.post('/api/analytics/collect', {
      data: { p: path, t: `Page ${path}`, sw: 1280, sh: 800 },
    })
  }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS: the Data-tab Analytics page-analytics dashboard (/_admin/analytics)', () => {
  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-001: an app WITHOUT analytics opens Analytics on a painted notice that analytics is off — no tab strip, no audience and no Footprint body, no audience read — inside the shell with the analytics row active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with NO analytics block (so /api/analytics/* is not registered)
      await startServerWithSchema(noAnalyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page
      // Leave the previous page first: its in-flight audience reads would
      // otherwise land after the recorder attaches and be counted against her.
      await page.goto('about:blank')
      const analyticsReads = recordAnalyticsReads(page)
      await page.goto('/_admin/analytics')

      // THEN: it renders inside the shell — Admin Dashboard Pages Analytics Disabled App /
      // Analytics breadcrumb + heading (the home crumb is the brand label, title-cased from
      // the app name; there is no intermediate "Data" crumb)
      await expect(
        page.getByRole('link', { name: 'Admin Dashboard Pages Analytics Disabled App' })
      ).toHaveAttribute('href', '/_admin')

      // The page `h1` is read by TEXT: every console page paints its title,
      // and the trail's last crumb names the page too, asserted below.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toHaveText('Analytics')

      // AND: no strip, no audience and no Footprint body stand in for the
      // audience: every `/api/analytics/*` reader is unregistered here, and
      // Footprint is a page of its own
      await expectNoAudience(page)
      await expect(page.getByRole('region', { name: 'Analytics not enabled' })).toHaveCount(0)

      // AND: a notice under the title says analytics is off and how to turn it on
      await expectLedePainted(page)

      // AND: nothing asked the unregistered readers. A page that still mounted
      // hidden audience panels would send a burst of 404s behind the notice.
      expect(analyticsReads, 'the page read the audience on a host without analytics').toEqual([])

      // AND: the data-nav-analytics sidebar row is the active row (URL-derived)
      await expect(page.getByTestId('data-nav-analytics')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-002: with analytics enabled but no recorded views, the page shows the "No data" empty state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app with NO recorded page-views, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page; the overview read succeeds (200) but is empty
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )
      await page.goto('/_admin/analytics')

      // THEN: analytics IS enabled (overview is consulted, not 404'd) but the calm "no data" state shows
      await overviewLoad
      await expect(page.getByRole('region', { name: 'No data' })).toBeVisible()
      // AND: the empty state names its window — the page has no period rail, so
      // "this period" would point at a control that is not there
      await expect(page.getByText('No visits in the last 30 days')).toBeVisible()
      await expect(page.getByText(/in this period/)).toHaveCount(0)
      // AND: it is NOT the disabled state (analytics is on, just empty)
      await expect(page.getByRole('region', { name: 'Analytics not enabled' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-003: with recorded views, the KPI strip reads the overview totals (Pages vues / Visiteurs uniques / Sessions)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an analytics-enabled app seeded with several page-views, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 3)
      await seedPageViews(request, '/about', 2)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page; capture the overview read
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )
      await page.goto('/_admin/analytics')

      // THEN: the KPI strip region is consulted and shows the three audience figures
      await overviewLoad
      const kpis = page.getByRole('region', { name: 'Audience metrics' })
      await expect(kpis).toBeVisible()
      await expect(kpis.getByText('Page views')).toBeVisible()
      await expect(kpis.getByText('Unique visitors')).toBeVisible()
      await expect(kpis.getByText('Sessions')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-004: with recorded views, the timeseries chart "Audience trend" renders',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an analytics-enabled app seeded with page-views, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 4)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page
      await page.goto('/_admin/analytics')

      // THEN: the reused-MultiAreaChart timeseries renders with its accessible name
      await expect(page.getByRole('img', { name: 'Audience trend' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-005: with recorded views, the Top-pages table lists the most-consulted paths',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an analytics-enabled app where "/" is seeded more than "/about", admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 5)
      await seedPageViews(request, '/about', 2)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page; capture the top-pages read
      const pagesLoad = page.waitForRequest((req) => req.url().includes('/api/analytics/pages'))
      await page.goto('/_admin/analytics')

      // THEN: the top-pages table is consulted and lists the consulted paths
      await pagesLoad
      const topPages = page.getByRole('table', { name: 'Most-viewed pages' })
      await expect(topPages).toBeVisible()
      await expect(topPages.getByRole('cell', { name: '/', exact: true })).toBeVisible()
      await expect(topPages.getByRole('cell', { name: '/about' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-006: on a host that declares analytics, an admin reads the audience straight away, with no sub-view strip and no Footprint body on the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics route
      await page.goto('/_admin/analytics')

      // THEN: the page IS the audience — no strip to choose a half from, and
      // the Footprint regions ABSENT, not merely scrolled past: Footprint is a
      // page of its own
      await expectAudienceOpen(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-007: ?tab=footprint simply opens Analytics, the Footprint body living on its own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin follows an old link that named the Footprint half
      const response = await page.goto('/_admin/analytics?tab=footprint')

      // THEN: the route answers and opens Analytics as usual: the audience,
      // and no Footprint body
      expect(response?.status()).toBe(200)
      await expect(page).toHaveURL('/_admin/analytics?tab=footprint')
      await expectAudienceOpen(page)

      // AND: the Footprint body is on its own page
      await page.goto('/_admin/footprint')
      await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Audience metrics' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-008: a ?tab= value the page no longer reads still answers 200 and opens the audience',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a stale or hand-typed link carries a `?tab=` value
      const response = await page.goto('/_admin/analytics?tab=no-such-half')

      // THEN: the route still renders. An unknown query value is not a missing
      // page: 404 here would break every bookmark carrying one.
      expect(response?.status()).toBe(200)

      // AND: it opens the audience rather than nothing
      await expectAudienceOpen(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-009: the Analytics route is served under the /_admin mount and every console link it renders stays mount-relative',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics route
      await page.goto('/_admin/analytics')

      // THEN: the surface is the MOUNTED one. `/analytics` unprefixed belongs to
      // the host app, not the console, so a console page that ever answered there
      // would be shadowing a route its operator owns.
      await expect(page).toHaveURL('/_admin/analytics')
      expect((await page.request.get('/analytics')).status()).toBe(404)

      // AND: the console links it renders carry the mount prefix. A sidebar row
      // whose href lost it would leave the console on click — which is not a
      // 404 the operator can read, but a silent exit to the host app.
      const hrefs = await page
        .locator('[data-testid="admin-sidebar"] a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
        []
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-010: a console operator without administer-accounts reads Analytics with no audience on an analytics app, and the page asks none of the audience readers that would refuse her',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery, request }) => {
      // GIVEN: an analytics-enabled app with recorded views, so the audience
      // half has something to show the operators allowed to read it
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 3)

      // AND (control): an admin on the same app reads the audience and the
      // audience readers are asked. Without it, "no Pages tab and no read"
      // below is equally satisfied by a route that never offers the audience
      // to anyone.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )
      await page.goto('/_admin/analytics')
      await overviewLoad
      await expectAudienceOpen(page)

      // WHEN: a read-only console operator — the admin-viewer tier, which
      // reaches the console but does not hold `administer-accounts` — opens the
      // same route. Every `/api/analytics/*` reader answers HER 404.
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      // Leave the previous page first: its in-flight audience reads would
      // otherwise land after the recorder attaches and be counted against her.
      await page.goto('about:blank')
      const analyticsReads = recordAnalyticsReads(page)
      await page.goto('/_admin/analytics')

      // THEN: the page holds no audience — never six panels of refusals
      await expectNoAudience(page)

      // AND: the page asked none of the readers that refuse her. An audience
      // panel hidden but still mounted would send the same burst of 404s with
      // nothing on screen to explain them.
      expect(analyticsReads, 'the page read the audience for a caller it refuses').toEqual([])

      // AND: no refusal reaches the page as text, not even the raw envelope of a failed
      // system read
      await expect(page.locator('main')).not.toContainText('{"success"')
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-011: the "Audience trend" chart draws horizontal grid rules behind its values and no vertical ones',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an analytics-enabled app with recorded views, admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 4)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page and the trend mounts
      await page.goto('/_admin/analytics')
      const chart = page.getByRole('img', { name: 'Audience trend' })
      await expect(chart).toBeVisible()

      // THEN: faint horizontal rules let a reader carry a value across the
      // plot, as shadcn's area charts draw them…
      await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
      // …and no vertical rule cuts the time axis into a cage
      expect((await gridRules(chart)).vertical).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-015: on an app with the default audience-only analytics profile, the audience figures and the top-pages counts read rounded to the tens, as the reports answer them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an app declaring analytics without a profile, with five page
      // views from one visitor — three on "/" and two on "/about"
      await startServerWithSchema({ ...analyticsApp, analytics: true }, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 3)
      await seedPageViews(request, '/about', 2)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Analytics page
      await page.goto('/_admin/analytics')

      // THEN: the three audience figures each read 10 — five views, one
      // visitor and one session are all under ten — and the stored five is
      // shown nowhere in the strip
      const kpis = page.getByRole('region', { name: 'Audience metrics' })
      await expect(kpis.getByText('10', { exact: true })).toHaveCount(3)
      await expect(kpis.getByText('5', { exact: true })).toHaveCount(0)

      // AND: each top page reads 10 views and 10 visitors
      const topPages = page.getByRole('table', { name: 'Most-viewed pages' })
      for (const path of ['/', '/about']) {
        const row = topPages
          .getByRole('row')
          .filter({ has: page.getByRole('cell', { name: path, exact: true }) })
        await expect(row.getByRole('cell')).toHaveText([path, '10', '10'])
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-016: on an app with the default audience-only analytics profile, the event log lists the custom events an automation recorded and no page view, without an error',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request, executeQuery }) => {
      // GIVEN: an audience-only app with page views and one custom event
      await startServerWithSchema({ ...analyticsApp, analytics: true }, { adminBootstrap: ADMIN })
      await seedPageViews(request, '/', 3)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
        VALUES ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '5 minutes')
      `)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: every events read the page sends is recorded with its status
      const eventsReads: number[] = []
      page.on('response', (response) => {
        if (new URL(response.url()).pathname === '/api/analytics/events') {
          eventsReads.push(response.status())
        }
      })

      // WHEN: the admin opens the Analytics page
      await page.goto('/_admin/analytics')

      // THEN: the event log lists the custom event…
      const eventLog = page.locator('section[aria-label="Event log"]')
      // (the log sits below the fold, so it is brought into view and its island woken)
      await waitForIslandReady(page, 'section[aria-label="Event log"] [data-island]')
      await expect(eventLog.getByRole('cell', { name: 'newsletter-signup' })).toBeVisible()

      // …and no page view, which this profile never lists one by one
      await expect(eventLog.getByRole('cell', { name: 'page_view' })).toHaveCount(0)

      // AND: the section shows no error, and the page walked into no refusal
      await expect(eventLog.getByRole('alert')).toHaveCount(0)
      expect(eventsReads.filter((status) => status >= 400)).toEqual([])
    }
  )

  // ==========================================================================
  // Analytics carries no tabs.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-012: on an app declaring analytics, the page is the audience and draws no tab strip',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app, an admin signed in
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens Analytics
      await page.goto('/_admin/analytics')

      // THEN: the audience is drawn at once, with no strip above it
      await expect(page.getByRole('region', { name: 'Audience metrics' })).toBeVisible()
      // (read as text: before the island mounts, the strip's labels are plain spans
      // carrying no tab role, so a role lookup passes on a strip still to come)
      const main = page.getByRole('main')
      await expect(main.getByRole('region', { name: 'No data' })).toBeVisible()
      await expect(main.getByText('Footprint', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-013: on an app with analytics off, the page opens on a card saying so and naming the exact key to add, and asks the audience readers for nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that does not declare analytics, an admin signed in
      await startServerWithSchema(noAnalyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = recordAnalyticsReads(page)

      // WHEN: the admin opens Analytics
      await page.goto('/_admin/analytics')

      // THEN: the state comes first, then what to do about it, key included
      const main = page.getByRole('main')
      await expect(main.getByText('Analytics is off for this app.')).toBeVisible()
      await expect(main.getByText('analytics: true', { exact: true })).toBeVisible()
      await expect(main).toContainText('to your config file, then restart the app.')

      // AND: Footprint does not stand in for the audience here
      await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
      await expect(page.getByRole('tablist', { name: 'Analytics sub-views' })).toHaveCount(0)

      // AND: no read that could only answer 404 was sent
      expect(reads).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-014: an empty list of the audience says what will fill it, under the fact that it is empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an analytics-enabled app that has seen one visit, so the page draws
      // its lists, and that visit came with no campaign tag. (It came with no
      // referrer either, which the referrer list draws as a direct visit, so
      // that list is not empty.)
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await seedPageViews(page.request, '/', 1)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens Analytics
      await page.goto('/_admin/analytics')

      // THEN: the empty campaign list states the fact, then where a campaign
      // comes from, under it
      const main = page.getByRole('main')
      const fact = main.getByText('No tagged campaigns in the last 30 days.', { exact: true })
      const guidance = main.getByText(CAMPAIGN_GUIDANCE, { exact: true })
      await expect(fact).toBeVisible()
      await expect(guidance).toBeVisible()
      expect((await guidance.boundingBox())!.y).toBeGreaterThan((await fact.boundingBox())!.y)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the analytics surface.
  // FUNCTIONAL only — no pixel baseline (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md).
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-PAGES-ANALYTICS-REGRESSION: an admin reads that analytics is off on a no-analytics app, then on an analytics app confirms the empty state with no views and reads the KPI strip + chart + top pages over the baked default window',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery, request }) => {
      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-001: a no-analytics app opens on a notice that analytics is off, with no audience, no audience read and the analytics row active', async () => {
        await startServerWithSchema(noAnalyticsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        // Leave the previous page first: its in-flight audience reads would
        // otherwise land after the recorder attaches and be counted against her.
        await page.goto('about:blank')
        const analyticsReads = recordAnalyticsReads(page)
        await page.goto('/_admin/analytics')
        // Every console page paints its title; the breadcrumb leaf names it too.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
        ).toHaveText('Analytics')
        await expectNoAudience(page)
        await expectLedePainted(page)
        expect(analyticsReads).toEqual([])
        await expect(page.getByTestId('data-nav-analytics')).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-013: on an app with analytics off, the page opens on a card saying so and naming the exact key to add, and asks the audience readers for nothing', async () => {
        await page.goto('about:blank')
        const reads = recordAnalyticsReads(page)
        await page.goto('/_admin/analytics')
        const main = page.getByRole('main')
        await expect(main.getByText('Analytics is off for this app.')).toBeVisible()
        await expect(main.getByText('analytics: true', { exact: true })).toBeVisible()
        await expect(main).toContainText('to your config file, then restart the app.')
        await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
        await expect(page.getByRole('tablist', { name: 'Analytics sub-views' })).toHaveCount(0)
        expect(reads).toEqual([])
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-002: an analytics app with no views shows the "No data" empty state', async () => {
        await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/analytics')
        await expect(page.getByRole('region', { name: 'No data' })).toBeVisible()
        await expect(page.getByText('No visits in the last 30 days')).toBeVisible()
        await expect(page.getByRole('region', { name: 'Analytics not enabled' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-012: on an app declaring analytics, the page is the audience and draws no tab strip', async () => {
        await expect(page.getByRole('region', { name: 'Audience metrics' })).toBeVisible()
        const main = page.getByRole('main')
        await expect(main.getByRole('region', { name: 'No data' })).toBeVisible()
        await expect(main.getByText('Footprint', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-003 + ADMIN-DASHBOARD-PAGES-ANALYTICS-004 + ADMIN-DASHBOARD-PAGES-ANALYTICS-005: with seeded views, the KPI strip, chart, and top-pages table render', async () => {
        await seedPageViews(request, '/', 5)
        await seedPageViews(request, '/about', 2)
        await page.reload()
        const kpis = page.getByRole('region', { name: 'Audience metrics' })
        await expect(kpis).toBeVisible()
        await expect(kpis.getByText('Page views')).toBeVisible()
        await expect(page.getByRole('img', { name: 'Audience trend' })).toBeVisible()
        const topPages = page.getByRole('table', { name: 'Most-viewed pages' })
        await expect(topPages).toBeVisible()
        await expect(topPages.getByRole('cell', { name: '/about' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-014: the empty campaign list says what will fill it, under the fact that it is empty', async () => {
        const main = page.getByRole('main')
        const fact = main.getByText('No tagged campaigns in the last 30 days.', { exact: true })
        const guidance = main.getByText(CAMPAIGN_GUIDANCE, { exact: true })
        await expect(fact).toBeVisible()
        await expect(guidance).toBeVisible()
        expect((await guidance.boundingBox())!.y).toBeGreaterThan((await fact.boundingBox())!.y)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-006 + ADMIN-DASHBOARD-PAGES-ANALYTICS-009: the route opens on the audience under the /_admin mount, with no strip and no Footprint body', async () => {
        await expect(page).toHaveURL('/_admin/analytics')
        await expectAudienceOpen(page)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-007: ?tab=footprint opens Analytics, and the Footprint body is on its own page', async () => {
        const old = await page.goto('/_admin/analytics?tab=footprint')
        expect(old?.status()).toBe(200)
        await expectAudienceOpen(page)
        await page.goto('/_admin/footprint')
        await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
        await expect(page.getByRole('region', { name: 'Audience metrics' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-008: a stale ?tab= still answers 200 and opens the audience', async () => {
        const clamped = await page.goto('/_admin/analytics?tab=no-such-half')
        expect(clamped?.status()).toBe(200)
        await expectAudienceOpen(page)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-010: an operator without administer-accounts reads Analytics with no audience and asks no audience reader', async () => {
        await signInConsoleViewer({ signUp, signIn, executeQuery })
        // Leave the previous page first: its in-flight audience reads would
        // otherwise land after the recorder attaches and be counted against her.
        await page.goto('about:blank')
        const analyticsReads = recordAnalyticsReads(page)
        await page.goto('/_admin/analytics')
        await expectNoAudience(page)
        expect(analyticsReads).toEqual([])
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-011: the "Audience trend" chart draws horizontal grid rules behind its values and no vertical ones', async () => {
        // GIVEN: an analytics-enabled app with recorded views, admin signed in
        await startServerWithSchema(analyticsApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await seedPageViews(request, '/', 4)
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens the Analytics page and the trend mounts
        await page.goto('/_admin/analytics')
        const chart = page.getByRole('img', { name: 'Audience trend' })
        await expect(chart).toBeVisible()

        // THEN: faint horizontal rules let a reader carry a value across the
        // plot, as shadcn's area charts draw them…
        await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
        // …and no vertical rule cuts the time axis into a cage
        expect((await gridRules(chart)).vertical).toBe(0)
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-015: on an app with the default audience-only analytics profile, the audience figures and the top-pages counts read rounded to the tens, as the reports answer them', async () => {
        // GIVEN: an app declaring analytics without a profile, with five page
        // views from one visitor — three on "/" and two on "/about"
        await startServerWithSchema(
          { ...analyticsApp, analytics: true },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await seedPageViews(request, '/', 3)
        await seedPageViews(request, '/about', 2)
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens the Analytics page
        await page.goto('/_admin/analytics')

        // THEN: the three audience figures each read 10 — five views, one
        // visitor and one session are all under ten — and the stored five is
        // shown nowhere in the strip
        const kpis = page.getByRole('region', { name: 'Audience metrics' })
        await expect(kpis.getByText('10', { exact: true })).toHaveCount(3)
        await expect(kpis.getByText('5', { exact: true })).toHaveCount(0)

        // AND: each top page reads 10 views and 10 visitors
        const topPages = page.getByRole('table', { name: 'Most-viewed pages' })
        for (const path of ['/', '/about']) {
          const row = topPages
            .getByRole('row')
            .filter({ has: page.getByRole('cell', { name: path, exact: true }) })
          await expect(row.getByRole('cell')).toHaveText([path, '10', '10'])
        }
      })

      await test.step('ADMIN-DASHBOARD-PAGES-ANALYTICS-016: on an app with the default audience-only analytics profile, the event log lists the custom events an automation recorded and no page view, without an error', async () => {
        // GIVEN: an audience-only app with page views and one custom event
        await startServerWithSchema(
          { ...analyticsApp, analytics: true },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await seedPageViews(request, '/', 3)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          VALUES ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '5 minutes')
        `)
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // AND: every events read the page sends is recorded with its status
        const eventsReads: number[] = []
        page.on('response', (response) => {
          if (new URL(response.url()).pathname === '/api/analytics/events') {
            eventsReads.push(response.status())
          }
        })

        // WHEN: the admin opens the Analytics page
        await page.goto('/_admin/analytics')

        // THEN: the event log lists the custom event…
        const eventLog = page.locator('section[aria-label="Event log"]')
        // (the log sits below the fold, so it is brought into view and its island woken)
        await waitForIslandReady(page, 'section[aria-label="Event log"] [data-island]')
        await expect(eventLog.getByRole('cell', { name: 'newsletter-signup' })).toBeVisible()

        // …and no page view, which this profile never lists one by one
        await expect(eventLog.getByRole('cell', { name: 'page_view' })).toHaveCount(0)

        // AND: the section shows no error, and the page walked into no refusal
        await expect(eventLog.getByRole('alert')).toHaveCount(0)
        expect(eventsReads.filter((status) => status >= 400)).toEqual([])
      })
    }
  )
})
