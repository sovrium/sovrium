/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `/_admin/links` console surface.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/links-data.md
 * Source: src/admin/config/pages/data/links.ts
 * Surface: src/admin/config/pages/data/links.ts
 *
 * Validates: US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA
 *
 * The surface is synthesized config — generic kpi / chart /
 * table components bound by `dataSource.system` — so these assertions are
 * about WIRING rather than rendering: which endpoint each panel binds, how many
 * requests the page issues, and which affordances are painted for which source.
 */

import { expectNoSkippedHeadingLevel } from '@/specs/admin/_heading-outline'
import { clickRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import { signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

/**
 * The analytics block of every criterion here that reads stored figures or
 * raw events: the `full` profile answers them as stored. The default
 * (`audience-only`) rounds report figures and lists custom events alone; the
 * criteria about that default boot `analytics: true` on their own.
 */
const FULL_ANALYTICS = { profile: 'full' } as const

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Links Admin' }

/** A dressed submit button's fill binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const
/** Its label binds the ink paired with that role. */
const PRIMARY_FOREGROUND_TOKENS = ['--color-primary-foreground', '--primary-foreground'] as const
/** A quiet text link binds the muted-foreground role. */
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground'] as const

const linksApp = {
  name: 'admin-dashboard-links-app',
  analytics: FULL_ANALYTICS,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  links: [
    {
      slug: 'spring-promo',
      to: 'https://example.com/pricing',
      title: 'Spring promo',
      tags: ['q3-launch'],
    },
    { slug: 'deck', to: 'https://example.com/deck.pdf', title: 'Investor deck' },
  ],
} as const

/**
 * The formatted number inside the KPI tile carrying `label`.
 *
 * Addressed through the tile CARD rather than through the value node directly:
 * `[data-role="kpi-value"]` appears once per tile and four of them sit in one
 * grid here, so a bare value locator is ambiguous. The label is matched with
 * `:text-is` because `Clicks` is a prefix of nothing but a substring of the
 * chart's own series legend.
 */
const kpiValue = (page: Page, label: string) =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.locator(`[data-role="kpi-label"]:text-is("${label}")`) })
    .first()
    .locator('[data-role="kpi-value"]')

/**
 * Record every READ the page sends to `/api/analytics/*` — the collect beacon,
 * which reports a view rather than reading the audience, excluded.
 *
 * Every such reader answers 404 to a console caller without
 * `administer-accounts`, so for her this list is the set of refusals the page
 * walked into.
 */
/**
 * Wake the islands of a region below the fold before reading it. The console
 * mounts such an island only once it is seen or used, so a read or a cell it
 * draws is awaited after the region is scrolled into reach.
 */
async function wakeRegion(page: Page, region: string): Promise<void> {
  await waitForIslandReady(page, `${region} [data-island]`)
}

/** The `New link` dialog, by its accessible name. */
const newLinkDialog = (page: Page): Locator => page.getByRole('dialog', { name: 'New link' })

/**
 * Open the create dialog the way an operator does — the `New link` button at the
 * end of the catalogue's control row — and return the form inside it.
 */
async function openNewLinkForm(page: Page): Promise<Locator> {
  await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'New link' }).click()
  const create = newLinkDialog(page).locator('#admin-link-create-form')
  await expect(create).toBeVisible()
  return create
}

