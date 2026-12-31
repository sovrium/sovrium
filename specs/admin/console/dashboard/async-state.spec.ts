/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the console's one async-state contract.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/async-state.md
 *   (section US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE)
 *
 * Every island answers loading, failure, success, an ended session, offline
 * and "not your role" the same way.
 *
 * FAULTS ARE INJECTED AT THE BROWSER, NOT FAKED AT THE SERVER. `page.route`
 * answers one request with the status under test; every other request of the
 * page reaches the real server. A failure the console mishandles is therefore
 * the console's, and the controls in each test (the row still Active, the
 * file not listed, the rows readable) are read from the real server.
 *
 * Toasts are read off `[data-toast]` — the toaster's own item, which carries
 * `data-variant` (`destructive` for a failure). The live region around them is
 * `role="status"`, so a toast is announced without stealing focus.
 */

import { randomUUID } from 'node:crypto'
import { items, itemTitles, listNamed } from '@/specs/admin/_items'
import { clickRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import {
  bootAndSignInConsole,
  consolePath,
  openSidebarGroup,
  saveConsoleLanguage,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { serveWithoutPageData } from '@/specs/helpers/first-answers'
import type { Locator, Page } from '@playwright/test'

/**
 * The operator. Named so that neither "Admin" nor "Viewer" occurs in the
 * name: `-021` reads the ROLE badge off the account block, which also prints
 * the name, and a name containing the role word would satisfy it for free.
 */

/**
 * Opens a sidebar group by its label. Each named group folds behind its label
 * (DEC-1689 point 10), so a row in a shut group needs its group opened first.
 */
const openNavGroup = (page: Page, name: string): Promise<void> => openSidebarGroup(page, name)

const ADMIN = { email: 'nadia@example.com', password: 'AdminPass123!', name: 'Nadia Okafor' }

/** The read-only operator, named for the same reason. */
const VIEWER = { email: 'morgan@example.com', password: 'ViewerPass123!', name: 'Morgan Reed' }

/**
 * One app carrying every surface the contract is measured on.
 *
 * - `contacts` has two REQUIRED fields with declared labels and one optional
 *   field, so the create dialog has field errors to draw, labels that differ
 *   from the names, and a required marker that must be on some fields only.
 * - `audit` is readable by `admin` only, so the read-only operator has a table
 *   the API 404s for it — the sidebar entry `-019` says must not be drawn.
 * - `weekly-digest` is a webhook automation, so nothing fires it unless a test
 *   does, and its catalogue row stays a stable Active row to pause.
 * - `documents` is the bucket the upload criteria write to.
 * - one config-declared link, so the links directory renders its mint form
 *   above a non-empty catalogue.
 * - two languages, so the profile can switch to French (`-024`).
 */
const asyncApp = {
  name: 'console-async-state-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', label: 'Full name', type: 'single-line-text', required: true },
        { id: 2, name: 'work_email', label: 'Work email', type: 'email', required: true },
        { id: 3, name: 'company', label: 'Company', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'audit',
      fields: [{ id: 1, name: 'event', type: 'single-line-text' }],
      permissions: { read: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'weekly-digest',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'noteDigest',
          type: 'record',
          operator: 'create',
          props: { table: 'audit', data: { event: 'weekly digest sent' } },
        },
      ],
    },
  ],
  buckets: [{ name: 'documents' }],
  links: [{ slug: 'deck', to: 'https://example.com/deck.pdf', title: 'Investor deck' }],
} as const

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/** Boot `asyncApp` and sign in as its admin. */
async function bootAsAdmin(fixtures: Pick<Fixtures, 'startServerWithSchema' | 'signIn'>) {
  await bootAndSignInConsole(fixtures, asyncApp, ADMIN)
}

/**
 * Sign up the read-only operator, give the account the console's read-only
 * tier, and sign in as it. The role is written in SQL because no route grants
 * a console tier: Postgres keeps the auth tables in the `auth` schema, SQLite
 * flattens them with an `auth_` prefix. (The shared `signInConsoleViewer`
 * helper does the same with an identity whose NAME contains "Viewer".)
 */
async function signInAsViewer(
  fixtures: Pick<Fixtures, 'signUp' | 'signIn' | 'executeQuery'>
): Promise<void> {
  await fixtures.signUp(VIEWER)
  await fixtures.executeQuery(
    `UPDATE ${authTable('user')} SET role = 'admin-viewer' WHERE email = '${VIEWER.email}'`
  )
  await fixtures.signIn({ email: VIEWER.email, password: VIEWER.password })
}

/** Whether this test's server runs on SQLite. */
const onSqlite = (): boolean =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'

/** An engine table's name: a schema on Postgres, a prefix on SQLite. */
const engineTable = (schema: 'auth' | 'system', name: string): string =>
  onSqlite() ? `"${schema}_${name}"` : `${schema}."${name}"`

/** An auth table's name on the engine this test runs on. */
const authTable = (name: 'user' | 'session'): string => engineTable('auth', name)

/**
 * End every session SERVER-SIDE, the way an expiry or a revocation does, while
 * the browser keeps its cookie. What follows is the console finding out on its
 * next request — which is the whole subject of `-014` and `-016`.
 */
async function endSessionsServerSide(executeQuery: Fixtures['executeQuery']): Promise<void> {
  await executeQuery(`DELETE FROM ${authTable('session')}`)
}

/** Seed one contact through the records API, failing loudly. */
async function seedContact(page: Page, fullName: string, email: string): Promise<void> {
  const res = await page.request.post('/api/tables/contacts/records', {
    data: { fields: { full_name: fullName, work_email: email } },
  })
  expect(res.status(), `seeding ${fullName}`).toBe(201)
}

/**
 * The records of the `contacts` table: a table from the `sm` breakpoint up,
 * a list of items below it (DEC-1689 point 6).
 */
const contactsGrid = (page: Page): Locator => listNamed(page, 'Records contacts')

/** Close every open menu, a submenu and its parent alike. */
async function closeMenus(page: Page): Promise<void> {
  for (let presses = 0; presses < 3 && (await page.getByRole('menu').count()) > 0; presses++) {
    await page.keyboard.press('Escape')
  }
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/**
 * The records table's column header for `field`: from the `sm` breakpoint up
 * the records are a table, and a column is sorted from its header.
 */
const sortHeader = (page: Page, field: string): Locator =>
  contactsGrid(page).getByRole('columnheader', { name: new RegExp(field) })

/** Sort the records by `field` from its column header. */
async function sortRecordsBy(page: Page, field: string): Promise<void> {
  await sortHeader(page, field).click()
}

/** The header of `field` claims no sort now. */
async function expectSortUnclaimed(page: Page, field: string): Promise<void> {
  await expect(sortHeader(page, field)).toHaveAttribute('aria-sort', 'none')
}

/**
 * Open the records toolbar's « More », which holds Download a copy and Import
 * a file, and hand back its menu.
 */
async function openRecordsMore(page: Page): Promise<Locator> {
  await page
    .getByRole('toolbar', { name: 'Record controls' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** The toasts on screen, of one variant or of any. */
/**
 * Open the links `New link` dialog from the end of the catalogue's control row
 * and return the create form inside it.
 */
async function openNewLinkForm(page: Page): Promise<Locator> {
  await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'New link' }).click()
  const mint = page.getByRole('dialog', { name: 'New link' }).locator('#admin-link-create-form')
  await expect(mint).toBeVisible()
  return mint
}

/**
 * Answer every read of the Users directory with a 500, leaving writes alone.
 * The page is served without its data, as when the server's own read of the
 * list failed: the grid then reads after load, and says what it was answered.
 */
async function failUsersReads(page: Page): Promise<void> {
  await serveWithoutPageData(page, consolePath('users'))
  await page.route(USERS_READ, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: INTERNAL_FAILURE })
      : route.continue()
  )
}

/** The users read endpoint the Users directory grid binds, and nothing under it. */
const USERS_READ = /\/api\/admin\/users(\?|$)/

/** The runs read endpoint the Run history grid binds, and nothing under it. */
const RUNS_READ = /\/api\/admin\/automations\/runs(\?|$)/

/** Thirty members and thirty runs, so each of the two lists has a second page. */
async function seedTwoPagesOfUsersAndRuns(executeQuery: Fixtures['executeQuery']): Promise<void> {
  const now = Date.now()
  const at = (hoursAgo: number): string => {
    const instant = now - hoursAgo * 3_600_000
    return onSqlite() ? String(instant) : `'${new Date(instant).toISOString()}'`
  }
  const thirty = Array.from({ length: 30 }, (_, index) => index + 1)
  await executeQuery(
    `INSERT INTO ${engineTable('auth', 'user')}
       (id, name, email, email_verified, role, created_at, updated_at)
     VALUES ${thirty
       .map(
         (n) =>
           `('member-${n}', 'Member ${n}', 'member${n}@example.com', true, 'member', ${at(0)}, ${at(0)})`
       )
       .join(', ')}`
  )
  const definitions = engineTable('system', 'automation_definitions')
  await executeQuery(
    `INSERT INTO ${definitions} (id, name, trigger, actions, created_at, updated_at)
     SELECT '${randomUUID()}', 'weekly-digest', '{}', '[]', ${at(0)}, ${at(0)}
     WHERE NOT EXISTS (SELECT 1 FROM ${definitions} WHERE name = 'weekly-digest')`
  )
  const { rows } = await executeQuery(`SELECT id FROM ${definitions} WHERE name = 'weekly-digest'`)
  await executeQuery(
    `INSERT INTO ${engineTable('system', 'automation_runs')}
       (id, automation_id, status, trigger_name, trigger_data, created_at, started_at, completed_at, duration_ms)
     VALUES ${thirty
       .map(
         (n) =>
           `('${randomUUID()}', '${rows[0].id}', 'completed', 'webhook', '{}', ${at(n)}, ${at(n)}, ${at(n)}, 1200)`
       )
       .join(', ')}`
  )
}

/**
 * `-038` on one list: its first page came with the page, and what the reader
 * then asks of it fails once at the browser.
 */
async function expectLaterReadFailureTold(
  page: Page,
  list: {
    readonly path: string
    readonly read: RegExp
    readonly name: string
    readonly column: string
  }
): Promise<void> {
  const content = page.locator('#admin-surface-content')
  const grid = page.getByRole('table', { name: list.name, exact: true })
  const rows = grid.locator('tbody tr')
  const header = grid.getByRole('columnheader', { name: list.column })
  const failReads = () =>
    page.route(list.read, (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: INTERNAL_FAILURE })
    )
  await page.goto(consolePath(list.path))
  await expect(content.getByText('Page 1 of 2')).toBeVisible()
  await expect(rows).toHaveCount(25)
  const firstPage = await rows.allTextContents()

  // A sort: the sentence names its column, and the list is as it was.
  await failReads()
  await header.click()
  await expect(content.getByRole('alert')).toContainText(`Couldn’t sort by ${list.column}.`)
  await expect(header).toHaveAttribute('aria-sort', 'none')
  await expect(rows).toHaveText(firstPage)
  await expect(content.getByText('Page 1 of 2')).toBeVisible()

  // The next page: the list says that it could not load, and counts nothing.
  await content.getByRole('button', { name: 'Next page' }).click()
  const notice = content.getByRole('alert')
  await expect(notice).toContainText(`${list.name} couldn’t load.`)
  await expect(content.locator('[data-slot="data-table-pagination"]')).toHaveCount(0)

  // Retry reads the page she asked for.
  await page.unroute(list.read)
  await notice.getByRole('button', { name: 'Retry' }).click()
  await expect(content.getByText('Page 2 of 2')).toBeVisible()
  await expect(notice).toHaveCount(0)
  await expect
    .poll(async () => {
      const drawn = await rows.allTextContents()
      return drawn.length > 0 && !drawn.includes(firstPage[0]!)
    }, 'the rows of the second page, none of the first')
    .toBe(true)
}

/**
 * `-039` on one list: the server's OWN first read of it fails, because a table
 * that read needs is away. The operator stays signed in: her session reads
 * neither `auth.account` nor `system.automation_runs`.
 */
async function expectServerReadFailureTold(
  page: Page,
  executeQuery: Fixtures['executeQuery'],
  list: {
    readonly path: string
    readonly name: string
    readonly needs: readonly ['auth' | 'system', string]
    readonly empty: RegExp
  }
): Promise<void> {
  const content = page.locator('#admin-surface-content')
  const notice = content.getByRole('alert')
  const cells = page.getByRole('table', { name: list.name, exact: true }).locator('tbody td')
  const [schema, table] = list.needs
  const bare = (name: string) => (onSqlite() ? `"${schema}_${name}"` : `"${name}"`)
  const rename = (from: string, to: string) =>
    executeQuery(`ALTER TABLE ${engineTable(schema, from)} RENAME TO ${bare(to)}`)

  await rename(table, `${table}_away`)
  const opened = await page.goto(consolePath(list.path))
  expect(opened?.status()).toBe(200)
  await expect(notice).toContainText(`${list.name} couldn’t load.`)
  await expect(content.getByText(list.empty)).toHaveCount(0)
  await expect(content.locator('[data-slot="data-table-pagination"]')).toHaveCount(0)

  await rename(`${table}_away`, table)
  await content.getByRole('button', { name: 'Retry' }).click()
  await expect(content.getByText('Page 1 of 2')).toBeVisible()
  await expect(notice).toHaveCount(0)
  await expect(cells.first()).not.toBeEmpty()
}

const USERS_NEEDS = {
  path: 'users',
  name: 'Users',
  needs: ['auth', 'account'],
  empty: /^No users?\b/,
} as const
const RUNS_NEEDS = {
  path: 'runs',
  name: 'Run history',
  needs: ['system', 'automation_runs'],
  empty: /^No runs?\b/,
} as const

const USERS_LIST = { path: 'users', read: USERS_READ, name: 'Users', column: 'Email' } as const
const RUNS_LIST = {
  path: 'runs',
  read: RUNS_READ,
  name: 'Run history',
  column: 'Started',
} as const

const toasts = (page: Page, variant?: 'destructive' | 'success'): Locator =>
  page.locator(variant === undefined ? '[data-toast]' : `[data-toast][data-variant="${variant}"]`)

