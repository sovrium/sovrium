/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Analytics Data Retention
 *
 * Source: docs/user-stories/as-business-admin/analytics/page-analytics.md
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 *
 * HOW THE PURGE IS DRIVEN
 * -----------------------
 * Expired events are deleted by a daily sweep, never by a visitor's request.
 * The specs run that same sweep on demand through its token-gated internal
 * route, `POST /api/internal/analytics/retention-due`, like the other
 * retention sweeps' specs. Rows are planted straight into the database with
 * the ages each criterion needs.
 */

/** Run the analytics retention sweep now, and answer how many events it deleted. */
const runRetentionSweep = async (request: APIRequestContext): Promise<number> => {
  const response = await request.post('/api/internal/analytics/retention-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status(), 'POST /api/internal/analytics/retention-due').toBe(200)
  const body = (await response.json()) as { readonly deleted: number }
  return body.deleted
}

/** How many page views of one path the store holds. */
const countPath = async (executeQuery: ExecuteQueryFn, path: string): Promise<number> => {
  const result = await executeQuery(
    `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = $1`,
    [path]
  )
  return Number(result.rows[0].count)
}

/** How many page views the store holds in all. */
const countPageViews = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery(
    `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view'`
  )
  return Number(result.rows[0].count)
}

test.describe('US-ANALYTICS-PAGE-ANALYTICS-007: Analytics Data Retention', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-ANALYTICS-RETENTION-001: the daily retention sweep deletes the events older than retentionDays',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app keeping its analytics 30 days, with two page views past
      // that window and two inside it
      await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 30 } })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_old_1', '{"path":"/old-page-1","title":"Old Page 1","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '45 days'),
          ('page_view', 'hash_old_2', '{"path":"/old-page-2","title":"Old Page 2","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '60 days'),
          ('page_view', 'hash_recent_1', '{"path":"/recent-page","title":"Recent Page","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '10 days'),
          ('page_view', 'hash_today', '{"path":"/today-page","title":"Today Page","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: the retention sweep runs
      const deleted = await runRetentionSweep(request)

      // THEN: it reports the two expired page views as deleted
      expect(deleted).toBe(2)

      // AND: only the two page views inside the window remain
      expect(await countPageViews(executeQuery)).toBe(2)
      expect(await countPath(executeQuery, '/old-page-1')).toBe(0)
      expect(await countPath(executeQuery, '/old-page-2')).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-002: the sweep follows the configured retentionDays value',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app keeping its analytics 7 days, with page views of various ages
      await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 7 } })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_1', '{"path":"/page-1","title":"Page 1","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '10 days'),
          ('page_view', 'hash_2', '{"path":"/page-2","title":"Page 2","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '8 days'),
          ('page_view', 'hash_3', '{"path":"/page-3","title":"Page 3","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '5 days'),
          ('page_view', 'hash_4', '{"path":"/page-4","title":"Page 4","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 days'),
          ('page_view', 'hash_5', '{"path":"/page-5","title":"Page 5","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: the retention sweep runs
      const deleted = await runRetentionSweep(request)

      // THEN: only the page views older than 7 days (10 and 8 days) are deleted
      expect(deleted).toBe(2)
      expect(await countPageViews(executeQuery)).toBe(3)
      expect(await countPath(executeQuery, '/page-2')).toBe(0)
      expect(await countPath(executeQuery, '/page-3')).toBe(1)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-003: the sweep keeps every event inside the retention period',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app keeping its analytics 90 days, with one page view past
      // that window and three inside it
      await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 90 } })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_old', '{"path":"/expired","title":"Expired","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '100 days'),
          ('page_view', 'hash_within_1', '{"path":"/within-1","title":"Within 1","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '60 days'),
          ('page_view', 'hash_within_2', '{"path":"/within-2","title":"Within 2","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '30 days'),
          ('page_view', 'hash_within_3', '{"path":"/within-3","title":"Within 3","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 day')
      `)

      // WHEN: the retention sweep runs
      await runRetentionSweep(request)

      // THEN: the expired page view is gone
      expect(await countPath(executeQuery, '/expired')).toBe(0)

      // AND: the three inside the window are all still there
      expect(await countPath(executeQuery, '/within-1')).toBe(1)
      expect(await countPath(executeQuery, '/within-2')).toBe(1)
      expect(await countPath(executeQuery, '/within-3')).toBe(1)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-004: the sweep succeeds and deletes nothing when no event has expired',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app keeping its analytics 365 days, every page view inside that
      await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 365 } })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_1', '{"path":"/page-1","title":"Page 1","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '30 days'),
          ('page_view', 'hash_2', '{"path":"/page-2","title":"Page 2","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '7 days'),
          ('page_view', 'hash_3', '{"path":"/page-3","title":"Page 3","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW())
      `)

      // WHEN: the retention sweep runs
      const deleted = await runRetentionSweep(request)

      // THEN: it succeeds, deletes nothing, and every page view is kept
      expect(deleted).toBe(0)
      expect(await countPageViews(executeQuery)).toBe(3)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-005: without retentionDays, the sweep keeps events 365 days',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with analytics on and no retentionDays
      await startServerWithSchema({ name: 'test-app', analytics: true })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_very_old', '{"path":"/very-old","title":"Very Old","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '400 days'),
          ('page_view', 'hash_within', '{"path":"/within","title":"Within","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '200 days'),
          ('page_view', 'hash_recent', '{"path":"/recent","title":"Recent","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: the retention sweep runs
      await runRetentionSweep(request)

      // THEN: the page view older than 365 days is gone
      expect(await countPath(executeQuery, '/very-old')).toBe(0)

      // AND: the 200-day-old one and today's are kept
      expect(await countPageViews(executeQuery)).toBe(2)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-006: should strip the fields the audience-only profile excludes from events already stored, once at start, keeping every row',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, executeQuery }) => {
      interface StoredRow {
        readonly event_type: string
        readonly event_name: string | null
        readonly visitor_hash: string
        readonly session_hash: string
        readonly properties: Record<string, unknown>
      }
      /** Every row of the app, keyed by event type (the seed holds one of each). */
      const readRows = async (): Promise<ReadonlyMap<string, StoredRow>> => {
        const result = await executeQuery(
          `SELECT event_type, event_name, visitor_hash, session_hash, properties
           FROM system.analytics_events WHERE app_name = 'nordic-outfitters'`
        )
        return new Map((result.rows as readonly StoredRow[]).map((row) => [row.event_type, row]))
      }
      const rowOf = (rows: ReadonlyMap<string, StoredRow>, eventType: string): StoredRow => {
        const row = rows.get(eventType)
        expect(row, eventType).toBeDefined()
        return row as StoredRow
      }

      // GIVEN: an app that has been collecting on the full profile, holding
      // one event of every kind the profile changes, each with every field the
      // full profile stores
      const fullApp = { name: 'nordic-outfitters', analytics: { profile: 'full' } } as const
      await startServerWithSchema(fullApp)
      await executeQuery(`
        INSERT INTO system.analytics_events (app_name, event_type, event_name, visitor_hash, session_hash, properties, timestamp)
        VALUES
          ('nordic-outfitters', 'page_view', NULL, 'page-visitor-17', 'page-session-17',
           '{"path":"/jackets?size=m&colour=navy","title":"Order history for Ingrid Berg","referrerUrl":"https://www.ecosia.org/search?q=wool+jacket","referrerDomain":"ecosia.org","utmSource":"newsletter","utmMedium":"email","utmCampaign":"winter-sale","utmContent":"hero","utmTerm":"wool","screenWidth":1280,"screenHeight":800,"deviceType":"desktop","browserName":"Firefox","osName":"Linux","language":"sv-SE"}'::jsonb,
           NOW() - INTERVAL '3 days'),
          ('nordic-outfitters', 'outbound_click', 'partner.example', 'page-visitor-17', 'page-session-17',
           '{"href":"https://partner.example/landing?ref=nordic&uid=4521#reviews","hostname":"partner.example","pagePath":"/journal?draft=1","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}'::jsonb,
           NOW() - INTERVAL '3 days'),
          ('nordic-outfitters', 'link_click', 'winter', 'link-visitor-41', 'link-session-41',
           '{"slug":"winter","destination":"https://shop.example/winter?utm_source=instagram&coupon=INGRID10","targetIndex":1,"deviceType":"mobile","browserName":"Safari","osName":"iOS","referrerUrl":"https://instagram.com/p/abc","utmSource":"instagram"}'::jsonb,
           NOW() - INTERVAL '2 days'),
          ('nordic-outfitters', 'qr_scan', 'flyer', 'scan-visitor-58', 'scan-session-58',
           '{"slug":"flyer","destination":"https://shop.example/store?utm_campaign=flyer","targetIndex":0,"deviceType":"mobile","browserName":"Chrome","osName":"Android","utmCampaign":"flyer"}'::jsonb,
           NOW() - INTERVAL '2 days'),
          ('nordic-outfitters', 'form_submission', 'contact', 'submitter-digest-93', 'submitter-digest-93',
           '{"formName":"contact","formId":1,"submissionId":"7f3c2a10-5b1e-4c55-9a0e-2d8f6b4c1e77"}'::jsonb,
           NOW() - INTERVAL '1 day')
      `)
      const seeded = await readRows()
      expect(seeded.size).toBe(5)

      // WHEN: the app restarts on the full profile
      await startServerWithSchema(fullApp)

      // THEN: nothing is touched, so the sweep follows the profile rather than
      // running on every start
      expect(await readRows()).toEqual(seeded)

      // WHEN: the operator switches to the audience-only profile and restarts
      const audienceApp = {
        name: 'nordic-outfitters',
        analytics: { profile: 'audience-only' },
      } as const
      await startServerWithSchema(audienceApp)
      const swept = await readRows()

      // THEN: every row is still there, so a link's `maxClicks` keeps counting
      // its clicks and every reader keeps its totals
      expect([...swept.keys()].sort()).toEqual([...seeded.keys()].sort())

      // AND: the page view keeps its page without the query string, the
      // referring host, the device and the language, and loses the rest
      const pageView = rowOf(swept, 'page_view')
      expect(pageView.properties).toEqual({
        path: '/jackets',
        referrerDomain: 'ecosia.org',
        deviceType: 'desktop',
        browserName: 'Firefox',
        osName: 'Linux',
        language: 'sv-SE',
      })
      expect(pageView.visitor_hash).toBe('page-visitor-17')

      // AND: the outbound click keeps where the visitor went and from which
      // page, without either query string
      const outbound = rowOf(swept, 'outbound_click')
      expect(outbound.event_name).toBe('partner.example')
      expect(outbound.properties['href']).toBe('https://partner.example/landing')
      expect(outbound.properties['hostname']).toBe('partner.example')
      expect(outbound.properties['pagePath']).toBe('/journal')

      // AND: the short-link click and the QR scan keep the slug, the target
      // and the device, with the destination stripped of its query string and
      // no referrer or campaign
      const click = rowOf(swept, 'link_click')
      expect(click.event_name).toBe('winter')
      expect(click.properties).toEqual({
        slug: 'winter',
        destination: 'https://shop.example/winter',
        targetIndex: 1,
        deviceType: 'mobile',
        browserName: 'Safari',
        osName: 'iOS',
      })
      const scan = rowOf(swept, 'qr_scan')
      expect(scan.event_name).toBe('flyer')
      expect(scan.properties).toEqual({
        slug: 'flyer',
        destination: 'https://shop.example/store',
        targetIndex: 0,
        deviceType: 'mobile',
        browserName: 'Chrome',
        osName: 'Android',
      })

      // AND: the form submission keeps the form and loses the submission's id
      const submission = rowOf(swept, 'form_submission')
      expect(submission.properties).toEqual({ formName: 'contact', formId: 1 })

      // AND: the click, the scan and the submission now carry one shared
      // identifier in place of their per-visitor ones
      expect(click.visitor_hash).not.toBe('link-visitor-41')
      expect(scan.visitor_hash).toBe(click.visitor_hash)
      expect(submission.visitor_hash).toBe(click.visitor_hash)
      expect(click.session_hash).not.toBe('link-session-41')
      expect(scan.session_hash).not.toBe('scan-session-58')
      expect(submission.session_hash).not.toBe('submitter-digest-93')

      // WHEN: the app restarts again on the same profile
      await startServerWithSchema(audienceApp)

      // THEN: the rows are as the first sweep left them
      expect(await readRows()).toEqual(swept)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-007: a restart on an unchanged audience-only profile runs no sweep over the stored events, while the first start after switching back to it minimises every row again',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, executeQuery }) => {
      /** The planted page view, as the sweep left or rewrote it. */
      const plantedPageView = async (): Promise<Record<string, unknown>> => {
        const result = await executeQuery(
          `SELECT properties FROM system.analytics_events
           WHERE app_name = 'harbour-books' AND event_type = 'page_view' AND visitor_hash = 'legacy-visitor'`
        )
        expect(result.rows).toHaveLength(1)
        return result.rows[0].properties as Record<string, unknown>
      }
      /**
       * Plants one page view holding every field the audience-only profile
       * excludes, as the full profile stored it. The engine never writes such a
       * row while the profile is audience-only, so whether it is still whole
       * after a restart says whether that restart swept the table.
       */
      const plantFullPageView = async (title: string): Promise<void> => {
        await executeQuery(
          `INSERT INTO system.analytics_events (app_name, event_type, visitor_hash, session_hash, properties, timestamp)
           VALUES ('harbour-books', 'page_view', 'legacy-visitor', 'legacy-session', $1::jsonb, NOW() - INTERVAL '2 days')`,
          [
            JSON.stringify({
              path: '/orders?customer=4521',
              title,
              referrerUrl: 'https://mail.example/inbox?id=88',
              referrerDomain: 'mail.example',
              utmSource: 'newsletter',
              screenWidth: 1440,
              screenHeight: 900,
              deviceType: 'desktop',
            }),
          ]
        )
      }
      const audienceOnly = {
        name: 'harbour-books',
        analytics: { profile: 'audience-only' },
      } as const
      const full = { name: 'harbour-books', analytics: { profile: 'full' } } as const

      // GIVEN: an app that has already started once on the audience-only
      // profile, so its stored events are minimised
      await startServerWithSchema(audienceOnly, { freshDatabase: true })

      // AND: a row the sweep would rewrite, planted behind the engine's back
      await plantFullPageView('Orders of Ingrid Berg')

      // WHEN: the app restarts with the profile unchanged
      await startServerWithSchema(audienceOnly)

      // THEN: the row is as it was planted: the restart did not scan the table
      const untouched = await plantedPageView()
      expect(untouched['path']).toBe('/orders?customer=4521')
      expect(untouched['utmSource']).toBe('newsletter')
      expect(untouched['screenWidth']).toBe(1440)

      // WHEN: the operator switches to the full profile and restarts, then
      // switches back to audience-only and restarts
      await startServerWithSchema(full)
      await startServerWithSchema(audienceOnly)

      // THEN: by the time the app answers, the first start back on the
      // audience-only profile has minimised the row: the page without its
      // query string, the referring host, the device, and nothing else
      expect(await plantedPageView()).toEqual({
        path: '/orders',
        referrerDomain: 'mail.example',
        deviceType: 'desktop',
      })
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-008: a page view, a page request or a restart deletes nothing; an expired event stays until the daily sweep runs',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const shop = {
        name: 'test-app',
        analytics: { retentionDays: 30, profile: 'full' },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Corner Bookshop' }],
          },
        ],
      } as const

      // GIVEN: an app keeping its analytics 30 days, holding one page view
      // from 45 days ago
      await startServerWithSchema(shop)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES ('page_view', 'hash_winter', '{"path":"/winter-catalogue","title":"Winter Catalogue","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}'::jsonb, NOW() - INTERVAL '45 days')
      `)

      // WHEN: the app restarts
      await startServerWithSchema(shop)

      // AND: a visitor opens the home page
      const home = await request.get('/')
      expect(home.status()).toBe(200)

      // AND: the visitor's page view is recorded
      const beacon = await request.post('/api/analytics/collect', {
        data: { p: '/spring-catalogue', t: 'Spring Catalogue' },
      })
      expect(beacon.status()).toBe(204)
      await expect
        .poll(() => countPath(executeQuery, '/spring-catalogue'), { timeout: 5000 })
        .toBe(1)

      // THEN: the expired page view is still stored
      expect(await countPath(executeQuery, '/winter-catalogue')).toBe(1)

      // WHEN: the retention sweep runs
      const deleted = await runRetentionSweep(request)

      // THEN: the expired page view is deleted, so it was past the window all along
      expect(deleted).toBe(1)
      expect(await countPath(executeQuery, '/winter-catalogue')).toBe(0)

      // AND: the new page view is kept
      expect(await countPath(executeQuery, '/spring-catalogue')).toBe(1)
    }
  )

  test(
    'APP-ANALYTICS-RETENTION-009: the on-demand sweep trigger answers 404 and deletes nothing without the scheduler token',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app keeping its analytics 30 days, holding one expired page view
      await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 30 } })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES ('page_view', 'hash_autumn', '{"path":"/autumn-catalogue","title":"Autumn Catalogue","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '45 days')
      `)

      // WHEN: a caller without the token asks for the sweep, and one with a wrong token
      const anonymous = await request.post('/api/internal/analytics/retention-due')
      const wrongToken = await request.post('/api/internal/analytics/retention-due', {
        headers: { 'X-Internal-Scheduler-Token': 'not-the-scheduler-token' },
      })

      // THEN: both get 404, as if the route did not exist
      expect(anonymous.status()).toBe(404)
      expect(wrongToken.status()).toBe(404)

      // AND: the expired page view is still stored
      expect(await countPath(executeQuery, '/autumn-catalogue')).toBe(1)

      // WHEN: the scheduler itself asks, with the token
      // THEN: the same page view is deleted, so the refusal above was the token's doing
      expect(await runRetentionSweep(request)).toBe(1)
      expect(await countPath(executeQuery, '/autumn-catalogue')).toBe(0)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'APP-ANALYTICS-RETENTION-REGRESSION: data retention purge works correctly',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const shop = {
        name: 'test-app',
        analytics: { retentionDays: 30, profile: 'full' },
        pages: [
          {
            name: 'home',
            path: '/',
            components: [{ type: 'text', element: 'h1', content: 'Corner Bookshop' }],
          },
        ],
      } as const

      await test.step('APP-ANALYTICS-RETENTION-008: a restart, a page request and a page view delete nothing', async () => {
        await startServerWithSchema(shop)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', 'hash_expired', '{"path":"/expired","title":"Expired","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '45 days'),
            ('page_view', 'hash_recent', '{"path":"/recent","title":"Recent","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '5 days'),
            ('page_view', 'hash_today', '{"path":"/today","title":"Today","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
        `)

        // The restart is the subject, so this boot is a real one.
        await startServerWithSchema(shop)
        expect((await request.get('/')).status()).toBe(200)
        expect(
          (await request.post('/api/analytics/collect', { data: { p: '/fresh-visit' } })).status()
        ).toBe(204)
        await expect.poll(() => countPath(executeQuery, '/fresh-visit'), { timeout: 5000 }).toBe(1)

        expect(await countPath(executeQuery, '/expired')).toBe(1)
      })

      await test.step('APP-ANALYTICS-RETENTION-009: the sweep trigger answers 404 without the scheduler token', async () => {
        const anonymous = await request.post('/api/internal/analytics/retention-due')
        expect(anonymous.status()).toBe(404)
        expect(await countPath(executeQuery, '/expired')).toBe(1)
      })

      await test.step('APP-ANALYTICS-RETENTION-001: the sweep deletes the events older than retentionDays', async () => {
        expect(await runRetentionSweep(request)).toBe(1)
        expect(await countPath(executeQuery, '/expired')).toBe(0)
      })

      await test.step('APP-ANALYTICS-RETENTION-003: the sweep keeps every event inside the retention period', async () => {
        expect(await countPath(executeQuery, '/recent')).toBe(1)
        expect(await countPath(executeQuery, '/today')).toBe(1)
        expect(await countPath(executeQuery, '/fresh-visit')).toBe(1)
      })

      await test.step('APP-ANALYTICS-RETENTION-004: the sweep succeeds and deletes nothing when no event has expired', async () => {
        expect(await runRetentionSweep(request)).toBe(0)
        expect(await countPageViews(executeQuery)).toBe(3)
      })

      await test.step('APP-ANALYTICS-RETENTION-002: the sweep follows the configured retentionDays value', async () => {
        await startServerWithSchema({ name: 'test-app', analytics: { retentionDays: 7 } })
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', 'hash_10d', '{"path":"/page-10d","title":"Page 10d","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '10 days'),
            ('page_view', 'hash_5d', '{"path":"/page-5d","title":"Page 5d","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '5 days')
        `)

        await runRetentionSweep(request)

        expect(await countPath(executeQuery, '/page-10d')).toBe(0)
        expect(await countPath(executeQuery, '/page-5d')).toBe(1)
      })

      await test.step('APP-ANALYTICS-RETENTION-005: without retentionDays, the sweep keeps events 365 days', async () => {
        await startServerWithSchema({ name: 'test-app', analytics: true })
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', 'hash_400d', '{"path":"/very-old-default","title":"Very Old","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '400 days'),
            ('page_view', 'hash_200d', '{"path":"/half-year","title":"Half Year","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '200 days')
        `)

        await runRetentionSweep(request)

        expect(await countPath(executeQuery, '/very-old-default')).toBe(0)
        expect(await countPath(executeQuery, '/half-year')).toBe(1)
      })

      // Every row of the swept app, keyed by event type (the seed holds one of each).
      const readSweptRows = async () => {
        const result = await executeQuery(
          `SELECT event_type, event_name, visitor_hash, session_hash, properties
           FROM system.analytics_events WHERE app_name = 'nordic-outfitters'`
        )
        return new Map(
          (
            result.rows as ReadonlyArray<{
              readonly event_type: string
              readonly visitor_hash: string
              readonly session_hash: string
              readonly properties: Record<string, unknown>
            }>
          ).map((row) => [row.event_type, row])
        )
      }

      const audienceApp = { name: 'nordic-outfitters', analytics: true } as const

      const swept =
        await test.step('APP-ANALYTICS-RETENTION-006: switching to audience-only strips stored events once at start, keeping every row', async () => {
          const fullApp = { name: 'nordic-outfitters', analytics: { profile: 'full' } } as const
          await startServerWithSchema(fullApp, { freshDatabase: true })
          await executeQuery(`
          INSERT INTO system.analytics_events (app_name, event_type, event_name, visitor_hash, session_hash, properties, timestamp)
          VALUES
            ('nordic-outfitters', 'page_view', NULL, 'page-visitor-17', 'page-session-17',
             '{"path":"/jackets?size=m","title":"Order history for Ingrid Berg","referrerUrl":"https://www.ecosia.org/search?q=wool","referrerDomain":"ecosia.org","utmSource":"newsletter","screenWidth":1280,"deviceType":"desktop","language":"sv-SE"}'::jsonb,
             NOW() - INTERVAL '3 days'),
            ('nordic-outfitters', 'outbound_click', 'partner.example', 'page-visitor-17', 'page-session-17',
             '{"href":"https://partner.example/landing?ref=nordic#reviews","hostname":"partner.example","pagePath":"/journal?draft=1"}'::jsonb,
             NOW() - INTERVAL '3 days'),
            ('nordic-outfitters', 'link_click', 'winter', 'link-visitor-41', 'link-session-41',
             '{"slug":"winter","destination":"https://shop.example/winter?coupon=INGRID10","targetIndex":1,"deviceType":"mobile","referrerUrl":"https://instagram.com/p/abc","utmSource":"instagram"}'::jsonb,
             NOW() - INTERVAL '2 days'),
            ('nordic-outfitters', 'form_submission', 'contact', 'submitter-digest-93', 'submitter-digest-93',
             '{"formName":"contact","formId":1,"submissionId":"7f3c2a10-5b1e-4c55-9a0e-2d8f6b4c1e77"}'::jsonb,
             NOW() - INTERVAL '1 day')
        `)
          const seeded = await readSweptRows()

          // A restart on the full profile touches nothing
          await startServerWithSchema(fullApp)
          expect(await readSweptRows()).toEqual(seeded)

          await startServerWithSchema(audienceApp)
          const swept = await readSweptRows()
          expect([...swept.keys()].sort()).toEqual([...seeded.keys()].sort())
          expect(swept.get('page_view')?.properties).toEqual({
            path: '/jackets',
            referrerDomain: 'ecosia.org',
            deviceType: 'desktop',
            language: 'sv-SE',
          })
          expect(swept.get('page_view')?.visitor_hash).toBe('page-visitor-17')
          expect(swept.get('outbound_click')?.properties['href']).toBe(
            'https://partner.example/landing'
          )
          expect(swept.get('outbound_click')?.properties['pagePath']).toBe('/journal')
          expect(swept.get('link_click')?.properties).toEqual({
            slug: 'winter',
            destination: 'https://shop.example/winter',
            targetIndex: 1,
            deviceType: 'mobile',
          })
          expect(swept.get('form_submission')?.properties).toEqual({
            formName: 'contact',
            formId: 1,
          })
          expect(swept.get('link_click')?.visitor_hash).not.toBe('link-visitor-41')
          expect(swept.get('form_submission')?.visitor_hash).toBe(
            swept.get('link_click')?.visitor_hash
          )
          return swept
        })

      await test.step('APP-ANALYTICS-RETENTION-006 + APP-ANALYTICS-RETENTION-007: a restart on the unchanged audience-only profile runs no sweep over the stored events', async () => {
        // A full-shaped row planted behind the engine's back, under the
        // `default` app name the sweep also covers, so `readSweptRows` does not
        // see it: whether it is still whole says whether the restart swept.
        await executeQuery(`
          INSERT INTO system.analytics_events (app_name, event_type, visitor_hash, session_hash, properties, timestamp)
          VALUES ('default', 'page_view', 'legacy-visitor', 'legacy-session',
            '{"path":"/orders?customer=4521","utmSource":"newsletter","screenWidth":1440,"deviceType":"desktop"}'::jsonb,
            NOW() - INTERVAL '2 days')
        `)
        // Restarting is the subject, so this boot is a real one.
        await startServerWithSchema(audienceApp)
        expect(await readSweptRows()).toEqual(swept)
        const planted = await executeQuery(
          `SELECT properties FROM system.analytics_events WHERE visitor_hash = 'legacy-visitor'`
        )
        expect(planted.rows).toHaveLength(1)
        const properties = planted.rows[0].properties as Record<string, unknown>
        expect(properties['path']).toBe('/orders?customer=4521')
        expect(properties['utmSource']).toBe('newsletter')
      })
    }
  )
})
