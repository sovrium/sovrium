/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the FetchAction `mode: 'oauth'` dispatch mode
 *
 * Source: src/domain/models/app/pages/components/action.ts
 *   → FetchActionSchema (`mode`, `redirectKey`, `callbackPath`)
 *   → FetchActionModeSchema (`'oauth'`)
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION
 *
 * What `mode: 'oauth'` means (the fetch-then-redirect contract — distinct from
 * `mode: 'navigate'`, which goes STRAIGHT to a static `url`):
 *   1. FETCH the action's `url` (with `$record.<field>` resolved against the
 *      clicked row) — an authorize endpoint that returns the provider consent
 *      URL as DATA in its JSON body;
 *   2. read that URL from the response at `redirectKey` (default `'url'`);
 *   3. NAVIGATE the browser to it, so the provider's consent flow begins.
 * `callbackPath` is the path the provider returns to after consent (config
 * metadata — the registered redirect_uri — with no client navigation of its own).
 *
 * This is a **reusable platform capability**: any Sovrium app config can express a
 * fetch-then-redirect OAuth gesture from a table actions column. It is proven here with a PLAIN
 * app, no admin surface.
 *
 * The action's `url` targets the generic records read endpoint
 * `/api/tables/<table>/records/<id>`, whose JSON exposes every field value at the
 * top level (flat alias). So `redirectKey: '<field_name>'` reads a record field
 * as the redirect destination — a self-contained, config-only stand-in for the
 * real connections authorize endpoint (which generates the URL server-side with
 * CSRF state + PKCE). The destination is a same-origin page so the browser lands
 * somewhere assertable instead of a real provider.
 */