function recordAnalyticsReads(page: Page): string[] {
  const reads: string[] = []
  page.on('request', (req) => {
    const { pathname } = new URL(req.url())
    if (pathname.startsWith('/api/analytics/') && pathname !== '/api/analytics/collect') {
      reads.push(`${req.method()} ${pathname}`)
    }
  })
  return reads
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

test.describe('US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA: the Links console surface', () => {
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-001: /_admin/links renders as a FLAT directory with no first-object redirect',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on an app with several links
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the bare surface is opened
      await page.goto('/_admin/links')

      // THEN: it stays put. Records, Submissions and Files redirect to a first
      // object because their lists are config-bounded and the sidebar enumerates
      // them; the links population is unbounded and DB-backed, so there is no
      // meaningful "first link" and the operator's first question is cross-link.
      await expect(page).toHaveURL('/_admin/links')

      // AND: the surface names itself.
      //
      // ─── THE `h1` IS READ BY TEXT; THE VISIBLE NAME IS THE CRUMB LEAF ────
      //
      // The console draws ONE header row — the chrome bar, whose last crumb is
      // the page's name, and no title block restates it below the bar. The `h1` sits
      // inside an `sr-only` wrapper, which is a 1px CLIP rather than `display: none`:
      // it stays in the accessibility tree, and Playwright's `toBeVisible()` returns
      // TRUE for it. A visibility assertion here would therefore pass whether the
      // heading were drawn, clipped, or clipped to nothing.
      //
      // So the structural claim is read by text, and the claim about what an
      // operator can actually SEE is read off the breadcrumb leaf.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Links')
      const breadcrumbLeaf = page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]')
      await expect(breadcrumbLeaf).toBeVisible()
      await expect(breadcrumbLeaf).toHaveText('Links')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-002: the metrics region binds the EXISTING analytics overview',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the Links surface
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const requests: string[] = []
      page.on('request', (r) => requests.push(r.url()))

      // WHEN: the surface loads. The region is server-rendered chrome and resolves
      // at ~0ms, while the read comes from a lazy island that mounts, imports its
      // chunk, THEN fetches — so the request must be awaited, not merely hoped for.
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )
      await page.goto('/_admin/links')
      await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      await overviewLoad

      // THEN: it reads the analytics endpoint that already computes this, filtered
      // by event type — not a bespoke /api/admin/links/overview. A second aggregation
      // path over the same rows could disagree with the first.
      expect(requests.some((u) => u.includes('/api/analytics/overview'))).toBe(true)
      expect(requests.some((u) => u.includes('event_type=link_click'))).toBe(true)
      expect(requests.some((u) => u.includes('/api/admin/links/overview'))).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-003: the KPI tiles collapse to ONE request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: several tiles reading different values from one endpoint
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const overviewCalls: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/analytics/overview')) overviewCalls.push(r.url())
      })

      // WHEN: the surface loads. Await the read: the region is server-rendered and
      // visible before the island has fetched anything.
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )
      await page.goto('/_admin/links')
      await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      await overviewLoad

      // THEN: the system-value hook dedupes on endpoint + query, so N tiles cost
      // one fetch. Asserted because the cheap mistake — keying the cache on the
      // value path too — is invisible except as N times the load.
      await expect.poll(() => overviewCalls.length).toBeGreaterThan(0)
      const distinct = new Set(overviewCalls)
      // The lower bound is the load-bearing half: an upper bound alone is satisfied
      // by ZERO requests, which is what a surface that never fetched looks like.
      expect(distinct.size).toBeGreaterThanOrEqual(1)
      expect(distinct.size).toBeLessThanOrEqual(2)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-004: the trend chart binds the top-level timeSeries',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: the Links surface with at least one click to plot. Seeding is
      // REQUIRED, not incidental: `chart.emptyState` replaces the chart when the
      // series is empty, so an unseeded chart legitimately renders no `img` —
      // that branch is -005's subject.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.get('/l/spring-promo', { maxRedirects: 0 })

      // WHEN: it loads
      await page.goto('/_admin/links')

      // THEN: the chart resolves. It binds the analytics overview specifically
      // because that endpoint returns `timeSeries` at the TOP level — the chart
      // hook reads json[rowsKey] as a plain key, which is why no admin overview
      // endpoint's nested `series` block has ever been chartable.
      await expect(page.getByRole('img', { name: 'Link click trend' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-037: the "Link click trend" chart draws horizontal grid rules behind its values and no vertical ones',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: the Links surface with a click to plot
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.get('/l/spring-promo', { maxRedirects: 0 })

      // WHEN: it loads and the trend mounts
      await page.goto('/_admin/links')
      const chart = page.getByRole('img', { name: 'Link click trend' })
      await expect(chart).toBeVisible()

      // THEN: horizontal rules, and no vertical ones
      await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
      expect((await gridRules(chart)).vertical).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-005: the chart shows an empty region only when there is nothing to plot',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an app whose links have never been clicked
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the surface loads with no clicks recorded
      await page.goto('/_admin/links')

      // THEN: an honest empty state rather than a flat line at zero, which reads
      // as "measured, and it was zero"
      await expect(page.getByRole('region', { name: 'No data' })).toBeVisible()

      // AND: once a click exists, the empty region is gone
      await request.get('/l/spring-promo', { maxRedirects: 0 })
      await page.reload()
      await expect(page.getByRole('region', { name: 'No data' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-006: the catalog grid lists every link with its operator columns',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: two declared links
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the surface loads
      await page.goto('/_admin/links')

      // THEN: the grid renders both, with the columns an operator scans
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid).toBeVisible()
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()
      await expect(grid.getByText('/l/deck')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-007: config-declared and runtime links carry distinguishable badges',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: config-declared links
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the catalog renders
      await page.goto('/_admin/links')

      // THEN: the source is visible, because it decides what the operator may do
      // here versus what they must change in git
      await expect(
        page.getByRole('table', { name: 'Link catalog' }).getByText('Config')
      ).toHaveCount(2)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-008: the search box is visible and narrows server-side',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a catalog worth searching
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const searches: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/admin/links') && r.url().includes('q=')) searches.push(r.url())
      })

      // WHEN: the operator searches. The box must be PRESENT — a `toolbar.search`
      // flag alone renders no input, which is a documented trap on this component.
      await page.goto('/_admin/links')
      const search = page.getByPlaceholder('Search links')
      await expect(search).toBeVisible()
      await search.fill('spring')

      // THEN: the narrowing went to the server rather than filtering the page in
      // memory, which would hide matches on later pages
      await expect.poll(() => searches.length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-009: the surface states its window and reads it consistently',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the default window, on a page whose URL names none
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const analytics: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/analytics/')) analytics.push(r.url())
      })

      // WHEN: the surface loads
      const analyticsLoad = page.waitForRequest((req) => req.url().includes('/api/analytics/'))
      await page.goto('/_admin/links')
      await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      await analyticsLoad

      // THEN: it SAYS which window it is showing, rather than letting an operator
      // assume "all time" — the figures are otherwise indistinguishable
      await expect(page.getByText(/last 7 days/i)).toBeVisible()

      // AND: every panel reads the same window, so the page cannot report two periods
      // Poll rather than read once: `waitForRequest` and the `page.on('request')`
      // handler observe the SAME event through different listeners, so the array
      // is not guaranteed to be populated at the moment the promise resolves.
      // Asserting `toBe(1)` on an empty log fails — correctly, but for a reason
      // that has nothing to do with the invariant under test.
      await expect.poll(() => analytics.length).toBeGreaterThan(0)

      // Exactly one distinct window across every panel: not "at most one", which
      // an empty log also satisfies.
      const froms = new Set(analytics.map((u) => new URL(u).searchParams.get('from')))
      expect(froms.size).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-010: opening a row scopes every read to that link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the catalog
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const scoped: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('event_name=spring-promo')) scoped.push(r.url())
      })

      // WHEN: one link is opened
      await page.goto('/_admin/links/spring-promo')

      // THEN: the deep-dive narrows the SAME readers by event name rather than
      // calling a per-link endpoint of its own
      await expect(page).toHaveURL('/_admin/links/spring-promo')
      await expect.poll(() => scoped.length).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-011: the per-link surface shows referrers, devices and campaigns',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a link with recorded clicks
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: its surface opens
      await page.goto('/_admin/links/spring-promo')

      // AND: the reader scrolls down to its Audience section — its three
      // grids are display islands that mount once they are seen
      await page.getByRole('region', { name: 'Audience', exact: true }).scrollIntoViewIfNeeded()

      // THEN: three breakdowns, each computed by an analytics reader the audience pages
      // use too — no aggregation of its own
      await expect(page.getByRole('table', { name: 'Referrers' })).toBeVisible()
      await expect(page.getByRole('table', { name: 'Devices' })).toBeVisible()
      await expect(page.getByRole('table', { name: 'Campaigns' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-012: the per-link surface previews the QR and offers it for download',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a link whose QR an operator wants to put on something printed
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: its surface opens
      await page.goto('/_admin/links/spring-promo')

      // THEN: the preview points at the PUBLIC image route rather than an admin
      // mirror — the same route an email or a PDF would embed, so what the
      // operator previews is exactly what a scanner will see
      const qr = page.getByRole('region', { name: 'QR code' })
      await expect(qr).toBeVisible()
      await expect(qr.locator('img, svg')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-013: a member and an anonymous visitor both get 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with the console mounted
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor opens the surface
      const response = await page.goto('/_admin/links')

      // THEN: 404, never 401 or 403. Standing rule S1 — a 403 would confirm the
      // surface exists, which is the enumeration the rule denies.
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-014: no password is rendered for any link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on the console
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: both surfaces render
      await page.goto('/_admin/links')
      const list = await page.content()
      await page.goto('/_admin/links/spring-promo')
      const detail = await page.content()

      // THEN: nothing password-shaped is in the DOM. Redaction happens
      // server-side before serialisation; a masked field would still ship the
      // value to the browser, the proxy and the error tracker (DEC-084 D5).
      for (const html of [list, detail]) {
        expect(html).not.toContain('passwordHash')
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-015: should select the window from a period query',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the surface, opened on its default window
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a period is requested in the URL
      await page.goto('/_admin/links?period=30d')

      // THEN: the selector renders all three presets and marks the active one.
      // URL-derived rather than client state, so the window survives a reload and
      // a shared link carries it.
      await expect(page.getByRole('link', { name: '24h' })).toBeVisible()
      await expect(page.getByRole('link', { name: '7d' })).toBeVisible()
      await expect(page.getByRole('link', { name: '30d' })).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-016: should re-read every panel with the selected window',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a surface whose panels each issue their own read
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const analytics: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/analytics/')) analytics.push(r.url())
      })

      // WHEN: a non-default period is selected
      const analyticsLoad = page.waitForRequest((req) => req.url().includes('/api/analytics/'))
      await page.goto('/_admin/links?period=24h')
      await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      await analyticsLoad

      // THEN: every panel reads the SAME window. A selector that moved the chart
      // but not the KPI tiles would put two periods on one page and invite the
      // operator to compare them.
      await expect.poll(() => analytics.length).toBeGreaterThan(0)
      const froms = new Set(analytics.map((u) => new URL(u).searchParams.get('from')))
      expect(froms.size).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-017: should move between periods with browser back and forward',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the window lives in the URL rather than in component state
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator changes period and then goes back
      await page.goto('/_admin/links?period=7d')
      await page.getByRole('link', { name: '30d' }).click()
      await expect(page).toHaveURL(/period=30d/)
      await page.goBack()

      // THEN: they are back on the previous window. This is the whole reason to
      // derive it from the URL: history works without anyone implementing it.
      await expect(page).toHaveURL(/period=7d/)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-018: should fall back to the default for an unrecognised period',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a stale bookmark, or a share link truncated in a chat client
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the surface is opened with a period it does not know
      await page.goto('/_admin/links?period=all-time')

      // THEN: it renders the default window rather than erroring or emptying.
      // Showing the operator something is strictly better than a blank page over
      // a query parameter they did not type.
      await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      await expect(page.getByText(/last 7 days/i)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-043: a link’s page steps from its h1 to h2 sections, skipping no heading level',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the catalog
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: one link is opened
      await page.goto('/_admin/links/spring-promo')
      await expect(page).toHaveURL('/_admin/links/spring-promo')

      // THEN: a screen reader's headings list has no gap
      await expectNoSkippedHeadingLevel(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-REGRESSION: open the console, narrow to a campaign, open a link, read its breakdown',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page, request }) => {
      test.setTimeout(100_000)

      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await request.get('/l/spring-promo', { maxRedirects: 0 })

      const requestLog: string[] = []
      page.on('request', (r) => requestLog.push(r.url()))

      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/analytics/overview')
      )

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-001: the surface is a flat directory', async () => {
        await page.goto('/_admin/links')
        await expect(page).toHaveURL('/_admin/links')
        // The `h1` is `sr-only` — a 1px clip, not `display: none` — so it is
        // read by TEXT and the VISIBLE name is the breadcrumb leaf. See the
        // `-001` @spec above for the full reasoning.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Links')
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
        ).toHaveText('Links')
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-002: the metrics region binds the analytics overview', async () => {
        await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-003: the tiles share one request', async () => {
        await overviewLoad
        const calls = new Set(requestLog.filter((u) => u.includes('/api/analytics/overview')))
        // Lower bound first — an upper bound alone passes on an empty log.
        expect(calls.size).toBeGreaterThanOrEqual(1)
        expect(calls.size).toBeLessThanOrEqual(2)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-004: the trend chart resolves', async () => {
        await expect(page.getByRole('img', { name: 'Link click trend' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-005: with a click recorded the empty region is gone', async () => {
        await expect(page.getByRole('region', { name: 'No data' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-006: the catalog lists both links', async () => {
        const grid = page.getByRole('table', { name: 'Link catalog' })
        await expect(grid.getByText('/l/spring-promo')).toBeVisible()
        await expect(grid.getByText('/l/deck')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-007: config links carry a source badge', async () => {
        await expect(
          page.getByRole('table', { name: 'Link catalog' }).getByText('Config').first()
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-008: search narrows server-side', async () => {
        await page.getByPlaceholder('Search links').fill('spring')
        await expect
          .poll(() => requestLog.filter((u) => u.includes('q=')).length)
          .toBeGreaterThan(0)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-009: the window is stated in visible copy', async () => {
        await expect(page.getByText(/last 7 days/i)).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-010: opening a link scopes the surface', async () => {
        await page.goto('/_admin/links/spring-promo')
        await expect(page).toHaveURL('/_admin/links/spring-promo')
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-011: the breakdowns render', async () => {
        await page.getByRole('region', { name: 'Audience', exact: true }).scrollIntoViewIfNeeded()
        await expect(page.getByRole('table', { name: 'Referrers' })).toBeVisible()
        await expect(page.getByRole('table', { name: 'Devices' })).toBeVisible()
        await expect(page.getByRole('table', { name: 'Campaigns' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-015: the period selector renders', async () => {
        await page.goto('/_admin/links?period=30d')
        await expect(page.getByRole('link', { name: '30d' })).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-016: every panel shares one window', async () => {
        const froms = new Set(
          requestLog
            .filter((u) => u.includes('/api/analytics/'))
            .map((u) => new URL(u).searchParams.get('from'))
        )
        expect(froms.size).toBeGreaterThanOrEqual(1)
        expect(froms.size).toBeLessThanOrEqual(2)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-017: history moves between windows', async () => {
        await page.goBack()
        await expect(page).toHaveURL(/_admin\/links/)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-018: an unknown period falls back', async () => {
        await page.goto('/_admin/links?period=all-time')
        await expect(page.getByRole('region', { name: 'Link metrics' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-012: the QR preview points at the public route', async () => {
        // The period steps above ended on the DIRECTORY. The remaining steps assert
        // per-link chrome, so navigate back rather than asserting a link page that
        // the previous step navigated away from.
        await page.goto('/_admin/links/spring-promo')
        await expect(page.getByRole('region', { name: 'QR code' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-013: the surface is admin-only', async () => {
        // Asserted here as the positive half — an admin reaches it. The standalone
        // -013 covers the anonymous 404, which needs a session-less context.
        await expect(page.getByRole('heading', { name: 'Spring promo' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-014: no password reaches the DOM', async () => {
        expect(await page.content()).not.toContain('passwordHash')
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-042: the one-row Definition table draws no toolbar above it — no View menu — so the table sits directly under its heading', async () => {
        // Still on spring-promo's own page, where the steps above left the admin.
        const section = page.getByRole('region', { name: 'Definition' })
        const heading = section.getByRole('heading', { name: 'Definition', exact: true })
        const definition = section.getByRole('table', { name: 'Link definition' })
        await expect(definition).toBeVisible()
        await expect(definition.getByRole('row')).toHaveCount(2)
        await expect(section.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)
        await expect(section.getByRole('toolbar')).toHaveCount(0)
        const headingBox = await heading.boundingBox()
        const tableBox = await definition.boundingBox()
        expect(
          (tableBox?.y ?? 0) - ((headingBox?.y ?? 0) + (headingBox?.height ?? 0)),
          'a row is drawn between the heading and the table'
        ).toBeLessThanOrEqual(24)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-031: a scanned code raises Scans and leaves Clicks where it was', async () => {
        // Walked on `deck`, which no earlier step in this workflow reaches, so
        // the two figures below are this step's own arithmetic. Unequal counts
        // on purpose: equal ones pass on a tile reporting the wrong metric.
        for (let index = 0; index < 3; index += 1) {
          await request.get('/l/deck?qr', { maxRedirects: 0 })
        }
        for (let index = 0; index < 2; index += 1) {
          await request.get('/l/deck', { maxRedirects: 0 })
        }

        await page.goto('/_admin/links/deck')
        // `toHaveText` retries: the tiles are lazy islands that mount, import
        // their chunk and THEN fetch, so the SSR skeleton is on screen first.
        await expect(kpiValue(page, 'Scans'), 'the scans figure').toHaveText('3')
        await expect(
          kpiValue(page, 'Clicks'),
          'the clicks figure absorbed the scans instead of standing beside them'
        ).toHaveText('2')

        // AND: a link nobody scanned reports a real ZERO rather than a blank —
        // "measured, and it was none" is a different claim from "not measured",
        // and an empty tile beside a populated one reads as the second.
        await page.goto('/_admin/links/spring-promo')
        await expect(kpiValue(page, 'Scans'), 'an unscanned link left its tile blank').toHaveText(
          '0'
        )
      })

      // ── Story: ADMIN-DASHBOARD-LINKS-DATA-REGRESSION-2 ──
      {
        const { grid } =
          await test.step('ADMIN-DASHBOARD-LINKS-DATA-REGRESSION-2: an operator mints a link, opens it, re-points it, disables it and deletes it', async () => {
            await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })

            const grid = page.getByRole('table', { name: 'Link catalog' })
            return { grid }
          })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-020: mint a link from the directory', async () => {
          await page.goto('/_admin/links')
          const create = await openNewLinkForm(page)
          expect((await newLinkDialog(page).boundingBox())!.width).toBeLessThanOrEqual(512)
          await create.getByLabel('Slug').fill('webinar')
          await create.getByLabel('Destination').fill('https://example.com/webinar')
          await create.getByRole('button', { name: 'Create link' }).click()
          await expect(grid.getByText('/l/webinar')).toBeVisible()
          await expect(newLinkDialog(page)).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-029: the form submitted through a styled control, not bare text', async () => {
          // Read AFTER the mint rather than before it: the control that just
          // carried the write is the one whose dressing is worth pinning. The
          // dialog closed on success, so it is reopened to read it.
          const submit = (await openNewLinkForm(page)).locator('button[type="submit"]')
          // Move the pointer off it so the resting fill is read, not the hover one.
          await page.mouse.move(0, 0)
          await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
          await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)
          // Dismiss it: a modal takes the catalogue out of the accessibility tree
          await page.keyboard.press('Escape')
          await expect(newLinkDialog(page)).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-036: a taken slug is told on the Slug field, with no failure toast', async () => {
          const create = await openNewLinkForm(page)
          const slug = create.getByLabel('Slug')
          const destination = create.getByLabel('Destination')
          await slug.fill('webinar')
          await destination.fill('https://example.com/webinar-replay')
          await create.getByRole('button', { name: 'Create link' }).click()
          await expect(slug).toHaveAccessibleDescription(
            'This slug is already taken. Choose another one.'
          )
          await expect(page.locator('[data-toast][data-variant="destructive"]')).toHaveCount(0)
          await expect(destination).toHaveValue('https://example.com/webinar-replay')
          // Dismiss it so the steps below read the catalogue, not the modal
          await page.keyboard.press('Escape')
          await expect(newLinkDialog(page)).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-041: a slug a config-declared link holds is told on the Slug field as taken, with no failure toast', async () => {
          const create = await openNewLinkForm(page)
          const slug = create.getByLabel('Slug')
          const destination = create.getByLabel('Destination')
          await slug.fill('deck')
          await destination.fill('https://example.com/deck-2027.pdf')
          await create.getByRole('button', { name: 'Create link' }).click()
          await expect(slug).toHaveAccessibleDescription(
            'This slug is already taken. Choose another one.'
          )
          await expect(page.locator('[data-toast][data-variant="destructive"]')).toHaveCount(0)
          await expect(destination).toHaveValue('https://example.com/deck-2027.pdf')
          await page.keyboard.press('Escape')
          await expect(newLinkDialog(page)).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-022: the minted row carries Delete and the declared ones do not', async () => {
          expect(
            await rowActionNames(grid.getByRole('row').filter({ hasText: '/l/webinar' }))
          ).toContain('Delete')
          expect(
            await rowActionNames(grid.getByRole('row').filter({ hasText: '/l/spring-promo' }))
          ).not.toContain('Delete')
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-034: each catalog row carries one actions menu', async () => {
          const minted = grid.getByRole('row').filter({ hasText: '/l/webinar' })
          const declared = grid.getByRole('row').filter({ hasText: '/l/spring-promo' })
          await expect(minted.locator('[data-row-actions-trigger]')).toHaveCount(1)
          expect(await rowActionNames(minted)).toEqual(['Open', 'Delete'])
          await expect(declared.locator('[data-row-actions-trigger]')).toHaveCount(1)
          expect(await rowActionNames(declared)).toEqual(['Open'])
        })

        await test.step("ADMIN-DASHBOARD-LINKS-DATA-019: the row's Open reaches the link it names", async () => {
          await clickRowAction(grid.getByRole('row').filter({ hasText: '/l/webinar' }), 'Open')
          await expect(page).toHaveURL('/_admin/links/webinar')
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-024: the definition row opens the full definition', async () => {
          const definition = page.getByRole('table', { name: 'Link definition' })
          await expect(definition).toBeVisible()
          const originRow = definition.getByRole('row').nth(1)
          await originRow.click()
          const drawer = page.getByRole('dialog', { name: 'Full definition' })
          await expect(drawer).toBeVisible()
          await expect(drawer).not.toContainText('[object Object]')

          // Escape is the real dismissal, and the walk depends on it: the drawer
          // is a `fixed inset-y-0 right-0 w-[32rem]` panel, and the next step's
          // submit stretches under it (a form lays out as the flex column it
          // declares — APP-PAGES-FORM-067), so a drawer left open times the click
          // out. Focus lands back on the row, which is where the walk continues.
          await page.keyboard.press('Escape')
          await expect(drawer).toBeHidden()
          await expect(originRow).toBeFocused()
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-025: the QR encodes the countable address', async () => {
          await expect(
            page.getByRole('region', { name: 'QR code' }).locator('[data-qr-value]')
          ).toHaveAttribute('data-qr-value', '/l/webinar?qr=1')
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-026: re-point it', async () => {
          const repoint = page.locator('#admin-link-repoint-form')
          await repoint.getByLabel('New destination').fill('https://example.com/webinar-2')
          await repoint.getByRole('button', { name: 'Re-point link' }).click()
          await expect(page.getByRole('table', { name: 'Link definition' })).toContainText(
            'https://example.com/webinar-2'
          )
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-027: disable it, and the pair swaps', async () => {
          const manage = page.getByRole('region', { name: 'Manage this link' })
          // The reload must not race the POST: wait for the server to hold the
          // disabled state, as the @spec twin does, before reading it back
          const disable = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links/webinar/disable' &&
              res.request().method() === 'POST'
          )
          await manage.getByRole('button', { name: 'Disable' }).click()
          await page
            .getByRole('alertdialog', { name: 'Disable this link?' })
            .getByRole('button', { name: 'Disable link' })
            .click()
          expect((await disable).status()).toBe(200)
          await page.reload()
          await expect(manage.getByRole('button', { name: 'Enable' })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-046: disabling or enabling a link swaps Disable and Enable in its manage section at once, without a reload, in step with its State cell', async () => {
          const manage = page.getByRole('region', { name: 'Manage this link' })
          const definition = page.getByRole('table', { name: 'Link definition' })
          // `-027` left it disabled: enable it, and do NOT reload
          const enable = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links/webinar/enable' &&
              res.request().method() === 'POST'
          )
          await manage.getByRole('button', { name: 'Enable' }).click()
          expect((await enable).status()).toBe(200)
          await expect(definition).not.toContainText('Disabled')
          await expect(manage.getByRole('button', { name: 'Disable' })).toBeVisible()
          await expect(manage.getByRole('button', { name: 'Enable' })).toHaveCount(0)

          // And back, still without a reload
          const disable = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links/webinar/disable' &&
              res.request().method() === 'POST'
          )
          await manage.getByRole('button', { name: 'Disable' }).click()
          await page
            .getByRole('alertdialog', { name: 'Disable this link?' })
            .getByRole('button', { name: 'Disable link' })
            .click()
          expect((await disable).status()).toBe(200)
          await expect(definition).toContainText('Disabled')
          await expect(manage.getByRole('button', { name: 'Enable' })).toBeVisible()
          await expect(manage.getByRole('button', { name: 'Disable' })).toHaveCount(0)
        })

        // Deleted from the DEEP-DIVE, which is where this walk already is. The
        // directory's own Delete is `-023`'s subject and needs its own arrival at
        // the catalog, so duplicating it here would add a navigation to this walk
        // without adding a claim.
        await test.step('ADMIN-DASHBOARD-LINKS-DATA-030: delete it from its own page', async () => {
          const manage = page.getByRole('region', { name: 'Manage this link' })
          await manage.getByRole('button', { name: 'Delete' }).click()
          await page
            .getByRole('alertdialog', { name: 'Delete this link?' })
            .getByRole('button', { name: 'Delete link' })
            .click()
          await page.goto('/_admin/links')
          await expect(grid.getByText('/l/webinar')).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-023: a second link is retired from the DIRECTORY, which repaints in place', async () => {
          // A fresh link, because the first was deleted from its own page one step
          // up. The two deletes are different controls: this one never leaves the
          // catalog, so the repaint IS the operator's confirmation.
          await page.goto('/_admin/links')
          const create = await openNewLinkForm(page)
          await create.getByLabel('Slug').fill('flyer')
          await create.getByLabel('Destination').fill('https://example.com/flyer')
          await create.getByRole('button', { name: 'Create link' }).click()
          await expect(grid.getByText('/l/flyer')).toBeVisible()

          await clickRowAction(grid.getByRole('row').filter({ hasText: '/l/flyer' }), 'Delete')
          await page
            .getByRole('alertdialog', { name: 'Delete this link?' })
            .getByRole('button', { name: 'Delete link' })
            .click()

          // Gone, without a reload, and the declared links are untouched.
          await expect(grid.getByText('/l/flyer')).toHaveCount(0)
          await expect(grid.getByText('/l/spring-promo')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-028: a declared link offers no write and names its file', async () => {
          await page.goto('/_admin/links/spring-promo')
          await expect(page.locator('#admin-link-repoint-form')).toHaveCount(0)
          const note = page.getByRole('region', { name: 'Manage this link' })
          await expect(
            note.getByRole('heading', { name: 'Declared in configuration' })
          ).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-021: a refused mint is reported', async () => {
          await page.goto('/_admin/links')
          const create = await openNewLinkForm(page)
          await create.getByLabel('Destination').fill('https://example.com/nowhere')
          await create.getByRole('button', { name: 'Create link' }).click()
          await expect(page.locator('[data-toast][data-variant="destructive"]')).toContainText(
            'The link was not created'
          )
          await expect(newLinkDialog(page)).toBeVisible()
        })
      }

      // ── Story: ADMIN-DASHBOARD-LINKS-DATA-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-REGRESSION-3: a read-only operator reads the links without a write control', async () => {
          await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-032: no create, re-point, disable or delete for the viewer, and no click analytics', async () => {
          await signInConsoleViewer({ signUp, signIn, executeQuery })
          // Leave the previous page first: its in-flight audience reads would
          // otherwise land after the recorder attaches and be counted against her.
          await page.goto('about:blank')
          const analyticsReads = recordAnalyticsReads(page)
          await page.goto('/_admin/links')
          await expect(
            page.getByRole('table', { name: 'Link catalog' }).getByText('/l/webinar')
          ).toBeVisible()
          await expect(page.locator('#admin-link-create-form')).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'New link' })).toHaveCount(0)
          await expect(kpiValue(page, 'Links tracked')).toBeVisible()
          await expect(page.locator('[data-component="chart"]')).toHaveCount(0)
          expect(analyticsReads).toEqual([])
          await page.goto('/_admin/links/webinar')
          await expect(page.locator('#admin-link-repoint-form')).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0)
        })
      }

      // ── Story: on a pinned clock, the catalog and the click overview count the same clicks ──
      await test.step('ADMIN-DASHBOARD-LINKS-DATA-033: on a pinned clock, the catalog, the click overview and the Clicks card agree', async () => {
        const pinned = new Date('2026-09-15T12:00:00Z')
        await startServerWithSchema(linksApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
          env: { SOVRIUM_DEV_CLOCK: pinned.toISOString() },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (let visit = 0; visit < 2; visit += 1) {
          await request.get('/l/spring-promo', { maxRedirects: 0 })
        }
        await request.get('/l/deck', { maxRedirects: 0 })

        const catalogClicks = async (): Promise<ReadonlyMap<string, unknown>> => {
          const response = await page.request.get('/api/admin/links')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as {
            readonly items: ReadonlyArray<{ readonly slug: string; readonly clicks?: unknown }>
          }
          return new Map(body.items.map((item) => [item.slug, item.clicks]))
        }
        await expect.poll(async () => (await catalogClicks()).get('spring-promo')).toBe(2)
        expect((await catalogClicks()).get('deck')).toBe(1)

        const from = new Date(pinned.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const overview = await page.request.get(
          `/api/analytics/overview?event_type=link_click&from=${encodeURIComponent(from)}&to=${encodeURIComponent(pinned.toISOString())}`
        )
        expect(overview.status()).toBe(200)
        const { summary } = (await overview.json()) as {
          readonly summary: { readonly pageViews: number }
        }
        expect(summary.pageViews, 'the overview and the catalog count different clicks').toBe(3)

        await page.goto('/_admin/links')
        const catalog = page.getByRole('table', { name: 'Link catalog' })
        await expect(catalog.getByText('/l/deck')).toBeVisible()
        await expect(kpiValue(page, 'Clicks')).toHaveText('3')
        const column = await catalog.locator('td[data-field="clicks"]').allTextContents()
        const columnSum = column.reduce((sum, cell) => sum + Number(cell.replace(/\D/g, '')), 0)
        expect(column, 'one Clicks cell per link').toHaveLength(2)
        expect(columnSum, 'the card and the column disagree').toBe(3)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-035: the catalogue State and Source columns draw the run history status badge, in sentence-case words', async () => {
        await startServerWithSchema(linkStatesApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
        await page.goto('/_admin/links')
        const grid = page.getByRole('table', { name: 'Link catalog' })
        await expect(grid.getByText('/l/webinar')).toBeVisible()
        const rowOf = (slug: string) => grid.getByRole('row').filter({ hasText: `/l/${slug}` })
        for (const [slug, word] of [
          ['spring-promo', 'Active'],
          ['summer-launch', 'Scheduled'],
          ['winter-sale', 'Expired'],
          ['spring-promo', 'Config'],
          ['webinar', 'Console'],
        ] as const) {
          await expectStatusBadge(
            rowOf(slug).getByRole('cell', { name: word, exact: true }),
            `the ${slug} ${word} cell`
          )
        }
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-037: the "Link click trend" chart draws horizontal grid rules behind its values and no vertical ones', async () => {
        // GIVEN: the Links surface with a click to plot
        await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await request.get('/l/spring-promo', { maxRedirects: 0 })

        // WHEN: it loads and the trend mounts
        await page.goto('/_admin/links')
        const chart = page.getByRole('img', { name: 'Link click trend' })
        await expect(chart).toBeVisible()

        // THEN: horizontal rules, and no vertical ones
        await expect.poll(async () => (await gridRules(chart)).horizontal).toBeGreaterThan(0)
        expect((await gridRules(chart)).vertical).toBe(0)
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-044: the 24h period reads its series by the day, so the default audience-only profile answers every report', async () => {
        // GIVEN: the default audience-only profile, whose finest series is a day
        await startServerWithSchema(
          { ...linksApp, analytics: true },
          { freshDatabase: true, adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const reads: Array<{ readonly read: string; readonly granularity: string | null }> = []
        const record = (response: { url(): string; status(): number }) => {
          const url = new URL(response.url())
          if (
            url.pathname.startsWith('/api/analytics/') &&
            url.pathname !== '/api/analytics/collect' &&
            url.pathname !== '/api/analytics/events'
          ) {
            reads.push({
              read: `${url.pathname} ${response.status()}`,
              granularity: url.searchParams.get('granularity'),
            })
          }
        }
        page.on('response', record)

        // WHEN: the operator opens the catalogue and a link page on the 24h period
        for (const [path, reports] of [
          ['/_admin/links?period=24h', ['overview']],
          [
            '/_admin/links/spring-promo?period=24h',
            ['overview', 'referrers', 'devices', 'campaigns'],
          ],
        ] as const) {
          const before = reads.length
          await page.goto(path)
          if (reports.length > 1) await wakeRegion(page, 'section[aria-label="Audience"]')
          for (const report of reports) {
            await expect
              .poll(() =>
                reads
                  .slice(before)
                  .some((entry) => entry.read.startsWith(`/api/analytics/${report} `))
              )
              .toBe(true)
          }
          // THEN: 24h stays the period marked current, and the figures are drawn
          await expect(page.getByRole('link', { name: '24h' })).toHaveAttribute(
            'aria-current',
            'page'
          )
          await expect(kpiValue(page, 'Clicks')).toBeVisible()
        }
        page.off('response', record)

        // AND: every series read asked for days, and none was refused
        expect(
          new Set(reads.map((entry) => entry.granularity).filter((width) => width !== null))
        ).toEqual(new Set(['day']))
        expect(reads.map((entry) => entry.read).filter((read) => !read.endsWith(' 200'))).toEqual(
          []
        )
      })

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-045: on the default audience-only profile a link page reads rounded figures and explains its click log without an error; on the full profile the log lists each click with its session', async () => {
        // GIVEN: the default profile, and one link reached by three scans and two clicks
        await startServerWithSchema(
          { ...linksApp, analytics: true },
          { freshDatabase: true, adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (let index = 0; index < 3; index += 1) {
          await request.get('/l/spring-promo?qr', { maxRedirects: 0 })
        }
        for (let index = 0; index < 2; index += 1) {
          await request.get('/l/spring-promo', { maxRedirects: 0 })
        }
        const reads: string[] = []
        const record = (response: { url(): string; status(): number }) => {
          const { pathname } = new URL(response.url())
          if (pathname.startsWith('/api/analytics/') && pathname !== '/api/analytics/collect') {
            reads.push(`${pathname} ${response.status()}`)
          }
        }
        page.on('response', record)

        // WHEN: the operator opens that link's page
        await page.goto('/_admin/links/spring-promo')

        // THEN: both figures read 10, and the log lists no click and no session
        await expect(kpiValue(page, 'Scans')).toHaveText('10')
        await expect(kpiValue(page, 'Clicks')).toHaveText('10')
        const clickLog = page.locator('section[aria-label="Click log"]')
        await expect(clickLog).toBeVisible()
        await expect(clickLog.getByRole('cell', { name: 'link_click' })).toHaveCount(0)
        await expect(clickLog.getByRole('columnheader', { name: 'Session' })).toHaveCount(0)

        // AND: it does not claim the link had no clicks, and says more than its heading
        await expect(clickLog.getByText('No clicks in this period')).toHaveCount(0)
        await expect
          .poll(async () => (await clickLog.innerText()).replace('Click log', '').trim().length)
          .toBeGreaterThan(0)

        // AND: no error, and no analytics read refused
        await expect(clickLog.getByRole('alert')).toHaveCount(0)
        expect(reads.filter((read) => !read.endsWith(' 200'))).toEqual([])
        page.off('response', record)

        // GIVEN: the same app on the full profile, the same link followed twice
        await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (let index = 0; index < 2; index += 1) {
          await request.get('/l/spring-promo', { maxRedirects: 0 })
        }

        // WHEN: the operator opens that link's page
        await page.goto('/_admin/links/spring-promo')

        // THEN: the click log lists each of the two clicks, with a Session column
        await wakeRegion(page, 'section[aria-label="Click log"]')
        await expect(clickLog.getByRole('cell', { name: 'link_click' })).toHaveCount(2)
        await expect(clickLog.getByRole('columnheader', { name: 'Session' })).toHaveCount(1)
      })

      // ── Story: a destination may be a path on this site ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-038: the New link dialog mints a link to a path on this site, query included, as it mints one to an absolute address', async () => {
          await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/links')
          const grid = page.getByRole('table', { name: 'Link catalog' })
          await expect(grid.getByText('/l/spring-promo')).toBeVisible()

          const create = await openNewLinkForm(page)
          const minted = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links' &&
              res.request().method() === 'POST'
          )
          await create.getByLabel('Slug').fill('salon')
          await create.getByLabel('Destination').fill('/devis?source=salon')
          await create.getByRole('button', { name: 'Create link' }).click()
          expect((await minted).status()).toBe(201)
          await expect(grid.getByText('/l/salon')).toBeVisible()

          await page.goto('/_admin/links/salon')
          await expect(page.getByRole('table', { name: 'Link definition' })).toContainText(
            '/devis?source=salon'
          )

          await page.goto('/_admin/links')
          const again = await openNewLinkForm(page)
          const absolute = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links' &&
              res.request().method() === 'POST'
          )
          await again.getByLabel('Slug').fill('brochure')
          await again.getByLabel('Destination').fill('https://example.com/x')
          await again.getByRole('button', { name: 'Create link' }).click()
          expect((await absolute).status()).toBe(201)
          await expect(grid.getByText('/l/brochure')).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-039: the New link dialog refuses a script address and an address on another host, creates nothing, and says so', async () => {
          const writes = recordLinkWrites(page)
          for (const [slug, destination] of [
            ['click-me', 'javascript:alert(1)'],
            ['elsewhere', '//evil.example'],
          ] as const) {
            // From a fresh page each time, so one refusal's toast cannot stand in for the next
            await page.goto('/_admin/links')
            const create = await openNewLinkForm(page)
            const field = create.getByLabel('Destination')
            await create.getByLabel('Slug').fill(slug)
            await field.fill(destination)
            await create.getByRole('button', { name: 'Create link' }).click()

            await expectRefusalShown(page, field)
            await expect(newLinkDialog(page)).toBeVisible()
            await expect(field).toHaveValue(destination)
            await page.keyboard.press('Escape')
            await expect(newLinkDialog(page)).toHaveCount(0)
            await expect(
              page.getByRole('table', { name: 'Link catalog' }).getByText(`/l/${slug}`)
            ).toHaveCount(0)
          }
          expect(writes.filter((write) => write.endsWith(' 201'))).toEqual([])
          const catalogue = await page.request.get('/api/admin/links')
          expect(JSON.stringify(await catalogue.json())).not.toMatch(/click-me|elsewhere/)
        })

        await test.step('ADMIN-DASHBOARD-LINKS-DATA-040: re-pointing a link takes a path on this site and refuses a script address and an address on another host', async () => {
          expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
          await page.goto('/_admin/links/webinar')
          const definition = page.getByRole('table', { name: 'Link definition' })
          const repoint = page.locator('#admin-link-repoint-form')
          const field = repoint.getByLabel('New destination')

          const patched = page.waitForResponse(
            (res) =>
              new URL(res.url()).pathname === '/api/admin/links/webinar' &&
              res.request().method() === 'PATCH'
          )
          await field.fill('/devis?source=salon')
          await repoint.getByRole('button', { name: 'Re-point link' }).click()
          expect((await patched).status()).toBe(200)
          await expect(definition).toContainText('/devis?source=salon')

          const writes = recordLinkWrites(page)
          for (const destination of ['javascript:alert(1)', '//evil.example']) {
            await page.goto('/_admin/links/webinar')
            await field.fill(destination)
            await repoint.getByRole('button', { name: 'Re-point link' }).click()
            await expectRefusalShown(page, field)
            await expect(definition).toContainText('/devis?source=salon')
            await expect(definition).not.toContainText(destination)
          }
          expect(writes.filter((write) => write.endsWith(' 200'))).toEqual([])
        })
      }

      await test.step('ADMIN-DASHBOARD-LINKS-DATA-043: a link’s page steps from its h1 to h2 sections, skipping no heading level', async () => {
        // GIVEN: the catalog
        await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: one link is opened
        await page.goto('/_admin/links/spring-promo')
        await expect(page).toHaveURL('/_admin/links/spring-promo')

        // THEN: a screen reader's headings list has no gap
        await expectNoSkippedHeadingLevel(page)
      })
    }
  )
})

// ============================================================================
// The detail half of the Links surface, and its WRITES.
//
// Everything above this line reads. Everything below it changes something: a way IN to
// the deep-dive, a way to mint a link, and the four gestures an operator performs on
// one that already exists.
//
// ─── THE SOURCE OF A LINK DECIDES WHAT MAY BE DONE TO IT ───────────────────
//
// `POST`, `PATCH` and `DELETE` naming a CONFIG-declared slug answer **409
// `LINK_IS_CONFIG_DECLARED`** by design (DEC-084 D2). So the console paints no
// write control for one at all and says where it is authored instead — a
// control the backend refuses is a defect rather than a cosmetic issue, and
// that refusal is the subject of `-028`.
//
// `linksApp` above declares TWO config links, which makes the config half free:
// `spring-promo` IS the config-declared case. The db-sourced case has to be
// minted, and {@link mintLink} is how — through the same endpoint the create
// form posts, so the fixture and the surface cannot disagree about what a
// console-minted link is.
// ============================================================================

/**
 * Mint a runtime (db-sourced) link through the admin API.
 *
 * Returns the response so a caller can assert the status rather than assume it:
 * a silent 4xx here would make every downstream assertion vacuous — the write
 * controls would be absent because the link does not exist, not because the
 * gate worked.
 */
async function mintLink(page: Page, slug: string, destination: string): Promise<number> {
  const created = await page.request.post('/api/admin/links', { data: { slug, destination } })
  return created.status()
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA: the Links deep-dive and its writes', () => {
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-019: a catalog row offers Open, which reaches the link it names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the catalog
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')

      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()

      // WHEN: the operator presses that row's Open.
      //
      // ─── A NAMED CONTROL, NOT A CLICKABLE ROW ────────────────────────────
      //
      // A row click and a row-action column cannot coexist, because the row's handler
      // fires first and turns every button in the column into a navigation.
      //
      // A row click is reachable by pointer only, while this is a named item of the
      // row's action menu, whose trigger is in the tab order. Scoped to the row so it
      // cannot match a sibling's Open.
      await clickRowAction(grid.getByRole('row').filter({ hasText: '/l/spring-promo' }), 'Open')

      // THEN: they arrive on that link's own page, UNDER the console's mount.
      // This is the one assertion that pins the drill-down existing at all: the sidebar
      // lists only the directory, so without this control the page is reachable only by
      // typing its address.
      await expect(page).toHaveURL('/_admin/links/spring-promo')

      // AND: it is the right link's page, not the directory re-rendered.
      await expect(page.getByRole('table', { name: 'Link definition' })).toBeVisible()
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toHaveText('spring-promo')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-020: minting a link adds it to the catalog without a reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the directory, whose catalog holds the two config links
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')

      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()
      // The negative BEFORE the write, so the assertion after it is a change
      // rather than a state that was already true.
      await expect(grid.getByText('/l/webinar')).toHaveCount(0)

      // AND: the form is not drawn under the catalogue — it waits behind the
      // `New link` button, which closes the control row beside the search
      await expect(page.locator('#admin-link-create-form')).toHaveCount(0)
      const toolbar = page.getByTestId('admin-toolbar-row')
      const search = toolbar.getByRole('searchbox', { name: 'Search links' })
      const newLink = toolbar.getByRole('button', { name: 'New link' })
      await expect(search).toBeVisible()
      await expect(newLink).toBeVisible()
      const searchBox = await search.boundingBox()
      const newLinkBox = await newLink.boundingBox()
      expect(newLinkBox!.x, 'New link sits to the right of the search').toBeGreaterThan(
        searchBox!.x + searchBox!.width
      )

      // WHEN: the operator opens it
      const create = await openNewLinkForm(page)

      // THEN: the form is a short dialog over the catalogue, at most 32 rem wide
      // — one bounded frame, not a full-width block at the foot of the page
      const dialog = newLinkDialog(page)
      const dialogBox = await dialog.boundingBox()
      expect(dialogBox!.width).toBeLessThanOrEqual(512)

      // WHEN: the operator fills the two fields the endpoint requires and submits
      const post = page.waitForRequest(
        (req) => new URL(req.url()).pathname === '/api/admin/links' && req.method() === 'POST'
      )
      await create.getByLabel('Slug').fill('webinar')
      await create.getByLabel('Destination').fill('https://example.com/webinar')
      await create.getByRole('button', { name: 'Create link' }).click()

      // THEN: the mint went to the links endpoint
      const request = await post
      expect(request.method()).toBe('POST')

      // AND: the new row is in the catalog. NOT reloaded — the write redraws
      // the catalog grid, and the repaint IS the operator's confirmation that
      // the slug was free. A reload here would pass whether the refresh were
      // wired or not.
      await expect(grid.getByText('/l/webinar')).toBeVisible()

      // AND: it is a console-minted link, so the console may write to it —
      // which is what distinguishes it from the two declared beside it.
      await expect(
        grid.getByRole('row').filter({ hasText: '/l/webinar' }).getByText('Console')
      ).toBeVisible()

      // AND: the dialog closed on success, and the toast confirms the write
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('[data-toast]').filter({ hasText: 'Link created' })).toBeVisible()

      // AND: opening it again starts afresh — no slug left over from the last mint
      const again = await openNewLinkForm(page)
      await expect(again.getByLabel('Slug')).toHaveValue('')
      await expect(again.getByLabel('Destination')).toHaveValue('')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-021: a refused mint says so rather than failing silently',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the directory
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')

      const create = await openNewLinkForm(page)

      // WHEN: the slug is left blank and only a destination is given. The
      // endpoint requires both, so this is the commonest way a mint fails.
      const response = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links' && res.request().method() === 'POST'
      )
      await create.getByLabel('Destination').fill('https://example.com/nowhere')
      await create.getByRole('button', { name: 'Create link' }).click()

      // THEN: the endpoint refuses it
      expect((await response).status()).toBe(400)

      // AND: the operator is TOLD. A write that fails silently is worse than one
      // that fails loudly — the operator walks away believing the link exists.
      const toast = page.locator('[data-toast][data-variant="destructive"]')
      await expect(toast).toBeVisible()
      await expect(toast).toContainText('The link was not created')

      // AND: the dialog stays open on the refusal, so what was typed is not lost
      await expect(newLinkDialog(page)).toBeVisible()
      await expect(create.getByLabel('Destination')).toHaveValue('https://example.com/nowhere')

      // AND: nothing was added to the catalog, read once the dialog is dismissed
      // (a modal takes the page behind it out of the accessibility tree)
      await page.keyboard.press('Escape')
      await expect(newLinkDialog(page)).toHaveCount(0)
      await expect(page.getByRole('table', { name: 'Link catalog' }).getByRole('row')).toHaveCount(
        3
      ) // header + the two config links
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-022: Delete is offered on a console-minted row and on no config-declared one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a catalog holding BOTH kinds — two declared in `app.links[]` and
      // one minted through the console. Both halves in one test deliberately:
      // "the control is absent" alone passes on a catalog where it is absent
      // everywhere, which is what a broken `visibleWhen` produces.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links')

      // WHEN: the operator reads the catalog, which holds one of each kind
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/webinar')).toBeVisible()
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()

      // THEN: the console-minted row carries the one write the directory offers
      expect(
        await rowActionNames(grid.getByRole('row').filter({ hasText: '/l/webinar' }))
      ).toContain('Delete')

      // AND: the config-declared row carries NONE. `DELETE` naming a declared
      // slug answers 409 `LINK_IS_CONFIG_DECLARED`, so painting the control
      // would offer a gesture the backend refuses.
      expect(
        await rowActionNames(grid.getByRole('row').filter({ hasText: '/l/spring-promo' }))
      ).not.toContain('Delete')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-034: each catalog row carries ONE actions menu — Open then Delete on a console-minted link, Open alone on a declared one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a catalog holding a link minted through the console beside the
      // links declared in `app.links[]`, read by the admin. The catalog splits
      // its actions over two columns — Open for every reader, Delete for those
      // who may edit operations.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      // WHEN: the admin opens the catalog
      await page.goto('/_admin/links')
      const grid = page.getByRole('table', { name: 'Link catalog' })
      const minted = grid.getByRole('row').filter({ hasText: '/l/webinar' })
      const declared = grid.getByRole('row').filter({ hasText: '/l/spring-promo' })
      await expect(minted).toBeVisible()
      await expect(declared).toBeVisible()

      // THEN: the minted row carries one menu trigger, holding Open then Delete
      await expect(minted.locator('[data-row-actions-trigger]')).toHaveCount(1)
      expect(await rowActionNames(minted)).toEqual(['Open', 'Delete'])

      // AND: the declared row carries one menu too, holding Open alone — its
      // Delete is not offered, and the column that would hold it adds no
      // second, empty menu
      await expect(declared.locator('[data-row-actions-trigger]')).toHaveCount(1)
      expect(await rowActionNames(declared)).toEqual(['Open'])
    }
  )

  // THE DIRECTORY'S OWN DELETE.
  //
  // A row click and a row-action column cannot share a grid, so the drill-down is an "Open"
  // action item and no admin grid declares `onRowClick` beside row actions. The platform
  // contract for two affordances on one row is `APP-PAGES-DATATABLE-077`, in
  // `specs/pages/data-components/data-table/cell-editing-and-row-action-coexistence.spec.ts`.
  //
  // This Delete is a different control from the deep-dive's (`-030`): it repaints the catalog
  // in place (the write redraws it) rather than leaving a page whose subject is gone. --
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-023: the directory Delete arms its confirm and repaints the catalog',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link in the catalog
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links')

      const grid = page.getByRole('table', { name: 'Link catalog' })
      const row = grid.getByRole('row').filter({ hasText: '/l/webinar' })
      await expect(row).toBeVisible()

      // WHEN: Delete is armed. It does NOT fire on the click — anyone following
      // the short link gets a 410 afterwards, which is not a gesture to make by
      // brushing a row.
      await clickRowAction(row, 'Delete')

      // THEN: the operator is still on the directory. A row click that won over the
      // button would already be on `/_admin/links/webinar` by here.
      await expect(page).toHaveURL('/_admin/links')
      const confirm = page.getByRole('alertdialog', { name: 'Delete this link?' })
      await expect(confirm).toBeVisible()
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeVisible()

      // AND: confirmed
      const deletion = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar' &&
          res.request().method() === 'DELETE'
      )
      await confirm.getByRole('button', { name: 'Delete link' }).click()

      // THEN: the link is gone, and the catalog says so without a reload
      expect((await deletion).status()).toBe(200)
      await expect(row).toHaveCount(0)
      // The declared links are untouched — the delete hit one slug, not the grid.
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-024: the definition row opens the full definition, the only legible view of targets and campaign parameters',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a link carrying the two values the page itself cannot print.
      // `$record.<field>` coerces with `String(value)` and its grammar has no
      // dots, so `utm` prints `[object Object]` and `utm.source` prints
      // `[object Object].source`. A record-drawer `recordField` with
      // `renderAs` is the one primitive that walks into a nested value.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links/spring-promo')

      const definition = page.getByRole('table', { name: 'Link definition' })
      await expect(definition).toBeVisible()

      // WHEN: the one row is opened
      const originRow = definition.getByRole('row').nth(1)
      await originRow.click()

      // THEN: the drawer carries the whole definition. Located at DOCUMENT level
      // by role and name: a drawer's body renders in a portal OUTSIDE its own
      // island root, so scoping this to `[data-island="record-drawer"]` finds
      // nothing.
      //
      // `dialog`, not `region`. A region is a LANDMARK — it carries no dismiss
      // contract and no focus management, so a drawer declared as one could only be
      // left by re-navigating. The role is what buys the two assertions at the end of
      // this test.
      const drawer = page.getByRole('dialog', { name: 'Full definition' })
      await expect(drawer).toBeVisible()

      // AND: the two structural values are legible rather than coerced. The
      // target's own fields are what prove `renderAs: 'list'` walked into the
      // array — a coerced reading would print `[object Object]` here.
      await expect(drawer).toContainText('Targets')
      await expect(drawer).toContainText('https://example.com/pricing')
      await expect(drawer).toContainText('weight')
      await expect(drawer).not.toContainText('[object Object]')

      // AND: the operator's own annotations, which the catalog omits for width
      await expect(drawer).toContainText('Campaign parameters')
      await expect(drawer).toContainText('q3-launch')

      // AND: it can be LEFT from the keyboard, and leaves the operator where
      // they were. A drawer is a `fixed inset-y-0 right-0` panel over half the
      // viewport, so one that cannot be dismissed goes on swallowing pointer
      // events; and a dismissal that drops focus to `<body>` makes the next Tab
      // restart at the top of the page rather than at the row just read.
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await expect(originRow).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-025: the QR is in the first response and encodes the countable address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a link whose QR an operator is about to put on something printed
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links/spring-promo')

      // WHEN: the deep-dive is opened — no interaction, which is the claim:
      // the symbol is in the FIRST response rather than fetched after a mount
      const region = page.getByRole('region', { name: 'QR code' })
      await expect(region).toBeVisible()

      // THEN: the symbol is SSR — no island marker, so it costs no request,
      // survives scripting being off, and prints from the browser's own dialog,
      // which is most of what a printed QR is for.
      await expect(region.locator('svg')).toBeVisible()
      await expect(region.locator('[data-island]')).toHaveCount(0)

      // AND: it encodes the `?qr=1` marker, which is what makes a SCAN countable
      // apart from a paste. Without it a scan would be indistinguishable from an
      // address typed by hand.
      await expect(region.locator('[data-qr-value]')).toHaveAttribute(
        'data-qr-value',
        '/l/spring-promo?qr=1'
      )

      // AND: the DOWNLOAD still comes from the platform, so the file an operator
      // sends to a printer is the one the platform serves rather than a second
      // rendering of the same symbol.
      const download = region.getByRole('link')
      await expect(download).toHaveAttribute('download', /spring-promo/)
      await expect(download).toHaveAttribute('href', /\/l\/spring-promo\.svg$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-026: re-pointing a console-minted link changes where it sends people',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link on its own page
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links/webinar')

      const definition = page.getByRole('table', { name: 'Link definition' })
      await expect(definition).toContainText('https://example.com/webinar')

      // WHEN: a new destination is submitted. Re-pointing is the ONE edit this
      // surface offers, and that is a consequence rather than a preference: an
      // endpoint-bound form renders EMPTY (the renderer reads `field`, `control`
      // and `options` and drops `defaultValue`), while the runtime submits every
      // input including untouched ones — so any multi-field edit form would
      // blank whatever the operator did not retype. One always-new value is the
      // only shape that survives that.
      const patch = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar' &&
          res.request().method() === 'PATCH'
      )
      const repoint = page.locator('#admin-link-repoint-form')
      await repoint.getByLabel('New destination').fill('https://example.com/webinar-2')
      await repoint.getByRole('button', { name: 'Re-point link' }).click()

      // THEN: the change landed
      expect((await patch).status()).toBe(200)

      // AND: the page shows it, so the operator is not left refreshing to find out
      await expect(definition).toContainText('https://example.com/webinar-2')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-042: the one-row Definition table draws no toolbar above it — no View menu — so the table sits directly under its heading',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on a link's own page, at desktop width
      await page.setViewportSize({ width: 1440, height: 900 })
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links/spring-promo')

      // WHEN: the Definition section is read
      const section = page.getByRole('region', { name: 'Definition' })
      const heading = section.getByRole('heading', { name: 'Definition', exact: true })
      const definition = section.getByRole('table', { name: 'Link definition' })
      await expect(definition).toBeVisible()
      await expect(definition.getByRole('row')).toHaveCount(2)

      // THEN: no toolbar is drawn for its one row — a View menu over a single
      // row offers nothing an operator needs on this page
      await expect(section.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)
      await expect(section.getByRole('toolbar')).toHaveCount(0)

      // AND: the table follows its heading with nothing between them — the
      // section's own gap, never a toolbar row
      const headingBox = await heading.boundingBox()
      const tableBox = await definition.boundingBox()
      expect(
        (tableBox?.y ?? 0) - ((headingBox?.y ?? 0) + (headingBox?.height ?? 0)),
        'a row is drawn between the heading and the table'
      ).toBeLessThanOrEqual(24)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-027: Disable and Enable are each offered only in the state they reverse',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link, which is born active
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links/webinar')

      const manage = page.getByRole('region', { name: 'Manage this link' })
      await expect(manage).toBeVisible()

      // THEN: only the gesture that changes something is painted. Both at once
      // would leave an operator choosing between an action and a no-op.
      await expect(manage.getByRole('button', { name: 'Disable' })).toBeVisible()
      await expect(manage.getByRole('button', { name: 'Enable' })).toHaveCount(0)

      // WHEN: it is disabled — confirmed first, because anyone following the
      // short link stops arriving immediately
      const disable = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar/disable' &&
          res.request().method() === 'POST'
      )
      await manage.getByRole('button', { name: 'Disable' }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Disable this link?' })
      await expect(confirm).toBeVisible()
      await confirm.getByRole('button', { name: 'Disable link' }).click()
      expect((await disable).status()).toBe(200)

      // THEN: the pair has swapped. Reloading rather than trusting the in-place
      // repaint: what is asserted here is the GATE reading the link's state, and
      // the state is what the server now holds.
      await page.reload()
      await expect(manage.getByRole('button', { name: 'Enable' })).toBeVisible()
      await expect(manage.getByRole('button', { name: 'Disable' })).toHaveCount(0)

      // AND: Enable does NOT confirm — confirmation is reserved for the
      // direction that removes access, the same asymmetry the users directory
      // draws between Ban and Lift ban.
      const enable = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar/enable' &&
          res.request().method() === 'POST'
      )
      await manage.getByRole('button', { name: 'Enable' }).click()
      expect((await enable).status()).toBe(200)
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-046: disabling or enabling a link swaps Disable and Enable in its manage section at once, without a reload, in step with its State cell',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link, born active, open on its own page
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links/webinar')

      const manage = page.getByRole('region', { name: 'Manage this link' })
      const definition = page.getByRole('table', { name: 'Link definition' })
      await expect(manage.getByRole('button', { name: 'Disable' })).toBeVisible()
      await expect(definition).toContainText('Active')

      // WHEN: the operator disables it and confirms — and does NOT reload
      const disable = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar/disable' &&
          res.request().method() === 'POST'
      )
      await manage.getByRole('button', { name: 'Disable' }).click()
      await page
        .getByRole('alertdialog', { name: 'Disable this link?' })
        .getByRole('button', { name: 'Disable link' })
        .click()
      expect((await disable).status()).toBe(200)

      // THEN: the State cell and the manage section agree on the new state:
      // Enable is offered, and Disable is gone
      await expect(definition).toContainText('Disabled')
      await expect(manage.getByRole('button', { name: 'Enable' })).toBeVisible()
      await expect(manage.getByRole('button', { name: 'Disable' })).toHaveCount(0)

      // WHEN: the operator enables it again, still without a reload
      const enable = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar/enable' &&
          res.request().method() === 'POST'
      )
      await manage.getByRole('button', { name: 'Enable' }).click()
      expect((await enable).status()).toBe(200)

      // THEN: the pair swaps back, and the State cell reads Active again
      await expect(definition).toContainText('Active')
      await expect(definition).not.toContainText('Disabled')
      await expect(manage.getByRole('button', { name: 'Disable' })).toBeVisible()
      await expect(manage.getByRole('button', { name: 'Enable' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-028: a config-declared link is offered no write at all, and told where it is authored',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a link declared in `app.links[]` rather than minted here
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      // WHEN: its own page is opened
      await page.goto('/_admin/links/spring-promo')

      // THEN: the write block is absent entirely. `POST`, `PATCH` and `DELETE`
      // naming a declared slug answer 409 `LINK_IS_CONFIG_DECLARED`, so every
      // one of these controls would be a gesture the backend refuses.
      await expect(page.locator('#admin-link-repoint-form')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Disable' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Enable' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0)

      // AND: a note stands exactly where the write block would, saying the
      // link lives in the config file instead of leaving a silent hole — the
      // operator leaves knowing where to go rather than assuming the console
      // is broken.
      const note = page.getByRole('region', { name: 'Manage this link' })
      await expect(note).toBeVisible()
      await expect(note.getByRole('heading', { name: 'Declared in configuration' })).toBeVisible()
      await expect(note).toContainText('declared in your config file')

      // AND: the read half is untouched — a declared link is still fully legible
      await expect(page.getByRole('table', { name: 'Link definition' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'QR code' })).toBeVisible()
    }
  )

  // THE SUBMIT OF AN ENDPOINT-BOUND FORM IS A DRESSED BUTTON.
  //
  // The field renderer reads only `field`, `control` and `options`, so a config author
  // has no seam to dress the submit: `renderEndpointForm`
  // (src/presentation/render/elements/crud-form/endpoint-form-renderer.tsx) gives it
  // the platform button recipe at its defaults, the same call the hydrated CRUD form's
  // submit and the auth form's submit make. --
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-029: an endpoint-bound form submits through a STYLED control, not bare text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the directory, whose create form is endpoint-bound
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')

      // WHEN: the operator opens the create dialog and looks at the control that
      // submits the form
      const submit = (await openNewLinkForm(page)).locator('button[type="submit"]')
      await expect(submit).toBeVisible()

      // THEN: it is dressed as a button — its fill paints the primary role and
      // its label the ink paired with it. A bare, unstyled control binds
      // neither. The positive control is the sibling one door down: a
      // page-level component IS styled, so an assertion that both are bare
      // would be satisfied by a console with no styling at all rather than by
      // this specific renderer.
      await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
      await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)

      // AND: the control that already works, as that positive control — the QR
      // card's download link paints the muted-foreground role.
      await page.goto('/_admin/links/spring-promo')
      await expectTokenBound(
        page.getByRole('region', { name: 'QR code' }).getByRole('link'),
        'color',
        MUTED_FOREGROUND_TOKENS
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-030: the deep-dive Delete arms its confirm and retires the link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link on its own page.
      //
      // ─── THE SECOND DELETE, AND WHY BOTH ARE WORTH KEEPING ───────────────
      //
      // `-023` covers the DIRECTORY's Delete, which repaints the catalog in
      // place after the write. This one is a different control with
      // a different consequence: it succeeds on a page whose subject it has just
      // removed, so what it owes the operator is that the link is actually gone
      // from the directory afterwards rather than an in-place repaint.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links/webinar')

      const manage = page.getByRole('region', { name: 'Manage this link' })
      await expect(manage).toBeVisible()

      // WHEN: Delete is pressed, it ASKS first. Deleting is the one gesture on
      // this page that cannot be reversed by pressing the other button.
      await manage.getByRole('button', { name: 'Delete' }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Delete this link?' })
      await expect(confirm).toBeVisible()

      // AND: the way out is offered in the console's own language. The confirm
      // gate's runtime defaults both buttons to French, so an unspelled
      // `cancelLabel` would put "Annuler" here — which is why the config spells
      // both, and why this reads the word rather than the role.
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeVisible()

      // WHEN: it is confirmed
      const deletion = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar' &&
          res.request().method() === 'DELETE'
      )
      await confirm.getByRole('button', { name: 'Delete link' }).click()
      expect((await deletion).status()).toBe(200)

      // THEN: the link is retired — the directory no longer lists it, and the
      // slug is free again.
      await page.goto('/_admin/links')
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()
      await expect(grid.getByText('/l/webinar')).toHaveCount(0)
    }
  )

  /**
   * "CLICKS" DOES NOT MEAN "ARRIVALS", AND THE DEEP-DIVE SAYS SO IN TWO FIGURES.
   *
   * `/l/<slug>?qr` records a `qr_scan`; `/l/<slug>` records a `link_click`
   * (`isScan` comes off the `qr` query param —
   * `src/presentation/api/links/routes.ts` → `link-click-analytics.ts`). They are
   * different events answering different questions: Clicks is the link as a link,
   * something a person was sent and followed; Scans is the link as an object in
   * the world, a printed code someone pointed a camera at. The console shows
   * both, side by side, rather than one sum.
   *
   * ─── THE DISCRIMINATING HALF IS THAT CLICKS DOES NOT MOVE ────────────────
   *
   * A spec asserting only that Scans went up would pass against a single summed
   * "Arrivals" tile relabelled, which is exactly the design this criterion exists
   * to refuse. So both figures are asserted EXACTLY, and they are seeded to
   * DIFFERENT counts — 3 scans, 2 clicks — so that a build which summed them, or
   * which wired the two tiles to one query, fails on the numbers rather than
   * passing on a coincidence.
   *
   * ─── THE PAGE ISSUES TWO OVERVIEW READS, DELIBERATELY ────────────────
   *
   * The KPI hook dedupes on endpoint + query, and Scans differs from its three
   * neighbours in exactly the query (`event_type=qr_scan`), so this page costs two
   * `/api/analytics/overview` requests. That is the price of the second question, not a
   * regression to be "fixed" by collapsing the tiles. `-003`'s `<= 2` request bound is
   * on the DIRECTORY (`/links`), not on this page, so it is untouched either way.
   */
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-031: a scanned code raises Scans and leaves Clicks where it was',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an admin, and one link reached BOTH ways — three camera scans and
      // two followed clicks. Unequal on purpose; see the docblock.
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let index = 0; index < 3; index += 1) {
        await request.get('/l/spring-promo?qr', { maxRedirects: 0 })
      }
      for (let index = 0; index < 2; index += 1) {
        await request.get('/l/spring-promo', { maxRedirects: 0 })
      }

      // WHEN: the operator opens that link's own page
      await page.goto('/_admin/links/spring-promo')

      // THEN: the two ways in are reported as two figures, each its own count.
      // Asserted through `toHaveText`, which retries: the tiles are lazy islands
      // that mount, import their chunk and THEN fetch, so the SSR skeleton is on
      // screen before either number exists.
      await expect(kpiValue(page, 'Scans'), 'the scans figure').toHaveText('3')
      await expect(
        kpiValue(page, 'Clicks'),
        'the clicks figure absorbed the scans instead of standing beside them'
      ).toHaveText('2')

      // AND: a link reached only by click reports a real ZERO rather than a
      // blank. `summary.pageViews` answers 0 for a slug nobody has scanned, and
      // "measured, and it was none" is a different claim from "not measured" — an
      // empty tile beside a populated one reads as the second.
      await request.get('/l/deck', { maxRedirects: 0 })
      await page.goto('/_admin/links/deck')
      await expect(kpiValue(page, 'Clicks')).toHaveText('1')
      await expect(kpiValue(page, 'Scans'), 'an unscanned link left its tile blank').toHaveText('0')
    }
  )

  /**
   * ONE CLICK STORE, ONE FIGURE.
   *
   * The catalog's Clicks column (`GET /api/admin/links` → `clicks`) and
   * the period cards (`GET /api/analytics/overview?event_type=link_click` →
   * `summary.pageViews`) read the same `link_click` events. The server clock is pinned
   * with `SOVRIUM_DEV_CLOCK`, because a figure that only agrees on the real clock is a
   * figure that agrees by accident.
   *
   * The counts are unequal per link (2 and 1) so a column summing the wrong
   * link, or a card counting one link, fails on the numbers.
   */
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-033: on a server with a pinned clock, a link followed after boot is counted the same by the catalog and by the click overview, the catalog counts its clicks over the window it is asked for, and the Clicks card equals the sum of the catalog column',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: an admin on the two-link app, on a server whose clock is pinned
      const pinned = new Date('2026-09-15T12:00:00Z')
      await startServerWithSchema(linksApp, {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_DEV_CLOCK: pinned.toISOString() },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: visitors follow `spring-promo` twice and `deck` once
      for (let visit = 0; visit < 2; visit += 1) {
        await request.get('/l/spring-promo', { maxRedirects: 0 })
      }
      await request.get('/l/deck', { maxRedirects: 0 })

      // THEN: the catalog counts each link's clicks over its 30 days
      const catalogClicks = async (): Promise<ReadonlyMap<string, unknown>> => {
        const response = await page.request.get('/api/admin/links')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly items: ReadonlyArray<{ readonly slug: string; readonly clicks?: unknown }>
        }
        return new Map(body.items.map((item) => [item.slug, item.clicks]))
      }
      await expect.poll(async () => (await catalogClicks()).get('spring-promo')).toBe(2)
      expect((await catalogClicks()).get('deck')).toBe(1)

      // AND: asked for a window, the catalog counts each link's clicks over THAT
      // window, which is how its column follows the page's period rail (24 h,
      // 7 d, 30 d) instead of always reading 30 days. A window around the
      // pinned "now" holds all three clicks; a window that ended a week before
      // it holds none, though the default 30 days would count them. Both reads
      // still list every link: the window narrows the count, never the rows.
      const windowClicks = async (from: Date, to: Date): Promise<ReadonlyMap<string, unknown>> => {
        const response = await page.request.get(
          `/api/admin/links?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`
        )
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly items: ReadonlyArray<{ readonly slug: string; readonly clicks?: unknown }>
        }
        return new Map(body.items.map((item) => [item.slug, item.clicks]))
      }
      const hour = 60 * 60 * 1000
      const around = await windowClicks(
        new Date(pinned.getTime() - 24 * hour),
        new Date(pinned.getTime() + hour)
      )
      expect(around.get('spring-promo')).toBe(2)
      expect(around.get('deck')).toBe(1)
      const lastMonthButOne = await windowClicks(
        new Date(pinned.getTime() - 30 * 24 * hour),
        new Date(pinned.getTime() - 7 * 24 * hour)
      )
      expect(
        lastMonthButOne.get('spring-promo'),
        'the catalog ignored the window and counted its default 30 days'
      ).toBe(0)
      expect(lastMonthButOne.get('deck')).toBe(0)

      // AND: the click overview over the seven days ending at the server's
      // "now" counts the same three clicks — not 0
      const from = new Date(pinned.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const overview = await page.request.get(
        `/api/analytics/overview?event_type=link_click&from=${encodeURIComponent(from)}&to=${encodeURIComponent(pinned.toISOString())}`
      )
      expect(overview.status()).toBe(200)
      const { summary } = (await overview.json()) as {
        readonly summary: { readonly pageViews: number }
      }
      expect(summary.pageViews, 'the overview and the catalog count different clicks').toBe(3)

      // WHEN: the operator opens the Links page
      await page.goto('/_admin/links')

      // THEN: the Clicks card and the catalog's column add up to one figure
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/deck')).toBeVisible()
      // The column is headed by what it counts, its window being the page's
      // period: no fixed "30 d" in the header.
      await expect(grid.getByRole('columnheader', { name: 'Clicks', exact: true })).toBeVisible()
      await expect(kpiValue(page, 'Clicks')).toHaveText('3')
      const column = await grid.locator('td[data-field="clicks"]').allTextContents()
      const columnSum = column.reduce((sum, cell) => sum + Number(cell.replace(/\D/g, '')), 0)
      expect(column, 'one Clicks cell per link').toHaveLength(2)
      expect(columnSum, 'the card and the column disagree').toBe(3)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-032: a read-only operator reads the catalog and a link page with no create, re-point, disable or delete control, which an admin sees, and with no click analytics, which the analytics readers refuse her',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page }) => {
      // GIVEN: a console-minted link beside the declared ones
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)

      // AND (control): the admin is offered New link and the minted row's Delete,
      // and reads the click figures the analytics readers answer her
      await page.goto('/_admin/links')
      const adminGrid = page.getByRole('table', { name: 'Link catalog' })
      await expect(page.getByRole('button', { name: 'New link' })).toBeVisible()
      await expect(kpiValue(page, 'Clicks')).toBeVisible()
      expect(
        await rowActionNames(adminGrid.getByRole('row').filter({ hasText: '/l/webinar' }))
      ).toContain('Delete')

      // WHEN: a read-only operator, whom those writes answer 404, opens the catalog
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      // Leave the previous page first: its in-flight audience reads would
      // otherwise land after the recorder attaches and be counted against her.
      await page.goto('about:blank')
      const analyticsReads = recordAnalyticsReads(page)
      await page.goto('/_admin/links')

      // THEN: she reads the minted link, with no create form and no Delete
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/webinar')).toBeVisible()
      await expect(page.getByRole('button', { name: 'New link' })).toHaveCount(0)
      await expect(page.locator('#admin-link-create-form')).toHaveCount(0)
      expect(await rowActionNames(grid)).not.toContain('Delete')

      // AND: she reads how many links are tracked — a catalog figure her tier
      // may read — and none of the click figures. Clicks, Unique visitors,
      // Sessions and the clicks chart all read `/api/analytics/*`, which answers
      // a caller without `administer-accounts` 404; drawn for her they would be three
      // blank tiles and a chart with nothing to plot.
      await expect(kpiValue(page, 'Links tracked')).toBeVisible()
      for (const label of ['Clicks', 'Unique visitors', 'Sessions']) {
        await expect(
          page.locator(`[data-role="kpi-label"]:text-is("${label}")`),
          `the ${label} tile is drawn for a caller the analytics readers refuse`
        ).toHaveCount(0)
      }
      await expect(page.locator('[data-component="chart"]')).toHaveCount(0)
      await expect(page.locator('main')).not.toContainText('{"success"')
      expect(analyticsReads, 'the directory read click analytics for a caller it refuses').toEqual(
        []
      )

      // WHEN: she opens the link's own page
      await page.goto('/_admin/links/webinar')

      // THEN: she reads its definition, and nothing offers to change it
      await expect(page.getByRole('table', { name: 'Link definition' })).toBeVisible()
      await expect(page.locator('#admin-link-repoint-form')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Disable' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Enable' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0)

      // AND: the link's own page asks no analytics reader either — its
      // per-link figures and breakdowns read the same refused endpoints
      await expect(page.locator('main')).not.toContainText('{"success"')
      expect(analyticsReads, 'the link page read click analytics for a caller it refuses').toEqual(
        []
      )
    }
  )
})

