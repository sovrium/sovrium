/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'SecurePass123!', name: 'Admin User' }

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

/**
 * The page views one address may record in a minute. Past it the beacon
 * still answers 204 and stores nothing: a beacon never shows an error on a
 * visitor's page.
 */
const BEACON_LIMIT_PER_MINUTE = 120

/**
 * How many page views the store holds for one path, read from the
 * `analytics_events` table itself. The criteria using it are about what is
 * STORED, on the default profile as well as `full`, and the default profile
 * lists no page view through the admin events reader, so the store is read
 * directly. Every boot using it runs on PostgreSQL.
 */
const countPageViews = async (executeQuery: ExecuteQueryFn, path: string): Promise<number> => {
  // Filtered on `properties.path`, the page the visitor opened.
  const result = await executeQuery(
    `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = $1`,
    [path]
  )
  return Number(result.rows[0].count)
}

/**
 * E2E Tests for Analytics Page View Collection
 *
 * Source: specs/api/analytics/collect.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (15 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

/** Whether a request is a page-view beacon. */
const isPageViewBeacon = (sent: { method: () => string; url: () => string }): boolean =>
  sent.method() === 'POST' && new URL(sent.url()).pathname === '/api/analytics/collect'

test.describe('US-ANALYTICS-PAGE-ANALYTICS-002: POST /api/analytics/collect - Page View Collection', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-COLLECT-001: should return 204 No Content on valid page view',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: POST /api/analytics/collect with valid payload { p: '/about' }
      const response = await request.post('/api/analytics/collect', {
        data: { p: '/about' },
      })

      // THEN: Returns 204 No Content
      expect(response.status()).toBe(204)
    }
  )

  // NOTE: COLLECT-002 and COLLECT-003 overlap with APP-ANALYTICS-CONFIG-001 and
  // APP-ANALYTICS-CONFIG-002 (same script-injection checks). Kept here for API-domain
  // completeness; the app/ tests validate schema-level behavior independently.
  test(
    'API-ANALYTICS-COLLECT-002: should inject tracking script into pages when analytics enabled',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with analytics enabled and pages configured
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: Visiting a page
      await page.goto('/')
      const html = await page.content()

      // THEN: HTML contains <script> tag for analytics tracking script
      expect(html).toContain('<script')
      expect(html).toContain('/api/analytics/collect')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-003: should NOT inject tracking script when analytics disabled',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with analytics disabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: false,
      })

      // WHEN: Visiting a page
      await page.goto('/')
      const html = await page.content()

      // THEN: HTML does NOT contain analytics tracking script
      expect(html).not.toContain('/api/analytics/collect')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-004: A page view sets no cookie and stores a 64-character hexadecimal visitor identifier',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect
      const response = await request.post('/api/analytics/collect', {
        data: { p: '/test-page', t: 'Test Page' },
      })

      // THEN: Returns 204
      expect(response.status()).toBe(204)

      // AND: No analytics cookies are set on the response
      const setCookieHeader = response.headers()['set-cookie'] ?? ''
      expect(setCookieHeader).not.toContain('analytics')
      expect(setCookieHeader).not.toContain('_pk')
      expect(setCookieHeader).not.toContain('_ga')

      // AND: Page view record has visitorHash in the database
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/test-page'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/test-page'
      `)
      expect(result.rows[0].visitor_hash).toBeTruthy()
      // A 64-character hexadecimal identifier
      expect(result.rows[0].visitor_hash).toMatch(/^[a-f0-9]{64}$/)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-005: should parse device type from UA string',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with mobile UA string
      const mobileUA =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
      await request.post('/api/analytics/collect', {
        data: { p: '/mobile-test' },
        headers: { 'User-Agent': mobileUA },
      })

      // THEN: Page view record has deviceType = 'mobile'
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'deviceType' as device_type FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mobile-test'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'deviceType' as device_type FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mobile-test'
      `)
      expect(result.rows[0].device_type).toBe('mobile')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-006: should extract browser name from UA string',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with Chrome UA string
      const chromeUA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      await request.post('/api/analytics/collect', {
        data: { p: '/chrome-test' },
        headers: { 'User-Agent': chromeUA },
      })

      // THEN: Page view record has browserName = 'Chrome'
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'browserName' as browser_name FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/chrome-test'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'browserName' as browser_name FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/chrome-test'
      `)
      expect(result.rows[0].browser_name).toBe('Chrome')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-007: should extract OS name from UA string',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with macOS UA string
      const macUA =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      await request.post('/api/analytics/collect', {
        data: { p: '/mac-test' },
        headers: { 'User-Agent': macUA },
      })

      // THEN: Page view record has osName = 'macOS'
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'osName' as os_name FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mac-test'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'osName' as os_name FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mac-test'
      `)
      expect(result.rows[0].os_name).toBe('macOS')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-008: should extract language from Accept-Language header',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with Accept-Language: en-US,en;q=0.9
      await request.post('/api/analytics/collect', {
        data: { p: '/language-test' },
        headers: { 'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8' },
      })

      // THEN: Page view record has language = 'en-US'
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'language' as language FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/language-test'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'language' as language FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/language-test'
      `)
      expect(result.rows[0].language).toBe('en-US')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-009: should extract referrer domain from full referrer URL',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { profile: 'full' },
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with r: 'https://www.google.com/search?q=test'
      await request.post('/api/analytics/collect', {
        data: {
          p: '/referred-page',
          r: 'https://www.google.com/search?q=test',
        },
      })

      // THEN: Page view record has referrerDomain = 'google.com'
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'referrerDomain' as referrer_domain, properties->>'referrerUrl' as referrer_url FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/referred-page'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'referrerDomain' as referrer_domain, properties->>'referrerUrl' as referrer_url FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/referred-page'
      `)
      expect(result.rows[0].referrer_domain).toBe('google.com')
      expect(result.rows[0].referrer_url).toBe('https://www.google.com/search?q=test')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-010: should capture UTM parameters from tracking payload',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { profile: 'full' },
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with UTM params in the payload
      await request.post('/api/analytics/collect', {
        data: {
          p: '/utm-page',
          us: 'newsletter',
          um: 'email',
          uc: 'spring-sale',
          ux: 'banner-top',
          ut: 'discount',
        },
      })

      // THEN: Page view record has utmSource, utmMedium, utmCampaign populated
      // Use poll() to wait for the fire-and-forget DB write to complete
      await expect
        .poll(
          async () => {
            const result = await executeQuery(`
              SELECT properties->>'utmSource' as utm_source FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/utm-page'
            `)
            return result.rows.length
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const result = await executeQuery(`
        SELECT properties->>'utmSource' as utm_source, properties->>'utmMedium' as utm_medium, properties->>'utmCampaign' as utm_campaign, properties->>'utmContent' as utm_content, properties->>'utmTerm' as utm_term
        FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/utm-page'
      `)
      expect(result.rows[0].utm_source).toBe('newsletter')
      expect(result.rows[0].utm_medium).toBe('email')
      expect(result.rows[0].utm_campaign).toBe('spring-sale')
      expect(result.rows[0].utm_content).toBe('banner-top')
      expect(result.rows[0].utm_term).toBe('discount')
    }
  )

  test(
    'API-ANALYTICS-COLLECT-011: should not track excluded paths',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics.excludedPaths = ['/admin/*']
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { excludedPaths: ['/admin/*'] },
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with p: '/admin/dashboard'
      const response = await request.post('/api/analytics/collect', {
        data: { p: '/admin/dashboard' },
      })

      // THEN: Returns 204 (graceful) but no DB record
      expect(response.status()).toBe(204)

      const result = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/admin/dashboard'
      `)
      expect(Number(result.rows[0].count)).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-012: should never record a page view sent with Do Not Track, on every app',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics on (no option reaches Do Not Track)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // WHEN: POST /api/analytics/collect with DNT: 1 header
      const response = await request.post('/api/analytics/collect', {
        data: { p: '/dnt-test' },
        headers: { DNT: '1' },
      })

      // THEN: Returns 204 (graceful) but page view is not recorded
      expect(response.status()).toBe(204)

      const result = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/dnt-test'
      `)
      expect(Number(result.rows[0].count)).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-013: should return 400 when page path is missing',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: POST /api/analytics/collect with empty body {}
      const response = await request.post('/api/analytics/collect', {
        data: {},
      })

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-014: should return 404 when analytics is not configured',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Application WITHOUT analytics property
      await startServerWithSchema({
        name: 'test-app',
      })

      // WHEN: POST /api/analytics/collect
      const response = await request.post('/api/analytics/collect', {
        data: { p: '/test' },
      })

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-015: a page view whose path or referrer exceeds 2048 characters, title exceeds 512 or a UTM value exceeds 256 is refused with 400 and nothing is stored, while values at those limits are recorded',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A public site with analytics on — the collect endpoint takes
      // anonymous traffic, so every byte it accepts is a byte anyone can store
      await startServerWithSchema({
        name: 'test-app',
        analytics: { profile: 'full' },
      })

      // WHEN: An anonymous client posts a 1 MB page title
      const oversizedTitle = await request.post('/api/analytics/collect', {
        data: { p: '/pricing', t: 'A'.repeat(1_000_000) },
      })
      // THEN: It is refused as a bad request
      expect(oversizedTitle.status()).toBe(400)

      // WHEN: Each other field is sent one character over its limit
      const oneOver = [
        { p: '/' + 'a'.repeat(2048) },
        { p: '/pricing', r: 'https://news.example.com/' + 'r'.repeat(2048) },
        { p: '/pricing', t: 'T'.repeat(513) },
        { p: '/pricing', uc: 'c'.repeat(257) },
      ]
      for (const payload of oneOver) {
        const response = await request.post('/api/analytics/collect', { data: payload })
        // THEN: Each is refused
        expect(response.status(), `payload keys ${Object.keys(payload).join(',')}`).toBe(400)
      }

      // WHEN: A page view sits exactly at every limit
      const referrerAtLimit = 'https://news.example.com/' + 'r'.repeat(2048 - 25)
      const atLimit = await request.post('/api/analytics/collect', {
        data: {
          p: '/pricing',
          t: 'T'.repeat(512),
          r: referrerAtLimit,
          us: 's'.repeat(256),
        },
      })
      // THEN: It is accepted and recorded whole — the limits refuse, they do
      // not truncate
      expect(atLimit.status()).toBe(204)
      await expect
        .poll(
          async () => {
            const result = await executeQuery(
              `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/pricing'`
            )
            return Number(result.rows[0].count)
          },
          { timeout: 5000 }
        )
        .toBe(1)
      const stored = await executeQuery(
        `SELECT length(properties->>'title') AS title_length, properties->>'referrerUrl' AS referrer, length(properties->>'utmSource') AS utm_length FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/pricing'`
      )
      expect(Number(stored.rows[0].title_length)).toBe(512)
      expect(stored.rows[0].referrer).toBe(referrerAtLimit)
      expect(Number(stored.rows[0].utm_length)).toBe(256)

      // AND: None of the refused page views was stored — the single row above
      // is the at-limit one
      const overlong = await executeQuery(
        `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND length(properties->>'path') > 2048`
      )
      expect(Number(overlong.rows[0].count)).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-016: should record nothing for a DNT:1 visitor in the shorthand and the object form alike',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // Do Not Track is honoured by the engine itself: the shorthand and an
      // object that sets other options must both honour it the same way.
      for (const [label, analytics] of [
        ['shorthand', true],
        ['object', { retentionDays: 14 }],
      ] as const) {
        // GIVEN: analytics on, in one form then the other
        await startServerWithSchema(
          { name: `dnt-default-${label}`, auth: AUTH, analytics },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(ADMIN)

        // WHEN: a visitor whose browser sends `DNT: 1` reports a page view,
        // followed by an ordinary visitor on the same server
        const suppressed = await request.post('/api/analytics/collect', {
          data: { p: `/pricing-${label}`, t: 'Pricing' },
          headers: { DNT: '1' },
        })
        const control = await request.post('/api/analytics/collect', {
          data: { p: `/features-${label}`, t: 'Features' },
        })

        // THEN: both are answered the same way
        expect(suppressed.status(), label).toBe(204)
        expect(control.status(), label).toBe(204)

        // AND: the ordinary visitor's page view is stored (positive control:
        // collection works on this boot, so the absence below is a real one)
        await expect
          .poll(() => countPageViews(executeQuery, `/features-${label}`), { timeout: 5000 })
          .toBe(1)

        // AND: nothing is stored for the visitor who asked not to be tracked
        expect(await countPageViews(executeQuery, `/pricing-${label}`), label).toBe(0)
      }
    }
  )

  test(
    'API-ANALYTICS-COLLECT-017: should record nothing for a visitor sending Sec-GPC: 1, on every app, and treat any other value as no signal',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: analytics on (no option reaches Global Privacy Control)
      await startServerWithSchema({ name: 'gpc-default', auth: AUTH, analytics: FULL_ANALYTICS })
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: three visitors report a page view: one whose browser sends the
      // Global Privacy Control signal, one sending `Sec-GPC: 0`, one sending no
      // such header. The signalled visitor goes first, so the two stored rows
      // below land after its request.
      const signalled = await request.post('/api/analytics/collect', {
        data: { p: '/checkout', t: 'Checkout' },
        headers: { 'Sec-GPC': '1' },
      })
      const zero = await request.post('/api/analytics/collect', {
        data: { p: '/blog/launch', t: 'Launch post' },
        headers: { 'Sec-GPC': '0' },
      })
      const absent = await request.post('/api/analytics/collect', {
        data: { p: '/docs/install', t: 'Install' },
      })

      // THEN: all three are answered 204, so the visitor observes no difference
      expect(signalled.status()).toBe(204)
      expect(zero.status()).toBe(204)
      expect(absent.status()).toBe(204)

      // AND: only the exact value `1` is the signal, so `0` and a missing
      // header are recorded like any page view
      await expect
        .poll(() => countPageViews(executeQuery, '/blog/launch'), { timeout: 5000 })
        .toBe(1)
      await expect
        .poll(() => countPageViews(executeQuery, '/docs/install'), { timeout: 5000 })
        .toBe(1)

      // AND: nothing is stored for the signalled visitor
      expect(await countPageViews(executeQuery, '/checkout')).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-018: under the audience-only profile, a page view is stored with its path stripped of the query string, the referrer as a host, and no UTM value, screen size or page title, while the full profile stores the same page view whole',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // Everything a visitor's browser can put in one page view, including a
      // title naming a person and a referrer carrying a search query.
      const pageView = {
        p: '/pricing?plan=pro&ref=newsletter-october',
        t: 'Pricing for Jane Doe',
        r: 'https://www.google.com/search?q=sovrium+pricing',
        sw: 1440,
        sh: 900,
        us: 'newsletter',
        um: 'email',
        uc: 'october-launch',
        ux: 'header-button',
        ut: 'self-hosted',
      }
      const firefox =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:131.0) Gecko/20100101 Firefox/131.0'

      /** The properties of the only page view the store holds, once it has landed. */
      const storedProperties = async (): Promise<Record<string, unknown>> => {
        await expect
          .poll(
            async () =>
              Number(
                (
                  await executeQuery(
                    `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view'`
                  )
                ).rows[0].count
              ),
            { timeout: 5000 }
          )
          .toBe(1)
        const result = await executeQuery(
          `SELECT properties FROM system.analytics_events WHERE event_type = 'page_view'`
        )
        return result.rows[0].properties as Record<string, unknown>
      }

      // GIVEN: an app that chose the audience-only profile
      await startServerWithSchema({
        name: 'audience-only-shop',
        analytics: { profile: 'audience-only' },
      })

      // WHEN: a visitor reports that page view
      const minimised = await request.post('/api/analytics/collect', {
        data: pageView,
        headers: { 'User-Agent': firefox, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      })
      expect(minimised.status()).toBe(204)

      // THEN: what audience measurement needs is stored: the page, the
      // referring site, the device, browser, operating system and language
      const kept = await storedProperties()
      expect(kept['path']).toBe('/pricing')
      expect(kept['referrerDomain']).toBe('google.com')
      expect(kept['deviceType']).toBe('desktop')
      expect(kept['browserName']).toBe('Firefox')
      expect(kept['osName']).toBe('macOS')
      expect(kept['language']).toBe('fr-FR')

      // AND: nothing else is, whatever the browser sent
      for (const key of [
        'title',
        'referrerUrl',
        'utmSource',
        'utmMedium',
        'utmCampaign',
        'utmContent',
        'utmTerm',
        'screenWidth',
        'screenHeight',
      ]) {
        expect(kept, key).not.toHaveProperty(key)
      }
      const stored = JSON.stringify(kept)
      for (const fragment of ['plan=pro', 'newsletter', 'Jane Doe', 'q=sovrium', '1440']) {
        expect(stored, fragment).not.toContain(fragment)
      }

      // GIVEN: an app that chose the full profile
      await startServerWithSchema(
        { name: 'full-profile-shop', analytics: { profile: 'full' } },
        { freshDatabase: true }
      )

      // WHEN: the same visitor reports the same page view
      const whole = await request.post('/api/analytics/collect', {
        data: pageView,
        headers: { 'User-Agent': firefox, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      })
      expect(whole.status()).toBe(204)

      // THEN: every field is stored as sent, so the profile is consulted
      // rather than the fields being dropped unconditionally
      const full = await storedProperties()
      expect(full['path']).toBe('/pricing?plan=pro&ref=newsletter-october')
      expect(full['title']).toBe('Pricing for Jane Doe')
      expect(full['referrerUrl']).toBe('https://www.google.com/search?q=sovrium+pricing')
      expect(full['referrerDomain']).toBe('google.com')
      expect(full['utmSource']).toBe('newsletter')
      expect(full['utmTerm']).toBe('self-hosted')
      expect(full['screenWidth']).toBe(1440)
      expect(full['screenHeight']).toBe(900)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-019: on both profiles, a visitor keeps one identifier across page views of the same day, and a restart starts a new day of identifiers, so two instances of an app with the same name never share an identifier for the same visitor',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const safari =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'

      /** The visitor identifier stored with the page view of one path. */
      const identifierOf = async (path: string): Promise<string> => {
        const query = `SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return String((await executeQuery(query)).rows[0].visitor_hash)
      }

      for (const profile of ['audience-only', 'full'] as const) {
        // GIVEN: an app named `harbour-books`, started once
        const app = { name: 'harbour-books', analytics: { profile } }
        await startServerWithSchema(app, { freshDatabase: true })

        // WHEN: one visitor, same browser and address, views two pages
        await request.post('/api/analytics/collect', {
          data: { p: `/catalogue-${profile}` },
          headers: { 'User-Agent': safari },
        })
        await request.post('/api/analytics/collect', {
          data: { p: `/basket-${profile}` },
          headers: { 'User-Agent': safari },
        })

        // THEN: both page views carry the same identifier, so the day's unique
        // visitors count this visitor once
        const first = await identifierOf(`/catalogue-${profile}`)
        const second = await identifierOf(`/basket-${profile}`)
        expect(first, profile).toMatch(/^[a-f0-9]{64}$/)
        expect(second, profile).toBe(first)

        // WHEN: the same app, same name and same database, is started again,
        // and the same visitor views a third page on the same day
        await startServerWithSchema(app)
        await request.post('/api/analytics/collect', {
          data: { p: `/checkout-${profile}` },
          headers: { 'User-Agent': safari },
        })

        // THEN: that page view carries a different identifier: nothing an
        // instance is started with lets its identifiers be reproduced by
        // another instance, even one sharing the app's name
        const afterRestart = await identifierOf(`/checkout-${profile}`)
        expect(afterRestart, profile).toMatch(/^[a-f0-9]{64}$/)
        expect(afterRestart, profile).not.toBe(first)
      }
    }
  )

  test(
    'API-ANALYTICS-COLLECT-020: under the audience-only profile, several visitors on one network can count as one visitor, while the full profile keeps them apart',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const chrome =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

      /** Report one page view from an address, as the reverse proxy forwards it. */
      const viewFrom = async (address: string, path: string): Promise<void> => {
        const response = await request.post('/api/analytics/collect', {
          data: { p: path },
          headers: { 'User-Agent': chrome, 'X-Forwarded-For': address },
        })
        expect(response.status()).toBe(204)
      }

      /** The identifier stored with the page view of one path. */
      const identifierOf = async (path: string): Promise<string> => {
        const query = `SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return String((await executeQuery(query)).rows[0].visitor_hash)
      }

      // GIVEN: an app behind one declared reverse proxy, on the default profile
      await startServerWithSchema(
        { name: 'neighbourhood-cafe', analytics: { retentionDays: 30 } },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // WHEN: two visitors in one IPv4 /24, one outside it, and the same for
      // an IPv6 /48, each view a page with the same browser
      await viewFrom('203.0.113.17', '/menu-a')
      await viewFrom('203.0.113.201', '/menu-b')
      await viewFrom('198.51.100.17', '/menu-c')
      await viewFrom('2001:db8:4a:1::1', '/hours-a')
      await viewFrom('2001:db8:4a:ffff::2', '/hours-b')
      await viewFrom('2001:db8:4b::1', '/hours-c')

      // THEN: addresses in one /24, or one /48, give one identifier
      expect(await identifierOf('/menu-b')).toBe(await identifierOf('/menu-a'))
      expect(await identifierOf('/hours-b')).toBe(await identifierOf('/hours-a'))

      // AND: the identifier still depends on the network the visitor is on
      expect(await identifierOf('/menu-c')).not.toBe(await identifierOf('/menu-a'))
      expect(await identifierOf('/hours-c')).not.toBe(await identifierOf('/hours-a'))

      // GIVEN: the same app on the full profile
      await startServerWithSchema(
        { name: 'neighbourhood-cafe', analytics: { retentionDays: 30, profile: 'full' } },
        { env: { TRUSTED_PROXY_HOPS: '1' }, freshDatabase: true }
      )

      // WHEN: the two visitors of one /24 view a page again
      await viewFrom('203.0.113.17', '/menu-a')
      await viewFrom('203.0.113.201', '/menu-b')

      // THEN: they are two visitors, so the address is truncated only under
      // the audience-only profile
      expect(await identifierOf('/menu-b')).not.toBe(await identifierOf('/menu-a'))
    }
  )

  test(
    'API-ANALYTICS-COLLECT-021: page views, outbound clicks and short-link clicks count a session in the same 30-minute window on every app, so one visitor in one moment is one session across the three',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'

      interface Identifiers {
        readonly visitor_hash: string
        readonly session_hash: string
      }
      /** The identifiers of the one event of `eventType` the visitor left. */
      const identifiersOf = async (eventType: string): Promise<Identifiers> => {
        const query = `SELECT visitor_hash, session_hash FROM system.analytics_events WHERE event_type = '${eventType}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return (await executeQuery(query)).rows[0] as Identifiers
      }

      // GIVEN: an app on the full profile with a short link
      await startServerWithSchema({
        name: 'harbour-books',
        analytics: { profile: 'full' },
        links: [{ slug: 'spring', to: 'https://example.com/spring-sale' }],
      })

      // WHEN: one visitor views a page, clicks out of it and follows the
      // short link, all within the same second
      const headers = { 'User-Agent': firefox }
      const view = await request.post('/api/analytics/collect', {
        data: { p: '/pricing' },
        headers,
      })
      const click = await request.post('/api/analytics/click', {
        data: {
          href: 'https://partner.example/offer',
          hostname: 'partner.example',
          pagePath: '/pricing',
        },
        headers,
      })
      const link = await request.get('/l/spring', { maxRedirects: 0, headers })
      expect(view.status()).toBe(204)
      expect(click.status()).toBe(204)
      expect(link.status()).toBeGreaterThanOrEqual(300)
      expect(link.status()).toBeLessThan(400)

      // THEN: the three events name one visitor (the control: without it the
      // session comparison below could not tell a window from an identity)
      const viewIds = await identifiersOf('page_view')
      const clickIds = await identifiersOf('outbound_click')
      const linkIds = await identifiersOf('link_click')
      expect(clickIds.visitor_hash).toBe(viewIds.visitor_hash)
      expect(linkIds.visitor_hash).toBe(viewIds.visitor_hash)

      // AND: they fall in one session: every road counts the same window
      expect(viewIds.session_hash).toBe(linkIds.session_hash)
      expect(clickIds.session_hash).toBe(linkIds.session_hash)
    }
  )

  test(
    'API-ANALYTICS-COLLECT-022: a prerendered page sends no beacon until the visitor opens it, while a page loaded normally sends its page view at once',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with analytics on, and a browser in which every page
      // starts as a prerender the visitor has not opened yet. The tracker
      // reads `document.prerendering`; activation flips it and fires
      // `prerenderingchange`, which `window.__activate()` reproduces.
      await page.addInitScript(() => {
        let prerendering = true
        Object.defineProperty(Document.prototype, 'prerendering', {
          configurable: true,
          get: () => prerendering,
        })
        ;(window as unknown as { __activate: () => void }).__activate = () => {
          prerendering = false
          document.dispatchEvent(new Event('prerenderingchange'))
        }
      })
      const beacons: string[] = []
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          new URL(request.url()).pathname === '/api/analytics/collect'
        ) {
          beacons.push(request.postData() ?? '')
        }
      })
      await startServerWithSchema({
        name: 'prerender-analytics',
        analytics: true,
        pages: [
          {
            name: 'other',
            path: '/other',
            components: [{ type: 'text', element: 'h1', content: 'Other' }],
          },
        ],
      })

      // WHEN: the page is prerendered and left unopened
      await page.goto('/other')
      expect(await page.content()).toContain('/api/analytics/collect')
      await page.waitForTimeout(750)

      // THEN: no page view is sent
      expect(beacons).toHaveLength(0)

      // WHEN: the visitor opens it
      // THEN: its page view is sent, once
      await Promise.all([
        page.waitForRequest(
          (request) =>
            request.method() === 'POST' &&
            new URL(request.url()).pathname === '/api/analytics/collect',
          { timeout: 5000 }
        ),
        page.evaluate(() => (window as unknown as { __activate: () => void }).__activate()),
      ])
      await page.waitForTimeout(500)
      expect(beacons).toHaveLength(1)
      expect(beacons[0]).toContain('"p":"/other"')

      // WHEN: a page that is not a prerender loads
      const fresh = await page.context().newPage()
      const freshBeacon = fresh.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          new URL(request.url()).pathname === '/api/analytics/collect',
        { timeout: 5000 }
      )
      await fresh.addInitScript(() => {
        Object.defineProperty(Document.prototype, 'prerendering', {
          configurable: true,
          get: () => false,
        })
      })
      // A page opened from the context has no base URL: navigate to the served origin.
      await fresh.goto(new URL('/other', page.url()).href)

      // THEN: its page view is sent at once
      await freshBeacon
    }
  )

  test(
    'API-ANALYTICS-COLLECT-023: one address may record 120 page views a minute; past that the beacon still answers 204 and stores nothing, while another address keeps its own budget',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      /** Report one view of the sale page, as the reverse proxy forwards it. */
      const viewFrom = async (address: string): Promise<number> => {
        const response = await request.post('/api/analytics/collect', {
          data: { p: '/spring-sale', t: 'Spring Sale' },
          headers: { 'X-Forwarded-For': address },
        })
        return response.status()
      }

      // GIVEN: a shop behind one declared reverse proxy, so each visitor is
      // counted by the address the proxy forwards
      await startServerWithSchema(
        { name: 'corner-bookshop', analytics: FULL_ANALYTICS },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // WHEN: one address sends 120 page views within the minute
      for (let view = 0; view < BEACON_LIMIT_PER_MINUTE; view++) {
        expect(await viewFrom('203.0.113.17')).toBe(204)
      }

      // AND: the same address sends five more
      for (let view = 0; view < 5; view++) {
        // THEN: each still answers 204, so the visitor's page sees no error
        expect(await viewFrom('203.0.113.17')).toBe(204)
      }

      // AND: a visitor on another address views the same page
      expect(await viewFrom('198.51.100.40')).toBe(204)

      // THEN: the first 120 views and the other visitor's view are stored
      await expect
        .poll(() => countPageViews(executeQuery, '/spring-sale'), { timeout: 10_000 })
        .toBe(BEACON_LIMIT_PER_MINUTE + 1)

      // AND: the five over the limit never land, even given time to
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(await countPageViews(executeQuery, '/spring-sale')).toBe(BEACON_LIMIT_PER_MINUTE + 1)
    }
  )

  test(
    'APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001: should persist page-view event under SQLite engine',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Application booted on the zero-config SQLite engine with
      // analytics enabled — exercises the dialect-aware analytics-events
      // write path against `system_analytics_events` (sqlite naming) rather
      // than the Postgres `system.analytics_events` schema-prefixed table.
      await startServerWithSchema(
        {
          name: 'sqlite-analytics-collect',
          analytics: { profile: 'full' },
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: POST /api/analytics/collect with a realistic page-view payload
      const response = await request.post('/api/analytics/collect', {
        data: {
          p: '/sqlite-landing',
          t: 'SQLite Landing',
          r: 'https://duckduckgo.com/?q=sovrium+sqlite',
        },
      })

      // THEN: Returns 204 No Content — the SQLite write path accepted the row
      expect(response.status()).toBe(204)

      // AND: The row materializes in the sqlite `system_analytics_events`
      // table with the promoted columns + JSON properties.path. Use poll()
      // because the analytics write is fire-and-forget.
      await expect
        .poll(
          async () => {
            const result = await executeQuery(
              `SELECT COUNT(*) as count FROM system_analytics_events
               WHERE event_type = 'page_view'
                 AND json_extract(properties, '$.path') = '/sqlite-landing'`
            )
            return Number(result.rows[0]?.count ?? 0)
          },
          { timeout: 5000 }
        )
        .toBeGreaterThanOrEqual(1)

      const row = await executeQuery(
        `SELECT visitor_hash, session_hash,
                json_extract(properties, '$.path')           AS path,
                json_extract(properties, '$.title')          AS title,
                json_extract(properties, '$.referrerDomain') AS referrer_domain
         FROM system_analytics_events
         WHERE json_extract(properties, '$.path') = '/sqlite-landing'
         LIMIT 1`
      )

      // The promoted privacy primitives are non-null SHA-256-derived hashes
      // (64 hex chars) — the SQLite write path applies the same hashing
      // pipeline as Postgres.
      expect(row.rows[0]?.path).toBe('/sqlite-landing')
      expect(row.rows[0]?.title).toBe('SQLite Landing')
      expect(row.rows[0]?.referrer_domain).toBe('duckduckgo.com')
      expect(typeof row.rows[0]?.visitor_hash).toBe('string')
      expect(String(row.rows[0]?.visitor_hash).length).toBeGreaterThanOrEqual(16)
      expect(typeof row.rows[0]?.session_hash).toBe('string')
      expect(String(row.rows[0]?.session_hash).length).toBeGreaterThanOrEqual(16)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ANALYTICS-COLLECT-REGRESSION: page view collection works end-to-end',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with analytics enabled and auth
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { excludedPaths: ['/admin/*'], profile: 'full' },
      })

      await createAuthenticatedUser()

      await test.step('API-ANALYTICS-COLLECT-001: Return 204 on valid page view', async () => {
        const response = await request.post('/api/analytics/collect', {
          data: { p: '/about' },
        })
        expect(response.status()).toBe(204)
      })

      await test.step('API-ANALYTICS-COLLECT-002: Tracking script injected in pages', async () => {
        await page.goto('/')
        const html = await page.content()
        expect(html).toContain('<script')
        expect(html).toContain('/api/analytics/collect')
      })

      await test.step('API-ANALYTICS-COLLECT-022: a prerendered page sends no beacon until the visitor opens it', async () => {
        const prerender = await page.context().newPage()
        await prerender.addInitScript(() => {
          let prerendering = true
          Object.defineProperty(Document.prototype, 'prerendering', {
            configurable: true,
            get: () => prerendering,
          })
          ;(window as unknown as { __activate: () => void }).__activate = () => {
            prerendering = false
            document.dispatchEvent(new Event('prerenderingchange'))
          }
        })
        const beacons: string[] = []
        prerender.on('request', (sent) => {
          if (isPageViewBeacon(sent)) beacons.push(sent.postData() ?? '')
        })
        // A page opened from the context has no base URL: navigate to the served origin.
        await prerender.goto(new URL('/', page.url()).href)
        await prerender.waitForTimeout(750)
        expect(beacons).toHaveLength(0)
        await Promise.all([
          prerender.waitForRequest(isPageViewBeacon, { timeout: 5000 }),
          prerender.evaluate(() => (window as unknown as { __activate: () => void }).__activate()),
        ])
        await prerender.waitForTimeout(500)
        expect(beacons).toHaveLength(1)
        await prerender.close()
      })

      await test.step('API-ANALYTICS-COLLECT-004: No cookie, and a 64-character hexadecimal visitor identifier', async () => {
        const response = await request.post('/api/analytics/collect', {
          data: { p: '/hash-check' },
        })
        expect(response.status()).toBe(204)

        const setCookieHeader = response.headers()['set-cookie'] ?? ''
        expect(setCookieHeader).not.toContain('analytics')

        // Use poll() to wait for the fire-and-forget DB write to complete
        await expect
          .poll(
            async () => {
              const result = await executeQuery(`
                SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/hash-check'
              `)
              return result.rows.length
            },
            { timeout: 5000 }
          )
          .toBeGreaterThanOrEqual(1)
        const result = await executeQuery(`
          SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/hash-check'
        `)
        expect(result.rows[0].visitor_hash).toMatch(/^[a-f0-9]{64}$/)
      })

      await test.step('API-ANALYTICS-COLLECT-005: Device type parsed from UA', async () => {
        const mobileUA =
          'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1'
        await request.post('/api/analytics/collect', {
          data: { p: '/mobile-regression' },
          headers: { 'User-Agent': mobileUA },
        })

        // Use poll() to wait for the fire-and-forget DB write to complete
        await expect
          .poll(
            async () => {
              const result = await executeQuery(`
                SELECT properties->>'deviceType' as device_type FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mobile-regression'
              `)
              return result.rows.length
            },
            { timeout: 5000 }
          )
          .toBeGreaterThanOrEqual(1)
        const result = await executeQuery(`
          SELECT properties->>'deviceType' as device_type FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/mobile-regression'
        `)
        expect(result.rows[0].device_type).toBe('mobile')
      })

      await test.step('API-ANALYTICS-COLLECT-009: Referrer domain extracted', async () => {
        await request.post('/api/analytics/collect', {
          data: {
            p: '/referrer-regression',
            r: 'https://www.google.com/search?q=test',
          },
        })

        // Use poll() to wait for the fire-and-forget DB write to complete
        await expect
          .poll(
            async () => {
              const result = await executeQuery(`
                SELECT properties->>'referrerDomain' as referrer_domain FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/referrer-regression'
              `)
              return result.rows.length
            },
            { timeout: 5000 }
          )
          .toBeGreaterThanOrEqual(1)
        const result = await executeQuery(`
          SELECT properties->>'referrerDomain' as referrer_domain FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/referrer-regression'
        `)
        expect(result.rows[0].referrer_domain).toBe('google.com')
      })

      await test.step('API-ANALYTICS-COLLECT-013: Return 400 for missing path', async () => {
        const response = await request.post('/api/analytics/collect', {
          data: {},
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-ANALYTICS-COLLECT-011: Excluded paths not tracked', async () => {
        const response = await request.post('/api/analytics/collect', {
          data: { p: '/admin/dashboard' },
        })
        expect(response.status()).toBe(204)

        const result = await executeQuery(`
          SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/admin/dashboard'
        `)
        expect(Number(result.rows[0].count)).toBe(0)
      })

      // Helper: the collect write is fire-and-forget, so every read polls for
      // the row to land before asserting on it.
      const readEventProperty = async (path: string, property: string): Promise<string> => {
        const sql = `
          SELECT properties->>'${property}' AS value FROM system.analytics_events
          WHERE event_type = 'page_view' AND properties->>'path' = '${path}'
        `
        await expect
          .poll(async () => (await executeQuery(sql)).rows.length, { timeout: 5000 })
          .toBeGreaterThanOrEqual(1)
        return (await executeQuery(sql)).rows[0].value
      }

      await test.step('API-ANALYTICS-COLLECT-006 + API-ANALYTICS-COLLECT-007 + API-ANALYTICS-COLLECT-008: browser, OS and language are derived from the request headers', async () => {
        // One request carries a Chrome-on-macOS UA and a multi-entry
        // Accept-Language, so all three derivations are read off the SAME
        // stored row — a parser that dropped any one of them fails here.
        const chromeOnMac =
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        await request.post('/api/analytics/collect', {
          data: { p: '/ua-regression' },
          headers: {
            'User-Agent': chromeOnMac,
            'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8',
          },
        })

        expect(await readEventProperty('/ua-regression', 'browserName')).toBe('Chrome')
        expect(await readEventProperty('/ua-regression', 'osName')).toBe('macOS')
        // Only the highest-weighted tag is stored, not the whole header.
        expect(await readEventProperty('/ua-regression', 'language')).toBe('en-US')
      })

      await test.step('API-ANALYTICS-COLLECT-010: the five UTM payload keys land in their own properties', async () => {
        await request.post('/api/analytics/collect', {
          data: {
            p: '/utm-regression',
            us: 'newsletter',
            um: 'email',
            uc: 'spring-sale',
            ux: 'banner-top',
            ut: 'discount',
          },
        })

        expect(await readEventProperty('/utm-regression', 'utmSource')).toBe('newsletter')
        expect(await readEventProperty('/utm-regression', 'utmMedium')).toBe('email')
        expect(await readEventProperty('/utm-regression', 'utmCampaign')).toBe('spring-sale')
        expect(await readEventProperty('/utm-regression', 'utmContent')).toBe('banner-top')
        expect(await readEventProperty('/utm-regression', 'utmTerm')).toBe('discount')
      })

      // Counts the page views stored for one path (no poll: callers poll or
      // assert an absence after a positive control has landed).
      const countPath = async (path: string): Promise<number> =>
        Number(
          (
            await executeQuery(
              `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
            )
          ).rows[0].count
        )

      await test.step('API-ANALYTICS-COLLECT-016: in the object form too, a DNT:1 page view is never recorded', async () => {
        // This boot's `analytics` is an object setting other options.
        const suppressed = await request.post('/api/analytics/collect', {
          data: { p: '/dnt-default-object' },
          headers: { DNT: '1' },
        })
        const control = await request.post('/api/analytics/collect', {
          data: { p: '/dnt-default-object-control' },
        })
        expect(suppressed.status()).toBe(204)
        expect(control.status()).toBe(204)
        await expect.poll(() => countPath('/dnt-default-object-control'), { timeout: 5000 }).toBe(1)
        expect(await countPath('/dnt-default-object')).toBe(0)
      })

      await test.step('API-ANALYTICS-COLLECT-012: DNT:1 suppresses the write on the shorthand form too', async () => {
        // Its own boot, on the shorthand form. The step carries its OWN positive control — the same server,
        // same endpoint, WITHOUT the DNT header — so "no row" cannot pass
        // because collection was broken outright.
        await startServerWithSchema({
          name: 'dnt-regression',
          analytics: true,
        })

        const tracked = await request.post('/api/analytics/collect', {
          data: { p: '/dnt-control' },
        })
        expect(tracked.status()).toBe(204)
        expect(await readEventProperty('/dnt-control', 'path')).toBe('/dnt-control')

        const suppressed = await request.post('/api/analytics/collect', {
          data: { p: '/dnt-suppressed' },
          headers: { DNT: '1' },
        })
        expect(suppressed.status()).toBe(204)
        const count = await executeQuery(`
            SELECT COUNT(*) AS count FROM system.analytics_events
            WHERE event_type = 'page_view' AND properties->>'path' = '/dnt-suppressed'
          `)
        expect(Number(count.rows[0].count)).toBe(0)
      })

      await test.step('API-ANALYTICS-COLLECT-003: no tracking script is injected when analytics is disabled', async () => {
        // Needs its own boot (`analytics: false`). The positive control is
        // step API-ANALYTICS-COLLECT-002 above, which saw the script on an
        // analytics-enabled boot; the reachability control here is that the
        // page still renders its own body, so a 404 cannot satisfy the absence.
        await startServerWithSchema({ name: 'analytics-disabled-regression', analytics: false })

        const response = await page.goto('/')
        expect(response?.status()).toBe(200)
        const html = await page.content()
        expect(html).toContain('<body')
        expect(html).not.toContain('/api/analytics/collect')
      })

      await test.step('API-ANALYTICS-COLLECT-014: the collect endpoint 404s when analytics is not configured', async () => {
        // Reuses the `analytics: false` boot from the previous step — the
        // endpoint must not merely stop tracking, it must not exist.
        const response = await request.post('/api/analytics/collect', {
          data: { p: '/unconfigured' },
        })
        expect(response.status()).toBe(404)
      })

      // Its own analytics-only boot on a fresh database, so the single '/pricing'
      // row it counts is the at-limit one.
      await test.step('API-ANALYTICS-COLLECT-REGRESSION-2: the public collect endpoint refuses over-long values and records values at the limit', async () => {
        await startServerWithSchema({ name: 'test-app', analytics: true }, { freshDatabase: true })
      })

      await test.step('API-ANALYTICS-COLLECT-015: over-long fields are refused with 400, at-limit values are recorded whole', async () => {
        const oversizedTitle = await request.post('/api/analytics/collect', {
          data: { p: '/pricing', t: 'A'.repeat(1_000_000) },
        })
        expect(oversizedTitle.status()).toBe(400)
        const oversizedUtm = await request.post('/api/analytics/collect', {
          data: { p: '/pricing', uc: 'c'.repeat(257) },
        })
        expect(oversizedUtm.status()).toBe(400)

        const atLimit = await request.post('/api/analytics/collect', {
          data: { p: '/pricing', t: 'T'.repeat(512), us: 's'.repeat(256) },
        })
        expect(atLimit.status()).toBe(204)
        await expect
          .poll(
            async () => {
              const result = await executeQuery(
                `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/pricing'`
              )
              return Number(result.rows[0].count)
            },
            { timeout: 5000 }
          )
          .toBe(1)
      })

      await test.step('API-ANALYTICS-COLLECT-016 + API-ANALYTICS-COLLECT-017: under the shorthand, DNT:1 and Sec-GPC:1 store nothing while Sec-GPC:0 and no header are recorded', async () => {
        // Reuses the `analytics: true` boot above: both options at their defaults.
        const posts = await Promise.all([
          request.post('/api/analytics/collect', {
            data: { p: '/dnt-default-shorthand' },
            headers: { DNT: '1' },
          }),
          request.post('/api/analytics/collect', {
            data: { p: '/checkout' },
            headers: { 'Sec-GPC': '1' },
          }),
          request.post('/api/analytics/collect', {
            data: { p: '/blog/launch' },
            headers: { 'Sec-GPC': '0' },
          }),
          request.post('/api/analytics/collect', { data: { p: '/docs/install' } }),
        ])
        for (const response of posts) expect(response.status()).toBe(204)
        await expect.poll(() => countPath('/blog/launch'), { timeout: 5000 }).toBe(1)
        await expect.poll(() => countPath('/docs/install'), { timeout: 5000 }).toBe(1)
        expect(await countPath('/dnt-default-shorthand')).toBe(0)
        expect(await countPath('/checkout')).toBe(0)
      })

      // The properties of the one page view stored for a path, once it has landed.
      const propertiesAt = async (path: string): Promise<Record<string, unknown>> => {
        const query = `SELECT properties FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return (await executeQuery(query)).rows[0].properties as Record<string, unknown>
      }

      await test.step('API-ANALYTICS-COLLECT-018: the default audience-only profile stores the bare path, the referrer host and the device only, while profile: full stores the page view whole', async () => {
        // Reuses the `analytics: true` boot above: the profile left unset.
        const pageView = {
          p: '/plans?plan=pro&ref=newsletter-october',
          t: 'Plans for Jane Doe',
          r: 'https://www.google.com/search?q=sovrium+pricing',
          sw: 1440,
          sh: 900,
          us: 'newsletter',
          ut: 'self-hosted',
        }
        const firefox =
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:131.0) Gecko/20100101 Firefox/131.0'
        const headers = { 'User-Agent': firefox, 'Accept-Language': 'fr-FR,fr;q=0.9' }
        expect(
          (await request.post('/api/analytics/collect', { data: pageView, headers })).status()
        ).toBe(204)
        const kept = await propertiesAt('/plans')
        expect(kept['referrerDomain']).toBe('google.com')
        expect(kept['browserName']).toBe('Firefox')
        expect(kept['language']).toBe('fr-FR')
        for (const key of [
          'title',
          'referrerUrl',
          'utmSource',
          'utmTerm',
          'screenWidth',
          'screenHeight',
        ]) {
          expect(kept, key).not.toHaveProperty(key)
        }

        // The short link serves COLLECT-021 on this boot.
        await startServerWithSchema(
          {
            name: 'full-profile-shop',
            analytics: { profile: 'full' },
            links: [{ slug: 'spring', to: 'https://example.com/spring-sale' }],
          },
          { freshDatabase: true }
        )
        expect(
          (await request.post('/api/analytics/collect', { data: pageView, headers })).status()
        ).toBe(204)
        const whole = await propertiesAt('/plans?plan=pro&ref=newsletter-october')
        expect(whole['title']).toBe('Plans for Jane Doe')
        expect(whole['referrerUrl']).toBe('https://www.google.com/search?q=sovrium+pricing')
        expect(whole['utmTerm']).toBe('self-hosted')
        expect(whole['screenHeight']).toBe(900)
      })

      await test.step('API-ANALYTICS-COLLECT-021: page views, outbound clicks and short-link clicks count one session in the same 30-minute window', async () => {
        const headers = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Firefox/131.0' }
        expect(
          (
            await request.post('/api/analytics/collect', { data: { p: '/pricing' }, headers })
          ).status()
        ).toBe(204)
        expect(
          (
            await request.post('/api/analytics/click', {
              data: {
                href: 'https://partner.example/offer',
                hostname: 'partner.example',
                pagePath: '/pricing',
              },
              headers,
            })
          ).status()
        ).toBe(204)
        const link = await request.get('/l/spring', { maxRedirects: 0, headers })
        expect(link.status()).toBeGreaterThanOrEqual(300)
        expect(link.status()).toBeLessThan(400)

        const sessions = `SELECT event_type, visitor_hash, session_hash FROM system.analytics_events
          WHERE (event_type = 'page_view' AND properties->>'path' = '/pricing')
             OR event_type IN ('outbound_click', 'link_click')`
        await expect
          .poll(async () => (await executeQuery(sessions)).rows.length, { timeout: 5000 })
          .toBe(3)
        const rows = (await executeQuery(sessions)).rows as ReadonlyArray<{
          readonly visitor_hash: string
          readonly session_hash: string
        }>
        for (const row of rows) {
          expect(row.visitor_hash).toBe(rows[0]?.visitor_hash)
          expect(row.session_hash).toBe(rows[0]?.session_hash)
        }
      })

      await test.step('API-ANALYTICS-COLLECT-020: under the default profile several visitors on one network can count as one visitor, while profile: full keeps them apart', async () => {
        const chrome =
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
        const viewFrom = async (address: string, path: string): Promise<void> => {
          const response = await request.post('/api/analytics/collect', {
            data: { p: path },
            headers: { 'User-Agent': chrome, 'X-Forwarded-For': address },
          })
          expect(response.status()).toBe(204)
        }
        const identifierAt = async (path: string): Promise<string> => {
          const query = `SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
          await expect
            .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
            .toBe(1)
          return String((await executeQuery(query)).rows[0].visitor_hash)
        }

        await startServerWithSchema(
          { name: 'neighbourhood-cafe', analytics: { retentionDays: 30 } },
          { env: { TRUSTED_PROXY_HOPS: '1' }, freshDatabase: true }
        )
        await viewFrom('203.0.113.17', '/menu-a')
        await viewFrom('203.0.113.201', '/menu-b')
        await viewFrom('198.51.100.17', '/menu-c')
        await viewFrom('2001:db8:4a:1::1', '/hours-a')
        await viewFrom('2001:db8:4a:ffff::2', '/hours-b')
        await viewFrom('2001:db8:4b::1', '/hours-c')
        expect(await identifierAt('/menu-b')).toBe(await identifierAt('/menu-a'))
        expect(await identifierAt('/hours-b')).toBe(await identifierAt('/hours-a'))
        expect(await identifierAt('/menu-c')).not.toBe(await identifierAt('/menu-a'))
        expect(await identifierAt('/hours-c')).not.toBe(await identifierAt('/hours-a'))

        await startServerWithSchema(
          { name: 'neighbourhood-cafe', analytics: { retentionDays: 30, profile: 'full' } },
          { env: { TRUSTED_PROXY_HOPS: '1' }, freshDatabase: true }
        )
        await viewFrom('203.0.113.17', '/menu-a')
        await viewFrom('203.0.113.201', '/menu-b')
        expect(await identifierAt('/menu-b')).not.toBe(await identifierAt('/menu-a'))
      })

      await test.step('API-ANALYTICS-COLLECT-023: one address may record 120 page views a minute; past that the beacon still answers 204 and stores nothing, while another address keeps its own budget', async () => {
        // The boot above: one declared reverse proxy, so each visitor is
        // counted by the address the proxy forwards. Two fresh addresses.
        const viewFrom = async (address: string): Promise<number> => {
          const response = await request.post('/api/analytics/collect', {
            data: { p: '/spring-sale', t: 'Spring Sale' },
            headers: { 'X-Forwarded-For': address },
          })
          return response.status()
        }
        for (let view = 0; view < BEACON_LIMIT_PER_MINUTE + 5; view++) {
          expect(await viewFrom('192.0.2.50')).toBe(204)
        }
        expect(await viewFrom('192.0.2.51')).toBe(204)
        await expect
          .poll(() => countPageViews(executeQuery, '/spring-sale'), { timeout: 10_000 })
          .toBe(BEACON_LIMIT_PER_MINUTE + 1)
        await new Promise((resolve) => setTimeout(resolve, 1500))
        expect(await countPageViews(executeQuery, '/spring-sale')).toBe(BEACON_LIMIT_PER_MINUTE + 1)
      })

      await test.step('API-ANALYTICS-COLLECT-017: a Sec-GPC:1 page view is never recorded, while Sec-GPC:0 is', async () => {
        const signalled = await request.post('/api/analytics/collect', {
          data: { p: '/checkout-gpc' },
          headers: { 'Sec-GPC': '1' },
        })
        const zero = await request.post('/api/analytics/collect', {
          data: { p: '/checkout-gpc-zero' },
          headers: { 'Sec-GPC': '0' },
        })
        expect(signalled.status()).toBe(204)
        expect(zero.status()).toBe(204)
        await expect.poll(() => countPath('/checkout-gpc-zero'), { timeout: 5000 }).toBe(1)
        expect(await countPath('/checkout-gpc')).toBe(0)
      })

      // The visitor identifier stored with the one page view of a path, once it has landed.
      const identifierOf = async (path: string): Promise<string> => {
        const query = `SELECT visitor_hash FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return String((await executeQuery(query)).rows[0].visitor_hash)
      }

      await test.step('API-ANALYTICS-COLLECT-019: one identifier per visitor within a day, and a new one after a restart, on both profiles', async () => {
        const safari =
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
        for (const profile of ['audience-only', 'full'] as const) {
          // Restarting is the subject, so each boot is a real one.
          const app = { name: 'harbour-books', analytics: { profile } }
          await startServerWithSchema(app, { freshDatabase: true })
          for (const path of [`/catalogue-${profile}`, `/basket-${profile}`]) {
            await request.post('/api/analytics/collect', {
              data: { p: path },
              headers: { 'User-Agent': safari },
            })
          }
          const first = await identifierOf(`/catalogue-${profile}`)
          expect(first, profile).toMatch(/^[a-f0-9]{64}$/)
          expect(await identifierOf(`/basket-${profile}`), profile).toBe(first)

          await startServerWithSchema(app)
          await request.post('/api/analytics/collect', {
            data: { p: `/checkout-${profile}` },
            headers: { 'User-Agent': safari },
          })
          const afterRestart = await identifierOf(`/checkout-${profile}`)
          expect(afterRestart, profile).toMatch(/^[a-f0-9]{64}$/)
          expect(afterRestart, profile).not.toBe(first)
        }
      })

      await test.step('APP-ANALYTICS-COLLECT-PAGE-VIEWS-SQLITE-001: the collect write lands in system_analytics_events under SQLite', async () => {
        // Own boot for the SQLite lane. Reading through `json_extract` on the
        // flat `system_analytics_events` table is what distinguishes this from
        // the Postgres `system.analytics_events` + JSONB path above.
        await startServerWithSchema(
          { name: 'sqlite-analytics-collect-regression', analytics: { profile: 'full' } },
          { databaseEngine: 'sqlite' }
        )

        const response = await request.post('/api/analytics/collect', {
          data: {
            p: '/sqlite-landing',
            t: 'SQLite Landing',
            r: 'https://duckduckgo.com/?q=sovrium+sqlite',
          },
        })
        expect(response.status()).toBe(204)

        const rowSql = `
            SELECT visitor_hash,
                   json_extract(properties, '$.path')           AS path,
                   json_extract(properties, '$.title')          AS title,
                   json_extract(properties, '$.referrerDomain') AS referrer_domain
            FROM system_analytics_events
            WHERE json_extract(properties, '$.path') = '/sqlite-landing'
            LIMIT 1
          `
        // The write is fire-and-forget, so poll for the row to land.
        await expect
          .poll(async () => (await executeQuery(rowSql)).rows.length, { timeout: 5000 })
          .toBeGreaterThanOrEqual(1)

        const row = (await executeQuery(rowSql)).rows[0]
        expect(row.path).toBe('/sqlite-landing')
        expect(row.title).toBe('SQLite Landing')
        expect(row.referrer_domain).toBe('duckduckgo.com')
        // The same visitor identifier as the Postgres path.
        expect(row.visitor_hash).toMatch(/^[a-f0-9]{64}$/)
      })
    }
  )
})
