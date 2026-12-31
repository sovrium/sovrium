/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for KPI on public pages (anonymous visitors)
 *
 * A `kpi` component on a PUBLIC page (`access: 'all'`, the default) renders an SSR skeleton, and
 * its island reads the auth-gated records API. For an anonymous visitor (no session) on an app
 * where `app.auth` IS configured, that read is refused, and the card keeps its label.
 *
 * The records API has no anonymous-readable-records concept (record reads
 * require a session whenever `app.auth` is set), so the contract is pinned to:
 *   (a) the KPI LABEL is server-rendered — present in the SSR HTML and visible
 *       pre-hydration / to anonymous visitors; AND
 *   (b) the value region degrades gracefully — no raw error text replaces the
 *       label; the card still shows its label with a neutral placeholder value
 *       (e.g. a dash) instead of a broken error region.
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-003: KPI on public pages (anonymous)', () => {
  const publicKpiSchema = {
    name: 'kpi-public-app',
    // Auth IS configured — so `/api/tables/*` record reads require a session.
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'orders',
        fields: [
          { name: 'amount', type: 'number' },
          { name: 'status', type: 'single-select', options: ['pending', 'completed'] },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'landing',
        path: '/',
        // `access: 'all'` (public) — an anonymous visitor can load this page.
        access: 'all',
        components: [
          {
            type: 'kpi',
            label: 'Apps Deployed',
            dataSource: {
              table: 'orders',
              filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
            },
            kpiAggregate: { function: 'count' },
            kpiFormat: { type: 'number' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KPI-011: KPI label is server-rendered in the SSR HTML of a public page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A public page with a KPI bound to a table, app.auth configured
      await startServerWithSchema(publicKpiSchema)

      // WHEN: The page is fetched WITHOUT any session (raw SSR HTML, no JS)
      const res = await request.get('/')
      expect(res.status()).toBe(200)
      const html = await res.text()

      // THEN: The KPI label is server-rendered as visible TEXT (not merely serialized inside the
      // island's `data-island-props` JSON blob, which every island carries for hydration). Strip
      // the props attributes first so the assertion proves the label is actually painted in the SSR
      // skeleton.
      const htmlWithoutIslandProps = html.replace(/data-island-props="[^"]*"/g, '')
      expect(htmlWithoutIslandProps).toContain('Apps Deployed')
    }
  )

  test(
    'APP-PAGES-KPI-012: anonymous visitor sees the KPI label and a graceful value (no error region)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A public page with a KPI on an auth-configured app
      await startServerWithSchema(publicKpiSchema)

      // WHEN: An anonymous browser (no sign-in) visits the public page — the
      // KPI island hydrates and its records fetch 401s (records require auth).
      await page.goto('/')

      const kpi = page.locator('[data-component="kpi"]')
      await expect(kpi).toBeVisible()

      // THEN: The label remains visible (it is server-rendered and the island
      // must preserve it rather than replacing the card with an error).
      await expect(kpi).toContainText('Apps Deployed')

      // AND: The card degrades gracefully — no raw fetch-error text replaces
      // the label, and the island is NOT in its error state.
      await expect(kpi).not.toContainText(/Failed to load KPI records/i)
      await expect(page.locator('[data-component="kpi"][data-kpi-state="error"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-KPI-PUBLIC-ANONYMOUS-REGRESSION: full public/anonymous KPI workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, request, page }) => {
      await startServerWithSchema(publicKpiSchema)

      await test.step('APP-PAGES-KPI-011: KPI label is server-rendered in the SSR HTML', async () => {
        const res = await request.get('/')
        expect(res.status()).toBe(200)
        const html = await res.text()
        const htmlWithoutIslandProps = html.replace(/data-island-props="[^"]*"/g, '')
        expect(htmlWithoutIslandProps).toContain('Apps Deployed')
      })

      await test.step('APP-PAGES-KPI-012: anonymous visitor sees the label and a graceful value', async () => {
        await page.goto('/')
        const kpi = page.locator('[data-component="kpi"]')
        await expect(kpi).toBeVisible()
        await expect(kpi).toContainText('Apps Deployed')
        await expect(kpi).not.toContainText(/Failed to load KPI records/i)
        await expect(page.locator('[data-component="kpi"][data-kpi-state="error"]')).toHaveCount(0)
      })
    }
  )
})
