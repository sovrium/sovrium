/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { Page, Request } from '@playwright/test'

/** The page-view beacon the tracker sends, whatever transport it used. */
const isCollectBeacon = (request: Request): boolean =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/analytics/collect'

/** Counts every page-view beacon the page sends from now on. */
const countCollectBeacons = (page: Page): { readonly count: () => number } => {
  let sent = 0
  page.on('request', (request) => {
    if (isCollectBeacon(request)) sent += 1
  })
  return { count: () => sent }
}

/**
 * E2E Tests for Analytics Configuration
 *
 * Source: specs/app/analytics/config.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (11 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 *
 * NOTE: These app-level tests verify schema parsing, page behavior, and DB state
 * directly — they do NOT use analytics API endpoints.
 */

/** Run `sovrium validate` over a config literal and return its exit code. */
const validate = async (config: object): Promise<number | null> =>
  (await validateReport(config)).exitCode

/** `sovrium validate` on `config`: its exit code and what it printed to stderr. */
const validateReport = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** The three analytics options the engine decides itself, each with its behaviour. */
const REMOVED_ANALYTICS_OPTIONS = [
  { option: { sessionTimeout: 15 }, key: 'sessionTimeout', fixed: '30 minutes' },
  { option: { respectDoNotTrack: false }, key: 'respectDoNotTrack', fixed: 'never recorded' },
  {
    option: { respectGlobalPrivacyControl: false },
    key: 'respectGlobalPrivacyControl',
    fixed: 'never recorded',
  },
] as const

/** The one analytics purpose that holds the built-in tracker back until the visitor accepts. */
const analyticsConsent = {
  purposes: [
    {
      id: 'analytics',
      label: 'Audience measurement',
      description: 'Counts visits to see which pages help our readers.',
    },
  ],
  policyHref: '/privacy',
} as const

