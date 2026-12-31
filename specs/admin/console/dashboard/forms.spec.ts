/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Data-tab Submissions page** — the
 * operational form-submissions inbox in the pure data console at
 * `/_admin/submissions` (US-ADMIN-CONSOLE-DASHBOARD-FORMS).
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/forms.md
 * Source: src/admin/config/pages/data/forms.ts
 *
 * The sidebar's auto-expanded Submissions disclosure is the authoritative form list, so
 * the page draws no form picker rail of its own. A bare `/_admin/submissions` (app with
 * ≥1 form) 302-REDIRECTS to the FIRST declared form's inbox
 * (`/_admin/submissions/{first}`), and the selected form's `admin-form-submissions`
 * island mounts FULL-WIDTH — no left rail, no "Choisir an item" pick prompt. Form
 * selection happens in the SIDEBAR (the Submissions disclosure's child links,
 * `data-nav-submissions-{name}`). An app with NO forms keeps the whole-page empty state
 * (no redirect). The inbox reads the admin forms-submissions API — record DATA, no
 * config editing: list GET /api/admin/forms/:formName/submissions
 *   detail GET /api/admin/forms/:formName/submissions/:submissionId
 *   export GET /api/admin/forms/:formName/submissions/export?format=csv
 */

import { readFile } from 'node:fs/promises'
import { expectNoSkippedHeadingLevel } from '@/specs/admin/_heading-outline'
import { phoneItems } from '@/specs/admin/_items'
import {
  expectGridFlowsInContentColumn,
  expectHeaderHeldThroughContentScroll,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

const formsApp = {
  name: 'admin-dashboard-forms-app',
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
      name: 'quiet',
      title: 'Quiet',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
} as const

/**
 * `-021`: the forms app with its contact form saying what it is for, as the
 * blog template's comment form does; `quiet` still declares nothing.
 */
const describedFormsApp = {
  ...formsApp,
  name: 'admin-dashboard-forms-described-app',
  forms: [
    {
      ...formsApp.forms[0],
      description: 'Questions about a quote, sent from the contact page.',
    },
    formsApp.forms[1],
  ],
} as const

/**
 * `-023` / `-024`: the forms app with two automations each contact submission
 * starts, one on the form and one on the lead it writes. Same tables as
 * `formsApp`, so a reboot onto it migrates nothing.
 */
const triagedFormsApp = {
  ...formsApp,
  name: 'admin-dashboard-forms-triaged-app',
  automations: [
    {
      name: 'acknowledge-enquiry',
      trigger: { type: 'form', form: 'contact' },
      actions: [
        {
          name: 'noop',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { ok: true } }' },
        },
      ],
    },
    {
      name: 'route-new-lead',
      trigger: { type: 'record', table: 'leads', events: ['create'] },
      actions: [
        {
          name: 'noop',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { ok: true } }' },
        },
      ],
    },
  ],
} as const

/** The inbox grid of the open form. */
const inboxGrid = (page: Page) => page.getByRole('table', { name: 'Submissions' })

/** The inbox rows, one per submission. */
const inboxRows = (page: Page) => inboxGrid(page).locator('tbody tr[data-row-id]')

/**
 * `-023`: the inbox's triage columns — Status, Received, Submitter and
 * Answers — each drawn once.
 */
async function expectTriageColumns(page: Page): Promise<void> {
  for (const column of ['Status', 'Received', 'Submitter', 'Answers']) {
    await expect(
      inboxGrid(page).getByRole('columnheader', { name: column, exact: true })
    ).toHaveCount(1)
  }
}

/**
 * `-024`: the drawer of a submission counts the runs it started and leads to
 * what it created. « Open the record » lands on the lead it wrote; back in the
 * inbox, « See its runs » lands on Runs narrowed to that submission, whose
 * history holds exactly the runs its `_admin.runCount` counts, each named by
 * its automation's label. The ids and the automations are the submission
 * read's, so the page is compared with the wire rather than restated.
 */
async function expectDrawerLeadsToWhatItStarted(page: Page, submissionId: string): Promise<void> {
  const detail = (await (
    await page.request.get(`/api/admin/forms/contact/submissions/${submissionId}`)
  ).json()) as {
    readonly _admin: {
      readonly linkedRecord?: { readonly table: string; readonly id: string } | null
      readonly runCount?: number
      readonly runs?: ReadonlyArray<{ readonly id: string; readonly automation: string }>
    }
  }
  const record = detail._admin.linkedRecord
  expect(record?.table).toBe('leads')
  expect(detail._admin.runs).toHaveLength(2)
  const runCount = detail._admin.runCount ?? detail._admin.runs!.length

  const openDrawer = async () => {
    await inboxRows(page).first().getByRole('cell').nth(1).click()
    await expect(recordSheet(page)).toBeVisible()
  }
  await openDrawer()
  // The drawer counts the runs the submission started, and names none of them:
  // their names and statuses are read on Runs, through See its runs.
  const startedRuns = recordSheet(page)
    .getByText('Runs it started', { exact: true })
    .locator('xpath=following-sibling::*[1]')
  await expect(startedRuns).toHaveText(String(runCount))
  for (const run of detail._admin.runs!) {
    await expect(recordSheet(page)).not.toContainText(run.automation)
  }

  await recordSheet(page).getByRole('button', { name: 'Open the record', exact: true }).click()
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/_admin/records/leads' && url.searchParams.get('record') === record!.id
  )

  await page.goBack()
  await expect(page).toHaveURL(/\/_admin\/submissions\/contact/)
  // The sheet reopens from the address the inbox kept (`?record=…&drawer=…`).
  await expect(recordSheet(page)).toBeVisible()
  await recordSheet(page).getByRole('button', { name: 'See its runs', exact: true }).click()
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/_admin/runs' &&
      url.searchParams.get('automation-runs-filter.submissionId') === submissionId
  )
  const history = page.getByRole('table', { name: 'Run history' })
  await expect(history.locator('tbody tr')).toHaveCount(runCount)
  // Runs names an automation by its name made readable (`route-new-lead`
  // reads `Route new lead`), as every console page does.
  for (const run of detail._admin.runs!) {
    const readable = run.automation.replace(/-/g, ' ')
    await expect(history).toContainText(readable.charAt(0).toUpperCase() + readable.slice(1))
  }
}

/**
 * `-010`: the header of an exported selection: the inbox's four columns by id,
 * a nested column's path with its dots as underscores (`_admin.submitter`
 * exports as `_admin_submitter`).
 */
const INBOX_EXPORT_HEADER = 'status,submittedAt,_admin_submitter,_admin_answersPreview'

/** `admin.forms.blurbForm`, the line a form declaring no description keeps. */
const GENERIC_FORM_BLURB = 'What people sent through this form. Open a submission to read it.'

/** The lines drawn beside the page's `h1`, under it. */
const headerLines = (page: Page) =>
  page.getByRole('heading', { level: 1 }).locator('xpath=..').locator('p')

/**
 * A joinery's public quote request, in two sections — who is asking, then the
 * project — as the form's `fieldGroups` declare them. Its answers are stored
 * with the submission, in no table.
 */
const quoteRequestApp = {
  name: 'atelier-nord-quote-request',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  forms: [
    {
      id: 1,
      name: 'quote-request',
      title: 'Quote request',
      access: { require: 'all' },
      submitTo: { storeSubmission: true },
      fieldGroups: [
        { label: 'Contact', fields: ['name', 'email'] },
        { label: 'Project', fields: ['project_type', 'description'] },
      ],
      fields: [
        {
          kind: 'standalone',
          name: 'name',
          inputType: 'short-text',
          label: 'Name',
          required: true,
        },
        { kind: 'standalone', name: 'email', inputType: 'email', label: 'Email', required: true },
        {
          kind: 'standalone',
          name: 'project_type',
          inputType: 'select',
          label: 'Project type',
          options: [
            { value: 'Cuisine', label: 'Cuisine' },
            { value: 'Dressing', label: 'Dressing' },
          ],
        },
        {
          kind: 'standalone',
          name: 'description',
          inputType: 'long-text',
          label: 'Describe your project',
          required: true,
        },
      ],
    },
  ],
} as const

/**
 * The same quote request, titled through the app's translations — « Quote
 * request » in English, « Demande de devis » in French — beside a `contact`
 * form titled in plain words. The console names each form by its title in the
 * operator's language, never by its identifier or its raw `$t:` key (`-017`).
 */
const bilingualQuoteApp = {
  ...quoteRequestApp,
  name: 'atelier-nord-bilingual-quotes',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'form.quote.title': 'Quote request' },
      fr: { 'form.quote.title': 'Demande de devis' },
    },
  },
  forms: [
    {
      ...quoteRequestApp.forms[0],
      title: '$t:form.quote.title',
    },
    {
      id: 2,
      name: 'contact',
      title: 'Contact',
      submitTo: { storeSubmission: true },
      fields: [
        { kind: 'standalone', name: 'email', inputType: 'email', label: 'Email', required: true },
      ],
    },
  ],
} as const

