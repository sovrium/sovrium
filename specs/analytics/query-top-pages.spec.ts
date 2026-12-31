/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expect404AccessDenied } from '@/specs/fixtures/auth'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

/**
 * E2E Tests for Analytics Top Pages Query
 *
 * Source: specs/api/analytics/pages.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (9 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-ANALYTICS-PAGE-ANALYTICS-004: GET /api/analytics/pages - Top Pages', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-PAGES-001: should return 200 with pages ranked by page views',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics enabled and page view data for multiple pages
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page views: / has 4, /about has 2, /pricing has 1
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'hash_a', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_c', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/pages?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Returns 200 with pages array ranked by pageViews
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('pages')
      expect(data).toHaveProperty('total')
      expect(data.pages).toHaveLength(3)
      expect(data.pages[0].path).toBe('/')
      expect(data.pages[0].pageViews).toBe(4)
      expect(data.pages[1].path).toBe('/about')
      expect(data.pages[1].pageViews).toBe(2)
      expect(data.pages[2].path).toBe('/pricing')
      expect(data.pages[2].pageViews).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-PAGES-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      // WHEN: GET /api/analytics/pages without authentication
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ANALYTICS-PAGES-003: should include path pageViews uniqueVisitors for each page',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'visitor_1', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'visitor_1', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'visitor_2', '{"path":"/blog","title":"Blog","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/pages?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Each page object includes path, pageViews, uniqueVisitors
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.pages.length).toBeGreaterThanOrEqual(1)

      const blogPage = data.pages.find((p: any) => p.path === '/blog')
      expect(blogPage).toBeDefined()
      expect(blogPage.path).toBe('/blog')
      expect(blogPage.pageViews).toBe(3)
      expect(blogPage.uniqueVisitors).toBe(2)
    }
  )

  test(
    'API-ANALYTICS-PAGES-004: should sort pages by pageViews descending',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views for multiple pages
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert varied view counts: /docs=5, /blog=3, /faq=1
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'h1', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h2', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h3', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h4', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h5', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h1', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h2', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h3', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'h1', '{"path":"/faq","title":"FAQ","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/pages?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Pages are sorted with highest pageViews first
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.pages).toHaveLength(3)
      expect(data.pages[0].pageViews).toBeGreaterThanOrEqual(data.pages[1].pageViews)
      expect(data.pages[1].pageViews).toBeGreaterThanOrEqual(data.pages[2].pageViews)
      expect(data.pages[0].path).toBe('/docs')
      expect(data.pages[2].path).toBe('/faq')
    }
  )

  test(
    'API-ANALYTICS-PAGES-005: should return 400 when from parameter is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics and authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/pages?to=...  (missing from)
      const to = new Date().toISOString()
      const response = await request.get(`/api/analytics/pages?to=${to}`)

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-PAGES-006: should return empty array when no page views exist',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics but no page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/pages?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Returns empty pages array with total 0
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.pages).toHaveLength(0)
      expect(data.total).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-PAGES-007: should support filtering by date range',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views across different dates
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/old-page","title":"Old","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '30 days'),
          ('page_view', 'hash_b', '{"path":"/recent-page","title":"Recent","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 days'),
          ('page_view', 'hash_c', '{"path":"/today-page","title":"Today","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/pages?from=...&to=... (narrow range: last 7 days)
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Only pages with views in the date range are returned
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.pages).toHaveLength(2)
      const paths = data.pages.map((p: any) => p.path)
      expect(paths).toContain('/recent-page')
      expect(paths).toContain('/today-page')
      expect(paths).not.toContain('/old-page')
    }
  )

  test(
    'API-ANALYTICS-PAGES-009: should return 404 when authenticated user is not admin',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Application with analytics enabled and a non-admin authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/analytics/pages with non-admin session
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
      await expect404AccessDenied(response)
    }
  )

  test(
    'APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001: should rank pages by view count under SQLite engine',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application booted on SQLite with analytics enabled. The
      // top-pages aggregation must produce the same ranked output under the
      // sqlite-core query path (`system_analytics_events` table + json_extract
      // SQL) as it does under Postgres (`system.analytics_events` + JSONB).
      await startServerWithSchema(
        {
          name: 'sqlite-top-pages',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          analytics: FULL_ANALYTICS,
        },
        { databaseEngine: 'sqlite' }
      )

      await createAuthenticatedAdmin({ email: 'sqlite-admin@example.com' })

      // Seed events in distinct day buckets:
      //   /            → 4 views (3 unique visitors)
      //   /pricing     → 2 views (2 unique visitors)
      //   /docs        → 1 view  (1 unique visitor)
      // SQLite timestamp column is `integer(mode: 'timestamp_ms')`, so we
      // insert raw epoch-ms via strftime.
      await executeQuery(
        `INSERT INTO system_analytics_events
           (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
         VALUES
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            'session_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"macOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_b_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            'session_b_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_c_sha256_64char_hex_ccccccccccccccccccccccccccccccccccc',
            'session_c_sha256_64char_hex_ccccccccccccccccccccccccccccccccccc',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            'session_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"macOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_d_sha256_64char_hex_ddddddddddddddddddddddddddddddddddd',
            'session_d_sha256_64char_hex_ddddddddddddddddddddddddddddddddddd',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_e_sha256_64char_hex_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
            'session_e_sha256_64char_hex_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_f_sha256_64char_hex_fffffffffffffffffffffffffffffffffff',
            'session_f_sha256_64char_hex_fffffffffffffffffffffffffffffffffff',
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
            json('{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}'))`
      )

      // WHEN: GET /api/analytics/pages over the last 24h
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: Returns 200 with pages ranked DESC by view count, matching the
      // Postgres aggregation. SQLite's json_extract + GROUP BY produces the
      // same shape as Postgres's JSONB + GROUP BY.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.pages).toHaveLength(3)
      expect(data.pages[0].path).toBe('/')
      expect(data.pages[0].pageViews).toBe(4)
      expect(data.pages[0].uniqueVisitors).toBe(3)
      expect(data.pages[1].path).toBe('/pricing')
      expect(data.pages[1].pageViews).toBe(2)
      expect(data.pages[1].uniqueVisitors).toBe(2)
      expect(data.pages[2].path).toBe('/docs')
      expect(data.pages[2].pageViews).toBe(1)
      expect(data.pages[2].uniqueVisitors).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-PAGES-010: under the default audience-only profile, each page’s views and visitors are rounded while the number of pages listed stays exact',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an audience-only app, an admin, and three pages read in the last
      // two hours: /pricing 27 times by 6 visitors, /docs 15 times by one
      // visitor, / 4 times by 4 visitors
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin()
      const seed = async (path: string, views: number, visitors: number) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', '${path}-visitor-' || (g % ${visitors}),
                 '{"path":"${path}","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)
      await seed('/pricing', 27, 6)
      await seed('/docs', 15, 1)
      await seed('/', 4, 4)

      // WHEN: the admin reads the top pages over the last day
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

      // THEN: each page's figures are rounded — 27 reads 30, 15 reads 20, 4 and
      // 6 and the lone visitor read 10
      expect(response.status()).toBe(200)
      const data = (await response.json()) as {
        pages: ReadonlyArray<{ path: string; pageViews: number; uniqueVisitors: number }>
        total: number
      }
      const byPath = new Map(data.pages.map((entry) => [entry.path, entry]))
      expect(byPath.get('/pricing')).toEqual({
        path: '/pricing',
        pageViews: 30,
        uniqueVisitors: 10,
      })
      expect(byPath.get('/docs')).toEqual({ path: '/docs', pageViews: 20, uniqueVisitors: 10 })
      expect(byPath.get('/')).toEqual({ path: '/', pageViews: 10, uniqueVisitors: 10 })

      // AND: the number of pages is a count of rows of the report, not of
      // people, so it stays 3
      expect(data.total).toBe(3)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ANALYTICS-PAGES-REGRESSION: top pages query works end-to-end',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics and auth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      await test.step('API-ANALYTICS-PAGES-002: Return 401 when not authenticated', async () => {
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(401)
      })

      await createAuthenticatedAdmin()

      await test.step('API-ANALYTICS-PAGES-006: Return empty array when no data', async () => {
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.pages).toHaveLength(0)
        expect(data.total).toBe(0)
      })

      // Insert page view data. `to` was snapshotted at the top of this regression
      // test; the intervening auth + request steps have since advanced wall-clock
      // past it. Anchor every row with an explicit past INTERVAL so all fall inside
      // [from, to] — a bare NOW() row would land after `to` and be dropped from the
      // top-pages query window.
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 minute'),
          ('page_view', 'hash_a', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '1 minute'),
          ('page_view', 'hash_b', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 minute')
      `)

      await test.step('API-ANALYTICS-PAGES-001: Return 200 with pages ranked by views', async () => {
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.pages).toHaveLength(3)
        expect(data.pages[0].path).toBe('/')
        expect(data.pages[0].pageViews).toBe(3)
      })

      await test.step('API-ANALYTICS-PAGES-004: Pages sorted by views descending', async () => {
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.pages[0].pageViews).toBeGreaterThanOrEqual(data.pages[1].pageViews)
        expect(data.pages[1].pageViews).toBeGreaterThanOrEqual(data.pages[2].pageViews)
      })

      await test.step('API-ANALYTICS-PAGES-005: Return 400 when from is missing', async () => {
        const response = await request.get(`/api/analytics/pages?to=${to}`)
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-PAGES-003: Include path, pageViews, uniqueVisitors for each page', async () => {
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        const homePage = data.pages.find((p: any) => p.path === '/')
        expect(homePage).toBeDefined()
        expect(homePage).toHaveProperty('path')
        expect(homePage).toHaveProperty('pageViews')
        expect(homePage).toHaveProperty('uniqueVisitors')
      })

      await test.step('API-ANALYTICS-PAGES-007: Support filtering by date range', async () => {
        // Narrow range should exclude old data
        const narrowFrom = new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString()
        const response = await request.get(`/api/analytics/pages?from=${narrowFrom}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.pages.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-ANALYTICS-PAGES-009: an administrator is answered 200', async () => {
        // Note: In regression flow, we are authenticated as admin (gets 200). The
        // @spec test creates a separate member user, who is answered 404.
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)
      })

      await test.step('APP-ANALYTICS-QUERY-TOP-PAGES-SQLITE-001: SQLite json_extract path ranks pages identically', async () => {
        // The SQLite lane needs its own boot, so it re-boots inside this flow
        // rather than sharing the Postgres server above. It proves the
        // `system_analytics_events` + `json_extract` aggregation produces the
        // same DESC-ranked shape as the Postgres JSONB path.
        await startServerWithSchema(
          {
            name: 'sqlite-top-pages-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-pages-admin@example.com' })

        await executeQuery(
          `INSERT INTO system_analytics_events
               (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
             VALUES
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                'session_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
                json('{"path":"/","title":"Home"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_b_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                'session_b_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
                json('{"path":"/","title":"Home"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                'session_a_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
                json('{"path":"/","title":"Home"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_c_sha256_64char_hex_ccccccccccccccccccccccccccccccccccc',
                'session_c_sha256_64char_hex_ccccccccccccccccccccccccccccccccccc',
                CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
                json('{"path":"/pricing","title":"Pricing"}'))`
        )

        const sqliteNow = new Date()
        const sqliteFrom = new Date(sqliteNow.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const response = await request.get(
          `/api/analytics/pages?from=${sqliteFrom}&to=${sqliteNow.toISOString()}`
        )

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.pages).toHaveLength(2)
        expect(data.pages[0].path).toBe('/')
        expect(data.pages[0].pageViews).toBe(3)
        // Two of the three `/` views share one visitor hash — the SQLite
        // DISTINCT must collapse them exactly as Postgres does.
        expect(data.pages[0].uniqueVisitors).toBe(2)
        expect(data.pages[1].path).toBe('/pricing')
        expect(data.pages[1].pageViews).toBe(1)
        expect(data.pages[1].uniqueVisitors).toBe(1)
      })

      const seed = async (path: string, views: number, visitors: number) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', '${path}-visitor-' || (g % ${visitors}),
                 '{"path":"${path}","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)

      await test.step('API-ANALYTICS-PAGES-010: under the default audience-only profile, each page’s views and visitors are rounded while the number of pages listed stays exact', async () => {
        // GIVEN: an audience-only app, an admin, and three pages read in the last
        // two hours: /pricing 27 times by 6 visitors, /docs 15 times by one
        // visitor, / 4 times by 4 visitors
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await seed('/pricing', 27, 6)
        await seed('/docs', 15, 1)
        await seed('/', 4, 4)

        // WHEN: the admin reads the top pages over the last day
        const now = new Date()
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()
        const response = await request.get(`/api/analytics/pages?from=${from}&to=${to}`)

        // THEN: each page's figures are rounded — 27 reads 30, 15 reads 20, 4 and
        // 6 and the lone visitor read 10
        expect(response.status()).toBe(200)
        const data = (await response.json()) as {
          pages: ReadonlyArray<{ path: string; pageViews: number; uniqueVisitors: number }>
          total: number
        }
        const byPath = new Map(data.pages.map((entry) => [entry.path, entry]))
        expect(byPath.get('/pricing')).toEqual({
          path: '/pricing',
          pageViews: 30,
          uniqueVisitors: 10,
        })
        expect(byPath.get('/docs')).toEqual({ path: '/docs', pageViews: 20, uniqueVisitors: 10 })
        expect(byPath.get('/')).toEqual({ path: '/', pageViews: 10, uniqueVisitors: 10 })

        // AND: the number of pages is a count of rows of the report, not of
        // people, so it stays 3
        expect(data.total).toBe(3)
      })
    }
  )
})
