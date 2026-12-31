/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard global Data-tab **Runs page** —
 * the Zapier-like searchable run history with per-step I/O run detail, reached
 * from `/_admin/runs`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/automations-runs.md
 * Source: src/admin/config/pages/data/automations.ts
 *
 * Run list/detail reuse the existing runs API — read-only operational DATA:
 *   list   GET /api/admin/automations/runs  (already accepts ?status, ?from, ?to, ?automationName)
 *   detail GET /api/admin/automations/runs/:runId  (already returns per-step input = props, output)
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022):
 * the run history is reached ONLY through the global Data tab (`/_admin/runs`).
 * Automation selection is a FILTER, not a left-rail picker:
 * the page defaults to ALL runs across every automation and offers an automation
 * filter (`select "Filter by automation"`, default "All") + the status
 * filter in the run-history toolbar, plus an "Automatisation" column. There is no per-automation
 * sub-path, no `data-rail-{name}`, and no "pick an automation" prompt.
 */

import { phoneItems, titleOf } from '@/specs/admin/_items'
import { clickRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import {
  expectGridFlowsInContentColumn,
  openRunFilters,
  signInConsoleViewer,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import { waitForAnswer } from '@/specs/helpers/first-answers'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * A status badge's outline binds the border role: the console's status cells
 * are shadcn's outline Badge with a leading dot (dashboard-01's Status column),
 * drawn in `border-border`.
 */
const BADGE_BORDER_TOKENS = ['--color-border', '--border'] as const

/** The destructive and primary colour roles, theme variable first (`specs/fixtures/token-contract.ts`). */
const DESTRUCTIVE_TOKENS = ['--color-destructive', '--destructive'] as const
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/** The one automation in `runsApp` that fails when fired — see its entry below. */
const FAILING_AUTOMATION = 'fails-on-demand'

/** The URL of a run page, as "View run" must navigate to it. */
const RUN_PAGE_URL = /\/_admin\/runs\/[^/?#]+$/

/**
 * An identifier as the console prints it when nothing is declared for it: its
 * hyphens and underscores as spaces, a camelCase boundary as a space, its first
 * letter capitalised, the rest as written — `bump-views-on-update` reads
 * « Bump views on update », `renderInvoice` « Render invoice ».
 */
const readable = (identifier: string): string => {
  const spaced = identifier
    .replace(/([a-z0-9])([A-Z])(?=[a-z])/g, (_m, before: string, upper: string) => {
      return `${before} ${upper.toLowerCase()}`
    })
    .replace(/[-_]+/g, ' ')
    .trim()
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`
}

/**
 * A LOCATOR pattern for an automation or a step this file finds by name: its
 * identifier or its readable form, so a row or a station is found whichever one
 * the surface prints.
 *
 * Only ever a locator, never the naming criterion: which form the console
 * prints is asserted, by itself and with the identifier's absence, in
 * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-011, -PAGE-010 and -DETAIL-014.
 * Finding a row by either keeps every other criterion here about its own
 * subject rather than about the name it happens to be addressed by.
 */
const quoteForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const named = (identifier: string): RegExp =>
  new RegExp(`${quoteForRegExp(identifier)}|${quoteForRegExp(readable(identifier))}`)

const runsApp = {
  name: 'admin-dashboard-automations-runs-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record',
        table: 'articles',
        events: ['update'],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
    {
      name: 'never-run',
      trigger: { type: 'record', table: 'articles', events: ['delete'] },
      actions: [
        {
          name: 'noop',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { views: 0 },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
    // An automation that FAILS, on demand. The other two succeed, so without it no test
    // here would render the Failed branch of the status column's `cellStyle`, and a
    // colour role the theme does not declare would go unpainted unnoticed.
    //
    // Its trigger is a webhook rather than a record event so that it fires only
    // where a test POSTs it: the record-triggered seeds every other test in this
    // file relies on leave the feed exactly as it was.
    //
    // `maxAttempts: 1` keeps the run's terminal status `failed` — the value the
    // console maps to the `Failed` label. Left to retry it exhausts instead, and
    // `exhausted` has no label, no `cellStyle` branch, and no pill.
    {
      name: FAILING_AUTOMATION,
      trigger: { type: 'webhook', method: 'POST' },
      retry: { maxAttempts: 1 },
      actions: [
        {
          name: 'unreachable',
          type: 'http',
          operator: 'request',
          // Port 99999 is outside the port range, so the request errors at once
          // rather than waiting out a connect timeout.
          props: { url: 'http://localhost:99999/nonexistent', method: 'GET' },
        },
      ],
    },
  ],
} as const

// An app that declares NO automations — Runs is then not a destination at all:
// the page is not registered, so `/_admin/runs` answers the console's 404.
const noAutomationsApp = {
  name: 'admin-dashboard-automations-runs-empty-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
} as const

/**
 * The Runs app on a host that declares English AND French, remembering the
 * choice — the shape the profile page's `profileApp` uses. The host has to
 * declare French: the language guard validates `update-user` against the
 * HOST's languages, so on an English-only host the French preference this
 * criterion needs could not be saved at all (that door is `APP-LANGUAGES-071`).
 */
const bilingualRunsApp = {
  ...runsApp,
  name: 'admin-dashboard-automations-runs-bilingual-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** Extract the `lang` attribute of the document's `<html>` element. */
function documentLang(html: string): string | undefined {
  return /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1]
}

/**
 * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-008 — a French-language operator reads
 * the automations page in French.
 *
 * Signs the admin in, saves `fr-FR` on the ACCOUNT, pauses `never-run` so the
 * catalogue carries both states, and reads the catalogue half of the page.
 *
 * Two controls come first, and both hold today: the document the server
 * composed says `lang="fr-FR"`, and the page `h1` reads « Exécutions » — a key
 * the console already translated. Without them, an English page would be
 * explainable by a preference that never reached the server, and this would
 * be a test of `APP-LANGUAGES-057` rather than of this page's own strings.
 *
 * Then the page's OWN words, each asserted in French AND checked absent in
 * English: a page that rendered both — a translated tab beside an untranslated
 * button — is the half-done translation this criterion exists to refuse.
 */
async function expectAutomationsPageInFrench(
  page: Page,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
  expect(saved.status()).toBe(200)
  expect((await page.request.post('/api/admin/automations/never-run/pause')).status()).toBe(200)

  // CONTROL 1: the server composed the document in French
  const served = await page.request.get('/_admin/runs?tab=automations')
  expect(served.status()).toBe(200)
  expect(documentLang(await served.text())).toBe('fr-FR')

  await page.goto('/_admin/runs?tab=automations')
  // CONTROL 2: a string the console already translated reads French
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exécutions')

  // THEN: the two sub-view tabs
  await expect(page.getByRole('tab', { name: 'Historique', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Automatisations', exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'History', exact: true })).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Automations', exact: true })).toHaveCount(0)

  // AND: the catalogue's column headers
  await expect(page.getByRole('columnheader', { name: 'Déclencheurs', exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'État', exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Triggers', exact: true })).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: 'State', exact: true })).toHaveCount(0)

  // AND: an active row offers « Mettre en pause »
  const activeRow = page
    .getByRole('row')
    .filter({ hasText: named('bump-views-on-update') })
    .first()
  await expect(activeRow).toBeVisible()
  const activeActions = await rowActionNames(activeRow)
  expect(activeActions).toContain('Mettre en pause')
  expect(activeActions).not.toContain('Pause')

  // AND: the paused row reads « En pause » and offers « Reprendre »
  const pausedRow = page
    .getByRole('row')
    .filter({ hasText: named('never-run') })
    .first()
  await expect(pausedRow).toContainText('En pause')
  const pausedActions = await rowActionNames(pausedRow)
  expect(pausedActions).toContain('Reprendre')
  expect(pausedActions).not.toContain('Resume')
  await expect(pausedRow).not.toContainText('Paused')
}

/** The update automation's runs, as the runs grid reads them. */
async function bumpRunStatuses(page: Page): Promise<readonly string[]> {
  const res = await page.request.get(
    '/api/admin/automations/runs?automationName=bump-views-on-update'
  )
  if (!res.ok()) return []
  const body = (await res.json()) as { readonly items?: ReadonlyArray<{ status: string }> }
  return (body.items ?? []).map((run) => run.status)
}

/**
 * Open the run history and see that it starts from the runs endpoint, whichever
 * way the answer reaches the page: as many rows as it holds, and its own count.
 */
async function expectHistoryFromItsEndpoint(page: Page): Promise<void> {
  const answer = waitForAnswer(page, (path) => path === '/api/admin/automations/runs')
  await page.goto('/_admin/runs')
  const { status, body } = await answer
  expect(status).toBe(200)
  const { items, resultSummary } = body as {
    readonly items: readonly unknown[]
    readonly resultSummary: string
  }
  expect(items.length).toBeGreaterThan(0)
  expect(resultSummary).toMatch(/^\d+ runs?\b/)
  const history = page.getByRole('table', { name: 'Run history' })
  await expect(history.locator('tbody tr')).toHaveCount(items.length)
  await expect(page.locator('[data-slot="data-table-pagination"]')).toContainText(resultSummary)
}

// Trigger one run so the history has a row: create then update an article record.
// The update answers before its record automation runs, so wait for that run to
// be recorded and finished before a page reads the history.
async function seedOneRun(page: Page): Promise<void> {
  const before = (await bumpRunStatuses(page)).length
  const created = await page.request.post('/api/tables/articles/records', { data: { views: 0 } })
  const body = (await created.json()) as { id?: string | number }
  if (body.id !== undefined) {
    await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
    await expect
      .poll(async () => {
        const statuses = await bumpRunStatuses(page)
        return (
          statuses.length > before &&
          statuses.every((status) => !['queued', 'running'].includes(status))
        )
      })
      .toBe(true)
  }
}

/**
 * Fire the failing automation, and wait until its run is actually recorded.
 *
 * The POST returns once the webhook is accepted, not once the run is written,
 * so a page loaded straight after it shows the succeeding rows alone and the
 * Failed pill never renders — a race that fails as "no such cell" and reads
 * like a missing feature. Polling the same endpoint the grid reads settles it
 * on the one condition that matters: a `failed` run exists.
 */
async function seedFailedRun(page: Page): Promise<void> {
  await page.request.post(`/api/automations/${FAILING_AUTOMATION}/webhook`, { data: {} })
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `/api/admin/automations/runs?automationName=${FAILING_AUTOMATION}&status=failed`
      )
      if (!res.ok()) return 0
      const body = (await res.json()) as { readonly items?: readonly unknown[] }
      return body.items?.length ?? 0
    })
    .toBeGreaterThan(0)
}

/**
 * Open the failed run's page from Run history, the way an operator reaches it —
 * "View run" on ITS row, picked by automation name rather than by position — and
 * return the run id the page's URL carries.
 *
 * Retry is offered only on a run that failed: the header button is gated on
 * `failureKind` being set, so a retry spec opened on a successful run looks for a
 * button the page rightly does not draw. `fails-on-demand` fails on its own `http`
 * step, so its `failureKind` is `step`: the header carries the one Retry and the
 * failure alert carries none (only an engine-fault `defect` run adds a second Retry
 * inside its alert).
 */
async function openFailedRunPage(page: Page): Promise<string> {
  await page.goto('/_admin/runs')
  const history = page.getByRole('table', { name: 'Run history' })
  await expect(history).toBeVisible()
  await clickRowAction(
    history
      .getByRole('row')
      .filter({ hasText: named(FAILING_AUTOMATION) })
      .first(),
    'View run'
  )
  await expect(page).toHaveURL(RUN_PAGE_URL)
  const runId = new URL(page.url()).pathname.split('/').pop() ?? ''
  expect(runId).not.toBe('')
  // The heading is the barrier: it proves the page is THIS run's, not an error page.
  await expect(page.getByRole('heading', { level: 1 })).toContainText(named(FAILING_AUTOMATION))
  // A step failure: its alert is drawn and holds no Retry of its own, so the
  // page's one Retry is the header's.
  await expect(page.getByTestId('run-failure').getByRole('alert')).toBeVisible()
  await expect(
    page.getByTestId('run-failure').getByRole('button', { name: 'Retry', exact: true })
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(1)
  return runId
}

/**
 * Record the URL of every runs-feed read the page makes from now on.
 *
 * Clearing a filter may make no request at all: the grid's query cache still
 * holds the unfiltered read, fresh, and answers from it. So a spec about
 * clearing asserts what the grid shows, and uses this only to check that any
 * read which DID happen carried no cleared param — never that one happened.
 */
function recordRunsReads(page: Page): readonly string[] {
  const urls: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/admin/automations/runs?')) urls.push(req.url())
  })
  return urls
}

/**
 * How many runs the flow geometry needs in the feed.
 *
 * Read together with the 600px viewport `-007` sets: the two are one control,
 * and neither is a magic number on its own. A run costs a create plus a patch
 * through the automation engine, so the cheap half of "make the grid overflow"
 * is the viewport and the expensive half is the seed — ten runs against a short
 * console puts the last ones past the fold, where
 * reaching it at 900px would have taken nearer thirty.
 */
const FILL_RUN_COUNT = 10

/** Seed `count` runs, sequentially — the engine records one run per update. */
async function seedRuns(page: Page, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await seedOneRun(page)
  }
}

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS — the GLOBAL Data-tab Runs PAGE.
//
// The Zapier-like run history reached from the top-level Data tab
// (`/_admin/runs`). Automation selection is a FILTER, not
// a picker: the page mounts the SAME `admin-automation-runs` island in its
// all-runs default (every automation's runs, newest-first) with an automation
// filter (`select "Filter by automation"`, default "All") + the status
// filter in its toolbar, an "Automatisation" column in the run-history table, and
// the run detail with per-step Input/Output I/O — all over the EXISTING runs API
// (the optional `?automationName=` query). No new backend, no new island, no
// left rail, no per-automation sub-path.
// ============================================================================

/**
 * The two halves of the Runs route, and the `?tab=` value addressing each.
 *
 * History FIRST: an operator opens this surface for the run feed, and the
 * catalogue that produced those runs is the second question.
 */
const RUNS_TABS = [
  { id: 'history', label: 'History' },
  { id: 'automations', label: 'Automations' },
] as const

/**
 * Assert which half of the sub-view strip is open — on EVERY trigger.
 *
 * The unselected half is pinned to `"false"` rather than left unasserted: a
 * check on the open trigger alone passes on a strip that marked both, which is
 * what a `defaultTab` that failed to substitute actually produces.
 *
 * Hydration needs no explicit wait. The pre-hydration strip renders plain
 * `<span>`s carrying no `role="tab"`, so this locator only ever matches the
 * mounted island and `expect` retries until it exists. Do not reach for
 * `waitForLoadState('networkidle')` — the console's SSE channel never settles.
 */
async function expectRunsSubview(
  page: Page,
  openId: (typeof RUNS_TABS)[number]['id']
): Promise<void> {
  const strip = page.getByRole('tablist', { name: 'Runs sub-views' })
  for (const { id, label } of RUNS_TABS) {
    await expect(strip.getByRole('tab', { name: label })).toHaveAttribute(
      'aria-selected',
      id === openId ? 'true' : 'false'
    )
  }
}

/**
 * One value of the run page's facts strip, read by its term.
 *
 * The strip is a real `<dl>` (Started, Duration, Trigger, Attempt): each fact is
 * a `<dt>` term and the `<dd>` beside it. Reading the `<dd>` of the one named term — rather than the page's text —
 * keeps the assertion off the `Data in` JSON further down, where the raw word
 * is a FACT on the wire and correctly verbatim. The term is matched whole, so
 * the French page is read by its French term (« Démarrée »).
 */
function runFact(page: Page, term: string): Locator {
  return page
    .getByTestId('run-facts')
    .locator('[data-slot="description-list-item"]')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd')
}

/**
 * The run's own status, as the badge beside the page heading.
 *
 * The status is not a fact of the strip: the heading names the automation and one badge
 * beside it names how the run ended. The page draws exactly one, so a second badge —
 * two statuses at once — fails the `toHaveText` reads below as a strict-mode violation
 * rather than passing.
 */
function runStatus(page: Page): Locator {
  return page.locator('main h1 ~ [data-slot="badge"]')
}

/** Open a folded section of the run page (`Data in and out`, `Show trigger data`) by its title. */
async function unfold(scope: Locator, title: string): Promise<void> {
  const summary = scope.locator('summary', { hasText: title })
  await expect(summary).toHaveCount(1)
  await summary.click()
}

/** Bring a run-history column that starts hidden back, through View › Hide fields. */
async function showRunColumn(page: Page, column: string): Promise<void> {
  await page
    .getByRole('toolbar', { name: 'Search and filters', exact: true })
    .getByRole('button', { name: 'View', exact: true })
    .click()
  await page
    .getByRole('menu', { name: 'View', exact: true })
    .getByRole('menuitem', { name: 'Hide fields', exact: true })
    .click()
  await page.getByRole('menuitemcheckbox', { name: column, exact: true }).click()
  // Escape closes Hide fields, then View: both are shut before the grid is
  // read, so a menu opened later is the only one open
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: 'Hide fields', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(
    page.getByRole('table', { name: 'Run history' }).getByRole('columnheader', {
      name: column,
      exact: true,
    })
  ).toHaveCount(1)
}

/**
 * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-008 — the run page's trail links
 * only addresses that answer: the history crumb leads to `/_admin/runs`, and
 * the Run crumb — the page the operator is on — stays as text so the trail
 * still says where they are without offering a link to itself.
 */
async function expectRunCrumbUnlinked(page: Page, runId: string): Promise<void> {
  await page.goto(`/_admin/runs/${runId}`)
  const nav = page.getByRole('navigation', { name: /breadcrumb/i })
  await expect(nav).toBeVisible()

  // Control: the history crumb is a link, and it leads somewhere that exists
  const history = nav.getByRole('link', { name: 'Runs', exact: true })
  await expect(history).toHaveAttribute('href', '/_admin/runs')

  // THEN: the Run crumb is there, as text
  await expect(nav.getByText('Run', { exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Run', exact: true })).toHaveCount(0)
  // AND: no crumb links the run's own address, and every crumb link answers
  await expect(nav.locator(`a[href="/_admin/runs/${runId}"]`)).toHaveCount(0)
  expect((await page.request.get('/_admin/runs')).status()).toBe(200)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: global Data-tab Runs page (all-runs feed + automation filter)', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-001: /_admin/runs opens the all-runs feed with the automation + status filters (no picker), reading « No runs » with no column heads until a run exists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares two automations
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the global Data-tab Runs page
      await page.goto('/_admin/runs')

      // THEN: the run-history table mounts immediately (all runs by default — no
      // "pick an automation" gate), and its toolbar carries the automation filter
      // (defaulting to "All") next to the status filter.
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(history).toBeVisible()
      const automationFilter = page.getByRole('combobox', { name: 'Filter by automation' })
      await expect(automationFilter).toBeVisible()
      await expect(automationFilter).toHaveValue('')
      await expect(page.getByRole('combobox', { name: 'Filter by status' })).toBeVisible()

      // AND: with no run yet, the history is one compact empty state — its
      // « No runs » message and no empty row of column heads (a grid set inside
      // the page's other blocks draws no header row while it holds no row)
      await expect(history.getByText('No runs', { exact: true })).toBeVisible()
      await expect(history.getByRole('columnheader')).toHaveCount(0)

      // WHEN: a run is recorded and the admin opens the history again
      await seedOneRun(page)
      await page.goto('/_admin/runs')

      // THEN: the history draws its column heads, among them "Automation", so a
      // global feed is attributable
      await expect(history.getByRole('columnheader', { name: 'Automation' })).toBeVisible()
      await expect(history.getByText('No runs', { exact: true })).toHaveCount(0)

      // AND: the automation filter offers every declared automation as an option
      await expect(
        automationFilter.getByRole('option', { name: named('bump-views-on-update') })
      ).toBeAttached()
      await expect(
        automationFilter.getByRole('option', { name: named('never-run') })
      ).toBeAttached()

      // AND: automation selection is the toolbar filter, not a left-rail picker.
      await expect(page.getByRole('navigation', { name: 'Automations' })).toHaveCount(0)

      // AND: the Runs sidebar row is the active row (URL-derived)
      await expect(
        page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-runs')
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-007: the run history follows its rows — it owns no scroller of its own, and scrolling the page reaches the last run and the pager',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the run-history surface, with more runs than a short
      // console shows at once. The seed and the 600px viewport are the
      // control: with one run nothing is past the fold, and "the last run is
      // reachable" is satisfied for free.
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, FILL_RUN_COUNT)
      await page.setViewportSize({ width: 1440, height: 600 })

      // WHEN: the admin opens it
      await page.goto('/_admin/runs')
      const table = page.getByRole('table', { name: 'Run history' })
      await expect(table).toBeVisible()
      await expect
        .poll(async () => await table.getByRole('row').count(), {
          message: 'the seeded runs never reached the feed',
        })
        .toBeGreaterThan(FILL_RUN_COUNT)

      // THEN: the history is as tall as its rows, and scrolling the page around
      // it brings the last run and the pager whole into view
      await expectGridFlowsInContentColumn(page, {
        grid: table,
        lastRow: table.locator('tbody tr[data-row-id]').last(),
        pager: page.locator('[data-pagination]').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-002: selecting an automation in the filter narrows the feed via ?automationName (over the runs API), and the address keeps the choice across a reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and one triggered run
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')

      // The all-runs feed mounts immediately (no picker gate); the run-history
      // table is present and the URL stays on the global page.
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      await expect(page).toHaveURL('/_admin/runs')

      // WHEN: the admin selects the bump automation in the filter dropdown
      const filteredLoad = page.waitForRequest((req) =>
        req.url().includes('automationName=bump-views-on-update')
      )
      await page
        .getByRole('combobox', { name: 'Filter by automation' })
        .selectOption('bump-views-on-update')

      // THEN: the feed re-queries the runs API scoped to that automation
      // (the filter forwards `?automationName=`, NOT a path change)
      await filteredLoad
      await expect(
        page.getByRole('table', { name: 'Run history' }).getByRole('row')
      ).not.toHaveCount(0)

      // AND: the filter reflects the selection, and the address carries it —
      // still the runs page, never a path of its own, so the view can be shared
      const automation = page.getByRole('combobox', { name: 'Filter by automation' })
      await expect(automation).toHaveValue('bump-views-on-update')
      await expect(page).toHaveURL(
        /\/_admin\/runs\?automation-runs-filter\.automationName=bump-views-on-update$/
      )

      // AND: a reload opens the history still narrowed, its control saying so
      await page.reload()
      await expect(automation).toHaveValue('bump-views-on-update')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-003: an app with no automations has no Runs destination — the page answers 404 and the sidebar offers no Runs row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares a table but no automations
      await startServerWithSchema(noAutomationsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Runs address directly
      const runs = await page.goto('/_admin/runs')

      // THEN: it answers exactly what an undeclared address answers
      expect(runs?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console still serves — its Records row proves the sidebar
      // rendered — and offers no row leading to the absent page
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-records')).toHaveCount(1)
      await expect(page.getByTestId('data-nav-runs')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-004: the Runs page breadcrumb reads Admin Dashboard Automations Runs App / Runs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who opens the global Data-tab Runs page
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Runs page renders
      await page.goto('/_admin/runs')

      // THEN: the breadcrumb anchors the page brand-home → Runs (there is
      // neither an intermediate "Data" crumb nor a per-automation leaf —
      // automation selection is a filter, not a path). The home crumb is the brand
      // label, title-cased from the app name.
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(
        breadcrumb.getByRole('link', { name: 'Admin Dashboard Automations Runs App' })
      ).toHaveAttribute('href', '/_admin')
      await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
      // "Runs" is the current page — rendered as the leaf text (aria-current),
      // NOT a link (WAI-ARIA breadcrumb pattern). It is the LAST crumb.
      //
      // ─── THE WORD IS "RUNS"; THE ROUTE IS `/automations` ───────────
      //
      // The surface says "Runs" end to end — sidebar row, crumb, page heading, document
      // title — because what an operator opens it for is the run history, not the
      // catalogue. The ROUTE keeps its own word: a route is an address other people
      // already hold (a bookmark, a link out of an alert) and `redirects[]` does
      // nothing under the console mount, so renaming it would break those for a word
      // nobody reads. Both halves are asserted here precisely because they disagree,
      // and a spec that derived one from the other would be unable to say so.
      //
      // Asserted through `[aria-current="page"]` rather than `toContainText`:
      // the app name is "Admin Dashboard Automations Runs App", so the ROOT
      // link contains BOTH words and a bare containment check would pass even
      // if the leaf crumb vanished entirely.
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Runs')
      await expect(breadcrumb.getByRole('link', { name: 'Runs', exact: true })).toHaveCount(0)
      // AND: the route's own word is not in the trail. A leaf saying "Automations"
      // beside one saying "Runs" satisfies every assertion above; this is the half that
      // refuses it.
      await expect(breadcrumb.locator('[aria-current="page"]')).not.toHaveText('Automations')
      // AND: the route keeps its own word.
      await expect(page).toHaveURL('/_admin/runs')
      // AND: no per-automation leaf crumb (selection is a filter, not a path)
      await expect(breadcrumb).not.toContainText(named('bump-views-on-update'))
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-005: the Runs route carries a sub-view strip whose halves are History and Automations, and opens on History — the feed, not the catalogue',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Runs route with no `?tab=`
      await page.goto('/_admin/runs')

      // THEN: one strip, named for the subject and addressed BY NAME — a panel
      // body may carry a tab set of its own, which an unscoped `getByRole` would
      // also resolve.
      const subviews = page.getByRole('tablist', { name: 'Runs sub-views' })
      await expect(subviews).toBeVisible()
      await expect(subviews).toHaveCount(1)

      // AND: HISTORY is the default half, and that ordering is the surface's
      // whole argument. The page is called Runs because what an operator opens
      // it for is the run feed; the catalogue that produced those runs is the
      // second question. A default opening on the catalogue would put the answer
      // back behind its index.
      await expectRunsSubview(page, 'history')
      await expect(page.locator('[data-component-type="data-table"]').first()).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-006: ?tab=automations opens the Runs route on its catalogue half, and the route is served under the /_admin mount',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin follows a link naming the catalogue half
      const response = await page.goto('/_admin/runs?tab=automations')

      // THEN: the route answers and the strip follows the URL rather than its own
      // default. Asserted on BOTH triggers by the helper, so a strip that ignored
      // `?tab=` and opened on History cannot pass.
      expect(response?.status()).toBe(200)
      await expectRunsSubview(page, 'automations')

      // AND: the catalogue is the body on show — the declared automations, by
      // name, which is what distinguishes this half from the run feed.
      await expect(
        page.getByRole('cell', { name: readable('bump-views-on-update'), exact: true })
      ).toBeVisible()

      // AND: the surface is the MOUNTED one. `/automations` unprefixed belongs to
      // the host app, so a console page answering there would shadow a route the
      // operator owns.
      await expect(page).toHaveURL('/_admin/runs?tab=automations')
      expect((await page.request.get('/automations')).status()).toBe(404)

      // AND: the console links it renders stay mount-relative — an href that lost
      // the prefix leaves the console on click, which is a silent exit to the
      // host app rather than a 404 the operator can read.
      const hrefs = await page
        .locator('[data-testid="admin-sidebar"] a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
        []
      )
    }
  )

  // -- US-ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE — the Runs directory is a config
  // `table` bound by `dataSource.system` to `GET /api/admin/automations/runs`.
  //
  // What an operator reads there: heading "Runs" + intro, the "Run history" table with
  // columns Automation · Status · Started · Duration (+ an action column to open the
  // detail), the status pill, the two filters (automation + status →
  // ?automationName=&status=), the "No runs" empty state, and column sort.
  //
  // The runs endpoint answers `?page=` by offset and reports the `total` of the
  // matching runs, so the page-number pager counts what it pages (see `-DATATABLE-005`
  // and `automations-runs-reading.spec.ts`). --
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-001: the Runs directory is a config table bound via dataSource.system to GET /api/admin/automations/runs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the global Data-tab Runs page
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // WHEN: the admin opens the Runs directory
      // THEN: its rows and its count are the runs read endpoint's (the table's
      // system source), NOT a per-table records endpoint's.
      await expectHistoryFromItsEndpoint(page)

      // AND: the directory is the standard table component (config-driven),
      // recognisable by its `data-component-type="data-table"` host, and it draws the
      // run-history table and its columns. Addressed by the runs grid's own id, not
      // positionally: the page renders TWO data-tables and the automations CATALOG is
      // the first, so `.first()` would assert against the wrong grid entirely.
      await expect(
        page.locator('#automation-runs-grid[data-component-type="data-table"]')
      ).toBeVisible()
      const runHistory = page.getByRole('table', { name: 'Run history' })
      await expect(runHistory).toBeVisible()
      // Scoped to the run-history table — the automations catalog above it is
      // also a table with an "Automation" columnheader, so unscoped
      // matches resolve to two elements under strict mode.
      await expect(runHistory.getByRole('columnheader', { name: 'Automation' })).toBeVisible()
      await expect(runHistory.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(runHistory.getByRole('columnheader', { name: 'Started' })).toBeVisible()
      await expect(runHistory.getByRole('columnheader', { name: 'Duration' })).toBeVisible()
      // No `admin-automation-runs` island host: the list is a config table.
      await expect(page.locator('[data-island="admin-automation-runs"]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-002: the page heading and the section heading are preserved above the converted directory',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Runs page
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/_admin/runs')

      // THEN: the page chrome is drawn around the table.
      //
      // ─── THE TWO HEADINGS ARE ASSERTED DIFFERENTLY, AND THAT IS THE POINT ─
      //
      // The PAGE heading (`h1`, "Runs") is `sr-only`: the console draws one header row,
      // the chrome bar, whose last crumb says "Runs". `sr-only` is a 1px CLIP, not
      // `display: none`, so `toBeVisible()` returns TRUE for it and would assert
      // nothing about what a reader sees. It is read by TEXT.
      //
      // There is no SECTION heading (`h3`, "Run history"), and its absence is asserted
      // rather than merely unmentioned. The feed sits in its own tab, whose trigger
      // already says "History" directly above it, so a heading would repeat the caption
      // one line down. The TABLE's accessible name is what addresses the feed for a
      // screen-reader user and for every locator in this file.
      //
      // Do not add a visibility check on the `h1`. The visible page identity is the
      // breadcrumb leaf, asserted by `-PAGE-004`.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Runs')
      await expect(page.getByRole('heading', { level: 1 })).toBeAttached()
      await expect(page.getByRole('heading', { name: 'Run history', exact: true })).toHaveCount(0)
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-003: Status renders as a status pill via the table column cellStyle (success/failed/partial → Success/Failed/Partial)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, a completed run AND a failed one feeding the endpoint, because
      // this test names both branches of the mapping in its own title.
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await seedFailedRun(page)

      // WHEN: the directory renders the run row
      await page.goto('/_admin/runs')
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()

      // THEN: the Status cell renders the localized status pill (success → Success)
      // styled by the table column's conditional cellStyle: success/failed/partial →
      // Success/Failed/Partial.
      const statusCell = page
        .getByRole('table', { name: 'Run history' })
        .getByRole('cell')
        .filter({ hasText: /Success|Failed|Partial/ })
        .first()
      await expect(statusCell).toBeVisible()

      // AND: the Failed badge is PAINTED, and painted differently from a
      // Success one. A failure is the one status on this feed that has to read
      // at a glance, so the branch that paints it is rendered here. The badge is the
      // element the cell renders inside itself — the `<td>` stays unpainted, so reading
      // the cell's own background would assert nothing — and its kind is carried by the
      // leading dot the badge draws before the word. So the Failed badge is compared
      // against the Success badge in another row of the same table: same shape, one
      // status each, and the dots must differ.
      //
      // Every half is read back as painted colour or drawn geometry rather than
      // as class names, because a class naming a colour role the theme does not
      // declare stays in the class attribute and emits no rule at all: the badge
      // then paints like any other while every markup-level check still passes.
      //
      // The dot is a `::before` pseudo-element, which no locator can address, so
      // its colour is the one read here that stays a computed-style read of the
      // pseudo-element (the token-contract helper reads elements only).
      const runHistory = page.getByRole('table', { name: 'Run history' })
      const failedStatusCell = runHistory
        .getByRole('row')
        .filter({ hasText: named(FAILING_AUTOMATION) })
        .first()
        .getByRole('cell', { name: 'Failed', exact: true })
      const successStatusCell = runHistory
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
        .getByRole('cell', { name: 'Success', exact: true })
      await expect(failedStatusCell).toBeVisible()
      await expect(successStatusCell).toBeVisible()
      const [failedDot, successDot] = await Promise.all(
        [failedStatusCell, successStatusCell].map((cell) =>
          cell
            .locator(':scope > span')
            .evaluate((badge) => getComputedStyle(badge, '::before').backgroundColor)
        )
      )
      const unpainted = ['rgba(0, 0, 0, 0)', 'transparent', '']
      // The Failed badge carries a coloured dot, and not the Success one's.
      expect(unpainted).not.toContain(failedDot)
      expect(unpainted).not.toContain(successDot)
      expect(failedDot).not.toBe(successDot)
      // And the badge is a visible chip: shadcn's outline Badge, drawn on all
      // four sides in the border role.
      const failedBadge = failedStatusCell.locator(':scope > span')
      const framedSides = await failedBadge.evaluate((badge) => {
        const box = badge as HTMLElement
        return [
          box.clientTop,
          box.clientLeft,
          box.offsetHeight - box.clientHeight - box.clientTop,
          box.offsetWidth - box.clientWidth - box.clientLeft,
        ].filter((width) => width > 0).length
      })
      expect(framedSides, 'the Failed badge draws no outline').toBe(4)
      await expectTokenBound(failedBadge, 'border-top-color', BADGE_BORDER_TOKENS)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-004: the two filters forward to the system endpoint as ?automationName and ?status',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a triggered run
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()

      // WHEN: the admin picks an automation in the filter
      const byAutomation = page.waitForRequest((req) =>
        req.url().includes('automationName=bump-views-on-update')
      )
      await page
        .getByRole('combobox', { name: 'Filter by automation' })
        .selectOption('bump-views-on-update')
      // THEN: the table re-queries the system endpoint scoped by automationName
      await byAutomation

      // WHEN: the admin then narrows by status
      const byStatus = page.waitForRequest(
        (req) => req.url().includes('/api/admin/automations/runs') && req.url().includes('status=')
      )
      await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('Failed')
      // THEN: the table forwards the status filter as ?status= to the endpoint
      await byStatus
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-005: the converted directory gains column sort, and counts every matching run instead of stating a read window',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Runs page with a run in the feed
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')
      const table = page.getByRole('table', { name: 'Run history' })
      await expect(table).toBeVisible()
      // Positive control for the absence assertion at the end of this test: the
      // grid holds a real row. A grid that failed to render would satisfy a
      // "no pager" negative vacuously, so the row has to be proven first.
      await expect(
        table.getByRole('row').filter({ hasText: named('bump-views-on-update') })
      ).toHaveCount(1)

      // WHEN/THEN: the "Started" column is sortable: clicking the header re-queries the
      // system endpoint. This doubles as the HYDRATION control: `data-table-view`
      // renders the pager on `showGrid && paginationConfig`, so once the grid is shown
      // AND interactive, the config block is the only remaining gate — which is what
      // makes the final negative single-gated rather than provable by accident.
      const sortRequest = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await table.getByRole('columnheader', { name: 'Started' }).click()
      await sortRequest

      // AND: the bottom bar counts what the endpoint reports. It answers
      // `?page=` by offset and reports the `total` of the matching runs, so the count
      // is of the runs that match and never of the page it holds. One run fits one
      // page: the bar counts it in the endpoint's own noun, in the singular, and draws
      // no page navigation (a grid of several pages is
      // `automations-runs-reading.spec.ts`)
      const pager = page.locator('[data-slot="data-table-pagination"]')
      await expect(pager).toContainText(/(^|\D)1 run(?!s)/)
      await expect(pager).not.toContainText(/Page \d+ of/)
      await expect(
        page.getByRole('button', { name: /(First|Previous|Next|Last) page/ })
      ).toHaveCount(0)

      // AND: no read-window note is drawn, and no load-more control
      await expect(page.getByText(/25 most recent/)).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-006: an app with runs-but-then-no-matches shows the table empty state "No runs"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares an automation that has never run
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin filters to the automation with no runs
      await page.goto('/_admin/runs')
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      await page.getByRole('combobox', { name: 'Filter by automation' }).selectOption('never-run')

      // THEN: the table renders its configured empty state (the calm "No runs" copy),
      // NOT an error.
      await expect(page.getByText(/No runs/)).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-007: the converted directory offers NO record-write affordances (read-only system source)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Runs page
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // WHEN: the Runs directory renders its system-source table
      await page.goto('/_admin/runs')
      const runsTable = page.getByRole('table', { name: 'Run history' })
      await expect(runsTable).toBeVisible()
      // The seeded run's row is drawn, so the grid has mounted before the negatives
      await expect(runsTable.locator('td[data-field]').first()).toBeVisible()

      // THEN: because the runs directory binds to a SYSTEM source (a read endpoint,
      // not a DB table), the table exposes none of its write affordances —
      // runs are observed, never created/edited/deleted here.
      await expect(runsTable.locator('tr[data-add-row]')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /Importer|Import CSV|Import a file/i })
      ).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Supprimer la sélection/i })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-008: opening a run from the action column navigates to that run’s own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a triggered run in the directory
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')
      const table = page.getByRole('table', { name: 'Run history' })
      await expect(table).toBeVisible()

      // WHEN: the admin opens a run via the row's action (the table action column)
      await clickRowAction(
        table
          .getByRole('row')
          .filter({ hasText: named('bump-views-on-update') })
          .first(),
        'View run'
      )

      // THEN: the action NAVIGATES to the run's own page — the run view is a page, so
      // no overlay opens over the grid on the way. The page reads the run on the
      // server, which is why no browser request to `…/runs/:runId` is awaited here.
      await expect(page).toHaveURL(RUN_PAGE_URL)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-009: how far a run got reads as one Steps cell — "1 of 1" — once the Steps column is shown, with no separate Steps run column beside it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and one run of the one-step `bump-views-on-update`,
      // which ran its single step
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // WHEN: the operator opens the run history
      await page.goto('/_admin/runs')
      const runHistory = page.getByRole('table', { name: 'Run history' })
      await expect(runHistory).toBeVisible()

      // AND: brings back the Steps column, which starts hidden
      // (`-READING-016`)
      await showRunColumn(page, 'Steps')

      // THEN: one "Steps" column says how far the run got, with no "Steps run" header
      // beside it
      await expect(
        runHistory.getByRole('columnheader', { name: 'Steps', exact: true })
      ).toHaveCount(1)
      await expect(
        runHistory.getByRole('columnheader', { name: 'Steps run', exact: true })
      ).toHaveCount(0)

      // AND: the run's row reads "1 of 1" in that one cell, as the server wrote it
      const runRow = runHistory
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      await expect(runRow.getByRole('cell', { name: '1 of 1', exact: true })).toHaveCount(1)
    }
  )

  // A run is reached without scrolling the grid sideways to its row menu. A row is the
  // run: pressing it anywhere but its menu opens it.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-010: clicking a run row anywhere but its menu opens that run’s own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a triggered run in the run history, on a 1440 px screen
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/_admin/runs')
      const table = page.getByRole('table', { name: 'Run history' })
      const runRow = table
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      await expect(runRow).toBeVisible()

      // WHEN: the admin clicks the row on its automation name — plain text, not
      // the row menu
      await runRow.getByText(named('bump-views-on-update')).click()

      // THEN: the run's own page opens, on that run, with no overlay on the way
      await expect(page).toHaveURL(RUN_PAGE_URL)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-012: on a phone the run history is a list of runs, each naming its automation and status and opening the run when tapped, and stays a table on a desk',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and a finished run in the history, read at 390 px
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')

      // THEN: the runs are a list of items, not a table scrolled sideways
      const grid = page.locator('#automation-runs-grid')
      const runItems = phoneItems(grid)
      await expect(runItems.first()).toBeVisible()
      await expect(page.getByRole('table', { name: 'Run history' })).toBeHidden()
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(sideways, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)
      const gridSideways = await grid.evaluate((node) => node.scrollWidth - node.clientWidth)
      expect(gridSideways, 'the run history scrolls sideways at 390 px').toBeLessThanOrEqual(0)

      // AND: each item names the run's automation and its status
      const run = runItems.filter({ hasText: named('bump-views-on-update') }).first()
      await expect(titleOf(run)).toHaveText(named('bump-views-on-update'))
      await expect(run).toContainText('Success')

      // WHEN: the admin taps that item
      await run.click()

      // THEN: the run's own page opens, as clicking its row does on a desk
      await expect(page).toHaveURL(RUN_PAGE_URL)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // WHEN: the same history is read on a 1440 px desk
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/_admin/runs')

      // THEN: it is the table, and no phone item is shown
      const table = page.getByRole('table', { name: 'Run history' })
      await expect(table).toBeVisible()
      await expect(table.getByRole('columnheader', { name: 'Automation' })).toBeVisible()
      await expect(table.getByRole('columnheader', { name: 'Status' })).toBeVisible()
      await expect(phoneItems(grid).first()).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-008: a French-language account sees the automations page in French: tabs, column headers, state values and the Pause/Resume actions',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the console mounted on a host declaring English and French, and
      // an admin whose saved language is French
      await startServerWithSchema(bilingualRunsApp, { adminBootstrap: ADMIN })

      // WHEN: that admin opens the catalogue half of the automations page
      // THEN: its tabs, column headers, state values and Pause/Resume actions
      // are French — and none of them is left in English
      await expectAutomationsPageInFrench(page, signIn)
    }
  )

  // Pausing is reversible, so its confirm does not paint the destructive button. The
  // platform rule is APP-PAGES-DATATABLE-ROWMENU-010; this pins the console's Pause to
  // it.
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-009: pausing an automation is confirmed with the default button, not the destructive one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the catalogue half, beside an active automation
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/runs?tab=automations')
      const active = page
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      await expect(active).toBeVisible()

      // WHEN: the admin chooses Pause from the row's menu
      await clickRowAction(active, 'Pause')
      const confirm = page.getByRole('alertdialog', { name: 'Pause this automation?' })
      await expect(confirm).toBeVisible()

      // THEN: the confirm button is the default one — the primary fill — and
      // carries no destructive colour: a pause is undone by Resume
      const pause = confirm.getByRole('button', { name: 'Pause', exact: true })
      await expectTokenBound(pause, 'background-color', PRIMARY_TOKENS)
      await expectTokenNotBound(pause, 'color', DESTRUCTIVE_TOKENS)

      // AND: Cancel pauses nothing
      await confirm.getByRole('button', { name: 'Cancel' }).click()
      await expect(confirm).toBeHidden()
      await expect(active).not.toContainText('Paused')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-002: retrying a run is confirmed with the default button, not the destructive one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the page of one failed run — Retry is offered on a
      // run that failed, never on one that succeeded
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedFailedRun(page)
      await openFailedRunPage(page)

      // WHEN: the admin presses Retry
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Confirm retry' })
      await expect(confirm).toBeVisible()

      // THEN: the confirm button is the default one: a retry starts a new run
      // and leaves this one as it was, so nothing is lost by confirming
      const retry = confirm.getByRole('button', { name: 'Retry', exact: true })
      await expectTokenBound(retry, 'background-color', PRIMARY_TOKENS)
      await expectTokenNotBound(retry, 'color', DESTRUCTIVE_TOKENS)
    }
  )

  // -- REGRESSION (@regression) — ONE optimized workflow over the system-source Runs
  // directory. It also carries the breadcrumb check and BOTH empty states
  // (filter-to-no-match + whole-page no-automations). FUNCTIONAL only — no snapshot
  // assertion of any kind: baselines live in the surface's gated baselines file (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md). --
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-REGRESSION: the converted directory is a system-source table — columns + filters + status pill + sort + stated read window (no pager) + read-only + detail pane + breadcrumb + both empty states',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      test.setTimeout(170_000)

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-001 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-001: the Runs directory is a config table over the runs endpoint (bespoke island gone, columns + automation/status filters preserved, no picker rail)', async () => {
        await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedOneRun(page)
        await expectHistoryFromItsEndpoint(page)
        // Addressed by the runs grid's own id — the page renders TWO data-tables (the
        // automations catalog and this run history), so a bare attribute match resolves
        // to two elements under strict mode.
        await expect(
          page.locator('#automation-runs-grid[data-component-type="data-table"]')
        ).toBeVisible()
        await expect(page.locator('[data-island="admin-automation-runs"]')).toHaveCount(0)
        const table = page.getByRole('table', { name: 'Run history' })
        await expect(table).toBeVisible()
        // Scoped to the run-history table: the automations catalog above it is
        // also a table and also has an "Automation" columnheader, so an
        // unscoped `page.getByRole('columnheader', …)` resolves to two elements
        // and fails Playwright strict mode.
        for (const col of ['Automation', 'Trigger', 'Status', 'Started', 'Duration']) {
          await expect(table.getByRole('columnheader', { name: col })).toBeVisible()
        }
        // Filters render (automation defaults to "All" + status) with no left-rail
        // picker / pick-an-automation prompt.
        const automationFilter = page.getByRole('combobox', { name: 'Filter by automation' })
        await expect(automationFilter).toBeVisible()
        await expect(automationFilter).toHaveValue('')
        await expect(page.getByRole('combobox', { name: 'Filter by status' })).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Automations' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-009: how far the run got reads as one Steps cell, "1 of 1", once the Steps column is shown', async () => {
        const table = page.getByRole('table', { name: 'Run history' })
        await showRunColumn(page, 'Steps')
        await expect(
          table.getByRole('columnheader', { name: 'Steps run', exact: true })
        ).toHaveCount(0)
        const runRow = table
          .getByRole('row')
          .filter({ hasText: named('bump-views-on-update') })
          .first()
        await expect(runRow.getByRole('cell', { name: '1 of 1', exact: true })).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-004: the breadcrumb reads Admin Dashboard Automations Runs App / Runs (no per-automation leaf)', async () => {
        const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
        // "Runs" is the current-page leaf (text, not a link); selection is a
        // filter, so no per-automation crumb is appended. Asserted via
        // `[aria-current="page"]` because the app name contains BOTH words —
        // see the sibling PAGE-004 spec above. The ROUTE is `/_admin/runs`.
        await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Runs')
        await expect(breadcrumb.getByRole('link', { name: 'Runs', exact: true })).toHaveCount(0)
        await expect(breadcrumb.locator('[aria-current="page"]')).not.toHaveText('Automations')
        await expect(page).toHaveURL('/_admin/runs')
        await expect(breadcrumb).not.toContainText(named('bump-views-on-update'))
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-002: the page heading and the section heading are preserved above the directory', async () => {
        // The page `h1` is `sr-only` (a 1px clip, not `display: none`), so it is
        // read by TEXT — `toBeVisible()` would pass on it and assert nothing.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Runs')
        // The run history has no `h3` of its own: the History tab's caption names it
        // one line above. The TABLE has its accessible name, which is what addresses
        // the feed.
        await expect(page.getByRole('heading', { name: 'Run history', exact: true })).toHaveCount(0)
        await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-005 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-006: the route opens on History under the /_admin mount, and ?tab=automations crosses to the catalogue', async () => {
        await expectRunsSubview(page, 'history')

        const crossed = await page.goto('/_admin/runs?tab=automations')
        expect(crossed?.status()).toBe(200)
        await expectRunsSubview(page, 'automations')
        await expect(
          page.getByRole('cell', { name: readable('bump-views-on-update'), exact: true })
        ).toBeVisible()

        // Back to the feed the rest of this workflow reads.
        await page.goto('/_admin/runs')
        await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-003: Status renders as a status pill via the column cellStyle', async () => {
        await expect(
          page
            .getByRole('table', { name: 'Run history' })
            .getByRole('cell')
            .filter({ hasText: /Success|Failed|Partial/ })
            .first()
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-004 + ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-002: the automation + status filters forward to the endpoint as ?automationName / ?status (selecting an automation narrows the feed)', async () => {
        const byAutomation = page.waitForRequest((req) =>
          req.url().includes('automationName=bump-views-on-update')
        )
        await page
          .getByRole('combobox', { name: 'Filter by automation' })
          .selectOption('bump-views-on-update')
        await byAutomation
        await expect(page).toHaveURL(
          /[?&]automation-runs-filter\.automationName=bump-views-on-update/
        )
        const byStatus = page.waitForRequest(
          (req) =>
            req.url().includes('/api/admin/automations/runs') && req.url().includes('status=')
        )
        await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('Failed')
        await byStatus
        // The seeded run is `completed` (Success), so the `Failed` filter empties
        // the feed — reset the status filter back to its resting "All statuses"
        // choice (the empty value) so the later steps (sort / detail-open) operate
        // on the populated grid again. (This step only proves the filter FORWARDS
        // as `?status=`, which it has.)
        await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('')
        await expect(
          page
            .getByRole('table', { name: 'Run history' })
            .getByRole('row')
            .filter({ hasText: named('bump-views-on-update') })
        ).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-005: the directory gains column sort and counts every matching run', async () => {
        // The preceding step left the grid populated with the seeded run, which
        // is this step's positive control: the "no pager" negative below is only
        // meaningful over a grid that rendered and hydrated.
        const sortRequest = page.waitForRequest((req) =>
          req.url().includes('/api/admin/automations/runs')
        )
        await page
          .getByRole('table', { name: 'Run history' })
          .getByRole('columnheader', { name: 'Started' })
          .click()
        await sortRequest
        // The bar counts every matching run: the endpoint answers `?page=` and
        // reports its `total`. One run fits one page, so it is counted in the
        // endpoint's noun and no page navigation is drawn.
        const pager = page.locator('[data-slot="data-table-pagination"]')
        await expect(pager).toContainText(/(^|\D)1 run(?!s)/)
        await expect(pager).not.toContainText(/Page \d+ of/)
        await expect(page.getByText(/25 most recent/)).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-007: the converted directory is read-only (no write affordances)', async () => {
        await expect(
          page.getByRole('table', { name: 'Run history' }).locator('tr[data-add-row]')
        ).toHaveCount(0)
        await expect(
          page.getByRole('button', { name: /Importer|Import CSV|Import a file/i })
        ).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-008: opening a run from the action column navigates to that run’s own page', async () => {
        await clickRowAction(
          page
            .getByRole('table', { name: 'Run history' })
            .getByRole('row')
            .filter({ hasText: named('bump-views-on-update') })
            .first(),
          'View run'
        )
        await expect(page).toHaveURL(RUN_PAGE_URL)
        await expect(page.getByRole('dialog')).toHaveCount(0)

        // And come back before the walk goes on: the next step filters the grid,
        // which lives on the history page, not on the run's.
        await page.goto('/_admin/runs')
        await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-010: clicking a run row anywhere but its menu opens that run’s own page, at 1440 px', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1440, height: 900 })
        const runRow = page
          .getByRole('table', { name: 'Run history' })
          .getByRole('row')
          .filter({ hasText: named('bump-views-on-update') })
          .first()
        await expect(runRow).toBeVisible()
        await runRow.getByText(named('bump-views-on-update')).click()
        await expect(page).toHaveURL(RUN_PAGE_URL)
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('heading', { level: 1 })).toContainText(
          named('bump-views-on-update')
        )

        // Back to the history, at the walk's own size, for the filter step next.
        if (viewport !== null) await page.setViewportSize(viewport)
        await page.goto('/_admin/runs')
        await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-012: on a phone the run history is a list of runs, each naming its automation and status and opening the run when tapped, and stays a table on a desk', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/_admin/runs')
        const grid = page.locator('#automation-runs-grid')
        const runItems = phoneItems(grid)
        await expect(runItems.first()).toBeVisible()
        await expect(page.getByRole('table', { name: 'Run history' })).toBeHidden()
        const sideways = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(sideways, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)
        const gridSideways = await grid.evaluate((node) => node.scrollWidth - node.clientWidth)
        expect(gridSideways, 'the run history scrolls sideways at 390 px').toBeLessThanOrEqual(0)

        const run = runItems.filter({ hasText: named('bump-views-on-update') }).first()
        await expect(titleOf(run)).toHaveText(named('bump-views-on-update'))
        await expect(run).toContainText('Success')
        await run.click()
        await expect(page).toHaveURL(RUN_PAGE_URL)
        await expect(page.getByRole('heading', { level: 1 })).toContainText(
          named('bump-views-on-update')
        )

        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/_admin/runs')
        const table = page.getByRole('table', { name: 'Run history' })
        await expect(table).toBeVisible()
        await expect(table.getByRole('columnheader', { name: 'Automation' })).toBeVisible()
        await expect(table.getByRole('columnheader', { name: 'Status' })).toBeVisible()
        await expect(phoneItems(grid).first()).toBeHidden()

        // Back to the history, at the walk's own size, for the filter step next.
        if (viewport !== null) await page.setViewportSize(viewport)
        await page.goto('/_admin/runs')
        await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-006: filtering to an automation with no runs shows the calm "No runs" empty state', async () => {
        await page.getByRole('combobox', { name: 'Filter by automation' }).selectOption('never-run')
        await expect(page.getByText(/No runs/)).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-007: the run history follows its rows, and the page scrolls to its last run and pager', async () => {
        // Top the feed up and shorten the console, so there is a fold.
        await seedRuns(page, FILL_RUN_COUNT - 1)
        await page.setViewportSize({ width: 1440, height: 600 })
        await page.goto('/_admin/runs')
        const history = page.getByRole('table', { name: 'Run history' })
        await expect(history).toBeVisible()
        await expect(history.locator('tbody tr[data-row-id]')).not.toHaveCount(1)
        await expectGridFlowsInContentColumn(page, {
          grid: history,
          lastRow: history.locator('tbody tr[data-row-id]').last(),
          pager: page.locator('[data-pagination]').first(),
        })

        // Hand the next step the console it expects.
        await page.setViewportSize({ width: 1280, height: 900 })
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-009: pausing is confirmed with the default button', async () => {
        await page.goto('/_admin/runs?tab=automations')
        const active = page
          .getByRole('row')
          .filter({ hasText: named('bump-views-on-update') })
          .first()
        await expect(active).toBeVisible()
        await clickRowAction(active, 'Pause')
        const confirm = page.getByRole('alertdialog', { name: 'Pause this automation?' })
        const pause = confirm.getByRole('button', { name: 'Pause', exact: true })
        await expectTokenBound(pause, 'background-color', PRIMARY_TOKENS)
        await expectTokenNotBound(pause, 'color', DESTRUCTIVE_TOKENS)
        await confirm.getByRole('button', { name: 'Cancel' }).click()
        await expect(confirm).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-003: an app with NO automations has no Runs destination (re-boots on noAutomationsApp)', async () => {
        await startServerWithSchema(noAutomationsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await page.goto('/_admin/runs'))?.status()).toBe(404)
        expect((await page.goto('/_admin/users'))?.status()).toBe(200)
        await expect(page.getByTestId('data-nav-runs')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-008: a French-language account sees the automations page in French (re-boots on bilingualRunsApp)', async () => {
        await startServerWithSchema(bilingualRunsApp, { adminBootstrap: ADMIN })
        await expectAutomationsPageInFrench(page, signIn)
      })

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-REGRESSION: an admin retries a failed run via a confirm-gated config fetch action POSTing the run-retry endpoint — Setup: boot app + sign in admin + seed a succeeded and a failed run', async () => {
          await startServerWithSchema(runsApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await seedOneRun(page)
          await seedFailedRun(page)
          await page.goto('/_admin/runs')
          await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-001: Retry on the run page via a confirm-gated config action POSTing /api/admin/automations/runs/:runId/retry', async () => {
          // Control: the succeeded run's page offers no Retry
          await clickRowAction(
            page
              .getByRole('table', { name: 'Run history' })
              .getByRole('row')
              .filter({ hasText: named('bump-views-on-update') })
              .first(),
            'View run'
          )
          await expect(page.getByRole('heading', { level: 1 })).toContainText(
            named('bump-views-on-update')
          )
          await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
          const runId = await openFailedRunPage(page)
          await page.getByRole('button', { name: 'Retry', exact: true }).click()
          const confirm = page.getByRole('alertdialog', { name: 'Confirm retry' })
          await expect(confirm).toBeVisible()
          const retryReq = page.waitForRequest(
            (req) =>
              /\/api\/admin\/automations\/runs\/[^/?]+\/retry/.test(req.url()) &&
              req.method() === 'POST'
          )
          await confirm.getByRole('button', { name: 'Retry' }).click()
          const retry = await retryReq
          expect(new URL(retry.url()).pathname).toBe(`/api/admin/automations/runs/${runId}/retry`)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-002: retrying is confirmed with the default button', async () => {
          await page.getByRole('button', { name: 'Retry', exact: true }).click()
          const confirm = page.getByRole('alertdialog', { name: 'Confirm retry' })
          const retry = confirm.getByRole('button', { name: 'Retry', exact: true })
          await expectTokenBound(retry, 'background-color', PRIMARY_TOKENS)
          await expectTokenNotBound(retry, 'color', DESTRUCTIVE_TOKENS)
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-REGRESSION: an admin filters the converted runs grid through the config shared-filter binding (forward both params, clear one drops it) with no bespoke filter island — ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-001: the bespoke filter island is gone and both params forward via the config binding', async () => {
          await startServerWithSchema(runsApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await seedOneRun(page)
          await seedFailedRun(page)
          await page.goto('/_admin/runs')
          await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
          await expect(page.locator('[data-island="admin-automation-runs-filters"]')).toHaveCount(0)
          const byAutomation = page.waitForRequest((req) =>
            req.url().includes('automationName=bump-views-on-update')
          )
          await page
            .getByRole('combobox', { name: 'Filter by automation' })
            .selectOption('bump-views-on-update')
          await byAutomation
          const byStatus = page.waitForRequest(
            (req) =>
              req.url().includes('/api/admin/automations/runs') && req.url().includes('status=')
          )
          await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('Failed')
          await byStatus
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-002: clearing the automation filter widens the grid back, and any re-read drops that param', async () => {
          const runHistory = page.getByRole('table', { name: 'Run history' })
          const failedRow = runHistory
            .getByRole('row')
            .filter({ hasText: named(FAILING_AUTOMATION) })
          await expect(failedRow).toHaveCount(0)
          const reads = recordRunsReads(page)
          const automation = page.getByRole('combobox', { name: 'Filter by automation' })
          await automation.selectOption('')
          await expect(automation).toHaveValue('')
          await expect(failedRow.first()).toBeVisible()
          expect(reads.filter((url) => url.includes('automationName='))).toEqual([])
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { stockRunId, main } =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION: an operator opens a run onto its page and reads what it was given, what each step did and logged', async () => {
            await startServerWithSchema(runPageApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedOneRun(page)
            const stockRunId = await seedStockCheckRun(page)
            const main = page.locator('main')
            return { stockRunId, main }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-006: View run navigates to the run’s own page, and an unknown run is a 404', async () => {
          await openBumpRunFromGrid(page)
          await expect(page.getByRole('dialog')).toHaveCount(0)
          await expect(page.getByRole('heading', { level: 1 })).toContainText(
            named('bump-views-on-update')
          )
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-001: the fields are titled in the operator’s words', async () => {
          await expect(main).toContainText('Trigger')
          await expect(main).not.toContainText('triggerType')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-013: started and finished read as a date and time, never an ISO instant', async () => {
          await expect(runFact(page, 'Started')).not.toHaveText('')
          await expect(page.getByTestId('run-facts')).not.toContainText(
            /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
          )
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-002: it reads its steps, then ends on what the run was given, folded', async () => {
          const chapters = await main
            .locator('section[aria-label="Steps"], section[aria-label="Trigger"]')
            .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
          expect(chapters).toEqual(['Steps', 'Trigger'])
          const trigger = page.getByTestId('run-trigger')
          await expect(trigger.getByText('Trigger data', { exact: true })).toBeHidden()
          await unfold(trigger, 'Show trigger data')
          await expect(trigger.getByText('Trigger data', { exact: true })).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-003: and what each step was handed, as JSON', async () => {
          const station = page.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
          await unfold(station, 'Data in and out')
          await expect(station).toContainText('"noted": "yes"')
          await expect(main).not.toContainText('[object Object]')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-004: one addressable station per step, none of them a control', async () => {
          const rail = page.getByRole('region', { name: 'Steps', exact: true })
          await expect(
            rail.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
          ).toHaveCount(1)
          await expect(rail.getByRole('button', { name: named('noteUpdate') })).toHaveCount(0)
          await expect(rail.getByRole('link', { name: named('noteUpdate') })).toHaveCount(0)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-005: the page speaks the grid’s status vocabulary, for the run and each step', async () => {
          await expect(runStatus(page)).toHaveText('Success')
          const station = page.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
          await expect(station).toContainText('Success')
          await expect(station).not.toContainText('completed')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-001: the page’s Back to Runs link and the breadcrumb’s Runs crumb return to the history', async () => {
          await expect(
            page.locator('main').getByRole('link', { name: 'Back to Runs', exact: true })
          ).toHaveAttribute('href', /\/_admin\/runs$/)
          await page
            .getByRole('navigation', { name: 'Breadcrumb' })
            .getByRole('link', { name: 'Runs', exact: true })
            .click()
          await expect(page).toHaveURL('/_admin/runs')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-007: each step lists what it logged by level, and a silent step says so', async () => {
          await page.goto(`/_admin/runs/${stockRunId}`)
          const checkStock = page.getByTestId('run-step').filter({ hasText: named('checkStock') })
          await expect(checkStock.getByTestId('run-log')).toHaveCount(3)
          await expect(page.locator('[data-log-level="error"]')).toHaveCount(1)
          await expect(checkStock).toContainText('"units": 3')
          const recordCheck = page.getByTestId('run-step').filter({ hasText: named('recordCheck') })
          await expect(recordCheck.getByText('This step logged nothing.')).toBeVisible()
          await expect(stepHeader(recordCheck).locator('dd')).toHaveText(ELAPSED_TIME)
          await expect(recordCheck.locator('details')).toHaveCount(1)
          await expect(recordCheck.locator('details')).not.toHaveAttribute('open', /.*/)
          await expect(main).toContainText('Defined in your app config as stock-check.')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-008: the Run crumb is text, never a link to an address that 404s', async () => {
          await expectRunCrumbUnlinked(page, stockRunId)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-008: and its links answer — the record its run touched, and the other runs of its automation, which open the history narrowed to it', async () => {
          await openBumpRunFromGrid(page)
          const record = page.getByTestId('run-link-record')
          await expect(record).toHaveAttribute('href', /^\/_admin\/records\/articles\?record=/)
          await page.getByTestId('run-link-other-runs').click()
          await expect(page).toHaveURL(
            /\/_admin\/runs\?automation-runs-filter\.automationName=bump-views-on-update$/
          )
          await expect(page.getByRole('combobox', { name: 'Filter by automation' })).toHaveValue(
            'bump-views-on-update'
          )
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-006: an unknown run is the page’s own 404', async () => {
          const unknown = await page.goto('/_admin/runs/no-such-run')
          expect(unknown?.status()).toBe(404)
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { waiting, rejected } =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-3: a paused and a rejected run read their status in words wherever the console shows them', async () => {
            await startServerWithSchema(approvalRunsApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const waiting = await startRefund(page, 120)
            const rejected = await startRefund(page, 480)
            await page.request.post(
              `/api/automations/runs/${rejected.runId}/approvals/${rejected.approvalId}/reject`
            )
            return { waiting, rejected }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-009: the history and each run page name both statuses in words', async () => {
          await page.goto('/_admin/runs')
          const history = page.getByRole('table', { name: 'Run history' })
          await expect(history.getByRole('cell', { name: 'Waiting for approval' })).toHaveCount(1)
          await page.goto(`/_admin/runs/${waiting.runId}`)
          await expect(runStatus(page)).toHaveText('Waiting for approval')
          await page.goto(`/_admin/runs/${rejected.runId}`)
          await expect(runStatus(page)).toHaveText('Rejected')
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-4 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { runId } =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-4: a run a filter stopped reads its status in words wherever the console shows it', async () => {
            await startServerWithSchema(filteredRunsApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const runId = await startFreeSignup(page)
            return { runId }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-010: a run a filter stopped reads its status in words, in the history and on its own page', async () => {
          await page.goto('/_admin/runs')
          const history = page.getByRole('table', { name: 'Run history' })
          await expect(history.getByRole('cell', { name: 'Skipped', exact: true })).toHaveCount(1)
          await page.goto(`/_admin/runs/${runId}`)
          await expect(runStatus(page)).toHaveText('Skipped')
          await expect(
            page.getByTestId('run-step').filter({ hasText: named('onlyPremium') })
          ).toContainText('Filtered out')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-011: a French operator reads every run status in French, each as a painted badge (re-boots on bilingualRunsApp)', async () => {
          // Re-boot: the bilingual app over this story's runs, after the story's own app
          await startServerWithSchema(bilingualRunsApp, { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await expectEveryRunStatusInFrench(page, executeQuery)
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-5 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { runId } =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-REGRESSION-5: a French operator reads a stopped run in French on its own page', async () => {
            await startServerWithSchema(bilingualFilteredRunsApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const runId = await startFreeSignup(page)
            await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
            return { runId }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-012: the run page names the stopped run and its filter step in French', async () => {
          await page.goto(`/_admin/runs/${runId}`)
          await expect(runStatus(page)).toHaveText('Ignorée')
          await expect(page.locator('main')).not.toContainText(/Skipped|Filtered out/)
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-VIEWER-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-VIEWER-REGRESSION: a read-only operator reads automations and runs without a write affordance', async () => {
          await startServerWithSchema(runsApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await seedOneRun(page)
          await seedFailedRun(page)
          expect((await page.request.post('/api/admin/automations/never-run/pause')).status()).toBe(
            200
          )
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-VIEWER-001: no Pause, Resume or Retry for the viewer', async () => {
          await signInConsoleViewer({ signUp, signIn, executeQuery })
          await page.goto('/_admin/runs?tab=automations')
          const pausedRow = page
            .getByRole('row')
            .filter({ hasText: named('never-run') })
            .first()
          await expect(pausedRow).toContainText('Paused')
          // Read through the row menus, not as page-wide button counts: the actions are
          // menu items, so a button count of zero would hold
          // for an admin too and assert nothing.
          for (const row of [
            page
              .getByRole('row')
              .filter({ hasText: named('bump-views-on-update') })
              .first(),
            pausedRow,
          ]) {
            const offered = await rowActionNames(row)
            expect(offered).not.toContain('Pause')
            expect(offered).not.toContain('Resume')
          }
          await page.goto('/_admin/runs')
          // The failed run: the one run whose page offers an admin Retry
          await clickRowAction(
            page
              .getByRole('table', { name: 'Run history' })
              .getByRole('row')
              .filter({ hasText: named(FAILING_AUTOMATION) })
              .first(),
            'View run'
          )
          await expect(page).toHaveURL(RUN_PAGE_URL)
          await expect(page.getByTestId('run-failure').getByRole('alert')).toBeVisible()
          await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
        })
      }

      // ── Story: ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { runId } =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-REGRESSION: an operator reads an automation’s triggers, opens a run to see which one fired, and narrows the history to that trigger', async () => {
            await startServerWithSchema(triggersApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await runSyncStockFromWarehouse(page)
            const runId = await runSyncStockOnDemand(page)
            await seedOneRun(page)
            return { runId }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-001: the catalogue names every trigger an automation starts on', async () => {
          await expectCatalogueNamesEveryTrigger(page)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-002: the run page names the trigger that started it', async () => {
          await expectRunPageNamesItsTrigger(page, runId)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-003: the history filters by trigger name', async () => {
          await expectHistoryFiltersByTrigger(page)
        })

        // ── Readable names and one status badge: a reboot onto the naming app ──
        const naming =
          await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-011: the history and its automation filter read each automation by its label, else its name made readable', async () => {
            await startServerWithSchema(namingRunsApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const chaseRun = await fireAndSettle(page, CHASE_QUOTES.name)
            const digestRun = await fireAndSettle(page, SITE_DIGEST.name)
            await page.goto('/_admin/runs')
            const history = page.getByRole('table', { name: 'Run history' })
            await expect(
              history.getByRole('cell', { name: CHASE_QUOTES.label, exact: true })
            ).toHaveCount(1)
            await expect(
              history.getByRole('cell', { name: SITE_DIGEST.reads, exact: true })
            ).toHaveCount(1)
            const filter = page.getByRole('combobox', { name: 'Filter by automation' })
            await expect(filter.locator('option', { hasText: CHASE_QUOTES.label })).toHaveAttribute(
              'value',
              CHASE_QUOTES.name
            )
            return { chaseRun, digestRun }
          })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-014: the run page names the automation and each step by its label, else its name made readable', async () => {
          await page.goto(`/_admin/runs/${naming.chaseRun}`)
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(CHASE_QUOTES.label)
          const stations = page
            .getByRole('region', { name: 'Steps', exact: true })
            .getByTestId('run-step')
          await expect(stations.filter({ hasText: 'Render invoice' })).toHaveCount(1)
          await expect(stations.filter({ hasText: 'Mark the quote as chased' })).toHaveCount(1)
          await page.goto(`/_admin/runs/${naming.digestRun}`)
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(SITE_DIGEST.reads)
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-010: the Automations tab reads each automation by its label, while Pause addresses its name', async () => {
          await page.goto('/_admin/runs?tab=automations')
          await expectRunsSubview(page, 'automations')
          await expect(
            page.getByRole('cell', { name: CHASE_QUOTES.label, exact: true })
          ).toHaveCount(1)
          const unlabelled = page.getByRole('cell', { name: SITE_DIGEST.reads, exact: true })
          const row = page.getByRole('row').filter({ has: unlabelled })
          const pauseCall = page.waitForRequest(
            (req) =>
              req.method() === 'POST' &&
              req.url().endsWith(`/api/admin/automations/${SITE_DIGEST.name}/pause`)
          )
          await clickRowAction(row, 'Pause')
          const confirm = page.getByRole('alertdialog', { name: 'Pause this automation?' })
          await confirm.getByRole('button', { name: 'Pause', exact: true }).click()
          await pauseCall
          await expect(row).toContainText('Paused')
        })

        await test.step('ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-011: the State column draws the history status badge, in sentence-case words', async () => {
          await page.reload()
          await expectRunsSubview(page, 'automations')
          for (const word of ['Active', 'Paused', 'Disabled in config']) {
            await expectStatusBadge(
              page.getByRole('cell', { name: word, exact: true }),
              `the ${word} State cell`
            )
          }
        })
      }
    }
  )
})

// -- US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS — the run-detail Retry gesture as a
// confirm-gated config `fetch` action on `POST /api/admin/automations/runs/:runId/retry`.
// --
test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: run retry converted onto a config fetch action (backend-gated)', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SYSTEM-ACTION-RETRY-001: the run page’s Retry gesture is a confirm-gated config fetch action POSTing /api/admin/automations/runs/:runId/retry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one succeeded run and one failed run. Retry is offered
      // on a run that failed, so the succeeded run's page is the control: it draws no
      // Retry at all.
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await seedFailedRun(page)
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(history).toBeVisible()
      await clickRowAction(
        history
          .getByRole('row')
          .filter({ hasText: named('bump-views-on-update') })
          .first(),
        'View run'
      )
      await expect(page).toHaveURL(RUN_PAGE_URL)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )
      await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)

      // AND: the admin on the failed run's page, reached the way an operator
      // reaches it — "View run" on its row. The page's record is resolved on the
      // SERVER, so `$record.id` is in the action before the first paint, and a click
      // never POSTs `…/runs//retry`.
      const runId = await openFailedRunPage(page)

      // WHEN: the admin arms Retry — the config `confirm` gate surfaces a
      // confirm — and confirms it
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Confirm retry' })
      await expect(confirm).toBeVisible()
      const retryReq = page.waitForRequest(
        (req) =>
          /\/api\/admin\/automations\/runs\/[^/?]+\/retry/.test(req.url()) &&
          req.method() === 'POST'
      )
      await confirm.getByRole('button', { name: 'Retry' }).click()

      // THEN: the config fetch action POSTs the run-retry endpoint with THIS
      // page's run id in the path — not an empty one, not a token
      const retry = await retryReq
      expect(retry.method()).toBe('POST')
      expect(new URL(retry.url()).pathname).toBe(`/api/admin/automations/runs/${runId}/retry`)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-VIEWER-001: a read-only operator reads the catalogue and a run page with no Pause, Resume or Retry button, which an admin sees',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a succeeded run and a failed run in the history, and one paused
      // automation, set up by the admin. The failed run is the one that matters:
      // Retry is offered only on a run that failed, so a viewer's "no Retry" on
      // a succeeded run would hold for an admin too and assert nothing.
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await seedFailedRun(page)
      expect((await page.request.post('/api/admin/automations/never-run/pause')).status()).toBe(200)

      // AND (control): the admin's page of the failed run offers Retry
      await openFailedRunPage(page)

      // AND (control): the admin's catalogue offers Pause on an active row and Resume on the paused one
      await page.goto('/_admin/runs?tab=automations')
      const adminActive = page
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      expect(await rowActionNames(adminActive)).toContain('Pause')
      const adminPaused = page
        .getByRole('row')
        .filter({ hasText: named('never-run') })
        .first()
      expect(await rowActionNames(adminPaused)).toContain('Resume')

      // WHEN: a read-only operator, whom those writes answer 404, opens the catalogue
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await page.goto('/_admin/runs?tab=automations')

      // THEN: she reads both rows and their state, and neither row's menu
      // offers the write — read through the menus, since a page-wide button
      // count is zero for the admin too: the actions are menu items
      const active = page
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      const paused = page
        .getByRole('row')
        .filter({ hasText: named('never-run') })
        .first()
      await expect(active).toBeVisible()
      await expect(paused).toContainText('Paused')
      for (const row of [active, paused]) {
        const offered = await rowActionNames(row)
        expect(offered).not.toContain('Pause')
        expect(offered).not.toContain('Resume')
      }

      // WHEN: she opens the failed run from the history
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await clickRowAction(
        history
          .getByRole('row')
          .filter({ hasText: named(FAILING_AUTOMATION) })
          .first(),
        'View run'
      )
      await expect(page).toHaveURL(RUN_PAGE_URL)

      // THEN: she reads the run and its failure, and the page offers no Retry
      await expect(page.getByRole('heading', { level: 1 })).toContainText(named(FAILING_AUTOMATION))
      await expect(page.getByTestId('run-failure').getByRole('alert')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
    }
  )
})

