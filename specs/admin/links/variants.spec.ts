/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/analytics/targets`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/links/variants.md
 * Schema: src/domain/models/api/analytics/analytics.ts
 *
 * Validates: US-ADMIN-LINKS-VARIANTS
 *
 * Note the endpoint: a SIBLING of /devices and /campaigns, not
 * /api/admin/links/:slug/variants. Adding a dimension to the one aggregation pipeline
 * is legitimate; cloning an aggregation the store already computes would be a second
 * implementation of one figure.
 *
 * -004 is the one worth protecting: an index that no longer maps keeps its
 * clicks. Dropping those rows would make percentages stop summing to the total,
 * and the operator would be reading a chart that had quietly discarded exactly
 * the traffic they re-pointed the link because of.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Links Admin' }
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

interface TargetsResponse {
  readonly targets: ReadonlyArray<{
    readonly name: string
    readonly count: number
    readonly percentage: number
    readonly destination: string | null
  }>
  readonly total: number
}

const splitApp = {
  name: 'links-variants',
  analytics: FULL_ANALYTICS,
  auth: AUTH,
  links: [
    {
      slug: 'pricing',
      targets: [
        { to: 'https://example.com/pricing-a', weight: 3 },
        { to: 'https://example.com/pricing-b', weight: 1 },
      ],
    },
    { slug: 'plain', to: 'https://example.com/plain' },
  ],
} as unknown as AppEncoded

/**
 * Read the split for `eventName` once every one of `expected` clicks is counted.
 *
 * A 302 from `/l/<slug>` does NOT mean the click has been recorded.
 * `recordClick` (`src/presentation/api/links/link-click-analytics.ts`) ends in
 * `void Effect.runPromise(recorded)` — fire-and-forget BY DESIGN, so the
 * redirect never waits on, or fails with, the analytics write. This reader
 * aggregates exactly those rows, so a read issued straight after the last 302
 * can see a PARTIAL split — and for a link clicked once, an EMPTY one, where
 * `targets[0]` is `undefined` and `.name` is read off nothing.
 *
 * `total` is the reader's own count of the rows it aggregated, so polling it
 * settles the writes without guessing a delay. Everything the criteria are
 * actually about — how the clicks SPLIT: the row count, the index names, the
 * destinations, the percentages — is then asserted against a settled body and
 * stays exact. Same hazard and same primitive as `specs/links/lifecycle.spec.ts`.
 */
const readSettledSplit = async (
  request: APIRequestContext,
  eventName: string,
  expected: number
): Promise<TargetsResponse> => {
  const read = async (): Promise<TargetsResponse> =>
    (await (
      await request.get(`/api/analytics/targets?event_type=link_click&event_name=${eventName}`)
    ).json()) as TargetsResponse

  await expect.poll(async () => (await read()).total, { timeout: 10_000 }).toBe(expected)
  return read()
}

test.describe('US-ADMIN-LINKS-VARIANTS: reading how a link’s clicks split across its targets', () => {
  test(
    'ADMIN-LINKS-VARIANTS-001: should return a per-target split narrowed by event_name',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a rotating link that has been clicked
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let i = 0; i < 40; i++) await request.get('/l/pricing', { maxRedirects: 0 })

      // WHEN: the split is read through the SAME reader family as devices and campaigns
      const response = await request.get(
        '/api/analytics/targets?event_type=link_click&event_name=pricing'
      )

      // THEN: one row per target that received traffic — read once every click
      // is counted, because the writes are fire-and-forget (`readSettledSplit`).
      expect(response.status()).toBe(200)
      const body = await readSettledSplit(request, 'pricing', 40)
      expect(body.targets.length).toBeGreaterThan(1)
      expect(body.total).toBe(40)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-002: should report percentages that sum to the whole',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a clicked rotation
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let i = 0; i < 40; i++) await request.get('/l/pricing', { maxRedirects: 0 })

      // WHEN: the split is read, once every click is counted
      const body = await readSettledSplit(request, 'pricing', 40)

      // THEN: the shares account for every click. A split that did not sum would
      // mean rows were being dropped, and an experiment read off it would be
      // comparing variants against different denominators.
      const sum = body.targets.reduce((acc, t) => acc + t.percentage, 0)
      expect(sum).toBeGreaterThan(99)
      expect(sum).toBeLessThan(101)
      expect(body.targets.reduce((acc, t) => acc + t.count, 0)).toBe(body.total)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-003: should name the destination each index currently resolves to',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a clicked rotation
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let i = 0; i < 40; i++) await request.get('/l/pricing', { maxRedirects: 0 })

      // WHEN: the split is read, once every click is counted
      const body = await readSettledSplit(request, 'pricing', 40)

      // THEN: the rows are readable without a lookup. The EVENT records only the
      // index, so resolving it to a URL here is what turns "index 0 won" into
      // something an operator can act on.
      const destinations = body.targets.map((t) => t.destination)
      expect(destinations).toContain('https://example.com/pricing-a')
      expect(destinations).toContain('https://example.com/pricing-b')
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-004: should keep the clicks of an index that no longer maps',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a link MINTED AT RUNTIME, clicked across two targets, then
      // re-pointed. Runtime rather than config-declared on purpose: a
      // config-declared link answers 409 to PATCH (ADMIN-LINKS-MUTATIONS-006),
      // so re-pointing one is not something this criterion could ever observe.
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.post('/api/admin/links', {
        data: {
          slug: 'experiment',
          targets: [
            { to: 'https://example.com/a', weight: 3 },
            { to: 'https://example.com/b', weight: 1 },
          ],
        },
      })
      for (let i = 0; i < 40; i++) await request.get('/l/experiment', { maxRedirects: 0 })
      await request.patch('/api/admin/links/experiment', {
        data: { destination: 'https://example.com/winner' },
      })

      // WHEN: the split is read afterwards, once every click is counted
      const body = await readSettledSplit(request, 'experiment', 40)

      // THEN: the orphaned index still reports its clicks, with a null
      // destination. Dropping the row would make the percentages stop summing and
      // silently discard exactly the traffic the operator changed the link
      // because of — the reading would look clean and be wrong.
      expect(body.targets.some((t) => t.destination === null)).toBe(true)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-005: should report one row at index 0 for a single-destination link',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a plain link — no rotation, never had one
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let i = 0; i < 5; i++) await request.get('/l/plain', { maxRedirects: 0 })

      // WHEN: its split is read, once all five clicks are counted
      const body = await readSettledSplit(request, 'plain', 5)

      // THEN: one row at index 0 rather than an empty split. `targetIndex` is written
      // for a plain link for exactly this reason — turning a plain link into an
      // experiment later does not restart its history from zero.
      expect(body.targets).toHaveLength(1)
      expect(body.targets[0]?.name).toBe('0')
      expect(body.targets[0]?.percentage).toBeCloseTo(100, 0)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-006: should answer 404 to a member and an anonymous caller',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: the reader is admin-only, like every other analytics reader
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous caller asks
      const anonymous = await request.get('/api/analytics/targets?event_type=link_click')

      // THEN: 404, never 403 — a 403 confirms the endpoint exists (S1)
      expect(anonymous.status()).toBe(404)

      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })
      expect((await request.get('/api/analytics/targets?event_type=link_click')).status()).toBe(404)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-007: under the default audience-only analytics profile, each target’s clicks and the total are rounded to the tens, and the shares are the split of the rounded figures',
    { tag: ['@spec', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: the rotation app declaring analytics without a profile, and 30
      // recorded clicks on `pricing`: 26 sent to its first target, 4 to its second
      await startServerWithSchema({ ...splitApp, analytics: true }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const seed = async (targetIndex: number, clicks: number) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          SELECT 'link_click', 'pricing', 'visitor-' || ${targetIndex} || '-' || g,
                 '{"slug":"pricing","targetIndex":${targetIndex}}'::jsonb,
                 NOW() - INTERVAL '30 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${clicks}) AS g
        `)
      await seed(0, 26)
      await seed(1, 4)

      // WHEN: the operator reads the split
      const response = await request.get(
        '/api/analytics/targets?event_type=link_click&event_name=pricing'
      )

      // THEN: 26 reads 30, 4 reads 10, the total is their sum, 40, and the shares
      // are 75 and 25 — not the 86.67 and 13.33 of the stored clicks
      expect(response.status()).toBe(200)
      const body = (await response.json()) as TargetsResponse
      expect(
        Object.fromEntries(
          body.targets.map((target) => [target.name, [target.count, target.percentage]])
        )
      ).toEqual({ '0': [30, 75], '1': [10, 25] })
      expect(body.total).toBe(40)
    }
  )

  test(
    'ADMIN-LINKS-VARIANTS-REGRESSION: run a weighted link, read the split, re-point it, and keep every click',
    { tag: ['@regression', '@domain:api'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      await startServerWithSchema(splitApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-LINKS-VARIANTS-001: the split reports both targets', async () => {
        for (let i = 0; i < 40; i++) await request.get('/l/pricing', { maxRedirects: 0 })
        const body = await readSettledSplit(request, 'pricing', 40)
        expect(body.targets.length).toBeGreaterThan(1)
      })

      await test.step('ADMIN-LINKS-VARIANTS-002: the shares account for every click', async () => {
        const body = await readSettledSplit(request, 'pricing', 40)
        expect(body.targets.reduce((acc, t) => acc + t.count, 0)).toBe(body.total)
      })

      await test.step('ADMIN-LINKS-VARIANTS-003: each row names its destination', async () => {
        const body = await readSettledSplit(request, 'pricing', 40)
        expect(body.targets.every((t) => t.destination !== undefined)).toBe(true)
      })

      await test.step('ADMIN-LINKS-VARIANTS-005: a plain link reports index 0', async () => {
        await request.get('/l/plain', { maxRedirects: 0 })
        const body = await readSettledSplit(request, 'plain', 1)
        expect(body.targets[0]?.name).toBe('0')
      })

      await test.step('ADMIN-LINKS-VARIANTS-006: a forged session is refused with 404, not 401', async () => {
        // The standalone -006 covers anonymous and member callers. Here the
        // complementary half: an unresolvable session token must be
        // indistinguishable from an endpoint that does not exist (S1).
        const forged = await request.get('/api/analytics/targets?event_type=link_click', {
          headers: { cookie: 'better-auth.session_token=not-a-real-session' },
        })
        expect(forged.status()).toBe(404)
      })

      await test.step('ADMIN-LINKS-VARIANTS-004: re-pointing does not lose the earlier clicks', async () => {
        await request.patch('/api/admin/links/pricing', {
          data: { destination: 'https://example.com/winner' },
        })
        const body = await readSettledSplit(request, 'pricing', 40)
        expect(body.total).toBe(40)
      })

      const seed = async (targetIndex: number, clicks: number) =>
        executeQuery(`
          INSERT INTO system.analytics_events (event_type, event_name, visitor_hash, properties, timestamp)
          SELECT 'link_click', 'pricing', 'visitor-' || ${targetIndex} || '-' || g,
                 '{"slug":"pricing","targetIndex":${targetIndex}}'::jsonb,
                 NOW() - INTERVAL '30 minutes' + (g || ' seconds')::interval
          FROM generate_series(1, ${clicks}) AS g
        `)

      await test.step('ADMIN-LINKS-VARIANTS-007: under the default audience-only analytics profile, each target’s clicks and the total are rounded to the tens, and the shares are the split of the rounded figures', async () => {
        // GIVEN: the rotation app declaring analytics without a profile, and 30
        // recorded clicks on `pricing`: 26 sent to its first target, 4 to its second
        await startServerWithSchema(
          { ...splitApp, analytics: true },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seed(0, 26)
        await seed(1, 4)

        // WHEN: the operator reads the split
        const response = await request.get(
          '/api/analytics/targets?event_type=link_click&event_name=pricing'
        )

        // THEN: 26 reads 30, 4 reads 10, the total is their sum, 40, and the shares
        // are 75 and 25 — not the 86.67 and 13.33 of the stored clicks
        expect(response.status()).toBe(200)
        const body = (await response.json()) as TargetsResponse
        expect(
          Object.fromEntries(
            body.targets.map((target) => [target.name, [target.count, target.percentage]])
          )
        ).toEqual({ '0': [30, 75], '1': [10, 25] })
        expect(body.total).toBe(40)
      })
    }
  )
})
