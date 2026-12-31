/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard shell — content-only (SPA) navigation.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/shell-spa.md
 *   (section US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA)
 * Source: src/admin/config/components/console-shell.ts
 *
 * Clicking an `/_admin/*` nav link (or a ⌘K result) swaps ONLY the
 * `#admin-surface-content` region; the persistent chrome (sidebar + ⌘K palette +
 * breadcrumb) stays mounted; no full document reload; and back/forward + refresh
 * + deep-link still work.
 *
 * Partial-endpoint contract (the implementation and these specs agree on this):
 *   - A partial request carries header `X-Sovrium-Partial: content` (primary) OR
 *     the query-param `?_partial=1` (fallback), and the `/_admin/*` handler
 *     returns ONLY the inner HTML of `#admin-surface-content` (no shell/sidebar/
 *     `<html>` wrapper). It reuses `resolveAccess`, so an anonymous / non-admin
 *     partial request gets the SAME canonical anti-enumeration 404 (S1).
 *   - Full-document requests (direct hit / refresh / deep-link) are unchanged.
 *
 * The SPA module is a PROGRESSIVE ENHANCEMENT: the Data-nav rows stay real
 * `<a href="/_admin/{key}">` so the page still works without JS (full reload).
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022):
 * the SPA swaps between Data surfaces (`/_admin/{key}`), none of which edits the config.
 *
 * Standing rule S1: every unauthorized path returns 404, never 401/403 —
 * including the partial endpoint.
 */

import { firstAccountItem } from '@/specs/admin/_items'
import {
  CONSOLE_LANGUAGE_SELECT,
  consoleLanguageOptions,
  consoleGreeting,
  openOperatorMenu,
  revealSidebarRow,
  saveConsoleLanguage,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** The colour an item's text is drawn in. */
const ink = (item: Locator): Promise<string> =>
  item.evaluate((element) => getComputedStyle(element).color)

/**
 * Whether the chrome bar stays PINNED at the top of the scrolling column, read
 * off boxes rather than off `position`/`top`: lengthen the column with a
 * temporary 3000px spacer, scroll it 500px, read how far the bar's top sits
 * below the column's top, then remove the spacer and scroll back.
 *
 * A pinned bar reads 0 after the scroll; a `static` one, or one whose sticky
 * containing block moved, reads -500. `scrolled` is how far the column
 * actually moved — the control without which "flush at the top" is trivially
 * true at scroll 0.
 */
const readBarPin = async (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[data-testid="design-system-topbar"]')
    const scroller = document.querySelector('#admin-surface-content')
    if (!bar || !scroller) return null
    const spacer = document.createElement('div')
    spacer.style.cssText = 'height:3000px;flex:none'
    scroller.append(spacer)
    try {
      scroller.scrollTop = 500
      return {
        scrolled: scroller.scrollTop,
        offsetFromScrollerTop: Math.round(
          bar.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        ),
      }
    } finally {
      spacer.remove()
      scroller.scrollTop = 0
    }
  })

/**
 * What the content region DRAWS: its direct children, less the page's data
 * block. A list whose first rows came with the page ends its region with that
 * block (`script#sovrium-page-data`, JSON the browser neither runs nor draws),
 * inside the region so that the next swap replaces it with its page. Only that
 * exact element is left out: a wrapper, a second bar or any other script still
 * counts.
 */
const drawnRegionChildren = (page: Page): Locator =>
  page.locator('#admin-surface-content > :not(script#sovrium-page-data[type="application/json"])')

/** Partial-render signal — the request header the SPA client nav module sets. */
const PARTIAL_HEADER = 'x-sovrium-partial'
const PARTIAL_VALUE = 'content'

/**
 * An app declaring one of every family the console has a page for, so each
 * sidebar row exists and every route in {@link CONSOLE_ROUTE_FAMILIES} is a
 * page rather than the 404 an undeclared feature answers. The record grid and
 * the runs page host the islands the swap must re-hydrate.
 */