// A single PLAIN app (no auth, no admin). One `integrations` table whose rows
// carry TWO candidate destinations — `authorize_url` (read by an explicit
// `redirectKey`) and `url` (read by the DEFAULT `redirectKey`) — so the SAME
// data with DIFFERENT redirectKey config lands on DIFFERENT consent URLs, proving
// the redirect-key selection without a second table. The shared `/provider-consent`
// page is where every oauth redirect lands.
const oauthActionApp = {
  name: 'fetch-oauth-action-app',
  tables: [
    {
      name: 'integrations',
      fields: [
        { name: 'name', type: 'single-line-text' },
        // The provider consent URL the authorize endpoint returns as DATA. Read
        // by `redirectKey: 'authorize_url'`.
        { name: 'authorize_url', type: 'single-line-text' },
        // A second destination read by the DEFAULT redirectKey (`'url'`) when the
        // action omits `redirectKey` — proves the documented default.
        { name: 'url', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    // The OAuth provider's consent screen stand-in — every redirect lands here.
    // Same page for every row; the `?app=` query string distinguishes the
    // destination in the assertions.
    {
      id: 'provider-consent',
      name: 'provider-consent',
      path: '/provider-consent',
      meta: {
        lang: 'en-US',
        title: 'Provider consent',
        description: 'OAuth provider consent screen',
      },
      components: [{ type: 'text', element: 'h1', content: 'Provider consent' }],
    },
    // Directory with an explicit `redirectKey: 'authorize_url'` oauth action.
    {
      id: 'integrations',
      name: 'integrations',
      path: '/integrations',
      meta: { lang: 'en-US', title: 'Integrations', description: 'Integrations directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'integrations' },
          columns: [
            { field: 'name', label: 'Service' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Connect',
                  action: {
                    type: 'fetch',
                    mode: 'oauth',
                    // `$record.id` resolves to the CLICKED row's id — the fetch
                    // targets that row's authorize record.
                    url: '/api/tables/integrations/records/$record.id',
                    method: 'GET',
                    // Read the provider URL from this response field.
                    redirectKey: 'authorize_url',
                    // The provider's registered redirect_uri (config metadata).
                    callbackPath: '/api/integrations/$record.name/callback',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    // Same table + same action shape, but the action OMITS `redirectKey` so the
    // default (`'url'`) is exercised — it must read `response.url`, NOT
    // `response.authorize_url`.
    {
      id: 'integrations-default-key',
      name: 'integrations-default-key',
      path: '/integrations-default-key',
      meta: {
        lang: 'en-US',
        title: 'Integrations (default key)',
        description: 'Integrations directory using the default redirect key',
      },
      components: [
        {
          type: 'table',
          dataSource: { table: 'integrations' },
          columns: [
            { field: 'name', label: 'Service' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Connect',
                  action: {
                    type: 'fetch',
                    mode: 'oauth',
                    url: '/api/tables/integrations/records/$record.id',
                    method: 'GET',
                    // No `redirectKey` → defaults to 'url' → reads `response.url`.
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const INTEGRATION_ROWS = [
  // `authorize_url` and `url` point at DIFFERENT consent destinations so an
  // assertion on the landed URL pins WHICH redirect key was read.
  "INSERT INTO integrations (name, authorize_url, url) VALUES ('Slack', '/provider-consent?app=slack', '/provider-consent?app=slack-default')",
  "INSERT INTO integrations (name, authorize_url, url) VALUES ('Notion', '/provider-consent?app=notion', '/provider-consent?app=notion-default')",
]

/** Matches the per-record authorize fetch `/api/tables/integrations/records/<id>` (NOT the list `/records`). */
const RECORD_FETCH_PATTERN = /\/api\/tables\/integrations\/records\/[^/?]+/

/** The directory whose Connect reports a refused authorize with an onError toast quoting the answer. */
const oauthRefusalApp = {
  name: 'fetch-oauth-refusal-app',
  tables: oauthActionApp.tables,
  pages: [
    {
      id: 'integrations',
      name: 'integrations',
      path: '/integrations',
      meta: { lang: 'en-US', title: 'Integrations', description: 'Integrations directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'integrations' },
          columns: [
            { field: 'name', label: 'Service' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Connect',
                  action: {
                    type: 'fetch',
                    mode: 'oauth',
                    url: '/api/integrations/$record.name/authorize',
                    method: 'POST',
                    onError: {
                      type: 'toast',
                      message: 'Could not connect: $response.message',
                      variant: 'error',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Make every authorize request answer a 400 whose message names the missing authorizationUrl. */
const refuseAuthorize = (page: Page) =>
  page.route('**/api/integrations/*/authorize*', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'invalid_configuration',
        message: 'Slack names no authorizationUrl',
      }),
    })
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION: fetch-then-redirect oauth action mode', () => {
  test(
    'APP-PAGES-DATATABLE-OAUTH-001: an oauth-mode action fetches the authorize endpoint then navigates the browser to the redirectKey URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an integrations directory whose "Connect" action is a
      // `type: fetch`, `mode: oauth` action reading `redirectKey: authorize_url`.
      await startServerWithSchema(oauthActionApp)
      await executeQuery(INTEGRATION_ROWS)

      const recordFetches: string[] = []
      page.on('request', (req) => {
        if (RECORD_FETCH_PATTERN.test(req.url())) recordFetches.push(req.url())
      })

      await page.goto('/integrations')
      await waitForIslandReady(page, '[data-island="table"]')
      const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
      await expect(slackRow).toBeVisible()

      // WHEN: the operator clicks "Connect" on the Slack row
      await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()

      // THEN: the browser navigates to the provider URL read from the response at `redirectKey`
      // (the consent stand-in page renders) — the fetch-then-redirect contract.
      await expect(page).toHaveURL(/\/provider-consent\?app=slack$/)
      await expect(page.getByRole('heading', { name: 'Provider consent' })).toBeVisible()

      // AND: the authorize endpoint was actually FETCHED (it is a fetch, not a
      // direct navigate to a static url).
      expect(recordFetches.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OAUTH-002: $record.id in the action url resolves to the clicked row, so the redirect targets THAT row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same directory with two rows whose authorize URLs differ.
      await startServerWithSchema(oauthActionApp)
      await executeQuery(INTEGRATION_ROWS)

      const recordFetches: string[] = []
      page.on('request', (req) => {
        if (RECORD_FETCH_PATTERN.test(req.url())) recordFetches.push(req.url())
      })

      await page.goto('/integrations')
      await waitForIslandReady(page, '[data-island="table"]')
      const notionRow = page.getByRole('row').filter({ hasText: 'Notion' })
      await expect(notionRow).toBeVisible()

      // WHEN: the operator clicks "Connect" on the Notion row (NOT Slack)
      await notionRow.getByRole('button', { name: 'Connect', exact: true }).click()

      // THEN: the browser lands on Notion's authorize URL — proving `$record.id`
      // resolved to the Notion row (the fetch targeted Notion's record, whose
      // authorize_url is the notion destination), not Slack's.
      await expect(page).toHaveURL(/\/provider-consent\?app=notion$/)
      await expect(page.getByRole('heading', { name: 'Provider consent' })).toBeVisible()

      // AND: the fetched url carries a RESOLVED record id (the literal token was
      // substituted, not sent verbatim).
      expect(recordFetches.length).toBeGreaterThan(0)
      expect(recordFetches.every((u) => !u.includes('$record'))).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-OAUTH-003: redirectKey defaults to "url" when omitted (reads response.url, not authorize_url)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a directory whose oauth action OMITS `redirectKey` (default 'url'),
      // over rows where `url` and `authorize_url` resolve to DIFFERENT destinations.
      await startServerWithSchema(oauthActionApp)
      await executeQuery(INTEGRATION_ROWS)

      await page.goto('/integrations-default-key')
      await waitForIslandReady(page, '[data-island="table"]')
      const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
      await expect(slackRow).toBeVisible()

      // WHEN: the operator clicks "Connect" on the Slack row
      await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()

      // THEN: the browser lands on the `url`-field destination (`app=slack-default`), NOT the
      // `authorize_url` one — confirming the default redirectKey reads `response.url`.
      await expect(page).toHaveURL(/\/provider-consent\?app=slack-default$/)
      await expect(page.getByRole('heading', { name: 'Provider consent' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-OAUTH-004: a refused authorize request shows the onError toast carrying the server message, and the browser stays on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an integrations directory whose "Connect" oauth action reports a
      // refusal with an onError toast quoting the answer's `message`
      await startServerWithSchema(oauthRefusalApp)
      await executeQuery(INTEGRATION_ROWS)

      // AND: the authorize endpoint refuses, because the provider's
      // configuration names no authorizationUrl
      await refuseAuthorize(page)

      await page.goto('/integrations')
      await waitForIslandReady(page, '[data-island="table"]')
      const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
      await expect(slackRow).toBeVisible()

      // WHEN: the operator clicks "Connect" and the authorize request is refused
      const refused = page.waitForResponse((res) => /\/authorize/.test(res.url()))
      await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()
      expect((await refused).status()).toBe(400)

      // THEN: the onError toast shows, carrying the server's message
      await expect(
        page.locator('[data-toast]', {
          hasText: 'Could not connect: Slack names no authorizationUrl',
        })
      ).toBeVisible()

      // AND: the browser stayed on the directory
      await expect(page).toHaveURL(/\/integrations$/)
      await expect(slackRow).toBeVisible()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the directory.
  // Single-dialect (postgres): the oauth action's fetch-then-redirect flow
  // ($record resolution + redirectKey nav) is client-side over a mock authorize
  // endpoint, so the behavior is dialect-agnostic.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-OAUTH-REGRESSION: an oauth action fetches its authorize endpoint, resolves $record per row, and redirects via the configured (and default) redirectKey',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(oauthActionApp)
      await executeQuery(INTEGRATION_ROWS)

      const recordFetches: string[] = []
      page.on('request', (req) => {
        if (RECORD_FETCH_PATTERN.test(req.url())) recordFetches.push(req.url())
      })

      await test.step('APP-PAGES-DATATABLE-OAUTH-001: fetch then redirect to the redirectKey URL', async () => {
        await page.goto('/integrations')
        await waitForIslandReady(page, '[data-island="table"]')
        const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
        await expect(slackRow).toBeVisible()
        await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()
        await expect(page).toHaveURL(/\/provider-consent\?app=slack$/)
        await expect(page.getByRole('heading', { name: 'Provider consent' })).toBeVisible()
        expect(recordFetches.length).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-DATATABLE-OAUTH-002: $record.id resolves to the clicked row', async () => {
        await page.goto('/integrations')
        await waitForIslandReady(page, '[data-island="table"]')
        const notionRow = page.getByRole('row').filter({ hasText: 'Notion' })
        await expect(notionRow).toBeVisible()
        await notionRow.getByRole('button', { name: 'Connect', exact: true }).click()
        await expect(page).toHaveURL(/\/provider-consent\?app=notion$/)
        expect(recordFetches.every((u) => !u.includes('$record'))).toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-OAUTH-003: default redirectKey reads response.url', async () => {
        await page.goto('/integrations-default-key')
        await waitForIslandReady(page, '[data-island="table"]')
        const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
        await expect(slackRow).toBeVisible()
        await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()
        await expect(page).toHaveURL(/\/provider-consent\?app=slack-default$/)
      })

      await test.step('APP-PAGES-DATATABLE-OAUTH-004: a refused authorize shows the onError toast with the server message and stays on the page', async () => {
        await startServerWithSchema(oauthRefusalApp, { freshDatabase: true })
        await executeQuery(INTEGRATION_ROWS)
        await refuseAuthorize(page)
        await page.goto('/integrations')
        await waitForIslandReady(page, '[data-island="table"]')
        const slackRow = page.getByRole('row').filter({ hasText: 'Slack' })
        await slackRow.getByRole('button', { name: 'Connect', exact: true }).click()
        await expect(
          page.locator('[data-toast]', {
            hasText: 'Could not connect: Slack names no authorizationUrl',
          })
        ).toBeVisible()
        await expect(page).toHaveURL(/\/integrations$/)
      })
    }
  )
})