// -- US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS (`-SHARED-FILTER-*`) — the
// automation/status filter bar expressed as a CONFIG shared-filter binding.
//
// The runs grid declares `bindTo` + `sharedFilter: { params: [automationName, status]
// }` (US-PAGES-DATA-COMPONENTS-DATA-BINDING-008), so the filter selector is a config
// shared-filter PUBLISHER (the `shared-filter-select` island) and the forwarding
// (`?automationName=&status=`) is driven by that binding. --
test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: runs filter bar converted onto a config shared-filter binding', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-001: the filters forward via the config shared-filter binding and the bespoke admin-automation-runs-filters event-bus island is gone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the Runs directory (a config table)
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()

      // THEN: no `admin-automation-runs-filters` island is drawn — the filter selector
      // is a config shared-filter publisher bound to the grid via bindTo+sharedFilter.
      await expect(page.locator('[data-island="admin-automation-runs-filters"]')).toHaveCount(0)

      // WHEN: the admin picks an automation in the (config-bound) filter
      const byAutomation = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs') &&
          req.url().includes('automationName=bump-views-on-update')
      )
      await page
        .getByRole('combobox', { name: 'Filter by automation' })
        .selectOption('bump-views-on-update')

      // THEN: the grid re-reads with ?automationName= — the shared-filter binding
      // forwarded the publisher's selection.
      await byAutomation

      // WHEN: the admin then narrows by status — the second shared param forwards too
      const byStatus = page.waitForRequest(
        (req) => req.url().includes('/api/admin/automations/runs') && req.url().includes('status=')
      )
      await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('Failed')
      await byStatus
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-SHARED-FILTER-002: clearing a filter widens the grid back to every run, and any re-read it makes carries no filter param',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two runs of two automations, and an admin who has scoped the
      // runs grid to one of them
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await seedFailedRun(page)
      await page.goto('/_admin/runs')
      const runHistory = page.getByRole('table', { name: 'Run history' })
      const failedRow = runHistory.getByRole('row').filter({ hasText: named(FAILING_AUTOMATION) })
      const bumpRow = runHistory.getByRole('row').filter({ hasText: named('bump-views-on-update') })
      await expect(failedRow.first()).toBeVisible()

      const automation = page.getByRole('combobox', { name: 'Filter by automation' })
      const scoped = page.waitForRequest((req) =>
        req.url().includes('automationName=bump-views-on-update')
      )
      await automation.selectOption('bump-views-on-update')
      await scoped
      await expect(failedRow).toHaveCount(0)
      await expect(bumpRow.first()).toBeVisible()

      // WHEN: the admin resets the automation filter back to "All"
      const reads = recordRunsReads(page)
      await automation.selectOption('')

      // THEN: the filter reads "All" and the grid shows every run again — the
      // shared-filter publisher cleared its value and the subscriber followed.
      // The grid may answer from its cache of the unfiltered read rather than
      // asking again, so the outcome is asserted, not a request.
      await expect(automation).toHaveValue('')
      await expect(failedRow.first()).toBeVisible()
      await expect(bumpRow.first()).toBeVisible()

      // AND: if the grid did re-read, no read carried the cleared param
      expect(reads.filter((url) => url.includes('automationName='))).toEqual([])
    }
  )
})