/**
 * Send one quote request as the public form does, failing loudly. `from` is the
 * visitor's address as a declared proxy forwards it: a form takes ten answers
 * per address a minute, so a busy week's requests come from several.
 */
async function sendQuoteRequest(page: Page, name: string, from?: string): Promise<void> {
  const sent = await page.request.post('/api/forms/quote-request/submissions', {
    ...(from === undefined ? {} : { headers: { 'X-Forwarded-For': from } }),
    data: {
      name,
      email: 's.garnier@example.com',
      project_type: 'Dressing',
      description: 'Dressing sous pente dans la chambre parentale, environ 3 m de long.',
    },
  })
  expect(sent.status(), await sent.text()).toBeLessThan(300)
}

/** The forwarded address of the `index`-th client of a busy week: ten clients per address. */
const visitorAddress = (index: number): string => `198.51.100.${String(Math.floor(index / 10) + 1)}`

/** The inbox grid's bottom bar, where the grid counts what it lists. */
const inboxBottomBar = (page: Page) => page.locator('nav[data-slot="data-table-pagination"]')

/**
 * The count in that bar alone ("26 submissions", "26 réponses"). The bar also
 * carries the inbox's caption, which itself says "the 25 most recent", so a
 * claim about the count reads the count and not the whole bar.
 */
const inboxCount = (page: Page) =>
  inboxBottomBar(page).getByText(/^\d+ (?:submissions?|réponses?)$/)

// An app that declares NO forms — Submissions is then not a destination at all:
// the page is not registered, so `/_admin/submissions` answers the console's 404.
// `leads` mirrors formsApp's `leads` (email + message) so that when the
// regression boots this app SECOND against the reused per-test DB it is a no-op
// migration — declaring fewer columns would trigger a destructive DROP COLUMN at
// startup (startServerWithSchema isolates per-test, not per-call).
const noFormsApp = {
  name: 'admin-dashboard-forms-empty-app',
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
} as const

/**
 * The submission's detail sheet. Found by its role alone: the sheet is named
 * after the submission it holds (`-018`), so a name would pin one submission.
 */
const recordSheet = (page: Page) => page.getByRole('dialog')

// Seed one submission so the Data list and detail have a row to render.
// The public submit endpoint is `POST /api/forms/:name/submissions` (forms.ts).
async function seedOneSubmission(page: Page): Promise<void> {
  await page.request.post('/api/forms/contact/submissions', {
    data: { email: 'visitor@example.com', message: 'Bonjour' },
  })
}

/**
 * How many submissions the flow geometry needs in the inbox.
 *
 * Read together with the 600px viewport `-009` sets: the two are one control,
 * and neither is a magic number on its own. A submission is one POST, so the
 * seed is cheap here — the short console is what keeps the count small enough
 * to read at a glance while still putting the last ones past the fold.
 */
const FILL_SUBMISSION_COUNT = 12

/** Seed `count` distinct submissions into the `contact` form. */
async function seedSubmissions(page: Page, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await page.request.post('/api/forms/contact/submissions', {
      data: {
        email: `visitor-${String(index).padStart(2, '0')}@example.com`,
        message: `Bonjour ${String(index)}`,
      },
    })
  }
}

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-FORMS — the GLOBAL Data-tab Submissions PAGE.
//
// The same submissions inbox, reached from the top-level Data tab
// (`/_admin/submissions`). The sidebar's auto-expanded Submissions disclosure is the
// authoritative form list. A bare `/_admin/submissions` (app with ≥1 form)
// 302-REDIRECTS to the FIRST declared form's inbox (`/_admin/submissions/{first}`), and
// the selected form's `admin-form-submissions` island (submissions list + detail
// panel honoring `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` + CSV export) mounts
// FULL-WIDTH — no left rail, no "Choose an item" pick prompt. Form selection
// happens in the SIDEBAR (the Submissions disclosure child links).
// ============================================================================

/**
 * The two halves of a form's route, and the `?tab=` value addressing each.
 *
 * Inbox FIRST: the metrics above the feed would push it below the fold on every visit.
 */
const FORMS_TABS = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'insights', label: 'Insights' },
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
async function expectFormsSubview(
  page: Page,
  openId: (typeof FORMS_TABS)[number]['id']
): Promise<void> {
  const strip = page.getByRole('tablist', { name: 'Submissions sub-views' })
  for (const { id, label } of FORMS_TABS) {
    await expect(strip.getByRole('tab', { name: label })).toHaveAttribute(
      'aria-selected',
      id === openId ? 'true' : 'false'
    )
  }
}

/** The vertical middle of a bounding box, to tell two boxes share a line. */
const verticalCentre = (box: { y: number; height: number } | null): number =>
  (box?.y ?? 0) + (box?.height ?? 0) / 2

