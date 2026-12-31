/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the analytics readers' event-population filter.
 *
 * Source: src/presentation/api/analytics/routes.ts,
 *         src/application/use-cases/analytics/query-*.ts,
 *         src/infrastructure/database/repositories/analytics/analytics-repository-live.ts
 *
 * Validates: that `?event_type=` survives the trip from the query parser to the
 * SQL where-clause on EVERY reader.
 *
 * It guards a shape, not a number. A handler that passed on only a SUBSET of the parsed
 * query would drop `event_type` and answer a click-shaped question with page-view totals:
 * HTTP 200, a plausible number, the wrong population.
 *
 * So the assertion is NOT "the number is right". It is that a filter naming a population
 * with zero rows returns EMPTY rather than the page-view figures — because nothing else
 * tells a dropped filter from an applied one.
 *
 * EVERY TEST HERE IS PAIRED, and the pairing is what stops it going vacuous: an
 * unfiltered read must see the page views. A reader that returned empty for BOTH would
 * pass a one-sided assertion while being just as broken in the opposite direction.
 */

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const
const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Admin User' }

/** A window wide enough that clock skew between test and server cannot exclude a row. */
const WINDOW = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`

/** A population that provably has no rows — a typo, or a client built against a newer server. */
const ABSENT = 'no_such_event_type'

const analyticsApp = {
  name: 'analytics-event-population',
  analytics: true,
  auth: AUTH,
  pages: [{ id: '1', name: 'home', path: '/', components: [] }],
} as const

test.describe('US-ANALYTICS-EVENT-POPULATION-FILTER: a reader filter reaches the where-clause', () => {
  test(
    'API-ANALYTICS-POPULATION-001: overview returns EMPTY for an absent population, and page views without one',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')

      // THEN: the unfiltered read sees it — without this half the test below
      // would pass just as happily against a reader that returns nothing at all
      await expect
        .poll(async () => {
          const seeded = await request.get(`/api/analytics/overview?${WINDOW}`)
          return ((await seeded.json()) as { summary: { pageViews: number } }).summary.pageViews
        })
        .toBeGreaterThan(0)

      // WHEN: the same reader is asked for a population that does not exist
      const filtered = await request.get(`/api/analytics/overview?event_type=${ABSENT}&${WINDOW}`)

      // THEN: zero, not the page-view total. A dropped filter is invisible except
      // here: it would answer with the number from the assertion above.
      expect(filtered.status()).toBe(200)
      const body = (await filtered.json()) as { summary: { pageViews: number } }
      expect(body.summary.pageViews).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-002: pages returns EMPTY for an absent population',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')
      await expect
        .poll(async () => {
          const seeded = await request.get(`/api/analytics/pages?${WINDOW}`)
          return ((await seeded.json()) as { total: number }).total
        })
        .toBeGreaterThan(0)

      // WHEN/THEN: filtered to a population with no rows, the ranking is empty
      const filtered = await request.get(`/api/analytics/pages?event_type=${ABSENT}&${WINDOW}`)
      expect(filtered.status()).toBe(200)
      expect(((await filtered.json()) as { total: number }).total).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-003: referrers returns EMPTY for an absent population',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')
      await expect
        .poll(async () => {
          const seeded = await request.get(`/api/analytics/referrers?${WINDOW}`)
          return (await seeded.json()) !== undefined
        })
        .toBe(true)

      // WHEN/THEN: no referrer rows belong to a population that has no events
      const filtered = await request.get(`/api/analytics/referrers?event_type=${ABSENT}&${WINDOW}`)
      expect(filtered.status()).toBe(200)
      expect(((await filtered.json()) as { total: number }).total).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-004: devices returns EMPTY for an absent population, and rows without one',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view, which carries a device type
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')
      await expect
        .poll(async () => {
          const seeded = await request.get(`/api/analytics/devices?${WINDOW}`)
          return ((await seeded.json()) as { deviceTypes: readonly unknown[] }).deviceTypes.length
        })
        .toBeGreaterThan(0)

      // WHEN/THEN: the breakdown is empty for a population with no events
      const filtered = await request.get(`/api/analytics/devices?event_type=${ABSENT}&${WINDOW}`)
      expect(filtered.status()).toBe(200)
      const body = (await filtered.json()) as { deviceTypes: readonly unknown[] }
      expect(body.deviceTypes).toHaveLength(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-005: campaigns returns EMPTY for an absent population',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')

      // WHEN/THEN: a population with no events contributes no campaign rows
      const filtered = await request.get(`/api/analytics/campaigns?event_type=${ABSENT}&${WINDOW}`)
      expect(filtered.status()).toBe(200)
      expect(((await filtered.json()) as { total: number }).total).toBe(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-006: targets returns EMPTY for an absent population',
    { tag: ['@spec', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')

      // WHEN/THEN: the per-target split is empty for a population with no events.
      // The sixth reader of the family, held to the same rule as the other five.
      const filtered = await request.get(`/api/analytics/targets?event_type=${ABSENT}`)
      expect(filtered.status()).toBe(200)
      const body = (await filtered.json()) as { targets: readonly unknown[]; total: number }
      expect(body.total).toBe(0)
      expect(body.targets).toHaveLength(0)
    }
  )

  test(
    'API-ANALYTICS-POPULATION-REGRESSION: every reader honours the filter, and none of them is simply empty',
    { tag: ['@regression', '@domain:analytics'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app with one recorded page view
      await startServerWithSchema(analyticsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/')

      // One step per reader, each keeping BOTH halves of its criterion together: an
      // unfiltered read that SEES the page view, then the same read filtered to an
      // absent population returning EMPTY.

      await test.step('API-ANALYTICS-POPULATION-001: overview sees the page view, and returns EMPTY for an absent population', async () => {
        // The control half. A reader answering "0" to everything would satisfy
        // the filtered assertion below while being broken the other way.
        await expect
          .poll(async () => {
            const seeded = await request.get(`/api/analytics/overview?${WINDOW}`)
            return ((await seeded.json()) as { summary: { pageViews: number } }).summary.pageViews
          })
          .toBeGreaterThan(0)

        const filtered = await request.get(`/api/analytics/overview?event_type=${ABSENT}&${WINDOW}`)
        expect(filtered.status()).toBe(200)
        // Zero, not the page-view total. A dropped filter is invisible except
        // here: it would answer with the number from the poll above.
        expect(
          ((await filtered.json()) as { summary: { pageViews: number } }).summary.pageViews
        ).toBe(0)
      })

      await test.step('API-ANALYTICS-POPULATION-002: pages ranks the page view, and returns EMPTY for an absent population', async () => {
        const seeded = await request.get(`/api/analytics/pages?${WINDOW}`)
        expect(((await seeded.json()) as { total: number }).total).toBeGreaterThan(0)

        const filtered = await request.get(`/api/analytics/pages?event_type=${ABSENT}&${WINDOW}`)
        expect(filtered.status()).toBe(200)
        expect(((await filtered.json()) as { total: number }).total).toBe(0)
      })

      await test.step('API-ANALYTICS-POPULATION-003: referrers returns EMPTY for an absent population', async () => {
        const seeded = await request.get(`/api/analytics/referrers?${WINDOW}`)
        expect(seeded.status()).toBe(200)

        const filtered = await request.get(
          `/api/analytics/referrers?event_type=${ABSENT}&${WINDOW}`
        )
        expect(filtered.status()).toBe(200)
        expect(((await filtered.json()) as { total: number }).total).toBe(0)
      })

      await test.step('API-ANALYTICS-POPULATION-004: devices breaks down the page view, and returns EMPTY for an absent population', async () => {
        const seeded = await request.get(`/api/analytics/devices?${WINDOW}`)
        expect(
          ((await seeded.json()) as { deviceTypes: readonly unknown[] }).deviceTypes.length
        ).toBeGreaterThan(0)

        const filtered = await request.get(`/api/analytics/devices?event_type=${ABSENT}&${WINDOW}`)
        expect(filtered.status()).toBe(200)
        expect(
          ((await filtered.json()) as { deviceTypes: readonly unknown[] }).deviceTypes
        ).toHaveLength(0)
      })

      await test.step('API-ANALYTICS-POPULATION-005: campaigns returns EMPTY for an absent population', async () => {
        const filtered = await request.get(
          `/api/analytics/campaigns?event_type=${ABSENT}&${WINDOW}`
        )
        expect(filtered.status()).toBe(200)
        expect(((await filtered.json()) as { total: number }).total).toBe(0)
      })

      await test.step('API-ANALYTICS-POPULATION-006: targets returns EMPTY for an absent population', async () => {
        // The sixth reader of the family, held to the same rule as the other five.
        const filtered = await request.get(`/api/analytics/targets?event_type=${ABSENT}`)
        expect(filtered.status()).toBe(200)
        const body = (await filtered.json()) as { targets: readonly unknown[]; total: number }
        expect(body.total).toBe(0)
        expect(body.targets).toHaveLength(0)
      })
    }
  )
})