// -- THE RUN PAGE — `/_admin/runs/:runId`.
//
// One run view, one vocabulary: the run detail is a page, and no drawer over the grid
// shows the same run. Two surfaces describing one run would each need the steps, the
// logs, the status labels and Retry, and would drift apart.
//
// `-DETAIL-001 .. -005` protect the operator's words, what the run was given, uncoerced
// structure, one station per step, one status vocabulary. `-DETAIL-006` is the route
// itself and `-DETAIL-007` the per-step logs and output.
//
// THE RECORD IS ON THE SERVER. The page binds its run through the page-level `{ system
// }` binding, so the run is in the first response and a run id that names nothing is
// the page's own 404. That is also why no assertion below waits on a browser request to
// `…/runs/:runId`: the read happens server-side.
//
// THE SECOND FIXTURE. `bump-views-on-update` is a one-step record automation that logs
// nothing. `-DETAIL-007` needs a run whose step LOGS, at three levels, beside a step
// that logs nothing, so `stock-check` is added in a second app rather than to `runsApp`
// — the grid, filter and catalogue specs above count what `runsApp` declares, and a new
// automation there would move their numbers for a reason that is not theirs. Its shape
// is the one `ADMIN-AUTOMATIONS-RUNS-LIST-019` pins on the detail endpoint. --