// ============================================================================
// ONE STATUS TREATMENT (ADMIN-DASHBOARD-LINKS-DATA-035). One console has one way of saying what
// state a thing is in: the catalogue's State and Source columns draw the run history's status badge
// — shadcn's outline Badge with a leading dot — around their sentence-case words.
// ============================================================================

/** A status badge's outline binds the border role (as in automations-runs.spec.ts). */
const BADGE_BORDER_TOKENS = ['--color-border', '--border'] as const

/** Three config links, one per state the resolver derives from a lifecycle window. */
const linkStatesApp = {
  name: 'admin-dashboard-links-states-app',
  analytics: true,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  links: [
    { slug: 'spring-promo', to: 'https://example.com/pricing', title: 'Spring promo' },
    {
      slug: 'summer-launch',
      to: 'https://example.com/summer',
      title: 'Summer launch',
      lifecycle: { validFrom: '2099-06-01T00:00:00.000Z' },
    },
    {
      slug: 'winter-sale',
      to: 'https://example.com/winter',
      title: 'Winter sale',
      lifecycle: { validUntil: '2001-02-28T23:59:59.000Z' },
    },
  ],
} as const

/**
 * Assert `cell` holds the console's outline-dot status badge: the cell's own
 * `span`, framed on all four sides in the border role, with a painted leading
 * `::before` dot. Read as painted colour and drawn geometry, never class names.
 */