/**
 * Open the record drawer in CREATE mode on the `contacts` grid: the Records
 * toolbar's "New record" opens the same drawer a row opens, bound to no row,
 * at the address `?record=new`.
 */
async function openCreateDrawer(page: Page): Promise<Locator> {
  await page.goto(consolePath('records', 'contacts'))
  await page
    .getByRole('toolbar', { name: 'Record controls', exact: true })
    .getByRole('button', { name: 'Add a record' })
    .click()
  const drawer = page.getByRole('dialog', { name: 'New record' })
  await expect(drawer).toBeVisible()
  await expect(page).toHaveURL(/[?&]record=new(&|$)/)
  return drawer
}

/** Answer the next records CREATE of `contacts` with `status` and `body`. */
async function refuseContactsCreate(page: Page, status: number, body: string): Promise<void> {
  await page.route('**/api/tables/contacts/records', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status, contentType: 'application/json', body })
      : route.continue()
  )
}

/**
 * A server refusal of two fields the drawer cannot check itself — both are
 * filled, so no client-side `required` check stops the save before it is sent.
 */
const FIELD_REFUSAL = JSON.stringify({
  success: false,
  code: 'VALIDATION_ERROR',
  message: 'Validation failed',
  errors: [
    { field: 'full_name', message: 'Enter the contact’s full name, not initials.' },
    { field: 'work_email', message: 'Use a work address, not a personal one.' },
  ],
})

/**
 * The report link of a failure notice, by its whole accessible name: the label,
 * then the screen-reader note that it leaves the console for a new tab.
 */
const REPORT_LINK_NAME = 'Report on GitHub (opens GitHub in a new tab)'
const reportLinkIn = (scope: Locator): Locator =>
  scope.getByRole('link', { name: REPORT_LINK_NAME, exact: true })

/** The line describing where the report link goes. */
const REPORT_HINT =
  'Opens a prefilled GitHub issue — nothing is sent until you submit it; review it first.'

/** The line under a failed read's sentence: what happened, and what to do. */
const READ_FAILED_LINE =
  'Sovrium hit an internal error while reading it. Retry; if it fails again, report it so it gets fixed.'

/** The line drawn when nothing is kept under the request any more (the report read's 404). */
const REPORT_EXPIRED =
  'This error is no longer kept on the server, so the report can’t be prefilled. Copy the request ID; the server log still has it.'

/** The blank-issue link a failed report read falls back to, by its whole accessible name. */
const BLANK_ISSUE_LINK_NAME = 'Open a blank issue (opens GitHub in a new tab)'

/** The line drawn when the report read itself failed. */
const REPORT_UNAVAILABLE =
  'Couldn’t prepare the report. Copy the request ID and include it when you open an issue.'

/** The 500 envelope a server answers for an internal error kept under `requestId`. */
const internalErrorEnvelope = (requestId: string): string =>
  JSON.stringify({
    success: false,
    error: 'Internal Server Error',
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred. Please try again later.',
    requestId,
  })

/** A non-field failure whose body names internals the screen must never show. */
const INTERNAL_FAILURE = '{"error":"Injected 500: connection pool exhausted"}'

/** The catalogue row of the `weekly-digest` automation. */
async function digestRow(page: Page): Promise<Locator> {
  await page.goto(consolePath('runs') + '?tab=automations')
  // The catalogue names an automation by its readable label ("Weekly digest").
  const row = page
    .getByRole('row')
    .filter({ hasText: /weekly-digest|Weekly digest/ })
    .first()
  await expect(row).toBeVisible()
  return row
}

/** Pause `weekly-digest` from its row menu, through the confirmation. */
async function pauseDigest(page: Page, row: Locator): Promise<void> {
  await clickRowAction(row, 'Pause')
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Pause', exact: true }).click()
}

/** The file names the `documents` bucket lists, read off the admin API. */
async function documentsFileNames(page: Page): Promise<readonly string[]> {
  const res = await page.request.get('/api/admin/buckets/documents/files')
  expect(res.status()).toBe(200)
  // A row names its file under `filename`; its `key` carries a storage prefix.
  const body = (await res.json()) as {
    readonly items?: ReadonlyArray<{ readonly filename?: string; readonly key?: string }>
  }
  return (body.items ?? []).map((item) => item.filename ?? item.key ?? '')
}

/** Whether two boxes overlap by any area. */
function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Each column header's rendered width, rounded to the pixel. */
const headerWidths = (grid: Locator): Promise<readonly number[]> =>
  grid
    .locator('thead th')
    .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().width)))

/** The row or item of a records list whose text holds `text`. */
const phoneItemOf = (records: Locator, text: string): Locator =>
  items(records).filter({ hasText: text }).first()

/** Answer every records read of `contacts` with `status`, leaving writes alone. */
async function failContactsReads(page: Page, status: number, body: string): Promise<void> {
  await page.route('**/api/tables/contacts/records**', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status, contentType: 'application/json', body })
      : route.continue()
  )
}

/**
 * The app the read-failure criteria (`-026` … `-029`) run on: one table whose
 * identifier (`quotes`) differs from the plural label it declares ("Quotes"),
 * so a notice naming the table can only be right by reading the label.
 * Separate from `asyncApp` so its sidebar and grids stay as they are.
 */
const quotesApp = {
  name: 'console-read-failure-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      label: 'Quote',
      labelPlural: 'Quotes',
      fields: [
        { id: 1, name: 'reference', label: 'Reference', type: 'single-line-text' },
        { id: 2, name: 'client', label: 'Client', type: 'single-line-text' },
      ],
    },
  ],
} as const

/** Answer every records read of `quotes` with `status`, leaving writes alone. */
async function failQuotesReads(page: Page, status: number, body: string): Promise<void> {
  await page.route('**/api/tables/quotes/records**', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status, contentType: 'application/json', body })
      : route.continue()
  )
}

/**
 * Hold every records read of `contacts` in flight until the returned function
 * is called — the loading state, for as long as a test needs to read it.
 */
async function holdContactsReads(page: Page): Promise<() => void> {
  const gate: { open?: () => void } = {}
  const held = new Promise<void>((resolve) => {
    gate.open = resolve
  })
  await page.route('**/api/tables/contacts/records**', async (route) => {
    await held
    await route.continue()
  })
  return () => gate.open?.()
}

