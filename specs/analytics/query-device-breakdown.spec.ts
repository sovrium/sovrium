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
 * E2E Tests for Analytics Device Breakdown Query
 *
 * Source: specs/api/analytics/devices.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (10 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-ANALYTICS-PAGE-ANALYTICS-006: GET /api/analytics/devices - Device Breakdown', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-DEVICES-001: should return 200 with device type breakdown',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics enabled and page views from various devices
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert page views with device type data: 4 desktop, 2 mobile, 1 tablet
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '4 hours'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_c', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_d', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Edge","osName":"Windows"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_e', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_f', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Chrome","osName":"Android"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_g', '{"path":"/","title":"Home","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Returns 200 with deviceTypes array
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('deviceTypes')
      expect(data.deviceTypes.length).toBeGreaterThanOrEqual(1)

      // Desktop should have most views
      const desktopEntry = data.deviceTypes.find((d: any) => d.name === 'desktop')
      expect(desktopEntry).toBeDefined()
      expect(desktopEntry.count).toBe(4)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics and auth enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      // WHEN: GET /api/analytics/devices without authentication
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-003: should include desktop mobile tablet device types',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views from desktop, mobile, and tablet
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
          ('page_view', 'hash_c', '{"path":"/","title":"Home","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'::jsonb, NOW() - INTERVAL '1 hour')
      `)

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: deviceTypes includes entries for desktop, mobile, and tablet
      expect(response.status()).toBe(200)

      const data = await response.json()
      const deviceNames = data.deviceTypes.map((d: any) => d.name)
      expect(deviceNames).toContain('desktop')
      expect(deviceNames).toContain('mobile')
      expect(deviceNames).toContain('tablet')
    }
  )

  test(
    'API-ANALYTICS-DEVICES-004: should return browser name breakdown',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views from different browsers
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '4 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_c', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_d', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_e', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Edge","osName":"Windows"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: browsers array includes Chrome, Safari, Firefox, Edge entries
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('browsers')
      expect(data.browsers.length).toBeGreaterThanOrEqual(4)

      const browserNames = data.browsers.map((b: any) => b.name)
      expect(browserNames).toContain('Chrome')
      expect(browserNames).toContain('Safari')
      expect(browserNames).toContain('Firefox')
      expect(browserNames).toContain('Edge')

      // Chrome should have the most views (2)
      const chromeEntry = data.browsers.find((b: any) => b.name === 'Chrome')
      expect(chromeEntry.count).toBe(2)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-005: should return OS name breakdown',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views from different operating systems
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '4 hours'),
          ('page_view', 'hash_b', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_c', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_d', '{"path":"/pricing","title":"Pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_e', '{"path":"/docs","title":"Docs","deviceType":"mobile","browserName":"Chrome","osName":"Android"}'::jsonb, NOW())
      `)

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: operatingSystems array includes Windows, macOS, iOS, Android entries
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('operatingSystems')
      expect(data.operatingSystems.length).toBeGreaterThanOrEqual(4)

      const osNames = data.operatingSystems.map((os: any) => os.name)
      expect(osNames).toContain('Windows')
      expect(osNames).toContain('macOS')
      expect(osNames).toContain('iOS')
      expect(osNames).toContain('Android')

      // Windows should have most views (2)
      const windowsEntry = data.operatingSystems.find((os: any) => os.name === 'Windows')
      expect(windowsEntry.count).toBe(2)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-006: should include percentage calculation in each breakdown',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with page views from known device distribution
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // Insert 10 page views: 5 desktop, 3 mobile, 2 tablet (50%, 30%, 20%)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'h1', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '10 hours'),
          ('page_view', 'h2', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '9 hours'),
          ('page_view', 'h3', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '8 hours'),
          ('page_view', 'h4', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '7 hours'),
          ('page_view', 'h5', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Edge","osName":"Windows"}'::jsonb, NOW() - INTERVAL '6 hours'),
          ('page_view', 'h6', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '5 hours'),
          ('page_view', 'h7', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Chrome","osName":"Android"}'::jsonb, NOW() - INTERVAL '4 hours'),
          ('page_view', 'h8', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'h9', '{"path":"/","title":"Home","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'h10', '{"path":"/","title":"Home","deviceType":"tablet","browserName":"Chrome","osName":"Android"}'::jsonb, NOW() - INTERVAL '1 hour')
      `)

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Each entry has percentage field that sums to 100
      expect(response.status()).toBe(200)

      const data = await response.json()

      // Device types: percentages should sum to 100
      const devicePercentageSum = data.deviceTypes.reduce(
        (sum: number, d: any) => sum + d.percentage,
        0
      )
      expect(devicePercentageSum).toBeCloseTo(100, 0)

      // Verify desktop is ~50%
      const desktopEntry = data.deviceTypes.find((d: any) => d.name === 'desktop')
      expect(desktopEntry.percentage).toBeCloseTo(50, 0)

      // Verify mobile is ~30%
      const mobileEntry = data.deviceTypes.find((d: any) => d.name === 'mobile')
      expect(mobileEntry.percentage).toBeCloseTo(30, 0)

      // Verify tablet is ~20%
      const tabletEntry = data.deviceTypes.find((d: any) => d.name === 'tablet')
      expect(tabletEntry.percentage).toBeCloseTo(20, 0)

      // Browser percentages should also sum to 100
      const browserPercentageSum = data.browsers.reduce(
        (sum: number, b: any) => sum + b.percentage,
        0
      )
      expect(browserPercentageSum).toBeCloseTo(100, 0)

      // OS percentages should also sum to 100
      const osPercentageSum = data.operatingSystems.reduce(
        (sum: number, os: any) => sum + os.percentage,
        0
      )
      expect(osPercentageSum).toBeCloseTo(100, 0)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-007: should return 400 when from parameter is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics and authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/devices?to=...  (missing from)
      const to = new Date().toISOString()
      const response = await request.get(`/api/analytics/devices?to=${to}`)

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-008: should return empty breakdowns when no data exists',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics but no page view data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedAdmin()

      // WHEN: GET /api/analytics/devices?from=...&to=...
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Returns empty deviceTypes, browsers, operatingSystems arrays
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.deviceTypes).toHaveLength(0)
      expect(data.browsers).toHaveLength(0)
      expect(data.operatingSystems).toHaveLength(0)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-010: should return 404 when authenticated user is not admin',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Application with analytics enabled and a non-admin authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: GET /api/analytics/devices with non-admin session
      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Returns 404 Not Found (S1 anti-enumeration — hide admin endpoint from non-admin)
      expect(response.status()).toBe(404)
      await expect404AccessDenied(response)
    }
  )

  test(
    'APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001: should aggregate device type and browser breakdown under SQLite engine',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: SQLite-engine analytics with mixed device/browser events.
      // The device-breakdown endpoint groups on json_extract(properties, '$.deviceType')
      // and '$.browserName'. We seed a deterministic distribution so percentages
      // are unambiguous.
      await startServerWithSchema(
        {
          name: 'sqlite-device-breakdown',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          analytics: FULL_ANALYTICS,
        },
        { databaseEngine: 'sqlite' }
      )

      await createAuthenticatedAdmin({ email: 'sqlite-devices-admin@example.com' })

      // Distribution:
      //   desktop: 4 (Chrome×2, Firefox, Edge)
      //   mobile : 2 (Safari, Chrome)
      //   tablet : 1 (Safari)
      // Total: 7 — desktop=57.14%, mobile=28.57%, tablet=14.29%
      await executeQuery(
        `INSERT INTO system_analytics_events
           (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
         VALUES
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_v_sha256_64char_hex_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv',
            'session_v_sha256_64char_hex_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv',
            CAST(strftime('%s','now','-4 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_w_sha256_64char_hex_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww',
            'session_w_sha256_64char_hex_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww',
            CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
            json('{"path":"/about","title":"About","deviceType":"desktop","browserName":"Chrome","osName":"macOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_x_sha256_64char_hex_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
            'session_x_sha256_64char_hex_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_y_sha256_64char_hex_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy',
            'session_y_sha256_64char_hex_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Edge","osName":"Windows"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_z_sha256_64char_hex_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
            'session_z_sha256_64char_hex_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
            CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_aa_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            'session_aa_sha256_64char_hex_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
            json('{"path":"/blog","title":"Blog","deviceType":"mobile","browserName":"Chrome","osName":"Android"}')),
           (lower(hex(randomblob(16))), 'default', 'page_view',
            'visitor_bb_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            'session_bb_sha256_64char_hex_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
            json('{"path":"/","title":"Home","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'))`
      )

      // WHEN: GET /api/analytics/devices
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: Returns 200 with device-type breakdown matching the Postgres shape.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data).toHaveProperty('deviceTypes')
      expect(data).toHaveProperty('browsers')

      // Ordered DESC by count
      expect(data.deviceTypes).toHaveLength(3)
      const desktop = data.deviceTypes.find((d: any) => d.name === 'desktop')
      const mobile = data.deviceTypes.find((d: any) => d.name === 'mobile')
      const tablet = data.deviceTypes.find((d: any) => d.name === 'tablet')
      expect(desktop.count).toBe(4)
      expect(mobile.count).toBe(2)
      expect(tablet.count).toBe(1)

      // Browser breakdown: Chrome=3 (2 desktop + 1 mobile), Safari=2, Firefox=1, Edge=1
      const chrome = data.browsers.find((b: any) => b.name === 'Chrome')
      const safari = data.browsers.find((b: any) => b.name === 'Safari')
      const firefox = data.browsers.find((b: any) => b.name === 'Firefox')
      const edge = data.browsers.find((b: any) => b.name === 'Edge')
      expect(chrome.count).toBe(3)
      expect(safari.count).toBe(2)
      expect(firefox.count).toBe(1)
      expect(edge.count).toBe(1)
    }
  )

  test(
    'API-ANALYTICS-DEVICES-011: under the default audience-only profile, every breakdown count is rounded and each percentage is computed from the rounded counts',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an audience-only app, an admin, and in the last two hours 26
      // desktop views (Chrome on Windows) and 4 mobile views (Safari on iOS)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin()
      const seed = async (views: number, properties: string) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', 'visitor-' || g, '${properties}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)
      await seed(
        26,
        '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'
      )
      await seed(4, '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')

      // WHEN: the admin reads the device breakdown over the last day
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()
      const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

      // THEN: in each of the three breakdowns, 26 reads 30 and 4 reads 10, and
      // the shares are 75 and 25 — the split of the rounded figures, not the
      // 86.67 and 13.33 of the stored ones, so a reader cannot recover the
      // stored counts from a share
      expect(response.status()).toBe(200)
      const data = (await response.json()) as Record<
        'deviceTypes' | 'browsers' | 'operatingSystems',
        ReadonlyArray<{ name: string; count: number; percentage: number }>
      >
      const shape = (entries: ReadonlyArray<{ name: string; count: number; percentage: number }>) =>
        Object.fromEntries(entries.map((entry) => [entry.name, [entry.count, entry.percentage]]))
      expect(shape(data.deviceTypes)).toEqual({ desktop: [30, 75], mobile: [10, 25] })
      expect(shape(data.browsers)).toEqual({ Chrome: [30, 75], Safari: [10, 25] })
      expect(shape(data.operatingSystems)).toEqual({ Windows: [30, 75], iOS: [10, 25] })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ANALYTICS-DEVICES-REGRESSION: device breakdown query works end-to-end',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Application with analytics and auth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await test.step('API-ANALYTICS-DEVICES-002: Return 401 when not authenticated', async () => {
        const now = new Date()
        const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(401)
      })

      await createAuthenticatedAdmin()

      await test.step('API-ANALYTICS-DEVICES-008: Return empty when no data', async () => {
        const now = new Date()
        const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deviceTypes).toHaveLength(0)
        expect(data.browsers).toHaveLength(0)
        expect(data.operatingSystems).toHaveLength(0)
      })

      // Insert diverse device data: 4 desktop, 2 mobile, 1 tablet
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', 'hash_a', '{"path":"/","title":"Home","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '5 hours'),
          ('page_view', 'hash_b', '{"path":"/about","title":"About","deviceType":"desktop","browserName":"Firefox","osName":"macOS"}'::jsonb, NOW() - INTERVAL '4 hours'),
          ('page_view', 'hash_c', '{"path":"/pricing","title":"Pricing","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'::jsonb, NOW() - INTERVAL '3 hours'),
          ('page_view', 'hash_d', '{"path":"/docs","title":"Docs","deviceType":"desktop","browserName":"Edge","osName":"Windows"}'::jsonb, NOW() - INTERVAL '2 hours'),
          ('page_view', 'hash_e', '{"path":"/","title":"Home","deviceType":"mobile","browserName":"Safari","osName":"iOS"}'::jsonb, NOW() - INTERVAL '1 hour'),
          ('page_view', 'hash_f', '{"path":"/about","title":"About","deviceType":"mobile","browserName":"Chrome","osName":"Android"}'::jsonb, NOW() - INTERVAL '30 minutes'),
          ('page_view', 'hash_g', '{"path":"/","title":"Home","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'::jsonb, NOW())
      `)

      const now = new Date()
      const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const to = now.toISOString()

      await test.step('API-ANALYTICS-DEVICES-001: Return 200 with device type breakdown', async () => {
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.deviceTypes.length).toBeGreaterThanOrEqual(1)

        const desktopEntry = data.deviceTypes.find((d: any) => d.name === 'desktop')
        expect(desktopEntry).toBeDefined()
        expect(desktopEntry.count).toBe(4)
      })

      await test.step('API-ANALYTICS-DEVICES-003: Include desktop, mobile, tablet types', async () => {
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        const deviceNames = data.deviceTypes.map((d: any) => d.name)
        expect(deviceNames).toContain('desktop')
        expect(deviceNames).toContain('mobile')
        expect(deviceNames).toContain('tablet')
      })

      await test.step('API-ANALYTICS-DEVICES-004: Return browser name breakdown', async () => {
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.browsers.length).toBeGreaterThanOrEqual(4)

        const browserNames = data.browsers.map((b: any) => b.name)
        expect(browserNames).toContain('Chrome')
        expect(browserNames).toContain('Safari')
        expect(browserNames).toContain('Firefox')
        expect(browserNames).toContain('Edge')
      })

      await test.step('API-ANALYTICS-DEVICES-005: Return OS name breakdown', async () => {
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.operatingSystems.length).toBeGreaterThanOrEqual(4)

        const osNames = data.operatingSystems.map((os: any) => os.name)
        expect(osNames).toContain('Windows')
        expect(osNames).toContain('macOS')
        expect(osNames).toContain('iOS')
        expect(osNames).toContain('Android')
      })

      await test.step('API-ANALYTICS-DEVICES-006: Include percentage calculation', async () => {
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200)

        const data = await response.json()

        // Device type percentages should sum to ~100
        const devicePercentageSum = data.deviceTypes.reduce(
          (sum: number, d: any) => sum + d.percentage,
          0
        )
        expect(devicePercentageSum).toBeCloseTo(100, 0)

        // Each entry should have percentage field
        for (const entry of data.deviceTypes) {
          expect(entry).toHaveProperty('percentage')
          expect(typeof entry.percentage).toBe('number')
        }
      })

      await test.step('API-ANALYTICS-DEVICES-007: Return 400 when from is missing', async () => {
        const response = await request.get(`/api/analytics/devices?to=${to}`)
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-DEVICES-010: an administrator is answered 200', async () => {
        // Note: This step validates non-admin access is blocked.
        // In the regression flow, we are authenticated as admin, so we verify
        // the endpoint requires admin role (covered exhaustively in @spec test).
        // The @spec test creates a separate member user to fully validate this.
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)
        expect(response.status()).toBe(200) // Admin user gets 200, non-admin gets 404 (verified in
        // @spec)
      })

      await test.step('APP-ANALYTICS-DEVICE-BREAKDOWN-SQLITE-001: SQLite groups device types and browsers', async () => {
        // Own boot for the SQLite lane. Distribution is deliberately
        // asymmetric (desktop 3 / mobile 1 / tablet 1, Chrome 2 / Safari 2 /
        // Firefox 1) so a mis-grouped `json_extract` cannot coincidentally
        // produce the expected counts.
        await startServerWithSchema(
          {
            name: 'sqlite-device-breakdown-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: FULL_ANALYTICS,
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-devices-admin@example.com' })

        await executeQuery(
          `INSERT INTO system_analytics_events
               (id, app_name, event_type, visitor_hash, session_hash, timestamp, properties)
             VALUES
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_v_sha256_64char_hex_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv',
                'session_v_sha256_64char_hex_vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv',
                CAST(strftime('%s','now','-4 hours') AS INTEGER) * 1000,
                json('{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_w_sha256_64char_hex_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww',
                'session_w_sha256_64char_hex_wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww',
                CAST(strftime('%s','now','-3 hours') AS INTEGER) * 1000,
                json('{"path":"/about","deviceType":"desktop","browserName":"Chrome","osName":"macOS"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_x_sha256_64char_hex_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
                'session_x_sha256_64char_hex_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
                CAST(strftime('%s','now','-2 hours') AS INTEGER) * 1000,
                json('{"path":"/docs","deviceType":"desktop","browserName":"Firefox","osName":"Linux"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_y_sha256_64char_hex_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy',
                'session_y_sha256_64char_hex_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy',
                CAST(strftime('%s','now','-1 hours') AS INTEGER) * 1000,
                json('{"path":"/pricing","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')),
               (lower(hex(randomblob(16))), 'default', 'page_view',
                'visitor_z_sha256_64char_hex_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
                'session_z_sha256_64char_hex_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
                CAST(strftime('%s','now','-30 minutes') AS INTEGER) * 1000,
                json('{"path":"/blog","deviceType":"tablet","browserName":"Safari","osName":"iPadOS"}'))`
        )

        const sqliteNow = new Date()
        const sqliteFrom = new Date(sqliteNow.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const response = await request.get(
          `/api/analytics/devices?from=${sqliteFrom}&to=${sqliteNow.toISOString()}`
        )

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.deviceTypes).toHaveLength(3)
        const byType = (name: string) =>
          data.deviceTypes.find((d: { name: string }) => d.name === name)
        expect(byType('desktop').count).toBe(3)
        expect(byType('mobile').count).toBe(1)
        expect(byType('tablet').count).toBe(1)
        const byBrowser = (name: string) =>
          data.browsers.find((b: { name: string }) => b.name === name)
        expect(byBrowser('Chrome').count).toBe(2)
        expect(byBrowser('Safari').count).toBe(2)
        expect(byBrowser('Firefox').count).toBe(1)
      })

      const seed = async (views: number, properties: string) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          SELECT 'page_view', 'visitor-' || g, '${properties}'::jsonb,
                 NOW() - INTERVAL '90 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${views}) AS g
        `)

      await test.step('API-ANALYTICS-DEVICES-011: under the default audience-only profile, every breakdown count is rounded and each percentage is computed from the rounded counts', async () => {
        // GIVEN: an audience-only app, an admin, and in the last two hours 26
        // desktop views (Chrome on Windows) and 4 mobile views (Safari on iOS)
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        await seed(
          26,
          '{"path":"/","deviceType":"desktop","browserName":"Chrome","osName":"Windows"}'
        )
        await seed(4, '{"path":"/","deviceType":"mobile","browserName":"Safari","osName":"iOS"}')

        // WHEN: the admin reads the device breakdown over the last day
        const now = new Date()
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const to = now.toISOString()
        const response = await request.get(`/api/analytics/devices?from=${from}&to=${to}`)

        // THEN: in each of the three breakdowns, 26 reads 30 and 4 reads 10, and
        // the shares are 75 and 25 — the split of the rounded figures, not the
        // 86.67 and 13.33 of the stored ones, so a reader cannot recover the
        // stored counts from a share
        expect(response.status()).toBe(200)
        const data = (await response.json()) as Record<
          'deviceTypes' | 'browsers' | 'operatingSystems',
          ReadonlyArray<{ name: string; count: number; percentage: number }>
        >
        const shape = (
          entries: ReadonlyArray<{ name: string; count: number; percentage: number }>
        ) =>
          Object.fromEntries(entries.map((entry) => [entry.name, [entry.count, entry.percentage]]))
        expect(shape(data.deviceTypes)).toEqual({ desktop: [30, 75], mobile: [10, 25] })
        expect(shape(data.browsers)).toEqual({ Chrome: [30, 75], Safari: [10, 25] })
        expect(shape(data.operatingSystems)).toEqual({ Windows: [30, 75], iOS: [10, 25] })
      })
    }
  )
})