/** A code automation whose first step logs at three levels and whose second logs nothing. */
const STOCK_CHECK_AUTOMATION = {
  name: 'stock-check',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'checkStock',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: "async function execute(context: CodeContext) { context.log.info('checking SKU-4471'); context.log.warn('3 units left, below the reorder point of 10'); context.log.error('supplier feed unreachable, reorder not placed'); return { units: 3 } }",
      },
    },
    {
      name: 'recordCheck',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { recorded: true } }' },
    },
  ],
} as const

/** `runsApp` plus the logging automation — used only by the run-page specs that need logs. */
/**
 * A code automation whose one step THROWS: a step that fails before it returns
 * hands nothing on, so the run stores no output for it — the run page's
 * "returned nothing" case, which no succeeding step can produce.
 */
const REORDER_AUTOMATION = {
  name: 'place-reorder',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'placeReorder',
      type: 'code',
      operator: 'runTypescript',
      props: {
        code: "async function execute() { throw new Error('supplier rejected the reorder for SKU-4471') }",
      },
    },
  ],
} as const

const runPageApp = {
  ...runsApp,
  name: 'admin-dashboard-automations-run-page-app',
  automations: [...runsApp.automations, STOCK_CHECK_AUTOMATION, REORDER_AUTOMATION],
} as const