/** Whether a form control is required, natively or to assistive technology. */
const isRequired = (control: Locator): Promise<boolean> =>
  control.evaluate(
    (el) => (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true'
  )

/** The path a `Location` header points at, relative or absolute. */
const redirectPath = (location: string | undefined): string =>
  new URL(location ?? '', 'http://console.invalid').pathname

/** The `next` a sign-in page was reached with, decoded, or `null`. */
const nextParam = (url: string): string | null => new URL(url).searchParams.get('next')

/** The line the console's sign-in page shows after a session ended. */
const SESSION_ENDED = 'Your session ended — sign in to continue.'

// ============================================================================
// US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE
// ============================================================================
test.describe('US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE: one async-state contract for every console island', () => {
  // --------------------------------------------------------------------------
  // Write refused — the record drawer's create mode
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-001: a create refused with field errors keeps the drawer open, keeps the typed values and draws each message under its field',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin with the contacts create drawer open and every field
      // typed — the two required ones with values only the server can refuse. Controls are found case-insensitively by NAME
      // or LABEL, a trailing required marker tolerated, so this criterion does
      // not go red on `-002`'s labelling.
      await bootAsAdmin({ startServerWithSchema, signIn })
      const drawer = await openCreateDrawer(page)
      await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('A. L.')
      await drawer
        .getByRole('textbox', { name: /^work.email( \*)?$/i })
        .fill('ada@personal.example')
      await drawer.getByRole('textbox', { name: /^company$/i }).fill('Analytical Engines Ltd')

      // AND: the server refuses the create in the `ValidationErrorResponse`
      // shape it already sends, one message per refused field in `errors[]`.
      // Answered at the browser so the refusal is the same on every engine.
      await refuseContactsCreate(page, 400, FIELD_REFUSAL)
      const refused = page.waitForResponse(
        (res) => res.url().endsWith('/api/tables/contacts/records') && res.status() === 400
      )

      // WHEN: the admin saves
      await drawer.getByRole('button', { name: 'Save' }).click()
      await refused

      // THEN: the drawer is still open, still in create mode, with what was typed
      await expect(drawer).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)
      await expect(drawer.getByRole('textbox', { name: /^company$/i })).toHaveValue(
        'Analytical Engines Ltd'
      )

      // AND: each message is drawn under ITS field and describes it — the
      // description is how a screen reader reaches the message from the field
      const fullName = drawer.getByRole('textbox', { name: /^full.name( \*)?$/i })
      const workEmail = drawer.getByRole('textbox', { name: /^work.email( \*)?$/i })
      await expect(fullName).toHaveAttribute('aria-invalid', 'true')
      await expect(fullName).toHaveAccessibleDescription(
        'Enter the contact’s full name, not initials.'
      )
      await expect(workEmail).toHaveAttribute('aria-invalid', 'true')
      await expect(workEmail).toHaveAccessibleDescription('Use a work address, not a personal one.')

      // AND: the optional field that was not refused is not marked invalid
      await expect(drawer.getByRole('textbox', { name: /^company$/i })).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-002: the create drawer labels controls with the declared field labels and marks only the required ones',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the contacts grid, whose fields declare labels that
      // differ from their names (`full_name` → "Full name")
      await bootAsAdmin({ startServerWithSchema, signIn })

      // WHEN: the create drawer opens
      const drawer = await openCreateDrawer(page)

      // THEN: each control is named by its declared label, not its field name,
      // and by the label alone: the visible required asterisk is decoration, so
      // it stays out of the accessible name ("Full name", never "Full name *")
      // — `required` is what tells assistive technology, asserted below
      const fullName = drawer.getByRole('textbox', { name: 'Full name', exact: true })
      const workEmail = drawer.getByRole('textbox', { name: 'Work email', exact: true })
      const company = drawer.getByRole('textbox', { name: 'Company', exact: true })
      await expect(fullName).toBeVisible()
      await expect(workEmail).toBeVisible()
      await expect(company).toBeVisible()
      await expect(drawer.getByText('full_name', { exact: true })).toHaveCount(0)
      await expect(drawer.getByText('work_email', { exact: true })).toHaveCount(0)

      // AND: the two required fields are required to assistive technology…
      expect(await isRequired(fullName)).toBe(true)
      expect(await isRequired(workEmail)).toBe(true)
      expect(await isRequired(company)).toBe(false)

      // …and visibly: the label of a required field carries an asterisk, the
      // optional one's does not
      const labelOf = (name: string) => drawer.locator('label').filter({ hasText: name })
      await expect(labelOf('Full name')).toContainText('*')
      await expect(labelOf('Work email')).toContainText('*')
      await expect(labelOf('Company')).not.toContainText('*')
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-003: a create that fails for a non-field reason keeps the drawer open and shows one designed alert, never the body',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin who has filled the whole create drawer
      await bootAsAdmin({ startServerWithSchema, signIn })
      const drawer = await openCreateDrawer(page)
      await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('Ada Lovelace')
      await drawer.getByRole('textbox', { name: /^work.email( \*)?$/i }).fill('ada@example.com')
      await drawer.getByRole('textbox', { name: /^company$/i }).fill('Analytical Engines Ltd')

      // AND: the server fails the create with a 500 whose body names internals
      await refuseContactsCreate(page, 500, INTERNAL_FAILURE)

      // WHEN: the admin saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: one designed alert INSIDE the drawer says the save failed — an
      // announced region, not a toast that leaves the drawer silent
      await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')

      // AND: the drawer is still open, in create mode, with everything typed
      await expect(drawer).toBeVisible()
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)
      await expect(drawer.getByRole('textbox', { name: /^full.name( \*)?$/i })).toHaveValue(
        'Ada Lovelace'
      )
      await expect(drawer.getByRole('textbox', { name: /^work.email( \*)?$/i })).toHaveValue(
        'ada@example.com'
      )

      // AND: the response body never reaches the screen
      await expect(page.getByText(/connection pool exhausted|Injected 500/)).toHaveCount(0)

      // AND (control): nothing was written
      await page.unroute('**/api/tables/contacts/records')
      const listed = await page.request.get('/api/tables/contacts/records')
      expect(((await listed.json()) as { records?: unknown[] }).records ?? []).toHaveLength(0)
    }
  )

  // --------------------------------------------------------------------------
  // Write failed / succeeded — toasts naming the item
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-004: a failed Pause toasts the automation by name and leaves the row Active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the automations catalogue, `weekly-digest` Active
      await bootAsAdmin({ startServerWithSchema, signIn })
      const row = await digestRow(page)
      await expect(row).toContainText('Active')

      // AND: the pause endpoint fails
      await page.route('**/api/admin/automations/weekly-digest/pause', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' })
      )

      // WHEN: the admin pauses it and confirms
      await pauseDigest(page, row)

      // THEN: a destructive toast names the automation
      await expect(toasts(page, 'destructive')).toHaveText(/Couldn’t pause weekly-digest\./)

      // AND: the row is exactly as it was — still Active, still offering Pause
      await expect(row).toContainText('Active')
      await expect(row).not.toContainText('Paused')
      expect(await rowActionNames(row)).toContain('Pause')

      // AND (control): the server agrees nothing changed
      await page.unroute('**/api/admin/automations/weekly-digest/pause')
      await page.reload()
      await expect(
        page
          .getByRole('row')
          .filter({ hasText: /weekly-digest|Weekly digest/ })
          .first()
      ).toContainText('Active')
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-005: a successful Pause toasts the automation by name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the automations catalogue, `weekly-digest` Active
      await bootAsAdmin({ startServerWithSchema, signIn })
      const row = await digestRow(page)

      // WHEN: the admin pauses it and confirms
      await pauseDigest(page, row)

      // THEN: the row turns Paused
      await expect(row).toContainText('Paused')

      // AND: the success toast says WHICH automation was paused — "Automation
      // paused" on a catalogue of many leaves the operator to guess
      await expect(toasts(page, 'success')).toHaveText(/weekly-digest paused/)
    }
  )

  // The bucket page's upload is a compact `file-upload` in the search row (DEC-797),
  // which draws no chip and no block under its trigger. The failed write is shown and
  // recovered on the toast: it names the file, stays until dealt with, and carries the
  // Retry that sends the SAME file again (DEC-805).
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-006: a failed upload toasts the file by name with a Retry that sends the same file again, draws no chip under the trigger, and lists nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the `documents` bucket, whose upload endpoint fails
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('files', 'documents'))
      const content = page.locator('#admin-surface-content')
      await page.route('**/api/admin/buckets/documents/files', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":"boom"}',
            })
          : route.continue()
      )

      // WHEN: the admin uploads a file through the toolbar's Upload files
      await content.locator('input[type="file"]').setInputFiles({
        name: 'q3-board-report.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 board report'),
      })

      // THEN: a destructive toast names the file and offers Retry
      const toast = toasts(page, 'destructive').filter({ hasText: 'q3-board-report.pdf' })
      await expect(toast).toHaveText(/Couldn’t upload q3-board-report\.pdf\./)
      const retry = toast.getByRole('button', { name: 'Retry', exact: true })
      await expect(retry).toBeVisible()

      // AND: the compact upload draws no chip for the file under its trigger
      await expect(content.getByRole('listitem').filter({ hasText: 'Upload failed' })).toHaveCount(
        0
      )

      // AND (control): the bucket lists nothing
      expect(await documentsFileNames(page)).not.toContain('q3-board-report.pdf')

      // WHEN: the server recovers and the admin presses the toast's Retry
      await page.unroute('**/api/admin/buckets/documents/files')
      const resent = page.waitForResponse(
        (res) =>
          res.url().endsWith('/api/admin/buckets/documents/files') &&
          res.request().method() === 'POST'
      )
      await retry.click()

      // THEN: the SAME file was sent again, is now in the bucket, and the
      // failure toast is gone
      const sent = await resent
      expect(sent.status()).toBe(201)
      expect(sent.request().postDataBuffer()?.toString('latin1') ?? '').toContain(
        'q3-board-report.pdf'
      )
      await expect.poll(() => documentsFileNames(page)).toContain('q3-board-report.pdf')
      await expect(toast).toHaveCount(0)
    }
  )

  // The failure is
  // said where the export was asked for, as a lasting alert with Retry, rather
  // than as a toast that leaves with the reader's attention.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-007: a failed GDPR export is said under the Export action as an alert with Retry and no toast, and a successful retry replaces it with the line saying the export is ready',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on "My data", whose first export request fails
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('gdpr'))
      let refuseNext = true
      const exportRequests: string[] = []
      await page.route('**/api/account/export', (route) => {
        exportRequests.push(route.request().url())
        if (!refuseNext) return route.continue()
        refuseNext = false
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"error":"boom"}',
        })
      })
      const exportButton = page.getByRole('button', { name: 'Generate export' })

      // WHEN: the admin generates an export
      await exportButton.click()

      // THEN: the failure is said inline, under the Export action, as an alert
      const alert = page.getByRole('alert').filter({
        hasText: 'Couldn’t prepare your export. Nothing was sent.',
      })
      await expect(alert).toBeVisible()
      await expect(page.getByTestId('gdpr-export-status')).toHaveAttribute('role', 'alert')

      // AND: no toast says it a second time
      await expect(toasts(page, 'destructive')).toHaveCount(0)

      // AND: the button is given back
      await expect(exportButton).toBeEnabled()

      // WHEN: the admin presses Retry inside the alert
      const download = page.waitForEvent('download')
      await alert.getByRole('button', { name: 'Retry' }).click()

      // THEN: the export is asked for once more and the archive is saved
      await download
      expect(exportRequests).toHaveLength(2)

      // AND: the alert gives way to the confirmation the export row already says
      await expect(
        page.getByRole('alert').filter({ hasText: 'Couldn’t prepare your export' })
      ).toHaveCount(0)
      await expect(page.getByTestId('gdpr-export-status')).toHaveText(
        'Export ready. The download has started.'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-008: a sent invitation toasts the invitee by address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the invitations page, who has chosen Invite
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('users') + '?tab=invitations')
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
      const form = page.getByRole('form', { name: 'Invite a teammate' })

      // WHEN: the admin invites grace@example.com
      await form.getByLabel('Email address').fill('grace@example.com')
      await form.getByRole('button', { name: 'Send invitation' }).click()

      // THEN: the pending invitation is listed (the send really happened)
      await expect(page.getByRole('row').filter({ hasText: 'grace@example.com' })).toBeVisible()

      // AND: the toast says who was invited
      await expect(toasts(page, 'success')).toHaveText(/Invitation created for grace@example\.com/)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-009: a create dialog that succeeded closes, hands focus back to the button that opened it, and reopens empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the links directory, with the New link dialog open
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('links'))
      const newLink = page
        .getByTestId('admin-toolbar-row')
        .getByRole('button', { name: 'New link' })
      const mint = await openNewLinkForm(page)

      // WHEN: the admin mints a link
      await mint.getByLabel('Slug').fill('webinar')
      await mint.getByLabel('Destination').fill('https://example.com/webinar')
      await mint.getByRole('button', { name: 'Create link' }).click()

      // THEN: the dialog closes and the toast confirms the write
      await expect(page.getByRole('dialog', { name: 'New link' })).toHaveCount(0)
      await expect(toasts(page, 'success')).toContainText('Link created')

      // AND: it is in the catalogue (the mint really happened), without a reload
      await expect(page.getByText('/l/webinar')).toBeVisible()

      // AND: focus is back on the button that opened the dialog, so the next
      // keypress starts the next link rather than landing on the page body
      await expect(newLink).toBeFocused()

      // AND: reopening it starts afresh — no slug left over from the last mint
      const again = await openNewLinkForm(page)
      await expect(again.getByLabel('Slug')).toHaveValue('')
      await expect(again.getByLabel('Destination')).toHaveValue('')
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-010: a toast never covers the submit button of the form that raised it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a 1280 × 640 window, where the links mint form's "Create link"
      // button sits along the bottom edge — the corner the toaster uses
      await page.setViewportSize({ width: 1280, height: 640 })
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('links'))
      const mint = await openNewLinkForm(page)
      const submit = mint.getByRole('button', { name: 'Create link' })

      // AND: minting fails, so a destructive toast is raised by this form
      await page.route('**/api/admin/links', (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":"boom"}',
            })
          : route.continue()
      )

      // WHEN: the admin submits the form
      await mint.getByLabel('Slug').fill('webinar')
      await mint.getByLabel('Destination').fill('https://example.com/webinar')
      await submit.click()
      const toast = toasts(page, 'destructive')
      await expect(toast).toBeVisible()

      // THEN: the toast and the button do not overlap — the operator can press
      // the button again without dismissing the toast first
      const toastBox = await toast.boundingBox()
      const submitBox = await submit.boundingBox()
      expect(toastBox, 'the toast has no box').not.toBeNull()
      expect(submitBox, 'the submit button has no box').not.toBeNull()
      expect(boxesOverlap(toastBox!, submitBox!)).toBe(false)

      // AND: the button is reachable by a real click while the toast is up
      await submit.click({ trial: true })
    }
  )

  // --------------------------------------------------------------------------
  // Read failed — designed copy and Retry, never the body
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-011: a failed records read says what failed with an inline Retry, never the body and never an empty state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin whose contacts table holds Ada Lovelace
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')

      // AND: the records read fails with a body naming internals
      await failContactsReads(page, 500, '{"error":"Injected 500 (behaviour capture)"}')

      // WHEN: the admin opens the grid
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the designed message says what could not load, with a Retry
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      const retry = content.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()

      // AND: neither the body nor the transport's wording is on screen
      await expect(content.getByText(/Injected 500|Failed to fetch|\{"error"/)).toHaveCount(0)

      // AND: no empty state is drawn under the failure — "nothing here" is a
      // claim the console cannot make about data it could not read
      await expect(content.getByText('No records', { exact: true })).toHaveCount(0)
      await expect(content.getByText('No results', { exact: true })).toHaveCount(0)

      // WHEN: the server recovers and the admin presses Retry
      await page.unroute('**/api/tables/contacts/records**')
      await retry.click()

      // THEN: the rows are drawn and the failure is gone, without a reload
      await expect(contactsGrid(page).getByText('Ada Lovelace')).toBeVisible()
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toHaveCount(0)
    }
  )

  // The records grid maps a 429 to the shared rate-limit line with its Retry.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-012: a rate-limited records read shows the shared rate-limit line with Retry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin whose records read is rate-limited
      await bootAsAdmin({ startServerWithSchema, signIn })
      await failContactsReads(
        page,
        429,
        '{"success":false,"message":"Too many requests","code":"RATE_LIMITED"}'
      )

      // WHEN: the admin opens the grid
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the shared rate-limit line, not the generic refusal, with Retry
      const content = page.locator('#admin-surface-content')
      await expect(
        content.getByText('Too many requests. Wait a moment, then retry.', { exact: true })
      ).toBeVisible()
      await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()
      await expect(content.getByText(/refused this request|RATE_LIMITED/)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-013: a refused sort shows an inline message and puts the header and rows back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on records holding Grace then Ada, in insertion order
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Grace Hopper', 'grace@example.com')
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      await page.goto(consolePath('records', 'contacts'))
      const titles = itemTitles(contactsGrid(page))
      await expect(titles).toHaveText(['Grace Hopper', 'Ada Lovelace'])

      // AND: the server refuses any sorted read
      await page.route(/\/api\/tables\/contacts\/records\?.*sort=/, (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: '{"success":false,"message":"Unsupported sort","code":"BAD_REQUEST"}',
        })
      )
      const refused = page.waitForResponse((res) => /sort=/.test(res.url()) && res.status() === 400)

      // WHEN: the admin sorts by Full name from its column header
      await sortRecordsBy(page, 'Full name')
      await refused

      // THEN: an inline message says the sort failed
      await expect(
        page.locator('#admin-surface-content').getByText('Couldn’t sort by Full name.', {
          exact: true,
        })
      ).toBeVisible()

      // AND: the header reads unsorted again and the rows keep their order
      await expectSortUnclaimed(page, 'Full name')
      await expect(titles).toHaveText(['Grace Hopper', 'Ada Lovelace'])
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-025: a refused sort is told after its one request — it is not asked again while the header claims the sort',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on records holding Grace then Ada, in insertion order
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Grace Hopper', 'grace@example.com')
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      await page.goto(consolePath('records', 'contacts'))
      await expect(itemTitles(contactsGrid(page))).toHaveText(['Grace Hopper', 'Ada Lovelace'])

      // AND: the server refuses every sorted read with a 400 — an answer, not a
      // fault: asking again returns the same refusal — and each one is counted
      let sortedReads = 0
      await page.route(/\/api\/tables\/contacts\/records\?.*sort=/, (route) => {
        sortedReads += 1
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: '{"success":false,"message":"Unsupported sort","code":"BAD_REQUEST"}',
        })
      })

      // WHEN: the admin sorts by Full name from its column header
      await sortRecordsBy(page, 'Full name')

      // THEN: the refusal is told at once — inside the window a retry with
      // backoff would still have been holding the header on its arrow
      await expect(
        page.locator('#admin-surface-content').getByText('Couldn’t sort by Full name.', {
          exact: true,
        })
      ).toBeVisible({ timeout: 2000 })
      await expectSortUnclaimed(page, 'Full name')

      // AND: past the length of the retries' backoff, the refused read was
      // asked exactly once
      await page.waitForTimeout(2500)
      expect(sortedReads).toBe(1)
    }
  )

  // --------------------------------------------------------------------------
  // Session ended — leave for sign-in, come back to where you were
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-014: a 401 from a console read sends the operator to sign in with next set and the session-ended line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, executeQuery, page }) => {
      // GIVEN: an admin reading the contacts grid
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      await page.goto(consolePath('records', 'contacts'))
      await expect(contactsGrid(page).getByText('Ada Lovelace')).toBeVisible()

      // AND: the session ends server-side while the page stays open
      await endSessionsServerSide(executeQuery)
      const unauthorized = page.waitForResponse(
        (res) => res.url().includes('/api/tables/contacts/records') && res.status() === 401
      )

      // WHEN: the records read again (the admin sorts from a column header)
      await sortRecordsBy(page, 'Full name')
      await unauthorized

      // THEN: the console leaves for its sign-in page, carrying where the admin was
      await expect(page).toHaveURL((url) => url.pathname === consolePath('login'))
      expect(nextParam(page.url())).toBe(consolePath('records', 'contacts'))

      // AND: it says why
      await expect(page.getByText(SESSION_ENDED, { exact: true })).toBeVisible()

      // AND: the raw 401 never reached the screen, and no stale grid stayed
      await expect(page.getByText(/Authentication required|UNAUTHORIZED|401/)).toHaveCount(0)
      await expect(contactsGrid(page)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-015: signing in from the session-ended page lands on next, and only on a console path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin whose browser holds no session, arriving at sign-in
      // the way `-014` sends them: `next` names the grid they were reading
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      await page.context().clearCookies()
      const next = consolePath('records', 'contacts')
      await page.goto(`${consolePath('login')}?next=${encodeURIComponent(next)}`)

      // WHEN: they sign in
      await page.getByLabel('Email address').fill(ADMIN.email)
      await page.getByLabel('Password').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: they land back on the grid, not on the console home
      await expect(page).toHaveURL((url) => url.pathname === next)
      await expect(contactsGrid(page).getByText('Ada Lovelace')).toBeVisible()

      // WHEN: a `next` points OFF the console (an open redirect in waiting)
      await page.context().clearCookies()
      await page.goto(
        `${consolePath('login')}?next=${encodeURIComponent('https://evil.example/phish')}`
      )
      await page.getByLabel('Email address').fill(ADMIN.email)
      await page.getByLabel('Password').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: signing in lands on the console home instead
      await expect(page).toHaveURL((url) => url.pathname === consolePath())
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-016: after the session ended server-side, a sidebar navigation goes to sign-in with next, not to the bare 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, executeQuery, page }) => {
      // GIVEN: an admin on the contacts grid whose session then ends server-side
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('records', 'contacts'))
      await expect(contactsGrid(page)).toBeVisible()
      await endSessionsServerSide(executeQuery)

      // WHEN: they follow the sidebar to Runs
      await openNavGroup(page, 'Activity')
      await page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-runs').click()

      // THEN: they reach sign-in, with Runs as where to come back to
      await expect(page).toHaveURL((url) => url.pathname === consolePath('login'))
      expect(nextParam(page.url())).toBe(consolePath('runs'))
      await expect(page.getByText(SESSION_ENDED, { exact: true })).toBeVisible()

      // AND: not the bare "Page not found"
      await expect(page.getByText('Page not found')).toHaveCount(0)
    }
  )

  // --------------------------------------------------------------------------
  // Offline — keep the shell, retry when back
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-017: an SPA navigation while offline keeps the shell and shows an offline state with Retry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, context }) => {
      // GIVEN: an admin on the contacts grid
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('records', 'contacts'))
      await expect(contactsGrid(page)).toBeVisible()

      // AND: the browser goes offline
      await context.setOffline(true)

      // WHEN: the admin follows the sidebar to Runs
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      await openNavGroup(page, 'Activity')
      await dataNav.getByTestId('data-nav-runs').click()

      // THEN: the console is still on screen — not the browser's offline page
      await expect(page).toHaveURL(/\/_admin(\/|$)/)
      await expect(dataNav).toBeVisible()
      await expect(page.getByTestId('design-system-topbar')).toBeVisible()

      // AND: the content region says the console is offline, with a Retry
      const content = page.locator('#admin-surface-content')
      await expect(
        content.getByText('You’re offline. Check your connection, then retry.', { exact: true })
      ).toBeVisible()
      await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()

      await context.setOffline(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-018: back online, the failed navigation is retried on its own without a reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, context }) => {
      // GIVEN: an admin whose SPA navigation to Runs failed offline, with a
      // marker on the document so a full reload would be seen
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('records', 'contacts'))
      await expect(contactsGrid(page)).toBeVisible()
      await page.evaluate(() => {
        ;(window as unknown as { __asyncStateMarker?: string }).__asyncStateMarker = 'same-document'
      })
      await context.setOffline(true)
      // The barrier is the failed request, not the offline state `-017` owns:
      // this criterion is about what happens AFTER, and must not go red on it.
      const failedNavigation = page.waitForEvent('requestfailed')
      await openNavGroup(page, 'Activity')
      await page.getByRole('navigation', { name: 'Console' }).getByTestId('data-nav-runs').click()
      await failedNavigation
      const content = page.locator('#admin-surface-content')

      // WHEN: the browser is back online — and nobody presses anything
      await context.setOffline(false)

      // THEN: Runs is drawn
      await expect(page).toHaveURL((url) => url.pathname === consolePath('runs'))
      await expect(content.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()

      // AND: by an SPA swap, in the same document
      expect(
        await page.evaluate(
          () => (window as unknown as { __asyncStateMarker?: string }).__asyncStateMarker
        )
      ).toBe('same-document')
    }
  )

  // --------------------------------------------------------------------------
  // Not permitted — a role-aware console
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-019: the sidebar lists only what the signed-in role can read, by the rule the API applies',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page }) => {
      // GIVEN: a read-only operator
      await bootAsAdmin({ startServerWithSchema, signIn })
      await signInAsViewer({ signUp, signIn, executeQuery })

      // AND (premise): the API refuses this role the analytics reads and the
      // `audit` records, and grants it the others
      expect((await page.request.get('/api/analytics/overview')).status()).toBe(404)
      expect((await page.request.get('/api/tables/audit/records')).status()).toBe(404)
      expect((await page.request.get('/api/tables/contacts/records')).status()).toBe(200)
      expect((await page.request.get('/api/admin/links')).status()).toBe(200)
      expect((await page.request.get('/api/admin/automations/runs')).status()).toBe(200)

      // WHEN: they open the contacts grid, where the Records disclosure is
      // expanded and lists the tables
      await page.goto(consolePath('records', 'contacts'))
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      await expect(dataNav.getByTestId('data-nav-records-contacts')).toBeVisible()

      // THEN: what the API refuses is not in the sidebar
      await expect(dataNav.getByTestId('data-nav-analytics')).toHaveCount(0)
      await expect(dataNav.getByTestId('data-nav-records-audit')).toHaveCount(0)

      // AND: what it grants stays — the readable table, Links and Runs
      await expect(dataNav.getByTestId('data-nav-records-contacts')).toBeVisible()
      await expect(dataNav.getByTestId('data-nav-links')).toHaveCount(1)
      await expect(dataNav.getByTestId('data-nav-runs')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-020: a read-only operator is offered no write control — absent, not disabled — while the data stays readable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page }) => {
      // GIVEN: one contact and one file, written by the admin
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      const uploaded = await page.request.post('/api/buckets/documents/files', {
        multipart: {
          file: {
            name: 'onboarding-checklist.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('1. Read the handbook'),
          },
        },
      })
      expect(uploaded.status()).toBe(201)

      // AND: a read-only operator signed in
      await signInAsViewer({ signUp, signIn, executeQuery })
      const content = page.locator('#admin-surface-content')

      // WHEN: they open the contacts grid
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the record is readable (control)…
      await expect(contactsGrid(page).getByText('Ada Lovelace')).toBeVisible()
      // …and the record write controls are not drawn at all
      await expect(content.locator('[data-add-row]')).toHaveCount(0)
      await expect(content.getByRole('button', { name: 'Add a record' })).toHaveCount(0)
      await expect(content.getByRole('button', { name: 'Import' })).toHaveCount(0)
      await expect(content.getByRole('button', { name: 'New row' })).toHaveCount(0)

      // WHEN: they open the documents bucket
      await page.goto(consolePath('files', 'documents'))

      // THEN: the file is listed (control) and nothing offers an upload
      await expect(content.getByText('onboarding-checklist.txt').first()).toBeVisible()
      await expect(content.getByRole('button', { name: 'Browse files' })).toHaveCount(0)
      await expect(content.locator('input[type="file"]')).toHaveCount(0)

      // WHEN: they open the invitations page
      await page.goto(consolePath('users') + '?tab=invitations')

      // THEN: the half reads (control) but the invitation form is not drawn
      await expect(
        page
          .getByRole('tablist', { name: 'Users sub-views' })
          .getByRole('tab', { name: 'Invitations' })
      ).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('form', { name: 'Invite a teammate' })).toHaveCount(0)
    }
  )

  // The line and the badge
  // read the role as the app calls it, from the session: an `admin-viewer` never reads
  // « Viewer », the word of another role.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-021: a read-only operator is told so in the words their role is called — "You can read, not change — your role is Admin (read-only)" from 1440px wide, a short "Read-only" below it, and an "Admin (read-only)" badge — and an admin sees neither notice and an Admin badge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page }) => {
      // GIVEN: a read-only operator, whose role is the console's `admin-viewer`
      await bootAsAdmin({ startServerWithSchema, signIn })
      await signInAsViewer({ signUp, signIn, executeQuery })
      const topBar = page.getByTestId('design-system-topbar')
      const account = page.getByRole('button', { name: 'Account' })

      const fullNotice = topBar.getByTestId('read-only-notice')
      const shortNotice = topBar.getByTestId('read-only-notice-short')

      // WHEN: they open two different console pages on a 1440px-wide window
      await page.setViewportSize({ width: 1440, height: 900 })
      for (const path of [consolePath('records', 'contacts'), consolePath('runs')]) {
        await page.goto(path)

        // THEN: the top bar says the console is read-only for them, naming
        // their role as the console calls it, and the short notice is not drawn
        await expect(fullNotice).toBeVisible()
        await expect(fullNotice).toHaveText(
          'You can read, not change — your role is Admin (read-only)'
        )
        await expect(shortNotice).toBeHidden()
      }

      // WHEN: the window narrows to 1280px, too short for the sentence
      await page.setViewportSize({ width: 1280, height: 720 })

      // THEN: the top bar says it in two words instead of dropping it
      await expect(shortNotice).toBeVisible()
      await expect(shortNotice).toHaveText('Read-only')
      await expect(fullNotice).toBeHidden()

      // AND: the account block carries the same words as its badge — never
      // « Viewer », the word of another role
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin (read-only)')
      await expect(topBar.getByText('Viewer', { exact: true })).toHaveCount(0)

      // WHEN: the admin signs in on the same browser
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(consolePath('records', 'contacts'))

      // THEN: neither read-only notice, and the badge reads Admin
      await expect(contactsGrid(page)).toBeVisible()
      await expect(topBar.getByText(/You can read, not change/)).toHaveCount(0)
      await expect(topBar.getByText('Read-only', { exact: true })).toHaveCount(0)
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin')
    }
  )

  // --------------------------------------------------------------------------
  // Loading — a skeleton shaped like the result
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-022: while records load, the grid is marked busy, announced, and its skeleton has one cell per column',
    { tag: ['@spec', '@domain:admin'] },
    // From the `sm` breakpoint up the records are a table (DEC-1689 point 6),
    // so its skeleton is the table's; below `sm` the placeholder items are the
    // platform's own criterion, APP-PAGES-DATA-TABLE-PHONE-ROWS-017.
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin whose records read is held in flight
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      const release = await holdContactsReads(page)

      // WHEN: the admin opens the grid
      await page.goto(consolePath('records', 'contacts'))
      const grid = page.getByRole('grid', { name: 'Records contacts' })

      // THEN: the grid is marked busy and the page announces it is loading
      await expect(grid).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByRole('status').filter({ hasText: 'Loading records' })).toHaveCount(1)

      // AND: each skeleton row has exactly one cell per header cell — the
      // three declared columns plus the selection column
      await expect(grid.locator('tbody tr[data-skeleton-row]').first()).toBeVisible()
      const headerCount = grid.locator('thead th')
      await expect(headerCount).toHaveCount(4)
      const skeletonCells = await grid
        .locator('tbody tr[data-skeleton-row]')
        .evaluateAll((rows) => rows.map((row) => row.children.length))
      expect(new Set(skeletonCells)).toEqual(new Set([await headerCount.count()]))
      await expect(items(grid)).toHaveCount(0)

      // WHEN: the read lands
      release()

      // THEN: the grid is no longer busy, shows the row, and the skeleton is gone
      await expect(phoneItemOf(grid, 'Ada Lovelace')).toBeVisible()
      await expect(grid).not.toHaveAttribute('aria-busy', 'true')
      await expect(grid.locator('[data-skeleton-row]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-023: column widths do not move between loading, failed and loaded',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin whose contacts hold rows of uneven lengths
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      await seedContact(page, 'Grace Brewster Murray Hopper', 'grace.hopper@navy.example.com')
      const grid = page.getByRole('grid', { name: 'Records contacts' })

      // WHEN: the grid is read while LOADING (the read held in flight)
      const release = await holdContactsReads(page)
      await page.goto(consolePath('records', 'contacts'))
      await expect(grid.locator('tbody tr[data-skeleton-row]').first()).toBeVisible()
      const loading = await headerWidths(grid)
      release()
      await page.unroute('**/api/tables/contacts/records**')

      // AND: while FAILED — the barrier is the failed read landing and the
      // skeleton leaving, not the Retry `-011` owns
      await failContactsReads(page, 500, '{"error":"boom"}')
      const failedRead = page.waitForResponse(
        (res) => res.url().includes('/api/tables/contacts/records') && res.status() === 500
      )
      await page.reload()
      await failedRead
      await expect(grid.locator('tbody tr[data-skeleton-row]')).toHaveCount(0)
      const failed = await headerWidths(grid)
      await page.unroute('**/api/tables/contacts/records**')

      // AND: once LOADED
      await page.reload()
      await expect(grid.getByText('Grace Brewster Murray Hopper')).toBeVisible()
      const loaded = await headerWidths(grid)

      // THEN: every column is the same width in all three states
      expect(failed).toEqual(loading)
      expect(loaded).toEqual(loading)
    }
  )

  // --------------------------------------------------------------------------
  // Language — confirm in the language just chosen
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-024: saving French on the profile re-renders in French and confirms it with a French toast',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on their profile, in English
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('profile'))
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // WHEN: they save French (the helper waits out the row's reload)
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the console is French (control: a key it already translates)
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page.getByRole('button', { name: 'Enregistrer' }).first()).toBeVisible()

      // AND: a toast confirms it, in French
      await expect(toasts(page, 'success')).toHaveText(/Langue enregistrée\./)

      // AND: no English toast is on the French console
      await expect(toasts(page).filter({ hasText: /saved|Language/ })).toHaveCount(0)
    }
  )

  // --------------------------------------------------------------------------
  // Read failed, by status — name the table, say what the operator can do
  // --------------------------------------------------------------------------

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-026: a records read failing with a 500 names the table by its plural label — "Quotes couldn’t load." — with Retry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on an app whose quotes table is labelled "Quotes"
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)

      // AND: the quotes read fails with a body naming internals
      await failQuotesReads(page, 500, '{"error":"Injected 500: connection pool exhausted"}')

      // WHEN: the admin opens the quotes grid
      await page.goto(consolePath('records', 'quotes'))

      // THEN: the notice names the table the operator was reading, by the
      // label the app declares — not the generic "records", not the identifier
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Quotes couldn’t load.', { exact: true })).toBeVisible()
      await expect(content.getByText('Couldn’t load records.', { exact: true })).toHaveCount(0)

      // AND: a 5xx is worth trying again, so the notice keeps its Retry
      await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()

      // AND: the body never reaches the screen
      await expect(content.getByText(/Injected 500|connection pool/)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-027: a records read answered 404 says "Quotes isn’t available." with no Retry, because asking again cannot change the answer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the quotes app, whose quotes read answers 404 — the
      // anti-enumeration answer a table the caller may not read gets
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
      await failQuotesReads(
        page,
        404,
        '{"success":false,"message":"Resource not found","code":"NOT_FOUND"}'
      )

      // WHEN: the admin opens the quotes grid
      await page.goto(consolePath('records', 'quotes'))

      // THEN: the notice says the table is not available, by its label
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Quotes isn’t available.', { exact: true })).toBeVisible()

      // AND: it is not the 5xx copy, and it offers no Retry — a 404 is an
      // answer, not an outage
      await expect(content.getByText(/couldn’t load/i)).toHaveCount(0)
      await expect(content.getByRole('button', { name: 'Retry' })).toHaveCount(0)

      // AND: no empty state claims the table holds nothing
      await expect(content.getByText('No results', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-028: while a failing read is retried, the grid never draws the "No results" empty line before the failure notice',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the quotes app, and a page that remembers whether
      // "No results" was EVER drawn in the content region — a flash between two
      // retries is gone before any assertion could look for it
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
      await page.addInitScript(() => {
        const seen = { emptyLine: false }
        ;(window as unknown as { __readFailureWatch: typeof seen }).__readFailureWatch = seen
        new MutationObserver(() => {
          const content = document.getElementById('admin-surface-content')
          if (content?.textContent?.includes('No results') === true) seen.emptyLine = true
        }).observe(document, { childList: true, subtree: true, characterData: true })
      })

      // AND: every quotes read fails with a 5xx, so the grid retries it
      await failQuotesReads(page, 503, '{"error":"Injected 503: upstream unavailable"}')

      // WHEN: the admin opens the quotes grid and the retries run out
      await page.goto(consolePath('records', 'quotes'))
      const content = page.locator('#admin-surface-content')
      await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible({
        timeout: 30_000,
      })

      // THEN: at no moment between the first read and the notice did the grid
      // claim the table was empty — the operator was never told "No results"
      // about rows nobody had read
      const watched = await page.evaluate(
        () =>
          (window as unknown as { __readFailureWatch: { emptyLine: boolean } }).__readFailureWatch
      )
      expect(watched.emptyLine, '"No results" was drawn while the read was failing').toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-029: the sign-in page met with a live session sends the operator on to a console next, and anywhere else to the console home',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin with a live session — where a 401 walk ends when the
      // session was renewed (another tab) before the sign-in page loaded
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
      const loginWithNext = (next: string) =>
        page.request.get(`${consolePath('login')}?next=${encodeURIComponent(next)}`, {
          maxRedirects: 0,
        })

      // WHEN: the sign-in page is asked for with `next` naming a console page
      const back = await loginWithNext(consolePath('records', 'quotes'))

      // THEN: it does not stop on the console home — it sends the operator on
      // to the page they were on
      expect(back.status()).toBe(302)
      expect(redirectPath(back.headers()['location'])).toBe(consolePath('records', 'quotes'))

      // WHEN: `next` points off the console, at a protocol-relative host, or at
      // the sign-in page itself (a loop in waiting)
      for (const next of ['https://evil.example', '//evil', consolePath('login')]) {
        const refused = await loginWithNext(next)

        // THEN: each lands on the console home and nowhere else
        expect(refused.status(), `next=${next}`).toBe(302)
        const location = refused.headers()['location'] ?? ''
        expect(location, `next=${next}`).not.toContain('evil')
        expect(redirectPath(location), `next=${next}`).toBe(consolePath())
      }
    }
  )

  // -- Read failed — the toolbar's writes wait for the read --
  //
  // A button's `disabledWhenRead: { channel, state: failed }` (DEC-1159) holds it back
  // while the read it depends on has failed; the `data-table-toolbar` block sets it on
  // Export, Import and New.
  //
  // The platform's own criteria for the gate are in
  // specs/pages/interactivity/interactive-patterns/button-read-state-gate.spec.ts;
  // these two hold the console's records toolbar, bound on the records channel.

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-030: while a records read is failing with a 5xx, New record, Import CSV and Export CSV are disabled in place, and a Retry that reads gives them back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the quotes app, whose quotes table holds one quote —
      // so Export CSV, held back on an empty table, is drawn at all
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
      const seeded = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { reference: 'Q-2026-041', client: 'Atelier Nord' } },
      })
      expect(seeded.status(), 'seeding Q-2026-041').toBe(201)

      // AND: every quotes read from the browser fails with a 500
      await failQuotesReads(page, 500, '{"error":"Injected 500: connection pool exhausted"}')

      // WHEN: the admin opens the quotes grid and the failure notice is drawn
      await page.goto(consolePath('records', 'quotes'))
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Quotes couldn’t load.', { exact: true })).toBeVisible({
        timeout: 30_000,
      })

      // THEN: the three writes are still where they were — New record in the
      // toolbar, Import CSV and Export CSV in its « More », which still opens, so
      // the row does not reflow under the operator — but none can be chosen: a
      // record created, imported or exported blind is a guess about rows
      // nobody could read
      const toolbar = page.getByRole('toolbar', { name: 'Record controls' })
      await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeDisabled()
      const failingMore = await openRecordsMore(page)
      await expect(failingMore.getByRole('menuitem', { name: 'Import a file' })).toBeDisabled()
      await expect(failingMore.getByRole('menuitem', { name: 'Download a copy' })).toBeDisabled()
      await closeMenus(page)

      // AND: the search box stays usable — a new search asks the read again,
      // and the notice says the operator's filter is kept
      await expect(toolbar.getByRole('searchbox', { name: 'Find a record' })).toBeEnabled()

      // WHEN: the server recovers and the admin presses Retry
      await page.unroute('**/api/tables/quotes/records**')
      await content.getByRole('button', { name: 'Retry' }).click()

      // THEN: the row is read, and the same three controls can be pressed again
      // without a reload — the disabled state belonged to the failed read, not
      // to the page
      await expect(content.getByText('Q-2026-041')).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeEnabled()
      const readMore = await openRecordsMore(page)
      await expect(readMore.getByRole('menuitem', { name: 'Import a file' })).toBeEnabled()
      await expect(readMore.getByRole('menuitem', { name: 'Download a copy' })).toBeEnabled()
      await closeMenus(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-031: when a records read is answered 404, New record and Import CSV stay disabled under the not-available notice, and pressing one opens nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the quotes app, whose quotes read answers 404
      await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
      await failQuotesReads(
        page,
        404,
        '{"success":false,"message":"Resource not found","code":"NOT_FOUND"}'
      )

      // WHEN: the admin opens the quotes grid
      await page.goto(consolePath('records', 'quotes'))
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Quotes isn’t available.', { exact: true })).toBeVisible()

      // THEN: New record and Import CSV are drawn but disabled — a 404 is an
      // answer, so they stay that way: there is no Retry to give them back
      const toolbar = page.getByRole('toolbar', { name: 'Record controls' })
      const newRecord = toolbar.getByRole('button', { name: 'Add a record' })
      await expect(newRecord).toBeDisabled()
      const more = await openRecordsMore(page)
      await expect(more.getByRole('menuitem', { name: 'Import a file' })).toBeDisabled()
      await closeMenus(page)

      // AND: a click reaching New record anyway opens no create drawer and
      // leaves the address alone — disabled means inert, not merely grey
      await newRecord.dispatchEvent('click')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(new URL(page.url()).searchParams.get('record')).toBeNull()
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-034: a failed read of a grid bound to no table names the grid — "Users couldn’t load." — in the console language, never "Couldn’t load records."',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin, and the Users directory — a grid over the users read
      // endpoint rather than a table — whose read fails with a 500
      await bootAsAdmin({ startServerWithSchema, signIn })
      await failUsersReads(page)

      // WHEN: the admin opens Users
      await page.goto(consolePath('users'))

      // THEN: the notice names the grid as the page names it, with its Retry —
      // the sentence a grid over a table gets, naming its table
      const content = page.locator('#admin-surface-content')
      const notice = content.getByRole('alert')
      await expect(notice).toContainText('Users couldn’t load.')
      await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible()
      await expect(content.getByText('Couldn’t load records.', { exact: true })).toHaveCount(0)

      // WHEN: the console is switched to French and Users opened again
      await page.goto(consolePath('profile'))
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto(consolePath('users'))

      // THEN: the same sentence, in French, naming the French grid
      await expect(content.getByRole('alert')).toContainText(
        'Utilisateurs : chargement impossible.'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-038: when the first page of Users or Run history came with the page and a later read fails, a failed sort keeps the rows and the header as they were, and a next page that cannot be read says so by the list’s name with a Retry that opens it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, executeQuery }) => {
      // GIVEN: an admin whose Users and Run history each hold two pages
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedTwoPagesOfUsersAndRuns(executeQuery)

      // WHEN: a sort, then the next page, answers a 500 on each list
      // THEN: each says what failed, claims nothing about the rows, and Retry
      // opens the page she asked for
      await expectLaterReadFailureTold(page, USERS_LIST)
      await expectLaterReadFailureTold(page, RUNS_LIST)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-039: when the server cannot read the first page of Users or Run history, the page still opens, says so by the list’s name, claims neither an empty list nor a count, and Retry draws the list once it can be read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, executeQuery }) => {
      // GIVEN: an admin whose Users and Run history each hold two pages
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedTwoPagesOfUsersAndRuns(executeQuery)

      // WHEN: she opens each list while a table its read needs is away
      // THEN: the page opens and says the list couldn't load, and Retry draws it
      // once the table is back
      await expectServerReadFailureTold(page, executeQuery, USERS_NEEDS)
      await expectServerReadFailureTold(page, executeQuery, RUNS_NEEDS)
    }
  )

  // --------------------------------------------------------------------------
  // An internal error names its request and offers a report (DEC-770)
  // --------------------------------------------------------------------------

  // The request id is a REAL one: the server's non-production `GET /test/error`
  // route throws, so the server records that internal error under the id its
  // `X-Request-Id` header names. The records read is then answered, at the
  // browser, with the 500 envelope that names that id (the envelope
  // API-ERRORS-024 pins) — dropping the table instead takes the whole console
  // page down with it, so the grid's own failure state is never reached. The address is
  // the server's, never the browser's: the signature the title carries is kept on the
  // server and never sent in an error body, so the console asks `GET
  // /api/admin/reports/requests/:requestId` (DEC-771) and links what it answers. The
  // three controls: a 500 that names no request, and a 500 naming a request this server
  // kept nothing under (a proxy's or a forged id — the report read answers 404), are
  // not failures this server can describe; a 429 is not Sovrium's fault. None offers a
  // report. A report read that itself FAILS is not a refusal: the notice says the
  // report could not be prepared and points at the id, rather than losing the link
  // silently.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-035: a records read that fails with an internal error says so in one alert, shows its request id with a copy control and links, in a new tab, the prefilled bug report the server answers for that request; no request id or a rate limit offers neither, a 404 report read says the error is no longer kept, a failed report read says to quote the id and opens a blank issue, and a failure the deployment can fix says what to do instead of offering a report',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page, context }) => {
      // GIVEN: an admin whose contacts table holds Ada Lovelace
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')

      // AND: an internal error the server recorded, and its request id
      const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(thrown.status()).toBe(500)
      const requestId = thrown.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')

      // AND: the records read answers that internal error
      await failContactsReads(
        page,
        500,
        JSON.stringify({
          success: false,
          error: 'Internal Server Error',
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred. Please try again later.',
          requestId,
        })
      )

      // AND: the report read held in flight, so its pending state can be read
      const releaseReport: { open?: () => void } = {}
      const reportHeld = new Promise<void>((resolve) => {
        releaseReport.open = resolve
      })
      await page.route(`**/api/admin/reports/requests/${requestId}`, async (route) => {
        await reportHeld
        await route.continue()
      })

      // WHEN: the admin opens the grid
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the designed failure line, with the request it names
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      await expect(content.getByText(requestId)).toBeVisible()

      // AND: while the report is prepared, its place is held by a disabled slot
      // that says so, and no link is offered yet
      const pending = content.locator('[data-report-pending]')
      await expect(pending).toHaveText('Preparing the report…')
      await expect(pending).toHaveAttribute('aria-disabled', 'true')
      await expect(reportLinkIn(content)).toHaveCount(0)
      releaseReport.open?.()
      await expect(pending).toHaveCount(0)
      await page.unroute(`**/api/admin/reports/requests/${requestId}`)

      // AND: the sentence alone is the alert — the id, the link that arrives
      // after its own read, and Retry follow it rather than being read inside it
      await expect(content.getByRole('alert')).toHaveCount(1)
      await expect(content.getByRole('alert')).toHaveText('Contacts couldn’t load.')

      // AND: under it, what happened and what to do
      await expect(content.getByText(READ_FAILED_LINE, { exact: true })).toBeVisible()

      // AND: a Report on GitHub link, which says it opens GitHub in a new tab,
      // is described by where it goes, and opens a prefilled bug report there
      const reportLink = reportLinkIn(content)
      await expect(reportLink).toBeVisible()
      await expect(reportLink).toHaveAccessibleDescription(REPORT_HINT)
      await expect(reportLink).toHaveAttribute('target', '_blank')
      await expect(reportLink).toHaveAttribute('rel', /noopener/)

      const rawHref = (await reportLink.getAttribute('href')) ?? ''
      const href = new URL(rawHref)
      expect(`${href.origin}${href.pathname}`).toBe('https://github.com/sovrium/sovrium/issues/new')
      expect(href.searchParams.get('template')).toBe('bug.yml')
      expect(href.searchParams.get('title') ?? '').toMatch(
        /^[a-z]+: [A-Z][A-Za-z0-9]* \[sig:[0-9a-f]{8}\]$/
      )

      // AND: it is exactly the address the server's report read answers for
      // that request — the console links it, it does not build one
      const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
      expect(answered.status()).toBe(200)
      expect(((await answered.json()) as { readonly url: string }).url).toBe(rawHref)
      expect(href.searchParams.get('version') ?? '').toMatch(/^\d+\.\d+\.\d+/)
      expect(href.searchParams.get('database')).toMatch(/^(SQLite|PostgreSQL)$/)
      // The dropdowns may not be selected from an address, so the same facts
      // open the steps text field in an `Environment:` block (DEC-770)
      const steps = href.searchParams.get('steps') ?? ''
      expect(steps).toMatch(/^Environment:\n/)
      expect(steps).toMatch(/^- database: (SQLite|PostgreSQL)$/m)
      expect(href.searchParams.get('logs') ?? '').toContain(requestId)
      for (const key of ['labels', 'assignees', 'milestone', 'projects']) {
        expect(href.searchParams.has(key)).toBe(false)
      }

      // AND: the report carries no driver text or schema name the body hid
      expect(decodeURIComponent(href.toString())).not.toMatch(
        /SQLSTATE|relation .* does not exist/i
      )

      // WHEN: the admin copies the request id
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const copyId = content.getByRole('button', { name: 'Copy request ID', exact: true })
      await copyId.click()

      // THEN: the id is on the clipboard, and the copy is announced
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(requestId)
      await expect(content.getByRole('status').filter({ hasText: 'Copied' })).toHaveCount(1)

      // AND: from the copy control the keyboard reaches the report, then Retry —
      // the recovery is the last action, not the first
      await copyId.focus()
      await page.keyboard.press('Tab')
      await expect(reportLink).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(content.getByRole('button', { name: 'Retry' })).toBeFocused()

      // WHEN: a 500 arrives that names no request (a proxy's, not this server's)
      await page.unroute('**/api/tables/contacts/records**')
      await failContactsReads(page, 500, INTERNAL_FAILURE)
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the same failure line, and neither an id to copy nor a report
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      await expect(content.getByRole('button', { name: 'Copy request ID' })).toHaveCount(0)
      await expect(reportLinkIn(content)).toHaveCount(0)

      // WHEN: a 500 names a request this server kept nothing under
      const forgedId = 'edge-proxy-7Hq2'
      expect((await page.request.get(`/api/admin/reports/requests/${forgedId}`)).status()).toBe(404)
      await page.unroute('**/api/tables/contacts/records**')
      await failContactsReads(
        page,
        500,
        JSON.stringify({
          success: false,
          error: 'Internal Server Error',
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred. Please try again later.',
          requestId: forgedId,
        })
      )
      const askedForForged = page.waitForResponse((response) =>
        response.url().endsWith(`/api/admin/reports/requests/${forgedId}`)
      )
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the console asked for that report, was answered 404, and draws the
      // failure line with no report action — there is no report to give
      expect((await askedForForged).status()).toBe(404)
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      await expect(reportLinkIn(content)).toHaveCount(0)

      // AND: the id stays, with its copy control — useful in the server's logs —
      // and a line says why there is no report: the error is no longer kept
      await expect(content.getByText(forgedId, { exact: true })).toBeVisible()
      await expect(content.getByRole('button', { name: 'Copy request ID' })).toBeVisible()
      await expect(content.locator('[data-report-expired]')).toHaveText(REPORT_EXPIRED)
      await expect(content.getByText(REPORT_UNAVAILABLE, { exact: true })).toHaveCount(0)
      await expect(content.getByRole('link', { name: BLANK_ISSUE_LINK_NAME })).toHaveCount(0)

      // WHEN: the request is a real kept one, but the report read itself fails
      await page.unroute('**/api/tables/contacts/records**')
      await failContactsReads(page, 500, internalErrorEnvelope(requestId))
      await page.route(`**/api/admin/reports/requests/${requestId}`, (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: '{"success":false,"code":"SERVICE_UNAVAILABLE"}',
        })
      )
      await page.goto(consolePath('records', 'contacts'))

      // THEN: no prefilled report, and a line saying it could not be prepared,
      // so the operator knows to quote the id rather than that there is no bug
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      await expect(content.locator('[data-report-unavailable]')).toHaveText(REPORT_UNAVAILABLE)
      await expect(content.getByText(requestId, { exact: true })).toBeVisible()
      await expect(reportLinkIn(content)).toHaveCount(0)

      // AND: a blank issue still opens, prefilled with the installation's facts
      const installation = await page.request.get('/api/admin/reports/installation')
      expect(installation.status()).toBe(200)
      const blankIssue = content.getByRole('link', { name: BLANK_ISSUE_LINK_NAME, exact: true })
      await expect(blankIssue).toHaveAttribute(
        'href',
        ((await installation.json()) as { readonly url: string }).url
      )
      await expect(blankIssue).toHaveAttribute('target', '_blank')
      await page.unroute(`**/api/admin/reports/requests/${requestId}`)

      // WHEN: the report read answers that the failure is the deployment's to
      // fix — a table the app declares is missing from its database — rather
      // than a bug (DEC-787). The read is answered at the browser: a kept
      // failure of that class needs a table dropped under the running app,
      // which takes the console page down before the grid's own state.
      await page.route(`**/api/admin/reports/requests/${requestId}`, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ fix: 'database-schema-drift' }),
        })
      )
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the notice says what to do, in place of a report
      await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
      const fix = content.locator('[data-report-fix="database-schema-drift"]')
      await expect(fix).toHaveText(
        'A table this app declares is missing from the database. Restore it, or restart Sovrium so it migrates the schema, then reload.'
      )

      // AND: it offers no report, no public-issue hint and no "couldn't be
      // prepared" line — there is no bug to file
      await expect(reportLinkIn(content)).toHaveCount(0)
      await expect(content.getByText(REPORT_HINT, { exact: true })).toHaveCount(0)
      await expect(content.getByText(REPORT_UNAVAILABLE, { exact: true })).toHaveCount(0)

      // AND: no line asks the operator to report it either — the cause is theirs
      await expect(content.getByText(READ_FAILED_LINE, { exact: true })).toHaveCount(0)

      // AND: the id, its copy control and Retry remain
      await expect(content.getByText(requestId, { exact: true })).toBeVisible()
      await expect(content.getByRole('button', { name: 'Copy request ID' })).toBeVisible()
      await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()
      await page.unroute(`**/api/admin/reports/requests/${requestId}`)

      // WHEN: the read is rate-limited instead
      await page.unroute('**/api/tables/contacts/records**')
      await failContactsReads(
        page,
        429,
        '{"success":false,"message":"Too many requests","code":"RATE_LIMITED"}'
      )
      await page.goto(consolePath('records', 'contacts'))

      // THEN: the rate-limit line, and no report action
      await expect(
        content.getByText('Too many requests. Wait a moment, then retry.', { exact: true })
      ).toBeVisible()
      await expect(reportLinkIn(content)).toHaveCount(0)
    }
  )

  // (DEC-791) A write that fails with an internal error names a request just as a read
  // does, and the operator needs the same id and the same report — here in the create
  // drawer, whose alert stays on screen.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-036: a record create that fails with an internal error keeps the drawer open with its one alert, and shows the request id it names with a copy control and the report the server answers for that request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin who has filled the create drawer, and an internal error
      // the server kept under a request id
      await bootAsAdmin({ startServerWithSchema, signIn })
      const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(thrown.status()).toBe(500)
      const requestId = thrown.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')
      const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
      expect(answered.status()).toBe(200)
      const { url } = (await answered.json()) as { readonly url: string }
      const drawer = await openCreateDrawer(page)
      await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('Ada Lovelace')
      await drawer.getByRole('textbox', { name: /^work.email( \*)?$/i }).fill('ada@example.com')

      // AND: the create answers that internal error
      await refuseContactsCreate(page, 500, internalErrorEnvelope(requestId))

      // WHEN: the admin saves
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer stays open, its one alert says the save failed
      await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
      await expect(page).toHaveURL(/[?&]record=new(&|$)/)

      // AND: it names the request, with a control to copy it
      await expect(drawer.getByText(requestId, { exact: true })).toBeVisible()
      await expect(
        drawer.getByRole('button', { name: 'Copy request ID', exact: true })
      ).toBeVisible()

      // AND: it links, in a new tab, exactly the address the report read answers
      const reportLink = reportLinkIn(drawer)
      await expect(reportLink).toHaveAttribute('href', url)
      await expect(reportLink).toHaveAttribute('target', '_blank')
      await expect(reportLink).toHaveAccessibleDescription(REPORT_HINT)

      // AND (control): a create that fails naming no request offers neither
      await page.unroute('**/api/tables/contacts/records')
      await refuseContactsCreate(page, 500, INTERNAL_FAILURE)
      await drawer.getByRole('button', { name: 'Save' }).click()
      await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
      await expect(drawer.getByRole('button', { name: 'Copy request ID' })).toHaveCount(0)
      await expect(reportLinkIn(drawer)).toHaveCount(0)
    }
  )

  // (DEC-791) An action's failure toast is the other write surface. A toast leaves the
  // screen, so it names the request id — the one thing an operator must quote — beside
  // the automation it failed on.
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-037: a Pause that fails with an internal error toasts the automation by name and names the request id the error answered',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the automations catalogue, `weekly-digest` Active,
      // and an internal error the server kept under a request id
      await bootAsAdmin({ startServerWithSchema, signIn })
      const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(thrown.status()).toBe(500)
      const requestId = thrown.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')
      const row = await digestRow(page)
      await expect(row).toContainText('Active')

      // AND: the pause answers that internal error
      await page.route('**/api/admin/automations/weekly-digest/pause', (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: internalErrorEnvelope(requestId),
        })
      )

      // WHEN: the admin pauses it and confirms
      await pauseDigest(page, row)

      // THEN: the destructive toast names the automation and the request
      const toast = toasts(page, 'destructive')
      await expect(toast).toHaveText(/Couldn’t pause weekly-digest\./)
      await expect(toast).toContainText(requestId)

      // AND: the row is exactly as it was
      await expect(row).toContainText('Active')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — ONE workflow over every async state.
  // Two boots: `asyncApp` for the write, toast, session, offline and role states, then
  // `quotesApp` (fresh database) for the read failures named by a table label (-026 …
  // -029). The steps are ordered so each leaves the page usable by the next — the
  // session-ending steps sign back in, the read-only steps hand back to the admin, and
  // the language switch, which changes every later string, runs last.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-REGRESSION: an operator meets every async state once — refused and failed writes, named toasts, failed and retried reads, an ended session, offline, the read-only role, loading and a language change',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, signUp, executeQuery, page, context }) => {
      test.setTimeout(240_000)
      await bootAsAdmin({ startServerWithSchema, signIn })
      await seedContact(page, 'Grace Hopper', 'grace@example.com')
      await seedContact(page, 'Ada Lovelace', 'ada@example.com')
      const content = page.locator('#admin-surface-content')
      const grid = contactsGrid(page)
      const dataNav = page.getByRole('navigation', { name: 'Console' })

      const loading =
        await test.step('ADMIN-DASHBOARD-ASYNC-STATE-022: loading marks the grid busy with a column-shaped skeleton', async () => {
          const release = await holdContactsReads(page)
          await page.goto(consolePath('records', 'contacts'))
          const table = page.getByRole('grid', { name: 'Records contacts' })
          await expect(table).toHaveAttribute('aria-busy', 'true')
          await expect(page.getByRole('status').filter({ hasText: 'Loading records' })).toHaveCount(
            1
          )
          await expect(table.locator('tbody tr[data-skeleton-row]').first()).toBeVisible()
          const skeletonCells = await table
            .locator('tbody tr[data-skeleton-row]')
            .evaluateAll((rows) => rows.map((row) => row.children.length))
          expect(new Set(skeletonCells)).toEqual(new Set([4]))
          const widths = await headerWidths(table)
          release()
          await page.unroute('**/api/tables/contacts/records**')
          await expect(table.getByText('Ada Lovelace')).toBeVisible()
          await expect(table).not.toHaveAttribute('aria-busy', 'true')
          return widths
        })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-023: column widths match loading and loaded', async () => {
        expect(await headerWidths(page.getByRole('grid', { name: 'Records contacts' }))).toEqual(
          loading
        )
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-011: a failed read says what failed, with Retry', async () => {
        await failContactsReads(page, 500, '{"error":"Injected 500 (behaviour capture)"}')
        await page.goto(consolePath('records', 'contacts'))
        await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
        await expect(content.getByText(/Injected 500|Failed to fetch/)).toHaveCount(0)
        await expect(content.getByText('No records', { exact: true })).toHaveCount(0)
        await page.unroute('**/api/tables/contacts/records**')
        await content.getByRole('button', { name: 'Retry' }).click()
        await expect(grid.getByText('Ada Lovelace')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-012: a 429 shows the shared rate-limit line', async () => {
        await failContactsReads(
          page,
          429,
          '{"success":false,"message":"Too many requests","code":"RATE_LIMITED"}'
        )
        await page.goto(consolePath('records', 'contacts'))
        await expect(
          content.getByText('Too many requests. Wait a moment, then retry.', { exact: true })
        ).toBeVisible()
        await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()
        await expect(reportLinkIn(content)).toHaveCount(0)
        await page.unroute('**/api/tables/contacts/records**')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-035: an internal error says so in one alert, shows its request id to copy and links the report the server answers; a request it kept nothing under offers none', async () => {
        const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
        expect(thrown.status()).toBe(500)
        const requestId = thrown.headers()['x-request-id'] ?? ''
        expect(requestId).not.toBe('')
        await failContactsReads(
          page,
          500,
          JSON.stringify({ success: false, code: 'INTERNAL_ERROR', requestId })
        )
        await page.goto(consolePath('records', 'contacts'))
        await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
        await expect(content.getByText(requestId)).toBeVisible()
        await expect(content.getByRole('alert')).toHaveText('Contacts couldn’t load.')
        await expect(content.getByRole('button', { name: 'Copy request ID' })).toBeVisible()
        const reportLink = reportLinkIn(content)
        await expect(reportLink).toHaveAccessibleDescription(REPORT_HINT)
        await expect(reportLink).toHaveAttribute('target', '_blank')
        await expect(reportLink).toHaveAttribute('rel', /noopener/)
        const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
        expect(answered.status()).toBe(200)
        await expect(reportLink).toHaveAttribute(
          'href',
          ((await answered.json()) as { readonly url: string }).url
        )
        await page.unroute('**/api/tables/contacts/records**')
        await failContactsReads(
          page,
          500,
          JSON.stringify({ success: false, code: 'INTERNAL_ERROR', requestId: 'edge-proxy-7Hq2' })
        )
        const askedForForged = page.waitForResponse((response) =>
          response.url().endsWith('/api/admin/reports/requests/edge-proxy-7Hq2')
        )
        await page.goto(consolePath('records', 'contacts'))
        expect((await askedForForged).status()).toBe(404)
        await expect(content.getByText('Contacts couldn’t load.', { exact: true })).toBeVisible()
        await expect(reportLinkIn(content)).toHaveCount(0)
        await page.unroute('**/api/tables/contacts/records**')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-036: a create that fails with an internal error keeps the drawer, names the request and links its report', async () => {
        const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
        const requestId = thrown.headers()['x-request-id'] ?? ''
        expect(requestId).not.toBe('')
        const answered = await page.request.get(`/api/admin/reports/requests/${requestId}`)
        expect(answered.status()).toBe(200)
        const drawer = await openCreateDrawer(page)
        await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('Ada Lovelace')
        await drawer.getByRole('textbox', { name: /^work.email( \*)?$/i }).fill('ada@example.com')
        await refuseContactsCreate(page, 500, internalErrorEnvelope(requestId))
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
        await expect(drawer.getByText(requestId, { exact: true })).toBeVisible()
        await expect(
          drawer.getByRole('button', { name: 'Copy request ID', exact: true })
        ).toBeVisible()
        await expect(reportLinkIn(drawer)).toHaveAttribute(
          'href',
          ((await answered.json()) as { readonly url: string }).url
        )
        await page.unroute('**/api/tables/contacts/records')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-013: a refused sort puts the header and rows back', async () => {
        await page.goto(consolePath('records', 'contacts'))
        const titles = itemTitles(grid)
        await expect(titles).toHaveText(['Grace Hopper', 'Ada Lovelace'])
        await page.route(/\/api\/tables\/contacts\/records\?.*sort=/, (route) =>
          route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: '{"success":false,"message":"Unsupported sort","code":"BAD_REQUEST"}',
          })
        )
        await sortRecordsBy(page, 'Full name')
        await expect(
          content.getByText('Couldn’t sort by Full name.', { exact: true })
        ).toBeVisible()
        await expectSortUnclaimed(page, 'Full name')
        await expect(titles).toHaveText(['Grace Hopper', 'Ada Lovelace'])
        await page.unroute(/\/api\/tables\/contacts\/records\?.*sort=/)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-025: a refused sort is asked once, not retried', async () => {
        await page.goto(consolePath('records', 'contacts'))
        await expect(grid.getByText('Ada Lovelace')).toBeVisible()
        let sortedReads = 0
        await page.route(/\/api\/tables\/contacts\/records\?.*sort=/, (route) => {
          sortedReads += 1
          return route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: '{"success":false,"message":"Unsupported sort","code":"BAD_REQUEST"}',
          })
        })
        await sortRecordsBy(page, 'Full name')
        await expect(content.getByText('Couldn’t sort by Full name.', { exact: true })).toBeVisible(
          { timeout: 2000 }
        )
        await page.waitForTimeout(2500)
        expect(sortedReads).toBe(1)
        await page.unroute(/\/api\/tables\/contacts\/records\?.*sort=/)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-002: the create drawer labels its controls and marks the required ones', async () => {
        const drawer = await openCreateDrawer(page)
        const fullName = drawer.getByRole('textbox', { name: 'Full name', exact: true })
        const workEmail = drawer.getByRole('textbox', { name: 'Work email', exact: true })
        const company = drawer.getByRole('textbox', { name: 'Company', exact: true })
        await expect(fullName).toBeVisible()
        await expect(workEmail).toBeVisible()
        await expect(company).toBeVisible()
        await expect(drawer.getByText('full_name', { exact: true })).toHaveCount(0)
        expect(await isRequired(fullName)).toBe(true)
        expect(await isRequired(workEmail)).toBe(true)
        expect(await isRequired(company)).toBe(false)
        await expect(drawer.locator('label').filter({ hasText: 'Full name' })).toContainText('*')
        await expect(drawer.locator('label').filter({ hasText: 'Company' })).not.toContainText('*')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-001: a field refusal is drawn under each field, the drawer kept open', async () => {
        const drawer = await openCreateDrawer(page)
        await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('A. L.')
        await drawer
          .getByRole('textbox', { name: /^work.email( \*)?$/i })
          .fill('ada@personal.example')
        await drawer.getByRole('textbox', { name: /^company$/i }).fill('Analytical Engines Ltd')
        await refuseContactsCreate(page, 400, FIELD_REFUSAL)
        await drawer.getByRole('button', { name: 'Save' }).click()
        const fullName = drawer.getByRole('textbox', { name: /^full.name( \*)?$/i })
        await expect(fullName).toHaveAttribute('aria-invalid', 'true')
        await expect(fullName).toHaveAccessibleDescription(
          'Enter the contact’s full name, not initials.'
        )
        await expect(
          drawer.getByRole('textbox', { name: /^work.email( \*)?$/i })
        ).toHaveAccessibleDescription('Use a work address, not a personal one.')
        await expect(drawer.getByRole('textbox', { name: /^company$/i })).toHaveValue(
          'Analytical Engines Ltd'
        )
        await page.unroute('**/api/tables/contacts/records')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-003: a non-field failure is one alert in the drawer, never the body', async () => {
        const drawer = await openCreateDrawer(page)
        await drawer.getByRole('textbox', { name: /^full.name( \*)?$/i }).fill('Alan Turing')
        await drawer.getByRole('textbox', { name: /^work.email( \*)?$/i }).fill('alan@example.com')
        await refuseContactsCreate(page, 500, INTERNAL_FAILURE)
        await drawer.getByRole('button', { name: 'Save' }).click()
        await expect(drawer.getByRole('alert')).toHaveText('Couldn’t save the record. Try again.')
        await expect(drawer.getByRole('textbox', { name: /^full.name( \*)?$/i })).toHaveValue(
          'Alan Turing'
        )
        await expect(page.getByText(/connection pool exhausted|Injected 500/)).toHaveCount(0)
        await page.unroute('**/api/tables/contacts/records')
        const listed = await page.request.get('/api/tables/contacts/records')
        expect(((await listed.json()) as { records?: unknown[] }).records ?? []).toHaveLength(2)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-004: a failed Pause toasts the automation and leaves it Active', async () => {
        await page.route('**/api/admin/automations/weekly-digest/pause', (route) =>
          route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' })
        )
        const row = await digestRow(page)
        await pauseDigest(page, row)
        await expect(toasts(page, 'destructive')).toHaveText(/Couldn’t pause weekly-digest\./)
        await expect(row).toContainText('Active')
        expect(await rowActionNames(row)).toContain('Pause')
        await page.unroute('**/api/admin/automations/weekly-digest/pause')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-005: a successful Pause toasts the automation by name', async () => {
        const row = await digestRow(page)
        await pauseDigest(page, row)
        await expect(row).toContainText('Paused')
        await expect(toasts(page, 'success')).toHaveText(/weekly-digest paused/)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-032: Retry on a failed Pause pauses without asking again', async () => {
        const resumed = await page.request.post('/api/admin/automations/weekly-digest/resume')
        expect(resumed.ok()).toBe(true)
        let pauses = 0
        await page.route('**/api/admin/automations/weekly-digest/pause', (route) => {
          pauses += 1
          return pauses === 1
            ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"x"}' })
            : route.continue()
        })
        const row = await digestRow(page)
        await pauseDigest(page, row)
        const failed = toasts(page, 'destructive').filter({
          hasText: 'Couldn’t pause weekly-digest.',
        })
        await failed.getByRole('button', { name: 'Retry' }).click()
        await expect(page.getByRole('alertdialog')).toHaveCount(0)
        await expect.poll(() => pauses).toBe(2)
        await expect(failed).toHaveCount(0)
        await expect(row).toContainText('Paused')
        await page.unroute('**/api/admin/automations/weekly-digest/pause')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-037: a Pause that fails with an internal error toasts the automation and the request id', async () => {
        const resumed = await page.request.post('/api/admin/automations/weekly-digest/resume')
        expect(resumed.ok()).toBe(true)
        const thrown = await page.request.get('/test/error', { headers: { Accept: 'text/html' } })
        const requestId = thrown.headers()['x-request-id'] ?? ''
        expect(requestId).not.toBe('')
        await page.route('**/api/admin/automations/weekly-digest/pause', (route) =>
          route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: internalErrorEnvelope(requestId),
          })
        )
        const row = await digestRow(page)
        await expect(row).toContainText('Active')
        await pauseDigest(page, row)
        const toast = toasts(page, 'destructive').filter({ hasText: requestId })
        await expect(toast).toHaveText(/Couldn’t pause weekly-digest\./)
        await expect(row).toContainText('Active')
        await page.unroute('**/api/admin/automations/weekly-digest/pause')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-006: a failed upload toasts the file with a Retry that sends it again, and draws no chip', async () => {
        await page.goto(consolePath('files', 'documents'))
        await page.route('**/api/admin/buckets/documents/files', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: '{"error":"boom"}',
              })
            : route.continue()
        )
        await content.locator('input[type="file"]').setInputFiles({
          name: 'q3-board-report.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 board report'),
        })
        const toast = toasts(page, 'destructive').filter({ hasText: 'q3-board-report.pdf' })
        await expect(toast).toHaveText(/Couldn’t upload q3-board-report\.pdf\./)
        await expect(
          content.getByRole('listitem').filter({ hasText: 'Upload failed' })
        ).toHaveCount(0)
        expect(await documentsFileNames(page)).not.toContain('q3-board-report.pdf')
        await page.unroute('**/api/admin/buckets/documents/files')
        await toast.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect.poll(() => documentsFileNames(page)).toContain('q3-board-report.pdf')
        await expect(toast).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-007: a failed export is said under Export with Retry, and a retry replaces it', async () => {
        await page.goto(consolePath('gdpr'))
        let refuseNext = true
        await page.route('**/api/account/export', (route) => {
          if (!refuseNext) return route.continue()
          refuseNext = false
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":"boom"}',
          })
        })
        const exportButton = page.getByRole('button', { name: 'Generate export' })
        await exportButton.click()
        const alert = page.getByRole('alert').filter({
          hasText: 'Couldn’t prepare your export. Nothing was sent.',
        })
        await expect(alert).toBeVisible()
        await expect(toasts(page, 'destructive')).toHaveCount(0)
        await expect(exportButton).toBeEnabled()
        const download = page.waitForEvent('download')
        await alert.getByRole('button', { name: 'Retry' }).click()
        await download
        await expect(page.getByTestId('gdpr-export-status')).toHaveText(
          'Export ready. The download has started.'
        )
        await page.unroute('**/api/account/export')
      })

      const inviteEmail = page
        .getByRole('form', { name: 'Invite a teammate' })
        .getByLabel('Email address')

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-008: a sent invitation toasts the invitee', async () => {
        await page.goto(consolePath('users') + '?tab=invitations')
        await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
        await inviteEmail.fill('grace@example.com')
        await page
          .getByRole('form', { name: 'Invite a teammate' })
          .getByRole('button', { name: 'Send invitation' })
          .click()
        await expect(page.getByRole('row').filter({ hasText: 'grace@example.com' })).toBeVisible()
        await expect(toasts(page, 'success')).toHaveText(
          /Invitation created for grace@example\.com/
        )
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-033: an address that already belongs to a member is told on the Email field', async () => {
        await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
        const toastsBefore = await toasts(page, 'destructive').count()
        await inviteEmail.fill(ADMIN.email)
        await page
          .getByRole('form', { name: 'Invite a teammate' })
          .getByRole('button', { name: 'Send invitation' })
          .click()
        await expect(inviteEmail).toHaveAttribute('aria-invalid', 'true')
        await expect(inviteEmail).toHaveAccessibleDescription(
          'This address already belongs to a member. They can reset their password from the sign-in page.'
        )
        await expect(toasts(page, 'destructive')).toHaveCount(toastsBefore)
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-009: the create form resets and refocuses', async () => {
        await page.goto(consolePath('links'))
        const mint = await openNewLinkForm(page)
        await mint.getByLabel('Slug').fill('webinar')
        await mint.getByLabel('Destination').fill('https://example.com/webinar')
        await mint.getByRole('button', { name: 'Create link' }).click()
        await expect(page.getByRole('dialog', { name: 'New link' })).toHaveCount(0)
        await expect(page.getByText('/l/webinar')).toBeVisible()
        await expect(
          page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'New link' })
        ).toBeFocused()
        await expect((await openNewLinkForm(page)).getByLabel('Slug')).toHaveValue('')
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-010: a toast never covers the submit button', async () => {
        await page.setViewportSize({ width: 1280, height: 640 })
        await page.goto(consolePath('links'))
        const mint = await openNewLinkForm(page)
        const submit = mint.getByRole('button', { name: 'Create link' })
        await page.route('**/api/admin/links', (route) =>
          route.request().method() === 'POST'
            ? route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: '{"error":"boom"}',
              })
            : route.continue()
        )
        await mint.getByLabel('Slug').fill('webinar')
        await mint.getByLabel('Destination').fill('https://example.com/webinar')
        await submit.click()
        const toast = toasts(page, 'destructive')
        await expect(toast).toBeVisible()
        expect(boxesOverlap((await toast.boundingBox())!, (await submit.boundingBox())!)).toBe(
          false
        )
        await page.unroute('**/api/admin/links')
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-017: offline navigation keeps the shell and shows Retry', async () => {
        await page.goto(consolePath('records', 'contacts'))
        await expect(grid).toBeVisible()
        await page.evaluate(() => {
          ;(window as unknown as { __asyncStateMarker?: string }).__asyncStateMarker =
            'same-document'
        })
        await context.setOffline(true)
        await openNavGroup(page, 'Activity')
        await dataNav.getByTestId('data-nav-runs').click()
        await expect(page).toHaveURL(/\/_admin(\/|$)/)
        await expect(dataNav).toBeVisible()
        await expect(
          content.getByText('You’re offline. Check your connection, then retry.', { exact: true })
        ).toBeVisible()
        await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-018: back online, the navigation retries on its own', async () => {
        await context.setOffline(false)
        await expect(page).toHaveURL((url) => url.pathname === consolePath('runs'))
        await expect(content.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
        expect(
          await page.evaluate(
            () => (window as unknown as { __asyncStateMarker?: string }).__asyncStateMarker
          )
        ).toBe('same-document')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-014: a 401 read leaves for sign-in with next', async () => {
        await page.goto(consolePath('records', 'contacts'))
        await expect(grid.getByText('Ada Lovelace')).toBeVisible()
        await endSessionsServerSide(executeQuery)
        await sortRecordsBy(page, 'Full name')
        await expect(page).toHaveURL((url) => url.pathname === consolePath('login'))
        expect(nextParam(page.url())).toBe(consolePath('records', 'contacts'))
        await expect(page.getByText(SESSION_ENDED, { exact: true })).toBeVisible()
        await expect(page.getByText(/Authentication required|UNAUTHORIZED/)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-015: signing in lands back on next', async () => {
        await page.getByLabel('Email address').fill(ADMIN.email)
        await page.getByLabel('Password').fill(ADMIN.password)
        await page.getByRole('button', { name: 'Sign in' }).click()
        await expect(page).toHaveURL((url) => url.pathname === consolePath('records', 'contacts'))
        await expect(grid.getByText('Ada Lovelace')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-016: an ended session turns a sidebar click into sign-in', async () => {
        await endSessionsServerSide(executeQuery)
        await openNavGroup(page, 'Activity')
        await dataNav.getByTestId('data-nav-runs').click()
        await expect(page).toHaveURL((url) => url.pathname === consolePath('login'))
        expect(nextParam(page.url())).toBe(consolePath('runs'))
        await expect(page.getByText('Page not found')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-019: the sidebar lists only what the viewer can read', async () => {
        await signInAsViewer({ signUp, signIn, executeQuery })
        await page.goto(consolePath('records', 'contacts'))
        await expect(dataNav.getByTestId('data-nav-records-contacts')).toBeVisible()
        await expect(dataNav.getByTestId('data-nav-analytics')).toHaveCount(0)
        await expect(dataNav.getByTestId('data-nav-records-audit')).toHaveCount(0)
        await expect(dataNav.getByTestId('data-nav-links')).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-020: no write control for the viewer', async () => {
        await expect(grid.getByText('Ada Lovelace')).toBeVisible()
        await expect(content.locator('[data-add-row]')).toHaveCount(0)
        await expect(content.getByRole('button', { name: 'Add a record' })).toHaveCount(0)
        await expect(content.getByRole('button', { name: 'New row' })).toHaveCount(0)
        await page.goto(consolePath('files', 'documents'))
        await expect(content.getByText('q3-board-report.pdf').first()).toBeVisible()
        await expect(content.locator('input[type="file"]')).toHaveCount(0)
        await page.goto(consolePath('users') + '?tab=invitations')
        await expect(page.getByRole('form', { name: 'Invite a teammate' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-021: the read-only operator is told so in their role’s words; the admin is not', async () => {
        const topBar = page.getByTestId('design-system-topbar')
        const account = page.getByRole('button', { name: 'Account' })
        const fullNotice = topBar.getByTestId('read-only-notice')
        const shortNotice = topBar.getByTestId('read-only-notice-short')
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(fullNotice).toBeVisible()
        await expect(fullNotice).toHaveText(
          'You can read, not change — your role is Admin (read-only)'
        )
        await expect(shortNotice).toBeHidden()
        await page.setViewportSize({ width: 1280, height: 720 })
        await expect(shortNotice).toBeVisible()
        await expect(shortNotice).toHaveText('Read-only')
        await expect(fullNotice).toBeHidden()
        await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin (read-only)')
        await expect(topBar.getByText('Viewer', { exact: true })).toHaveCount(0)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(consolePath('records', 'contacts'))
        await expect(grid).toBeVisible()
        await expect(topBar.getByText(/You can read, not change/)).toHaveCount(0)
        await expect(topBar.getByText('Read-only', { exact: true })).toHaveCount(0)
        await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-038: a later read of Users or Run history that fails is told, and Retry opens the page asked for', async () => {
        await seedTwoPagesOfUsersAndRuns(executeQuery)
        await expectLaterReadFailureTold(page, USERS_LIST)
        await expectLaterReadFailureTold(page, RUNS_LIST)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-039: Users or Run history the server cannot read opens with a notice, and Retry draws it', async () => {
        await expectServerReadFailureTold(page, executeQuery, USERS_NEEDS)
        await expectServerReadFailureTold(page, executeQuery, RUNS_NEEDS)
      })

      // ── Read failures by status, on the quotes app whose table declares a label ──
      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-026: a 500 read names the table by its plural label, with Retry', async () => {
        await startServerWithSchema(quotesApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await failQuotesReads(page, 500, '{"error":"Injected 500: connection pool exhausted"}')
        await page.goto(consolePath('records', 'quotes'))
        await expect(content.getByText('Quotes couldn’t load.', { exact: true })).toBeVisible()
        await expect(content.getByText('Couldn’t load records.', { exact: true })).toHaveCount(0)
        await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible()
        await expect(content.getByText(/Injected 500|connection pool/)).toHaveCount(0)
        await page.unroute('**/api/tables/quotes/records**')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-027: a 404 read says the table isn’t available, with no Retry', async () => {
        await failQuotesReads(
          page,
          404,
          '{"success":false,"message":"Resource not found","code":"NOT_FOUND"}'
        )
        await page.goto(consolePath('records', 'quotes'))
        await expect(content.getByText('Quotes isn’t available.', { exact: true })).toBeVisible()
        await expect(content.getByText(/couldn’t load/i)).toHaveCount(0)
        await expect(content.getByRole('button', { name: 'Retry' })).toHaveCount(0)
        await expect(content.getByText('No results', { exact: true })).toHaveCount(0)
        await page.unroute('**/api/tables/quotes/records**')
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-028: a retried failing read never draws "No results" before the notice', async () => {
        await page.addInitScript(() => {
          const seen = { emptyLine: false }
          ;(window as unknown as { __readFailureWatch: typeof seen }).__readFailureWatch = seen
          new MutationObserver(() => {
            const region = document.getElementById('admin-surface-content')
            if (region?.textContent?.includes('No results') === true) seen.emptyLine = true
          }).observe(document, { childList: true, subtree: true, characterData: true })
        })
        await failQuotesReads(page, 503, '{"error":"Injected 503: upstream unavailable"}')
        await page.goto(consolePath('records', 'quotes'))
        await expect(content.getByRole('button', { name: 'Retry' })).toBeVisible({
          timeout: 30_000,
        })
        const watched = await page.evaluate(
          () =>
            (window as unknown as { __readFailureWatch: { emptyLine: boolean } }).__readFailureWatch
        )
        expect(watched.emptyLine, '"No results" was drawn while the read was failing').toBe(false)
        await page.unroute('**/api/tables/quotes/records**')
      })

      // 030 and 031 reboot on the quotes app and read the English notice, so
      // they run before the French steps below switch the console's language.
      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-030: while a records read is failing with a 5xx, New record, Import CSV and Export CSV are disabled in place, and a Retry that reads gives them back', async () => {
        // GIVEN: an admin on the quotes app, whose quotes table holds one quote —
        // so Export CSV, held back on an empty table, is drawn at all
        await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
        const seeded = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { reference: 'Q-2026-041', client: 'Atelier Nord' } },
        })
        expect(seeded.status(), 'seeding Q-2026-041').toBe(201)

        // AND: every quotes read from the browser fails with a 500
        await failQuotesReads(page, 500, '{"error":"Injected 500: connection pool exhausted"}')

        // WHEN: the admin opens the quotes grid and the failure notice is drawn
        await page.goto(consolePath('records', 'quotes'))
        const content = page.locator('#admin-surface-content')
        await expect(content.getByText('Quotes couldn’t load.', { exact: true })).toBeVisible({
          timeout: 30_000,
        })

        // THEN: the three writes are still where they were — New record in the
        // toolbar, Import CSV and Export CSV in its « More », which still opens, so
        // the row does not reflow under the operator — but none can be chosen: a
        // record created, imported or exported blind is a guess about rows
        // nobody could read
        const toolbar = page.getByRole('toolbar', { name: 'Record controls' })
        await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeDisabled()
        const failingMore = await openRecordsMore(page)
        await expect(failingMore.getByRole('menuitem', { name: 'Import a file' })).toBeDisabled()
        await expect(failingMore.getByRole('menuitem', { name: 'Download a copy' })).toBeDisabled()
        await closeMenus(page)

        // AND: the search box stays usable — a new search asks the read again,
        // and the notice says the operator's filter is kept
        await expect(toolbar.getByRole('searchbox', { name: 'Find a record' })).toBeEnabled()

        // WHEN: the server recovers and the admin presses Retry
        await page.unroute('**/api/tables/quotes/records**')
        await content.getByRole('button', { name: 'Retry' }).click()

        // THEN: the row is read, and the same three controls can be pressed again
        // without a reload — the disabled state belonged to the failed read, not
        // to the page
        await expect(content.getByText('Q-2026-041')).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeEnabled()
        const readMore = await openRecordsMore(page)
        await expect(readMore.getByRole('menuitem', { name: 'Import a file' })).toBeEnabled()
        await expect(readMore.getByRole('menuitem', { name: 'Download a copy' })).toBeEnabled()
        await closeMenus(page)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-031: when a records read is answered 404, New record and Import CSV stay disabled under the not-available notice, and pressing one opens nothing', async () => {
        // GIVEN: an admin on the quotes app, whose quotes read answers 404
        await bootAndSignInConsole({ startServerWithSchema, signIn }, quotesApp, ADMIN)
        await failQuotesReads(
          page,
          404,
          '{"success":false,"message":"Resource not found","code":"NOT_FOUND"}'
        )

        // WHEN: the admin opens the quotes grid
        await page.goto(consolePath('records', 'quotes'))
        const content = page.locator('#admin-surface-content')
        await expect(content.getByText('Quotes isn’t available.', { exact: true })).toBeVisible()

        // THEN: New record and Import CSV are drawn but disabled — a 404 is an
        // answer, so they stay that way: there is no Retry to give them back
        const toolbar = page.getByRole('toolbar', { name: 'Record controls' })
        const newRecord = toolbar.getByRole('button', { name: 'Add a record' })
        await expect(newRecord).toBeDisabled()
        const more = await openRecordsMore(page)
        await expect(more.getByRole('menuitem', { name: 'Import a file' })).toBeDisabled()
        await closeMenus(page)

        // AND: a click reaching New record anyway opens no create drawer and
        // leaves the address alone — disabled means inert, not merely grey
        await newRecord.dispatchEvent('click')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        expect(new URL(page.url()).searchParams.get('record')).toBeNull()
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-029: the sign-in page met with a live session follows a console next, else goes home', async () => {
        const loginWithNext = (next: string) =>
          page.request.get(`${consolePath('login')}?next=${encodeURIComponent(next)}`, {
            maxRedirects: 0,
          })
        const back = await loginWithNext(consolePath('records', 'quotes'))
        expect(back.status()).toBe(302)
        expect(redirectPath(back.headers()['location'])).toBe(consolePath('records', 'quotes'))
        for (const next of ['https://evil.example', '//evil', consolePath('login')]) {
          const refused = await loginWithNext(next)
          expect(refused.status(), `next=${next}`).toBe(302)
          const location = refused.headers()['location'] ?? ''
          expect(location, `next=${next}`).not.toContain('evil')
          expect(redirectPath(location), `next=${next}`).toBe(consolePath())
        }
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-034: a failed Users read names the grid, never "records"', async () => {
        await failUsersReads(page)
        await page.goto(consolePath('users'))
        await expect(content.getByRole('alert')).toContainText('Users couldn’t load.')
        await expect(content.getByText('Couldn’t load records.', { exact: true })).toHaveCount(0)
        await page.unroute(USERS_READ)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-024: saving French confirms with a French toast', async () => {
        await page.goto(consolePath('profile'))
        await saveConsoleLanguage(page, 'fr-FR')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(toasts(page, 'success')).toHaveText(/Langue enregistrée\./)
        await expect(toasts(page).filter({ hasText: /saved|Language/ })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-ASYNC-STATE-034: in French, the failed Users read names the French grid', async () => {
        await failUsersReads(page)
        await page.goto(consolePath('users'))
        await expect(content.getByRole('alert')).toContainText(
          'Utilisateurs : chargement impossible.'
        )
        await page.unroute(USERS_READ)
      })
    }
  )
})

