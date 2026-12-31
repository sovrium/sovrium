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
 * E2E Tests for Analytics Traffic Sources Query
 *
 * Source: specs/api/analytics/sources.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (11 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-ANALYTICS-PAGE-ANALYTICS-005: Analytics Traffic Sources - Referrers & Campaigns', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-SOURCES-001: should return top referrer domains',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics enabled and referrer data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page views with referrer data: google.com has 3, twitter.com has 2, github.com has 1
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://www.google.com/search?q=test","referrerDomain":"google.com"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS","referrerUrl":"https://www.google.com/search?q=sovrium","referrerDomain":"google.com"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Firefox","osName":"macOS","referrerUrl":"https://www.google.com/","referrerDomain":"google.com"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_a', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://twitter.com/sovrium","referrerDomain":"twitter.com"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://t.co/abc123","referrerDomain":"twitter.com"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_e', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/sovrium","referrerDomain":"github.com"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/referrers?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Returns 200 with referrer domains ranked by pageViews
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('referrers')
      expect(data).toHaveProperty('total')
      expect(data.referrers).toHaveLength(3)
      expect(data.referrers[0].domain).toBe('google.com')
      expect(data.referrers[0].pageViews).toBe(3)
      expect(data.referrers[1].domain).toBe('twitter.com')
      expect(data.referrers[1].pageViews).toBe(2)
      expect(data.referrers[2].domain).toBe('github.com')
      expect(data.referrers[2].pageViews).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-002: should return 401 when not authenticated for referrers',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      // WHEN: GET /api/analytics/referrers without authentication
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-003: should include null domain for direct traffic',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views having no referrer (direct traffic)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page views: some with referrer, some without (direct traffic)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_c', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://google.com/search?q=test","referrerDomain":"google.com"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/referrers?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Referrers array includes an entry with domain: null for direct traffic
      expect(response.status()).toBe(200)

      const data = await response.json()
      const directEntry = data.referrers.find((r: any) => r.domain === null)
      expect(directEntry).toBeDefined()
      expect(directEntry.pageViews).toBe(2)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-004: should sort referrers by pageViews descending',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views from multiple referrers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert varied referrer counts: github=5, google=3, reddit=1
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'h1', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/a","referrerDomain":"github.com"}'::jsonb, NOW()),
          ('page_view', 'h2', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/b","referrerDomain":"github.com"}'::jsonb, NOW()),
          ('page_view', 'h3', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/c","referrerDomain":"github.com"}'::jsonb, NOW()),
          ('page_view', 'h4', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/d","referrerDomain":"github.com"}'::jsonb, NOW()),
          ('page_view', 'h5', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/e","referrerDomain":"github.com"}'::jsonb, NOW()),
          ('page_view', 'h1', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://google.com/","referrerDomain":"google.com"}'::jsonb, NOW()),
          ('page_view', 'h2', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://google.com/","referrerDomain":"google.com"}'::jsonb, NOW()),
          ('page_view', 'h3', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://google.com/","referrerDomain":"google.com"}'::jsonb, NOW()),
          ('page_view', 'h1', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://reddit.com/r/test","referrerDomain":"reddit.com"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/referrers?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Referrers are sorted with highest pageViews first
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.referrers).toHaveLength(3)
      expect(data.referrers[0].pageViews).toBeGreaterThanOrEqual(data.referrers[1].pageViews)
      expect(data.referrers[1].pageViews).toBeGreaterThanOrEqual(data.referrers[2].pageViews)
      expect(data.referrers[0].domain).toBe('github.com')
      expect(data.referrers[2].domain).toBe('reddit.com')
    }
  )

  test(
    'API-ANALYTICS-SOURCES-005: should return UTM campaign breakdown',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views having UTM parameters
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page views with UTM data
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS","utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_a', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"twitter","utmMedium":"social","utmCampaign":"launch"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_d', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS","utmSource":"newsletter","utmMedium":"email","utmCampaign":"weekly-digest"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/campaigns?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: Returns 200 with campaign data including source, medium, campaign
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('campaigns')
      expect(data).toHaveProperty('total')
      expect(data.campaigns).toHaveLength(3)

      // Spring sale should be first (3 page views)
      const springSale = data.campaigns.find((c: any) => c.campaign === 'spring-sale')
      expect(springSale).toBeDefined()
      expect(springSale.source).toBe('google')
      expect(springSale.medium).toBe('cpc')
      expect(springSale.pageViews).toBe(3)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-006: should return 401 when not authenticated for campaigns',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      // WHEN: GET /api/analytics/campaigns without authentication
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-007: should include source medium campaign fields in campaigns',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with UTM-tagged page views
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"facebook","utmMedium":"social","utmCampaign":"product-launch"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_b', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS","utmSource":"facebook","utmMedium":"social","utmCampaign":"product-launch"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_c', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Firefox","osName":"macOS","utmSource":"facebook","utmMedium":"social","utmCampaign":"product-launch"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/campaigns?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: Each campaign includes source, medium, campaign, pageViews, uniqueVisitors
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.campaigns.length).toBeGreaterThanOrEqual(1)

      const campaign = data.campaigns[0]
      expect(campaign).toHaveProperty('source')
      expect(campaign).toHaveProperty('medium')
      expect(campaign).toHaveProperty('campaign')
      expect(campaign).toHaveProperty('pageViews')
      expect(campaign).toHaveProperty('uniqueVisitors')

      expect(campaign.source).toBe('facebook')
      expect(campaign.medium).toBe('social')
      expect(campaign.campaign).toBe('product-launch')
      expect(campaign.pageViews).toBe(3)
      expect(campaign.uniqueVisitors).toBe(3)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-008: should return 400 when from parameter is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics and authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/referrers?to=...  (missing from)
      const to = new Date().toISOString()
      const response = await request.get(`/api/analytics/referrers?to=${to}`)

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-009: should return empty array when no referrer data exists',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics but no page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/referrers?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Returns empty referrers array with total 0
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.referrers).toHaveLength(0)
      expect(data.total).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-011: should return 404 when authenticated user is not admin for referrers and campaigns',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Application with analytics enabled and a non-admin authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      // WHEN: GET /api/analytics/referrers with non-admin session
      const referrersResponse = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(referrersResponse.status()).toBe(404)
      await expect404AccessDenied(referrersResponse)

      // WHEN: GET /api/analytics/campaigns with non-admin session
      const campaignsResponse = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(campaignsResponse.status()).toBe(404)
      await expect404AccessDenied(campaignsResponse)
    }
  )

  test(
    'APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001: should rank referrer domains and UTM campaigns under SQLite engine',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: SQLite-engine analytics with seeded referrer + UTM data.
      // Both `/api/analytics/referrers` (group-by referrerDomain) and
      // `/api/analytics/campaigns` (group-by utm_source/medium/campaign)
      // share the same json_extract aggregation path and must produce the
      // same ranking shape as Postgres.
      await startServerWithSchema(
        {
          name: 'sqlite-traffic-sources',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          analytics: FULL_ANALYTICS,
        },
        { databaseEngine: 'sqlite' }
      )

      await createAuthenticatedAdmin({ email: 'sqlite-sources-admin@example.com' })

      // Seed: 3 google.com referrers, 2 twitter.com, 1 github.com — plus
      // 3 events on UTM campaign "summer-launch" from source=newsletter and
      // 1 event on UTM campaign "blog-post" from source=twitter.
      await executeQuery(
        `INSERT INTO system_analytics_events
           (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
         VALUES
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_g_sha256_64char_hex_ggggggggggggggggggggggggggggggggggg',
            'session_g_sha256_64char_hex_ggggggggggggggggggggggggggggggggggg',
            CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"macOS","referrerUrl":"https://www.google.com/search?q=sovrium","referrerDomain":"google.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_h_sha256_64char_hex_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh',
            'session_h_sha256_64char_hex_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS","referrerUrl":"https://www.google.com/","referrerDomain":"google.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_i_sha256_64char_hex_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
            'session_i_sha256_64char_hex_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Firefox","osName":"Linux","referrerUrl":"https://www.google.com/search?q=sovrium+platform","referrerDomain":"google.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_j_sha256_64char_hex_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj',
            'session_j_sha256_64char_hex_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://twitter.com/sovrium","referrerDomain":"twitter.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_k_sha256_64char_hex_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
            'session_k_sha256_64char_hex_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://t.co/abc123","referrerDomain":"twitter.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_l_sha256_64char_hex_lllllllllllllllllllllllllllllllllll',
            'session_l_sha256_64char_hex_lllllllllllllllllllllllllllllllllll',
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
            json('{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://github.com/sovrium","referrerDomain":"github.com"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_m_sha256_64char_hex_mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm',
            'session_m_sha256_64char_hex_mmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmmm',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/landing","title":"Landing","deviceType":"desktop","browserName":"Chrome","osName":"macOS","utmSource":"newsletter","utmMedium":"email","utmCampaign":"summer-launch"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_n_sha256_64char_hex_nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn',
            'session_n_sha256_64char_hex_nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/landing","title":"Landing","deviceType":"mobile","browserName":"Safari","osName":"iOS","utmSource":"newsletter","utmMedium":"email","utmCampaign":"summer-launch"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_o_sha256_64char_hex_ooooooooooooooooooooooooooooooooooo',
            'session_o_sha256_64char_hex_ooooooooooooooooooooooooooooooooooo',
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
            json('{"path":"/landing","title":"Landing","deviceType":"desktop","browserName":"Firefox","osName":"Linux","utmSource":"newsletter","utmMedium":"email","utmCampaign":"summer-launch"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_u_sha256_64char_hex_uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
            'session_u_sha256_64char_hex_uuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu',
            CAST(strftime('%s','now','-15 minutes') AS INTEGER) * 1000,
            json('{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"twitter","utmMedium":"social","utmCampaign":"blog-post"}'))`
      )

      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      // WHEN: GET /api/analytics/referrers
      const referrersResponse = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: Returns 200 with referrers ranked DESC by pageViews (google=3, twitter=2, github=1)
      expect(referrersResponse.status()).toBe(200)
      const referrersData = await referrersResponse.json()
      expect(referrersData.referrers).toHaveLength(3)
      expect(referrersData.referrers[0].domain).toBe('google.com')
      expect(referrersData.referrers[0].pageViews).toBe(3)
      expect(referrersData.referrers[1].domain).toBe('twitter.com')
      expect(referrersData.referrers[1].pageViews).toBe(2)
      expect(referrersData.referrers[2].domain).toBe('github.com')
      expect(referrersData.referrers[2].pageViews).toBe(1)

      // WHEN: GET /api/analytics/campaigns
      const campaignsResponse = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: Returns 200 with campaigns aggregated by (source, medium, campaign)
      expect(campaignsResponse.status()).toBe(200)
      const campaignsData = await campaignsResponse.json()
      expect(campaignsData.campaigns).toHaveLength(2)
      const summerLaunch = campaignsData.campaigns.find((c: any) => c.campaign === 'summer-launch')
      expect(summerLaunch).toBeDefined()
      expect(summerLaunch.source).toBe('newsletter')
      expect(summerLaunch.medium).toBe('email')
      expect(summerLaunch.pageViews).toBe(3)
      const blogPost = campaignsData.campaigns.find((c: any) => c.campaign === 'blog-post')
      expect(blogPost).toBeDefined()
      expect(blogPost.source).toBe('twitter')
      expect(blogPost.pageViews).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-SOURCES-012: under the default audience-only profile, referrer and campaign figures are rounded while the number of entries listed stays exact',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an audience-only app and an admin
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin()

      // AND: in the last two hours, 34 page views by 12 visitors from
      // google.com, 3 by 3 visitors from github.com, and 5 direct views by 2
      // visitors
      const seed = async (views: number, visitors: number, extra: string, tag: string) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', '${tag}-visitor-' || (g % ${visitors}),
                 '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"${extra}}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)
      await seed(34, 12, ',"referrerDomain":"google.com"', 'google')
      await seed(3, 3, ',"referrerDomain":"github.com"', 'github')
      await seed(5, 2, '', 'direct')

      // AND: rows written while the app ran `full` still carry campaign tags
      // until the next start: 26 views by 9 visitors tagged spring-sale, 1
      // view tagged weekly-digest
      await seed(
        26,
        9,
        ',"utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"',
        'spring'
      )
      await seed(
        1,
        1,
        ',"utmSource":"newsletter","utmMedium":"email","utmCampaign":"weekly-digest"',
        'digest'
      )

      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      // WHEN: the admin reads the referrers
      const referrersResponse = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)

      // THEN: each referrer's figures are rounded — 34 reads 30, 12 reads 10, a
      // count under 10 reads 10, and the direct row is rounded too
      expect(referrersResponse.status()).toBe(200)
      const referrers = (await referrersResponse.json()) as {
        referrers: ReadonlyArray<{
          domain: string | null
          pageViews: number
          uniqueVisitors: number
        }>
        total: number
      }
      const byDomain = new Map(referrers.referrers.map((entry) => [entry.domain, entry]))
      expect(byDomain.get('google.com')).toMatchObject({ pageViews: 30, uniqueVisitors: 10 })
      expect(byDomain.get('github.com')).toMatchObject({ pageViews: 10, uniqueVisitors: 10 })
      for (const entry of referrers.referrers) {
        expect(entry.pageViews % 10, `${entry.domain} views are off the tens`).toBe(0)
        expect(entry.uniqueVisitors % 10, `${entry.domain} visitors are off the tens`).toBe(0)
      }
      // AND: the number of referrer entries counts rows of the report, so it
      // is exact
      expect(referrers.total).toBe(referrers.referrers.length)

      // WHEN: the admin reads the campaigns
      const campaignsResponse = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)

      // THEN: 26 views read 30, 9 visitors read 10, and the single tagged view
      // reads 10
      expect(campaignsResponse.status()).toBe(200)
      const campaigns = (await campaignsResponse.json()) as {
        campaigns: ReadonlyArray<{
          campaign: string | null
          pageViews: number
          uniqueVisitors: number
        }>
      }
      const byCampaign = new Map(campaigns.campaigns.map((entry) => [entry.campaign, entry]))
      expect(byCampaign.get('spring-sale')).toMatchObject({ pageViews: 30, uniqueVisitors: 10 })
      expect(byCampaign.get('weekly-digest')).toMatchObject({ pageViews: 10, uniqueVisitors: 10 })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ANALYTICS-SOURCES-REGRESSION: traffic sources query works end-to-end',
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

      await test.step('API-ANALYTICS-SOURCES-002: Return 401 when not authenticated for referrers', async () => {
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(401)
      })

      await test.step('API-ANALYTICS-SOURCES-006: Return 401 when not authenticated for campaigns', async () => {
        const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)
        expect(response.status()).toBe(401)
      })

      await createAuthenticatedAdmin()

      await test.step('API-ANALYTICS-SOURCES-009: Return empty when no referrer data', async () => {
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.referrers).toHaveLength(0)
        expect(data.total).toBe(0)
      })

      // Insert referrer and campaign data. `to` was snapshotted at the top of this
      // regression test; the intervening auth + request steps have since advanced
      // wall-clock past it. Anchor every row with an explicit past INTERVAL so all
      // fall inside [from, to] — a bare NOW() row would land after `to` and be
      // dropped from the referrers/campaigns query window.
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://google.com/","referrerDomain":"google.com"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS","referrerUrl":"https://google.com/search","referrerDomain":"google.com"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_c', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_d', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows","referrerUrl":"https://twitter.com/link","referrerDomain":"twitter.com"}'::jsonb, NOW() - INTERVAL '1 minute'),
          ('page_view', 'hash_a', '{"path":"/blog","title":"Blog","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_b', '{"path":"/blog","title":"Blog","deviceType":"mobile","browserName":"Safari","osName":"iOS","utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_e', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Chrome","osName":"Windows","utmSource":"newsletter","utmMedium":"email","utmCampaign":"weekly"}'::jsonb, NOW() - INTERVAL '1 minute')
      `)

      await test.step('API-ANALYTICS-SOURCES-001: Return top referrer domains', async () => {
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.referrers.length).toBeGreaterThanOrEqual(2)
        expect(data.referrers[0].domain).toBe('google.com')
        expect(data.referrers[0].pageViews).toBe(2)
      })

      await test.step('API-ANALYTICS-SOURCES-004: Referrers sorted by pageViews descending', async () => {
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        for (let i = 0; i < data.referrers.length - 1; i++) {
          expect(data.referrers[i].pageViews).toBeGreaterThanOrEqual(
            data.referrers[i + 1].pageViews
          )
        }
      })

      await test.step('API-ANALYTICS-SOURCES-003: Include null domain for direct traffic', async () => {
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        const directEntry = data.referrers.find((r: any) => r.domain === null)
        expect(directEntry).toBeDefined()
        expect(directEntry.pageViews).toBeGreaterThanOrEqual(1)
      })

      await test.step('API-ANALYTICS-SOURCES-005: Return UTM campaign breakdown', async () => {
        const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.campaigns).toHaveLength(2)

        const springSale = data.campaigns.find((c: any) => c.campaign === 'spring-sale')
        expect(springSale).toBeDefined()
        expect(springSale.source).toBe('google')
        expect(springSale.medium).toBe('cpc')
        expect(springSale.pageViews).toBe(2)
      })

      await test.step('API-ANALYTICS-SOURCES-008: Return 400 when from is missing', async () => {
        const response = await request.get(`/api/analytics/referrers?to=${to}`)
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-SOURCES-007: Include source, medium, campaign fields in campaigns', async () => {
        const response = await request.get(`/api/analytics/campaigns?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.campaigns.length).toBeGreaterThanOrEqual(1)

        const campaign = data.campaigns[0]
        expect(campaign).toHaveProperty('source')
        expect(campaign).toHaveProperty('medium')
        expect(campaign).toHaveProperty('campaign')
        expect(campaign).toHaveProperty('pageViews')
        expect(campaign).toHaveProperty('uniqueVisitors')
      })

      await test.step('API-ANALYTICS-SOURCES-011: an administrator is answered 200', async () => {
        // Note: In regression flow, we are authenticated as admin (gets 200). The
        // @spec test creates a separate member user, who is answered 404.
        const response = await request.get(`/api/analytics/referrers?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)
      })

      await test.step('APP-ANALYTICS-TRAFFIC-SOURCES-SQLITE-001: SQLite ranks referrer domains and UTM campaigns', async () => {
        // Own boot: the SQLite lane cannot share the Postgres server above.
        // Both endpoints read the same `json_extract` aggregation, so one
        // seed exercises the referrer and the campaign grouping together.
        await startServerWithSchema(
          {
            name: 'sqlite-traffic-sources-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-sources-admin@example.com' })

        await executeQuery(
          `INSERT INTO system_analytics_events
               (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
             VALUES
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_g_sha256_64char_hex_ggggggggggggggggggggggggggggggggggg',
                'session_g_sha256_64char_hex_ggggggggggggggggggggggggggggggggggg',
                CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
                json('{"path":"/","referrerDomain":"google.com"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_h_sha256_64char_hex_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh',
                'session_h_sha256_64char_hex_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh',
                CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
                json('{"path":"/about","referrerDomain":"google.com"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_i_sha256_64char_hex_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
                'session_i_sha256_64char_hex_iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
                CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
                json('{"path":"/docs","referrerDomain":"twitter.com"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_j_sha256_64char_hex_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj',
                'session_j_sha256_64char_hex_jjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjjj',
                CAST(strftime('%s','now','-90 minutes') AS INTEGER) * 1000,
                json('{"path":"/landing","utmSource":"newsletter","utmMedium":"email","utmCampaign":"summer-launch"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_k_sha256_64char_hex_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
                'session_k_sha256_64char_hex_kkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkk',
                CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
                json('{"path":"/landing","utmSource":"newsletter","utmMedium":"email","utmCampaign":"summer-launch"}'))`
        )

        const sqliteNow = new Date()
        const sqliteFrom = new Date(sqliteNow.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const sqliteTo = sqliteNow.toISOString()

        const referrers = await request.get(
          `/api/analytics/referrers?from=${sqliteFrom}&to=${sqliteTo}`
        )
        expect(referrers.status()).toBe(200)
        const referrersData = await referrers.json()
        expect(referrersData.referrers).toHaveLength(2)
        expect(referrersData.referrers[0].domain).toBe('google.com')
        expect(referrersData.referrers[0].pageViews).toBe(2)
        expect(referrersData.referrers[1].domain).toBe('twitter.com')
        expect(referrersData.referrers[1].pageViews).toBe(1)

        const campaigns = await request.get(
          `/api/analytics/campaigns?from=${sqliteFrom}&to=${sqliteTo}`
        )
        expect(campaigns.status()).toBe(200)
        const campaignsData = await campaigns.json()
        expect(campaignsData.campaigns).toHaveLength(1)
        expect(campaignsData.campaigns[0].campaign).toBe('summer-launch')
        expect(campaignsData.campaigns[0].source).toBe('newsletter')
        expect(campaignsData.campaigns[0].medium).toBe('email')
        expect(campaignsData.campaigns[0].pageViews).toBe(2)
      })

      const seed = async (views: number, visitors: number, extra: string, tag: string) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', '${tag}-visitor-' || (g % ${visitors}),
                 '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"${extra}}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)

      await test.step('API-ANALYTICS-SOURCES-012: under the default audience-only profile, referrer and campaign figures are rounded while the number of entries listed stays exact', async () => {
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

        // AND: in the last two hours, 34 page views by 12 visitors from
        // google.com, 3 by 3 visitors from github.com, and 5 direct views by 2
        // visitors
        await seed(34, 12, ',"referrerDomain":"google.com"', 'google')
        await seed(3, 3, ',"referrerDomain":"github.com"', 'github')
        await seed(5, 2, '', 'direct')

        // AND: rows written while the app ran `full` still carry campaign tags
        // until the next start: 26 views by 9 visitors tagged spring-sale, 1
        // view tagged weekly-digest
        await seed(
          26,
          9,
          ',"utmSource":"google","utmMedium":"cpc","utmCampaign":"spring-sale"',
          'spring'
        )
        await seed(
          1,
          1,
          ',"utmSource":"newsletter","utmMedium":"email","utmCampaign":"weekly-digest"',
          'digest'
        )

        const now = new Date()
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()

        // WHEN: the admin reads the referrers
        const referrersResponse = await request.get(
          `/api/analytics/referrers?from=${from}&to=${to}`
        )

        // THEN: each referrer's figures are rounded — 34 reads 30, 12 reads 10, a
        // count under 10 reads 10, and the direct row is rounded too
        expect(referrersResponse.status()).toBe(200)
        const referrers = (await referrersResponse.json()) as {
          referrers: ReadonlyArray<{
            domain: string | null
            pageViews: number
            uniqueVisitors: number
          }>
          total: number
        }
        const byDomain = new Map(referrers.referrers.map((entry) => [entry.domain, entry]))
        expect(byDomain.get('google.com')).toMatchObject({ pageViews: 30, uniqueVisitors: 10 })
        expect(byDomain.get('github.com')).toMatchObject({ pageViews: 10, uniqueVisitors: 10 })
        for (const entry of referrers.referrers) {
          expect(entry.pageViews % 10, `${entry.domain} views are off the tens`).toBe(0)
          expect(entry.uniqueVisitors % 10, `${entry.domain} visitors are off the tens`).toBe(0)
        }
        // AND: the number of referrer entries counts rows of the report, so it
        // is exact
        expect(referrers.total).toBe(referrers.referrers.length)

        // WHEN: the admin reads the campaigns
        const campaignsResponse = await request.get(
          `/api/analytics/campaigns?from=${from}&to=${to}`
        )

        // THEN: 26 views read 30, 9 visitors read 10, and the single tagged view
        // reads 10
        expect(campaignsResponse.status()).toBe(200)
        const campaigns = (await campaignsResponse.json()) as {
          campaigns: ReadonlyArray<{
            campaign: string | null
            pageViews: number
            uniqueVisitors: number
          }>
        }
        const byCampaign = new Map(campaigns.campaigns.map((entry) => [entry.campaign, entry]))
        expect(byCampaign.get('spring-sale')).toMatchObject({ pageViews: 30, uniqueVisitors: 10 })
        expect(byCampaign.get('weekly-digest')).toMatchObject({ pageViews: 10, uniqueVisitors: 10 })
      })
    }
  )
})
