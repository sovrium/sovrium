/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Analytics Event Inspection API
 *
 * Source: src/domain/models/app/analytics/
 *
 * Validates: US-ANALYTICS-INSPECT-EVENTS
 * Admin-only endpoint to query raw analytics events from the unified events table.
 */

test.describe('US-ANALYTICS-INSPECT-EVENTS: GET /api/analytics/events - Raw Event Inspection', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ANALYTICS-INSPECT-EVENTS-001: a signed-in non-admin asking for raw analytics events is answered 404, exactly as on the sibling analytics reports',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with analytics enabled and a signed-in non-admin user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })
      await createAuthenticatedUser({
        email: 'viewer@example.com',
        password: 'SecurePass123!',
        name: 'Viewer User',
      })

      // AND (reference): the sibling admin-only report answers her 404 (S1
      // anti-enumeration — an admin surface does not confirm it exists)
      const overview = await request.get('/api/analytics/overview')
      expect(overview.status()).toBe(404)

      // WHEN: the non-admin user requests GET /api/analytics/events
      const response = await request.get('/api/analytics/events')

      // THEN: she gets the same 404 — not a 401 telling her she is merely not signed
      // in as the right role
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-002: should support pagination and filtering of analytics events',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Application with analytics enabled and an admin user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: Admin requests events with pagination and event_type filter
      const response = await request.get(
        '/api/analytics/events?event_type=page_view&limit=10&offset=0'
      )

      // THEN: Returns 200 with paginated, filtered results
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body).toHaveProperty('events')
      expect(body).toHaveProperty('pagination')
      expect(body.pagination).toHaveProperty('total')
      expect(body.pagination).toHaveProperty('limit', 10)
      expect(body.pagination).toHaveProperty('offset', 0)
      expect(body.pagination).toHaveProperty('hasMore')
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-003: should return full JSONB properties for each event',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: Application with analytics enabled, admin user, and at least one tracked event
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // Generate a page view event by visiting a page
      await page.goto('/about')
      await page.waitForTimeout(500)

      // WHEN: Admin requests all events
      const response = await request.get('/api/analytics/events?limit=5')

      // THEN: Each event includes full JSONB properties payload
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.events.length).toBeGreaterThan(0)
      const event = body.events[0]
      expect(event).toHaveProperty('id')
      expect(event).toHaveProperty('event_type')
      expect(event).toHaveProperty('event_name')
      expect(event).toHaveProperty('timestamp')
      expect(event).toHaveProperty('properties')
      expect(typeof event.properties).toBe('object')
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-004: under the default audience-only profile, an unfiltered read lists the custom events alone — no page view, link click or scan is listed',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app that declares analytics without a profile, and an admin
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // AND: a page view, a short-link click and a QR scan, beside two custom
      // events an automation recorded
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', NULL, 'visitor_page', '{"path":"/pricing","deviceType":"desktop"}'::jsonb, NOW() - INTERVAL '40 minutes'),
          ('link_click', 'spring-promo', 'visitor_link', '{"slug":"spring-promo","deviceType":"mobile"}'::jsonb, NOW() - INTERVAL '30 minutes'),
          ('qr_scan', 'spring-promo', 'visitor_scan', '{"slug":"spring-promo","deviceType":"mobile"}'::jsonb, NOW() - INTERVAL '20 minutes'),
          ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes'),
          ('track', 'quote-requested', 'visitor_track', '{"amount":1200}'::jsonb, NOW() - INTERVAL '5 minutes')
      `)

      // WHEN: the admin reads the events with no filter
      const response = await request.get('/api/analytics/events?limit=50')

      // THEN: the two custom events are listed, and nothing else
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        events: ReadonlyArray<{ event_type: string; event_name: string | null }>
        pagination: { total: number }
      }
      expect(body.events.map((event) => event.event_name).toSorted()).toEqual([
        'newsletter-signup',
        'quote-requested',
      ])
      expect(new Set(body.events.map((event) => event.event_type))).toEqual(new Set(['track']))
      // AND: the total counts the listed population only, so it does not reveal
      // how many other events are stored
      expect(body.pagination.total).toBe(2)
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-005: under the default audience-only profile, asking for any event type other than custom events is answered 404, whatever else the query says, while event_type=track is answered',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an audience-only app, an admin, one stored event of each kind
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', NULL, 'visitor_page', '{"path":"/pricing"}'::jsonb, NOW() - INTERVAL '30 minutes'),
          ('link_click', 'spring-promo', 'visitor_link', '{"slug":"spring-promo"}'::jsonb, NOW() - INTERVAL '20 minutes'),
          ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes')
      `)
      const now = new Date()
      const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
      const to = new Date(now.getTime() + 60 * 1000).toISOString()

      // WHEN: the admin asks for each other event type — alone, narrowed by
      // name, inside a window, and paged
      const refusedQueries = [
        'event_type=page_view',
        'event_type=link_click',
        'event_type=qr_scan',
        'event_type=outbound_click',
        'event_type=form_submission',
        'event_type=no-such-type',
        'event_type=link_click&event_name=spring-promo',
        `event_type=page_view&from=${from}&to=${to}`,
        'event_type=page_view&limit=1&offset=0',
      ]

      // THEN: each is answered 404, as a resource that is not there
      for (const query of refusedQueries) {
        const response = await request.get(`/api/analytics/events?${query}`)
        expect(response.status(), query).toBe(404)
        expect(JSON.stringify(await response.json()), query).not.toContain('visitor_')
      }

      // AND: asking for the custom events by name is answered, with the one
      // custom event (positive control — the door is not simply closed)
      const custom = await request.get(
        `/api/analytics/events?event_type=track&from=${from}&to=${to}`
      )
      expect(custom.status()).toBe(200)
      const body = (await custom.json()) as {
        events: ReadonlyArray<{ event_name: string | null }>
      }
      expect(body.events.map((event) => event.event_name)).toEqual(['newsletter-signup'])
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-006: under the full profile, an unfiltered read still lists every event type and a page-view filter is answered',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app whose operator chose `profile: full`, an admin, a page
      // view and a custom event
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: { profile: 'full' },
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
        VALUES
          ('page_view', NULL, 'visitor_page', '{"path":"/pricing","title":"Pricing"}'::jsonb, NOW() - INTERVAL '20 minutes'),
          ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes')
      `)

      // WHEN: the admin reads every event, then page views alone
      const all = await request.get('/api/analytics/events?limit=50')
      const pageViews = await request.get('/api/analytics/events?event_type=page_view')

      // THEN: both reads are answered whole
      expect(all.status()).toBe(200)
      const allBody = (await all.json()) as {
        events: ReadonlyArray<{
          event_type: string
          visitor_hash: string | null
          session_hash: string | null
        }>
      }
      expect(new Set(allBody.events.map((event) => event.event_type))).toEqual(
        new Set(['page_view', 'track'])
      )
      // AND: every listed event, custom ones included, still carries its
      // visitor and session identifiers
      for (const event of allBody.events) {
        expect(typeof event.visitor_hash, event.event_type).toBe('string')
        expect(event.visitor_hash!.length, event.event_type).toBeGreaterThan(0)
        expect(typeof event.session_hash, event.event_type).toBe('string')
        expect(event.session_hash!.length, event.event_type).toBeGreaterThan(0)
      }
      expect(pageViews.status()).toBe(200)
      const pageViewsBody = (await pageViews.json()) as {
        events: ReadonlyArray<{ event_type: string; properties: Record<string, unknown> }>
      }
      expect(pageViewsBody.events).toHaveLength(1)
      expect(pageViewsBody.events[0]!.properties['path']).toBe('/pricing')
    }
  )

  test(
    'API-ANALYTICS-INSPECT-EVENTS-007: under the default audience-only profile, each listed custom event answers its visitor and session identifiers as null, the keys still present',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app that declares analytics without a profile, an admin, and
      // two custom events recorded for the same visitor in the same session
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })
      await executeQuery(`
        INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, session_hash, properties, timestamp)
        VALUES
          ('track', 'newsletter-signup', 'visitor_returning', 'session_returning', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes'),
          ('track', 'quote-requested', 'visitor_returning', 'session_returning', '{"amount":1200}'::jsonb, NOW() - INTERVAL '5 minutes')
      `)

      // WHEN: the admin lists the custom events, unfiltered and by type
      for (const query of ['limit=50', 'event_type=track']) {
        const response = await request.get(`/api/analytics/events?${query}`)

        // THEN: both events are listed, with their names and properties…
        expect(response.status(), query).toBe(200)
        const body = (await response.json()) as {
          events: ReadonlyArray<Record<string, unknown>>
        }
        expect(body.events.map((event) => event['event_name']).toSorted(), query).toEqual([
          'newsletter-signup',
          'quote-requested',
        ])

        // …and neither carries an identifier that would tie it to the other:
        // the keys are present and null
        for (const event of body.events) {
          expect(event, query).toHaveProperty('visitor_hash', null)
          expect(event, query).toHaveProperty('session_hash', null)
        }
        expect(JSON.stringify(body), query).not.toContain('visitor_returning')
        expect(JSON.stringify(body), query).not.toContain('session_returning')
      }
    }
  )

  // ============================================================================
  // @regression test - ONE optimized integration test
  // ============================================================================

  test(
    'API-ANALYTICS-INSPECT-EVENTS-REGRESSION: admin can inspect raw analytics events with filtering and pagination',
    { tag: ['@regression', '@domain:analytics'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      page,
    }) => {
      // GIVEN: Application with analytics enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: FULL_ANALYTICS,
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-001: should require admin authentication', async () => {
        await createAuthenticatedUser({
          email: 'viewer@example.com',
          password: 'SecurePass123!',
          name: 'Viewer User',
        })
        const response = await request.get('/api/analytics/events')
        // A signed-in non-admin is answered 404, as on the sibling reports (S1)
        expect(response.status()).toBe(404)
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-002: should support pagination and filtering', async () => {
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })
        const response = await request.get(
          '/api/analytics/events?event_type=page_view&limit=10&offset=0'
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body).toHaveProperty('events')
        expect(body).toHaveProperty('pagination')
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-003: should return full JSONB properties', async () => {
        await page.goto('/about')
        await page.waitForTimeout(500)
        const response = await request.get('/api/analytics/events?limit=5')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.events.length).toBeGreaterThan(0)
        expect(body.events[0]).toHaveProperty('properties')
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-006: under the full profile, an unfiltered read still lists every event type and a page-view filter is answered', async () => {
        // GIVEN: an app whose operator chose `profile: full`, an admin, a page
        // view and a custom event
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: { profile: 'full' },
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', NULL, 'visitor_page', '{"path":"/pricing","title":"Pricing"}'::jsonb, NOW() - INTERVAL '20 minutes'),
            ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes')
        `)

        // WHEN: the admin reads every event, then page views alone
        const all = await request.get('/api/analytics/events?limit=50')
        const pageViews = await request.get('/api/analytics/events?event_type=page_view')

        // THEN: both reads are answered whole
        expect(all.status()).toBe(200)
        const allBody = (await all.json()) as {
          events: ReadonlyArray<{
            event_type: string
            visitor_hash: string | null
            session_hash: string | null
          }>
        }
        expect(new Set(allBody.events.map((event) => event.event_type))).toEqual(
          new Set(['page_view', 'track'])
        )
        // AND: every listed event, custom ones included, still carries its
        // visitor and session identifiers
        for (const event of allBody.events) {
          expect(typeof event.visitor_hash, event.event_type).toBe('string')
          expect(event.visitor_hash!.length, event.event_type).toBeGreaterThan(0)
          expect(typeof event.session_hash, event.event_type).toBe('string')
          expect(event.session_hash!.length, event.event_type).toBeGreaterThan(0)
        }
        expect(pageViews.status()).toBe(200)
        const pageViewsBody = (await pageViews.json()) as {
          events: ReadonlyArray<{ event_type: string; properties: Record<string, unknown> }>
        }
        expect(pageViewsBody.events).toHaveLength(1)
        expect(pageViewsBody.events[0]!.properties['path']).toBe('/pricing')
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-004: under the default audience-only profile, an unfiltered read lists the custom events alone — no page view, link click or scan is listed', async () => {
        // GIVEN: an app that declares analytics without a profile, and an admin
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })

        // AND: a page view, a short-link click and a QR scan, beside two custom
        // events an automation recorded
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', NULL, 'visitor_page', '{"path":"/pricing","deviceType":"desktop"}'::jsonb, NOW() - INTERVAL '40 minutes'),
            ('link_click', 'spring-promo', 'visitor_link', '{"slug":"spring-promo","deviceType":"mobile"}'::jsonb, NOW() - INTERVAL '30 minutes'),
            ('qr_scan', 'spring-promo', 'visitor_scan', '{"slug":"spring-promo","deviceType":"mobile"}'::jsonb, NOW() - INTERVAL '20 minutes'),
            ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes'),
            ('track', 'quote-requested', 'visitor_track', '{"amount":1200}'::jsonb, NOW() - INTERVAL '5 minutes')
        `)

        // WHEN: the admin reads the events with no filter
        const response = await request.get('/api/analytics/events?limit=50')

        // THEN: the two custom events are listed, and nothing else
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          events: ReadonlyArray<{ event_type: string; event_name: string | null }>
          pagination: { total: number }
        }
        expect(body.events.map((event) => event.event_name).toSorted()).toEqual([
          'newsletter-signup',
          'quote-requested',
        ])
        expect(new Set(body.events.map((event) => event.event_type))).toEqual(new Set(['track']))
        // AND: the total counts the listed population only, so it does not reveal
        // how many other events are stored
        expect(body.pagination.total).toBe(2)
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-005: under the default audience-only profile, asking for any event type other than custom events is answered 404, whatever else the query says, while event_type=track is answered', async () => {
        // GIVEN: an audience-only app, an admin, one stored event of each kind
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          VALUES
            ('page_view', NULL, 'visitor_page', '{"path":"/pricing"}'::jsonb, NOW() - INTERVAL '30 minutes'),
            ('link_click', 'spring-promo', 'visitor_link', '{"slug":"spring-promo"}'::jsonb, NOW() - INTERVAL '20 minutes'),
            ('track', 'newsletter-signup', 'visitor_track', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes')
        `)
        const now = new Date()
        const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
        const to = new Date(now.getTime() + 60 * 1000).toISOString()

        // WHEN: the admin asks for each other event type — alone, narrowed by
        // name, inside a window, and paged
        const refusedQueries = [
          'event_type=page_view',
          'event_type=link_click',
          'event_type=qr_scan',
          'event_type=outbound_click',
          'event_type=form_submission',
          'event_type=no-such-type',
          'event_type=link_click&event_name=spring-promo',
          `event_type=page_view&from=${from}&to=${to}`,
          'event_type=page_view&limit=1&offset=0',
        ]

        // THEN: each is answered 404, as a resource that is not there
        for (const query of refusedQueries) {
          const response = await request.get(`/api/analytics/events?${query}`)
          expect(response.status(), query).toBe(404)
          expect(JSON.stringify(await response.json()), query).not.toContain('visitor_')
        }

        // AND: asking for the custom events by name is answered, with the one
        // custom event (positive control — the door is not simply closed)
        const custom = await request.get(
          `/api/analytics/events?event_type=track&from=${from}&to=${to}`
        )
        expect(custom.status()).toBe(200)
        const body = (await custom.json()) as {
          events: ReadonlyArray<{ event_name: string | null }>
        }
        expect(body.events.map((event) => event.event_name)).toEqual(['newsletter-signup'])
      })

      await test.step('API-ANALYTICS-INSPECT-EVENTS-007: under the default audience-only profile, each listed custom event answers its visitor and session identifiers as null, the keys still present', async () => {
        // GIVEN: an app that declares analytics without a profile, an admin, and
        // two custom events recorded for the same visitor in the same session
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin User',
        })
        await executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, session_hash, properties, timestamp)
          VALUES
            ('track', 'newsletter-signup', 'visitor_returning', 'session_returning', '{"plan":"monthly"}'::jsonb, NOW() - INTERVAL '10 minutes'),
            ('track', 'quote-requested', 'visitor_returning', 'session_returning', '{"amount":1200}'::jsonb, NOW() - INTERVAL '5 minutes')
        `)

        // WHEN: the admin lists the custom events, unfiltered and by type
        for (const query of ['limit=50', 'event_type=track']) {
          const response = await request.get(`/api/analytics/events?${query}`)

          // THEN: both events are listed, with their names and properties…
          expect(response.status(), query).toBe(200)
          const body = (await response.json()) as {
            events: ReadonlyArray<Record<string, unknown>>
          }
          expect(body.events.map((event) => event['event_name']).toSorted(), query).toEqual([
            'newsletter-signup',
            'quote-requested',
          ])

          // …and neither carries an identifier that would tie it to the other:
          // the keys are present and null
          for (const event of body.events) {
            expect(event, query).toHaveProperty('visitor_hash', null)
            expect(event, query).toHaveProperty('session_hash', null)
          }
          expect(JSON.stringify(body), query).not.toContain('visitor_returning')
          expect(JSON.stringify(body), query).not.toContain('session_returning')
        }
      })
    }
  )
})