/** Fire `place-reorder` once and return the id of its run once it has failed. */
async function seedReorderRun(page: Page): Promise<string> {
  const response = await page.request.post(`/api/automations/${REORDER_AUTOMATION.name}/webhook`, {
    data: { sku: 'SKU-4471', units: 20 },
  })
  const body = (await response.json()) as { readonly id?: string }
  expect(body.id, 'the webhook recorded no run').toBeDefined()
  await expect
    .poll(async () => {
      const run = await page.request.get(`/api/admin/automations/runs/${body.id}`)
      return run.ok() ? ((await run.json()) as { readonly status?: string }).status : undefined
    })
    .toBe('failed')
  return body.id ?? ''
}

/** Fire `stock-check` once and return the id of the run it recorded. */
async function seedStockCheckRun(page: Page): Promise<string> {
  const response = await page.request.post(
    `/api/automations/${STOCK_CHECK_AUTOMATION.name}/webhook`,
    { data: { sku: 'SKU-4471' } }
  )
  expect(response.status()).toBeGreaterThanOrEqual(200)
  const body = (await response.json()) as { readonly id?: string }
  expect(body.id, 'the webhook recorded no run').toBeDefined()
  return body.id ?? ''
}

/** A step row's first line: its status icon, label, duration and status word. */
function stepHeader(station: Locator): Locator {
  return station.locator(':scope > div').first()
}

/** An elapsed time as the run page prints a step's duration (`2 ms`, `1.4 s`). */
const ELAPSED_TIME = /^\d+([.,]\d+)?\s?(ms|s)$/