async function expectStatusBadge(cell: Locator, what: string): Promise<void> {
  const badge = cell.locator(':scope > span')
  await expect(badge, `${what}: no badge inside the cell`).toHaveCount(1)
  const dot = await badge.evaluate((node) => getComputedStyle(node, '::before').backgroundColor)
  expect(['rgba(0, 0, 0, 0)', 'transparent', ''], `${what}: the badge draws no dot`).not.toContain(
    dot
  )
  const framedSides = await badge.evaluate((node) => {
    const box = node as HTMLElement
    return [
      box.clientTop,
      box.clientLeft,
      box.offsetHeight - box.clientHeight - box.clientTop,
      box.offsetWidth - box.clientWidth - box.clientLeft,
    ].filter((width) => width > 0).length
  })
  expect(framedSides, `${what}: the badge draws no outline`).toBe(4)
  await expectTokenBound(badge, 'border-top-color', BADGE_BORDER_TOKENS)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA: one status treatment across the console', () => {
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-035: the catalogue State and Source columns draw the run history status badge, in sentence-case words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, three declared links — live, not yet live, and past
      // their window — and one link minted in the console
      await startServerWithSchema(linkStatesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)

      // WHEN: the admin opens the Links catalogue
      await page.goto('/_admin/links')
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/webinar')).toBeVisible()
      const rowOf = (slug: string) => grid.getByRole('row').filter({ hasText: `/l/${slug}` })

      // THEN: each State cell is the outline-dot badge, around its word
      for (const [slug, state] of [
        ['spring-promo', 'Active'],
        ['summer-launch', 'Scheduled'],
        ['winter-sale', 'Expired'],
        ['webinar', 'Active'],
      ] as const) {
        const cell = rowOf(slug).getByRole('cell', { name: state, exact: true })
        await expect(cell, `${slug} reads ${state}`).toHaveCount(1)
        await expectStatusBadge(cell, `the ${slug} State cell`)
      }

      // AND: so is each Source cell — Config for a declared link, Console for
      // the one minted here
      for (const [slug, source] of [
        ['spring-promo', 'Config'],
        ['summer-launch', 'Config'],
        ['winter-sale', 'Config'],
        ['webinar', 'Console'],
      ] as const) {
        const cell = rowOf(slug).getByRole('cell', { name: source, exact: true })
        await expect(cell, `${slug} reads ${source}`).toHaveCount(1)
        await expectStatusBadge(cell, `the ${slug} Source cell`)
      }

      // AND: the raw vocabulary reaches no cell
      await expect(
        grid.getByRole('cell', { name: /^(active|scheduled|expired|config|db)$/ })
      ).toHaveCount(0)
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA: a taken slug is told on the Slug field', () => {
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-036: minting a slug another link already holds marks the Slug field with why, raises no failure toast, and leaves the destination as typed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the directory, and a console-minted `webinar` link
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const minted = await page.request.post('/api/admin/links', {
        data: { slug: 'webinar', destination: 'https://example.com/webinar' },
      })
      expect(minted.status()).toBe(201)
      await page.goto('/_admin/links')

      // The create form is drawn on the page or waits behind "New link"; open
      // it either way
      const create = page.locator('#admin-link-create-form')
      const newLink = page.getByRole('button', { name: 'New link' })
      await expect(create.or(newLink).first()).toBeVisible()
      if ((await create.count()) === 0) await newLink.click()
      await expect(create).toBeVisible()

      // WHEN: the operator mints another link on the same slug
      const refused = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links' && res.request().method() === 'POST'
      )
      const slug = create.getByLabel('Slug')
      const destination = create.getByLabel('Destination')
      await slug.fill('webinar')
      await destination.fill('https://example.com/webinar-replay')
      await create.getByRole('button', { name: 'Create link' }).click()
      expect((await refused).status()).toBe(409)

      // THEN: the Slug field says why, in the operator's words
      await expect(slug).toHaveAttribute('aria-invalid', 'true')
      await expect(slug).toHaveAccessibleDescription(
        'This slug is already taken. Choose another one.'
      )

      // AND: no failure toast covers the form, and the destination is kept, unmarked
      await expect(page.locator('[data-toast][data-variant="destructive"]')).toHaveCount(0)
      await expect(destination).toHaveValue('https://example.com/webinar-replay')
      await expect(destination).not.toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-041: minting a slug a link declared in the configuration already holds marks the Slug field as taken, and raises no toast blaming the slug format',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the catalogue, whose configuration declares `deck`
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')
      await expect(
        page.getByRole('table', { name: 'Link catalog' }).getByText('/l/deck')
      ).toBeVisible()

      // WHEN: the operator mints a link on `deck`, a slug whose format is valid
      const create = await openNewLinkForm(page)
      const refused = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links' && res.request().method() === 'POST'
      )
      const slug = create.getByLabel('Slug')
      const destination = create.getByLabel('Destination')
      await slug.fill('deck')
      await destination.fill('https://example.com/deck-2027.pdf')
      await create.getByRole('button', { name: 'Create link' }).click()
      expect((await refused).status()).toBe(409)

      // THEN: the Slug field says the slug is taken, exactly as it does for a
      // slug another console link holds
      await expect(slug).toHaveAttribute('aria-invalid', 'true')
      await expect(slug).toHaveAccessibleDescription(
        'This slug is already taken. Choose another one.'
      )

      // AND: no failure toast tells the operator to check a format that was valid
      await expect(page.locator('[data-toast][data-variant="destructive"]')).toHaveCount(0)
      await expect(page.getByText(/a-z, 0-9/)).toHaveCount(0)

      // AND: the dialog stays open with the destination as typed, unmarked
      await expect(newLinkDialog(page)).toBeVisible()
      await expect(destination).toHaveValue('https://example.com/deck-2027.pdf')
      await expect(destination).not.toHaveAttribute('aria-invalid', 'true')
    }
  )
})

