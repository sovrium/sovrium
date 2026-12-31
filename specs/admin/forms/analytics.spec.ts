/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **per-form analytics drill-down** — the
 * operator-facing analytics panel on the selected-form page of the Data → Submissions
 * workspace (`/_admin/submissions/{name}`), US-ADMIN-FORMS-ANALYTICS.
 *
 * Source story: docs/user-stories/as-business-admin/admin/forms/analytics.md
 *
 * The panel reads `GET /api/admin/forms/:formName/analytics`. It is composed from
 * GENERIC config: the figures are `kpi` tiles bound through `dataSource.system` in
 * `src/admin/config/pages/data/forms.ts`. What is asserted here is the rendered DOM and
 * the fact that the endpoint is consulted.
 *
 * The analytics aggregate backend is proven by APP-FORMS-123/-124/-125 in
 * specs/forms/analytics-and-responses.spec.ts; this spec asserts only the dashboard
 * SURFACE.
 *
 * ## The panel is one HALF of the route, addressed by `?tab=insights`
 *
 * The selected-form route carries a tab strip — Inbox first, Insights second — and the
 * strip resolves SERVER-SIDE, so only the addressed panel is in the first response. A
 * bare `/_admin/submissions/{name}` is the INBOX and carries no metrics region at all.
 * Every assertion about the panel therefore names `?tab=insights` or crosses through
 * the strip. `src/admin/config/pages/data/forms.ts` is the source.
 *
 * The measured pair inside `Form metrics` is `Submissions` and `Completion rate`.
 * `Conversion rate` is one of the figures the endpoint does NOT measure, named in words
 * under its own `Figures not measured yet` region, where the placeholder copy is `not
 * measured`.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

// An app with two forms: `contact` (analytics on — the default) and
// `medical-intake` (analytics opted out). `leads` backs both so a single table
// covers every form's `submitTo`.
const formsApp = {
  name: 'admin-dashboard-forms-analytics-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'leads',
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'message', type: 'long-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'email', required: true },
        { kind: 'table-field', column: 'message' },
      ],
    },
    {
      id: 2,
      name: 'medical-intake',
      title: 'Medical Intake',
      submitTo: { table: 'leads' },
      // Per-form analytics opt-out: `GET /api/admin/forms/medical-intake/analytics`
      // short-circuits to `{ disabled: true, reason: 'analytics-opted-out' }`, so
      // `totalCount` is absent and the tile degrades to the neutral em-dash —
      // NOT to `0`, which would be a measurement this form never took.
      analytics: { enabled: false },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
} as const

// Submit two public submissions to `contact` so its analytics `totalCount` is
// a non-zero value the `Submissions` KPI card can reflect. The public submit
// endpoint is `POST /api/forms/:name/submissions` (forms.ts).
async function seedTwoContactSubmissions(page: Page): Promise<void> {
  await page.request.post('/api/forms/contact/submissions', {
    data: { email: 'visitor1@example.com', message: 'Bonjour' },
  })
  await page.request.post('/api/forms/contact/submissions', {
    data: { email: 'visitor2@example.com', message: 'Salut' },
  })
}

/**
 * The VALUE slot of one named KPI tile inside the metrics region.
 *
 * ─── WHY NOT `panel.getByText('2').first()` ────────────────────────────────
 *
 * The Insights panel holds two tiles and a submissions series, so a bare text
 * lookup for a figure matches in more than one place and `.first()` picks
 * whichever the DOM happens to order first. That assertion passes while naming
 * nothing: it cannot distinguish "the Submissions tile reads 2" — the claim —
 * from "some node in the panel reads 2", which the chart alone could satisfy.
 * The em-dash case is worse, because BOTH tiles degrade to `—` and `.first()`
 * would then be satisfied by the Completion rate tile whatever Submissions did.
 *
 * `data-component="kpi"` is set only on the HYDRATED card (the SSR skeleton
 * deliberately omits it, see `island-data-components.tsx`), so resolving through
 * it also proves the island mounted rather than that the server-rendered label
 * is on the page.
 */