/** Open the first `bump-views-on-update` run from the grid, the way an operator does. */
async function openBumpRunFromGrid(page: Page): Promise<void> {
  await page.goto('/_admin/runs')
  const history = page.getByRole('table', { name: 'Run history' })
  await expect(history).toBeVisible()
  await clickRowAction(
    history
      .getByRole('row')
      .filter({ hasText: named('bump-views-on-update') })
      .first(),
    'View run'
  )
  await expect(page).toHaveURL(RUN_PAGE_URL)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: the run page', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-001: the run page names its facts in the operator’s words, not the envelope’s keys, and a Back to Runs link, in view on a phone with a target of at least 24px, and its breadcrumb both lead back to the history',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with one run to drill into
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // WHEN: the run is opened from its row action
      await openBumpRunFromGrid(page)

      // THEN: the page is about THAT run — the positive control every absence
      // below rides behind
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // AND: each field is titled for the person reading it
      const main = page.locator('main')
      for (const label of ['Started', 'Duration', 'Trigger', 'Attempt']) {
        await expect(main.getByTestId('run-facts').locator('dt', { hasText: label })).toHaveCount(1)
      }

      // AND: the API's own spelling does not reach the surface. Without a label a
      // field falls back to its envelope key, so these appear exactly where the
      // labels above go missing.
      for (const key of ['automationName', 'triggerType', 'durationMs', 'completedAt']) {
        await expect(main).not.toContainText(key)
      }

      // AND: the operator can get back to the history they came from by a link
      // that says so, first in the page, and still in view on a phone, where the
      // breadcrumb keeps only the current page, with at least WCAG's 24px target
      // (DEC-1300 criterion 6, DEC-1689)
      const back = main.getByRole('link', { name: 'Back to Runs', exact: true })
      await expect(back).toHaveCount(1)
      await expect(back).toHaveAttribute('href', /\/_admin\/runs$/)
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(back).toBeInViewport()
      expect((await back.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
      await back.click()
      await expect(page).toHaveURL('/_admin/runs')
      await expect(page.locator('#automation-runs-grid')).toBeVisible()

      // AND: on a desk the breadcrumb's Runs crumb leads back too
      await page.setViewportSize({ width: 1440, height: 900 })
      await openBumpRunFromGrid(page)
      await page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: 'Runs', exact: true })
        .click()
      await expect(page).toHaveURL('/_admin/runs')
      await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-002: the run page reads its steps, then ends on what the run was GIVEN, folded under Show trigger data',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin opening a run that a record update started
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await openBumpRunFromGrid(page)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // WHEN: the operator looks for what started it
      // THEN: a Trigger section, named, holds what the trigger handed the run
      const main = page.locator('main')
      const trigger = page.getByRole('region', { name: 'Trigger', exact: true })
      await expect(trigger).toHaveAttribute('data-testid', 'run-trigger')
      await expect(trigger.getByRole('heading', { name: 'Trigger', exact: true })).toBeVisible()

      // AND: the page reads as an operator chasing a run reads it — its steps
      // first, then what started it, at the end. Read as an order: two presence
      // checks pass either permutation.
      const chapters = await main
        .locator('section[aria-label="Steps"], section[aria-label="Trigger"]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
      expect(chapters).toEqual(['Steps', 'Trigger'])

      // AND: the trigger data starts folded — present, but not drawn
      const triggerData = trigger.getByText('Trigger data', { exact: true })
      await expect(triggerData).toHaveCount(1)
      await expect(triggerData).toBeHidden()

      // WHEN: the operator opens Show trigger data
      await unfold(trigger, 'Show trigger data')

      // THEN: the data the run was given is drawn, as the record it was
      await expect(triggerData).toBeVisible()
      await expect(trigger).toContainText('record')

      // AND: it is printed once, in its section — not again as an unnamed
      // "Data in" block trailing the page
      await expect(main.getByText('Trigger data', { exact: true })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-003: a step’s input is printed as indented JSON, never coerced to [object Object]',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a run whose one step, `noteUpdate`, was handed an OBJECT — it
      // writes `{ views: 1 }` through a filter — the shape a flattened rendering
      // destroys
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await openBumpRunFromGrid(page)

      // WHEN: the operator reads the step
      const station = page.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
      await expect(station).toHaveCount(1)

      // AND: opens its Data in and out, which starts folded
      await unfold(station, 'Data in and out')

      // THEN: the step's own input is legible as JSON — `"noted": "yes"` is a key
      // of what the step was handed, two levels inside its props, and the quoted
      // key is what only a JSON print produces (a flattened reading would write
      // `noted: yes`, and a coerced one nothing at all)
      await expect(station.getByText('Data in', { exact: true })).toBeVisible()
      await expect(station).toContainText('"noted": "yes"')

      // AND: nothing on the page is a coerced object — behind the positive
      // assertion, because `[object Object]` is equally absent from a page that
      // dropped the input altogether
      await expect(page.locator('main')).not.toContainText('[object Object]')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-006: View run navigates to the run’s own page, which names the run, and an unknown run is a 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with one run in the history
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      const runs = await page.request.get('/api/admin/automations/runs')
      const runId = ((await runs.json()) as { items?: ReadonlyArray<{ id?: string }> }).items?.[0]
        ?.id
      expect(runId, 'the runs feed carries no run').toBeDefined()

      // WHEN: the operator presses "View run" on its row
      await openBumpRunFromGrid(page)

      // THEN: the browser is on that run's own address — one a person can paste
      // into a message — and no overlay opened over the grid on the way
      await expect(page).toHaveURL(`/_admin/runs/${runId}`)
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // AND: the page is named by the run it shows
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // AND: the address works on its own, as a first load
      const direct = await page.goto(`/_admin/runs/${runId}`)
      expect(direct?.status()).toBe(200)

      // WHEN: a run id that names nothing is opened
      const unknown = await page.goto('/_admin/runs/no-such-run')

      // THEN: the page's own 404 — never a 200 whose heading is a token, and
      // never an empty panel that reads as "this run did nothing"
      expect(unknown?.status()).toBe(404)
      await expect(page.locator('body')).not.toContainText('$record.')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-007: each step lists what it logged by level, beside what it returned, and how long it took, and a step that logged nothing or returned nothing says so; a failed step opens what it was handed and returned by itself, every other step keeps it folded',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a run of `stock-check` — `checkStock` logs one info, one warn and
      // one error line and returns `{ units: 3 }`; `recordCheck` logs nothing
      await startServerWithSchema(runPageApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await seedStockCheckRun(page)

      // WHEN: the operator opens that run's page
      await page.goto(`/_admin/runs/${runId}`)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(named('stock-check'))
      const checkStock = page.getByTestId('run-step').filter({ hasText: named('checkStock') })
      const recordCheck = page.getByTestId('run-step').filter({ hasText: named('recordCheck') })
      await expect(checkStock).toHaveCount(1)
      await expect(recordCheck).toHaveCount(1)

      // THEN: the logging step lists every line, in the order it was logged,
      // each carrying the engine's own level word
      const lines = checkStock.getByTestId('run-log')
      await expect(lines).toHaveCount(3)
      await expect(lines.nth(0)).toContainText('info')
      await expect(lines.nth(0)).toContainText('checking SKU-4471')
      await expect(lines.nth(1)).toContainText('warn')
      await expect(lines.nth(1)).toContainText('3 units left, below the reorder point of 10')
      await expect(lines.nth(2)).toContainText('error')
      await expect(lines.nth(2)).toContainText('supplier feed unreachable, reorder not placed')

      // AND: exactly one line is marked as an error, and it is the error line —
      // the hook the console styles. On the whole page, not only this step, so a
      // line mis-marked elsewhere cannot hide.
      await expect(page.locator('[data-log-level="error"]')).toHaveCount(1)
      await expect(page.locator('[data-log-level="error"]')).toContainText(
        'supplier feed unreachable'
      )

      // AND: its lines are drawn open, while what it was handed and returned
      // starts folded under Data in and out
      await expect(lines.nth(0)).toBeVisible()
      await expect(checkStock.getByText('Data out', { exact: true })).toBeHidden()
      await unfold(checkStock, 'Data in and out')

      // THEN: beside its lines, the step shows what it RETURNED, as JSON —
      // after what it was handed, in the order the two happened
      await expect(checkStock.getByText('Data out', { exact: true })).toBeVisible()
      await expect(checkStock).toContainText('"units": 3')
      const checkStockBlocks = await checkStock
        .locator('figure')
        .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
      expect(checkStockBlocks.findIndex((text) => text.includes('Data in'))).toBeLessThan(
        checkStockBlocks.findIndex((text) => text.includes('Data out'))
      )
      await expect(checkStock.getByText('This step returned nothing.')).toBeHidden()

      // AND: each step says how long it took, between its label and its status —
      // a term a screen reader announces as Duration, and an elapsed time, never
      // a bare count of milliseconds
      for (const station of [checkStock, recordCheck]) {
        await expect(stepHeader(station).locator('dt')).toHaveText('Duration')
        await expect(stepHeader(station).locator('dd')).toHaveText(ELAPSED_TIME)
      }

      // AND: a step that did not fail keeps its Data in and out folded (the
      // count first, so a missing fold cannot pass for a closed one)
      await expect(recordCheck.locator('details')).toHaveCount(1)
      await expect(recordCheck.locator('details')).not.toHaveAttribute('open', /.*/)

      // AND: the silent step says it logged nothing, rather than drawing an empty
      // box — and lists no line
      await expect(recordCheck.getByText('This step logged nothing.')).toBeVisible()
      await expect(recordCheck.getByTestId('run-log')).toHaveCount(0)
      // …while the step that DID log does not claim otherwise
      await expect(checkStock.getByText('This step logged nothing.')).toBeHidden()

      // AND: the page says where this automation lives — the app config, by
      // the name it is declared under, so there is nothing to edit here
      await expect(page.locator('main')).toContainText(
        'Defined in your app config as stock-check. Change it there, then restart the app.'
      )
      await expect(page.locator('main span.font-mono', { hasText: 'stock-check' })).toHaveCount(1)

      // WHEN: the operator opens a run whose one step threw before returning —
      // it handed nothing on, so the run stored no output for it
      const reorderRunId = await seedReorderRun(page)
      await page.goto(`/_admin/runs/${reorderRunId}`)

      // THEN: the failed step's Data in and out is already open — the operator
      // reading a failure sees what the step was handed without a click
      const reorder = page.getByTestId('run-step').filter({ hasText: named('placeReorder') })
      await expect(reorder).toHaveCount(1)
      await expect(reorder).toHaveAttribute('data-step-status', 'failed')
      await expect(reorder.locator('details')).toHaveAttribute('open', '')
      await expect(reorder.getByText('Data in', { exact: true })).toBeVisible()

      // AND: it says it returned nothing, in words, instead of an empty "Data
      // out" box that reads as a page that failed to load
      const emptyOutput = reorder.getByTestId('run-step-output')
      await expect(emptyOutput.getByText('This step returned nothing.')).toBeVisible()
      await expect(emptyOutput.getByText('Data out', { exact: true })).toBeHidden()

      // AND: a failed step is timed like any other
      await expect(stepHeader(reorder).locator('dd')).toHaveText(ELAPSED_TIME)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-008: the run page’s ways out answer — its Run crumb is plain text, never a link to an address that 404s, and it links the record its run touched and the other runs of its automation, which open the history narrowed to that automation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a run a record update started, a failed run of another
      // automation, which a webhook started and which touched no record, and a
      // stock check
      await startServerWithSchema(runPageApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await seedFailedRun(page)
      const stockRunId = await seedStockCheckRun(page)

      // WHEN: a run's page is opened
      // THEN: its breadcrumb links the history, shows Run as text, and links
      //       nothing at the run's own address
      await expectRunCrumbUnlinked(page, stockRunId)

      // WHEN: the operator opens the record update's run
      await openBumpRunFromGrid(page)
      const runId = new URL(page.url()).pathname.split('/').pop() ?? ''
      const read = await page.request.get(`/api/admin/automations/runs/${runId}`)
      const run = (await read.json()) as {
        readonly recordTable?: string | null
        readonly recordId?: string | number | null
        readonly recordLabel?: string | null
      }
      // Control: the run the page shows did touch a record
      expect(run.recordId, 'the record update recorded no record').not.toBeNull()
      const links = page.getByTestId('run-links')

      // THEN: the page links that record, named as the run read names it, at
      // the record's own address on the Records page
      const record = links.getByTestId('run-link-record')
      await expect(record).toHaveText(run.recordLabel ?? '')
      await expect(record).toHaveAttribute(
        'href',
        `/_admin/records/${run.recordTable}?record=${run.recordId}`
      )

      // WHEN: the operator follows Other runs of the automation
      const others = links.getByTestId('run-link-other-runs')
      await expect(others).toHaveText(/^Other runs of\s*Bump views on update$/)
      await others.click()

      // THEN: the history opens narrowed to that automation — the address and
      // its Filter by automation control say so, and the other automation's
      // failed run is not listed
      await expect(page).toHaveURL(
        /\/_admin\/runs\?automation-runs-filter\.automationName=bump-views-on-update$/
      )
      await expect(page.getByRole('combobox', { name: 'Filter by automation' })).toHaveValue(
        'bump-views-on-update'
      )
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(
        history.getByRole('row').filter({ hasText: named('bump-views-on-update') })
      ).not.toHaveCount(0)
      await expect(
        history.getByRole('row').filter({ hasText: named(FAILING_AUTOMATION) })
      ).toHaveCount(0)

      // WHEN: the operator opens the webhook run, which touched no record
      await page.goto('/_admin/runs')
      await openFailedRunPage(page)

      // THEN: it links its automation's other runs, and no record
      await expect(page.getByTestId('run-link-other-runs')).toBeVisible()
      await expect(page.getByTestId('run-link-record')).toHaveCount(0)
    }
  )
})

/**
 * The STEP RAIL.
 *
 * One addressable station per step of the opened run, addressed by count and by the
 * step's own name.
 *
 * WHY A STATION IS NOT A CONTROL. There is no step-to-panel selection, and a marker
 * that cannot act is a false affordance. Each station CONTAINS controls — its Data in /
 * Data out blocks carry a copy button — so the check is not "zero buttons in the rail"
 * but "no station is itself a button or a link named by its step".
 *
 * THE BLOB CHECK. The `steps` array must never be printed whole. A step's own input and
 * output ARE printed as JSON, and either could carry a `status` key of its own, so the
 * signature is the step's NAME as a JSON key — which a whole-array print carries and a
 * per-step print never does.
 */
test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: the run page step rail', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-004: the run page draws one addressable step per step of the run, not a JSON dump',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin and one run that has executed its steps
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)

      // The run's own step count, read from the endpoint the page binds, so the
      // assertion holds for any number of steps without a hardcoded one.
      const runs = await page.request.get('/api/admin/automations/runs')
      expect(runs.status()).toBe(200)
      const runsBody = (await runs.json()) as { items?: ReadonlyArray<{ id?: string }> }
      const runId = runsBody.items?.[0]?.id ?? ''
      expect(runId, 'the runs feed carries no run, so there is no detail to read').not.toBe('')
      const detailResponse = await page.request.get(`/api/admin/automations/runs/${runId}`)
      const detailBody = (await detailResponse.json()) as {
        steps?: ReadonlyArray<{ name?: string }>
      }
      const stepCount = detailBody.steps?.length ?? 0
      // Positive control: the envelope really carries steps.
      expect(stepCount).toBeGreaterThan(0)

      // WHEN: the operator opens the run's page
      await page.goto(`/_admin/runs/${runId}`)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // THEN: each step is its own addressable station — one per step
      const rail = page.getByRole('region', { name: 'Steps', exact: true })
      await expect(rail).toBeVisible()
      await expect(rail.getByTestId('run-step')).toHaveCount(stepCount)

      // AND: a station is addressable by the step's OWN name
      await expect(
        rail.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
      ).toHaveCount(1)

      // AND: no station is itself a CONTROL — neither a button nor a link named
      // by its step
      await expect(rail.getByRole('button', { name: named('noteUpdate') })).toHaveCount(0)
      await expect(rail.getByRole('link', { name: named('noteUpdate') })).toHaveCount(0)

      // AND: no whole-array blob is printed — its signature is the step's name as a
      // JSON key. Behind the count above, which is what stops a page that dropped the
      // steps from passing.
      await expect(page.locator('main')).not.toContainText('"name": "noteUpdate"')
    }
  )
})