const dashboardApp = {
  name: 'admin-dashboard-shell-spa-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] },
    { name: 'deals', fields: [{ name: 'amount', type: 'single-line-text' }] },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'contacts' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
  automations: [
    {
      name: 'note-deal',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'note',
          type: 'record',
          operator: 'create',
          props: { table: 'deals', data: { amount: '0' } },
        },
      ],
    },
  ],
  agents: [
    {
      name: 'deal-helper',
      role: 'member',
      systemPrompt: 'You answer questions about deals.',
      tools: { tables: ['deals'], actions: ['record.read'] },
    },
  ],
  buckets: [{ name: 'documents' }],
  links: [{ slug: 'spring-promo', to: 'https://example.com/pricing' }],
  connections: [
    {
      name: 'google-drive',
      type: 'oauth2',
      label: 'Google — Drive (OAuth2)',
      props: {
        provider: 'google',
        clientId: 'shell-spa-client-id',
        clientSecret: 'shell-spa-client-secret',
        authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scopes: ['https://www.googleapis.com/auth/drive.file'],
        redirectUri: 'http://localhost:3000/api/admin/connections/google-drive/callback',
        grantType: 'authorizationCode',
        pkce: 'S256',
        scope: 'app',
        authenticationMethod: 'body',
      },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/**
 * The same app, plus the two languages `-014` needs — the only criterion here
 * that touches the language control.
 *
 * A SEPARATE app rather than two keys on `dashboardApp`, which every other test
 * in this file boots: declaring `languages` changes what all of them render, and
 * an SPA-navigation criterion should not be able to go red over a language
 * decision.
 *
 * The keys are required rather than decorative. The control is a `select` over
 * the app's declared locales, so an app declaring none offers none — and the
 * write guard behind it refuses any value the app does not declare. `-014`'s
 * "it offers BOTH languages" is exactly the assertion that cannot hold without
 * them.
 */
const dashboardLanguagesApp = {
  ...dashboardApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/**
 * One route from every family the console builds, as a `/_admin` path.
 *
 * Twelve rather than one, because the chrome is ASSEMBLED per family: a records
 * grid mounts a lazy island over a synthesized surface, a bare object page
 * 302-redirects to its first object, a developer page is authored prose, the
 * Design section carries a second scheme control of its own, and the root is
 * the shell's own overview. A control the shell appends to every `chromeEnd`
 * can go missing on exactly one of those paths, and that is the failure this
 * list exists to see. `dashboardApp` declares every family on the list: an
 * undeclared feature's page answers 404, and a 404 has no chrome to measure.
 */
const CONSOLE_ROUTE_FAMILIES = [
  '/_admin',
  '/_admin/records',
  '/_admin/runs',
  '/_admin/submissions',
  '/_admin/users',
  '/_admin/files',
  '/_admin/analytics',
  '/_admin/conversations',
  '/_admin/connections',
  '/_admin/links',
  '/_admin/api',
  '/_admin/design-system',
] as const

/**
 * Block until the shell's SPA-nav island has MOUNTED — i.e. its document-level
 * click interceptor is wired and the next click will be a content swap.
 *
 * ─── WHY EVERY NAV CLICK IN THIS FILE IS GATED ON THIS ────────────────────
 *
 * `admin-spa-nav` is a PROGRESSIVE ENHANCEMENT over real `<a href>` rows: until
 * it mounts, a click on a Data-nav row is an ordinary document navigation, which
 * is the correct product behaviour and not a defect. It is, however, the exact
 * thing most of these criteria are written to tell apart from a swap — so a click
 * fired before the mount does not fail the feature, it fails to EXERCISE it, and
 * the sentinel reads `undefined` because the shell was legitimately re-created.
 *
 * The window is real and not small. The island can mount a few tens of milliseconds
 * after `page.goto('/_admin')` resolves, so an ungated click passes or fails on timing
 * alone.
 *
 * `data-island-ready` is the signal `IslandReadySignal` (`island-client.tsx`)
 * sets from an effect rendered as a SIBLING AFTER the island's own component
 * inside its `<Suspense>`, so React has already committed `useSpaNavigation`'s
 * effect — the `document` click listener — by the time the attribute appears.
 * It is therefore a gate on the interceptor existing, not a proxy for it, and
 * not a sleep: where the island is already up (the common case) it costs one
 * attribute read.
 *
 * Gating STRENGTHENS the criteria rather than softening them. `-007` is the
 * sharpest case: it routes the partial to 503 and expects the module's own
 * full-nav fallback, and an unmounted island would satisfy `waitForURL` by the
 * browser's plain anchor navigation — passing while testing nothing.
 */
const waitForSpaNavMounted = async (page: Page): Promise<void> => {
  await expect(page.locator('[data-island="admin-spa-nav"]')).toHaveAttribute(
    'data-island-ready',
    'true'
  )
}

/**
 * Return a sidebar row, once drawn. Each named group folds behind its label
 * (DEC-1689 point 10), so a row in a shut group is revealed by opening it.
 */
const revealNavRow = (page: Page, testid: string) => revealSidebarRow(page, testid)

/** A predicate matching a partial request to a given `/_admin/*` surface URL. */
const isPartialRequestTo =
  (surfacePath: string) =>
  (req: { url(): string; method(): string; headers(): Record<string, string> }): boolean => {
    const url = new URL(req.url())
    const matchesSurface = url.pathname === surfacePath
    const hasHeader = req.headers()[PARTIAL_HEADER] === PARTIAL_VALUE
    const hasParam = url.searchParams.get('_partial') === '1'
    return req.method() === 'GET' && matchesSurface && (hasHeader || hasParam)
  }

test.describe('US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA: content-only navigation keeps the shell mounted', () => {
  test(
    'ADMIN-DASHBOARD-SHELL-SPA-001: clicking a Data-nav link swaps content without re-creating the persistent sidebar',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home, with a sentinel stamped on the
      // persistent sidebar node so we can prove it survives the navigation.
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)
      await page.evaluate(() => {
        const sidebar = document.querySelector('[data-testid="admin-sidebar"]')
        // A unique sentinel — a full document reload would re-create the sidebar
        // node from SSR and drop this property; an in-place content swap keeps it.
        ;(sidebar as unknown as { __spaSentinel?: string }).__spaSentinel = 'kept-alive-001'
      })

      // WHEN: the admin clicks the Records (tables) Data-nav row (plain left-click)
      await (await revealNavRow(page, 'data-nav-records')).click()

      // THEN: the content region swapped to the first table's record grid — the bare
      // object-page destination 302-redirects to its first object, and the SPA swap follows
      // the redirect, so the URL lands on the object sub-path and the grid mounts
      // full-width (there is no in-pane rail).
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()

      // AND: the SAME sidebar DOM node is still attached, carrying the sentinel —
      // proving the shell was NOT re-created by a full document navigation.
      const sentinelSurvived = await page.evaluate(() => {
        const sidebar = document.querySelector('[data-testid="admin-sidebar"]')
        return (sidebar as unknown as { __spaSentinel?: string } | null)?.__spaSentinel
      })
      expect(sentinelSurvived).toBe('kept-alive-001')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-002: nav issues a partial fetch (content-only response) and updates the URL',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      // WHEN: the admin clicks Records; capture the partial fetch it triggers.
      // The bare `/_admin/records` partial 302-redirects to the first object; the SPA
      // fetch follows the redirect, so capture the FINAL partial request — the one to
      // the resolved object sub-path `/_admin/records/contacts`.
      const partialReq = page.waitForRequest(isPartialRequestTo('/_admin/records/contacts'))
      await (await revealNavRow(page, 'data-nav-records')).click()
      const request = await partialReq

      // THEN: the response is the content-only partial — only the INNER HTML of
      // `#admin-surface-content` (no `<html>` doc wrapper, no sidebar island). The
      // partial carries the swapped surface's own markup (the contacts record grid).
      const response = await request.response()
      expect(response?.status()).toBe(200)
      const body = (await response?.text()) ?? ''
      expect(body).not.toContain('<html')
      expect(body).not.toContain('data-testid="admin-sidebar"')
      expect(body).toContain('contacts') // the swapped surface's content body (the grid)

      // AND: the address bar reflects the redirected surface (pushState of the
      // resolved object sub-path), no full nav
      await expect(page).toHaveURL('/_admin/records/contacts')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-003: URL + history — back restores the previous surface, forward re-applies it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who has navigated home → Records → Runs via content
      // swaps. The Records click 302-redirects to the first object, so its history entry is
      // the resolved object sub-path /_admin/records/contacts.
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)
      await (await revealNavRow(page, 'data-nav-records')).click()
      await expect(page).toHaveURL('/_admin/records/contacts')
      await (await revealNavRow(page, 'data-nav-runs')).click()
      await expect(page).toHaveURL('/_admin/runs')

      // WHEN: the admin presses browser BACK
      await page.goBack()

      // THEN: the previous surface's content is restored by a content swap, with
      // the Records row highlighted active (not a full document reload)
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
      await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')

      // WHEN: the admin presses browser FORWARD
      await page.goForward()

      // THEN: the Runs surface is re-applied by content swap, its row active
      await expect(page).toHaveURL('/_admin/runs')
      await expect(page.getByTestId('data-nav-runs')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-004: deep-link / refresh renders the FULL shell, not the partial',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin hard-navigates directly to a deep dashboard URL
      // (a refresh / deep-link — no partial signal on the document request)
      const response = await page.goto('/_admin/records/contacts')

      // THEN: the FULL document renders — shell + sidebar + content. The partial
      // mode must NOT hijack a direct hit; the persistent sidebar is present.
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()
      await expect(page.locator('#admin-surface-content')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-005: the partial endpoint 404s for anonymous and non-admin callers (S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedMember }) => {
      // GIVEN: a booted app with an admin bootstrapped
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })

      // WHEN: an UNAUTHENTICATED caller issues a partial request (header form)
      const anonHeader = await request.get('/_admin/records', {
        headers: { 'X-Sovrium-Partial': 'content' },
      })
      // THEN: canonical anti-enumeration 404 — never content, never 401/403 (S1)
      expect(anonHeader.status()).toBe(404)

      // WHEN: an unauthenticated caller uses the query-param fallback
      const anonParam = await request.get('/_admin/records?_partial=1')
      // THEN: 404 as well — the param form inherits the same gate
      expect(anonParam.status()).toBe(404)

      // WHEN: a signed-in MEMBER (non-admin) issues a partial request
      await createAuthenticatedMember()
      const member = await page.request.get('/_admin/records', {
        headers: { 'X-Sovrium-Partial': 'content' },
      })
      // THEN: 404 (never 403/401) — identical to the full-document behavior
      expect(member.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-006: an island in the swapped Data surface is hydrated and interactive after the swap',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the first table's record grid (the bare /_admin/records
      // 302-redirects to /_admin/records/contacts; the Records sidebar disclosure
      // auto-expands, exposing its object list)
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records')
      await waitForSpaNavMounted(page)
      await expect(page).toHaveURL('/_admin/records/contacts')

      // WHEN: the admin opens a DIFFERENT table's records grid via content swap (object
      // selection happens in the sidebar disclosure's child list)
      await (await revealNavRow(page, 'data-nav-records-deals')).click()
      await expect(page).toHaveURL('/_admin/records/deals')

      // THEN: the record-grid island in the swapped subtree is hydrated — it carries
      // `data-island-ready` (set by IslandReadySignal once the lazy chunk resolves
      // and the real component commits), NOT a dead SSR skeleton.
      await page.locator('[data-island][data-island-ready]').first().waitFor({ state: 'attached' })

      // AND: the hydrated grid is interactive (the record-search box accepts focus)
      const search = page.getByRole('searchbox').first()
      await search.click()
      await expect(search).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-007: graceful fallback to full nav on a non-OK partial',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      // WHEN: the partial fetch for the next nav fails (simulate a non-OK status);
      // the SPA module must fall back to a FULL navigation to the same URL.
      await page.route(
        (url) => url.pathname === '/_admin/records',
        async (route) => {
          const isPartial =
            route.request().headers()[PARTIAL_HEADER] === PARTIAL_VALUE ||
            new URL(route.request().url()).searchParams.get('_partial') === '1'
          if (isPartial) {
            // Fail only the partial fetch — let the fallback full navigation pass.
            await route.fulfill({ status: 503, body: 'partial unavailable' })
          } else {
            await route.continue()
          }
        }
      )
      // A full navigation (the fallback) IS a document navigation — wait for it. The
      // fallback `window.location.assign('/_admin/records')` follows the server 302 to
      // the first object, so the document lands on /_admin/records/contacts.
      await Promise.all([
        page.waitForURL('/_admin/records/contacts'),
        (await revealNavRow(page, 'data-nav-records')).click(),
      ])

      // THEN: the operator still lands on the surface (via the full-nav fallback) — the
      // first table's record grid, full-width, with the persistent sidebar present.
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
      await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()
      await page.unroute((url) => url.pathname === '/_admin/records')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-008: after a swap, focus moves to the new content region and scroll resets to top',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home, scrolled down within the content
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)
      await page.locator('#admin-surface-content').evaluate((el) => {
        el.scrollTop = 400
      })

      // WHEN: the admin navigates to another surface via content swap (the bare
      // Records destination 302-redirects to its first object)
      await (await revealNavRow(page, 'data-nav-records')).click()
      await expect(page).toHaveURL('/_admin/records/contacts')
      // The swap follows a 302, replaces the content, then mounts the grid
      // island: three hops, so this one wait gets a wider budget under load.
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible({
        timeout: 30_000,
      })

      // THEN: focus is moved to / reset for the new content region (the swapped
      // region receives focus so keyboard users land in the new surface)
      const focusInContent = await page.evaluate(() => {
        const region = document.querySelector('#admin-surface-content')
        return region?.contains(document.activeElement) || document.activeElement === region
      })
      expect(focusInContent).toBe(true)

      // AND: the content region scroll position reset to the top
      const scrollTop = await page.locator('#admin-surface-content').evaluate((el) => el.scrollTop)
      expect(scrollTop).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-010: the swap replaces only the CONTENTS of #admin-surface-content — the region node itself, the chrome bar and the body wrapper survive as its two drawn children',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home.
      //
      // ─── WHY A SENTINEL ON THE CONTENT NODE, NOT ONLY ON THE SIDEBAR ─────
      //
      // `-001` stamps the SIDEBAR and proves the shell was not re-created by a
      // full document navigation. That says nothing about the content region:
      // a swap implemented as `region.replaceWith(fresh)` keeps the sidebar
      // alive and still destroys `#admin-surface-content`, taking with it the
      // scroll position, the focus target and the `sticky` containing block
      // the chrome bar pins against. The distinction is load-bearing: the body sits in
      // an INNER wrapper beside the bar rather than being the region's own children, so
      // "swap the region's contents" and "swap the region" are two different edits to
      // the same file.
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      const before = await page.evaluate(() => {
        const region = document.querySelector('#admin-surface-content')
        ;(region as unknown as { __regionSentinel?: string }).__regionSentinel = 'region-kept-010'
        const bar = document.querySelector('[data-testid="design-system-topbar"]')
        return {
          barIsFirstChild: region?.children[0] === bar,
        }
      })
      // The pre-state is asserted, not assumed: if the region already had one
      // child, "still two children after the swap" would be measuring a shape
      // that never existed.
      await expect(drawnRegionChildren(page)).toHaveCount(2)
      expect(before.barIsFirstChild).toBe(true)

      // WHEN: the admin navigates to another surface by content swap
      await (await revealNavRow(page, 'data-nav-users')).click()
      await expect(page).toHaveURL('/_admin/users')
      await expect(firstAccountItem(page)).toBeVisible()

      // THEN: the region node is the SAME node — the sentinel survives.
      const after = await page.evaluate(() => {
        const region = document.querySelector('#admin-surface-content')
        const bar = document.querySelector('[data-testid="design-system-topbar"]')
        return {
          sentinel: (region as unknown as { __regionSentinel?: string } | null)?.__regionSentinel,
          barIsFirstChild: region?.children[0] === bar,
          barIsDirectChild: bar?.parentElement === region,
          markerIntact: region?.getAttribute('data-admin-content'),
        }
      })
      expect(after.sentinel).toBe('region-kept-010')

      // AND: it still draws exactly two children — the chrome bar first, the
      // body wrapper second. The shape is what `sticky top-0` depends on: the
      // bar pins to its nearest scrolling ancestor, and one wrapper inserted
      // between them silently re-parents it onto a box that scrolls away.
      await expect(drawnRegionChildren(page)).toHaveCount(2)
      expect(after.barIsFirstChild).toBe(true)
      expect(after.barIsDirectChild).toBe(true)

      // AND: the swap target's own marker is intact — the client nav module
      // finds the region by it, so a swap that dropped it would work exactly
      // once and then fall back to full navigation for the rest of the session.
      expect(after.markerIntact).toBe('true')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-011: after a swap the chrome bar is still pinned at the top of the scrolling column, and the sidebar re-derives its current mark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      // WHEN: the admin navigates to a Data surface by content swap
      await (await revealNavRow(page, 'data-nav-users')).click()
      await expect(page).toHaveURL('/_admin/users')
      await expect(firstAccountItem(page)).toBeVisible()

      // THEN: the bar is still pinned, flush with the top of the scrolling
      // column, once that column has scrolled.
      //
      // Read as BEHAVIOUR after a real scroll, because both static readings are
      // satisfiable by a broken state: `position: sticky` survives on an element
      // whose containing block moved, and "flush with the scroller's top" is
      // trivially true at scroll 0 for a bar that is merely `static`.
      const pinned = await readBarPin(page)
      expect(pinned?.scrolled, 'the scrolling column never scrolled').toBeGreaterThan(0)
      expect(pinned?.offsetFromScrollerTop).toBe(0)

      // AND: the SIDEBAR — which lives OUTSIDE the swapped region and is
      // therefore never re-rendered — has re-derived its current mark from the
      // new URL. A server-resolved `aria-current` would still be frozen on the
      // page the reader has already left.
      await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('data-nav-overview')).not.toHaveAttribute(
        'aria-current',
        'page'
      )
      // Exactly one row is marked. Two `aria-current="page"` rows is as broken
      // a "where am I" as none, and neither of the assertions above can see it.
      await expect(page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')).toHaveCount(
        1
      )

      // AND: the breadcrumb — which lives INSIDE the swapped region, so it
      // repaints with the surface rather than being re-derived — names the new
      // page as its leaf. The two mechanisms answer "where am I" from opposite
      // sides of the swap boundary, so they are asserted together.
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toHaveText('Users')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-012: no console route family carries a scheme toggle in its chrome — the theme has one home, the account menu, which every route draws',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console
      //
      // The theme is chosen in the account menu alone. The claim is about the ROUTE LIST: a toggle
      // one surface still draws would be a second home on that page only.
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const route of CONSOLE_ROUTE_FAMILIES) {
        // WHEN: the operator opens that family
        await page.goto(route)
        await expect(page.getByRole('main'), `no console at ${route}`).toBeVisible()

        // THEN: the account menu, the theme's home, is drawn — the positive
        // control that keeps the zeros below from passing on an empty shell
        await expect(
          page.locator('[data-component-type="dropdown-menu"]').getByRole('button').first(),
          `account menu at ${route}`
        ).toBeVisible()

        // AND: no scheme toggle is drawn, under the shell's id or the design-system one
        await expect(
          page.getByTestId('admin-scheme-toggle'),
          `scheme toggles at ${route}`
        ).toHaveCount(0)
        await expect(
          page.getByTestId('design-system-scheme-toggle'),
          `retired design-system toggle at ${route}`
        ).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-014: the language control works on a surface reached by an SPA swap, and never walks the operator out of the mount',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // ─── WHY THE CONTROL IS REACHED BY A SWAP --
      //
      // The language setting is on `/_admin/profile`, INSIDE the region the swap
      // replaces. A control driven by a script that runs once on load would be dead
      // markup for every operator arriving by sidebar navigation: it caches its trigger
      // at load and is never re-entered.
      //
      // A native `<select>` inside a form needs no bound script to open, which is why
      // the control is a select rather than a scripted dropdown — and this test is what
      // holds that, by reaching it through an SPA navigation.
      //
      // GIVEN: an admin signed into the console, on its root
      await startServerWithSchema(dashboardLanguagesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      // Stamp the SHELL, the way `-001` does. A full document reload re-creates
      // it and drops the property; a content swap keeps it — so this
      // distinguishes "the control works" from "the page reloaded and a fresh
      // one was built".
      await page.evaluate(() => {
        const node = document.querySelector('[data-testid="admin-sidebar"]')
        ;(node as unknown as { __shellSentinel?: string }).__shellSentinel = 'kept-alive-014'
      })

      // WHEN: the operator reaches their profile SPA-style, from the menu
      await openOperatorMenu(page)
      await page.getByRole('menuitem', { name: 'My profile' }).click()
      await expect(page).toHaveURL(/\/_admin\/profile$/)

      // THEN: this really was a swap and not a reload — otherwise everything
      // below is a cold-load assertion wearing an SPA label.
      const sentinelSurvived = await page.evaluate(() => {
        const node = document.querySelector('[data-testid="admin-sidebar"]')
        return (node as unknown as { __shellSentinel?: string } | null)?.__shellSentinel
      })
      expect(sentinelSurvived).toBe('kept-alive-014')

      // AND: the control that arrived in the swapped region is usable. A presence check
      // alone would pass on a dead control, so the assertion is that it offers BOTH
      // languages: a control rendering one option is a label, not a choice.
      //
      // `profile-language` names the FORM — a form FIELD carries no `props` bag,
      // so no testid reaches the control — and the options are counted in the
      // list the Select opens, read and closed again without choosing.
      const form = page.getByTestId('profile-language')
      const control = form.locator(CONSOLE_LANGUAGE_SELECT)
      await expect(control).toBeVisible()
      expect(await consoleLanguageOptions(page)).toHaveLength(2)

      // ─── THE MOUNT PREFIX ─────────────────────────────────────────────────
      //
      // A console navigation that drops the `/_admin` prefix leaves for the
      // HOST app, which answers 200 with the operator's own site rather than
      // 404ing — so the exit is silent and reads as the console having broken.
      //
      // WHEN: a language is chosen AND SAVED. Selecting alone is not the gesture: the
      // row is an endpoint form that POSTs on submit. So the submit is what could walk
      // the operator out of the mount, and the submit is what this drives.
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the operator is still on a console URL — the surface they were
      // on, not the host app's root and not a bare `/fr/`.
      await expect(page).toHaveURL(/^[^?#]*\/_admin\//)

      // AND: the console is still the thing on screen. A navigation that landed
      // on a host-app path the operator happens to declare would satisfy the
      // URL check above.
      await expect(page.locator('[data-testid="admin-sidebar"]')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-015: session-bound markers arriving in the swapped region are filled, not left blank',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // `hydrateSessionBindings` (`islands/runtime/session-resolver.ts`) fills
      // every `[data-session-template]` and `[data-session-avatar]` under a
      // root, and its own doc-comment says it is idempotent BY CONSTRUCTION —
      // the markers stay on the elements and carry the TEMPLATE, never the
      // resolved value — precisely "so that a surface that mounts late can
      // simply ask again". The swap calls it on the region it swaps in
      // (`islands/navigation/spa-nav-swap.ts`).
      //
      // Without that call every session-bound element the console swaps in
      // stays empty, well beyond the profile page: the console root's greeting is
      // `Welcome[, $session.name]`, so an operator who arrives home by sidebar
      // navigation would be greeted by nobody. This spec pins the call.
      //
      // GIVEN: an admin signed into the console, on a surface that is NOT home
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/contacts')
      await waitForSpaNavMounted(page)

      // Stamp the shell, so a reload cannot be mistaken for a swap.
      await page.evaluate(() => {
        const node = document.querySelector('[data-testid="admin-sidebar"]')
        ;(node as unknown as { __shellSentinel?: string }).__shellSentinel = 'kept-alive-015'
      })

      // WHEN: they navigate SPA-style back to the console root
      await page.getByTestId('data-nav-overview').click()
      await expect(page).toHaveURL(/\/_admin\/?$/)
      expect(
        await page.evaluate(() => {
          const node = document.querySelector('[data-testid="admin-sidebar"]')
          return (node as unknown as { __shellSentinel?: string } | null)?.__shellSentinel
        })
      ).toBe('kept-alive-015')

      // THEN: the greeting under the Overview heading names them. The optional
      // segment `[, $session.name]` is dropped by the SERVER — it has no
      // session, which is what keeps a cached console page naming nobody — so
      // a filled greeting can only be the client fill having run over the
      // swapped region.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Overview')
      await expect(consoleGreeting(page)).toContainText(ADMIN.name)

      // CONTROL: a COLD load of the same surface fills it too. Without this, a
      // console whose greeting was broken on BOTH paths would leave the
      // assertion above looking like an SPA-specific claim when it is not — and
      // an implementer could "fix" the swap while the page-load pass stayed
      // broken, with nothing to say so.
      await page.goto('/_admin')
      await expect(consoleGreeting(page)).toContainText(ADMIN.name)
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-016: the document title follows an SPA navigation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // The swap replaces `#admin-surface-content`, so `document.title` has to be
      // updated with it or an operator navigating SPA-style keeps the title of wherever
      // they started. The title is what a browser tab, a bookmark and a screen reader's
      // page-change announcement all read, so a stale one is wrong in three places at
      // once — and the cheapest to notice is the one nobody looks at.
      //
      // GIVEN: an admin on a console surface, with a title of its own
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/contacts')
      const startingTitle = await page.title()

      // CONTROL: a COLD load of the destination has a DIFFERENT title. Without
      // it, the assertion below could be satisfied by two surfaces that simply
      // share one, and would pass on a console that never updated it at all.
      await page.goto('/_admin/organisation')
      const destinationTitle = await page.title()
      expect(destinationTitle).not.toBe(startingTitle)

      // WHEN: the same destination is reached by an SPA navigation instead
      await page.goto('/_admin/records/contacts')
      await waitForSpaNavMounted(page)
      await expect(page).toHaveTitle(startingTitle)
      await (await revealNavRow(page, 'data-nav-organisation')).click()
      await expect(page).toHaveURL('/_admin/organisation')

      // THEN: the title is the destination's, not the one it started with
      await expect(page).toHaveTitle(destinationTitle)
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-018: theme lives in the account menu alone, as radio items with System checked by default, and no header control repeats it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin in the console with no saved theme
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: the header has no theme control
      await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)

      // WHEN: the admin opens the account menu
      await page
        .locator('[data-component-type="dropdown-menu"]')
        .getByRole('button')
        .first()
        .click()

      // THEN: the three choices are one radio group, System the current one
      const choice = (name: string) => page.getByRole('menuitemradio', { name, exact: true })
      await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
      await expect(choice('System')).toHaveAttribute('aria-checked', 'true')

      // WHEN: the admin chooses Dark
      await choice('Dark').click()

      // THEN: the page turns dark, and the menu remembers it
      await expect(page.locator('html')).toHaveClass(/\bdark\b/)
      await page
        .locator('[data-component-type="dropdown-menu"]')
        .getByRole('button')
        .first()
        .click()
      await expect(choice('Dark')).toHaveAttribute('aria-checked', 'true')
      await expect(choice('System')).toHaveAttribute('aria-checked', 'false')
    }
  )

  test(
    'ADMIN-DASHBOARD-SHELL-SPA-019: Sign out in the account menu is a neutral item: red is kept for what destroys something',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin in the console
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the account menu
      await page
        .locator('[data-component-type="dropdown-menu"]')
        .getByRole('button')
        .first()
        .click()
      const signOut = page.getByRole('menuitem', { name: 'Sign out' })

      // THEN: the item reads in the same ink as its neighbours
      await expect(signOut).not.toHaveAttribute('data-variant', 'destructive')
      const profile = page.getByRole('menuitem', { name: 'My profile' })
      expect(await ink(signOut)).toBe(await ink(profile))
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the SPA shell.
  // No snapshot assertion.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-SHELL-SPA-REGRESSION: an admin navigates the dashboard SPA-style end to end',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request, createAuthenticatedMember }) => {
      test.setTimeout(105_000)

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-005: the partial endpoint 404s for a member (S1)', async () => {
        await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
        const anon = await request.get('/_admin/records', {
          headers: { 'X-Sovrium-Partial': 'content' },
        })
        expect(anon.status()).toBe(404)
        await createAuthenticatedMember()
        const member = await page.request.get('/_admin/records?_partial=1')
        expect(member.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-001 + ADMIN-DASHBOARD-SHELL-SPA-002: a nav click swaps content (sidebar node preserved) via a partial fetch and updates the URL', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        await waitForSpaNavMounted(page)
        await page.evaluate(() => {
          const sidebar = document.querySelector('[data-testid="admin-sidebar"]')
          ;(sidebar as unknown as { __spaSentinel?: string }).__spaSentinel = 'kept-alive-reg'
        })
        // The bare Records destination 302-redirects to its first object; the SPA fetch
        // follows the redirect, so the FINAL partial request is to the resolved object
        // sub-path and the URL lands there.
        const partialReq = page.waitForRequest(isPartialRequestTo('/_admin/records/contacts'))
        await (await revealNavRow(page, 'data-nav-records')).click()
        await partialReq
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
        const sentinel = await page.evaluate(() => {
          const sidebar = document.querySelector('[data-testid="admin-sidebar"]')
          return (sidebar as unknown as { __spaSentinel?: string } | null)?.__spaSentinel
        })
        expect(sentinel).toBe('kept-alive-reg')
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-017: the console document carries one navigation island host, its own', async () => {
        await expect(page.locator('[data-island="admin-spa-nav"]')).toHaveCount(1)
        await expect(page.locator('[data-island="spa-nav"]')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-003: back/forward restores/re-applies surfaces by content swap with the correct active row', async () => {
        // The current surface is /_admin/records/contacts (the redirected Records
        // destination from the previous step), so its history entry is the object sub-path.
        await (await revealNavRow(page, 'data-nav-runs')).click()
        await expect(page).toHaveURL('/_admin/runs')
        await page.goBack()
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
        await page.goForward()
        await expect(page).toHaveURL('/_admin/runs')
        await expect(page.getByTestId('data-nav-runs')).toHaveAttribute('aria-current', 'page')
      })

      // Placed AFTER the history step deliberately: it drives one more forward
      // navigation, and the back/forward assertions above read a history stack
      // this step would otherwise have extended out from under them.
      await test.step('ADMIN-DASHBOARD-SHELL-SPA-010 + ADMIN-DASHBOARD-SHELL-SPA-011: the region node survives the swap holding bar + body, the bar is still pinned, and the sidebar re-derives its mark', async () => {
        // On /_admin/runs from the previous step. Stamp the REGION (not
        // the sidebar) and swap again — a swap that replaces the region rather
        // than its contents keeps the sidebar alive and still takes the scroll
        // position, the focus target and the chrome bar's sticky containing
        // block with it.
        await page.evaluate(() => {
          const region = document.querySelector('#admin-surface-content')
          ;(region as unknown as { __regionSentinel?: string }).__regionSentinel = 'region-kept-reg'
        })
        await (await revealNavRow(page, 'data-nav-users')).click()
        await expect(page).toHaveURL('/_admin/users')
        await expect(firstAccountItem(page)).toBeVisible()

        const shape = await page.evaluate(() => {
          const region = document.querySelector('#admin-surface-content')
          const bar = document.querySelector('[data-testid="design-system-topbar"]')
          if (!region || !bar) return null
          return {
            sentinel: (region as unknown as { __regionSentinel?: string }).__regionSentinel,
            barIsFirstChild: region.children[0] === bar,
          }
        })
        expect(shape?.sentinel).toBe('region-kept-reg')
        await expect(drawnRegionChildren(page)).toHaveCount(2)
        expect(shape?.barIsFirstChild).toBe(true)
        const pinned = await readBarPin(page)
        expect(pinned?.scrolled).toBeGreaterThan(0)
        expect(pinned?.offsetFromScrollerTop).toBe(0)

        await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
        await expect(
          page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')
        ).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-006: an island in the swapped Data surface is hydrated and interactive', async () => {
        // The bare /_admin/records 302-redirects to its first object; select a DIFFERENT
        // object from the sidebar disclosure to drive a content swap of the grid island.
        await page.goto('/_admin/records')
        await waitForSpaNavMounted(page)
        await expect(page).toHaveURL('/_admin/records/contacts')
        await (await revealNavRow(page, 'data-nav-records-deals')).click()
        await expect(page).toHaveURL('/_admin/records/deals')
        await page
          .locator('[data-island][data-island-ready]')
          .first()
          .waitFor({ state: 'attached' })
        const search = page.getByRole('searchbox').first()
        await search.click()
        await expect(search).toBeFocused()
      })

      // `-014` runs in `-REGRESSION-2` below. Nothing in this regression chooses a
      // language, so the steps below continue in English — which is what they address
      // the shell by.

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-004: a hard refresh / deep-link renders the FULL shell (partial does not hijack)', async () => {
        const response = await page.goto('/_admin/records/contacts')
        expect(response?.status()).toBe(200)
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
        await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-007: graceful fallback to full nav on a non-OK partial', async () => {
        await page.goto('/_admin')
        await waitForSpaNavMounted(page)
        await page.route(
          (url) => url.pathname === '/_admin/runs',
          async (route) => {
            const isPartial =
              route.request().headers()[PARTIAL_HEADER] === PARTIAL_VALUE ||
              new URL(route.request().url()).searchParams.get('_partial') === '1'
            if (isPartial) {
              await route.fulfill({ status: 503, body: 'partial unavailable' })
            } else {
              await route.continue()
            }
          }
        )
        await Promise.all([
          page.waitForURL('/_admin/runs'),
          (await revealNavRow(page, 'data-nav-runs')).click(),
        ])
        await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()
        await page.unroute((url) => url.pathname === '/_admin/runs')
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-008: after a swap, focus moves to the new content region and scroll resets to top', async () => {
        // GIVEN: the admin is on the dashboard home, scrolled down within the content
        await page.goto('/_admin')
        await waitForSpaNavMounted(page)
        await page.locator('#admin-surface-content').evaluate((el) => {
          el.scrollTop = 400
        })

        // WHEN: the admin navigates to another surface via content swap (the bare
        // Records destination 302-redirects to its first object)
        await (await revealNavRow(page, 'data-nav-records')).click()
        await expect(page).toHaveURL('/_admin/records/contacts')
        // The swap follows a 302, replaces the content, then mounts the grid
        // island: three hops, so this one wait gets a wider budget under load.
        await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible({
          timeout: 30_000,
        })

        // THEN: focus is moved to the new content region (keyboard users land in
        // the swapped surface)
        const focusInContent = await page.evaluate(() => {
          const region = document.querySelector('#admin-surface-content')
          return region?.contains(document.activeElement) || document.activeElement === region
        })
        expect(focusInContent).toBe(true)

        // AND: the content region scroll position reset to the top
        const scrollTop = await page
          .locator('#admin-surface-content')
          .evaluate((el) => el.scrollTop)
        expect(scrollTop).toBe(0)
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-012: no route family carries a scheme toggle, and every route draws the account menu that holds the theme', async () => {
        for (const route of CONSOLE_ROUTE_FAMILIES) {
          await page.goto(route)
          await expect(page.getByRole('main'), `no console at ${route}`).toBeVisible()
          await expect(
            page.locator('[data-component-type="dropdown-menu"]').getByRole('button').first(),
            `account menu at ${route}`
          ).toBeVisible()
          await expect(
            page.getByTestId('admin-scheme-toggle'),
            `scheme toggles at ${route}`
          ).toHaveCount(0)
          await expect(
            page.getByTestId('design-system-scheme-toggle'),
            `retired design-system toggle at ${route}`
          ).toHaveCount(0)
        }
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-013: selecting the entry already on screen fetches nothing, while a different entry still swaps', async () => {
        // The `@spec` arm walks the sharp case — a tab selection destroyed by an
        // invisible same-url swap. This step walks the mechanism underneath it on
        // the surface this regression already has: a click on the entry for the
        // document on screen must not reach the network at all.
        await page.goto('/_admin/records/contacts')
        await waitForSpaNavMounted(page)

        const partialPaths: string[] = []
        page.on('request', (req) => {
          if (isPartialRequestTo(new URL(req.url()).pathname)(req)) {
            partialPaths.push(new URL(req.url()).pathname)
          }
        })

        await (await revealNavRow(page, 'data-nav-records-contacts')).click()
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()

        // The control is what makes the empty list above mean something: a
        // DIFFERENT entry does swap, the same recorder does see it, and its
        // arrival proves enough time passed for a same-url fetch to have shown up.
        const controlPartial = page.waitForRequest(isPartialRequestTo('/_admin/records/deals'))
        await (await revealNavRow(page, 'data-nav-records-deals')).click()
        await controlPartial
        expect(partialPaths).toEqual(['/_admin/records/deals'])
      })

      // ── Story: ADMIN-DASHBOARD-SHELL-SPA-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // The split sibling of -REGRESSION: it walks the criteria that need an app of
        // their own.
        await test.step('ADMIN-DASHBOARD-SHELL-SPA-REGRESSION-2: the shell keeps config credentials out of the DOM across an SPA navigation — GIVEN: an instance whose config hardcodes an API key literal', async () => {
          await startServerWithSchema(shellSecretApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-SHELL-SPA-009: no config credential appears in the rendered HTML of any admin surface', async () => {
          for (const surface of ['/_admin', '/_admin/api', '/_admin/mcp', '/_admin/gdpr']) {
            await page.goto(surface)
            await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()
            expect(
              await page.content(),
              `config credential leaked into the DOM of ${surface}`
            ).not.toContain(SHELL_CANARY)
          }
        })

        await test.step('AND: an SPA content swap does not reintroduce it', async () => {
          // The swap re-fetches a partial and re-mounts islands. If the redaction
          // lived only in the initial SSR pass, the partial response would
          // bring it back — so the invariant is re-asserted AFTER a
          // navigation, not just on first paint.
          await page.goto('/_admin')
          await waitForSpaNavMounted(page)
          await (await revealNavRow(page, 'data-nav-records')).click()
          await expect(page.locator('#admin-surface-content')).toBeVisible()
          expect(await page.content()).not.toContain(SHELL_CANARY)
        })
      }

      // ── Story: ADMIN-DASHBOARD-SHELL-SPA-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-SHELL-SPA-REGRESSION-3: an operator navigates the console SPA-style and the swapped region arrives complete — named, titled, and usable', async () => {
          await startServerWithSchema(dashboardLanguagesApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-SHELL-SPA-015: the greeting names the operator after a swap', async () => {
          await page.goto('/_admin/records/contacts')
          await waitForSpaNavMounted(page)
          await page.getByTestId('data-nav-overview').click()
          await expect(page).toHaveURL(/\/_admin\/?$/)
          await expect(consoleGreeting(page)).toContainText(ADMIN.name)
        })

        await test.step('ADMIN-DASHBOARD-SHELL-SPA-016: the document title follows the swap', async () => {
          await page.goto('/_admin/organisation')
          const destinationTitle = await page.title()
          await page.goto('/_admin/records/contacts')
          await waitForSpaNavMounted(page)
          await (await revealNavRow(page, 'data-nav-organisation')).click()
          await expect(page).toHaveTitle(destinationTitle)
        })

        await test.step('ADMIN-DASHBOARD-SHELL-SPA-014: the language control is usable on the swapped-in profile page', async () => {
          await page.goto('/_admin')
          await waitForSpaNavMounted(page)
          await openOperatorMenu(page)
          await page.getByRole('menuitem', { name: 'My profile' }).click()
          const control = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
          await expect(control).toBeVisible()
          await saveConsoleLanguage(page, 'fr-FR')
          await expect(page).toHaveURL(/^[^?#]*\/_admin\//)
          await expect(page.locator('[data-testid="admin-sidebar"]')).toBeVisible()
        })
      }

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-018: theme lives in the account menu alone, as radio items with System checked by default, and no header control repeats it', async () => {
        // GIVEN: an admin in the console with no saved theme, on a fresh
        // database and an English browser: the steps above leave French behind
        await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await page.context().clearCookies({ name: 'sovrium_language' })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')

        // THEN: the header has no theme control
        await expect(page.getByTestId('admin-scheme-toggle')).toHaveCount(0)

        // WHEN: the admin opens the account menu
        await page
          .locator('[data-component-type="dropdown-menu"]')
          .getByRole('button')
          .first()
          .click()

        // THEN: the three choices are one radio group, System the current one
        const choice = (name: string) => page.getByRole('menuitemradio', { name, exact: true })
        await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
        await expect(choice('System')).toHaveAttribute('aria-checked', 'true')

        // WHEN: the admin chooses Dark
        await choice('Dark').click()

        // THEN: the page turns dark, and the menu remembers it
        await expect(page.locator('html')).toHaveClass(/\bdark\b/)
        await page
          .locator('[data-component-type="dropdown-menu"]')
          .getByRole('button')
          .first()
          .click()
        await expect(choice('Dark')).toHaveAttribute('aria-checked', 'true')
        await expect(choice('System')).toHaveAttribute('aria-checked', 'false')
      })

      await test.step('ADMIN-DASHBOARD-SHELL-SPA-019: Sign out in the open account menu is a neutral item, in the same ink as My profile', async () => {
        // The step above leaves the menu mid-way through closing (a radio choice
        // keeps it open, and the trigger's second press closes it), its rows
        // fading out: open it afresh and read the rows at rest.
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)
        await page
          .locator('[data-component-type="dropdown-menu"]')
          .getByRole('button')
          .first()
          .click()
        const signOut = page.getByRole('menuitem', { name: 'Sign out' })
        await expect(signOut).toBeVisible()
        await expect(signOut).not.toHaveAttribute('data-variant', 'destructive')
        const profile = page.getByRole('menuitem', { name: 'My profile' })
        expect(await ink(signOut)).toBe(await ink(profile))
      })
    }
  )
})