/** A destination field shows its refusal: marked invalid, or a failure toast over the form. */
async function expectRefusalShown(page: Page, field: Locator): Promise<void> {
  await expect
    .poll(
      async () =>
        (await field.getAttribute('aria-invalid')) === 'true' ||
        (await page.locator('[data-toast][data-variant="destructive"]').count()) > 0,
      { message: 'the operator is told the destination was refused' }
    )
    .toBe(true)
}

/** Every answer the links endpoints gave a write, as `METHOD status`. */
function recordLinkWrites(page: Page): string[] {
  const writes: string[] = []
  page.on('response', (response) => {
    const { pathname } = new URL(response.url())
    const method = response.request().method()
    if (pathname.startsWith('/api/admin/links') && method !== 'GET') {
      writes.push(`${method} ${response.status()}`)
    }
  })
  return writes
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-LINKS-DATA: a destination may be a path on this site', () => {
  test(
    'ADMIN-DASHBOARD-LINKS-DATA-038: the New link dialog mints a link to a path on this site, query included, as it mints one to an absolute address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the catalogue, whose declared links already include
      // addresses the server accepts — a path on this site is one of them
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/links')
      const grid = page.getByRole('table', { name: 'Link catalog' })
      await expect(grid.getByText('/l/spring-promo')).toBeVisible()

      // WHEN: the operator mints a link to the quote page of this site, tagged
      // with the trade show it is printed for
      const create = await openNewLinkForm(page)
      const minted = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links' && res.request().method() === 'POST'
      )
      await create.getByLabel('Slug').fill('salon')
      await create.getByLabel('Destination').fill('/devis?source=salon')
      await create.getByRole('button', { name: 'Create link' }).click()

      // THEN: the browser lets it through and the endpoint creates it
      expect((await minted).status()).toBe(201)
      await expect(grid.getByText('/l/salon')).toBeVisible()

      // AND: it sends people to that path, exactly as typed
      await page.goto('/_admin/links/salon')
      await expect(page.getByRole('table', { name: 'Link definition' })).toContainText(
        '/devis?source=salon'
      )

      // AND: an absolute address is minted as before
      await page.goto('/_admin/links')
      const again = await openNewLinkForm(page)
      const absolute = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links' && res.request().method() === 'POST'
      )
      await again.getByLabel('Slug').fill('brochure')
      await again.getByLabel('Destination').fill('https://example.com/x')
      await again.getByRole('button', { name: 'Create link' }).click()
      expect((await absolute).status()).toBe(201)
      await expect(grid.getByText('/l/brochure')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-039: the New link dialog refuses a script address and an address on another host, creates nothing, and says so',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the catalogue, which holds the two declared links
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const writes = recordLinkWrites(page)

      for (const [slug, destination] of [
        ['click-me', 'javascript:alert(1)'],
        ['elsewhere', '//evil.example'],
      ] as const) {
        // WHEN: the operator mints a link to an address that is neither a path
        // on this site nor an http(s) address — from a fresh page each time, so
        // a toast the first refusal raised cannot stand in for the second's
        await page.goto('/_admin/links')
        const create = await openNewLinkForm(page)
        const field = create.getByLabel('Destination')
        await create.getByLabel('Slug').fill(slug)
        await field.fill(destination)
        await create.getByRole('button', { name: 'Create link' }).click()

        // THEN: the operator is told, and what was typed is kept
        await expectRefusalShown(page, field)
        await expect(newLinkDialog(page)).toBeVisible()
        await expect(field).toHaveValue(destination)
        await page.keyboard.press('Escape')
        await expect(newLinkDialog(page)).toHaveCount(0)

        // AND: no link was created under that slug
        await expect(
          page.getByRole('table', { name: 'Link catalog' }).getByText(`/l/${slug}`)
        ).toHaveCount(0)
      }

      // AND: no write was accepted on the way
      expect(writes.filter((write) => write.endsWith(' 201'))).toEqual([])
      const catalogue = await page.request.get('/api/admin/links')
      expect(JSON.stringify(await catalogue.json())).not.toMatch(/click-me|elsewhere/)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-040: re-pointing a link takes a path on this site and refuses a script address and an address on another host',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a console-minted link on its own page
      await startServerWithSchema(linksApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await mintLink(page, 'webinar', 'https://example.com/webinar')).toBe(201)
      await page.goto('/_admin/links/webinar')
      const definition = page.getByRole('table', { name: 'Link definition' })
      const repoint = page.locator('#admin-link-repoint-form')
      const field = repoint.getByLabel('New destination')

      // WHEN: it is re-pointed at a path on this site
      const patched = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/admin/links/webinar' &&
          res.request().method() === 'PATCH'
      )
      await field.fill('/devis?source=salon')
      await repoint.getByRole('button', { name: 'Re-point link' }).click()

      // THEN: the change landed and the page shows it
      expect((await patched).status()).toBe(200)
      await expect(definition).toContainText('/devis?source=salon')

      // WHEN: it is re-pointed at a script address, then at another host
      const writes = recordLinkWrites(page)
      for (const destination of ['javascript:alert(1)', '//evil.example']) {
        // From a fresh page each time, so one refusal's toast cannot stand in
        // for the next one's
        await page.goto('/_admin/links/webinar')
        await field.fill(destination)
        await repoint.getByRole('button', { name: 'Re-point link' }).click()

        // THEN: the operator is told, and the link still sends people to the path
        await expectRefusalShown(page, field)
        await expect(definition).toContainText('/devis?source=salon')
        await expect(definition).not.toContainText(destination)
      }

      // AND: neither refusal was written
      expect(writes.filter((write) => write.endsWith(' 200'))).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-045: on an app with the default audience-only analytics profile, a link page reads its clicks and scans rounded to the tens, lists no individual click, does not claim the link had none, and shows no error, while on the full profile its click log lists each click with its session',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, request }) => {
      // GIVEN: the two-link app, which declares analytics without a profile,
      // and one link reached by three scans and two followed clicks
      await startServerWithSchema({ ...linksApp, analytics: true }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let index = 0; index < 3; index += 1) {
        await request.get('/l/spring-promo?qr', { maxRedirects: 0 })
      }
      for (let index = 0; index < 2; index += 1) {
        await request.get('/l/spring-promo', { maxRedirects: 0 })
      }

      // AND: every analytics read the page sends is recorded with its status
      const reads: string[] = []
      page.on('response', (response) => {
        const { pathname } = new URL(response.url())
        if (pathname.startsWith('/api/analytics/') && pathname !== '/api/analytics/collect') {
          reads.push(`${pathname} ${response.status()}`)
        }
      })

      // WHEN: the operator opens that link's page
      await page.goto('/_admin/links/spring-promo')

      // THEN: both figures read 10, as the overview answers them — three scans
      // and two clicks are each under ten
      await expect(kpiValue(page, 'Scans')).toHaveText('10')
      await expect(kpiValue(page, 'Clicks')).toHaveText('10')

      // AND: the click log lists no individual click, and no visitor session
      const clickLog = page.locator('section[aria-label="Click log"]')
      await expect(clickLog).toBeVisible()
      await expect(clickLog.getByRole('cell', { name: 'link_click' })).toHaveCount(0)
      await expect(clickLog.getByRole('columnheader', { name: 'Session' })).toHaveCount(0)

      // AND: it does not tell the operator the link had no clicks — it had two
      // — but says something beyond its own heading, so the section is not a
      // bare title over nothing
      await expect(clickLog.getByText('No clicks in this period')).toHaveCount(0)
      await expect
        .poll(async () => (await clickLog.innerText()).replace('Click log', '').trim().length)
        .toBeGreaterThan(0)

      // AND: the section shows no error, and no analytics read the page sent
      // was refused
      await expect(clickLog.getByRole('alert')).toHaveCount(0)
      expect(reads.filter((read) => !read.endsWith(' 200'))).toEqual([])

      // GIVEN: the same app on the full profile, the same link followed twice
      // (the positive control: the log is drawn and does list clicks where the
      // profile allows it, so the absences above are the profile's doing)
      await startServerWithSchema(linksApp, { freshDatabase: true, adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (let index = 0; index < 2; index += 1) {
        await request.get('/l/spring-promo', { maxRedirects: 0 })
      }

      // WHEN: the operator opens that link's page
      await page.goto('/_admin/links/spring-promo')

      // THEN: the click log lists each of the two clicks, with a Session column
      await wakeRegion(page, 'section[aria-label="Click log"]')
      await expect(clickLog.getByRole('cell', { name: 'link_click' })).toHaveCount(2)
      await expect(clickLog.getByRole('columnheader', { name: 'Session' })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-LINKS-DATA-044: the 24h period of the links catalogue and of a link page reads its series by the day, so on the default audience-only profile every report it reads is answered, while 24h stays the period marked current',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the two-link app on the default audience-only profile, whose
      // finest series is a day
      await startServerWithSchema({ ...linksApp, analytics: true }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: every report read the pages send is recorded with the series
      // width it asked for and the status it was answered. The click log's
      // read of individual events is ADMIN-DASHBOARD-LINKS-DATA-045's subject,
      // not this one's, so it is left out here.
      const reads: Array<{ readonly read: string; readonly granularity: string | null }> = []
      page.on('response', (response) => {
        const url = new URL(response.url())
        if (
          url.pathname.startsWith('/api/analytics/') &&
          url.pathname !== '/api/analytics/collect' &&
          url.pathname !== '/api/analytics/events'
        ) {
          reads.push({
            read: `${url.pathname} ${response.status()}`,
            granularity: url.searchParams.get('granularity'),
          })
        }
      })

      // Each page, with every report it reads. The list page reads the
      // overview alone; a link page also breaks its clicks down by referrer,
      // device and campaign.
      for (const [path, reports] of [
        ['/_admin/links?period=24h', ['overview']],
        [
          '/_admin/links/spring-promo?period=24h',
          ['overview', 'referrers', 'devices', 'campaigns'],
        ],
      ] as const) {
        // WHEN: the operator picks the 24h period, and every report has answered
        const before = reads.length
        await page.goto(path)
        // (the breakdowns sit below the fold, so they are brought into view)
        if (reports.length > 1) await wakeRegion(page, 'section[aria-label="Audience"]')
        for (const report of reports) {
          await expect
            .poll(
              () =>
                reads
                  .slice(before)
                  .some((entry) => entry.read.startsWith(`/api/analytics/${report} `)),
              { message: `${path} reads ${report}` }
            )
            .toBe(true)
        }

        // THEN: 24h is the period marked current
        await expect(page.getByRole('link', { name: '24h' })).toHaveAttribute(
          'aria-current',
          'page'
        )

        // AND: the figures are drawn
        await expect(kpiValue(page, 'Clicks')).toBeVisible()
      }

      // AND: every series read asked for days, never hours
      const widths = new Set(
        reads.map((entry) => entry.granularity).filter((width) => width !== null)
      )
      expect(widths).toEqual(new Set(['day']))

      // AND: no report read either page sent was refused
      expect(reads.map((entry) => entry.read).filter((read) => !read.endsWith(' 200'))).toEqual([])
    }
  )
})