function kpiValue(panel: Locator, label: string): Locator {
  return panel
    .locator('[data-component="kpi"]')
    .filter({ hasText: label })
    .locator('[data-role="kpi-value"]')
}

/**
 * How many grid rules a mounted chart draws in each direction. A rule is a
 * `[data-chart-gridline]` line: horizontal when its two ends share a `y`,
 * vertical when they share an `x`.
 */
async function gridRules(chart: Locator): Promise<{ horizontal: number; vertical: number }> {
  return chart.evaluate((root) => {
    const rules = [...root.querySelectorAll('[data-chart-gridline]')]
    return {
      horizontal: rules.filter(
        (r) =>
          r.getAttribute('y1') === r.getAttribute('y2') &&
          r.getAttribute('x1') !== r.getAttribute('x2')
      ).length,
      vertical: rules.filter(
        (r) =>
          r.getAttribute('x1') === r.getAttribute('x2') &&
          r.getAttribute('y1') !== r.getAttribute('y2')
      ).length,
    }
  })
}

// ============================================================================
// US-ADMIN-FORMS-ANALYTICS — the per-form analytics BINDING on the Insights
// half of the selected-form route.
//
// On `/_admin/submissions/{name}?tab=insights` the metrics panel loads
// `GET /api/admin/forms/:name/analytics` and renders a `region "Form metrics"`
// with a `Submissions` KPI card (= analytics `totalCount`) beside a
// `Completion rate` card. `Conversion rate` sits one region over, under
// `Figures not measured yet`, reading `not measured` — Sovrium has no view
// counter to divide by.
//
// ─── WHAT THIS FILE DELIBERATELY DOES NOT ASSERT ─────────────────────────
//
// It asserts the analytics BINDING — that the endpoint is consulted for the
// right form, that its `totalCount` reaches the right tile, and that an
// opted-out form degrades calmly. It does NOT assert the route's shape: the
// strip's halves, the Inbox default, the bare-collection redirect and the
// breadcrumb all belong to US-ADMIN-CONSOLE-DASHBOARD-FORMS and are
// asserted in specs/admin/console/dashboard/forms.spec.ts
// (ADMIN-DASHBOARD-FORMS-DATA-PAGE-001/-004/-005/-006).
//
// ============================================================================
test.describe('US-ADMIN-FORMS-ANALYTICS: per-form analytics panel in the Data → Submissions workspace', () => {
  test(
    'ADMIN-FORMS-ANALYTICS-002: the panel loads GET /api/admin/forms/:formName/analytics scoped to the selected form',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the contact form's Submissions page
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Insights half loads (the panel hydrates). The Inbox half
      // declares no analytics data source, so the endpoint is consulted only
      // for the half that reads from it — which is the point of the split.
      const analyticsLoad = page.waitForRequest((req) =>
        /\/api\/admin\/forms\/contact\/analytics(\?|$)/.test(req.url())
      )
      await page.goto('/_admin/submissions/contact?tab=insights')

      // THEN: the analytics endpoint is consulted for THAT form name
      const req = await analyticsLoad
      expect(req.url()).toMatch(/\/api\/admin\/forms\/contact\/analytics/)
    }
  )

  test(
    'ADMIN-FORMS-ANALYTICS-003: the Submissions KPI card reflects the analytics totalCount for the selected form',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a contact form with two submissions seeded
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedTwoContactSubmissions(page)

      // WHEN: the admin opens the Insights half of the contact form's route
      await page.goto('/_admin/submissions/contact?tab=insights')

      // THEN: the Submissions KPI card reflects the two-submission analytics count
      const panel = page.getByRole('region', { name: 'Form metrics' })
      await expect(panel).toBeVisible()
      // The KPI maps analytics `totalCount` (2 here) into the `Submissions`
      // card; the count renders once the analytics fetch resolves. Asserted on
      // THAT tile's value slot, so the figure is tied to the label it belongs to.
      await expect(kpiValue(panel, 'Submissions')).toHaveText('2')
    }
  )

  test(
    'ADMIN-FORMS-ANALYTICS-005: an analytics-opted-out form renders the panel calmly (Submissions shows the neutral em-dash, no error)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and the medical-intake form (analytics: { enabled: false })
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the opted-out form's Insights half
      // (`/analytics` returns `{ disabled: true }`, so the Submissions KPI's
      // `totalCount` path is absent)
      await page.goto('/_admin/submissions/medical-intake?tab=insights')

      // THEN: the panel renders calmly — the generic `kpi` tile degrades the absent
      // `totalCount` to the neutral em-dash placeholder (`KPI_NEUTRAL_VALUE`), NOT a
      // raw error or a misleading "0"
      const panel = page.getByRole('region', { name: 'Form metrics' })
      await expect(panel).toBeVisible()
      await expect(panel).toContainText('Submissions')
      await expect(kpiValue(panel, 'Submissions')).toHaveText('—')
      // AND: no card stands in for a figure the endpoint does not measure — the
      // panel shows only what it can read
      await expect(page.getByRole('region', { name: 'Figures not measured yet' })).toHaveCount(0)
      // AND: no raw error surfaced to the operator (opt-out is calm, not a failure)
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-FORMS-ANALYTICS-006: submissionsPerDay carries one entry per UTC day of the window once a submission exists — zeros on the quiet days — and stays empty while the window holds none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a contact form nobody has submitted yet
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const readSeries = async () => {
        const response = await page.request.get('/api/admin/forms/contact/analytics?window=7d')
        expect(response.status()).toBe(200)
        return (
          (await response.json()) as {
            submissionsPerDay: ReadonlyArray<{ day: string; count: number }>
          }
        ).submissionsPerDay
      }

      // THEN: with nothing in the window, the series is empty — the chart says
      // "no submissions in this period" rather than drawing a flat zero line
      expect(await readSeries()).toEqual([])

      // WHEN: one visitor submits today
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'claire.dubois@fr.example', message: 'Bonjour, un devis pour mai ?' },
      })
      const series = await readSeries()

      // THEN: the series covers the window day by day, consecutively, ending on
      // today's UTC day — a seven-day window, so seven days (eight when its
      // start falls part-way through a day)
      const DAY = 24 * 60 * 60 * 1000
      const days = series.map((point) => Date.parse(`${point.day}T00:00:00Z`))
      const todayUtc = new Date().toISOString().slice(0, 10)
      expect(series.at(-1)?.day).toBe(todayUtc)
      expect(series.length).toBeGreaterThanOrEqual(7)
      expect(series.length).toBeLessThanOrEqual(8)
      days.slice(1).forEach((day, index) => expect(day - days[index]!).toBe(DAY))

      // AND: the one submission sits on today; every other day is a zero, not a gap
      expect(series.map((point) => point.count)).toEqual([
        ...Array.from({ length: series.length - 1 }, () => 0),
        1,
      ])
    }
  )

  test(
    'ADMIN-FORMS-ANALYTICS-007: the Insights per-day chart draws horizontal grid rules behind its values and no vertical ones',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a contact form with two submissions, so the chart plots
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedTwoContactSubmissions(page)

      // WHEN: the admin opens the Insights half and the chart mounts
      await page.goto('/_admin/submissions/contact?tab=insights')
      const chart = page.getByRole('img', { name: 'Submissions over time' })
      await expect(chart).toBeVisible()

      // THEN: horizontal rules carry a value across the plot, and no vertical
      // rule cuts the days into a cage
      await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
      expect((await gridRules(chart)).vertical).toBe(0)
    }
  )

  test(
    'ADMIN-FORMS-ANALYTICS-008: opening the Insights tab reads the form’s analytics exactly once, however many tiles and charts draw from it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a contact form with two submissions
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedTwoContactSubmissions(page)
      const analyticsReads: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/admin/forms/contact/analytics') {
          analyticsReads.push(request.url())
        }
      })

      // WHEN: the admin opens the Insights half, and every reader of the
      // envelope has drawn — both tiles and the per-day chart
      await page.goto('/_admin/submissions/contact?tab=insights')
      const panel = page.getByRole('region', { name: 'Form metrics' })
      await expect(kpiValue(panel, 'Submissions')).toHaveText('2')
      await expect(kpiValue(panel, 'Completion rate')).not.toHaveText('')
      await expect(page.getByRole('img', { name: 'Submissions over time' })).toBeVisible()
      // A late duplicate would land after the first paint; give it the time to.
      await page.waitForTimeout(1000)

      // THEN: one request served them all — the tiles and the chart share one
      // read of the same envelope instead of each fetching its own copy
      expect(analyticsReads).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the analytics panel.
  // ==========================================================================
  test(
    'ADMIN-FORMS-ANALYTICS-REGRESSION: re-select the form on screen, cross to Insights for the scoped analytics read, then select the opted-out form and meet the calm em-dash',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      await test.step('GIVEN: an admin on the contact form, seeded with two submissions', async () => {
        // The landing address and the strip's default half belong to
        // US-ADMIN-CONSOLE-DASHBOARD-FORMS and are asserted there
        // (ADMIN-DASHBOARD-FORMS-DATA-PAGE-001/-005). This workflow starts where
        // that one ends, on the form's own route, and walks only the analytics
        // binding this story owns.
        await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedTwoContactSubmissions(page)
        await page.goto('/_admin/submissions/contact')
      })

      await test.step('ADMIN-FORMS-ANALYTICS-002: re-selecting the form on screen leaves it put, and crossing to Insights loads its scoped /analytics endpoint', async () => {
        // Object selection happens in the sidebar disclosure child list. Re-selecting
        // the form ALREADY on screen is a same-URL navigation and is a deliberate
        // no-op: it must not re-fetch and re-mount the surface underneath the reader,
        // because that swap is invisible (the address bar cannot change) and the next
        // click lands on content that is about to be replaced.
        await page
          .getByRole('navigation', { name: 'Console' })
          .getByTestId('data-nav-submissions-contact')
          .click()
        await expect(page).toHaveURL('/_admin/submissions/contact')

        // The analytics read belongs to the Insights half, so the endpoint is
        // consulted on the CROSSING rather than on the landing or the select.
        const analyticsLoad = page.waitForRequest((req) =>
          /\/api\/admin\/forms\/contact\/analytics(\?|$)/.test(req.url())
        )
        await page
          .getByRole('tablist', { name: 'Submissions sub-views' })
          .getByRole('tab', { name: 'Insights' })
          .click()
        const req = await analyticsLoad
        expect(req.url()).toMatch(/\/api\/admin\/forms\/contact\/analytics/)
      })

      await test.step('ADMIN-FORMS-ANALYTICS-003: the Submissions KPI card reflects the analytics totalCount', async () => {
        const panel = page.getByRole('region', { name: 'Form metrics' })
        await expect(kpiValue(panel, 'Submissions')).toHaveText('2')
      })

      await test.step('ADMIN-FORMS-ANALYTICS-005: selecting the opted-out form from the sidebar renders the calm em-dash panel', async () => {
        // A real sidebar selection — a DIFFERENT form from the one on screen,
        // which is the gesture the disclosure child list exists for.
        await page
          .getByRole('navigation', { name: 'Console' })
          .getByTestId('data-nav-submissions-medical-intake')
          .click()
        await expect(page).toHaveURL('/_admin/submissions/medical-intake')
        await page
          .getByRole('tablist', { name: 'Submissions sub-views' })
          .getByRole('tab', { name: 'Insights' })
          .click()
        const panel = page.getByRole('region', { name: 'Form metrics' })
        await expect(panel).toBeVisible()
        await expect(kpiValue(panel, 'Submissions')).toHaveText('—')
        await expect(page.getByRole('region', { name: 'Figures not measured yet' })).toHaveCount(0)
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('ADMIN-FORMS-ANALYTICS-006: submissionsPerDay carries one entry per UTC day of the window once a submission exists — zeros on the quiet days — and stays empty while the window holds none', async () => {
        // GIVEN: an admin and a contact form nobody has submitted yet
        await startServerWithSchema(formsApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const readSeries = async () => {
          const response = await page.request.get('/api/admin/forms/contact/analytics?window=7d')
          expect(response.status()).toBe(200)
          return (
            (await response.json()) as {
              submissionsPerDay: ReadonlyArray<{ day: string; count: number }>
            }
          ).submissionsPerDay
        }

        // THEN: with nothing in the window, the series is empty — the chart says
        // "no submissions in this period" rather than drawing a flat zero line
        expect(await readSeries()).toEqual([])

        // WHEN: one visitor submits today
        await page.request.post('/api/forms/contact/submissions', {
          data: { email: 'claire.dubois@fr.example', message: 'Bonjour, un devis pour mai ?' },
        })
        const series = await readSeries()

        // THEN: the series covers the window day by day, consecutively, ending on
        // today's UTC day — a seven-day window, so seven days (eight when its
        // start falls part-way through a day)
        const DAY = 24 * 60 * 60 * 1000
        const days = series.map((point) => Date.parse(`${point.day}T00:00:00Z`))
        const todayUtc = new Date().toISOString().slice(0, 10)
        expect(series.at(-1)?.day).toBe(todayUtc)
        expect(series.length).toBeGreaterThanOrEqual(7)
        expect(series.length).toBeLessThanOrEqual(8)
        days.slice(1).forEach((day, index) => expect(day - days[index]!).toBe(DAY))

        // AND: the one submission sits on today; every other day is a zero, not a gap
        expect(series.map((point) => point.count)).toEqual([
          ...Array.from({ length: series.length - 1 }, () => 0),
          1,
        ])
      })

      await test.step('ADMIN-FORMS-ANALYTICS-007: the Insights per-day chart draws horizontal grid rules behind its values and no vertical ones', async () => {
        // GIVEN: an admin and a contact form with two submissions, so the chart plots
        await startServerWithSchema(formsApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedTwoContactSubmissions(page)

        // WHEN: the admin opens the Insights half and the chart mounts
        await page.goto('/_admin/submissions/contact?tab=insights')
        const chart = page.getByRole('img', { name: 'Submissions over time' })
        await expect(chart).toBeVisible()

        // THEN: horizontal rules carry a value across the plot, and no vertical
        // rule cuts the days into a cage
        await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
        expect((await gridRules(chart)).vertical).toBe(0)
      })

      await test.step('ADMIN-FORMS-ANALYTICS-008: opening the Insights tab reads the form’s analytics exactly once, however many tiles and charts draw from it', async () => {
        // GIVEN: an admin and a contact form with two submissions
        await startServerWithSchema(formsApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedTwoContactSubmissions(page)
        const analyticsReads: string[] = []
        page.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/admin/forms/contact/analytics') {
            analyticsReads.push(request.url())
          }
        })

        // WHEN: the admin opens the Insights half, and every reader of the
        // envelope has drawn — both tiles and the per-day chart
        await page.goto('/_admin/submissions/contact?tab=insights')
        const panel = page.getByRole('region', { name: 'Form metrics' })
        await expect(kpiValue(panel, 'Submissions')).toHaveText('2')
        await expect(kpiValue(panel, 'Completion rate')).not.toHaveText('')
        await expect(page.getByRole('img', { name: 'Submissions over time' })).toBeVisible()
        // A late duplicate would land after the first paint; give it the time to.
        await page.waitForTimeout(1000)

        // THEN: one request served them all — the tiles and the chart share one
        // read of the same envelope instead of each fetching its own copy
        expect(analyticsReads).toHaveLength(1)
      })
    }
  )
})