/**
 * Config secrets must never reach the rendered DOM of an admin surface. This is
 * a property of the SHELL, not of any one page — so it is asserted here rather
 * than in `specs/admin/config/schema.spec.ts`.
 *
 * It is not vacuous: the fixture hardcodes a literal rather
 * than an `$env.` reference (see the comment on `shellSecretApp`), so any mechanism
 * that reflects config into the DOM reddens it, and the `admin-sidebar` positive
 * control keeps a 404 or an empty render from passing it.
 */
const shellSecretApp = {
  name: 'admin-shell-secret-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  connections: [
    // A hardcoded LITERAL, not an `$env.` reference. A fixture using `$env.`
    // would have nothing to leak and the assertion below would pass vacuously.
    { name: 'stripe', type: 'apiKey', props: { key: 'SHELLCANARY-LITERAL-sk_live_9z8y7x' } },
  ],
} as const

const SHELL_CANARY = 'SHELLCANARY-LITERAL-sk_live_9z8y7x'

test.describe('US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA: the shell never serialises a config credential into the DOM', () => {
  test(
    'ADMIN-DASHBOARD-SHELL-SPA-009: no hardcoded config credential appears in the rendered HTML of any admin surface',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed into an instance whose config hardcodes an API key
      await startServerWithSchema(shellSecretApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin visits each surface the shell wraps.
      // THEN: none of them carries the credential in its rendered HTML.
      // The shell wraps
      // every one of them, so one leak there would reach them all.
      for (const surface of ['/_admin', '/_admin/api', '/_admin/mcp', '/_admin/gdpr']) {
        await page.goto(surface)

        // POSITIVE CONTROL: the shell really rendered here, so the absence
        // assertion below is about redaction rather than about a 404 page.
        await expect(page.locator('[data-testid="admin-sidebar"]')).toBeAttached()

        const html = await page.content()

        // The secret is admin-only, and it still stays out of the page: the
        // payload reaches the operator's DOM, their browser extensions,
        // any intermediary proxy, and any error tracker that captures DOM.
        // ADR-022 A1 rules that a config reflection which leaks a secret "is not
        // a defective implementation of an authorised surface, it is an
        // unauthorised surface", and the shell reflects config on every page.
        expect(html, `config credential leaked into the DOM of ${surface}`).not.toContain(
          SHELL_CANARY
        )
      }
    }
  )
})