// ============================================================================
// A failed write offers its own retry, and a refusal about one field is drawn
// on that field
// ============================================================================
test.describe('US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE: a failure says where to act', () => {
  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-032: a failed Pause toast offers Retry, and Retry pauses the automation without asking again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an admin on the automations catalogue, `weekly-digest` Active,
      // and a pause endpoint that fails once and then recovers
      await bootAsAdmin({ startServerWithSchema, signIn })
      await page.goto(consolePath('runs') + '?tab=automations')
      // The row is found by its automation, whichever of its name or its
      // readable label the Automation column draws
      const row = page
        .getByRole('row')
        .filter({ hasText: /weekly-digest|Weekly digest/ })
        .first()
      await expect(row).toContainText('Active')
      let pauses = 0
      await page.route('**/api/admin/automations/weekly-digest/pause', (route) => {
        pauses += 1
        return pauses === 1
          ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"x"}' })
          : route.continue()
      })

      // WHEN: the admin pauses it and confirms
      await pauseDigest(page, row)

      // THEN: the failure toast names the automation and offers Retry
      const failed = toasts(page, 'destructive').filter({
        hasText: 'Couldn’t pause weekly-digest.',
      })
      await expect(failed).toBeVisible()
      const retry = failed.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()

      // WHEN: the admin presses Retry
      await retry.click()

      // THEN: no confirmation is asked a second time, and the pause is sent again
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect.poll(() => pauses).toBe(2)

      // AND: the failure toast is gone, the row turns Paused, and the success
      // toast names the automation
      await expect(failed).toHaveCount(0)
      await expect(row).toContainText('Paused')
      await expect(toasts(page, 'success')).toHaveText(/weekly-digest paused/)
    }
  )

  test(
    'ADMIN-DASHBOARD-ASYNC-STATE-033: inviting an address that already belongs to a member is told on the Email field, with no failure toast, and the form stays open',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signUp, signIn, page }) => {
      // GIVEN: Lucie, already a member, and an admin on the invitations page who has chosen Invite
      await bootAsAdmin({ startServerWithSchema, signIn })
      await signUp({
        email: 'lucie.moreau@example.com',
        password: 'LuciePass123!',
        name: 'Lucie Moreau',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(consolePath('users') + '?tab=invitations')
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
      const form = page.getByRole('form', { name: 'Invite a teammate' })

      // WHEN: the admin invites Lucie's address
      const sent = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/auth/admin/invite-user' &&
          res.request().method() === 'POST'
      )
      await form.getByLabel('Email address').fill('lucie.moreau@example.com')
      await form.getByRole('button', { name: 'Send invitation' }).click()
      expect((await sent).status()).toBe(422)

      // THEN: the Email control says why, and what Lucie can do instead
      const email = form.getByLabel('Email address')
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toHaveAccessibleDescription(
        'This address already belongs to a member. They can reset their password from the sign-in page.'
      )

      // AND: no failure toast covers it, and the form stays open with the address
      await expect(toasts(page, 'destructive')).toHaveCount(0)
      await expect(form).toBeVisible()
      await expect(email).toHaveValue('lucie.moreau@example.com')
    }
  )
})