// ============================================================================
// ONE STATUS VOCABULARY — the grid says `Success`, and so must the run page.
//
// The grid reads its rows through the LIST path and the run page reads its record on
// the SERVER, so the agreement is asserted rather than assumed: the words must agree
// for the run's own status and for each of its steps.
//
// The run's own status is read off the facts card — the `<dd>` beside the
// `Status` term (`runFact`), needed because the raw word can also appear inside the
// `Data in` JSON further down, where it is a FACT on the wire and correctly verbatim.
// ============================================================================
test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: the run-status vocabulary', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-005: the run page speaks the run-status vocabulary of the grid that links to it, for the run and for each of its steps',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: one run that completed, whose single step also completed — the
      // run and the step carry the SAME raw word, so a label reaching only one of them
      // shows as a disagreement
      await startServerWithSchema(runsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(history).toBeVisible()

      // THEN — the positive control, and the source of the expectation: the
      // GRID already speaks the operator-facing word
      const row = history
        .getByRole('row')
        .filter({ hasText: named('bump-views-on-update') })
        .first()
      await expect(row.getByRole('cell').filter({ hasText: 'Success' })).toHaveCount(1)

      // WHEN: the admin opens that same run
      await clickRowAction(row, 'View run')
      await expect(page).toHaveURL(RUN_PAGE_URL)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        named('bump-views-on-update')
      )

      // THEN: the page names the run's status in the grid's words
      await expect(runStatus(page)).toHaveText('Success')

      // AND: so does each of its steps
      const station = page.getByTestId('run-step').filter({ hasText: named('noteUpdate') })
      await expect(station).toHaveCount(1)
      await expect(station).toContainText('Success')

      // AND: the engine's own spelling is gone from the station — behind the
      // positive assertion, never instead of it
      await expect(station).not.toContainText('completed')
    }
  )
})

// ============================================================================
// EVERY STATUS HAS ITS WORD — a paused or rejected run too.
//
// The platform maps only the engine's three terminal words (`completed`,
// `failed`, `completed-with-errors`). The history grid's config keys the rest on the
// engine's spelling (`waiting-approval` → `Waiting for approval`, `rejected` →
// `Rejected`), and the run page that grid links to says the same words about the same
// runs. ============================================================================
const approvalRunsApp = {
  name: 'admin-dashboard-automations-approval-runs-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'refunds', fields: [{ name: 'amount', type: 'number' }] }],
  automations: [
    {
      name: 'refund-sign-off',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'financeApproves',
          type: 'approval',
          operator: 'request',
          props: { approvers: 'all-admins', message: 'Refund {{trigger.data.amount}} EUR?' },
        },
        {
          name: 'recordRefund',
          type: 'record',
          operator: 'create',
          props: { table: 'refunds', data: { amount: '{{trigger.data.amount}}' } },
        },
      ],
    },
  ],
} as const

/** Start a refund sign-off and return its paused run and pending approval. */
async function startRefund(
  page: Page,
  amount: number
): Promise<{ runId: string; approvalId: string }> {
  const started = await page.request.post('/api/automations/refund-sign-off/webhook', {
    data: { amount },
  })
  const body = (await started.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  let approvalId = ''
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/automations/approvals?status=pending')
      const listed = (await res.json()) as {
        approvals?: ReadonlyArray<{ runId?: string; approvalId?: string }>
      }
      approvalId = listed.approvals?.find((a) => a.runId === runId)?.approvalId ?? ''
      return approvalId
    })
    .not.toBe('')
  return { runId, approvalId }
}

const OTHER_STATUSES = ['exhausted', 'timed-out', 'queued', 'running', 'skipped'] as const
const ENGLISH_WORDS = ['Retries exhausted', 'Timed out', 'Queued', 'Running', 'Skipped']

/**
 * The body of `ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-011`, shared with its
 * regression step so the two can never drift: five runs of the failing
 * automation recorded as exhausted, timed out, queued, running and skipped,
 * read by an admin who reads French. Call it signed in on `bilingualRunsApp`.
 */
async function expectEveryRunStatusInFrench(
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  for (let index = 0; index < OTHER_STATUSES.length; index += 1) {
    await page.request.post(`/api/automations/${FAILING_AUTOMATION}/webhook`, { data: {} })
  }
  const runsOf = async () =>
    (
      await executeQuery(
        `SELECT r.id FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = $1 AND r.status = 'failed' ORDER BY r.id`,
        [FAILING_AUTOMATION]
      )
    ).rows as ReadonlyArray<{ id: string }>
  await expect.poll(async () => (await runsOf()).length).toBe(OTHER_STATUSES.length)
  const runs = await runsOf()
  for (const [index, status] of OTHER_STATUSES.entries()) {
    await executeQuery(`UPDATE system.automation_runs SET status = $1 WHERE id = $2`, [
      status,
      runs[index]!.id,
    ])
  }
  const saved = await page.request.post('/api/auth/update-user', {
    data: { language: 'fr-FR' },
  })
  expect(saved.status()).toBe(200)

  // WHEN: the admin opens the run history
  await page.goto('/_admin/runs')
  // CONTROL: the page is French, and a status the console translates reads French
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exécutions')
  const history = page.getByRole('table', { name: /Historique|Run history/ })
  await expect(history.getByRole('row').filter({ hasText: named(FAILING_AUTOMATION) })).toHaveCount(
    OTHER_STATUSES.length
  )

  // THEN: no status reads in English
  for (const word of ENGLISH_WORDS) {
    await expect(history.getByRole('cell', { name: word, exact: true })).toHaveCount(0)
  }

  // AND: every one of the five is a badge with a painted dot
  const rows = history.getByRole('row').filter({ hasText: named(FAILING_AUTOMATION) })
  for (let index = 0; index < OTHER_STATUSES.length; index += 1) {
    const dot = await rows
      .nth(index)
      .locator('td > span')
      .filter({ hasNotText: FAILING_AUTOMATION })
      .first()
      .evaluate((badge) => getComputedStyle(badge, '::before').backgroundColor)
    expect(['rgba(0, 0, 0, 0)', 'transparent', '']).not.toContain(dot)
  }
}