test.describe('US-ANALYTICS-PAGE-ANALYTICS-001: Analytics Configuration', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-ANALYTICS-CONFIG-001: should enable analytics by default when analytics property exists',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App schema with analytics enabled via shorthand
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: Server starts and page is visited
      await page.goto('/')
      const html = await page.content()

      // THEN: Analytics is enabled (tracking script injected)
      expect(html).toContain('/api/analytics/collect')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-002: should disable analytics when set to false',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App schema with analytics disabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: false,
      })

      // WHEN: Server starts and page is visited
      await page.goto('/')
      const html = await page.content()

      // THEN: No tracking script injected
      expect(html).not.toContain('/api/analytics/collect')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-003: should default retentionDays to 365 when not specified',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: App schema with analytics enabled but no retentionDays specified
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })

      await createAuthenticatedUser()

      // Insert a page view from 364 days ago (within default 365-day retention)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES ('page_view', 'hash_recent', '{"path": "/within-retention", "title": "Within Retention"}'::jsonb, NOW() - INTERVAL '364 days')
      `)

      // Insert a page view from 366 days ago (beyond default 365-day retention)
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
        VALUES ('page_view', 'hash_old', '{"path": "/beyond-retention", "title": "Beyond Retention"}'::jsonb, NOW() - INTERVAL '366 days')
      `)

      // AND: A page visit deletes nothing: retention runs only in the daily sweep
      await page.goto('/')
      const beforeSweep = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/beyond-retention'
      `)
      expect(Number(beforeSweep.rows[0].count)).toBe(1)

      // WHEN: The daily retention sweep runs
      const sweep = await request.post('/api/internal/analytics/retention-due', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(sweep.status()).toBe(200)

      // THEN: The 364-day-old record is preserved (within 365-day default retention)
      const recentResult = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/within-retention'
      `)
      expect(Number(recentResult.rows[0].count)).toBe(1)

      // AND: The 366-day-old record is purged (beyond 365-day default retention)
      const oldResult = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/beyond-retention'
      `)
      expect(Number(oldResult.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-004: should reject retentionDays below 1',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: App schema with analytics.retentionDays = 0
      // WHEN: Server attempts to start
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          analytics: { retentionDays: 0 },
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-005: should reject retentionDays above 730',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: App schema with analytics.retentionDays = 731
      // WHEN: Server attempts to start
      // THEN: Schema validation fails
      await expect(
        startServerWithSchema({
          name: 'test-app',
          analytics: { retentionDays: 731 },
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-006: the tracker a page inlines carries no session window and no privacy flag, since both are the server rules on every app',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App schema with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: Server starts and page is visited
      await page.goto('/')
      const html = await page.content()

      // THEN: Tracking script is injected
      expect(html).toContain('/api/analytics/collect')

      // AND: it declares no session window and no flag that could turn a
      // privacy signal off: the server counts a 30-minute session and the
      // tracker honours both signals unconditionally
      expect(html).not.toMatch(/sessionTimeout\s*=/)
      expect(html).not.toMatch(/var D=(true|false)/)
      expect(html).not.toMatch(/var G=(true|false)/)
      expect(html).toContain('navigator.doNotTrack==="1"')
      expect(html).toContain('navigator.globalPrivacyControl===true')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-007: validation refuses analytics.sessionTimeout, saying a session is always 30 minutes',
    { tag: ['@spec', '@domain:analytics'] },
    async () => {
      // GIVEN: a config written for an older release, with a 15-minute session window
      // WHEN: the config is validated
      const refused = await validateReport({ name: 'a', analytics: { sessionTimeout: 15 } })

      // THEN: it is refused, naming the key and the fixed 30-minute session
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('`sessionTimeout` has been removed')
      expect(refused.stderr).toContain('30 minutes')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-008: validation refuses analytics.respectDoNotTrack and analytics.respectGlobalPrivacyControl, saying either signal is never recorded',
    { tag: ['@spec', '@domain:analytics'] },
    async () => {
      for (const key of ['respectDoNotTrack', 'respectGlobalPrivacyControl'] as const) {
        // GIVEN: a config written for an older release that turns the signal off
        // WHEN: the config is validated
        const refused = await validateReport({ name: 'a', analytics: { [key]: false } })

        // THEN: it is refused, naming the key and saying the visitor is never recorded
        expect(refused.exitCode, key).toBe(1)
        expect(refused.stderr).toContain(`\`${key}\` has been removed`)
        expect(refused.stderr).toContain('never recorded')
      }
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-009: should accept excludedPaths with glob patterns',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: App schema with analytics.excludedPaths = ['/admin/*', '/api/*']
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: {
          excludedPaths: ['/admin/*', '/api/*'],
        },
      })

      await createAuthenticatedUser()

      // WHEN: Server starts and a non-excluded page is visited
      await page.goto('/')

      // THEN: App starts successfully and non-excluded page view is recorded
      const result = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/'
      `)
      expect(Number(result.rows[0].count)).toBeGreaterThanOrEqual(1)

      // AND: Excluded paths should not have records in DB
      // (This is verified by the tracking script filtering client-side)
      const excludedResult = await executeQuery(`
        SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' LIKE '/admin/%'
      `)
      expect(Number(excludedResult.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-010: the served tracker stops for a Do Not Track or Global Privacy Control browser with no flag that could turn the check off',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: App schema with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        analytics: true,
      })

      // WHEN: the served tracker is fetched
      const script = await (await request.get('/assets/analytics.js')).text()

      // THEN: it checks both signals unconditionally, and carries no flag
      expect(script).toContain('navigator.doNotTrack==="1"')
      expect(script).toContain('navigator.globalPrivacyControl===true')
      expect(script).not.toMatch(/\bD=(true|false)/)
      expect(script).not.toMatch(/\bG=(true|false)/)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-013: the served tracker is the same on an app that leaves analytics at its defaults and on one that sets every option it still has',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an app with analytics at its defaults
      await startServerWithSchema({ name: 'test-app', analytics: true })
      const defaulted = await (await request.get('/assets/analytics.js')).text()

      // WHEN: the same app sets every option analytics still takes
      await startServerWithSchema({
        name: 'test-app',
        analytics: { retentionDays: 90, excludedPaths: ['/admin/*'], profile: 'full' },
      })
      const configured = await (await request.get('/assets/analytics.js')).text()

      // THEN: the privacy check is the same in both: no option reaches it
      expect(configured).toContain('navigator.doNotTrack==="1"')
      expect(configured).toBe(defaulted)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-014: the tracker a page inlines sends nothing from a Do Not Track browser, on a page and on the not-found page, while an ordinary browser sends its page view',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics on
      await startServerWithSchema({ name: 'dnt-tracker', analytics: true })
      const beacons = countCollectBeacons(page)

      // AND: an ordinary browser sends its page view (positive control: the
      // beacon is observable on this boot)
      await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])

      // WHEN: the browser reports the signal to scripts. No request header is
      // sent, so only the tracker's own check can keep the beacon from leaving.
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1' })
      })
      const before = beacons.count()
      await page.goto('/')
      await page.goto('/no-such-page')
      await page.waitForTimeout(750)

      // THEN: neither the page nor the not-found page sends a page view
      expect(beacons.count() - before).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-015: the tracker a page inlines sends nothing from a Global Privacy Control browser, on a page and on the not-found page, while an ordinary browser sends its page view',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: analytics on
      await startServerWithSchema({ name: 'gpc-tracker', analytics: true })
      const beacons = countCollectBeacons(page)

      // AND: an ordinary browser sends its page view (positive control: the
      // beacon is observable on this boot)
      await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])

      // WHEN: the browser reports the signal to scripts. No request header is
      // sent, so only the tracker's own check can keep the beacon from leaving.
      await page.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })
      })
      const before = beacons.count()
      await page.goto('/')
      await page.goto('/no-such-page')
      await page.waitForTimeout(750)

      // THEN: neither the page nor the not-found page sends a page view
      expect(beacons.count() - before).toBe(0)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-016: should store page views under the audience-only profile when profile is left unset, in the shorthand and the object form alike, and store every field once profile is full',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // A campaign-tagged page view with a title and a screen size: the fields
      // the two profiles disagree about.
      const campaignView = {
        p: '/spring-offer',
        t: 'Spring offer for Marc Petit',
        sw: 390,
        sh: 844,
        us: 'partner-newsletter',
        uc: 'spring-2027',
      }

      /** The stored properties of the one page view, once it has landed. */
      const storedProperties = async (): Promise<Record<string, unknown>> => {
        const query = `SELECT properties FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/spring-offer'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return (await executeQuery(query)).rows[0].properties as Record<string, unknown>
      }

      for (const [label, analytics] of [
        ['shorthand', true],
        ['object without profile', { retentionDays: 90 }],
        ['explicit audience-only', { profile: 'audience-only' }],
      ] as const) {
        // GIVEN: analytics on, the profile left unset or set to its default
        await startServerWithSchema({ name: 'spring-shop', analytics }, { freshDatabase: true })

        // WHEN: a visitor reports the campaign page view
        const response = await request.post('/api/analytics/collect', { data: campaignView })
        expect(response.status(), label).toBe(204)

        // THEN: the page is counted, without its campaign, title or screen size
        const properties = await storedProperties()
        expect(properties['path'], label).toBe('/spring-offer')
        expect(properties, label).not.toHaveProperty('utmSource')
        expect(properties, label).not.toHaveProperty('utmCampaign')
        expect(properties, label).not.toHaveProperty('title')
        expect(properties, label).not.toHaveProperty('screenWidth')
      }

      // GIVEN: the one line that restores every field
      await startServerWithSchema(
        { name: 'spring-shop', analytics: { profile: 'full' } },
        { freshDatabase: true }
      )

      // WHEN: the same page view is reported
      await request.post('/api/analytics/collect', { data: campaignView })

      // THEN: the campaign, title and screen size are stored as sent
      const properties = await storedProperties()
      expect(properties['utmSource']).toBe('partner-newsletter')
      expect(properties['utmCampaign']).toBe('spring-2027')
      expect(properties['title']).toBe('Spring offer for Marc Petit')
      expect(properties['screenWidth']).toBe(390)
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-011: should start successfully without analytics property',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App schema with no analytics property at all
      await startServerWithSchema({
        name: 'test-app',
      })

      // WHEN: Server starts
      await page.goto('/')
      const html = await page.content()

      // THEN: App starts successfully, no tracking script injected
      expect(html).not.toContain('/api/analytics/collect')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-017: should send a first page view with no banner under either profile without an analytics purpose, and none before acceptance under either profile with one',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ browser, page, startServerWithSchema }) => {
      for (const profile of ['audience-only', 'full'] as const) {
        // GIVEN: analytics under this profile, with no analytics purpose
        await startServerWithSchema({ name: 'test-app', analytics: { profile } })

        // WHEN: a first-time visitor opens a page
        // THEN: a page view is sent, and no banner is drawn
        await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])
        await expect(page.locator('[data-consent-banner]'), profile).toHaveCount(0)

        // GIVEN: the same profile with an analytics purpose declared
        await startServerWithSchema({
          name: 'test-app',
          analytics: { profile },
          consent: analyticsConsent,
        })

        // WHEN: another first-time visitor opens a page
        const context = await browser.newContext()
        const tab = await context.newPage()
        const beacons = countCollectBeacons(tab)
        await tab.goto(new URL('/', page.url()).toString())
        await tab.waitForTimeout(750)

        // THEN: the banner asks and nothing is sent before acceptance
        await expect(tab.locator('[data-consent-banner]'), profile).toHaveCount(1)
        expect(beacons.count(), profile).toBe(0)
        await context.close()
      }
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-018: an excluded path written with a language prefix drops the tracker from that language only, and one written without a prefix drops it from every language',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      const languages = {
        default: 'en',
        supported: [
          { code: 'en', label: 'English' },
          { code: 'fr', label: 'Français' },
        ],
      }
      const pages = [
        {
          name: 'diagnostic',
          path: { en: '/diagnostic', fr: '/diagnostic' },
          components: [{ type: 'text' as const, element: 'h1' as const, content: 'Diagnostic' }],
        },
        {
          name: 'pricing',
          path: { en: '/pricing', fr: '/tarifs' },
          components: [{ type: 'text' as const, element: 'h1' as const, content: 'Pricing' }],
        },
      ]
      /** Whether the page served at `path` carries the tracker. */
      const carriesTracker = async (path: string): Promise<boolean> => {
        const response = await page.goto(path)
        expect(response?.status(), path).toBe(200)
        return (await page.content()).includes('/api/analytics/collect')
      }

      // GIVEN: a bilingual app excluding the English diagnostic page only
      await startServerWithSchema({
        name: 'bilingual-diagnostic',
        languages,
        analytics: { excludedPaths: ['/en/diagnostic'] },
        pages,
      })

      // WHEN: a visitor opens each page in each language
      // THEN: the English diagnostic page has no tracker
      expect(await carriesTracker('/en/diagnostic')).toBe(false)

      // AND: the French page, which matches no pattern, keeps it
      expect(await carriesTracker('/fr/diagnostic')).toBe(true)

      // AND (control): a page no pattern names keeps it in both languages
      expect(await carriesTracker('/en/pricing')).toBe(true)
      expect(await carriesTracker('/fr/tarifs')).toBe(true)

      // GIVEN: the same app excluding the diagnostic page by a pattern that
      // names no language
      await startServerWithSchema(
        {
          name: 'bilingual-diagnostic',
          languages,
          analytics: { excludedPaths: ['/diagnostic'] },
          pages,
        },
        { freshDatabase: true }
      )

      // THEN: the page has no tracker in either language
      expect(await carriesTracker('/en/diagnostic')).toBe(false)
      expect(await carriesTracker('/fr/diagnostic')).toBe(false)
      expect(await carriesTracker('/fr/tarifs')).toBe(true)

      // AND: a page view posted for either language of it records nothing,
      // while one posted afterwards for a page no pattern names is recorded
      // (the control, and the barrier the absences are read behind)
      for (const p of ['/en/diagnostic', '/fr/diagnostic', '/fr/contact']) {
        const response = await request.post('/api/analytics/collect', { data: { p } })
        expect(response.status(), p).toBe(204)
      }
      const recordedPaths = async (): Promise<readonly string[]> =>
        (
          await executeQuery(
            `SELECT properties->>'path' AS path FROM system.analytics_events WHERE event_type = 'page_view'`
          )
        ).rows.map((row) => String(row.path))
      await expect.poll(recordedPaths, { timeout: 5000 }).toContain('/fr/contact')
      expect(await recordedPaths()).not.toContain('/en/diagnostic')
      expect(await recordedPaths()).not.toContain('/fr/diagnostic')
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-019: an excluded path written with several stars is judged at once on a long path, and still drops the events it matches',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: analytics leaving out the pages whose path holds two "a" before a final "b"
      await startServerWithSchema({
        name: 'notebook-shop',
        analytics: { excludedPaths: ['/*a*a*b'] },
      })
      const stored = async (path: string): Promise<number> =>
        Number(
          (
            await executeQuery(
              `SELECT COUNT(*) AS count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = $1`,
              [path]
            )
          ).rows[0].count
        )

      // WHEN: a visit is reported for a path of 2,041 characters the pattern does not match
      const long = `/${'a'.repeat(2040)}`
      const started = Date.now()
      const answered = await request.post('/api/analytics/collect', { data: { p: long } })
      const tookMs = Date.now() - started

      // THEN: it is answered at once and stored
      expect(answered.status()).toBe(204)
      expect(tookMs).toBeLessThan(1000)
      await expect.poll(() => stored(long), { timeout: 5000 }).toBe(1)

      // WHEN: visits are reported on a page the pattern matches and on one it does not
      const excluded = '/catalogue/a5-notebooks/kraft-b'
      const kept = '/catalogue/notebooks'
      expect(
        (await request.post('/api/analytics/collect', { data: { p: excluded } })).status()
      ).toBe(204)
      expect((await request.post('/api/analytics/collect', { data: { p: kept } })).status()).toBe(
        204
      )

      // THEN: the matched page is dropped and the other is stored
      await expect.poll(() => stored(kept), { timeout: 5000 }).toBe(1)
      expect(await stored(excluded)).toBe(0)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'APP-ANALYTICS-CONFIG-REGRESSION: analytics configuration validates and app starts',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      /** Every page-view path stored so far. */
      const recordedPaths = async (): Promise<readonly string[]> =>
        (
          await executeQuery(
            `SELECT properties->>'path' AS path FROM system.analytics_events WHERE event_type = 'page_view'`
          )
        ).rows.map((row) => String(row.path))

      await test.step('APP-ANALYTICS-CONFIG-011: App starts without analytics property', async () => {
        // Start server without analytics — should succeed
        await startServerWithSchema({
          name: 'test-app',
        })

        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('/api/analytics/collect')
      })

      await test.step('APP-ANALYTICS-CONFIG-001: Analytics enabled by default when property exists', async () => {
        // Start server with analytics: true — tracking should be active
        await startServerWithSchema({
          name: 'test-app',
          analytics: true,
        })

        await page.goto('/')
        const html = await page.content()
        expect(html).toContain('/api/analytics/collect')
      })

      await test.step('APP-ANALYTICS-CONFIG-006: the inlined tracker carries no session window and no privacy flag', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            analytics: true,
          },
          { reuseIfSame: true }
        )

        await page.goto('/')
        const html = await page.content()
        expect(html).toContain('/api/analytics/collect')
        expect(html).not.toMatch(/sessionTimeout\s*=/)
        expect(html).not.toMatch(/var D=(true|false)/)
        expect(html).toContain('navigator.globalPrivacyControl===true')
      })

      await test.step('APP-ANALYTICS-CONFIG-003: Default retentionDays to 365', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            analytics: true,
          },
          { reuseIfSame: true }
        )

        // Two rows straddling the default 365-day boundary. The 364-day row is the
        // positive control: a cleanup that simply truncated the table would satisfy
        // the purge assertion below on its own.
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES ('page_view', 'hash_recent_rg', '{"path": "/rg-within-retention", "title": "Within"}'::jsonb, NOW() - INTERVAL '364 days')
        `)
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, visitor_hash, properties, timestamp)
          VALUES ('page_view', 'hash_old_rg', '{"path": "/rg-beyond-retention", "title": "Beyond"}'::jsonb, NOW() - INTERVAL '366 days')
        `)

        // The daily retention sweep, run on demand.
        const sweep = await request.post('/api/internal/analytics/retention-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(sweep.status()).toBe(200)

        const recent = await executeQuery(`
          SELECT COUNT(*) as count FROM system.analytics_events WHERE properties->>'path' = '/rg-within-retention'
        `)
        expect(Number(recent.rows[0].count)).toBe(1)

        const old = await executeQuery(`
          SELECT COUNT(*) as count FROM system.analytics_events WHERE properties->>'path' = '/rg-beyond-retention'
        `)
        expect(Number(old.rows[0].count)).toBe(0)
      })

      // The stored properties of the one page view of a path, once it has landed.
      const propertiesOf = async (path: string): Promise<Record<string, unknown>> => {
        const query = `SELECT properties FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '${path}'`
        await expect
          .poll(async () => (await executeQuery(query)).rows.length, { timeout: 5000 })
          .toBe(1)
        return (await executeQuery(query)).rows[0].properties as Record<string, unknown>
      }

      await test.step('APP-ANALYTICS-CONFIG-016: the shorthand stores audience fields only, and profile: full stores every field', async () => {
        await startServerWithSchema({ name: 'test-app', analytics: true }, { reuseIfSame: true })
        const campaignView = { t: 'Spring offer for Marc Petit', sw: 390, us: 'partner-newsletter' }
        await request.post('/api/analytics/collect', {
          data: { p: '/spring-offer', ...campaignView },
        })
        const minimised = await propertiesOf('/spring-offer')
        expect(minimised['path']).toBe('/spring-offer')
        expect(minimised).not.toHaveProperty('utmSource')
        expect(minimised).not.toHaveProperty('title')
        expect(minimised).not.toHaveProperty('screenWidth')

        await startServerWithSchema({ name: 'test-app', analytics: { profile: 'full' } })
        await request.post('/api/analytics/collect', {
          data: { p: '/spring-full', ...campaignView },
        })
        const whole = await propertiesOf('/spring-full')
        expect(whole['utmSource']).toBe('partner-newsletter')
        expect(whole['title']).toBe('Spring offer for Marc Petit')
        expect(whole['screenWidth']).toBe(390)
      })

      await test.step('APP-ANALYTICS-CONFIG-010 + APP-ANALYTICS-CONFIG-013: the served tracker checks both signals with no flag, whatever the options', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            analytics: true,
          },
          { reuseIfSame: true }
        )
        const defaulted = await (await request.get('/assets/analytics.js')).text()
        expect(defaulted).toContain('navigator.doNotTrack==="1"')
        expect(defaulted).not.toMatch(/\bD=(true|false)/)

        await startServerWithSchema({
          name: 'test-app',
          analytics: { retentionDays: 90, excludedPaths: ['/admin/*'], profile: 'full' },
        })
        const configured = await (await request.get('/assets/analytics.js')).text()
        expect(configured).toBe(defaulted)
      })

      await test.step('APP-ANALYTICS-CONFIG-002: Analytics disabled with false', async () => {
        // Start server with analytics: false — tracking should be inactive
        await startServerWithSchema({
          name: 'test-app',
          analytics: false,
        })

        await page.goto('/')
        const html = await page.content()
        expect(html).not.toContain('/api/analytics/collect')
      })

      await test.step('APP-ANALYTICS-CONFIG-009: Excluded paths with glob patterns', async () => {
        // Start server with excludedPaths — verify non-excluded pages are tracked
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          analytics: { excludedPaths: ['/admin/*'] },
        })

        await createAuthenticatedUser()

        // Visit a non-excluded page
        await page.goto('/')

        // Verify page view is recorded in database
        // Use poll() to wait for the fire-and-forget DB write to complete
        await expect
          .poll(
            async () => {
              const result = await executeQuery(`
                SELECT COUNT(*) as count FROM system.analytics_events WHERE event_type = 'page_view' AND properties->>'path' = '/'
              `)
              return Number(result.rows[0].count)
            },
            { timeout: 5000 }
          )
          .toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-ANALYTICS-CONFIG-018: an excluded path written with a language prefix drops the tracker from that language only, and one written without a prefix drops it from every language', async () => {
        await startServerWithSchema(
          {
            name: 'bilingual-diagnostic',
            languages: {
              default: 'en',
              supported: [
                { code: 'en', label: 'English' },
                { code: 'fr', label: 'Français' },
              ],
            },
            analytics: { excludedPaths: ['/en/diagnostic', '/pricing'] },
            pages: [
              {
                name: 'diagnostic',
                path: { en: '/diagnostic', fr: '/diagnostic' },
                components: [{ type: 'text', element: 'h1', content: 'Diagnostic' }],
              },
              {
                name: 'pricing',
                path: { en: '/pricing', fr: '/pricing' },
                components: [{ type: 'text', element: 'h1', content: 'Pricing' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const [path, tracked] of [
          ['/en/diagnostic', false],
          ['/fr/diagnostic', true],
          ['/en/pricing', false],
          ['/fr/pricing', false],
        ] as const) {
          const response = await page.goto(path)
          expect(response?.status(), path).toBe(200)
          expect((await page.content()).includes('/api/analytics/collect'), path).toBe(tracked)
        }
        // The collector drops the same paths; a page no pattern names is the
        // control, and the barrier the absences are read behind.
        for (const p of ['/fr/pricing', '/en/diagnostic', '/fr/contact']) {
          expect((await request.post('/api/analytics/collect', { data: { p } })).status(), p).toBe(
            204
          )
        }
        await expect.poll(recordedPaths, { timeout: 5000 }).toContain('/fr/contact')
        expect(await recordedPaths()).not.toContain('/fr/pricing')
        expect(await recordedPaths()).not.toContain('/en/diagnostic')
      })

      await test.step('APP-ANALYTICS-CONFIG-019: an excluded path written with several stars is judged at once on a long path, and still drops the events it matches', async () => {
        await startServerWithSchema(
          { name: 'notebook-shop', analytics: { excludedPaths: ['/*a*a*b'] } },
          { freshDatabase: true }
        )
        const long = `/${'a'.repeat(2040)}`
        const started = Date.now()
        const answered = await request.post('/api/analytics/collect', { data: { p: long } })
        const tookMs = Date.now() - started
        expect(answered.status()).toBe(204)
        expect(tookMs).toBeLessThan(1000)
        await expect.poll(recordedPaths, { timeout: 5000 }).toContain(long)

        const excluded = '/catalogue/a5-notebooks/kraft-b'
        const kept = '/catalogue/notebooks'
        for (const p of [excluded, kept]) {
          expect((await request.post('/api/analytics/collect', { data: { p } })).status(), p).toBe(
            204
          )
        }
        await expect.poll(recordedPaths, { timeout: 5000 }).toContain(kept)
        expect(await recordedPaths()).not.toContain(excluded)
      })

      await test.step('APP-ANALYTICS-CONFIG-015 + APP-ANALYTICS-CONFIG-014: the inlined tracker sends nothing from a Global Privacy Control or Do Not Track browser', async () => {
        // A page of its own per signal: an init script cannot be removed, and
        // the override must not reach the steps sharing `page`.
        await startServerWithSchema({ name: 'signals-tracker', analytics: true })
        const plain = countCollectBeacons(page)
        await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])
        expect(plain.count()).toBeGreaterThan(0)
        const origin = new URL(page.url()).origin

        for (const signal of ['globalPrivacyControl', 'doNotTrack'] as const) {
          const probe = await page.context().newPage()
          await probe.addInitScript((name) => {
            Object.defineProperty(Navigator.prototype, name, {
              get: () => (name === 'doNotTrack' ? '1' : true),
            })
          }, signal)
          const beacons = countCollectBeacons(probe)
          await probe.goto(`${origin}/`)
          await probe.goto(`${origin}/no-such-page`)
          await probe.waitForTimeout(750)
          expect(beacons.count(), signal).toBe(0)
          await probe.close()
        }
      })

      await test.step('APP-ANALYTICS-CONFIG-004: Reject invalid retentionDays', async () => {
        // Attempt to start with retentionDays = 0 — should fail validation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            analytics: { retentionDays: 0 },
          })
        ).rejects.toThrow()
      })

      await test.step('APP-ANALYTICS-CONFIG-007 + APP-ANALYTICS-CONFIG-008: the three options the engine took over are refused, naming what replaced each', async () => {
        for (const { option, key, fixed } of REMOVED_ANALYTICS_OPTIONS) {
          const refused = await validateReport({ name: 'a', analytics: option })
          expect(refused.exitCode, key).toBe(1)
          expect(refused.stderr).toContain(`\`${key}\` has been removed`)
          expect(refused.stderr).toContain(fixed)
        }
      })

      await test.step('APP-ANALYTICS-CONFIG-005: Reject retentionDays above 730', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            analytics: { retentionDays: 731 },
          })
        ).rejects.toThrow()
      })

      await test.step('APP-ANALYTICS-CONFIG-012: exactly the documented shapes decode, and `enabled` is refused', async () => {
        // Presence is the switch -- there is NO `analytics.enabled` property.
        // Driven through `sovrium validate` as a child process, so these never
        // disturb the app booted above.
        expect(await validate({ name: 'a', analytics: true })).toBe(0)
        expect(await validate({ name: 'a', analytics: false })).toBe(0)
        expect(
          await validate({
            name: 'a',
            analytics: {
              retentionDays: 365,
              excludedPaths: ['/admin/*'],
              profile: 'audience-only',
            },
          })
        ).toBe(0)

        // A shape a reader could expect, which the decoder REJECTS.
        expect(await validate({ name: 'a', analytics: { enabled: true } })).not.toBe(0)
      })

      await test.step('APP-ANALYTICS-CONFIG-017: a declared analytics purpose holds the tracker, under any profile', async () => {
        // Two boots, not four: the profile without a purpose was booted by -016 above,
        // so one boot per side of the composition table is enough here.
        await startServerWithSchema({ name: 'test-app', analytics: { profile: 'full' } })
        await Promise.all([page.waitForRequest(isCollectBeacon, { timeout: 5000 }), page.goto('/')])
        await expect(page.locator('[data-consent-banner]')).toHaveCount(0)

        await startServerWithSchema({
          name: 'test-app',
          analytics: true,
          consent: analyticsConsent,
        })
        const context = await page.context().browser()!.newContext()
        const tab = await context.newPage()
        const beacons = countCollectBeacons(tab)
        await tab.goto(new URL('/', page.url()).toString())
        await tab.waitForTimeout(750)
        await expect(tab.locator('[data-consent-banner]')).toHaveCount(1)
        expect(beacons.count()).toBe(0)
        await context.close()
      })
    }
  )

  test(
    'APP-ANALYTICS-CONFIG-012: should accept exactly the documented shapes and reject an `enabled` key',
    { tag: ['@spec', '@domain:analytics'] },
    async () => {
      // GIVEN: presence is the switch — there is NO `analytics.enabled` property.
      // `analytics: true` takes the defaults, the object form overrides them, and
      // `false` or omission disables the engine.
      //
      // `analytics: { enabled: true }`, a shape a reader could expect, is REJECTED
      // by the decoder.
      // WHEN/THEN: every documented form decodes
      expect(await validate({ name: 'a', analytics: true })).toBe(0)
      expect(await validate({ name: 'a', analytics: false })).toBe(0)
      expect(
        await validate({
          name: 'a',
          analytics: {
            retentionDays: 365,
            excludedPaths: ['/admin/*'],
            profile: 'audience-only',
          },
        })
      ).toBe(0)

      // AND: the `enabled` shape is refused
      expect(await validate({ name: 'a', analytics: { enabled: true } })).not.toBe(0)
    }
  )
})
