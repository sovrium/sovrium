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
 * E2E Tests for Analytics Overview Query
 *
 * Source: specs/api/analytics/overview.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (12 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

/** The UTC date `days` days before now, as `YYYY-MM-DD`. */
const dayAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

test.describe('US-ANALYTICS-PAGE-ANALYTICS-003: GET /api/analytics/overview - Analytics Overview', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-OVERVIEW-001: should return 200 with summary and time series data',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics enabled and page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page view data across multiple days
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 days'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 day'),
          ('page_view', 'hash_a', '{"path":"/contact","title":"Contact","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW()),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Returns 200 with summary and timeSeries arrays
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('summary')
      expect(data).toHaveProperty('timeSeries')
      expect(data.summary).toHaveProperty('pageViews')
      expect(data.summary).toHaveProperty('uniqueVisitors')
      expect(data.summary).toHaveProperty('sessions')
      expect(data.summary.pageViews).toBe(4)
      expect(Array.isArray(data.timeSeries)).toBe(true)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      // WHEN: GET /api/analytics/overview without authentication
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-003: should include pageViews uniqueVisitors sessions in summary',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with known page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert known data: 5 page views, 3 unique visitors
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'visitor_1', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'visitor_1', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '50 minutes'),
          ('page_view', 'visitor_2', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '30 minutes'),
          ('page_view', 'visitor_2', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '20 minutes'),
          ('page_view', 'visitor_3', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Summary contains pageViews, uniqueVisitors, sessions with correct counts
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.summary.pageViews).toBe(5)
      expect(data.summary.uniqueVisitors).toBe(3)
      expect(data.summary.sessions).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-004: should respect granularity=hour in time series',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views across multiple hours
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...&granularity=hour
      const now = new Date()
      const from = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
      )

      // THEN: Time series has hourly data points
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(Array.isArray(data.timeSeries)).toBe(true)
      expect(data.timeSeries.length).toBeGreaterThanOrEqual(4)

      // Each point should have period, pageViews, uniqueVisitors, sessions
      for (const point of data.timeSeries) {
        expect(point).toHaveProperty('period')
        expect(point).toHaveProperty('pageViews')
        expect(point).toHaveProperty('uniqueVisitors')
        expect(point).toHaveProperty('sessions')
      }
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-005: should respect granularity=day in time series',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views across multiple days
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 days'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 days'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 day'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...&granularity=day
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
      )

      // THEN: Time series has daily data points
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(Array.isArray(data.timeSeries)).toBe(true)
      // With 7 days range and daily granularity, expect around 7-8 data points
      expect(data.timeSeries.length).toBeGreaterThanOrEqual(4)

      for (const point of data.timeSeries) {
        expect(point).toHaveProperty('period')
        expect(point).toHaveProperty('pageViews')
      }
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-006: should respect granularity=week in time series',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views across multiple weeks
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '21 days'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '14 days'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '7 days'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...&granularity=week
      const now = new Date()
      const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=week`
      )

      // THEN: Time series has weekly data points
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(Array.isArray(data.timeSeries)).toBe(true)
      // 30 days = ~4 weeks, so expect around 4-5 data points
      expect(data.timeSeries.length).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-007: should respect granularity=month in time series',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views across multiple months
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '90 days'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '60 days'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '30 days'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/overview?from=...&to=...&granularity=month
      const now = new Date()
      const from = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=month`
      )

      // THEN: Time series has monthly data points
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(Array.isArray(data.timeSeries)).toBe(true)
      // 120 days = ~4 months
      expect(data.timeSeries.length).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-008: should return 400 when from parameter is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics and authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/overview?to=...  (missing from)
      const to = new Date().toISOString()
      const response = await request.get(`/api/analytics/overview?to=${to}`)

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-009: should return 400 when to parameter is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics and authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/overview?from=...  (missing to)
      const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}`)

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-010: should return empty data for periods with no traffic',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics but no page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/overview?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Returns summary with all zeros and empty/zero timeSeries
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.summary.pageViews).toBe(0)
      expect(data.summary.uniqueVisitors).toBe(0)
      expect(data.summary.sessions).toBe(0)
      expect(Array.isArray(data.timeSeries)).toBe(true)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-012: should return 404 when authenticated user is not admin',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Application with analytics enabled and a non-admin authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/analytics/overview with non-admin session
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
      await expect404AccessDenied(response)
    }
  )

  test(
    'APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001: should bucket events into daily time series under SQLite engine',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application booted on SQLite with analytics enabled. The
      // overview endpoint's daily time-series bucketing (Postgres uses
      // `date_trunc('day', timestamp)`) must produce equivalent buckets on
      // SQLite via `date(timestamp/1000, 'unixepoch')`.
      await startServerWithSchema(
        {
          name: 'sqlite-overview',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          analytics: FULL_ANALYTICS,
        },
        { databaseEngine: 'sqlite' }
      )

      await createAuthenticatedAdmin({ email: 'sqlite-overview-admin@example.com' })

      // Seed events across THREE distinct UTC day buckets. Every timestamp is
      // derived from ONE captured instant, so the seeded rows and the expected
      // period strings can never disagree — not even if the run crosses
      // midnight between the INSERT and the query.
      //
      // Midnight-safe at EVERY UTC hour. A relative form (`strftime('%s','now','-2
      // days','+3 hours')`) is not: `+H hours` applied to a `now` that carries the
      // wall-clock time crosses UTC midnight whenever `hour(now) + H >= 24`, and
      // three intended days collapse into two.
      //   - `todayMs` IS the captured instant, so its UTC date is today's by
      //     construction and it is always < the query's `to`. Subtracting even one
      //     minute would cross midnight at 00:00-00:01 UTC, so nothing is
      //     subtracted.
      //   - The historical anchors sit at 12:00 UTC — 12 h of margin from
      //     either midnight. UTC has no DST, so `- 86_400_000` is exactly one
      //     calendar day and the three dates are always pairwise distinct.
      // Worked at three hours, with D = the UTC date of `seedNow`:
      //   00:30 UTC -> D 00:30 | D-1 12:00 | D-2 12:00   (3 distinct days)
      //   12:00 UTC -> D 12:00 | D-1 12:00 | D-2 12:00   (3 distinct days)
      //   23:59 UTC -> D 23:59 | D-1 12:00 | D-2 12:00   (3 distinct days)
      //
      // Visitor distribution: day -2: 2 views, 2 unique visitors (p, q) day -1: 2
      //   views, 1 unique visitor (r appears twice) day 0: 3 views, 2 unique
      //   visitors (s appears twice, t once) Totals: 7 views, 5 unique visitors
      const DAY_MS = 86_400_000
      const seedNow = Date.now()
      const seededAt = new Date(seedNow)
      const todayNoonUtc = Date.UTC(
        seededAt.getUTCFullYear(),
        seededAt.getUTCMonth(),
        seededAt.getUTCDate(),
        12
      )
      const dayBeforeMs = todayNoonUtc - 2 * DAY_MS
      const yesterdayMs = todayNoonUtc - DAY_MS
      const todayMs = seedNow
      const periodOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

      await executeQuery(
        `INSERT INTO system_analytics_events
           (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
         VALUES
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_p_sha256_64char_hex_ppppppppppppppppppppppppppppppppppp',
             'session_p_sha256_64char_hex_ppppppppppppppppppppppppppppppppppp',
             ?,
             json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"macOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_q_sha256_64char_hex_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
             'session_q_sha256_64char_hex_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
             ?,
             json('{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
             'session_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
             ?,
             json('{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
             'session_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
             ?,
             json('{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
             'session_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
             ?,
             json('{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
             'session_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
             ?,
             json('{"path":"/blog/post-1","title":"Post","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
             'visitor_t_sha256_64char_hex_ttttttttttttttttttttttttttttttttttt',
             'session_t_sha256_64char_hex_ttttttttttttttttttttttttttttttttttt',
             ?,
             json('{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'))`,
        [dayBeforeMs, dayBeforeMs, yesterdayMs, yesterdayMs, todayMs, todayMs, todayMs]
      )

      // WHEN: GET /api/analytics/overview over the last 7 days
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)

      // THEN: Returns 200 with the same summary + time-series shape as Postgres.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('summary')
      expect(data).toHaveProperty('timeSeries')

      // Summary totals: 7 page views, 5 distinct visitor_hashes (p, q, r, s, t)
      expect(data.summary.pageViews).toBe(7)
      expect(data.summary.uniqueVisitors).toBe(5)

      // Time series buckets: EXACTLY the three seeded UTC days, with the exact
      // per-day counts. Stronger than "3 non-zero rows" — a bucketing
      // expression that shifted a row into a neighbouring day would still
      // yield three non-zero rows, but not THESE three dates with THESE counts.
      const byPeriod = Object.fromEntries(
        data.timeSeries
          .filter((b: any) => Number(b.pageViews) > 0)
          .map((b: any) => [b.period, Number(b.pageViews)])
      )
      expect(byPeriod).toEqual({
        [periodOf(dayBeforeMs)]: 2,
        [periodOf(yesterdayMs)]: 2,
        [periodOf(todayMs)]: 3,
      })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ANALYTICS-OVERVIEW-013: granularity=day returns one point for EVERY day of the window — zeros where nothing happened — and still an empty series when the window holds no event',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an analytics-enabled app and a seven-day window — midnight UTC
      // six days ago up to now, so it spans exactly seven UTC days
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })
      await createAuthenticatedAdmin()
      const DAY = 24 * 60 * 60 * 1000
      const now = new Date()
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      const from = new Date(todayUtc - 6 * DAY).toISOString()
      const to = now.toISOString()
      const windowDays = Array.from({ length: 7 }, (_, i) =>
        new Date(todayUtc - (6 - i) * DAY).toISOString().slice(0, 10)
      )
      const overview = async () => {
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
        )
        expect(response.status()).toBe(200)
        return (await response.json()) as {
          timeSeries: ReadonlyArray<{ period: string; pageViews: number }>
        }
      }

      // WHEN: nothing has been recorded yet
      // THEN: the series is empty — a chart says "no data", not seven zeros
      expect((await overview()).timeSeries).toEqual([])

      // GIVEN: three page views, all at noon UTC three days ago — ONE day of
      // the seven
      const busyDay = windowDays[3]!
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, '${busyDay}T12:00:00Z'),
          ('page_view', 'hash_b', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, '${busyDay}T12:05:00Z'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, '${busyDay}T12:10:00Z')
      `)

      // WHEN: the same window is read again
      const { timeSeries } = await overview()

      // THEN: one point per day of the window, in order — the six quiet days
      // are zeros, so a line chart draws a spike and not a single dot
      expect(timeSeries.map((point) => new Date(point.period).toISOString().slice(0, 10))).toEqual(
        windowDays
      )
      expect(timeSeries.map((point) => point.pageViews)).toEqual([0, 0, 0, 3, 0, 0, 0])
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-014: under the default audience-only profile, an hourly series is refused with a 400 naming granularity, while day, week and month are answered',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app that declares analytics without a profile (so audience-only),
      // an admin, and four page views spread over the last three hours
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin()
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_d', '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
      `)
      const now = new Date()
      const from = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      // WHEN: the admin asks for an hourly series over the last six hours
      const hourly = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
      )

      // THEN: 400, with a field error on `granularity` — not a silent day series
      // the caller would take for hours
      expect(hourly.status()).toBe(400)
      const refusal = (await hourly.json()) as {
        code: string
        errors: ReadonlyArray<{ field: string; message: string }>
      }
      expect(refusal.code).toBe('VALIDATION_ERROR')
      const granularityError = refusal.errors.find((error) => error.field === 'granularity')
      expect(granularityError, 'the refusal does not name granularity').toBeDefined()
      expect(granularityError!.message).toMatch(/day/i)

      // AND: the same window is answered at day, week and month
      for (const granularity of ['day', 'week', 'month']) {
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=${granularity}`
        )
        expect(response.status(), `granularity=${granularity}`).toBe(200)
      }

      // AND: a report that sends no granularity at all keeps answering (day)
      const unspecified = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
      expect(unspecified.status()).toBe(200)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-015: under the default audience-only profile, every summary and series figure is rounded — a non-zero count below 10 reads 10, any other to the nearest 10, and zero stays zero',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an audience-only app and an admin
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin()

      // AND: yesterday noon UTC, 16 page views by 4 visitors; today 00:30 UTC,
      // 7 page views by 3 other visitors — 23 views by 7 visitors in all
      const DAY = 24 * 60 * 60 * 1000
      const now = new Date()
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      const yesterday = new Date(todayUtc - DAY).toISOString().slice(0, 10)
      const today = new Date(todayUtc).toISOString().slice(0, 10)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
        SELECT 'page_view', 'visitor_' || (g % 4), 'session_' || (g % 4),
               '{"path":"/pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
               '${yesterday}T12:00:00Z'::timestamptz + (g || ' seconds')::interval
        FROM generate_series(1, 16) AS g
      `)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
        SELECT 'page_view', 'visitor_late_' || (g % 3), 'session_late_' || (g % 3),
               '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb,
               '${today}T00:30:00Z'::timestamptz + (g || ' seconds')::interval
        FROM generate_series(1, 7) AS g
      `)

      // WHEN: the admin reads the overview over three whole UTC days, by day —
      // the window closes at the end of today, so today's rows are inside it
      // whatever the hour the test runs
      const from = new Date(todayUtc - 2 * DAY).toISOString()
      const to = new Date(todayUtc + DAY - 1000).toISOString()
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
      )

      // THEN: the summary is rounded — 23 views read 20, 7 visitors read 10
      expect(response.status()).toBe(200)
      const data = (await response.json()) as {
        summary: { pageViews: number; uniqueVisitors: number; sessions: number }
        timeSeries: ReadonlyArray<{
          period: string
          pageViews: number
          uniqueVisitors: number
          sessions: number
        }>
      }
      expect(data.summary).toEqual({ pageViews: 20, uniqueVisitors: 10, sessions: 10 })

      // AND: each day of the series is rounded on its own — the quiet first day
      // stays 0, 16 views read 20, 7 read 10, and 4 or 3 visitors read 10
      expect(
        data.timeSeries.map((point) => ({
          day: new Date(point.period).toISOString().slice(0, 10),
          pageViews: point.pageViews,
          uniqueVisitors: point.uniqueVisitors,
          sessions: point.sessions,
        }))
      ).toEqual([
        {
          day: new Date(todayUtc - 2 * DAY).toISOString().slice(0, 10),
          pageViews: 0,
          uniqueVisitors: 0,
          sessions: 0,
        },
        { day: yesterday, pageViews: 20, uniqueVisitors: 10, sessions: 10 },
        { day: today, pageViews: 10, uniqueVisitors: 10, sessions: 10 },
      ])

      // AND: no figure anywhere in the answer is off the tens
      const figures = [
        ...Object.values(data.summary),
        ...data.timeSeries.flatMap((point) => [
          point.pageViews,
          point.uniqueVisitors,
          point.sessions,
        ]),
      ]
      expect(figures.filter((figure) => figure % 10 !== 0)).toEqual([])
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-016: under the full profile, the overview keeps answering exact figures and an hourly series',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app whose operator chose `profile: full`, an admin, and 23 page
      // views by 7 visitors over the last two hours
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { profile: 'full' },
      })
      await createAuthenticatedAdmin()
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
        SELECT 'page_view', 'visitor_' || (g % 7), 'session_' || (g % 7),
               '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
               NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
        FROM generate_series(1, 23) AS g
      `)
      const now = new Date()
      const from = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      // WHEN: the admin reads the overview by hour
      const response = await request.get(
        `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
      )

      // THEN: the hourly series is answered and the figures are the stored ones
      expect(response.status()).toBe(200)
      const data = (await response.json()) as {
        summary: { pageViews: number; uniqueVisitors: number }
        timeSeries: ReadonlyArray<{ pageViews: number }>
      }
      expect(data.summary.pageViews).toBe(23)
      expect(data.summary.uniqueVisitors).toBe(7)
      expect(data.timeSeries.reduce((sum, point) => sum + point.pageViews, 0)).toBe(23)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-017: a range whose to is a date counts that whole day, in UTC as from is read, while a to with a time still ends at that time',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two page views two days ago (morning and evening, UTC) and one yesterday
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })
      await createAuthenticatedAdmin()
      const twoDaysAgo = dayAgo(2)
      const yesterday = dayAgo(1)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home"}'::jsonb, '${twoDaysAgo}T09:15:00Z'),
          ('page_view', 'hash_b', '{"path":"/menu","title":"Menu"}'::jsonb, '${twoDaysAgo}T21:40:00Z'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home"}'::jsonb, '${yesterday}T08:00:00Z')
      `)
      const pageViews = async (query: string) => {
        const response = await request.get(`/api/analytics/overview?${query}`)
        expect(response.status()).toBe(200)
        return ((await response.json()) as { summary: { pageViews: number } }).summary.pageViews
      }

      // WHEN: that day alone is asked for
      // THEN: it counts both of its views
      expect(await pageViews(`from=${twoDaysAgo}&to=${twoDaysAgo}`)).toBe(2)

      // AND: a range ending yesterday counts yesterday too
      expect(await pageViews(`from=${twoDaysAgo}&to=${yesterday}`)).toBe(3)

      // AND (control): a to with a time ends at that time
      expect(await pageViews(`from=${twoDaysAgo}&to=${twoDaysAgo}T12:00:00Z`)).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-OVERVIEW-REGRESSION: analytics overview query works end-to-end',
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

      await test.step('API-ANALYTICS-OVERVIEW-002: Return 401 when not authenticated', async () => {
        const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(response.status()).toBe(401)
      })

      // Authenticate
      await createAuthenticatedAdmin()

      await test.step('API-ANALYTICS-OVERVIEW-010: Return empty data for no traffic', async () => {
        const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.summary.pageViews).toBe(0)
        expect(data.summary.uniqueVisitors).toBe(0)
        expect(data.summary.sessions).toBe(0)
      })

      // Insert page view data. `to` was snapshotted at the top of this regression
      // test; by now the intervening auth + request steps have advanced wall-clock
      // time past it. Anchor every row with an explicit past INTERVAL so all four
      // fall inside [from, to] regardless of how long those steps took — a bare
      // NOW() row would land after `to` and be dropped from the count.
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 days'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 day'),
          ('page_view', 'hash_a', '{"path":"/contact","title":"Contact","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '1 minute'),
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 minute')
      `)

      await test.step('API-ANALYTICS-OVERVIEW-001: Return 200 with summary and time series', async () => {
        const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.summary.pageViews).toBe(4)
        expect(data.summary.uniqueVisitors).toBe(3)
        expect(data).toHaveProperty('timeSeries')
        expect(Array.isArray(data.timeSeries)).toBe(true)
      })

      await test.step('API-ANALYTICS-OVERVIEW-005: Granularity=day in time series', async () => {
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
        )
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.timeSeries.length).toBeGreaterThanOrEqual(3)

        for (const point of data.timeSeries) {
          expect(point).toHaveProperty('period')
          expect(point).toHaveProperty('pageViews')
        }
      })

      await test.step('API-ANALYTICS-OVERVIEW-008: Return 400 when from is missing', async () => {
        const response = await request.get(`/api/analytics/overview?to=${to}`)
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-OVERVIEW-003: Summary includes pageViews, uniqueVisitors, sessions', async () => {
        const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.summary).toHaveProperty('pageViews')
        expect(data.summary).toHaveProperty('uniqueVisitors')
        expect(data.summary).toHaveProperty('sessions')
        expect(data.summary.uniqueVisitors).toBeGreaterThanOrEqual(2)
      })

      await test.step('API-ANALYTICS-OVERVIEW-004: Granularity=hour in time series', async () => {
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
        )
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data.timeSeries)).toBe(true)

        for (const point of data.timeSeries) {
          expect(point).toHaveProperty('period')
          expect(point).toHaveProperty('pageViews')
          expect(point).toHaveProperty('uniqueVisitors')
          expect(point).toHaveProperty('sessions')
        }
      })

      await test.step('API-ANALYTICS-OVERVIEW-006: Granularity=week in time series', async () => {
        const weekFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
        const response = await request.get(
          `/api/analytics/overview?from=${weekFrom}&to=${to}&granularity=week`
        )
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data.timeSeries)).toBe(true)
      })

      await test.step('API-ANALYTICS-OVERVIEW-007: Granularity=month in time series', async () => {
        const monthFrom = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000).toISOString()
        const response = await request.get(
          `/api/analytics/overview?from=${monthFrom}&to=${to}&granularity=month`
        )
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data.timeSeries)).toBe(true)
      })

      await test.step('API-ANALYTICS-OVERVIEW-009: Return 400 when to is missing', async () => {
        const response = await request.get(`/api/analytics/overview?from=${from}`)
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-OVERVIEW-012: an administrator is answered 200', async () => {
        // Note: In regression flow, we are authenticated as admin (gets 200). The
        // @spec test creates a separate member user, who is answered 404.
        const response = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)
      })

      await test.step('APP-ANALYTICS-OVERVIEW-TIMESERIES-SQLITE-001: SQLite buckets events into daily rows', async () => {
        // Own boot for the SQLite lane. Events land in THREE distinct UTC day
        // buckets, so a bucketing expression that collapsed everything into one
        // row (or spread each event into its own) would be caught.
        await startServerWithSchema(
          {
            name: 'sqlite-overview-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-overview-admin@example.com' })

        // Seed events across THREE distinct UTC day buckets. Every timestamp is
        // derived from ONE captured instant, so the seeded rows and the expected
        // period strings can never disagree — not even if the run crosses
        // midnight between the INSERT and the query.
        //
        // Midnight-safe at EVERY UTC hour. A relative form (`strftime('%s','now','-2
        // days','+3 hours')`) is not: `+H hours` applied to a `now` that carries the
        // wall-clock time crosses UTC midnight whenever `hour(now) + H >= 24`, and
        // three intended days collapse into two.
        //   - `todayMs` IS the captured instant, so its UTC date is today's by
        //     construction and it is always < the query's `to`. Subtracting even one
        //     minute would cross midnight at 00:00-00:01 UTC, so nothing is
        //     subtracted.
        //   - The historical anchors sit at 12:00 UTC — 12 h of margin from
        //     either midnight. UTC has no DST, so `- 86_400_000` is exactly one
        //     calendar day and the three dates are always pairwise distinct.
        // Worked at three hours, with D = the UTC date of `seedNow`:
        //   00:30 UTC -> D 00:30 | D-1 12:00 | D-2 12:00   (3 distinct days)
        //   12:00 UTC -> D 12:00 | D-1 12:00 | D-2 12:00   (3 distinct days)
        //   23:59 UTC -> D 23:59 | D-1 12:00 | D-2 12:00   (3 distinct days)
        //
        // Visitor distribution: day -2: 2 views (p, q) | day -1: 1 view (r) |
        // day 0: 2 views (s, t). Totals: 5 views, 5 unique visitors.
        const DAY_MS = 86_400_000
        const seedNow = Date.now()
        const seededAt = new Date(seedNow)
        const todayNoonUtc = Date.UTC(
          seededAt.getUTCFullYear(),
          seededAt.getUTCMonth(),
          seededAt.getUTCDate(),
          12
        )
        const dayBeforeMs = todayNoonUtc - 2 * DAY_MS
        const yesterdayMs = todayNoonUtc - DAY_MS
        const todayMs = seedNow
        const periodOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

        await executeQuery(
          `INSERT INTO system_analytics_events
               (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
             VALUES
               (lower(hex(randomblob(16))), 'default', 'page_view',
                 'visitor_p_sha256_64char_hex_ppppppppppppppppppppppppppppppppppp',
                 'session_p_sha256_64char_hex_ppppppppppppppppppppppppppppppppppp',
                 ?,
                 json('{"path":"/"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                 'visitor_q_sha256_64char_hex_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
                 'session_q_sha256_64char_hex_qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
                 ?,
                 json('{"path":"/pricing"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                 'visitor_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
                 'session_r_sha256_64char_hex_rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
                 ?,
                 json('{"path":"/"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                 'visitor_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
                 'session_s_sha256_64char_hex_sssssssssssssssssssssssssssssssssss',
                 ?,
                 json('{"path":"/docs"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                 'visitor_t_sha256_64char_hex_ttttttttttttttttttttttttttttttttttt',
                 'session_t_sha256_64char_hex_ttttttttttttttttttttttttttttttttttt',
                 ?,
                 json('{"path":"/blog"}'))`,
          [dayBeforeMs, dayBeforeMs, yesterdayMs, todayMs, todayMs]
        )

        const sqliteNow = new Date()
        const sqliteFrom = new Date(sqliteNow.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const response = await request.get(
          `/api/analytics/overview?from=${sqliteFrom}&to=${sqliteNow.toISOString()}`
        )

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.summary.pageViews).toBe(5)
        expect(data.summary.uniqueVisitors).toBe(5)
        // EXACTLY the three seeded UTC days, with the exact per-day counts.
        const byPeriod = Object.fromEntries(
          data.timeSeries
            .filter((b: { period: string; pageViews: number }) => Number(b.pageViews) > 0)
            .map((b: { period: string; pageViews: number }) => [b.period, Number(b.pageViews)])
        )
        expect(byPeriod).toEqual({
          [periodOf(dayBeforeMs)]: 2,
          [periodOf(yesterdayMs)]: 1,
          [periodOf(todayMs)]: 2,
        })
      })

      await test.step('API-ANALYTICS-OVERVIEW-013: granularity=day returns one point for EVERY day of the window — zeros where nothing happened — and still an empty series when the window holds no event', async () => {
        // GIVEN: an analytics-enabled app and a seven-day window — midnight UTC
        // six days ago up to now, so it spans exactly seven UTC days
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const DAY = 24 * 60 * 60 * 1000
        const now = new Date()
        const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        const from = new Date(todayUtc - 6 * DAY).toISOString()
        const to = now.toISOString()
        const windowDays = Array.from({ length: 7 }, (_, i) =>
          new Date(todayUtc - (6 - i) * DAY).toISOString().slice(0, 10)
        )
        const overview = async () => {
          const response = await request.get(
            `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
          )
          expect(response.status()).toBe(200)
          return (await response.json()) as {
            timeSeries: ReadonlyArray<{ period: string; pageViews: number }>
          }
        }

        // WHEN: nothing has been recorded yet
        // THEN: the series is empty — a chart says "no data", not seven zeros
        expect((await overview()).timeSeries).toEqual([])

        // GIVEN: three page views, all at noon UTC three days ago — ONE day of
        // the seven
        const busyDay = windowDays[3]!
        await executeQuery(`
            INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
            VALUES
              ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, '${busyDay}T12:00:00Z'),
              ('page_view', 'hash_b', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, '${busyDay}T12:05:00Z'),
              ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, '${busyDay}T12:10:00Z')
          `)

        // WHEN: the same window is read again
        const { timeSeries } = await overview()

        // THEN: one point per day of the window, in order — the six quiet days
        // are zeros, so a line chart draws a spike and not a single dot
        expect(
          timeSeries.map((point) => new Date(point.period).toISOString().slice(0, 10))
        ).toEqual(windowDays)
        expect(timeSeries.map((point) => point.pageViews)).toEqual([0, 0, 0, 3, 0, 0, 0])
      })

      await test.step('API-ANALYTICS-OVERVIEW-016: under the full profile, the overview keeps answering exact figures and an hourly series', async () => {
        // GIVEN: an app whose operator chose `profile: full`, an admin, and 23 page
        // views by 7 visitors over the last two hours
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: { profile: 'full' },
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
          SELECT 'page_view', 'visitor_' || (g % 7), 'session_' || (g % 7),
                 '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, 23) AS g
        `)
        const now = new Date()
        const from = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()

        // WHEN: the admin reads the overview by hour
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
        )

        // THEN: the hourly series is answered and the figures are the stored ones
        expect(response.status()).toBe(200)
        const data = (await response.json()) as {
          summary: { pageViews: number; uniqueVisitors: number }
          timeSeries: ReadonlyArray<{ pageViews: number }>
        }
        expect(data.summary.pageViews).toBe(23)
        expect(data.summary.uniqueVisitors).toBe(7)
        expect(data.timeSeries.reduce((sum, point) => sum + point.pageViews, 0)).toBe(23)
      })

      await test.step('API-ANALYTICS-OVERVIEW-017: a date to counts that whole UTC day, a to with a time ends at that time', async () => {
        // GIVEN: two page views two days ago (morning and evening, UTC) and one yesterday
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const twoDaysAgo = dayAgo(2)
        const yesterday = dayAgo(1)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', 'hash_a', '{"path":"/","title":"Home"}'::jsonb, '${twoDaysAgo}T09:15:00Z'),
            ('page_view', 'hash_b', '{"path":"/menu","title":"Menu"}'::jsonb, '${twoDaysAgo}T21:40:00Z'),
            ('page_view', 'hash_c', '{"path":"/","title":"Home"}'::jsonb, '${yesterday}T08:00:00Z')
        `)
        const pageViews = async (query: string) => {
          const response = await request.get(`/api/analytics/overview?${query}`)
          expect(response.status()).toBe(200)
          return ((await response.json()) as { summary: { pageViews: number } }).summary.pageViews
        }

        // THEN: that day alone counts both of its views, a range ending yesterday counts
        // yesterday too, and a to with a time ends at that time
        expect(await pageViews(`from=${twoDaysAgo}&to=${twoDaysAgo}`)).toBe(2)
        expect(await pageViews(`from=${twoDaysAgo}&to=${yesterday}`)).toBe(3)
        expect(await pageViews(`from=${twoDaysAgo}&to=${twoDaysAgo}T12:00:00Z`)).toBe(1)
      })

      await test.step('API-ANALYTICS-OVERVIEW-015: under the default audience-only profile, every summary and series figure is rounded — a non-zero count below 10 reads 10, any other to the nearest 10, and zero stays zero', async () => {
        // GIVEN: an audience-only app and an admin
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()

        // AND: yesterday noon UTC, 16 page views by 4 visitors; today 00:30 UTC,
        // 7 page views by 3 other visitors — 23 views by 7 visitors in all
        const DAY = 24 * 60 * 60 * 1000
        const now = new Date()
        const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        const yesterday = new Date(todayUtc - DAY).toISOString().slice(0, 10)
        const today = new Date(todayUtc).toISOString().slice(0, 10)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
          SELECT 'page_view', 'visitor_' || (g % 4), 'session_' || (g % 4),
                 '{"path":"/pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb,
                 '${yesterday}T12:00:00Z'::timestamptz + (g || ' seconds')::interval
          FROM generate_series(1, 16) AS g
        `)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, session_hash, properties, timestamp)
          SELECT 'page_view', 'visitor_late_' || (g % 3), 'session_late_' || (g % 3),
                 '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb,
                 '${today}T00:30:00Z'::timestamptz + (g || ' seconds')::interval
          FROM generate_series(1, 7) AS g
        `)

        // WHEN: the admin reads the overview over three whole UTC days, by day —
        // the window closes at the end of today, so today's rows are inside it
        // whatever the hour the test runs
        const from = new Date(todayUtc - 2 * DAY).toISOString()
        const to = new Date(todayUtc + DAY - 1000).toISOString()
        const response = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=day`
        )

        // THEN: the summary is rounded — 23 views read 20, 7 visitors read 10
        expect(response.status()).toBe(200)
        const data = (await response.json()) as {
          summary: { pageViews: number; uniqueVisitors: number; sessions: number }
          timeSeries: ReadonlyArray<{
            period: string
            pageViews: number
            uniqueVisitors: number
            sessions: number
          }>
        }
        expect(data.summary).toEqual({ pageViews: 20, uniqueVisitors: 10, sessions: 10 })

        // AND: each day of the series is rounded on its own — the quiet first day
        // stays 0, 16 views read 20, 7 read 10, and 4 or 3 visitors read 10
        expect(
          data.timeSeries.map((point) => ({
            day: new Date(point.period).toISOString().slice(0, 10),
            pageViews: point.pageViews,
            uniqueVisitors: point.uniqueVisitors,
            sessions: point.sessions,
          }))
        ).toEqual([
          {
            day: new Date(todayUtc - 2 * DAY).toISOString().slice(0, 10),
            pageViews: 0,
            uniqueVisitors: 0,
            sessions: 0,
          },
          { day: yesterday, pageViews: 20, uniqueVisitors: 10, sessions: 10 },
          { day: today, pageViews: 10, uniqueVisitors: 10, sessions: 10 },
        ])

        // AND: no figure anywhere in the answer is off the tens
        const figures = [
          ...Object.values(data.summary),
          ...data.timeSeries.flatMap((point) => [
            point.pageViews,
            point.uniqueVisitors,
            point.sessions,
          ]),
        ]
        expect(figures.filter((figure) => figure % 10 !== 0)).toEqual([])
      })

      await test.step('API-ANALYTICS-OVERVIEW-014: under the default audience-only profile, an hourly series is refused with a 400 naming granularity, while day, week and month are answered', async () => {
        // GIVEN: an app that declares analytics without a profile (so audience-only),
        // an admin, and four page views spread over the last three hours
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', 'hash_a', '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
            ('page_view', 'hash_b', '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
            ('page_view', 'hash_c', '{"path":"/","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
            ('page_view', 'hash_d', '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW())
        `)
        const now = new Date()
        const from = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()

        // WHEN: the admin asks for an hourly series over the last six hours
        const hourly = await request.get(
          `/api/analytics/overview?from=${from}&to=${to}&granularity=hour`
        )

        // THEN: 400, with a field error on `granularity` — not a silent day series
        // the caller would take for hours
        expect(hourly.status()).toBe(400)
        const refusal = (await hourly.json()) as {
          code: string
          errors: ReadonlyArray<{ field: string; message: string }>
        }
        expect(refusal.code).toBe('VALIDATION_ERROR')
        const granularityError = refusal.errors.find((error) => error.field === 'granularity')
        expect(granularityError, 'the refusal does not name granularity').toBeDefined()
        expect(granularityError!.message).toMatch(/day/i)

        // AND: the same window is answered at day, week and month
        for (const granularity of ['day', 'week', 'month']) {
          const response = await request.get(
            `/api/analytics/overview?from=${from}&to=${to}&granularity=${granularity}`
          )
          expect(response.status(), `granularity=${granularity}`).toBe(200)
        }

        // AND: a report that sends no granularity at all keeps answering (day)
        const unspecified = await request.get(`/api/analytics/overview?from=${from}&to=${to}`)
        expect(unspecified.status()).toBe(200)
      })
    }
  )
})