/** Sign a customer up on the free plan, and wait until its run is recorded. */
async function startFreeSignup(page: Page): Promise<string> {
  const started = await page.request.post('/api/automations/premium-welcome/webhook', {
    data: { plan: 'free' },
  })
  const body = (await started.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/admin/automations/runs/${runId}`)
      return res.ok() ? (((await res.json()) as { status?: string }).status ?? '') : ''
    })
    .not.toMatch(/^$|running|queued/)
  return runId
}

/**
 * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-010 — a run a filter stopped.
 *
 * Every status the engine persists has its operator word. A run whose `filter` step
 * stops it ends `skipped`, and its filter step `filtered`. DEC-222 point 5: `skipped`
 * reads `Skipped`, a step's `filtered` reads `Filtered out`.
 */
const filteredRunsApp = {
  name: 'admin-dashboard-automations-filtered-runs-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'premium-welcome',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'onlyPremium',
          type: 'filter' as const,
          operator: 'continue' as const,
          props: {
            condition: {
              conditions: [
                { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
              ],
            },
            onFalse: 'stop' as const,
          },
        },
        {
          name: 'welcomeNote',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { welcomed: true } }' },
        },
      ],
    },
  ],
} as const

/**
 * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-012 — a stopped run's own page, in
 * French.
 *
 * The run PAGE reads its run on the server, and its header status and each step's
 * status are `$record.` / `$step.` values, which no `valueLabels` hook translates
 * (`src/admin/config/pages/data/automations.ts`, `runHeader` and `stepStation`).
 * DEC-223 point 5: the page reads a status as the history does — the run's in the
 * history's French word, the step's in a French word of the console's own.
 */
const bilingualFilteredRunsApp = {
  ...filteredRunsApp,
  name: 'admin-dashboard-automations-filtered-runs-bilingual-app',
  languages: bilingualRunsApp.languages,
} as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: every run status in words', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-009: a run waiting on an approval and a run an approver rejected read their status in words, in the history and on their own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two refunds waiting on finance, one of which finance rejects
      await startServerWithSchema(approvalRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const waiting = await startRefund(page, 120)
      const rejected = await startRefund(page, 480)
      const rejection = await page.request.post(
        `/api/automations/runs/${rejected.runId}/approvals/${rejected.approvalId}/reject`
      )
      expect(rejection.status()).toBe(200)

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(history).toBeVisible()

      // THEN (control): the grid names both statuses in words
      await expect(history.getByRole('cell', { name: 'Waiting for approval' })).toHaveCount(1)
      await expect(history.getByRole('cell', { name: 'Rejected', exact: true })).toHaveCount(1)

      // WHEN: the admin opens the waiting run's page
      await page.goto(`/_admin/runs/${waiting.runId}`)

      // THEN: the page names its status as the grid does
      await expect(runStatus(page)).toHaveText('Waiting for approval')

      // WHEN: the admin opens the rejected run's page
      await page.goto(`/_admin/runs/${rejected.runId}`)

      // THEN: so does this one, and the engine's spelling is gone from both
      await expect(runStatus(page)).toHaveText('Rejected')
      await expect(runStatus(page)).not.toHaveText('rejected')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-010: a run a filter stopped reads its status in words, in the history and on its own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a welcome sequence that only goes on for premium customers, and
      // a customer who signs up on the free plan
      await startServerWithSchema(filteredRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await startFreeSignup(page)

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(
        history.getByRole('row').filter({ hasText: named('premium-welcome') })
      ).toHaveCount(1)

      // THEN: the stopped run reads « Skipped », never the engine's word
      await expect(history.getByRole('cell', { name: 'Skipped', exact: true })).toHaveCount(1)
      await expect(history.getByRole('cell', { name: 'skipped', exact: true })).toHaveCount(0)

      // WHEN: the admin opens the run's own page
      await page.goto(`/_admin/runs/${runId}`)

      // THEN: the page names the run's status as the grid does, and the step
      // that stopped it says why
      await expect(runStatus(page)).toHaveText('Skipped')
      const filterStep = page.getByTestId('run-step').filter({ hasText: named('onlyPremium') })
      await expect(filterStep).toContainText('Filtered out')
      // No `\b`: the page's text runs words together (« Premium welcomeSkipped »),
      // so a word boundary never falls before the value, and the negative would
      // pass whatever the header printed.
      await expect(page.locator('main')).not.toContainText(/skipped|filtered/)
    }
  )

  /**
   * ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-011 — every status in the
   * operator's language, as a badge.
   *
   * The history's `valueLabels` and `cellStyle` key every status, `Retries exhausted`,
   * `Timed out`, `Queued`, `Running` and `Skipped` included. The labels are the
   * engine's (DETAIL-009, -010); the translations and the badges are the console
   * config's.
   */
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-011: a French operator reads every run status in French, each as a painted badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: five runs of the failing automation, recorded as exhausted,
      // timed out, queued, running and skipped, and an admin who reads French
      await startServerWithSchema(bilingualRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin records the five statuses, switches to French and opens the history
      // THEN: no status reads in English, and every one is a badge with a painted dot
      await expectEveryRunStatusInFrench(page, executeQuery)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-012: a French operator reads a stopped run and the step that stopped it in French on the run page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the premium-only welcome sequence, a free signup it stopped, and
      // an admin who reads French
      await startServerWithSchema(bilingualFilteredRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await startFreeSignup(page)
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)

      // WHEN: the admin opens the stopped run's own page
      await page.goto(`/_admin/runs/${runId}`)

      // THEN (control): the page is French — its facts read « Démarrée », a key the
      // console translates
      await expect(page.getByTestId('run-facts')).toContainText('Démarrée')

      // THEN: the run's status reads the history's French word for a skipped run
      await expect(runStatus(page)).toHaveText('Ignorée')

      // AND: the filter step names why it stopped in a word of its own, and
      // neither English word is left anywhere on the page. Matched without
      // `\b`: the page's text runs words together, so a word boundary never
      // falls before the value.
      const filterStep = page.getByTestId('run-step').filter({ hasText: named('onlyPremium') })
      // The duration between the label and the status word is French too: its
      // term reads « Durée », then an elapsed time.
      await expect(stepHeader(filterStep)).toHaveText(
        /^Only premium\s*Durée\s*\d+([.,]\d+)?\s?(ms|s)\s*\p{L}[\p{L}' ]*$/u
      )
      await expect(stepHeader(filterStep).locator('dt')).toHaveText('Durée')
      await expect(page.locator('main')).not.toContainText(/Skipped|Filtered out/)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-013: the run page prints when the run started as a day and a time, and how long it took as an elapsed time, in the page language — never a raw ISO instant or a bare count of milliseconds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: one finished run, and an admin on a host that declares English
      // and French
      await startServerWithSchema(bilingualRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneRun(page)
      const isoInstant = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
      const dateThenTime = /\d.*\d{1,2}:\d{2}/u

      // WHEN: the admin opens the run's own page
      await page.goto('/_admin/runs')
      await openBumpRunFromGrid(page)

      // THEN: Started reads a day and a time, never an ISO instant — relative
      // to the reader's day (`Today 06:00`), as the history reads it
      // (ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-004). The page carries no Finished
      // fact: Duration says how long.
      await expect(runFact(page, 'Started')).toHaveText(dateThenTime)
      await expect(runFact(page, 'Started')).not.toHaveText(isoInstant)
      await expect(runFact(page, 'Finished')).toHaveCount(0)
      await expect(page.getByTestId('run-facts')).not.toContainText(isoInstant)
      const englishStarted = (await runFact(page, 'Started').innerText()).trim()

      // AND: Duration reads as an elapsed time — `3 ms`, `1.4 s`, `2 min 18 s`,
      // the readout of the history's duration column — never the stored count
      // (`Duration (ms): 1`), which makes the operator do the arithmetic. The
      // run read carries it ready to print, as `durationLabel`, beside the
      // `durationMs` figure it is built from.
      const elapsed = /^(\d+ ms|\d+([.,]\d)? s|\d+ min( \d{2} s)?|\d+ h( \d{2} min)?)$/
      const runId = new URL(page.url()).pathname.split('/').pop() ?? ''
      const runRead = await page.request.get(`/api/admin/automations/runs/${runId}`)
      expect(runRead.status()).toBe(200)
      const run = (await runRead.json()) as { durationMs?: number | null; durationLabel?: string }
      expect(typeof run.durationMs).toBe('number')
      expect(run.durationLabel).toMatch(elapsed)
      await expect(runFact(page, 'Duration')).toHaveText(elapsed)
      await expect(page.getByTestId('run-facts')).not.toContainText('Duration (ms)')

      // WHEN: the admin reads the console in French
      const runUrl = page.url()
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto(runUrl)

      // THEN: Démarrée is a French day and time — the same instant written
      // otherwise, which is what proves the page language was used — and never
      // an ISO instant
      await expect(runFact(page, 'Démarrée')).toHaveText(dateThenTime)
      await expect(runFact(page, 'Démarrée')).not.toHaveText(englishStarted)
      await expect(runFact(page, 'Démarrée')).not.toHaveText(isoInstant)
      await expect(page.getByTestId('run-facts')).not.toContainText(isoInstant)
      // AND: Durée is the same elapsed time, with the French decimal comma when
      // it has a decimal part (« 1,4 s »)
      await expect(runFact(page, 'Durée')).toHaveText(elapsed)
      await expect(runFact(page, 'Durée')).not.toHaveText(/\d\.\d/)
    }
  )
})

// ============================================================================
// EVERY TRIGGER BY NAME.
//
// An automation may start on several triggers, each with a name, and a run
// records the name of the one that started it. These specs assert the data each surface
// shows and the filter's accessible name; how a row lays out several names is left
// open.
//
// THE FIXTURE. `sync-stock` starts from a webhook named `warehouse` and a
// manual entry named `on-demand` — names that are NOT their types, so a surface
// still printing the type passes no assertion that names a trigger. It lives in
// its own app: the grid and catalogue specs above count what `runsApp`
// declares, and a new automation there would move their numbers.
// ============================================================================

/** A stock sync started two ways, each entry named with a word that is not its type. */
const SYNC_STOCK_AUTOMATION = {
  name: 'sync-stock',
  triggers: [
    { type: 'webhook', method: 'POST', name: 'warehouse' },
    { type: 'manual', name: 'on-demand' },
  ],
  actions: [
    {
      name: 'countStock',
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'async function execute() { return { synced: 42 } }' },
    },
  ],
} as const

/** `runsApp` plus the two-trigger stock sync. */
const triggersApp = {
  ...runsApp,
  name: 'admin-dashboard-automations-triggers-app',
  automations: [...runsApp.automations, SYNC_STOCK_AUTOMATION],
} as const

/** Every run of `sync-stock` the admin history holds, newest first. */
async function syncStockRuns(
  page: Page
): Promise<ReadonlyArray<{ readonly id: string; readonly triggerName?: string }>> {
  const response = await page.request.get(
    `/api/admin/automations/runs?automationName=${SYNC_STOCK_AUTOMATION.name}`
  )
  if (!response.ok()) return []
  return (
    (
      (await response.json()) as {
        readonly items?: ReadonlyArray<{ readonly id: string; readonly triggerName?: string }>
      }
    ).items ?? []
  )
}

/**
 * Start `sync-stock` from its manual entry, as an admin pressing Run does, and
 * return the id of the run it recorded once the history holds it.
 */
async function runSyncStockOnDemand(page: Page): Promise<string> {
  const before = (await syncStockRuns(page)).length
  const started = await page.request.post(
    `/api/automations/${SYNC_STOCK_AUTOMATION.name}/trigger`,
    { data: {} }
  )
  expect(started.ok(), 'the manual entry refused the admin').toBe(true)
  await expect.poll(async () => (await syncStockRuns(page)).length).toBe(before + 1)
  return (await syncStockRuns(page))[0]?.id ?? ''
}

/** Start `sync-stock` from its warehouse webhook, and wait until the run is recorded. */
async function runSyncStockFromWarehouse(page: Page): Promise<void> {
  const before = (await syncStockRuns(page)).length
  const delivered = await page.request.post(
    `/api/automations/${SYNC_STOCK_AUTOMATION.name}/webhook`,
    { data: { sku: 'CHAIR-OAK-01' } }
  )
  expect(delivered.status()).toBe(200)
  await expect.poll(async () => (await syncStockRuns(page)).length).toBe(before + 1)
}

/** The rows of the run-history grid that belong to `sync-stock`. */
function syncStockRows(page: Page) {
  return page
    .getByRole('table', { name: 'Run history' })
    .getByRole('row')
    .filter({ hasText: named(SYNC_STOCK_AUTOMATION.name) })
}

/** ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-001 — the catalogue names every trigger. */
async function expectCatalogueNamesEveryTrigger(page: Page): Promise<void> {
  await page.goto('/_admin/runs?tab=automations')

  // Control: a single-trigger automation's row reads its one trigger, so the
  // catalogue rendered and the column is populated. Read as non-empty rather
  // than as a word: the cell reads the trigger's description
  // (`-READING-007` pins those words), not its type.
  const singleRow = page
    .getByRole('row')
    .filter({ hasText: named('bump-views-on-update') })
    .first()
  await expect(singleRow.locator('td[data-field="triggers"]')).not.toHaveText('')

  // THEN: the two-trigger automation's row names BOTH of its triggers
  const row = page
    .getByRole('row')
    .filter({ hasText: named(SYNC_STOCK_AUTOMATION.name) })
    .first()
  await expect(row).toContainText('warehouse')
  await expect(row).toContainText('on-demand')
}

/** ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-002 — the run page names the trigger that fired. */
async function expectRunPageNamesItsTrigger(page: Page, runId: string): Promise<void> {
  await page.goto(`/_admin/runs/${runId}`)

  // Control: the page is about that run
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    named(SYNC_STOCK_AUTOMATION.name)
  )

  // THEN: the facts card's Trigger value names the entry that started the run,
  // and its type beside it. Read off that fact rather than the whole page: the
  // Data in JSON below is a fact on the wire, not the card's word.
  // The kind is matched without regard to case: the cell reads the trigger's
  // word (`Manual`), not its type (`manual`).
  const trigger = runFact(page, 'Trigger')
  await expect(trigger).toContainText('on-demand')
  await expect(trigger).toContainText(/manual/i)
}

/** ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-003 — the history filters by trigger name. */
async function expectHistoryFiltersByTrigger(page: Page): Promise<void> {
  await page.goto('/_admin/runs')
  await expect(page.getByRole('table', { name: 'Run history' })).toBeVisible()

  // Control: both runs of `sync-stock` are in the unfiltered history
  await expect(syncStockRows(page)).toHaveCount(2)
  await expect(
    page
      .getByRole('table', { name: 'Run history' })
      .getByRole('row')
      .filter({ hasText: named('bump-views-on-update') })
      .first()
  ).toBeVisible()

  // THEN: the trigger filter offers one choice per trigger name the app
  // declares, the name being its value. Read off the value, not the caption:
  // the caption is the readable trigger (`-READING-007`), the value the name
  // the endpoint filters on. It is one of the filters behind Filters.
  const filter = (await openRunFilters(page)).getByRole('combobox', { name: 'Filter by trigger' })
  for (const name of ['warehouse', 'on-demand', 'record', 'webhook']) {
    await expect(filter.locator(`option[value="${name}"]`)).toHaveCount(1)
  }

  // WHEN: the operator picks the manual entry
  const narrowed = page.waitForRequest(
    (req) =>
      req.url().includes('/api/admin/automations/runs') &&
      req.url().includes('triggerName=on-demand')
  )
  await filter.selectOption('on-demand')
  await narrowed

  // THEN: only the run that entry started is left
  await expect(syncStockRows(page)).toHaveCount(1)
  await expect(
    page
      .getByRole('table', { name: 'Run history' })
      .getByRole('row')
      .filter({ hasText: named('bump-views-on-update') })
  ).toHaveCount(0)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: every trigger by name', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-001: the catalogue names every trigger an automation starts on, and a single-trigger automation its one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and a stock sync started by a webhook named
      // `warehouse` and a manual entry named `on-demand`
      await startServerWithSchema(triggersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the catalogue
      // THEN: the stock sync's row names both triggers
      await expectCatalogueNamesEveryTrigger(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-002: a run page names the trigger that started it, by its name as well as its type',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who started the stock sync from its manual entry
      await startServerWithSchema(triggersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const runId = await runSyncStockOnDemand(page)

      // WHEN: the admin opens that run's page
      // THEN: it names `on-demand`, the entry that fired, beside its type
      await expectRunPageNamesItsTrigger(page, runId)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-TRIGGERS-003: the run history filters by trigger name, offering every trigger the app declares',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, a run of the stock sync from each of its two
      // triggers, and a run of a record-triggered automation
      await startServerWithSchema(triggersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await runSyncStockFromWarehouse(page)
      await runSyncStockOnDemand(page)
      await seedOneRun(page)

      // WHEN: the admin narrows the history to the `on-demand` trigger
      // THEN: only the run that trigger started is left
      await expectHistoryFiltersByTrigger(page)
    }
  )
})

// ============================================================================
// EVERY AUTOMATION AND STEP BY THE NAME A PERSON READS
// (ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-011, -PAGE-010, -PAGE-011,
// -DETAIL-014)
//
// The console prints the label the automation or the step declares, and, when it
// declares none, its identifier made readable — `site-visit-digest` reads « Site visit
// digest », `renderInvoice` « Render invoice ». The identifier stays every ADDRESS: the
// filter's option value, the `?automationName=` it forwards, the pause URL.
//
// One labelled automation and one unlabelled one, each with a labelled step
// and an unlabelled camelCase step on the labelled side, so every fallback is
// read once. A third, disabled in config, gives the catalogue its third state
// word. A separate app rather than `runsApp`, whose counts every other spec in
// this file reads.
// ============================================================================

/** The automation that declares a label, and the words it declares. */
const CHASE_QUOTES = { name: 'quote-follow-up', label: 'Chase open quotes' } as const
/** The automation that declares none: it reads as its name made readable. */
const SITE_DIGEST = { name: 'site-visit-digest', reads: 'Site visit digest' } as const

const namingRunsApp = {
  name: 'admin-dashboard-automations-naming-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: CHASE_QUOTES.name,
      label: CHASE_QUOTES.label,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          // No label: reads « Render invoice »
          name: 'renderInvoice',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { pdf: "Q-2026-118.pdf" } }' },
        },
        {
          name: 'markReminded',
          label: 'Mark the quote as chased',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { chased: true } }' },
        },
      ],
    },
    {
      name: SITE_DIGEST.name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'countVisits',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { visits: 14 } }' },
        },
      ],
    },
    {
      name: 'archive-old-quotes',
      label: 'Archive old quotes',
      enabled: false,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'archive',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { archived: 0 } }' },
        },
      ],
    },
  ],
} as const

/** Fire `automation` by its webhook and wait until its run has finished; the run id. */
async function fireAndSettle(page: Page, automation: string): Promise<string> {
  const response = await page.request.post(`/api/automations/${automation}/webhook`, {
    data: { requestedBy: 'ops@halden.example' },
  })
  expect(response.status()).toBeGreaterThanOrEqual(200)
  const body = (await response.json()) as { readonly id?: string }
  expect(body.id, `the ${automation} webhook recorded no run`).toBeDefined()
  const runId = body.id ?? ''
  await expect
    .poll(async () => {
      const detail = await page.request.get(`/api/admin/automations/runs/${runId}`)
      if (!detail.ok()) return 'unread'
      return ((await detail.json()) as { readonly status?: string }).status ?? 'unread'
    })
    .not.toMatch(/^(unread|queued|running)$/)
  return runId
}

/**
 * Assert `cell` holds the console's status badge — the one the run history's
 * Status column draws (ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-003): the
 * cell's own `span`, shadcn's outline Badge framed on all four sides in the
 * border role, with a painted leading dot. Read as painted colour and drawn
 * geometry, never class names (see -DATATABLE-003 for why).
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

/** The drawn shape of a badge — what makes two badges the SAME badge. */
const badgeShape = (cell: Locator) =>
  cell.locator(':scope > span').evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      height: Math.round((node as HTMLElement).getBoundingClientRect().height),
      radius: style.borderTopLeftRadius,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      dotWidth: getComputedStyle(node, '::before').width,
    }
  })

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS: every automation and step by the name a person reads', () => {
  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DATATABLE-011: the history Automation column and the automation filter name each automation by its label, else its name made readable, while the filter still forwards the name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and one finished run of each automation — the one
      // that declares a label and the one that declares none
      await startServerWithSchema(namingRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await fireAndSettle(page, CHASE_QUOTES.name)
      await fireAndSettle(page, SITE_DIGEST.name)

      // WHEN: the admin opens the run history
      await page.goto('/_admin/runs')
      const history = page.getByRole('table', { name: 'Run history' })
      await expect(history).toBeVisible()

      // THEN: the Automation column reads the declared label, and the
      // unlabelled automation's name made readable
      await expect(
        history.getByRole('cell', { name: CHASE_QUOTES.label, exact: true })
      ).toHaveCount(1)
      await expect(history.getByRole('cell', { name: SITE_DIGEST.reads, exact: true })).toHaveCount(
        1
      )

      // AND: no cell prints either identifier (case-sensitive patterns)
      await expect(
        history.getByRole('cell', { name: /quote-follow-up|site-visit-digest/ })
      ).toHaveCount(0)

      // AND: the automation filter offers the same words, and keeps the name as
      // each option's value
      const filter = page.getByRole('combobox', { name: 'Filter by automation' })
      await expect(filter.locator('option', { hasText: CHASE_QUOTES.label })).toHaveAttribute(
        'value',
        CHASE_QUOTES.name
      )
      await expect(filter.locator('option', { hasText: SITE_DIGEST.reads })).toHaveAttribute(
        'value',
        SITE_DIGEST.name
      )
      await expect(
        filter.locator('option', { hasText: /quote-follow-up|site-visit-digest/ })
      ).toHaveCount(0)

      // WHEN: the admin picks the labelled automation by the words it reads
      const filtered = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs?') &&
          req.url().includes(`automationName=${CHASE_QUOTES.name}`)
      )
      await filter.selectOption({ label: CHASE_QUOTES.label })

      // THEN: the history is re-read by the automation's NAME, and narrows to it
      await filtered
      await expect(history.getByRole('cell', { name: SITE_DIGEST.reads, exact: true })).toHaveCount(
        0
      )
      await expect(
        history.getByRole('cell', { name: CHASE_QUOTES.label, exact: true })
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-010: the Automations tab names each automation by its label, else its name made readable, while its actions still address the name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app with a labelled and an unlabelled automation
      await startServerWithSchema(namingRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the catalogue half of the Runs route
      await page.goto('/_admin/runs?tab=automations')
      await expectRunsSubview(page, 'automations')

      // THEN: the Automation column reads the declared label, and the
      // unlabelled automation's name made readable
      const labelled = page.getByRole('cell', { name: CHASE_QUOTES.label, exact: true })
      const unlabelled = page.getByRole('cell', { name: SITE_DIGEST.reads, exact: true })
      await expect(labelled).toHaveCount(1)
      await expect(unlabelled).toHaveCount(1)

      // AND: no cell prints an identifier (case-sensitive pattern)
      await expect(
        page.getByRole('cell', { name: /quote-follow-up|site-visit-digest|archive-old-quotes/ })
      ).toHaveCount(0)

      // WHEN: the admin pauses the unlabelled automation from its row
      const row = page.getByRole('row').filter({ has: unlabelled })
      const pauseCall = page.waitForRequest(
        (req) =>
          req.method() === 'POST' &&
          req.url().endsWith(`/api/admin/automations/${SITE_DIGEST.name}/pause`)
      )
      await clickRowAction(row, 'Pause')
      const confirm = page.getByRole('alertdialog', { name: 'Pause this automation?' })
      await confirm.getByRole('button', { name: 'Pause', exact: true }).click()

      // THEN: the write addressed the automation by its name, and the row,
      // still read by its words, now says it is paused
      await pauseCall
      await expect(row).toContainText('Paused')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-PAGE-011: the Automations tab State column draws the history status badge, in sentence-case words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, one automation active, one paused by an operator, one
      // disabled in config — and one finished run, so the history has a
      // Status badge to compare the State badges with
      await startServerWithSchema(namingRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await fireAndSettle(page, CHASE_QUOTES.name)
      const paused = await page.request.post(`/api/admin/automations/${SITE_DIGEST.name}/pause`)
      expect(paused.status()).toBe(200)

      // CONTROL: the history's Status cell is the badge this criterion copies
      await page.goto('/_admin/runs')
      const statusCell = page
        .getByRole('table', { name: 'Run history' })
        .getByRole('cell', { name: 'Success', exact: true })
        .first()
      await expectStatusBadge(statusCell, 'the history Status cell')
      const statusShape = await badgeShape(statusCell)

      // WHEN: the admin opens the catalogue
      await page.goto('/_admin/runs?tab=automations')
      await expectRunsSubview(page, 'automations')

      // THEN: each state reads its sentence-case word, inside the same
      // outline-dot badge, drawn to the same shape as the Status badge
      for (const word of ['Active', 'Paused', 'Disabled in config']) {
        const cell = page.getByRole('cell', { name: word, exact: true })
        await expect(cell, word).toHaveCount(1)
        await expectStatusBadge(cell, `the ${word} State cell`)
        expect(await badgeShape(cell), `the ${word} badge is not the Status badge`).toEqual(
          statusShape
        )
      }

      // AND: the raw state vocabulary reaches no cell
      await expect(page.getByRole('cell', { name: /^(active|paused|disabled)$/ })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUTOMATIONS-RUNS-DETAIL-014: the run page’s heading names the automation and each step by its label, else its name made readable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, a finished run of the labelled automation — whose
      // first step declares no label and whose second does — and one of the
      // unlabelled automation
      await startServerWithSchema(namingRunsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const chaseRun = await fireAndSettle(page, CHASE_QUOTES.name)
      const digestRun = await fireAndSettle(page, SITE_DIGEST.name)

      // WHEN: the admin opens the labelled automation's run
      await page.goto(`/_admin/runs/${chaseRun}`)

      // THEN: the heading reads the declared label
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(CHASE_QUOTES.label)

      // AND: each step reads its own label, else its name made readable
      const rail = page.getByRole('region', { name: 'Steps', exact: true })
      const stations = rail.getByTestId('run-step')
      await expect(stations).toHaveCount(2)
      await expect(stations.filter({ hasText: 'Render invoice' })).toHaveCount(1)
      await expect(stations.filter({ hasText: 'Mark the quote as chased' })).toHaveCount(1)

      // AND: no station prints a step's identifier (case-sensitive pattern)
      await expect(stations.filter({ hasText: /renderInvoice|markReminded/ })).toHaveCount(0)

      // WHEN: the admin opens the unlabelled automation's run
      await page.goto(`/_admin/runs/${digestRun}`)

      // THEN: the heading reads its name made readable, and its one
      // unlabelled step reads the same way
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(SITE_DIGEST.reads)
      await expect(rail.getByTestId('run-step').filter({ hasText: 'Count visits' })).toHaveCount(1)
      await expect(rail.getByTestId('run-step').filter({ hasText: /countVisits/ })).toHaveCount(0)
    }
  )
})