test.describe('US-ADMIN-CONSOLE-DASHBOARD-FORMS: global Data-tab Submissions page (full-width submissions inbox)', () => {
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-001: /_admin/submissions 302-redirects to the first form inbox full-width (no in-pane rail, no pick prompt)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares two forms (`contact` then `quiet`)
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the bare global Data-tab Submissions page
      await page.goto('/_admin/submissions')

      // THEN: it 302-redirects to the FIRST declared form's inbox and mounts that
      // form's submissions inbox FULL-WIDTH
      await expect(page).toHaveURL('/_admin/submissions/contact')
      await expect(page.getByRole('table', { name: 'Submissions' })).toBeVisible()

      // AND: the authoritative form list is the sidebar's auto-expanded Submissions
      // disclosure, asserted positively below.

      // AND: the Submissions sidebar row is the active row (URL-derived through the redirect)
      await expect(
        page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-submissions')
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-009: the submissions grid follows its rows — it owns no scroller of its own, and scrolling the page reaches the last submission and the pager',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the submissions surface, with more submissions than
      // a short console shows at once. The seed and the short viewport are the
      // control: with one submission nothing is past the fold, and "the pager
      // is reachable" is satisfied for free.
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedSubmissions(page, FILL_SUBMISSION_COUNT)
      await page.setViewportSize({ width: 1440, height: 600 })

      // WHEN: the admin opens it
      await page.goto('/_admin/submissions')
      const table = page.getByRole('table', { name: 'Submissions' })
      await expect(table).toBeVisible()
      await expect
        .poll(async () => await table.getByRole('row').count(), {
          message: 'the seeded submissions never reached the inbox',
        })
        .toBeGreaterThan(FILL_SUBMISSION_COUNT)

      // THEN: the inbox is as tall as its rows, and scrolling the page around
      // it brings the last submission and the pager whole into view
      await expectGridFlowsInContentColumn(page, {
        grid: table,
        lastRow: table.locator('tbody tr[data-row-id]').last(),
        pager: page.locator('[data-pagination]').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-020: the submissions’ column heads stay on screen while the page scrolls the submissions under them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same seeded inbox on a short console
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedSubmissions(page, FILL_SUBMISSION_COUNT)
      await page.setViewportSize({ width: 1440, height: 600 })
      await page.goto('/_admin/submissions')
      const table = page.getByRole('table', { name: 'Submissions' })
      await expect(table.locator('tbody tr[data-row-id]')).toHaveCount(FILL_SUBMISSION_COUNT)

      // WHEN: the operator scrolls the page down by four hundred pixels
      // THEN: the submissions travel up and the column heads stay above them
      await expectHeaderHeldThroughContentScroll({
        grid: table,
        header: table.locator('thead'),
        firstRow: table.locator('tbody tr[data-row-id]').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-022: the note that the inbox lists the 25 most recent submissions sits in the grid’s footer, on the pager’s line after the count, and describes the table',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form's inbox holding more submissions than one page
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedSubmissions(page, FILL_SUBMISSION_COUNT)
      await page.setViewportSize({ width: 1440, height: 900 })

      // WHEN: the admin opens it
      await page.goto('/_admin/submissions/contact')
      const table = page.getByRole('table', { name: 'Submissions' })
      await expect(table).toBeVisible()
      const footer = page.locator('nav[data-slot="data-table-pagination"]')
      const count = footer.getByText(/^\d+ submissions?$|\d+–\d+ of \d+/)
      await expect(count).toBeVisible()

      // THEN: the note is drawn once — not a loose paragraph under the grid
      const note = page.getByText(/^The 25 newest answers\./)
      await expect(note).toHaveCount(1)
      await expect(note).toBeVisible()

      // AND: on the footer's line, after the count it qualifies
      const noteBox = await note.boundingBox()
      const countBox = await count.boundingBox()
      expect(
        Math.abs(verticalCentre(noteBox) - verticalCentre(countBox)),
        'the note shares the count’s line'
      ).toBeLessThanOrEqual(4)
      expect(noteBox?.x ?? 0, 'the note follows the count').toBeGreaterThan(countBox?.x ?? 0)

      // AND: a screen reader hears it with the inbox, as the table's description
      await expect(table).toHaveAccessibleDescription(/^The 25 newest answers\./)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-002: selecting a form from the sidebar disclosure mounts its submissions inbox (over the submissions API)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the SECOND declared form's inbox (`quiet`), with the
      // Submissions sidebar disclosure auto-expanded. One submission seeded into the
      // `contact` form, which is the form NOT on screen.
      //
      // ─── WHY THE ADMIN STARTS ON THE OTHER FORM ───
      //
      // A click on the entry for the surface already shown is a deliberate no-op: a
      // same-URL swap would re-fetch the identical partial and silently undo whatever
      // the reader had just done. Selecting a form you are not on is the gesture the
      // criterion is about, and it is the one that moves the console.
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      await page.goto('/_admin/submissions/quiet')
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      // Hydration barrier: arming the wait below only measures the CLICK once
      // the surface on screen has finished its own mount fetch.
      await expect(dataNav.getByTestId('data-nav-submissions-quiet')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the admin selects the OTHER form from the SIDEBAR disclosure child
      // list
      const submissionsLoad = page.waitForRequest((req) =>
        /\/api\/admin\/forms\/contact\/submissions(\?|$)/.test(req.url())
      )
      await dataNav.getByTestId('data-nav-submissions-contact').click()

      // THEN: the URL tracks the selection and the submissions inbox mounts FULL-WIDTH + loads its rows
      await expect(page).toHaveURL('/_admin/submissions/contact')
      await submissionsLoad
      await expect(
        page.getByRole('table', { name: 'Submissions' }).getByRole('row')
      ).not.toHaveCount(0)

      // AND: the selected sidebar child link is the active one (URL-derived).
      await expect(dataNav.getByTestId('data-nav-submissions-contact')).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-003: an app with no forms has no Submissions destination — the page answers 404 and the sidebar offers no Submissions row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares tables but no forms at all
      await startServerWithSchema(noFormsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Submissions address directly
      const submissions = await page.goto('/_admin/submissions')

      // THEN: it answers exactly what an undeclared address answers
      expect(submissions?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console still serves — its Records row proves the sidebar
      // rendered (folded in its Data group, so present rather than visible) —
      // and offers no row leading to the absent page
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-records')).toHaveCount(1)
      await expect(page.getByTestId('data-nav-submissions')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-004: the selected form page breadcrumb reads Admin Dashboard Forms App / Submissions / {form}',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who deep-links a form's global Data-tab inbox
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the contact form's submissions page renders
      await page.goto('/_admin/submissions/contact')

      // THEN: the breadcrumb anchors the page brand-home → Submissions → form
      // (the home crumb is the brand label, title-cased from the app name; deep pages
      // carry no intermediate "Data" crumb)
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(
        breadcrumb.getByRole('link', { name: 'Admin Dashboard Forms App' })
      ).toHaveAttribute('href', '/_admin')
      await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
      await expect(breadcrumb.getByRole('link', { name: 'Submissions' })).toHaveAttribute(
        'href',
        '/_admin/submissions'
      )
      await expect(breadcrumb).toContainText(/contact/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-005: a form route carries a sub-view strip whose halves are Inbox and Insights, opens on the Inbox, and puts Open form in the page toolbar row, with Export to CSV beside it only once the form has a submission',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form's inbox
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the form route renders with no `?tab=`
      await page.goto('/_admin/submissions/contact')

      // THEN: one strip, named for the subject and addressed BY NAME — a panel
      // body may carry a tab set of its own, which an unscoped locator resolves.
      const subviews = page.getByRole('tablist', { name: 'Submissions sub-views' })
      await expect(subviews).toBeVisible()
      await expect(subviews).toHaveCount(1)

      // AND: INBOX is the default half. Metrics ABOVE the feed would push it below the
      // fold on every visit — the wrong trade for a figure most readings never need. An
      // operator opens a form's surface to read what came in.
      await expectFormsSubview(page, 'inbox')
      await expect(page.getByRole('table', { name: 'Submissions' })).toBeVisible()

      // AND: the page-level controls sit in the toolbar row — the band between
      // the chrome bar and the body. Both belong to the PAGE rather than to the
      // grid: one leaves for the live form, the other exports the whole feed.
      // The grid's own controls stay inside the grid, which is what keeps the
      // two kinds of affordance distinguishable.
      const toolbar = page.getByTestId('admin-toolbar-row')
      await expect(toolbar).toBeVisible()
      await expect(toolbar.getByRole('link', { name: 'Open form' })).toBeVisible()

      // AND: an empty inbox offers no export. A download of nothing is a
      // control with no outcome. `Open form` visible above is the control: the
      // toolbar rendered, so the absence is the gate and not a missing row.
      await expect(toolbar.getByRole('button', { name: 'Download a copy' })).toHaveCount(0)

      // WHEN: the form receives its first submission and the inbox is reloaded
      await seedOneSubmission(page)
      await page.goto('/_admin/submissions/contact')

      // THEN: Export to CSV joins Open form in the toolbar row
      await expect(toolbar.getByRole('link', { name: 'Open form' })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Download a copy' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-006: ?tab=insights opens the Insights half on the figures the endpoint measures — and a single-page form reads drop-off as not applicable, with no unmeasured figure on the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin, and one submission so the measured figures have
      // something real behind them. `contact` declares no steps: a single page.
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)

      // WHEN: the admin follows a link naming the Insights half
      const response = await page.goto('/_admin/submissions/contact?tab=insights')

      // THEN: the route answers and the strip follows the URL rather than its own
      // default. Asserted on BOTH triggers by the helper, so a strip that ignored
      // `?tab=` and opened on the Inbox cannot pass.
      expect(response?.status()).toBe(200)
      await expectFormsSubview(page, 'insights')
      await expect(page.getByRole('table', { name: 'Submissions' })).toHaveCount(0)

      // AND: the figures the endpoint actually measures are tiles.
      const metrics = page.getByRole('region', { name: 'Form metrics' })
      await expect(metrics).toBeVisible()
      await expect(metrics.getByText('Submissions', { exact: true })).toBeVisible()
      await expect(metrics.getByText('Completion rate')).toBeVisible()

      // AND: drop-off is answered for what this form IS — a single page has no
      // step to drop off at, so the figure is not applicable rather than "not
      // measured", which would promise a measurement that could exist.
      await expect(page.getByText('Not applicable: single-page form')).toBeVisible()

      // AND: the figures the endpoint returns as placeholders are not on the
      // page at all — not as a tile reading 0 (a false claim) and not as a word
      // either. The page shows what was measured; it is not a list of what was
      // not. The handler returns a literal 0 for the average completion time and a
      // documented placeholder 0 for attachments; nothing measures a conversion rate.
      for (const unmeasured of ['Average completion time', 'Attachments', 'Conversion rate']) {
        await expect(page.getByText(unmeasured, { exact: true })).toHaveCount(0)
      }
      await expect(page.getByRole('region', { name: 'Figures not measured yet' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-007: the form route is served under the /_admin mount, and a ?tab= outside the declared set clamps to the Inbox rather than 404ing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the form route renders
      await page.goto('/_admin/submissions/contact')

      // THEN: the surface is the MOUNTED one. `/forms/contact` unprefixed belongs
      // to the host app — and on THIS app it is a real, public form route — so a
      // console page answering there would shadow the operator's own surface.
      //
      // Read over the WHOLE page rather than over the sidebar. The preset writes
      // MOUNT-RELATIVE hrefs everywhere, not only in the aside — the breadcrumb and the
      // toolbar row go through the same rebase at boot — so a path that escaped that
      // pass in the page BODY would be invisible to an aside-only reading.
      //
      // Scoped to ROOT-RELATIVE hrefs, deliberately. This surface carries two
      // intentional exits — "Open form", and the chrome's open-the-site link —
      // and both are ABSOLUTE urls, which is what makes them legible as
      // departures rather than as console navigation. A root-relative path is a
      // claim about the console's own address space; that claim is what is
      // pinned.
      await expect(page).toHaveURL('/_admin/submissions/contact')
      const hrefs = await page
        .locator('a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      // Control: there were links to judge, and some of them are the console's
      // own — without it the filter below passes on a page that rendered no
      // navigation at all.
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/_admin')).length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
        []
      )

      // AND: a stale or hand-typed `?tab=` clamps to the declared default. 404
      // here would break every `?tab=` bookmark the day a tab id is renamed.
      const clamped = await page.goto('/_admin/submissions/contact?tab=no-such-half')
      expect(clamped?.status()).toBe(200)
      await expectFormsSubview(page, 'inbox')
      await expect(page.getByRole('table', { name: 'Submissions' })).toBeVisible()
    }
  )

  // ==========================================================================
  // Row selection on a SYSTEM-source grid.
  //
  // The submissions inbox is not bound to a DB table — its rows come from
  // `GET /api/admin/forms/:form/submissions`, a read endpoint. Most of the
  // grid's configurable surface is gated on `!isSystemSource` for that reason
  // (inline edit, the typed create modal), so "selection
  // works here too" is a claim worth measuring rather than inheriting from the
  // records grid next door: a checkbox column that only appeared on DB-bound
  // grids would leave this one with a selection bar and nothing to select.
  //
  // The collision is the same one the records grid has: this grid ALREADY
  // carries `onRowClick: openDrawer`, so a tick must not open the detail panel.
  //
  // Deliberately NOT asserted: a bulk delete. `POST …/submissions/_bulk` is a bulk READ
  // — there is no bulk delete behind it — so the config ships the export half alone.
  // Pinning the absence of the other half would pin a decision rather than a behaviour.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-008: the submissions inbox carries row checkboxes, a tick does not open the detail drawer, Export selected appears on the first tick, and a row click opens a drawer labelled and dated as the grid is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form inbox holding one submission
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      await page.goto('/_admin/submissions/contact')
      const inbox = page.getByRole('table', { name: 'Submissions' })
      await expect(inbox.locator('tbody tr[data-row-id]')).toHaveCount(1)

      // THEN: the row carries a checkbox, and the header the select-all that
      // only `mode: 'multiple'` draws
      const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
      await expect(rowCheckbox).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'Select all rows' })).toBeVisible()

      // AND: no export of a selection is drawn with nothing selected — the
      // selection bar holding it appears in the grid's bottom bar on the first
      // tick (DEC-620)
      const exportSelected = page.getByRole('button', { name: 'Export selected' })
      await expect(exportSelected).toHaveCount(0)

      // WHEN: the operator ticks the row
      await rowCheckbox.click()

      // THEN: the row is selected, the export arms, and the detail drawer stayed
      // SHUT — an operator selecting five submissions to export would otherwise
      // open and re-open a detail panel five times on the way
      await expect(rowCheckbox).toBeChecked()
      await expect(exportSelected).toBeEnabled()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // THEN (control): a click elsewhere on the SAME row still opens the
      // detail drawer. Without it, "no dialog after the tick" is equally
      // satisfied by a drawer this surface can no longer open at all.
      const originRow = inbox.locator('tbody tr[data-row-id]').first()
      // The Received cell is read under its header, found by the header's
      // label: a sortable header's text carries its sort glyph after the
      // label, and columns may follow Received, so neither the header's raw
      // text nor the row's last cell is it
      await expect(inbox.getByRole('columnheader', { name: 'Received', exact: true })).toHaveCount(
        1
      )
      const headerTexts = await inbox.getByRole('columnheader').allInnerTexts()
      const receivedIndex = headerTexts.findIndex(
        (text) => text.replaceAll(/[\s↕↑↓]+/g, ' ').trim() === 'Received'
      )
      expect(receivedIndex, `Received in ${JSON.stringify(headerTexts)}`).toBeGreaterThanOrEqual(0)
      const receivedInGrid = (
        await originRow.getByRole('cell').nth(receivedIndex).innerText()
      ).trim()
      await originRow.getByRole('cell').nth(1).click()
      const drawer = recordSheet(page)
      await expect(drawer).toBeVisible()

      // AND: the drawer speaks the grid's language. Its entries are labelled
      // with the column headers the operator just read — Status, Received —
      // never the raw field keys `status` / `submittedAt`, and the date prints
      // the way the grid prints it rather than as a raw ISO timestamp.
      await expect(drawer.getByText('Status', { exact: true })).toBeVisible()
      await expect(drawer.getByText('Received', { exact: true })).toBeVisible()
      await expect(drawer.getByText('status', { exact: true })).toHaveCount(0)
      await expect(drawer.getByText('submittedAt', { exact: true })).toHaveCount(0)
      expect(receivedInGrid, 'the grid printed no Received date').not.toBe('')
      await expect(drawer).toContainText(receivedInGrid)
      await expect(drawer).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)

      // AND: Escape closes it and puts focus back on the row — the dismiss
      // contract a `dialog` carries and a `region` landmark does not.
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await expect(originRow).toBeFocused()

      // NOT asserted: that the selection survived. The drawer is MODAL, so the
      // grid behind it leaves the accessibility tree and the checkbox resolves
      // to nothing — the reading is unavailable rather than false.
    }
  )

  // Rides the platform capability `APP-CSV-EXPORT-SELECTED-004`
  // (specs/pages/data-components/csv-import-export/export-workflow.spec.ts).
  // `-008` above pins that the button is present and arms; this is the half that
  // says it DOES something.
  //
  // This spec exercises the app's CONFIG, not the capability: the platform tree
  // owns the capability's own coverage, and this one only proves the console's
  // submissions inbox actually consumes it.
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-010: exporting a selection downloads the ticked submission and not the other one, over the inbox columns, its answers masked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form inbox holding TWO submissions. Two rather than
      // one because the criterion is that the SELECTION is honoured, and a
      // single-row feed exports the same file whether it is honoured or ignored.
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      await seedOneSubmission(page)
      await page.goto('/_admin/submissions/contact')

      // CONTROL: the feed really carries two rows. Without it a one-row CSV
      // below would also pass on an inbox that only ever had one submission.
      const inbox = page.getByRole('table', { name: 'Submissions' })
      await expect(inbox.locator('tbody tr[data-row-id]')).toHaveCount(2)

      // WHEN: the operator ticks the first row and exports the selection
      const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
      await rowCheckbox.click()
      await expect(rowCheckbox).toBeChecked()

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: a CSV arrives named after the read endpoint's last segment, so an
      // operator who exported several console grids can tell the files apart
      expect(download.suggestedFilename()).toMatch(/^submissions-\d{4}-\d{2}-\d{2}\.csv$/)

      // AND: it holds the ONE ticked row, over the four columns this inbox
      // renders. The header names the column ids rather than their labels — a
      // nested column's path with its dots as underscores — and the row count
      // is what proves the other submission stayed out.
      const content = await download.path().then((p) => readFile(p!, 'utf-8'))
      const lines = content.trim().split(/\r?\n/)
      expect(lines[0]).toBe(INBOX_EXPORT_HEADER)
      expect(lines).toHaveLength(2)

      // AND: the answers were not revealed, so the row carries the masked
      // preview and none of what was sent
      expect(lines[1]).toContain('•••')
      expect(content).not.toContain('visitor@example.com')
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-011: an admin turns on Reveal answers and the Answers column reads each submission answers, with no column per form field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance that allows body capture, two submissions, the admin.
      await startServerWithSchema(formsApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'ines.garnier@example.com', message: 'Do you offer a non-profit rate?' },
      })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'tomas.rivera@example.com', message: 'Our VAT number is wrong.' },
      })
      await page.goto('/_admin/submissions/contact')
      const inbox = page.getByRole('table', { name: 'Submissions' })
      await expect(inbox.getByRole('row')).toHaveCount(3)

      // Control: until the admin asks, no answer is on the page — opening the
      // inbox is not a reveal.
      await expect(inbox).not.toContainText('non-profit rate')

      // WHEN: the admin turns on Reveal answers.
      await page.getByRole('switch', { name: 'Reveal answers' }).click()

      // THEN: the answers stay in the one Answers column — the form's fields
      // are not columns of their own — and each row's Answers cell reads its
      // own answers, unmasked.
      await expect(inbox.getByRole('columnheader', { name: 'Answers', exact: true })).toHaveCount(1)
      await expect(inbox.getByRole('columnheader', { name: /email/i })).toHaveCount(0)
      await expect(inbox.getByRole('columnheader', { name: /message/i })).toHaveCount(0)
      await expect(inbox).not.toContainText('•••')
      await expect(
        inbox.getByRole('row').filter({ hasText: 'ines.garnier@example.com' })
      ).toContainText('Do you offer a non-profit rate?')
      await expect(
        inbox.getByRole('row').filter({ hasText: 'tomas.rivera@example.com' })
      ).toContainText('Our VAT number is wrong.')
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-012: a read-only viewer has no Reveal answers control and no answer column',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole }) => {
      // GIVEN: body capture allowed, one submission, and a console viewer.
      await startServerWithSchema(formsApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const viewer = await signUp({
        email: 'viewer@example.com',
        password: 'ViewerPass123!',
        name: 'Console Viewer',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await adminSetRole(viewer.user.id, 'admin-viewer')
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'lena.fischer@example.com', message: 'Passport X1234567.' },
      })

      // Control: the admin sees the control on this instance.
      await page.goto('/_admin/submissions/contact')
      await expect(page.getByRole('switch', { name: 'Reveal answers' })).toBeVisible()

      // WHEN: the viewer opens the same inbox.
      await signIn({ email: 'viewer@example.com', password: 'ViewerPass123!' })
      await page.goto('/_admin/submissions/contact')

      // THEN: the submission is listed, the control is absent — not disabled —
      // and no answer column or answer reaches the page.
      const inbox = page.getByRole('table', { name: 'Submissions' })
      await expect(inbox.getByRole('row')).toHaveCount(2)
      await expect(page.getByRole('switch', { name: 'Reveal answers' })).toHaveCount(0)
      await expect(inbox.getByRole('columnheader', { name: /message/i })).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('X1234567')
    }
  )

  // DEC-629: the detail drawer says a submission's status in the inbox's words, and
  // reads the answers the row shows while Reveal answers is on. Both ride the platform
  // capabilities US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS and -SYSTEM-CHANNEL.
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-013: a submission stored as done reads Processed in its detail drawer, drawn as a badge, as its row reads in the inbox',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form inbox holding one submission from the public
      // form, which the instance stores as `done`
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      const listed = await page.request.get('/api/admin/forms/contact/submissions')
      const { items } = (await listed.json()) as { items: ReadonlyArray<{ status: string }> }
      expect(items.map((item) => item.status)).toEqual(['done'])
      await page.goto('/_admin/submissions/contact')
      const row = page
        .getByRole('table', { name: 'Submissions' })
        .locator('tbody tr[data-row-id]')
        .first()

      // Control: the inbox row reads "Processed"
      await expect(row).toContainText('Processed')

      // WHEN: the operator opens the submission
      await row.getByRole('cell').nth(1).click()
      const drawer = recordSheet(page)
      await expect(drawer.getByText('Status', { exact: true })).toBeVisible()

      // THEN: the drawer's status reads the inbox's word, never the stored one,
      // drawn as a badge
      await expect(drawer.locator('[data-field="status"]')).toHaveText('Processed')
      await expect(
        drawer.locator('[data-field="status"] [data-component-type="badge"]')
      ).toHaveText('Processed')
      await expect(drawer.getByText('done', { exact: true })).toHaveCount(0)
    }
  )

  test(
    "ADMIN-DASHBOARD-FORMS-DATA-PAGE-014: with Reveal answers on, the detail drawer shows the submission's answers its row shows, and with it off it shows none",
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance that allows body capture, one submission, the admin
      await startServerWithSchema(formsApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'ines.garnier@example.com', message: 'Do you offer a non-profit rate?' },
      })
      await page.goto('/_admin/submissions/contact')
      const inbox = page.getByRole('table', { name: 'Submissions' })
      const row = inbox.locator('tbody tr[data-row-id]').first()
      const drawer = recordSheet(page)

      // WHEN: the operator opens the submission with the switch off
      await row.getByRole('cell').nth(1).click()
      await expect(drawer.getByText('Status', { exact: true })).toBeVisible()

      // THEN: no answer is in the drawer — opening a submission is not a reveal
      await expect(drawer).not.toContainText('non-profit rate')
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // WHEN: the admin turns on Reveal answers and opens the same submission
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      // Control: the row now carries the answer
      await expect(row).toContainText('Do you offer a non-profit rate?')
      await row.getByRole('cell').nth(1).click()

      // THEN: the drawer shows the answers the row shows
      await expect(drawer).toContainText('Do you offer a non-profit rate?')
      await expect(drawer).toContainText('ines.garnier@example.com')
    }
  )

  // On an instance that does not allow body capture, the drawer's read with Reveal
  // answers on is refused: the drawer says so, asks once, and draws no field over an
  // empty value. The platform rules are APP-PAGES-DRAWER-SYSTEM-CHANNEL-004.
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-015: where body capture is not allowed, opening a submission with Reveal answers on reads it once and says it could not be read, never "undefined"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance that does NOT allow body capture, one submission, the admin
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      const detailStatuses: number[] = []
      page.on('response', (response) => {
        const url = new URL(response.url())
        if (/^\/api\/admin\/forms\/contact\/submissions\/[^/]+$/.test(url.pathname)) {
          detailStatuses.push(response.status())
        }
      })
      await page.goto('/_admin/submissions/contact')
      const row = page
        .getByRole('table', { name: 'Submissions' })
        .locator('tbody tr[data-row-id]')
        .first()
      await expect(row).toContainText('Processed')

      // WHEN: the admin turns on Reveal answers and opens the submission
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      await row.getByRole('cell').nth(1).click()
      const drawer = recordSheet(page)

      // THEN: the drawer says the submission could not be read
      await expect(drawer.getByText('This record couldn’t be read.', { exact: true })).toBeVisible()

      // AND: it draws no field over an empty value, and never "undefined"
      await expect(drawer.getByText('Status', { exact: true })).toHaveCount(0)
      await expect(drawer.getByText('Received', { exact: true })).toHaveCount(0)
      await expect(drawer).not.toContainText('undefined')

      // AND: the refused read was asked once — the wait spans the first retry
      await page.waitForTimeout(2500)
      // 403 OK: an instance policy refusing the reveal of a submission this admin may read — not an access check hiding a record
      expect(detailStatuses).toEqual([403])
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-016: with Reveal answers on, the detail drawer lays the answers out in the form’s own sections, each answer under its question’s label',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a joinery's quote request in two sections — who is asking, then
      // the project — on an instance that allows body capture
      await startServerWithSchema(quoteRequestApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const sent = await page.request.post('/api/forms/quote-request/submissions', {
        data: {
          name: 'Garnier, Sophie',
          email: 's.garnier@example.com',
          project_type: 'Dressing',
          description: 'Dressing sous pente dans la chambre parentale, environ 3 m de long.',
        },
      })
      expect(sent.status(), await sent.text()).toBeLessThan(300)
      await page.goto('/_admin/submissions/quote-request')
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      const row = page
        .getByRole('table', { name: 'Submissions' })
        .locator('tbody tr[data-row-id]')
        .first()
      // Control: the row carries the answers, so the reveal reached the list
      await expect(row).toContainText('s.garnier@example.com')

      // WHEN: the admin opens the submission
      await row.getByRole('cell').nth(1).click()
      const drawer = recordSheet(page)

      // THEN: the answers sit in the form's two sections, in the form's order
      const contact = drawer.getByRole('group', { name: 'Contact' })
      const project = drawer.getByRole('group', { name: 'Project' })
      await expect(contact).toBeVisible()
      await expect(project).toBeVisible()

      // AND: each answer is named by its question's label, in its own section
      await expect(contact.getByRole('term').filter({ hasText: 'Name' })).toBeVisible()
      await expect(contact).toContainText('Garnier, Sophie')
      await expect(contact).toContainText('s.garnier@example.com')
      await expect(
        project.getByRole('term').filter({ hasText: 'Describe your project' })
      ).toBeVisible()
      await expect(project).toContainText('Dressing sous pente dans la chambre parentale')
      await expect(contact).not.toContainText('Dressing sous pente')

      // AND: never the raw question names
      await expect(drawer.getByText('project_type', { exact: true })).toHaveCount(0)
      await expect(drawer.getByText('description', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-017: the Submissions list and the breadcrumb name each form by its title in the operator’s language, never by its identifier or a translation key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a joinery whose quote request is titled through its translations,
      // beside a contact form titled in plain words, and its admin
      await startServerWithSchema(bilingualQuoteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin lists the forms the console reads
      const listed = (await (await page.request.get('/api/admin/forms')).json()) as {
        readonly items: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }

      // THEN: each form carries its title resolved, beside its identifier (the
      // list reads in name order, its cursor's order)
      expect(listed.items.map(({ name, label }) => ({ name, label }))).toEqual([
        { name: 'contact', label: 'Contact' },
        { name: 'quote-request', label: 'Quote request' },
      ])

      // WHEN: the admin opens the quote request's inbox
      await page.goto('/_admin/submissions/quote-request')

      // THEN: the Submissions list names the form by its title, its link and
      // test id keeping the identifier
      const quoteRow = page.getByTestId('data-nav-submissions-quote-request')
      await expect(quoteRow).toHaveText('Quote request')
      await expect(quoteRow).toHaveAttribute('href', '/_admin/submissions/quote-request')

      // AND: the breadcrumb's last crumb names it the same way
      const currentCrumb = page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')
      await expect(currentCrumb).toHaveText('Quote request')

      // AND: no identifier and no raw key reaches either
      const nav = page.getByRole('navigation', { name: 'Console' })
      await expect(nav).not.toContainText('$t:')
      await expect(nav.getByTestId('data-nav-submissions-quote-request')).not.toHaveText(
        'quote-request'
      )

      // WHEN: the operator reads the console in French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/submissions/quote-request')

      // THEN: the list and the breadcrumb read the French title
      await expect(page.getByTestId('data-nav-submissions-quote-request')).toHaveText(
        'Demande de devis'
      )
      await expect(currentCrumb).toHaveText('Demande de devis')
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-018: the submission sheet is titled by the submission — its first text answer when the answers are revealed, else a phrase that gives none away — never “Record details”',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: Sophie Garnier's quote request, on an instance that allows body
      // capture, and its admin
      await startServerWithSchema(bilingualQuoteApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await sendQuoteRequest(page, 'Garnier, Sophie')
      const listed = (await (
        await page.request.get('/api/admin/forms/quote-request/submissions')
      ).json()) as { readonly items: ReadonlyArray<{ readonly id: string }> }
      const id = listed.items[0]?.id ?? ''
      const detail = `/api/admin/forms/quote-request/submissions/${id}`

      // WHEN: the admin reads the submission with its answers, then without
      const revealed = (await (await page.request.get(`${detail}?reveal=true`)).json()) as {
        readonly label?: string
      }
      const hidden = (await (await page.request.get(detail)).json()) as { readonly label?: string }

      // THEN: revealed, it is named by its first text answer; hidden, by a
      // phrase that names no answer — the word and when it arrived, today
      expect(revealed.label).toBe('Garnier, Sophie')
      expect(hidden.label).toMatch(/^Submission · Today \d{2}:\d{2}$/)

      // WHEN: the admin opens it from the inbox with the answers hidden
      await page.goto('/_admin/submissions/quote-request')
      const row = page
        .getByRole('table', { name: 'Submissions' })
        .locator('tbody tr[data-row-id]')
        .first()
      await row.getByRole('cell').nth(1).click()

      // THEN: the sheet's title is the neutral phrase, and it gives no answer away
      const title = recordSheet(page).locator('[data-slot="sheet-title"]')
      await expect(title).toHaveText(/^Submission · Today \d{2}:\d{2}$/)
      await expect(title).not.toContainText('Garnier')
      await page.keyboard.press('Escape')

      // WHEN: the admin turns on Reveal answers and opens it again
      await page.getByRole('switch', { name: 'Reveal answers' }).click()
      await expect(row).toContainText('s.garnier@example.com')
      await row.getByRole('cell').nth(1).click()

      // THEN: the sheet is titled and named by the person who asked
      await expect(page.getByRole('dialog', { name: 'Garnier, Sophie' })).toBeVisible()
      await expect(title).toHaveText('Garnier, Sophie')
      await expect(page.getByRole('dialog', { name: 'Record details' })).toHaveCount(0)
      await page.keyboard.press('Escape')

      // WHEN: the operator reads the console in French, the answers hidden again
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      const french = (await (await page.request.get(detail)).json()) as { readonly label?: string }

      // THEN: the neutral phrase reads in French
      expect(french.label).toMatch(/^Réponse · Aujourd’hui \d{2}:\d{2}$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-019: the inbox counts the submissions its filters match, in the singular for one, and never as records',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a quote request holding one submission, and its admin
      await startServerWithSchema(bilingualQuoteApp, {
        adminBootstrap: ADMIN,
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await sendQuoteRequest(page, 'Garnier, Sophie')

      // WHEN: the admin opens the inbox
      await page.goto('/_admin/submissions/quote-request')
      await expect(
        page.getByRole('table', { name: 'Submissions' }).locator('tbody tr[data-row-id]')
      ).toHaveCount(1)

      // THEN: the bottom bar counts one submission, in the singular
      const bar = inboxBottomBar(page)
      await expect(inboxCount(page)).toHaveText('1 submission')
      await expect(bar).not.toContainText('records')

      // WHEN: 25 more requests arrive — more than the 25 rows the inbox loads
      for (let index = 0; index < 25; index += 1) {
        await sendQuoteRequest(
          page,
          `Client ${String(index).padStart(2, '0')}`,
          visitorAddress(index)
        )
      }
      const listed = (await (
        await page.request.get('/api/admin/forms/quote-request/submissions?limit=25')
      ).json()) as {
        readonly total: number
        readonly items: readonly unknown[]
        readonly resultSummary?: string
      }

      // THEN: the endpoint counts every match, past the page it returns, in a phrase
      expect(listed.total).toBe(26)
      expect(listed.items).toHaveLength(25)
      expect(listed.resultSummary).toBe('26 submissions')

      // AND: the inbox prints that count, not the 25 rows it holds
      await page.reload()
      await expect(inboxCount(page)).toHaveText('26 submissions')

      // WHEN: the operator reads the console in French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.reload()

      // THEN: the count reads in the console's French word for a submission
      await expect(inboxCount(page)).toHaveText('26 réponses')
      await expect(bar).not.toContainText('enregistrements')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the global Data-tab page.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-021: a form that declares a description shows it under its heading in place of the generic line, and a form that declares none keeps the generic line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app whose contact form says what it is for and
      // whose quiet form does not
      await startServerWithSchema(describedFormsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the contact form's inbox
      await page.goto('/_admin/submissions/contact')

      // THEN: under the heading, the form's own description, and only it
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contact')
      await expect(headerLines(page)).toHaveText([describedFormsApp.forms[0].description])

      // WHEN: the admin opens the quiet form's inbox
      await page.goto('/_admin/submissions/quiet')

      // THEN: a form that declares nothing keeps the generic line
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quiet')
      await expect(headerLines(page)).toHaveText([GENERIC_FORM_BLURB])
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-023: the inbox shows who sent each submission and a preview of its first answers beside Status and Received, the answers masked until the admin reveals them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance that allows body capture and one submission the
      // signed-in admin sent through the contact form
      await startServerWithSchema(formsApp, {
        adminBootstrap: ADMIN,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'ines.garnier@example.com', message: 'Do you offer a non-profit rate?' },
      })

      // WHEN: the admin opens the inbox
      await page.goto('/_admin/submissions/contact')

      // THEN: the grid reads Status, Received, Submitter and Answers
      await expectTriageColumns(page)
      const row = inboxRows(page).first()

      // AND: the row names its sender as their account reads
      await expect(row).toContainText(ADMIN.name)

      // AND: the answers are masked — the form's labels are there, what was
      // sent is not
      await expect(row).toContainText('•••')
      await expect(inboxGrid(page)).not.toContainText('non-profit rate')

      // WHEN: the admin reveals the answers
      await page.getByRole('switch', { name: 'Reveal answers' }).click()

      // THEN: the same row's preview reads what was sent, and no longer masks it
      await expect(row).toContainText('ines.garnier@example.com')
      await expect(row).toContainText('Do you offer a non-profit rate?')
      await expect(row).not.toContainText('•••')
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-024: a submission that created a record and started automation runs opens in a drawer counting the runs it started, whose Open the record lands on that record and whose See its runs lands on Runs holding exactly its runs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: the contact form with an automation on the form and one on the
      // lead it writes, and one submission
      await startServerWithSchema(triagedFormsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/contact/submissions', {
        data: { email: 'tomas.rivera@example.com', message: 'Our VAT number is wrong.' },
      })
      const ledger = await executeQuery(
        `SELECT id FROM system.form_submissions WHERE form_name = 'contact'`
      )
      const submissionId = (ledger.rows as ReadonlyArray<{ readonly id: string }>)[0]!.id

      // Control: both automations ran for it, so a missing link below is the
      // drawer's and not the automations'
      await expect
        .poll(async () => {
          const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
            readonly total: number
          }
          return runs.total
        })
        .toBe(2)

      // WHEN: the admin opens the submission from the inbox
      await page.goto('/_admin/submissions/contact')

      // THEN: the drawer lists the automation of each run the submission
      // started; Open the record lands on the lead it wrote; and, back in the
      // inbox, See its runs lands on Runs holding exactly its two runs
      await expectDrawerLeadsToWhatItStarted(page, submissionId)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-025: a form’s page steps from its h1 to an h2 section, skipping no heading level',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app declaring a form
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the form's Insights half, which holds its sections
      await page.goto('/_admin/submissions/contact?tab=insights')
      await expect(page.getByRole('region', { name: 'Drop-off' })).toBeVisible()

      // THEN: a screen reader's headings list has no gap
      await expectNoSkippedHeadingLevel(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-026: at 390px the submissions inbox is a list of items, not a table scrolled sideways, and tapping a submission opens it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a form inbox holding one submission, read on a phone
      await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedOneSubmission(page)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the admin opens the inbox
      await page.goto('/_admin/submissions/contact')

      // THEN: the submission is an item, no table is drawn, and nothing scrolls sideways
      const submissions = phoneItems(page)
      await expect(submissions).toHaveCount(1)
      await expect(submissions.first()).toBeVisible()
      await expect(page.getByRole('table', { name: 'Submissions' })).toBeHidden()
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(sideways, 'the page scrolls sideways at 390 px').toBeLessThanOrEqual(0)

      // WHEN: the admin taps it
      await submissions.first().click()

      // THEN: the submission opens in its sheet, as a row click opens it on a desk
      const sheet = recordSheet(page)
      await expect(sheet).toBeVisible()
      await expect(sheet.getByText('Received', { exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-FORMS-DATA-PAGE-REGRESSION: a bare page redirects to the first form inbox full-width, the breadcrumb resolves, rows select without opening the drawer, and a formless app shows the empty state',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, adminSetRole, executeQuery }) => {
      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-001: the bare page redirects to the first form inbox full-width (no in-pane rail)', async () => {
        await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedOneSubmission(page)
        await page.goto('/_admin/submissions')
        // Redirects to the first form's inbox and mounts it full-width — no in-pane rail.
        await expect(page).toHaveURL('/_admin/submissions/contact')
        await expect(page.getByRole('table', { name: 'Submissions' })).toBeVisible()
        // AND: the Submissions sidebar row is the active row (URL-derived through
        // the redirect) — mirrors the PAGE-001 @spec.
        await expect(
          page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-submissions')
        ).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-002: selecting the other form from the sidebar disclosure mounts its submissions inbox, and coming back mounts the first', async () => {
        // Step 001 left the console on `contact`, so the round trip crosses to
        // `quiet` and back. Clicking `contact` from `contact` would drive
        // nothing: a click on the entry already on screen is a deliberate no-op.
        const dataNav = page.getByRole('navigation', { name: 'Console' })
        const quietLoad = page.waitForRequest((req) =>
          /\/api\/admin\/forms\/quiet\/submissions(\?|$)/.test(req.url())
        )
        await dataNav.getByTestId('data-nav-submissions-quiet').click()
        await expect(page).toHaveURL('/_admin/submissions/quiet')
        await quietLoad

        const contactLoad = page.waitForRequest((req) =>
          /\/api\/admin\/forms\/contact\/submissions(\?|$)/.test(req.url())
        )
        await dataNav.getByTestId('data-nav-submissions-contact').click()
        await expect(page).toHaveURL('/_admin/submissions/contact')
        await contactLoad
        await expect(
          page.getByRole('table', { name: 'Submissions' }).getByRole('row')
        ).not.toHaveCount(0)
        await expect(dataNav.getByTestId('data-nav-submissions-contact')).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-008: a tick selects the row and offers Export selected without opening the detail drawer', async () => {
        const inbox = page.getByRole('table', { name: 'Submissions' })
        await expect(inbox.locator('tbody tr[data-row-id]')).toHaveCount(1)
        const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
        const exportSelected = page.getByRole('button', { name: 'Export selected' })
        await expect(exportSelected).toHaveCount(0)
        await rowCheckbox.click()
        await expect(rowCheckbox).toBeChecked()
        await expect(exportSelected).toBeEnabled()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        // Control: the row click still opens the detail drawer, so the empty
        // reading above is the checkbox declining rather than a dead drawer.
        await inbox.locator('tbody tr[data-row-id]').first().getByRole('cell').nth(1).click()
        const drawer = recordSheet(page)
        await expect(drawer).toBeVisible()
        // The drawer labels its entries as the grid does and prints no ISO date
        await expect(drawer.getByText('Received', { exact: true })).toBeVisible()
        await expect(drawer.getByText('submittedAt', { exact: true })).toHaveCount(0)
        await expect(drawer).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
        await page.goto('/_admin/submissions/contact')
        await expect(inbox).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-026: at 390px the inbox is a list of items, and tapping one opens the submission', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/_admin/submissions/contact')
        await phoneItems(page).first().click()
        await expect(recordSheet(page).getByText('Received', { exact: true })).toBeVisible()
        if (viewport !== null) await page.setViewportSize(viewport)
        await page.goto('/_admin/submissions/contact')
        await expect(page.getByRole('table', { name: 'Submissions' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-004: the breadcrumb reads Admin Dashboard Forms App / Submissions / form', async () => {
        const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
        await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)
        await expect(breadcrumb.getByRole('link', { name: 'Submissions' })).toHaveAttribute(
          'href',
          '/_admin/submissions'
        )
        await expect(breadcrumb).toContainText(/contact/i)
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-005 + ADMIN-DASHBOARD-FORMS-DATA-PAGE-007: the route opens on the Inbox under the /_admin mount, with Open form + Export to CSV in the toolbar row of a form that has a submission and no export on one that has none, and a stale ?tab= clamps back to it', async () => {
        await expectFormsSubview(page, 'inbox')
        const toolbar = page.getByTestId('admin-toolbar-row')
        await expect(toolbar.getByRole('link', { name: 'Open form' })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'Download a copy' })).toBeVisible()

        // `quiet` has received nothing: its toolbar keeps Open form, no export
        await page.goto('/_admin/submissions/quiet')
        await expect(toolbar.getByRole('link', { name: 'Open form' })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'Download a copy' })).toHaveCount(0)

        const clamped = await page.goto('/_admin/submissions/contact?tab=no-such-half')
        expect(clamped?.status()).toBe(200)
        await expectFormsSubview(page, 'inbox')
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-006: the operator crosses to Insights and meets the measured figures, drop-off not applicable, and no unmeasured figure', async () => {
        await page
          .getByRole('tablist', { name: 'Submissions sub-views' })
          .getByRole('tab', { name: 'Insights' })
          .click()
        await expectFormsSubview(page, 'insights')
        await expect(page.getByRole('region', { name: 'Form metrics' })).toBeVisible()
        await expect(page.getByText('Not applicable: single-page form')).toBeVisible()
        await expect(page.getByText('Average completion time', { exact: true })).toHaveCount(0)
        await expect(page.getByText('Attachments', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-009: the inbox follows its rows, and the page scrolls to its last submission and pager', async () => {
        // Top the inbox up and shorten the console, so there is a fold: with
        // one submission every reading below is satisfied for free.
        await seedSubmissions(page, FILL_SUBMISSION_COUNT)
        await page.setViewportSize({ width: 1440, height: 600 })
        await page.goto('/_admin/submissions/contact')
        const inbox = page.getByRole('table', { name: 'Submissions' })
        await expect(inbox).toBeVisible()
        await expect(inbox.locator('tbody tr[data-row-id]')).not.toHaveCount(1)
        await expectGridFlowsInContentColumn(page, {
          grid: inbox,
          lastRow: inbox.locator('tbody tr[data-row-id]').last(),
          pager: page.locator('[data-pagination]').first(),
        })
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-020: the submissions’ column heads stay on screen while the page scrolls the submissions under them', async () => {
        // On the filled, shortened inbox the previous step left behind.
        const inbox = page.getByRole('table', { name: 'Submissions' })
        await expectHeaderHeldThroughContentScroll({
          grid: inbox,
          header: inbox.locator('thead'),
          firstRow: inbox.locator('tbody tr[data-row-id]').first(),
        })
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-022: the note that the inbox lists the 25 most recent submissions sits in the grid’s footer, on the pager’s line after the count, and describes the table', async () => {
        // On the filled inbox the previous steps left behind, at full height.
        await page.setViewportSize({ width: 1440, height: 900 })
        const inbox = page.getByRole('table', { name: 'Submissions' })
        const count = inboxBottomBar(page).getByText(/^\d+ submissions?$|\d+–\d+ of \d+/)
        await expect(count).toBeVisible()
        const note = page.getByText(/^The 25 newest answers\./)
        await expect(note).toHaveCount(1)
        await expect(note).toBeVisible()
        const noteBox = await note.boundingBox()
        const countBox = await count.boundingBox()
        expect(
          Math.abs(verticalCentre(noteBox) - verticalCentre(countBox)),
          'the note shares the count’s line'
        ).toBeLessThanOrEqual(4)
        expect(noteBox?.x ?? 0, 'the note follows the count').toBeGreaterThan(countBox?.x ?? 0)
        await expect(inbox).toHaveAccessibleDescription(/^The 25 newest answers\./)

        // Hand the next step the console it expects.
        await page.setViewportSize({ width: 1280, height: 900 })
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-010: exporting a selection downloads the ticked submission and not the others', async () => {
        // Runs on the filled inbox the previous step left behind — the CONTROL
        // that makes this non-vacuous, since a one-row feed exports the same
        // file whether the selection is honoured or ignored.
        const inbox = page.getByRole('table', { name: 'Submissions' })
        await expect(inbox.locator('tbody tr[data-row-id]')).not.toHaveCount(1)

        const rowCheckbox = page.getByRole('checkbox', { name: 'Select row 1', exact: true })
        await rowCheckbox.click()
        await expect(rowCheckbox).toBeChecked()

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])

        // Named after the read endpoint's last segment, so an operator who
        // exported several console grids can tell the files apart.
        expect(download.suggestedFilename()).toMatch(/^submissions-\d{4}-\d{2}-\d{2}\.csv$/)

        // AND it holds the ONE ticked row: the header names the column ids, and
        // the line count is what proves the rest stayed out.
        const content = await download.path().then((p) => readFile(p!, 'utf-8'))
        const lines = content.trim().split(/\r?\n/)
        expect(lines[0]).toBe(INBOX_EXPORT_HEADER)
        expect(lines).toHaveLength(2)
        expect(lines[1]).toContain('•••')
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-015: where body capture is not allowed, a revealed submission is read once and said unreadable', async () => {
        const detailStatuses: number[] = []
        page.on('response', (response) => {
          const url = new URL(response.url())
          if (/^\/api\/admin\/forms\/contact\/submissions\/[^/]+$/.test(url.pathname)) {
            detailStatuses.push(response.status())
          }
        })
        await page.goto('/_admin/submissions/contact')
        const row = page
          .getByRole('table', { name: 'Submissions' })
          .locator('tbody tr[data-row-id]')
          .first()
        await expect(row).toBeVisible()
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        await row.getByRole('cell').nth(1).click()
        const drawer = recordSheet(page)
        await expect(
          drawer.getByText('This record couldn’t be read.', { exact: true })
        ).toBeVisible()
        await expect(drawer).not.toContainText('undefined')
        await page.waitForTimeout(2500)
        // 403 OK: the refusal is the body-capture policy, not an access check.
        expect(detailStatuses).toEqual([403])
        await page.keyboard.press('Escape')
      })

      await test.step('Setup: an instance that allows body capture, one submission', async () => {
        await startServerWithSchema(formsApp, {
          adminBootstrap: ADMIN,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.request.post('/api/forms/contact/submissions', {
          data: { email: 'lena.fischer@example.com', message: 'Passport X1234567.' },
        })
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-REGRESSION-2 + ADMIN-DASHBOARD-FORMS-DATA-PAGE-011: where body capture is allowed, the admin reveals the answers', async () => {
        await page.goto('/_admin/submissions/contact')
        const inbox = page.getByRole('table', { name: 'Submissions' })
        await expect(inbox).not.toContainText('X1234567')
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        await expect(inbox).toContainText('Passport X1234567.')
        await expect(inbox.getByRole('columnheader', { name: /message/i })).toHaveCount(0)
        await expect(inbox).not.toContainText('•••')
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-023: the inbox names the sender and previews the answers, masked until revealed', async () => {
        await page.goto('/_admin/submissions/contact')
        await expectTriageColumns(page)
        const row = inboxRows(page).first()
        await expect(row).toContainText(ADMIN.name)
        await expect(row).toContainText('•••')
        await expect(inboxGrid(page)).not.toContainText('X1234567')
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        await expect(row).toContainText('lena.fischer@example.com')
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-013 + ADMIN-DASHBOARD-FORMS-DATA-PAGE-014: the revealed submission opens in a drawer that reads Processed and lists its answers', async () => {
        const row = page
          .getByRole('table', { name: 'Submissions' })
          .locator('tbody tr[data-row-id]')
          .first()
        await expect(row).toContainText('Processed')
        await row.getByRole('cell').nth(1).click()
        const drawer = recordSheet(page)
        await expect(drawer.locator('[data-field="status"]')).toHaveText('Processed')
        await expect(
          drawer.locator('[data-field="status"] [data-component-type="badge"]')
        ).toHaveText('Processed')
        await expect(drawer.getByText('done', { exact: true })).toHaveCount(0)
        await expect(drawer).toContainText('Passport X1234567.')
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-012: a viewer has no Reveal answers control and no answer', async () => {
        const viewer = await signUp({
          email: 'regression-viewer@example.com',
          password: 'ViewerPass123!',
          name: 'Regression Viewer',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await adminSetRole(viewer.user.id, 'admin-viewer')
        await signIn({ email: 'regression-viewer@example.com', password: 'ViewerPass123!' })
        await page.goto('/_admin/submissions/contact')
        await expect(page.getByRole('switch', { name: 'Reveal answers' })).toHaveCount(0)
        await expect(page.locator('body')).not.toContainText('X1234567')
      })

      // Its own boot: the two automations a submission starts.
      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-024: a submission opens in a drawer counting its runs, leading to its record and to Runs holding exactly its runs', async () => {
        await startServerWithSchema(triagedFormsApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.request.post('/api/forms/contact/submissions', {
          data: { email: 'tomas.rivera@example.com', message: 'Our VAT number is wrong.' },
        })
        const ledger = await executeQuery(
          `SELECT id FROM system.form_submissions WHERE form_name = 'contact'`
        )
        const submissionId = (ledger.rows as ReadonlyArray<{ readonly id: string }>)[0]!.id
        await expect
          .poll(async () => {
            const runs = (await (await page.request.get('/api/admin/automations/runs')).json()) as {
              readonly total: number
            }
            return runs.total
          })
          .toBe(2)
        await page.goto('/_admin/submissions/contact')
        await expectDrawerLeadsToWhatItStarted(page, submissionId)
      })

      // Its own boot: the sections are the form's `fieldGroups`, which the
      // contact form above does not declare.
      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-016: the revealed answers sit in the form’s own sections, each under its question’s label', async () => {
        await startServerWithSchema(quoteRequestApp, {
          adminBootstrap: ADMIN,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const sent = await page.request.post('/api/forms/quote-request/submissions', {
          data: {
            name: 'Garnier, Sophie',
            email: 's.garnier@example.com',
            project_type: 'Dressing',
            description: 'Dressing sous pente dans la chambre parentale, environ 3 m de long.',
          },
        })
        expect(sent.status(), await sent.text()).toBeLessThan(300)
        await page.goto('/_admin/submissions/quote-request')
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        const row = page
          .getByRole('table', { name: 'Submissions' })
          .locator('tbody tr[data-row-id]')
          .first()
        await expect(row).toContainText('s.garnier@example.com')
        await row.getByRole('cell').nth(1).click()
        const drawer = recordSheet(page)
        const contact = drawer.getByRole('group', { name: 'Contact' })
        const project = drawer.getByRole('group', { name: 'Project' })
        await expect(contact.getByRole('term').filter({ hasText: 'Name' })).toBeVisible()
        await expect(contact).toContainText('Garnier, Sophie')
        await expect(contact).toContainText('s.garnier@example.com')
        await expect(
          project.getByRole('term').filter({ hasText: 'Describe your project' })
        ).toBeVisible()
        await expect(project).toContainText('Dressing sous pente dans la chambre parentale')
        await expect(contact).not.toContainText('Dressing sous pente')
        await expect(drawer.getByText('project_type', { exact: true })).toHaveCount(0)
        await expect(drawer.getByText('description', { exact: true })).toHaveCount(0)
        await page.keyboard.press('Escape')
      })

      // Its own boot: the titles are translated, and the inbox outgrows a page.
      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-017 + ADMIN-DASHBOARD-FORMS-DATA-PAGE-018 + ADMIN-DASHBOARD-FORMS-DATA-PAGE-019: forms are named by their translated title, a submission sheet by its submission, and the inbox counts its matches in the right number', async () => {
        await startServerWithSchema(bilingualQuoteApp, {
          adminBootstrap: ADMIN,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true', TRUSTED_PROXY_HOPS: '1' },
          mode: 'spawn',
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const listed = (await (await page.request.get('/api/admin/forms')).json()) as {
          readonly items: ReadonlyArray<{ readonly name: string; readonly label?: string }>
        }
        expect(listed.items.map(({ name, label }) => ({ name, label }))).toEqual([
          { name: 'contact', label: 'Contact' },
          { name: 'quote-request', label: 'Quote request' },
        ])
        await sendQuoteRequest(page, 'Garnier, Sophie')
        await page.goto('/_admin/submissions/quote-request')
        await expect(page.getByTestId('data-nav-submissions-quote-request')).toHaveText(
          'Quote request'
        )
        await expect(page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')).toHaveText(
          'Quote request'
        )
        await expect(inboxCount(page)).toHaveText('1 submission')
        const row = page
          .getByRole('table', { name: 'Submissions' })
          .locator('tbody tr[data-row-id]')
          .first()
        const title = recordSheet(page).locator('[data-slot="sheet-title"]')
        await row.getByRole('cell').nth(1).click()
        await expect(title).toHaveText(/^Submission · Today \d{2}:\d{2}$/)
        await page.keyboard.press('Escape')
        await page.getByRole('switch', { name: 'Reveal answers' }).click()
        await expect(row).toContainText('s.garnier@example.com')
        await row.getByRole('cell').nth(1).click()
        await expect(title).toHaveText('Garnier, Sophie')
        await page.keyboard.press('Escape')
        for (let index = 0; index < 25; index += 1) {
          await sendQuoteRequest(
            page,
            `Client ${String(index).padStart(2, '0')}`,
            visitorAddress(index)
          )
        }
        await page.reload()
        await expect(inboxCount(page)).toHaveText('26 submissions')
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.reload()
        await expect(page.getByTestId('data-nav-submissions-quote-request')).toHaveText(
          'Demande de devis'
        )
        await expect(inboxCount(page)).toHaveText('26 réponses')
        await page.context().clearCookies({ name: 'sovrium_language' })
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-021: a declared description replaces the generic line under the heading, and an undeclared one keeps it', async () => {
        await startServerWithSchema(describedFormsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/submissions/contact')
        await expect(headerLines(page)).toHaveText([describedFormsApp.forms[0].description])
        await page.goto('/_admin/submissions/quiet')
        await expect(headerLines(page)).toHaveText([GENERIC_FORM_BLURB])
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-003: an app with no forms has no Submissions destination', async () => {
        await startServerWithSchema(noFormsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect((await page.goto('/_admin/submissions'))?.status()).toBe(404)
        expect((await page.goto('/_admin/users'))?.status()).toBe(200)
        await expect(page.getByTestId('data-nav-submissions')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-FORMS-DATA-PAGE-025: a form’s page steps from its h1 to an h2 section, skipping no heading level', async () => {
        // GIVEN: an admin on an app declaring a form
        await startServerWithSchema(formsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens the form's Insights half, which holds its sections
        await page.goto('/_admin/submissions/contact?tab=insights')
        await expect(page.getByRole('region', { name: 'Drop-off' })).toBeVisible()

        // THEN: a screen reader's headings list has no gap
        await expectNoSkippedHeadingLevel(page)
      })
    }
  )
})