/**
 * An app with two forms, so the Submissions disclosure in the Data sidebar
 * carries two selectable rows: the one whose surface is on screen, and a
 * DIFFERENT one that serves as the positive control below.
 *
 * A form route is used because it is a TABBED console surface whose open tab
 * is part of its address — see the block comment on the test itself.
 */
const tabbedFormsApp = {
  name: 'admin-shell-spa-same-url-app',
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
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
} as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA: selecting the entry already on screen leaves the console where it is', () => {
  test(
    'ADMIN-DASHBOARD-SHELL-SPA-013: clicking the sidebar entry for the address already shown issues no partial fetch, and a tab selection lives in the address, so leaving it is a visible navigation Back undoes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // ─── WHAT THIS GUARDS ────────────────────────────────────────────────
      //
      // Clicking the sidebar row for the surface you are already reading must not run a
      // FULL swap: re-fetching the identical partial, unmounting every island,
      // replacing the markup and mounting again would arrive at what was already
      // rendered. A swap ends by pushing its resolved URL, and on a navigation to the
      // SAME url the address bar never changes, so such a swap would be invisible while
      // in flight and take with it whatever the reader had selected that the address
      // did not carry.
      //
      // A tab set that is part of the page
      // address makes each tab a real link: the address follows the open tab
      // (`?tab=insights`) and Back returns to the previous one. A sidebar entry, which
      // names the form's route with no `?tab=`, is therefore a DIFFERENT address from
      // the one on screen. So the two readings this test pins are: the entry for the
      // address on screen fetches nothing (the waste), and leaving a tab for the
      // entry's default half is a navigation the address shows and Back undoes, figures
      // included (the selection is never lost silently).
      //
      // GIVEN: an admin on a form's route, which opens on its Inbox half
      await startServerWithSchema(tabbedFormsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'visitor1@example.com', message: 'Bonjour' },
      })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'visitor2@example.com', message: 'Salut' },
      })
      await page.goto('/_admin/submissions/contact')
      await waitForSpaNavMounted(page)

      // WHEN: the operator crosses to Insights
      const insightsTab = page
        .getByRole('tablist', { name: 'Submissions sub-views' })
        .getByRole('tab', { name: 'Insights' })
      await insightsTab.click()

      // THEN (precondition): the panel is on screen WITH its figures, and the
      // address carries the open tab
      const metrics = page.getByRole('region', { name: 'Form metrics' })
      await expect(metrics).toBeVisible()
      const submissionsValue = metrics
        .locator('[data-component="kpi"]')
        .filter({ hasText: 'Submissions' })
        .locator('[data-role="kpi-value"]')
      await expect(submissionsValue).toHaveText('2')
      await expect(page).toHaveURL('/_admin/submissions/contact?tab=insights')

      // Record every partial fetch from here on, by surface path.
      const partialPaths: string[] = []
      page.on('request', (req) => {
        if (isPartialRequestTo(new URL(req.url()).pathname)(req)) {
          partialPaths.push(new URL(req.url()).pathname)
        }
      })

      // WHEN: the operator clicks the sidebar entry for the form, which names
      // its route and no tab
      await (await revealNavRow(page, 'data-nav-submissions-contact')).click()

      // THEN: that is a navigation the address shows — to the form's default
      // half — and Back returns to Insights with its figures
      await expect(page).toHaveURL('/_admin/submissions/contact')
      await page.goBack()
      await expect(page).toHaveURL('/_admin/submissions/contact?tab=insights')
      await expect(insightsTab).toHaveAttribute('aria-selected', 'true')
      await expect(submissionsValue).toHaveText('2')

      // WHEN: back on the Inbox half, the operator clicks the entry for the
      // address now on screen
      await (await revealNavRow(page, 'data-nav-submissions-contact')).click()
      await expect(page).toHaveURL('/_admin/submissions/contact')
      const before = partialPaths.length
      await (await revealNavRow(page, 'data-nav-submissions-contact')).click()

      // A bounded settle: the claim is that something does NOT happen, and
      // there is no event to await for an absence. 600ms is an order of
      // magnitude more than the same-origin partial round trip the positive
      // control below takes.
      await page.waitForTimeout(600)
      await expect(page).toHaveURL('/_admin/submissions/contact')

      // POSITIVE CONTROL — a DIFFERENT entry still swaps, and the recorder sees
      // it. Without it the absence below is unfalsifiable: a recorder attached
      // to the wrong event, or a testid that no longer resolves, would read as
      // a pass. Its arrival is also the clock.
      const controlPartial = page.waitForRequest(
        isPartialRequestTo('/_admin/submissions/medical-intake')
      )
      await (await revealNavRow(page, 'data-nav-submissions-medical-intake')).click()
      await controlPartial

      // THEN: the click on the entry for the address on screen fetched nothing;
      // the only partial after it is the control's
      expect(partialPaths.slice(before)).toEqual(['/_admin/submissions/medical-intake'])
    }
  )

  test(
    "ADMIN-DASHBOARD-SHELL-SPA-017: a console document carries exactly one navigation island host, the console's own",
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the dashboard home, the console's navigation mounted
      await startServerWithSchema(dashboardApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await waitForSpaNavMounted(page)

      // WHEN: the document's navigation island hosts are counted
      const consoleHosts = page.locator('[data-island="admin-spa-nav"]')
      const appHosts = page.locator('[data-island="spa-nav"]')

      // THEN: the console's own navigation is there, once (the control)
      await expect(consoleHosts).toHaveCount(1)
      // AND: the console's sidebar adds no app navigation beside it — two
      //      controllers would both answer every sidebar click
      await expect(appHosts).toHaveCount(0)

      // AND: the same holds on a surface reached by a swap
      await (await revealNavRow(page, 'data-nav-records')).click()
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(consoleHosts).toHaveCount(1)
      await expect(appHosts).toHaveCount(0)
    }
  )
})
