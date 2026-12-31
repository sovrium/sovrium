/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Data-tab Users page** — the
 * global account directory at `/_admin/users`
 * (US-ADMIN-DASHBOARD-AUTH-ENDUSERS).
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/auth-endusers.md
 * Related: US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV (the Data workspace this page lives in),
 *          US-ADMIN-DASHBOARD-SHELL (the persistent shell this page renders inside),
 *          US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS (the API page documenting the
 *          create-via-API path)
 *
 *          -- THE CONTRACT (Consoles-as-Config, ADR-022) --
 *
 *          The Users directory is a generic, config-driven `table` bound via
 *          `dataSource.system` to the admin-tier read endpoint `GET /api/admin/users`. It hosts
 *          no **create-user form**: an account is created through the Better Auth admin API /
 *          MCP (`POST /api/auth/admin/create-user`), documented as a curl snippet on the
 *          Developers → API page (ADMIN-DASHBOARD-DEV-DOCS-011). The dashboard is an
 *          operational Data console (config code-only, ADR-022): it OBSERVES + administers the
 *          account population.
 *
 *          The directory's behaviour, as config:
 *   - a **system-source** table (a read endpoint, not a DB table — read-only);
 *   - **valueLabels** to localize the raw `banned` boolean cell at render time
 *     (`false` → "Active", `true` → "Banned"); the `role` cell renders raw;
 *   - **editSelect** for the "Change role" gesture (an inline `<select>` named
 *     "Role" + "Enregistrer" commit) POSTing `/api/auth/admin/set-role`;
 *   - **visibleWhen + confirm** for the destructive ban / unban gestures
 *     (`banned`-gated affordances; the ban carries an object `confirm`);
 *   - `responseEnvelope: 'better-auth'` so the always-200, enumeration-safe
 *     Better-Auth envelope is read as success/error from the body;
 *   - a `mode: 'navigate'` CSV export to `/api/admin/users?format=csv`;
 *   - a **KPI strip** (sibling `kpi` system-source cards over
 *     `/api/admin/users/overview`) and a `search` box (client-side filter) beside
 *     the table, with `emptyMessage` / `noMatchMessage` for the zero-record vs
 *     zero-match states.
 *
 * The admin-tier directory ENDPOINT block (`GET /api/admin/users`,
 * -011 .. -017) below is a dialect-aware `authUsersTable()` read, so its regressions -015 /
 * -017 run on both engines (`eachDialect`).
 *
 * The Better Auth admin plugin gates `/api/auth/admin/*` on role EXACTLY `admin`
 * (adminRoles: ['admin']); `adminBootstrap` provisions the first account as `admin`,
 * so these specs reach the mutation endpoints. The directory LOAD read is the
 * admin-tier `GET /api/admin/users` (custom-role-aware; see its contract below).
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import {
  adminGroupsResponseSchema,
  adminUserGroupsUpdateResponseSchema,
  adminUsersDirectoryResponseSchema,
} from '@/domain/models/api/admin/users'
import { accountItem, items, itemTitles, listNamed } from '@/specs/admin/_items'
import { clickRowAction, openRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import { expectGridFlowsInContentColumn } from '@/specs/admin/console/_helpers'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { seedDirectoryAccounts } from '@/specs/fixtures/auth-accounts'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import { serveWithoutPageData, waitForAnswer } from '@/specs/helpers/first-answers'
import type { APIRequestContext, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * The invite dialog's Role is the design-system Select: its trigger shows the
 * option held, and the form control named after the field carries the value
 * the form submits.
 */
const INVITE_ROLE_VALUE = '[name="role"]'

/** The Ban ink binds the destructive role. */
const DESTRUCTIVE_TOKENS = ['--color-destructive', '--destructive'] as const
const ENDUSER = { email: 'enduser@example.com', password: 'UserPass123!', name: 'App User' }

/**
 * One account's address: a console page of its own, at `/users/:id`.
 *
 * It is a page rather than a drawer over the members grid: a sheet's deep link is
 * addressed by `?record=` only, and a composed account body (its row actions, its
 * roles, what it cannot show) cannot live in a record sheet.
 */
/**
 * The opaque id of the account holding `email`, read from the directory as
 * the signed-in operator reads it. An account page is addressed by this id, never by
 * the email.
 */
const accountIdOf = async (page: Page, email: string): Promise<string> => {
  const read = await page.request.get(`/api/admin/users?q=${encodeURIComponent(email)}`)
  expect(read.status(), `the directory reads ${email}`).toBe(200)
  const { users } = (await read.json()) as {
    readonly users: ReadonlyArray<{ readonly id: string; readonly email: string }>
  }
  const user = users.find((candidate) => candidate.email === email)
  expect(user, `${email} is in the directory`).toBeDefined()
  return user!.id
}

/** One account's page, addressed by its id. */
const accountAddress = async (page: Page, email: string): Promise<string> =>
  `/_admin/users/${await accountIdOf(page, email)}`

/**
 * The Users page's orienting sentence: the `p` beside the `sr-only` `h1` in the
 * page header. It is read by every reader of the page, a read-only operator
 * included, so it describes what the page holds and offers no write.
 */
const usersPageSentence = (page: Page) =>
  page
    .locator('header', { has: page.getByRole('heading', { level: 1, name: 'Users' }) })
    .locator('p')

const USERS_PAGE_SENTENCE =
  'Everyone who can sign in to your app. Open a person to see what they can do.'

/**
 * The surface that shows one account: the page's main landmark. A page shows
 * one account by construction, so the account's own name does not scope the locator —
 * the "other account is absent" halves still prove it.
 */
const accountView = (page: Page, _account: { readonly email: string; readonly name: string }) =>
  page.getByRole('main')

/**
 * The account's identity — Email, Name, Role, Groups, Status — printed as
 * labelled facts in one region, read from the directory's row for the address.
 */
const accountFacts = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Account details' })

/**
 * A grid holding only an actions column, one row for the one account, every gesture
 * behind that row's `…` menu. The page draws none — a card whose only content is a `…`
 * would hide five labelled writes behind an unlabelled glyph — and the specs read this
 * locator only to say so.
 */
const accountActionsGrid = (page: Page) =>
  page.getByRole('main').getByRole('table', { name: 'Account actions' })

/**
 * The writes the console may make on the account, as labelled buttons at the
 * head of the page: one `group` named "Account actions", drawn before the
 * Account details. Each button sits under the account's own row (a record
 * binding), so it reads `$record.id` for its write and pre-fills its picker
 * from the account.
 */
const accountActions = (page: Page) =>
  page.getByRole('main').getByRole('group', { name: 'Account actions' })

/**
 * The everyday gestures, in the order the page draws them at its head: the two
 * writes, then the download of the person's data (the operator export,
 * `data-users-export.spec.ts`). Lift ban joins them only while the account is
 * banned.
 */
const ACCOUNT_GESTURES = ['Change role', 'Change groups', 'Export data'] as const

/**
 * The three writes that cut access, set apart in a card of their own, each
 * beside its consequence: End all sessions, Ban and Delete account.
 */
const DANGER_GESTURES = ['End all sessions', 'Ban', 'Delete account'] as const

/** The card holding the three access-cutting writes, apart from the everyday ones. */
const accountDanger = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'End sessions, ban or delete' })

/**
 * The account's header: the person's name as the page's `h1`, their role and
 * their status (Active or Banned) as badges, and their email.
 */
const accountHeader = (page: Page) => page.getByTestId('user-account-identity')

/**
 * The users directory: a table of accounts from the `sm` breakpoint up and a
 * list of items below it (DEC-1689 point 6), each person titled by their email.
 */
const usersList = (page: Page) => listNamed(page, 'Users')

/** The title of a person's item: their email, exactly. */
const accountTitle = (page: Page, email: string) =>
  itemTitles(page).getByText(email, { exact: true })

/** One labelled fact of the account — its term and the value beside it. */
const accountFact = (page: Page, term: string) =>
  accountFacts(page)
    .getByTestId('user-account-facts')
    .locator('dl > div')
    .filter({ has: page.getByText(term, { exact: true }) })

/**
 * Open the directory and see that its list starts from the directory endpoint,
 * whichever way the answer reaches the page: `email` is in it and on the list,
 * and the page says how many accounts there are.
 */
async function expectDirectoryFromItsEndpoint(page: Page, email: string): Promise<void> {
  const answer = waitForAnswer(page, (path) => path === '/api/admin/users')
  await page.goto('/_admin/users')
  const { status, body } = await answer
  expect(status).toBe(200)
  const { users, total } = decodeOrThrow(adminUsersDirectoryResponseSchema)(body)
  expect(users.map((account) => account.email)).toContain(email)
  await expect(usersList(page)).toBeVisible()
  await expect(items(usersList(page))).toHaveCount(users.length)
  await expect(accountTitle(page, email)).toBeVisible()
  await expect(page.getByText(`${total} users`, { exact: true })).toBeVisible()
}

/**
 * The directory answered with no account at all: never the case of a real
 * console, which always holds the operator reading it. Its page comes without
 * its data, so the list reads after load, and that read is answered empty.
 */
async function serveNoAccounts(page: Page): Promise<void> {
  await serveWithoutPageData(page, '/_admin/users')
  await page.route('**/api/admin/users*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"users":[]}' })
  )
}

/** The page is ONE account's page — by its address. */
async function expectAccountAddress(page: Page, email: string): Promise<void> {
  await expect(page).toHaveURL(/\/_admin\/users\/[^/?]+$/)
  const segment = decodeURIComponent(new URL(page.url()).pathname.split('/').pop() ?? '')
  expect(segment).toBe(await accountIdOf(page, email))
  expect(segment).not.toContain('@')
}

/**
 * An auth-enabled app: the dashboard auto-mounts (ADR-021) and the Better Auth
 * admin plugin powers the directory. A tables/pages family seeds the rest of the
 * Data workspace but is irrelevant to this page.
 */
const usersApp = {
  name: 'admin-dashboard-data-users-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * How many accounts the fill geometry needs in the directory.
 *
 * Thirty, which is the same population `data-users-paging.spec.ts` seeds and
 * for the same reason: the surface declares `pagination { pageSize: 25 }`, so
 * thirty is the smallest count that paints a FULL page and still warrants a
 * pager. Both properties are load-bearing here — twenty-five painted rows are
 * what make the grid overflow its own box at all, and the pager is what `-041`
 * asserts stays on screen.
 */
const FILL_ACCOUNT_COUNT = 30

/**
 * The two halves of the Users route, and the `?tab=` value addressing each.
 *
 * `/users` and the retained `/users/invitations` render the SAME strip from one
 * factory; they differ only in which half a bare URL opens on, and in the crumb
 * and document title each carries.
 */
const USERS_TABS = [
  { id: 'members', label: 'Members' },
  { id: 'invitations', label: 'Invitations' },
] as const

/**
 * Assert which half of the sub-view strip is open — on EVERY trigger.
 *
 * The unselected half is pinned to `"false"` rather than left unasserted:
 * checking only the open trigger passes on a strip that marked both, which is
 * exactly what a `defaultTab` that failed to substitute produces.
 *
 * Hydration needs no explicit wait. The pre-hydration strip renders plain
 * `<span>`s carrying no `role="tab"`, so this locator only ever matches the
 * mounted island and `expect` retries until it exists. Do not reach for
 * `waitForLoadState('networkidle')` — the console's SSE channel never settles.
 */
async function expectUsersSubview(
  page: Page,
  openId: (typeof USERS_TABS)[number]['id']
): Promise<void> {
  const strip = page.getByRole('tablist', { name: 'Users sub-views' })
  for (const { id, label } of USERS_TABS) {
    await expect(strip.getByRole('tab', { name: label })).toHaveAttribute(
      'aria-selected',
      id === openId ? 'true' : 'false'
    )
  }
}

// ============================================================================
// CONVERTED SURFACE — the Users directory as a config system-source
// table + the row gestures (set-role / ban / unban / CSV export) as config `fetch`
// actions (Consoles-as-Config). There is no create-user form (capability via the admin
// API / MCP — documented on the Developers → API page, ADMIN-DASHBOARD-DEV-DOCS-011).
// ============================================================================
test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: the Users directory converted onto a config system-source table', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-001: the directory is a config system-source table bound to GET /api/admin/users (bespoke island gone), inside the shell with the users row active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with one registered end-user, then the admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Data-tab Users directory
      // THEN: its rows and its total are the admin-tier directory endpoint's
      // (NOT a per-table records endpoint's)
      await expectDirectoryFromItsEndpoint(page, ENDUSER.email)

      // AND: the directory is the standard config table (its
      // `data-component-type="data-table"` host), with no `admin-users-directory`
      // island host.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(page.locator('[data-island="admin-users-directory"]')).toHaveCount(0)

      // AND: the page renders inside the shell (brand crumb → /_admin, Users
      // heading). Scope the crumb link to the Breadcrumb nav — the shell sidebar
      // also carries an "Ouvrir {app}…" link with the same brand accessible name,
      // so an unscoped getByRole('link', { name }) is a strict-mode 2-match.
      await expect(
        page
          .getByRole('navigation', { name: 'Breadcrumb' })
          .getByRole('link', { name: 'Admin Dashboard Data Users App' })
      ).toHaveAttribute('href', '/_admin')

      // The page `h1` is read by TEXT, not by visibility: on a data surface it
      // lives in an `sr-only` wrapper, and `sr-only` is a 1px CLIP rather than
      // `display: none` — so `toBeVisible()` returns true for it and asserts
      // nothing about what a reader sees. The console draws one header row (the
      // chrome bar), whose last crumb is the VISIBLE page name.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users')
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
      ).toHaveText('Users')

      // AND: the data-nav-users sidebar row is the active row (URL-derived)
      await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-041: the users directory follows its rows — it owns no scroller of its own, and scrolling the page reaches the last account and the pager',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the users directory holding a FULL page of accounts.
      // The seed is the control: with two accounts nothing is past the fold,
      // and "the pager is reachable" is satisfied for free. Seeded straight
      // into the auth table rather than through `signUp`, which 429s past
      // twenty in a window — the reason `seedDirectoryAccounts` exists.
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await seedDirectoryAccounts(executeQuery, FILL_ACCOUNT_COUNT, { prefix: 'fill' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.setViewportSize({ width: 1440, height: 900 })

      // WHEN: the admin opens it
      await page.goto('/_admin/users')
      const table = usersList(page)
      await expect(table).toBeVisible()

      // POSITIVE CONTROL: the directory really holds more than one page's worth
      const all = await page.request.get('/api/admin/users?limit=200')
      expect(
        decodeOrThrow(adminUsersDirectoryResponseSchema)(await all.json()).users.length
      ).toBeGreaterThan(FILL_ACCOUNT_COUNT)

      // THEN: the directory is as tall as its rows, and scrolling the page
      // around it brings the last account and the pager whole into view
      await expectGridFlowsInContentColumn(page, {
        grid: table,
        lastRow: items(table).last(),
        pager: page.locator('[data-pagination]').first(),
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-002: the KPI strip reads the users-overview totals (Accounts / Active (24h) / New (24h)) beside the table, and the page sentence names what the page holds — never a write a read-only operator cannot make',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, signOut, executeQuery }) => {
      // GIVEN: an app with one registered account and the admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the directory opens; capture the overview (KPI) read that the sibling
      // system-source KPI cards consult
      const overviewLoad = page.waitForRequest((req) =>
        req.url().includes('/api/admin/users/overview')
      )
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // THEN: the KPI strip region is consulted and shows the three account figures
      await overviewLoad
      const kpis = page.getByRole('region', { name: 'User metrics' })
      await expect(kpis).toBeVisible()
      await expect(kpis.getByText('Accounts')).toBeVisible()
      await expect(kpis.getByText('Active (24h)')).toBeVisible()
      // The third figure names its window: the overview read defaults to the last 24
      // hours.
      await expect(kpis.getByText('New (24h)', { exact: true })).toBeVisible()
      await expect(kpis.getByText('New (period)')).toHaveCount(0)

      // AND: the page's sentence (the `sr-only` line under the `h1`) says what
      // the page HOLDS. It reaches every reader of the page, so it may not
      // promise a write the reader cannot make.
      const sentence = usersPageSentence(page)
      await expect(sentence).toHaveText(USERS_PAGE_SENTENCE)

      // WHEN: a read-only operator (the console's `admin-viewer` tier) opens
      // the same page
      const operator = { email: 'operator@example.com', password: 'OperatorPass123!' }
      await signOut()
      await signUp({ ...operator, name: 'Read-only Operator' })
      const authUser =
        (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
          ? 'auth_user'
          : 'auth."user"'
      await executeQuery(
        `UPDATE ${authUser} SET role = 'admin-viewer' WHERE email = '${operator.email}'`
      )
      await signIn(operator)
      await page.goto('/_admin/users')

      // THEN (positive control): it is served the directory — the sentence below
      // is read off the page this operator actually reaches
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // AND: the same sentence names no write — nothing to suspend, adjust or
      // create from here — because none of those is this operator's to make
      await expect(sentence).toHaveText(USERS_PAGE_SENTENCE)
      await expect(sentence).not.toHaveText(/suspend|adjust|manage|creat/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-003: the table search box narrows the directory to the accounts matching an e-mail substring',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with two end-users and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signUp({ email: 'second@example.com', password: 'UserPass123!', name: 'Second User' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
      await expect(accountTitle(page, 'second@example.com')).toBeVisible()

      // WHEN: the admin types a substring matching only one account
      await page.getByRole('searchbox', { name: 'Find a person' }).fill('second')

      // THEN: only the matching account stays in the directory. Asserted as
      // BEHAVIOUR — which rows the operator can see — deliberately NOT as which
      // layer did the narrowing. An operator can observe the rows and not the
      // mechanism, so the spec names only the rows.
      await expect(accountTitle(page, 'second@example.com')).toBeVisible()
      await expect(accountTitle(page, ENDUSER.email)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-004: a search matching no account shows the table noMatchMessage status echoing the query (distinct from the empty state)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with one end-user and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(accountTitle(page, ENDUSER.email)).toBeVisible()

      // WHEN: the admin searches for a substring matching no account
      await page.getByRole('searchbox', { name: 'Find a person' }).fill('zzz-nobody')

      // THEN: the table's `noMatchMessage` (a `role="status"` aria-live region)
      // echoes the query — distinct from the zero-record empty state below.
      const noMatch = page.getByRole('status')
      await expect(noMatch).toContainText('No user matches')
      await expect(noMatch).toContainText('zzz-nobody')
    }
  )

  // THE ROLE CELL READS A LABEL
  //
  // An operator reads `Member` in the cell, as the role picker and the invite form name
  // it, and never the raw role value (`member`). The cell is the `roleLabel` field.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-005: the role and the ban read as generic fields (the role by its label on the person’s item, the status localized via valueLabels on their page), not bespoke role="status" pills',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with one end-user (default role "member") and the admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the converted directory
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = accountItem(page, ENDUSER.email)

      // THEN: the person's item reads the role's LABEL — `Member` — beneath
      // their email, and never the raw identifier `member`
      await expect(row.getByText('Member', { exact: true })).toBeVisible()
      await expect(row.getByText('member', { exact: true })).toHaveCount(0)

      // AND: no `role="status"` role/ban pill (the generic cell markup carries no live
      // region per cell).
      await expect(row.getByRole('status', { name: 'Status' })).toHaveCount(0)
      await expect(row.getByRole('status', { name: 'Role' })).toHaveCount(0)

      // AND: the status, past the item's lines, reads the localized "Active" via
      // valueLabels in the person's page header, NOT the raw value — the directory's
      // one-word `status` (`active`, `banned`, `unclaimed`), which folds the ban
      // and an unclaimed account.
      await row.click()
      const status = accountHeader(page)
      await expect(status).toContainText('Active')
      await expect(status).not.toContainText('false')
    }
  )

  // Spec IDs -006 .. -009 are not used: the row gestures are asserted in the
  // `-SYSTEM-ACTION-*` block below (set-role -003, ban -001, cancel -002, unban -006 —
  // all on the generic `[data-field]` cells).

  test(
    'ADMIN-DASHBOARD-DATA-USERS-010: an app whose directory loaded with no accounts shows the calm table emptyMessage (not an error)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a fresh app, admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The directory is the single console for the WHOLE population, so it lists
      // the signed-in operator too — a "zero accounts" directory is therefore the
      // read returning no rows. Serve an empty list from the system-source endpoint
      // to exercise the calm empty-state path.
      await serveNoAccounts(page)

      // WHEN: the admin opens the directory
      await page.goto('/_admin/users')

      // THEN: the converted table renders its calm `emptyMessage` cell — never
      // an error, and no `role="region"` section.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(page.locator('[data-island="admin-users-directory"]')).toHaveCount(0)
      await expect(page.getByText('No accounts yet.')).toBeVisible()
      await expect(page.getByRole('region', { name: 'No accounts yet.' })).toHaveCount(0)
      await expect(page.getByRole('alert')).toHaveCount(0)
    }
  )

  // --------------------------------------------------------------------------
  // Row / directory gestures, as config `fetch` actions. Each gesture is a config
  // action item: set-role via `editSelect`, ban / unban via `visibleWhen` (+ an object
  // `confirm` on the destructive ban), all with `responseEnvelope: 'better-auth'`; the
  // CSV export via `mode: 'navigate'`.
  // --------------------------------------------------------------------------
  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-001: the Bannir gesture is a confirm-gated config fetch action POSTing the arbitrary target /api/auth/admin/ban-user, and the always-200 Better-Auth envelope is interpreted as success',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with an end-user and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = accountItem(page, ENDUSER.email)

      // WHEN: the admin arms the ban — the config object `confirm` gate surfaces the alertdialog
      await clickRowAction(row, 'Ban')
      const confirm = page.getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
      await expect(confirm).toBeVisible()

      // AND: confirming fires the config fetch action; capture the POST to the
      // ARBITRARY target `/api/auth/admin/ban-user` (the Better-Auth admin plugin,
      // NOT `/api/admin/*` — the action `url` is unrestricted).
      const banReq = page.waitForRequest(
        (req) => req.url().includes('/api/auth/admin/ban-user') && req.method() === 'POST'
      )
      await confirm.getByRole('button', { name: 'Ban', exact: true }).click()
      await banReq

      // THEN: the item re-reads as banned — its Actions now offer Lift ban
      // (`visibleWhen banned`) — proving `responseEnvelope: better-auth` read the
      // always-200, enumeration-safe envelope as SUCCESS and ran its refetch.
      await expect.poll(() => rowActionNames(row)).toContain('Lift ban')

      // AND: the status, past the item's three lines, reads "Banned" on the
      // person's page
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountHeader(page)).toContainText('Banned')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-002: cancelling the config action confirm aborts — no POST to ban-user, and the person stays "Active"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with an end-user and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = accountItem(page, ENDUSER.email)
      expect(await rowActionNames(row)).not.toContain('Lift ban')

      // WHEN: the admin arms the config ban action but cancels its confirm
      let banCalled = false
      page.on('request', (req) => {
        if (req.url().includes('/api/auth/admin/ban-user')) banCalled = true
      })
      await clickRowAction(row, 'Ban')
      const confirm = page.getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
      await confirm.getByRole('button', { name: 'Cancel' }).click()

      // THEN: the confirm gate aborted — no fetch was issued, the item still
      // offers no Lift ban, and the person's page still reads the account active
      await expect(confirm).toHaveCount(0)
      expect(banCalled).toBe(false)
      expect(await rowActionNames(row)).not.toContain('Lift ban')
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountHeader(page)).toContainText('Active')
      await expect(accountHeader(page)).not.toContainText('Banned')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-003: the Change role gesture is an editSelect config fetch action to /api/auth/admin/set-role whose always-200 Better-Auth envelope is interpreted as success (role cell updates)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with an end-user and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = accountItem(page, ENDUSER.email)

      // WHEN: the admin opens the row's menu, where the editSelect is a
      // submenu named for the field ("Role") listing the roles as radio items
      // with the current one checked, and picks a new role — picking IS the
      // commit; the config fetch action POSTs set-role.
      const setRole = page.waitForRequest(
        (req) => req.url().includes('/api/auth/admin/set-role') && req.method() === 'POST'
      )
      await clickRowAction(row, 'Change role')
      await page
        .getByRole('menu', { name: 'Role' })
        .getByRole('menuitemradio', { name: /^viewer$/i })
        .click()
      await setRole

      // THEN: the role field cell updates — the always-200 enumeration-safe
      // Better-Auth envelope was read as SUCCESS, and the grid read itself again.
      await expect(row.locator('[data-field="roleLabel"]')).toContainText('viewer', {
        ignoreCase: true,
      })
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-004: the Export (CSV) gesture is a config fetch action with mode: navigate to /api/admin/users?format=csv (browser navigation, not fetch+toast)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with an end-user and the admin on the directory
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // WHEN: the admin triggers the directory CSV export gesture. A `mode: navigate`
      // action navigates the browser to the admin-tier export URL (the server's
      // Content-Disposition drives the download) — it does NOT `fetch()` JSON.
      // The control is read by what it does, not by how big it is drawn: its
      // size follows the design system's button recipe, which is not this
      // gesture's contract.
      const exportButton = page.getByRole('button', { name: 'Download a copy', exact: true })
      await expect(exportButton).toBeEnabled()
      const exportNav = page.waitForRequest((req) => /[?&]format=csv\b/.test(req.url()))
      await exportButton.click()
      const csv = await exportNav

      // THEN: the navigation targets the directory's admin-tier CSV export endpoint
      expect(csv.url()).toContain('format=csv')
      expect(csv.url()).toContain('/api/admin/users')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-005: a NON-admin calling the arbitrary target /api/auth/admin/ban-user receives 404 (S1) and the body carries no secret material (S4)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an app with a bootstrapped admin, then a NON-admin member session
      // (the bootstrap admin exists first, so this subsequent account is a member).
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })

      // WHEN: the member fires the config ban action's request against the arbitrary
      // Better-Auth admin target
      const res = await request.post('/api/auth/admin/ban-user', {
        headers: { 'Content-Type': 'application/json' },
        data: { userId: 'someone-else' },
      })

      // THEN: anti-enumeration 404 (S1 — never 401/403), and the response body leaks
      // no secret material (S4 — no token / clientSecret).
      expect(res.status()).toBe(404)
      const text = await res.text()
      expect(text).not.toMatch(/secret|clientSecret|token/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-030: the Users route carries a sub-view strip whose halves are Members and Invitations, opens on Members, and puts the Invite gesture in the page toolbar row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Users route with no `?tab=`
      await page.goto('/_admin/users')

      // THEN: one strip, named for the subject, addressed BY NAME rather than by
      // `getByRole('tablist')` — a panel body may host a tab set of its own.
      const subviews = page.getByRole('tablist', { name: 'Users sub-views' })
      await expect(subviews).toBeVisible()
      await expect(subviews).toHaveCount(1)

      // AND: Members is the half a bare URL opens on — the directory is what an
      // operator opens Users to read; the invitation lifecycle is the return trip.
      await expectUsersSubview(page, 'members')

      // AND: the invitations body is ABSENT, not merely below the fold. This is why the
      // two lists are tabs rather than two sections: an invited-but-unaccepted person
      // is ALREADY a row in the directory, so showing both tables at once puts one
      // address in two of them, meaning two different things, with no way to tell which
      // a control belongs to.
      await expect(page.getByRole('region', { name: 'Invite a teammate' })).toHaveCount(0)
      await expect(page.getByRole('table', { name: 'Pending invitations' })).toHaveCount(0)

      // AND: the page-level Invite gesture lives in the toolbar row — the band
      // between the chrome bar and the body that holds controls belonging to the
      // PAGE rather than to one component. The grid's own controls stay inside
      // the grid, which is what keeps the two kinds distinguishable.
      const toolbar = page.getByTestId('admin-toolbar-row')
      await expect(toolbar).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Invite' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-031: ?tab=invitations opens the Users route on its Invitations half, swapping the directory for the invitation lifecycle',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin follows a link naming the other half
      const response = await page.goto('/_admin/users?tab=invitations')

      // THEN: the route answers and the strip follows the URL. Asserted on BOTH
      // triggers by the helper, so a strip that ignored `?tab=` and opened on its
      // default cannot pass.
      expect(response?.status()).toBe(200)
      await expectUsersSubview(page, 'invitations')

      // AND: the BODY swapped — the pending list is in the document, and the
      // directory grid is gone. (The invite form is not part of either half: it
      // opens from the toolbar's Invite, on both — -054.)
      await expect(page.getByRole('table', { name: 'Pending invitations' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
      await expect(usersList(page)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-032: a bookmark to the former /_admin/users/invitations address still lands on the Invitations half — it answers 301 to /_admin/users?tab=invitations',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: someone follows a bookmark straight to the sibling route
      const moved = await page.request.get('/_admin/users/invitations', { maxRedirects: 0 })

      // THEN: the address redirects permanently, inside the mount, onto the half it
      // named
      expect(moved.status()).toBe(301)
      expect(moved.headers()['location']).toBe('/_admin/users?tab=invitations')

      // AND: following it lands on ITS half. Landing on Members would answer a
      // different question from the one the link named.
      const response = await page.goto('/_admin/users/invitations')
      expect(response?.status()).toBe(200)
      await expect(page).toHaveURL('/_admin/users?tab=invitations')
      await expectUsersSubview(page, 'invitations')
      await expect(page.getByRole('table', { name: 'Pending invitations' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-033: the Users route is served under the /_admin mount, and a ?tab= outside the declared set clamps to Members rather than 404ing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Users route
      await page.goto('/_admin/users')

      // THEN: the surface is the MOUNTED one. `/users` unprefixed belongs to the
      // host app, so a console page answering there would shadow a route the
      // operator owns.
      await expect(page).toHaveURL('/_admin/users')
      expect((await page.request.get('/users')).status()).toBe(404)

      // AND: the console links the page renders stay mount-relative. A sidebar
      // href that lost the prefix would leave the console on click — a silent
      // exit to the host app rather than a 404 the operator can read.
      const hrefs = await page
        .locator('[data-testid="admin-sidebar"] a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      expect(hrefs.length).toBeGreaterThan(0)
      expect(hrefs.filter((href) => href.startsWith('/') && !href.startsWith('/_admin'))).toEqual(
        []
      )

      // AND: a stale or hand-typed `?tab=` clamps to the declared default. 404
      // here would break every `?tab=` bookmark the day a tab id is renamed.
      const clamped = await page.goto('/_admin/users?tab=no-such-half')
      expect(clamped?.status()).toBe(200)
      await expectUsersSubview(page, 'members')
      await expect(page.getByRole('region', { name: 'Invite a teammate' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-006: the Lift ban gesture (visibleWhen banned) is a config fetch action POSTing /api/auth/admin/unban-user; the person reads "Active" again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with an end-user, admin on the directory, and the account
      // banned via the config ban action (so the `visibleWhen banned` unban
      // affordance is now visible).
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // The surface is the config table.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      const row = accountItem(page, ENDUSER.email)
      await clickRowAction(row, 'Ban')
      await page
        .getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
        .getByRole('button', { name: 'Ban', exact: true })
        .click()
      await expect.poll(() => rowActionNames(row)).toContain('Lift ban')

      // WHEN: the admin lifts the ban from the item's Actions; the config fetch
      // action POSTs unban-user
      const unbanReq = page.waitForRequest(
        (req) => req.url().includes('/api/auth/admin/unban-user') && req.method() === 'POST'
      )
      await clickRowAction(row, 'Lift ban')
      await unbanReq

      // THEN: unban-user is called and the item re-reads as active — Lift ban
      // leaves its Actions — and the person's page reads "Active" again
      await expect.poll(() => rowActionNames(row)).not.toContain('Lift ban')
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountHeader(page)).toContainText('Active')
      await expect(accountHeader(page)).not.toContainText('Banned')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — ONE optimized workflow over the table directory + its
  // gestures. Single-dialect (the directory surface is engine-independent — its
  // config-binding + presentational contract is the same on both engines; the
  // dialect-aware read is locked by the endpoint block below). FUNCTIONAL only — no
  // pixel baseline (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md).
  // ==========================================================================
  eachDialect('ADMIN-DASHBOARD-DATA-USERS-REGRESSION', (dialect) => {
    test(
      'ADMIN-DASHBOARD-DATA-USERS-REGRESSION: an admin opens the converted table directory, reads the KPI strip, searches, sees localized cells, changes a role, cancels then commits a ban, unbans, exports CSV, blocks a non-admin, and confirms the empty state',
      { tag: ['@regression', '@domain:admin'] },
      async ({
        startServerWithSchema,
        page,
        signIn,
        signUp,
        request,
        createAuthenticatedUser,
        signOut,
        executeQuery,
        createApiKey,
        createAuthenticatedMember,
      }) => {
        test.setTimeout(180_000)

        if (dialect === 'postgres') {
          await test.step('Setup: boot app + register an end-user + sign in admin', async () => {
            await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
            await signUp(ENDUSER)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-001: the directory is a config table over /api/admin/users (bespoke island gone) inside the shell with the users row active', async () => {
            await expectDirectoryFromItsEndpoint(page, ENDUSER.email)
            await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
            await expect(page.locator('[data-island="admin-users-directory"]')).toHaveCount(0)
            // The `h1` is `sr-only` (a 1px clip, not `display: none`), so it is read
            // by text; the visible page name is the breadcrumb leaf.
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users')
            await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-002: the KPI strip shows the three account figures, and the page sentence names what the page holds', async () => {
            const kpis = page.getByRole('region', { name: 'User metrics' })
            await expect(kpis).toBeVisible()
            await expect(kpis.getByText('Accounts')).toBeVisible()
            await expect(kpis.getByText('Active (24h)')).toBeVisible()
            await expect(kpis.getByText('New (24h)', { exact: true })).toBeVisible()
            await expect(usersPageSentence(page)).toHaveText(USERS_PAGE_SENTENCE)
          })

          // The sub-view steps run HERE, while the session is still the admin's. The
          // steps further down deliberately sign in a MEMBER to prove the 404
          // contract, and every console route 404s for them afterwards — so a
          // sub-view step placed after those would fail on the session rather than on
          // the strip, and read as a tab regression that is nothing of the kind.
          await test.step('ADMIN-DASHBOARD-DATA-USERS-030 + ADMIN-DASHBOARD-DATA-USERS-033: the route opens on Members under the /_admin mount, with the Invite gesture in the toolbar row and the invitations body absent', async () => {
            await expect(page).toHaveURL('/_admin/users')
            await expectUsersSubview(page, 'members')
            await expect(
              page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' })
            ).toBeVisible()
            await expect(page.getByRole('region', { name: 'Invite a teammate' })).toHaveCount(0)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-031: the operator crosses to Invitations and the directory is replaced by the invitation lifecycle', async () => {
            await page
              .getByRole('tablist', { name: 'Users sub-views' })
              .getByRole('tab', { name: 'Invitations' })
              .click()
            await expectUsersSubview(page, 'invitations')
            await expect(page.getByRole('table', { name: 'Pending invitations' })).toBeVisible()
            await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
            await expect(usersList(page)).toHaveCount(0)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-032: the former /users/invitations address lands on the same half', async () => {
            const retained = await page.goto('/_admin/users/invitations')
            expect(retained?.status()).toBe(200)
            await expect(page).toHaveURL('/_admin/users?tab=invitations')
            await expectUsersSubview(page, 'invitations')

            // Back to the directory the rest of this workflow administers.
            await page.goto('/_admin/users')
            await expect(usersList(page)).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-003: the search box above the grid filters the directory', async () => {
            const search = page.getByRole('searchbox', { name: 'Find a person' })
            await search.fill(ENDUSER.email)
            await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
            await search.fill('')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-005: the role reads by its label on the item and the status localized on the person’s page', async () => {
            const row = accountItem(page, ENDUSER.email)
            await expect(row.getByText('Member', { exact: true })).toBeVisible()
            await expect(row.getByText('member', { exact: true })).toHaveCount(0)
            await row.click()
            await expect(accountHeader(page)).toContainText('Active')
            await page.goto('/_admin/users')
            await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-003: set-role via the editSelect config action from the item’s Actions (envelope-tolerant success)', async () => {
            const row = accountItem(page, ENDUSER.email)
            const setRole = page.waitForRequest(
              (req) => req.url().includes('/api/auth/admin/set-role') && req.method() === 'POST'
            )
            await clickRowAction(row, 'Change role')
            await page
              .getByRole('menu', { name: 'Role' })
              .getByRole('menuitemradio', { name: /^viewer$/i })
              .click()
            await setRole
            await expect(row.locator('[data-field="roleLabel"]')).toContainText('viewer', {
              ignoreCase: true,
            })
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-002: cancelling the config ban confirm aborts — the person stays "Active"', async () => {
            const row = accountItem(page, ENDUSER.email)
            let banCalled = false
            const watch = (req: { url: () => string }) => {
              if (req.url().includes('/api/auth/admin/ban-user')) banCalled = true
            }
            page.on('request', watch)
            await clickRowAction(row, 'Ban')
            const confirm = page.getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
            await confirm.getByRole('button', { name: 'Cancel' }).click()
            await expect(confirm).toHaveCount(0)
            page.off('request', watch)
            expect(banCalled).toBe(false)
            expect(await rowActionNames(row)).not.toContain('Lift ban')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-001 + ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-006: banning (confirmed) then lifting the ban from the item’s Actions round-trips ban-user / unban-user', async () => {
            const row = accountItem(page, ENDUSER.email)
            const banReq = page.waitForRequest(
              (req) => req.url().includes('/api/auth/admin/ban-user') && req.method() === 'POST'
            )
            await clickRowAction(row, 'Ban')
            await page
              .getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
              .getByRole('button', { name: 'Ban', exact: true })
              .click()
            await banReq
            await expect.poll(() => rowActionNames(row)).toContain('Lift ban')
            const unbanReq = page.waitForRequest(
              (req) => req.url().includes('/api/auth/admin/unban-user') && req.method() === 'POST'
            )
            await clickRowAction(row, 'Lift ban')
            await unbanReq
            await expect.poll(() => rowActionNames(row)).not.toContain('Lift ban')
            await page.goto(await accountAddress(page, ENDUSER.email))
            await expect(accountHeader(page)).toContainText('Active')
            await page.goto('/_admin/users')
            await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-004: CSV export via mode: navigate to ?format=csv', async () => {
            const exportNav = page.waitForRequest((req) => /[?&]format=csv\b/.test(req.url()))
            await page.getByRole('button', { name: 'Download a copy', exact: true }).click()
            const csv = await exportNav
            expect(csv.url()).toContain('format=csv')
            expect(csv.url()).toContain('/api/admin/users')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-SYSTEM-ACTION-005: a non-admin calling the arbitrary ban target gets 404 (S1) and no secret leaks (S4)', async () => {
            // Signing in a fresh member switches the session away from the admin; the
            // final empty-state step re-boots + re-signs the admin, so this is safe here.
            await createAuthenticatedUser({
              email: 'member@example.com',
              password: 'MemberPass123!',
              name: 'Plain Member',
            })
            const res = await request.post('/api/auth/admin/ban-user', {
              headers: { 'Content-Type': 'application/json' },
              data: { userId: 'someone-else' },
            })
            expect(res.status()).toBe(404)
            expect(await res.text()).not.toMatch(/secret|clientSecret|token/i)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-010: a directory that loaded with no accounts shows the calm emptyMessage', async () => {
            await startServerWithSchema(usersApp, { adminBootstrap: ADMIN, reuseIfSame: true })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await serveNoAccounts(page)
            await page.goto('/_admin/users')
            await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
            await expect(page.getByText('No accounts yet.')).toBeVisible()
            await expect(page.getByRole('alert')).toHaveCount(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-015 ──
        {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-015: GET /api/admin/users returns 200 with the full account directory and honours the admin-tier + S1 contract across dialects — ADMIN-DASHBOARD-DATA-USERS-012: an unauthenticated caller receives 404 (S1)', async () => {
            await startServerWithSchema(adminTierApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await signOut()
            const res = await page.request.get('/api/admin/users')
            expect(res.status()).toBe(404)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-013: an authenticated non-admin (member) receives 404 (S1)', async () => {
            await startServerWithSchema(adminTierApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser({
              email: 'member@example.com',
              password: 'MemberPass123!',
              name: 'Plain Member',
            })
            const res = await page.request.get('/api/admin/users')
            expect(res.status()).toBe(404)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-011: an admin reads 200 with the WHOLE population (its own row + the app user), each schema-valid', async () => {
            await startServerWithSchema(adminTierApp, {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
              reuseIfSame: true,
            })
            await signUp(ENDUSER)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const res = await page.request.get('/api/admin/users')
            expect(res.status()).toBe(200)
            const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
            const emails = parsed.users.map((u) => u.email)
            expect(emails).toContain(ADMIN.email)
            expect(emails).toContain(ENDUSER.email)
            for (const account of parsed.users) {
              expect(account.id.length).toBeGreaterThan(0)
              expect(account.role.length).toBeGreaterThan(0)
              expect(typeof account.banned).toBe('boolean')
            }
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-016: the /_admin/users page reads /api/admin/users and renders the rows', async () => {
            let listUsersCalled = false
            page.on('request', (req) => {
              if (req.url().includes('/api/auth/admin/list-users')) listUsersCalled = true
            })
            await expectDirectoryFromItsEndpoint(page, ENDUSER.email)
            expect(listUsersCalled).toBe(false)
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-017 ──
        {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-017: the custom top-role (engineer) operator gets 200 and sees its OWN engineer-role row across BOTH dialects — ADMIN-DASHBOARD-DATA-USERS-014: the custom top-role (engineer) operator gets 200 from /api/admin/users and sees its OWN engineer-role row', async () => {
            await startServerWithSchema(customRoleApp, {
              freshDatabase: true,
              adminBootstrap: {
                email: 'engineer@example.com',
                password: 'EngineerPass123!',
                name: 'Sovrium Engineer',
              },
              env: { AUTH_ADMIN_ROLE: 'engineer' },
              databaseEngine: dialect,
            })
            await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })
            const res = await page.request.get('/api/admin/users')
            expect(res.status()).toBe(200)
            const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
            const self = parsed.users.find((u) => u.email === 'engineer@example.com')
            expect(self).toBeDefined()
            expect(self?.role).toBe('engineer')
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-2 ──
        if (dialect === 'postgres') {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          const get = async (query: string) =>
            decodeOrThrow(adminUsersDirectoryResponseSchema)(
              await (await page.request.get(`/api/admin/users${query}`)).json()
            )

          await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-2: an operator finds a colleague by name, clears the box, and is refused when not an admin', async () => {
            // GIVEN: four accounts whose names share no substring with their e-mails,
            // one of them carrying a literal percent sign
            await startServerWithSchema(adminTierApp, {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            for (const account of SEARCH_ACCOUNTS) await signUp(account)
            await signUp({
              email: 'd.percent@example.com',
              password: 'UserPass123!',
              name: 'Dana 50% Off',
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-018: a name search finds the account and returns the name', async () => {
            const found = await get('?q=Okonkwo')
            expect(found.users.map((u) => u.email)).toEqual(['a.okonkwo@example.com'])
            expect(found.users[0]?.name).toBe('Adaeze Okonkwo')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-019: an absent term returns zero accounts', async () => {
            expect((await get('?q=Nonexistent-Person-Xyzzy')).users).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-020: clearing the box restores the whole directory', async () => {
            const cleared = await get('?q=')
            expect(cleared.users).toHaveLength(SEARCH_ACCOUNTS.length + 2)
            expect(cleared.appliedQuery).toBeNull()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-021: case-insensitive, and % is literal', async () => {
            expect((await get('?q=OKONKWO')).users.map((u) => u.email)).toEqual([
              'a.okonkwo@example.com',
            ])
            expect((await get('?q=50%25')).users.map((u) => u.email)).toEqual([
              'd.percent@example.com',
            ])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-022: the applied term is echoed back trimmed, beside the keys the directory orders by', async () => {
            const answer = await get('?q=%20Okonkwo%20')
            expect(answer.appliedQuery).toBe('Okonkwo')
            expect([...answer.sortKeys].sort()).toEqual(['banned', 'email', 'id', 'name', 'role'])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-023: an over-length term is a 400', async () => {
            const res = await page.request.get(`/api/admin/users?q=${'x'.repeat(201)}`)
            expect(res.status()).toBe(400)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-025: the search box finds the account by name', async () => {
            await page.goto('/_admin/users')
            await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
            await page.getByRole('searchbox', { name: 'Find a person' }).fill('Okonkwo')
            await expect(accountTitle(page, 'a.okonkwo@example.com')).toBeVisible()
            await expect(items(page).getByText('Adaeze Okonkwo', { exact: true })).toBeVisible()
          })

          // Last step: it re-authenticates as a member, so it must not precede the
          // admin reads above.
          await test.step('ADMIN-DASHBOARD-DATA-USERS-024: a non-admin still gets 404 with q present', async () => {
            await signIn({
              email: SEARCH_ACCOUNTS[0].email,
              password: SEARCH_ACCOUNTS[0].password,
            })
            const res = await page.request.get('/api/admin/users?q=Okonkwo')
            expect(res.status()).toBe(404)
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-4 ──
        // Both engines walk this story: the account page reads the person from the
        // auth tables and writes through the admin endpoints, which differ per engine.
        {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          const { account } =
            await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-4: an operator opens one account, changes what it may do, and closes it', async () => {
              await startServerWithSchema(usersApp, {
                freshDatabase: true,
                adminBootstrap: ADMIN,
                databaseEngine: dialect,
              })
              await signUp(ENDUSER)
              await signIn({ email: ADMIN.email, password: ADMIN.password })

              const account = accountActions(page)
              return { account }
            })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-042: Ban wears the danger weight while the reversible gestures beside it do not', async () => {
            // FIRST, while the colleague is still un-banned: a later step in this
            // walk bans the account, after which the item offers `Lift ban` instead.
            await page.goto('/_admin/users')
            const row = accountItem(page, ENDUSER.email)
            const ban = await openRowAction(row, 'Ban')
            await expect(ban).toHaveAttribute('data-variant', 'destructive')
            await expectTokenBound(ban, 'color', DESTRUCTIVE_TOKENS)
            // AND the reversible gesture beside it in the same menu is NOT
            // reddened — the half that fails when the console dresses the whole
            // menu instead of the one action that asked.
            await expectTokenNotBound(
              page.getByRole('menu').getByRole('menuitem', { name: 'Change role', exact: true }),
              'color',
              DESTRUCTIVE_TOKENS
            )
            await page.keyboard.press('Escape')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-035: pressing the row reaches that account, headed by the person', async () => {
            await page.goto('/_admin/users')
            await accountItem(page, ENDUSER.email).click()
            await expect(page.getByRole('heading', { level: 1 })).toHaveText(ENDUSER.name)
            await expectAccountAddress(page, ENDUSER.email)
            await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-053: an old address naming the email answers as an address nobody holds', async () => {
            const unknownStatus = (await page.goto('/_admin/users/no-such-account'))?.status()
            for (const segment of [ENDUSER.email, encodeURIComponent(ENDUSER.email)]) {
              expect((await page.goto(`/_admin/users/${segment}`))?.status(), segment).toBe(
                unknownStatus
              )
              await expect(page.getByRole('main'), segment).not.toContainText(ENDUSER.name)
            }
            // Back on the account at its id address, where the steps below read it.
            await page.goto(await accountAddress(page, ENDUSER.email))
            await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-039: the page states what this account could be assigned, without offering to assign it', async () => {
            const roles = accountView(page, ENDUSER).getByRole('region', {
              name: 'Assignable roles',
            })
            await expect(roles.getByRole('listitem')).not.toHaveCount(0)
            await expect(
              roles.getByRole('listitem').filter({ hasText: /^Admin \(read-only\)$/ })
            ).toHaveCount(1)
            await expect(roles).not.toContainText('admin-viewer')
            await expect(roles.getByRole('table')).toHaveCount(0)
            await expect(roles.getByRole('button')).toHaveCount(0)
            await expect(roles).toContainText('from your config file')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-040: and carries no "Not shown here" block, and a Back to Users link', async () => {
            await expect(
              accountView(page, ENDUSER).getByRole('region', { name: 'Assignable roles' })
            ).toBeVisible()
            await expect(page.getByRole('region', { name: 'Not shown here' })).toHaveCount(0)
            await expect(
              page.getByRole('main').getByRole('link', { name: 'Back to Users', exact: true })
            ).toHaveAttribute('href', '/_admin/users')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-036: ban the account and the pair swaps', async () => {
            await expect(account.getByRole('button')).toHaveText([...ACCOUNT_GESTURES])
            await expect(accountDanger(page).getByRole('button')).toHaveText([...DANGER_GESTURES])
            await accountDanger(page).getByRole('button', { name: 'Ban', exact: true }).click()
            await page
              .getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
              .getByRole('button', { name: 'Ban', exact: true })
              .click()
            await expect(accountHeader(page)).toContainText(/banned/i)
            await expect(
              account.getByRole('button', { name: 'Lift ban', exact: true })
            ).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-037: end every session', async () => {
            // The wait is on the gesture's OWN answer: the next step opens a
            // confirm gate, and a write still in flight from this one may
            // re-render the region it opens in.
            const revoked = page.waitForResponse(
              (res) =>
                new URL(res.url()).pathname === '/api/auth/admin/revoke-user-sessions' &&
                res.request().method() === 'POST'
            )
            await accountDanger(page)
              .getByRole('button', { name: 'End all sessions', exact: true })
              .click()
            await page
              .getByRole('alertdialog', { name: 'End every session for this account?' })
              .getByRole('button', { name: 'End sessions' })
              .click()
            expect((await revoked).status()).toBe(200)
            await expect(page.locator('[data-toast]', { hasText: 'Sessions ended' })).toBeVisible()
            await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-038: delete it, and the directory stops listing it', async () => {
            await accountDanger(page)
              .getByRole('button', { name: 'Delete account', exact: true })
              .click()
            // Settle on the gate before reaching for the affordance inside it,
            // exactly as the standalone `-038` does.
            const confirm = page.getByRole('alertdialog', {
              name: `Delete ${ENDUSER.name}’s account?`,
            })
            await expect(confirm).toBeVisible()
            // Wait for the removal, as the standalone `-038` does.
            const removal = page.waitForResponse(
              (res) =>
                new URL(res.url()).pathname === '/api/auth/admin/remove-user' &&
                res.request().method() === 'POST'
            )
            await confirm.getByRole('button', { name: 'Delete account' }).click()
            expect((await removal).status()).toBe(200)
            // The deletion's own navigation back to the directory must land
            // before ours, or ours is aborted by it.
            await page.waitForURL(/\/_admin\/users$/)
            await page.goto('/_admin/users')
            await expect(accountTitle(page, ENDUSER.email)).toHaveCount(0)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-034: the former invitations address reaches the Invitations half, never an account', async () => {
            await page.goto('/_admin/users/invitations')
            await expectUsersSubview(page, 'invitations')
            await expect(page.getByRole('dialog')).toHaveCount(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-5 ──
        if (dialect === 'postgres') {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-5: a full directory fills the console — the grid owns the scroll, the pager stays on screen, and the column heads hold — Setup: boot the app, fill the directory past one page, sign in', async () => {
            await startServerWithSchema(usersApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await seedDirectoryAccounts(executeQuery, FILL_ACCOUNT_COUNT, { prefix: 'fill' })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.setViewportSize({ width: 1440, height: 900 })
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-041: the directory follows its rows, and the page scrolls to its last account and pager', async () => {
            await page.goto('/_admin/users')
            const directory = usersList(page)
            await expect(directory).toBeVisible()
            await expectGridFlowsInContentColumn(page, {
              grid: directory,
              lastRow: items(directory).last(),
              pager: page.locator('[data-pagination]').first(),
            })
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-6 ──
        if (dialect === 'postgres') {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          const { user, adminKey } =
            await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-6: an administrator sets an account’s groups from the console and over the API, refused to everyone else and for an undeclared group, with every change on the trail', async () => {
              await startServerWithSchema(groupsApp, { freshDatabase: true, adminBootstrap: ADMIN })
              const { user } = await signUp(ENDUSER)
              await signIn({ email: ADMIN.email, password: ADMIN.password })
              const adminKey = await createApiKey({ name: 'membership-sync' })
              return { user, adminKey }
            })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-047: GET /api/admin/groups lists the declared groups, and each directory row carries the groups its account holds', async () => {
            const declared = decodeOrThrow(adminGroupsResponseSchema)(
              await (await page.request.get('/api/admin/groups')).json()
            )
            expect(declared.groups.map((group) => group.name)).toEqual(['coaching', 'facilitation'])
            const directory = decodeOrThrow(adminUsersDirectoryResponseSchema)(
              await (await page.request.get('/api/admin/users')).json()
            )
            expect(directory.users.find((account) => account.id === user.id)?.groups).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-043: PUT /api/admin/users/:userId/groups sets the membership to exactly the listed groups, reports what it added and removed, and records it on the audit trail', async () => {
            const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
              data: { groups: ['coaching'] },
            })
            expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(await joined.json())).toEqual(
              {
                userId: user.id,
                groups: ['coaching'],
                added: ['coaching'],
                removed: [],
              }
            )
            expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching'])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-045: a group the config does not declare refuses the whole request with 400, and nothing changes', async () => {
            const mixed = await page.request.put(`/api/admin/users/${user.id}/groups`, {
              data: { groups: ['facilitation', 'board-of-directors'] },
            })
            expect(mixed.status()).toBe(400)
            expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching'])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-048: the directory’s Change groups control lists the declared groups preset to the account’s membership, and saving it moves the membership', async () => {
            await page.goto('/_admin/users')
            const row = accountItem(page, ENDUSER.email)
            await clickRowAction(row, 'Change groups')
            const groups = page.getByRole('menu', { name: 'Groups' })
            await expect(groups.getByRole('menuitemcheckbox', { checked: true })).toHaveText([
              /^coaching$/i,
            ])
            await groups.getByRole('menuitemcheckbox', { name: 'facilitation' }).click()
            await groups.getByRole('menuitem', { name: 'Save', exact: true }).click()
            await expect(page.getByText('Groups updated')).toBeVisible()
            await expect
              .poll(() => nativeGroupsOf(page.request, user.id))
              .toEqual(['coaching', 'facilitation'])
            await page.goto(await accountAddress(page, ENDUSER.email))
            await expect(accountFact(page, 'Groups')).toContainText(/facilitation/i)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-055: the Groups column is not a sort control, and clicking it asks for no sort', async () => {
            await page.goto('/_admin/users')
            await expect(accountItem(page, ENDUSER.email)).toBeVisible()
            const sortedReads: string[] = []
            const record = (req: { url: () => string }) => {
              const url = new URL(req.url())
              if (url.pathname === '/api/admin/users' && url.searchParams.has('sort')) {
                sortedReads.push(url.searchParams.get('sort') ?? '')
              }
            }
            page.on('request', record)
            const table = usersList(page)
            const groupsHeader = table.getByRole('columnheader', { name: 'Groups', exact: true })
            await expect(groupsHeader.getByRole('button')).toHaveCount(0)
            await expect(groupsHeader).not.toHaveAttribute('aria-sort')
            await groupsHeader.click()
            const emailHeader = table.getByRole('columnheader', { name: 'Email', exact: true })
            const emailSorted = page.waitForRequest((req) =>
              new URL(req.url()).searchParams.has('sort')
            )
            await emailHeader.getByRole('button', { name: 'Email' }).click()
            await emailSorted
            await expect(emailHeader).toHaveAttribute('aria-sort', 'ascending')
            page.off('request', record)
            expect(sortedReads).toEqual(['email:asc'])
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-046: an administrator API key sets an account’s groups without naming an organization', async () => {
            await signIn({ email: ENDUSER.email, password: ENDUSER.password })
            const res = await page.request.put(`/api/admin/users/${user.id}/groups`, {
              headers: { 'x-api-key': adminKey.key },
              data: { groups: ['facilitation'] },
            })
            expect(res.status()).toBe(200)
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-044: anyone but an administrator — a member, even on their own account, a viewer, a console viewer, a non-admin’s API key, a caller signed out — receives the same 404 as an unknown account and moves no membership', async () => {
            await createAuthenticatedMember({
              email: 'member@example.com',
              password: 'MemberPass123!',
            })
            const asMember = await page.request.put(`/api/admin/users/${user.id}/groups`, {
              data: { groups: [] },
            })
            expect(asMember.status()).toBe(404)
            await signOut()
            const signedOut = await page.request.put(`/api/admin/users/${user.id}/groups`, {
              data: { groups: [] },
            })
            expect(signedOut.status()).toBe(404)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            expect(await nativeGroupsOf(page.request, user.id)).toEqual(['facilitation'])
            const trail = decodeOrThrow(auditLogListResponseSchema)(
              await (
                await page.request.get('/api/admin/audit-log?action=user.groups.changed')
              ).json()
            ).items
            // The three changes made above: two through the API (-043, -046) and
            // one through the directory item's own Change groups (-048)
            expect(trail).toHaveLength(3)
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-8 ──
        if (dialect === 'postgres') {
          await test.step('Setup: boot app + register an end-user + sign in admin', async () => {
            await startServerWithSchema(usersApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signUp(ENDUSER)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/users')
            await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-004: a no-match search shows the noMatchMessage status echoing the query', async () => {
            const search = page.getByRole('searchbox', { name: 'Find a person' })
            await search.fill('zzz-nobody')
            const noMatch = page.getByRole('status')
            await expect(noMatch).toContainText('No user matches')
            await expect(noMatch).toContainText('zzz-nobody')
            await search.fill('')
            await expect(accountTitle(page, ENDUSER.email)).toBeVisible()
          })
        }

        // ── Story: ADMIN-DASHBOARD-DATA-USERS-REGRESSION-10 ──
        if (dialect === 'sqlite') {
          await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-10: an admin invites a colleague from the Members toolbar and keeps the least-privileged role — Setup: an app declaring an editor role', async () => {
            await startServerWithSchema(
              {
                ...usersApp,
                auth: {
                  ...usersApp.auth,
                  roles: [{ name: 'editor', level: 30, description: 'Edits the catalogue.' }],
                },
              },
              { freshDatabase: true, adminBootstrap: ADMIN }
            )
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/users')
          })

          await test.step('ADMIN-DASHBOARD-DATA-USERS-054: Invite opens a dialog on viewer, and the sent invitation closes it', async () => {
            await page
              .getByTestId('admin-toolbar-row')
              .getByRole('button', { name: 'Invite' })
              .click()
            const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
            await expect(dialog.getByLabel('Role')).toHaveText('Viewer')
            await expect(dialog.locator(INVITE_ROLE_VALUE)).toHaveValue('viewer')
            await expect(page).toHaveURL('/_admin/users')
            await dialog.getByLabel('Email address').fill('chloe.martin@example.com')
            await dialog.getByRole('button', { name: 'Send invitation' }).click()
            await expect(dialog).toHaveCount(0)
            await expect(async () => {
              const { items } = (await (
                await page.request.get('/api/admin/invitations')
              ).json()) as {
                readonly items: readonly { readonly email: string; readonly role: string }[]
              }
              expect(items.map(({ email, role }) => [email, role])).toEqual([
                ['chloe.martin@example.com', 'viewer'],
              ])
            }).toPass({ timeout: 10_000 })
          })
        }
      }
    )
  })

  test(
    'ADMIN-DASHBOARD-DATA-USERS-054: Invite opens a dialog over the members, its Role preselected on the least-privileged role, and a sent invitation closes it and is listed under that role',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an app that declares a role of its own above the
      // built-in viewer — so the picker offers a choice on both sides of it
      await startServerWithSchema(
        {
          ...usersApp,
          auth: {
            ...usersApp.auth,
            roles: [{ name: 'editor', level: 30, description: 'Edits the catalogue.' }],
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // WHEN: the admin chooses Invite in the toolbar row
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()

      // THEN: a dialog opens over the members, and the address does not move
      // to the Invitations half. (The strip is not re-read here: a modal dialog
      // takes the page behind it out of the accessibility tree.)
      const dialog = page.getByRole('dialog', { name: 'Invite a teammate' })
      await expect(dialog).toBeVisible()
      await expect(page).toHaveURL('/_admin/users')

      // AND: it is a short dialog, at most 32 rem wide — one bounded frame
      // rather than a full-width block, as New link is on Links
      expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(512)

      // AND: its Role arrives on the LEAST-privileged role — viewer, the floor
      // every app carries — never on admin. An invitation sent in a hurry then
      // grants the least it can, and granting more is a deliberate choice: the
      // picker still offers the app's own role and admin beside it
      // (the Role is the design-system Select: its trigger shows the option
      // held, and the form control named after the field holds its value)
      const role = dialog.getByLabel('Role')
      await expect(role).toHaveText('Viewer')
      await expect(dialog.locator(INVITE_ROLE_VALUE)).toHaveValue('viewer')
      await role.click()
      const options = page.getByRole('listbox').getByRole('option')
      await expect(options.first()).toBeVisible()
      const offered = await options.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-value') ?? '')
      )
      expect(offered).toEqual(expect.arrayContaining(['viewer', 'member', 'editor', 'admin']))
      // Closing the list with Escape chooses nothing: the role stays on viewer
      await page.keyboard.press('Escape')
      await expect(role).toHaveAttribute('aria-expanded', 'false')
      await expect(dialog.locator(INVITE_ROLE_VALUE)).toHaveValue('viewer')

      // WHEN: the admin sends the invitation without touching the role
      await dialog.getByLabel('Email address').fill('chloe.martin@example.com')
      await dialog.getByRole('button', { name: 'Send invitation' }).click()

      // THEN: the dialog closes on the members, still the open half, and the
      // invitation is outstanding — as a viewer
      await expect(dialog).toHaveCount(0)
      await expectUsersSubview(page, 'members')
      await expect(async () => {
        const listed = await page.request.get('/api/admin/invitations')
        expect(listed.status()).toBe(200)
        const { items } = (await listed.json()) as {
          readonly items: readonly { readonly email: string; readonly role: string }[]
        }
        expect(items.map(({ email, role: granted }) => [email, granted])).toEqual([
          ['chloe.martin@example.com', 'viewer'],
        ])
      }).toPass({ timeout: 10_000 })

      // AND: opening Invite again starts afresh — no address left over from the
      // last one, and the role back on viewer
      await page.getByTestId('admin-toolbar-row').getByRole('button', { name: 'Invite' }).click()
      await expect(dialog.getByLabel('Email address')).toHaveValue('')
      await expect(dialog.getByLabel('Role')).toHaveText('Viewer')
      await expect(dialog.locator(INVITE_ROLE_VALUE)).toHaveValue('viewer')
    }
  )
})

// -- THE ENDPOINT CONTRACT — the admin-tier directory endpoint `GET /api/admin/users`.
// --
//
// Better Auth's `GET /api/auth/admin/list-users` is gated on the role being EXACTLY
// `admin` (`adminRoles: ['admin']`), so it answers 404 to an operator whose role is the
// app's own top role (`engineer`, level 80), even though that operator is fully
// admin-tier in Sovrium's own model.
//
// The directory therefore reads `GET /api/admin/users`: a dialect-aware admin endpoint
// that reads the Better Auth `user` table directly and is gated by Sovrium's own
// `requireAdminTier` (`resolveDashboardTier`, which resolves a custom top role to
// `admin-editor`). It returns EVERY account `{ id, email, role, banned }` — operators
// AND app users alike — so the directory populates for every admin-tier operator.

/**
 * An app whose ONLY operator role is the built-in `admin` (the default spec
 * scenario) — bootstrapped admin reaches the endpoint.
 */
const adminTierApp = {
  name: 'admin-dashboard-users-endpoint-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * An app whose top operator role is a CUSTOM role (`engineer`,
 * level 80) — NOT the built-in `admin`. Better Auth's list-users answers 404 to this
 * shape; the directory endpoint serves it. `AUTH_ADMIN_ROLE` bootstraps the operator
 * with the custom `engineer` role, which is distinct from `auth.defaultRole`.
 */
const customRoleApp = {
  name: 'admin-dashboard-users-endpoint-custom-role-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'engineer', level: 80, description: 'Unrestricted operator.' },
      { name: 'customer-member', level: 20 },
    ],
    defaultRole: 'customer-member',
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: the admin-tier directory endpoint GET /api/admin/users', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-011: an admin reading GET /api/admin/users gets 200 with EVERY account (its own operator row + an app user), each carrying id / email / role / banned',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with one registered app-user, plus the bootstrapped admin
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the directory endpoint
      const res = await page.request.get('/api/admin/users')

      // THEN: 200 with a body that parses cleanly against the canonical schema
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())

      // AND: the directory lists the WHOLE population — the operator's own
      // account AND the app user — each a secret-free row with a non-empty role.
      const emails = parsed.users.map((u) => u.email)
      expect(emails).toContain(ADMIN.email)
      expect(emails).toContain(ENDUSER.email)
      for (const account of parsed.users) {
        expect(account.id.length).toBeGreaterThan(0)
        expect(account.role.length).toBeGreaterThan(0)
        expect(typeof account.banned).toBe('boolean')
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-012: an unauthenticated caller receives 404 (not 401/403) per S1 anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signOut }) => {
      // GIVEN: a running app with auth enabled and a fully signed-out context
      await startServerWithSchema(adminTierApp)
      await signOut()

      // WHEN: an unauthenticated caller hits the endpoint
      const res = await page.request.get('/api/admin/users')

      // THEN: 404 — the admin route surface stays hidden (S1; never 401/403)
      expect(res.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-013: an authenticated NON-admin (a member) receives 404 per S1 anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a default-role (member, non-admin-tier) user signed in
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })

      // WHEN: the non-admin caller hits the endpoint
      const res = await page.request.get('/api/admin/users')

      // THEN: 404 — non-admin-tier callers cannot discover the admin route (S1)
      expect(res.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-014: the custom top role (engineer) operator gets 200 and sees its OWN row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app whose top operator role is the custom `engineer` (level 80),
      // bootstrapped via AUTH_ADMIN_ROLE — NOT `admin`. Better Auth's list-users
      // answers 404 to this operator.
      await startServerWithSchema(customRoleApp, {
        adminBootstrap: {
          email: 'engineer@example.com',
          password: 'EngineerPass123!',
          name: 'Sovrium Engineer',
        },
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })

      // WHEN: the custom-role operator reads the directory endpoint
      const res = await page.request.get('/api/admin/users')

      // THEN: 200 (Better Auth's list-users would answer 404) — the endpoint is gated
      // by Sovrium's requireAdminTier, which resolves the top custom role to
      // admin-tier, so a custom-role operator reaches the directory.
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())

      // AND: the operator sees its OWN account, carrying its custom `engineer`
      // role (the directory is not empty, and the role vocabulary is the app's own).
      const self = parsed.users.find((u) => u.email === 'engineer@example.com')
      expect(self).toBeDefined()
      expect(self?.role).toBe('engineer')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-016: the /_admin/users directory page reads GET /api/admin/users and renders the operator row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with one app-user and the admin signed in
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: a guard asserting the directory never reads Better Auth's list-users
      // route.
      let listUsersCalled = false
      page.on('request', (req) => {
        if (req.url().includes('/api/auth/admin/list-users')) listUsersCalled = true
      })

      // WHEN: the admin opens the directory page
      // THEN: its list starts from the admin-tier directory endpoint and renders
      // the account rows (the operator + the app user), with their number
      await expectDirectoryFromItsEndpoint(page, ENDUSER.email)
      await expect(accountTitle(page, ADMIN.email)).toBeVisible()
      expect(listUsersCalled).toBe(false)
    }
  )
})

// ============================================================================
// DIALECT LOCK — the directory endpoint works on BOTH Postgres and SQLite.
// ============================================================================
//
// The endpoint reads the auth `user` table via the dialect-aware `authUsersTable()`
// selector (PG `auth.user` / SQLite `auth_user`) — the exact pattern the users-overview
// repository already uses. SQLite is the zero-config DEFAULT engine, so the directory
// MUST work there as well as on Postgres. Parameterized with `eachDialect` so the SAME
// workflow runs once per engine, threading `{ databaseEngine: dialect }`. The read
// itself differs per engine, which is why both run.
eachDialect(
  'US-ADMIN-DASHBOARD-AUTH-ENDUSERS: GET /api/admin/users works on both dialects',
  (dialect) => {
    // This dual-dialect @regression also serves as the COLLECTIVE regression for
    // the endpoint @spec cases — it walks the contract (-011 happy path, -012
    // unauth 404, -013 non-admin 404, -016 the page's own read) as test.step()s on EACH
    // engine, so the endpoint is locked on Postgres AND SQLite. The -014 custom-role
    // contract runs as its OWN parameterized test below (it needs a fresh,
    // un-bootstrapped DB per engine).
    test(
      'ADMIN-DASHBOARD-DATA-USERS-015: GET /api/admin/users returns 200 with the full account directory and honours the admin-tier + S1 contract across dialects',
      { tag: ['@spec', '@domain:admin'] },
      async ({ startServerWithSchema, page, signIn, signUp, signOut, createAuthenticatedUser }) => {
        // GIVEN: the admin-tier app on this dialect, a signed-out caller, a member and an admin
        // WHEN: each of them calls GET /api/admin/users, and the admin opens the Users page
        // THEN: the signed-out caller and the member get 404, the admin gets the full directory
        await test.step('ADMIN-DASHBOARD-DATA-USERS-012: an unauthenticated caller receives 404 (S1)', async () => {
          await startServerWithSchema(adminTierApp, { databaseEngine: dialect })
          await signOut()
          const res = await page.request.get('/api/admin/users')
          expect(res.status()).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-DATA-USERS-013: an authenticated non-admin (member) receives 404 (S1)', async () => {
          await startServerWithSchema(adminTierApp, {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await createAuthenticatedUser({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'Plain Member',
          })
          const res = await page.request.get('/api/admin/users')
          expect(res.status()).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-DATA-USERS-011: an admin reads 200 with the WHOLE population (its own row + the app user), each schema-valid', async () => {
          await startServerWithSchema(adminTierApp, {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signUp(ENDUSER)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const res = await page.request.get('/api/admin/users')
          expect(res.status()).toBe(200)
          const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
          const emails = parsed.users.map((u) => u.email)
          expect(emails).toContain(ADMIN.email)
          expect(emails).toContain(ENDUSER.email)
          for (const account of parsed.users) {
            expect(account.id.length).toBeGreaterThan(0)
            expect(account.role.length).toBeGreaterThan(0)
            expect(typeof account.banned).toBe('boolean')
          }
        })

        await test.step('ADMIN-DASHBOARD-DATA-USERS-016: the /_admin/users page reads /api/admin/users and renders the rows', async () => {
          let listUsersCalled = false
          page.on('request', (req) => {
            if (req.url().includes('/api/auth/admin/list-users')) listUsersCalled = true
          })
          await expectDirectoryFromItsEndpoint(page, ENDUSER.email)
          expect(listUsersCalled).toBe(false)
        })
      }
    )

    // The custom-role (engineer) contract runs as a SEPARATE parameterized test
    // — NOT a step inside the collective regression above — so it boots into a
    // FRESH database on each dialect. `adminBootstrap` only mints the operator
    // when the `auth.user` table is EMPTY (bootstrap-routes.ts gates on a
    // zero-user table); the collective regression re-boots against ONE reused
    // per-test database (the harness keys DB reuse on `testInfo`, not on the
    // app/engine), so a customRoleApp boot there inherits the already-bootstrapped
    // adminTierApp users and the `engineer` operator is never created → sign-in
    // 401s. Isolating it as its own `test()` gives it a clean `testInfo` → a
    // fresh DB → the engineer bootstrap fires, on Postgres AND SQLite.
    test(
      'ADMIN-DASHBOARD-DATA-USERS-017: the custom top-role (engineer) operator gets 200 and sees its OWN engineer-role row across BOTH dialects',
      { tag: ['@spec', '@domain:admin'] },
      async ({ startServerWithSchema, page, signIn }) => {
        // GIVEN: an app whose top role is the custom engineer role, on this dialect
        // WHEN: the engineer operator calls GET /api/admin/users
        // THEN: the call answers 200 and lists the engineer's own row
        await test.step('ADMIN-DASHBOARD-DATA-USERS-014: the custom top-role (engineer) operator gets 200 from /api/admin/users and sees its OWN engineer-role row', async () => {
          await startServerWithSchema(customRoleApp, {
            adminBootstrap: {
              email: 'engineer@example.com',
              password: 'EngineerPass123!',
              name: 'Sovrium Engineer',
            },
            env: { AUTH_ADMIN_ROLE: 'engineer' },
            databaseEngine: dialect,
          })
          await signIn({ email: 'engineer@example.com', password: 'EngineerPass123!' })
          const res = await page.request.get('/api/admin/users')
          expect(res.status()).toBe(200)
          const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
          const self = parsed.users.find((u) => u.email === 'engineer@example.com')
          expect(self).toBeDefined()
          expect(self?.role).toBe('engineer')
        })
      }
    )
  }
)

// -- SERVER-SIDE DIRECTORY SEARCH — `GET /api/admin/users?q=`
//
// An operator searches for a colleague by the name they know them by, so the term has
// to match the NAME as well as the e-mail, on the server.
//
// `q` is honoured server-side across `email` AND `name`, `name` is returned so a row
// never matches for an invisible reason, and `appliedQuery` is echoed so the client
// knows not to re-filter. --

/** Three accounts whose names and e-mails deliberately do not share substrings. */
const SEARCH_ACCOUNTS = [
  { email: 'a.okonkwo@example.com', password: 'UserPass123!', name: 'Adaeze Okonkwo' },
  { email: 'b.lindqvist@example.com', password: 'UserPass123!', name: 'Bjorn Lindqvist' },
  { email: 'c.matsumoto@example.com', password: 'UserPass123!', name: 'Chiyo Matsumoto' },
] as const

test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: the directory endpoint searches server-side', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-018: ?q= matches an account by its NAME and returns that name on the row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three accounts whose names share no substring with their
      // e-mails, so a term that matches a NAME cannot be matched by any
      // e-mail-only search. `Okonkwo` is findable only by a search that reads the name.
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator searches for a person by their surname
      const res = await page.request.get('/api/admin/users?q=Okonkwo')

      // THEN: 200, and EXACTLY the one account whose name carries that surname —
      // not the other two, and not the unfiltered directory.
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
      expect(parsed.users.map((u) => u.email)).toEqual(['a.okonkwo@example.com'])

      // AND: the row carries the name that caused the match. A row returned
      // because its name matched, on a payload that omits the name, matches for
      // a reason the operator cannot see — one lie traded for a quieter one.
      expect(parsed.users[0]?.name).toBe('Adaeze Okonkwo')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-019: a term matching no account returns ZERO users, never the unfiltered directory',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three accounts, none of which contains the term
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator searches for something that is simply not there
      const res = await page.request.get('/api/admin/users?q=Nonexistent-Person-Xyzzy')

      // THEN: an empty directory — the honest answer. Returning the unfiltered
      // list here would claim every account matched.
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
      expect(parsed.users).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-020: an empty or whitespace-only ?q= means "no search" — the full directory, not an empty one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three accounts plus the operator's own row
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const unfiltered = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users')).json()
      )
      expect(unfiltered.users).toHaveLength(SEARCH_ACCOUNTS.length + 1)

      // WHEN: the operator clears the search box (empty), and again with only
      // whitespace left behind
      for (const suffix of ['?q=', '?q=%20%20%20']) {
        const res = await page.request.get(`/api/admin/users${suffix}`)

        // THEN: the WHOLE directory comes back. An empty term that matched
        // nothing would leave an operator who just cleared the box staring at a
        // blank table with no way back but a reload.
        expect(res.status()).toBe(200)
        const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
        expect(parsed.users).toHaveLength(unfiltered.users.length)

        // AND: the echo reports that no term was applied — distinct from a term
        // that was applied and matched nothing.
        expect(parsed.appliedQuery).toBeNull()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-021: matching is case-insensitive, and % / _ in the term are literal rather than wildcards',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: one account whose name contains a literal percent sign, beside
      // the three ordinary ones
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signUp({
        email: 'd.percent@example.com',
        password: 'UserPass123!',
        name: 'Dana 50% Off',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator types the surname in a case they did not store it in
      const lower = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users?q=okonkwo')).json()
      )
      const upper = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users?q=OKONKWO')).json()
      )

      // THEN: case does not decide whether an account exists. Bare `LIKE` would
      // decide it differently per engine — case-sensitive on Postgres,
      // ASCII-insensitive on SQLite — which is two features wearing one name.
      expect(lower.users.map((u) => u.email)).toEqual(['a.okonkwo@example.com'])
      expect(upper.users.map((u) => u.email)).toEqual(['a.okonkwo@example.com'])

      // WHEN: the operator searches for a term containing a SQL metacharacter
      const percent = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users?q=50%25')).json()
      )

      // THEN: `%` is the character they typed, not "match anything". Unescaped,
      // it inverts the operator into "match every row" — a search that answers
      // "everything" has answered nothing.
      expect(percent.users.map((u) => u.email)).toEqual(['d.percent@example.com'])

      // AND: `_` likewise matches only a literal underscore, so a term of one
      // underscore does not match every single-character-bearing account.
      const underscore = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users?q=_')).json()
      )
      expect(underscore.users).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-022: the response echoes the trimmed term as appliedQuery, so the client knows the filtering already happened, and names in sortKeys the keys it orders by',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three accounts and the operator signed in
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator searches with stray whitespace around the term
      const res = await page.request.get('/api/admin/users?q=%20Okonkwo%20')

      // THEN: the term is trimmed before it is applied...
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(adminUsersDirectoryResponseSchema)(await res.json())
      expect(parsed.users.map((u) => u.email)).toEqual(['a.okonkwo@example.com'])

      // ...AND the response says which term it applied. This is the signal that
      // makes "exactly one layer filters" checkable: a client that receives an
      // applied term must not narrow the page again, because the field that
      // matched (here, `name`) need not be one it renders.
      expect(parsed.appliedQuery).toBe('Okonkwo')

      // AND: it names in sortKeys the keys `?sort=` accepts, and no display
      // label, so a grid over it offers a sort on exactly those columns
      expect([...parsed.sortKeys].sort()).toEqual(['banned', 'email', 'id', 'name', 'role'])
      expect(parsed.sortKeys).not.toContain('roleLabel')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-023: a search term over the length limit is rejected with 400 rather than silently truncated',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the operator signed in
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: a term longer than the 200-character ceiling arrives
      const res = await page.request.get(`/api/admin/users?q=${'x'.repeat(201)}`)

      // THEN: 400. Truncating would answer a question the operator did not ask
      // and would do it invisibly, behind an ordinary-looking 200.
      expect(res.status()).toBe(400)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-024: a non-admin caller still gets the anti-enumeration 404 when ?q= is present',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an ordinary member account, signed in
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await signUp(SEARCH_ACCOUNTS[0])
      await signIn({ email: SEARCH_ACCOUNTS[0].email, password: SEARCH_ACCOUNTS[0].password })

      // WHEN: they probe the directory WITH a search term
      const res = await page.request.get('/api/admin/users?q=Okonkwo')

      // THEN: 404, never 403 and never a filtered body. A new query parameter
      // must not become a new way to learn that the endpoint is there, nor to
      // ask it questions about accounts the caller may not enumerate.
      expect(res.status()).toBe(404)
    }
  )
})

// -- THE SURFACE SIDE — the search box reaches the server
//
// The endpoint specs above prove the server answers a name search; this proves the
// operator gets that answer. Both halves are needed: a server that filters correctly is
// worth nothing if the grid narrows the response a second time over the columns it
// happens to render, which would discard a row matched on `name`. --
test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: the directory search box finds an account by name', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-025: typing a person’s NAME in the search box finds their account, and the matching name is visible on the row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: two accounts whose names share no substring with their e-mails.
      // A search over the e-mails alone finds neither by surname.
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp({
        email: 'a.okonkwo@example.com',
        password: 'UserPass123!',
        name: 'Adaeze Okonkwo',
      })
      await signUp({
        email: 'b.lindqvist@example.com',
        password: 'UserPass123!',
        name: 'Bjorn Lindqvist',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(accountTitle(page, 'a.okonkwo@example.com')).toBeVisible()

      // WHEN: the operator searches by the surname — the way a person is
      // ordinarily looked for in a user directory
      await page.getByRole('searchbox', { name: 'Find a person' }).fill('Okonkwo')

      // THEN: the account is found, by a field the server searches and sends.
      await expect(accountTitle(page, 'a.okonkwo@example.com')).toBeVisible()
      await expect(accountTitle(page, 'b.lindqvist@example.com')).toHaveCount(0)

      // AND: the name that caused the match is on the row. A row that appears
      // for a reason the operator cannot see is a smaller lie than "no results",
      // but it is still one — if a field is searchable it should be readable.
      await expect(items(page).getByText('Adaeze Okonkwo', { exact: true })).toBeVisible()
    }
  )
})

/**
 * The regression of the server-side directory search, a sibling of the base one.
 */

// ============================================================================
// One account and everything the console may do to it.
//
// One account is a page of its own at `/users/:id`, not a drawer over the members grid:
// a sheet's deep link is addressed by `?record=` only, and the account's composed body
// cannot live in a record sheet.
//
// ─── THE LITERAL WINS OVER THE PARAM --
//
// `/users/invitations` is an address that redirects, while `/users/:id` is a live
// route. The literal rule must win over the parametrised route, or the Invitations
// bookmark would open an account page for the "address" `invitations` — an empty page,
// under a 200, at a URL every link still answers. That is the failure `-034` exists to
// catch. ============================================================================
test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: one account on its own page at /users/:email', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-034: the former /users/invitations address redirects to the Invitations half, never to an account named "invitations"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app with a second account, so the param page has a real subject
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the literal address is requested
      const literal = await page.request.get('/_admin/users/invitations', { maxRedirects: 0 })

      // THEN: it moves to the Invitations half, not to an account named
      // "invitations" — the literal rule wins over the parametrised one
      expect(literal.status()).toBe(301)
      expect(literal.headers()['location']).toBe('/_admin/users?tab=invitations')

      // AND: following it shows no account at all. This is the half that fails
      // when the param route wins — the page would open, find no account for
      // the term "invitations", and show an empty card under these headings.
      await page.goto('/_admin/users/invitations')
      await expectUsersSubview(page, 'invitations')
      await expect(page.getByRole('table', { name: 'Pending invitations' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // ─── POSITIVE CONTROL ────────────────────────────────────────────────
      //
      // The assertions above are equally satisfied by a console with no
      // parametrised route at all. So the same run proves an ACCOUNT address
      // one segment over does open that account — the literal won over a
      // parametrised route that really exists.
      await page.goto(await accountAddress(page, ENDUSER.email))
      const view = accountView(page, ENDUSER)
      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(view.getByRole('region', { name: 'Assignable roles' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-035: pressing a directory row opens that account’s page, which leads with the person and reads only that account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on the directory, which lists two accounts
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')
      await expect(accountTitle(page, ENDUSER.email)).toBeVisible()

      // WHEN: the operator presses that row — the row is the way to the
      // account; there is no Open action or Account column standing in for it
      await accountItem(page, ENDUSER.email).click()

      // THEN: the account's page opens, addressed by the account's opaque id —
      // never its email, which would land in history, logs and referrers
      await expectAccountAddress(page, ENDUSER.email)

      // AND: the page is narrowed to the one account rather than repeating the
      // directory. Both halves: the subject is present AND the other account is
      // not, because a page that simply repeated the directory would pass on
      // the first assertion alone.
      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(accountFact(page, 'Role')).toContainText(/member/i)
      await expect(accountFacts(page)).not.toContainText(ADMIN.email)

      // AND: the page leads with the person — their name as its heading, their
      // role and status beside it, their email under it
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(ENDUSER.name)
      await expect(accountHeader(page)).toContainText('Member')
      await expect(accountHeader(page)).toContainText('Active')
      await expect(accountHeader(page)).toContainText(ENDUSER.email)

      // AND: its facts include when the account was created, when it last
      // signed in, its sessions, two-factor and how it signs in
      for (const term of [
        'Created',
        'Last sign-in',
        'Active sessions',
        'Two-factor',
        'Sign-in methods',
      ]) {
        await expect(accountFact(page, term), term).toHaveCount(1)
      }

      // AND: the facts print once, and the account's writes are one group of
      // buttons for this one account — not a grid repeating its row
      await expect(accountFacts(page).getByTestId('user-account-facts')).toHaveCount(1)
      await expect(accountActions(page)).toHaveCount(1)
      await expect(accountActionsGrid(page)).toHaveCount(0)
    }
  )

  // `-053`: an account page is addressed by the account's id. An address naming the
  // email — raw or with its @ percent-encoded — answers exactly as an address nobody
  // holds, so it neither opens the account nor tells a reader that the email has one.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-053: an old account address naming an email, raw or percent-encoded, answers exactly as an address nobody holds, while the id address opens the account',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin, and one end-user account
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the account at its id address
      await page.goto(await accountAddress(page, ENDUSER.email))

      // THEN: the account opens — the control for what follows
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(ENDUSER.name)

      // WHEN: an address nobody holds is opened
      const unknown = await page.goto('/_admin/users/no-such-account')
      const unknownStatus = unknown?.status()

      // THEN: it shows no account
      await expect(page.getByRole('main')).not.toContainText(ENDUSER.name)

      // WHEN: the address is the account's email, raw and percent-encoded
      for (const segment of [ENDUSER.email, encodeURIComponent(ENDUSER.email)]) {
        const former = await page.goto(`/_admin/users/${segment}`)

        // THEN: it answers as the unknown address does, and shows nothing of
        // the account the email belongs to
        expect(former?.status(), segment).toBe(unknownStatus)
        await expect(page.getByRole('main'), segment).not.toContainText(ENDUSER.name)
        await expect(accountFact(page, 'Email'), segment).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-036: the account offers the administrator gestures as labelled buttons, and the ban pair swaps with the state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on a colleague's account page
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))

      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      const account = accountActions(page)

      // THEN: every write the console may make on an account is a labelled
      // button, in this order. The group is gated on `administer-accounts`,
      // because each endpoint behind it 404s an admin-TIER operator who is not
      // admin-EQUIVALENT (`-064`, in `data-users-account.spec.ts`).
      await expect(account.getByRole('button')).toHaveText([...ACCOUNT_GESTURES])

      // AND: the three writes that cut access are set apart, in a card of
      // their own below the everyday ones
      await expect(accountDanger(page).getByRole('button')).toHaveText([...DANGER_GESTURES])

      // AND: only the half of the ban pair that changes something is offered.
      await expect(account.getByRole('button', { name: 'Lift ban', exact: true })).toHaveCount(0)

      // WHEN: the account is banned — confirmed first, since it loses access
      // immediately and will discover that rather than be told
      const ban = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/auth/admin/ban-user' &&
          res.request().method() === 'POST'
      )
      await accountDanger(page).getByRole('button', { name: 'Ban', exact: true }).click()
      await page
        .getByRole('alertdialog', { name: `Ban ${ENDUSER.name}?` })
        .getByRole('button', { name: 'Ban', exact: true })
        .click()
      expect((await ban).status()).toBe(200)

      // THEN: the pair has swapped, and the status the operator reads agrees with
      // it. Asserting only the buttons would pass on a page whose Status fact
      // still said the account could sign in.
      await expect(accountHeader(page)).toContainText(/banned/i)
      await expect(accountHeader(page)).not.toContainText(/active/i)
      await expect(account.getByRole('button', { name: 'Lift ban', exact: true })).toBeVisible()
      await expect(
        accountDanger(page).getByRole('button', { name: 'Ban', exact: true })
      ).toHaveCount(0)

      // AND: lifting it does NOT confirm — confirmation is reserved for the
      // direction that removes access, the same asymmetry the Links deep-dive
      // draws between Disable and Enable.
      const unban = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/auth/admin/unban-user' &&
          res.request().method() === 'POST'
      )
      await account.getByRole('button', { name: 'Lift ban', exact: true }).click()
      expect((await unban).status()).toBe(200)
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(accountHeader(page)).toContainText(/active/i)
      await expect(accountHeader(page)).not.toContainText(/banned/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-037: ending every session asks first, and signs the account out everywhere',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on a colleague's account page
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))

      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(accountActions(page)).toHaveCount(1)

      // WHEN: the gesture is pressed, it ASKS. Nothing about the account changes,
      // but the person is signed out on every device at once and will find out by
      // being logged out rather than by being told.
      await accountDanger(page)
        .getByRole('button', { name: 'End all sessions', exact: true })
        .click()
      const confirm = page.getByRole('alertdialog', { name: 'End every session for this account?' })
      await expect(confirm).toBeVisible()

      // AND: the way out is offered in the console's own language. The confirm
      // gate's runtime defaults both buttons to French, so an unspelled
      // `cancelLabel` would put "Annuler" in an English console.
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeVisible()

      // WHEN: it is confirmed
      const revoke = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/auth/admin/revoke-user-sessions' &&
          res.request().method() === 'POST'
      )
      await confirm.getByRole('button', { name: 'End sessions' }).click()

      // THEN: the sessions are ended
      expect((await revoke).status()).toBe(200)

      // AND: the account still exists and still has its role — this gesture
      // removes access to the CURRENT sessions and nothing else, which is what
      // distinguishes it from Ban one button over.
      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(accountHeader(page)).toContainText(/active/i)
      await expect(
        accountDanger(page).getByRole('button', { name: 'Delete account' })
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-038: deleting the account asks first, and the directory no longer lists it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on a colleague's account page
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))

      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(accountActions(page)).toHaveCount(1)

      // WHEN: Delete account is pressed, it ASKS — this is the one gesture on the
      // page that no other button reverses.
      await accountDanger(page).getByRole('button', { name: 'Delete account', exact: true }).click()
      const confirm = page.getByRole('alertdialog', { name: `Delete ${ENDUSER.name}’s account?` })
      await expect(confirm).toBeVisible()
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeVisible()

      // WHEN: it is confirmed
      const removal = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/auth/admin/remove-user' &&
          res.request().method() === 'POST'
      )
      await confirm.getByRole('button', { name: 'Delete account' }).click()
      expect((await removal).status()).toBe(200)
      // The deletion navigates back to the directory itself: let that land, or
      // the navigation below is aborted by it.
      await page.waitForURL(/\/_admin\/users$/)

      // THEN: the directory no longer lists it. Read from the DIRECTORY rather
      // than from this page: the page it was deleted from is a filtered view of
      // that same list, so an emptied grid here is also what a failed read looks
      // like — the directory answers whether the account is actually gone.
      await page.goto('/_admin/users')
      await expect(accountTitle(page, ADMIN.email)).toBeVisible()
      await expect(accountTitle(page, ENDUSER.email)).toHaveCount(0)
    }
  )

  // `-039`: each chip reads the role's label — the words the directory and the invite
  // dialog use — and never its identifier.
  test(
    'ADMIN-DASHBOARD-DATA-USERS-039: the assignable roles are listed as an answer — one chip per role, by its label, captioned with their source — not offered as a control',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an app whose operator roles are CUSTOM, where the assignable set shares
      // no member with the built-ins. A built-in-only app would pass this test on a
      // table that hardcoded `admin`, and the operator is bootstrapped INTO that
      // vocabulary (`AUTH_ADMIN_ROLE`, the same lever `-014` uses) rather than being
      // left the literal `admin`: otherwise the one account on this page carries a role
      // the app does not declare, and the page would be read by an operator such an app
      // does not have.
      await startServerWithSchema(customRoleApp, {
        adminBootstrap: ADMIN,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountAddress(page, ENDUSER.email))

      // WHEN: the operator looks, on the account's page, for what it could be
      // assigned
      const roles = accountView(page, ENDUSER).getByRole('region', { name: 'Assignable roles' })
      await expect(roles).toBeVisible()

      // THEN: the app's own roles are printed, read from its configuration, as
      // a list — one item per role — rather than a one-column table with a
      // sortable header over a handful of words
      const items = roles.getByRole('listitem')
      await expect(items.filter({ hasText: /^Engineer$/ })).toHaveCount(1)
      await expect(items.filter({ hasText: /^Customer member$/ })).toHaveCount(1)
      await expect(roles).not.toContainText('customer-member')
      await expect(roles.getByRole('table')).toHaveCount(0)

      // AND: the list says where the set comes from, in one caption
      await expect(roles).toContainText('from your config file')

      // AND: nothing here writes. Roles are declared in `auth.roles[]` and the
      // console never writes configuration, so there is no affordance and none is
      // missing — the picker in the row above is where a role is CHOSEN, and this
      // is the answer to "what could it be?".
      await expect(roles.getByRole('button')).toHaveCount(0)
      await expect(roles.getByRole('combobox')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-040: the account page draws no "Not shown here" block and no tile reading zero for what it cannot show, and offers a Back to Users link beside the breadcrumb',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on a colleague's account page
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the account page
      await page.goto(await accountAddress(page, ENDUSER.email))

      // THEN — THE POSITIVE CONTROL: the page drew the account and the
      // sections it does carry, so the absences below are the page declining
      const view = accountView(page, ENDUSER)
      await expect(accountFact(page, 'Email')).toContainText(ENDUSER.email)
      await expect(view.getByRole('region', { name: 'Assignable roles' })).toBeVisible()

      // AND: the page names no gap: a "Not shown here" block would be the console
      // narrating its own limits to an operator who came to read an account. The page
      // shows what it can read and stops. Nor does a tile stand in for it: a `0 open
      // sessions` would be a wrong answer where an absent one is the truth.
      await expect(page.getByRole('region', { name: 'Not shown here' })).toHaveCount(0)
      for (const heading of ['Open sessions', 'Last active']) {
        await expect(page.getByRole('heading', { name: heading })).toHaveCount(0)
      }
      await expect(page.getByText(/open sessions/i)).toHaveCount(0)

      // AND: a « Back to Users » link leads back to the list, as the breadcrumb's
      // Users crumb does. The breadcrumb keeps only the current page on a phone,
      // so the page carries its own way back (DEC-1300 criterion 6)
      await expect(
        page.getByRole('main').getByRole('link', { name: 'Back to Users', exact: true })
      ).toHaveAttribute('href', '/_admin/users')
      await expect(
        page
          .getByRole('navigation', { name: 'Breadcrumb' })
          .getByRole('link', { name: 'Users', exact: true })
      ).toHaveAttribute('href', '/_admin/users')
    }
  )
})

/**
 * The account directory's DESTRUCTIVE row action wears the danger weight.
 *
 * `src/admin/config/pages/data/users.ts` declares `variant: 'destructive'` on Ban, and the
 * renderer passes the action's variant through (`APP-PAGES-DATATABLE-078` owns that in the
 * platform tree).
 *
 * The row's actions are the items of one `…` menu, and Ban is that menu's DESTRUCTIVE item
 * (`data-variant="destructive"`), last, in the destructive ink, on no fill, while Change role
 * beside it keeps the popover ink: the console reddens the ONE action that asked rather than the
 * whole menu.
 *
 * Only Ban is asserted: Delete lives on the account page rather than in the grid's action
 * column, so there is no row action here to carry a variant.
 */
test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: the destructive row action reads as destructive', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-042: Ban wears the danger weight while the reversible gestures beside it do not',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on the directory, with one un-banned colleague in it
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      const row = accountItem(page, ENDUSER.email)

      // WHEN: the operator opens the row's action menu, where the one gesture
      // that removes access sits beside the reversible ones
      const ban = await openRowAction(row, 'Ban')

      // THEN: it is the menu's DESTRUCTIVE item — shadcn's data-table draws it
      // last, in the destructive ink, rather than as a red-filled button: a menu
      // item carries no fill, so the danger is the ink.
      await expect(ban).toHaveAttribute('data-variant', 'destructive')
      await expectTokenBound(ban, 'color', DESTRUCTIVE_TOKENS)

      // AND: the reversible gesture beside it is NOT reddened. This is the half
      // that fails if the console dresses the whole menu instead of the one
      // action that asked — the failure mode the recipe's own refusal names, a
      // column of red gestures that makes the question look answered.
      await expectTokenNotBound(
        page.getByRole('menu').getByRole('menuitem', { name: 'Change role', exact: true }),
        'color',
        DESTRUCTIVE_TOKENS
      )
    }
  )
})

// ============================================================================
// GROUP MEMBERSHIP — `auth.groups` are a hat an account wears on top of its one
// role. One admin-equivalent write sets an account's whole membership; one read lists
// the groups the app declares; the directory row carries what the account holds. The
// console's "Change groups" control is config over those three
// (`src/admin/config/pages/data/users.ts`).
// ============================================================================

/** The account-directory app with two declared groups and API keys on. */
const groupsApp = {
  name: 'admin-dashboard-data-users-groups-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    groups: [
      { name: 'facilitation', description: 'Runs the workshops' },
      { name: 'coaching', description: 'Follows each participant' },
    ],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** The groups an account holds, read from the native team store — the truth the route must move. */
async function nativeGroupsOf(request: APIRequestContext, userId: string): Promise<string[]> {
  const { teams } = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
    teams: Array<{ id: string; name: string }>
  }
  const held: string[] = []
  for (const team of teams) {
    const res = await request.get(`/api/auth/organization/list-team-members?teamId=${team.id}`)
    const { members } = (await res.json()) as { members: Array<{ userId: string }> }
    if (members.some((member) => member.userId === userId)) held.push(team.name)
  }
  return held.sort()
}

test.describe('US-ADMIN-DASHBOARD-AUTH-ENDUSERS: an administrator sets an account’s groups', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-043: PUT /api/admin/users/:userId/groups sets the membership to exactly the listed groups, reports what it added and removed, and records it on the audit trail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin and a participant in no group
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin puts the participant in both groups
      const joined = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['facilitation', 'coaching'] },
      })

      // THEN: 200, with the membership after the write and the diff, sorted
      expect(joined.status()).toBe(200)
      expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(await joined.json())).toEqual({
        userId: user.id,
        groups: ['coaching', 'facilitation'],
        added: ['coaching', 'facilitation'],
        removed: [],
      })
      // AND: the team store agrees — the answer is not a reflection of the request
      expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching', 'facilitation'])

      // WHEN: the admin narrows it to coaching alone
      const narrowed = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['coaching'] },
      })

      // THEN: facilitation is withdrawn and coaching kept
      expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(await narrowed.json())).toEqual({
        userId: user.id,
        groups: ['coaching'],
        added: [],
        removed: ['facilitation'],
      })
      expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching'])

      // WHEN: the same set is sent again
      const unchanged = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['coaching'] },
      })
      expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(await unchanged.json())).toEqual({
        userId: user.id,
        groups: ['coaching'],
        added: [],
        removed: [],
      })

      // THEN: two entries on the trail — one per write that changed something —
      // each naming the admin as the actor and the account as the resource; the
      // no-op recorded nothing
      const read = await page.request.get('/api/admin/audit-log?action=user.groups.changed')
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(2)
      for (const entry of entries) {
        expect(entry).toMatchObject({
          action: 'user.groups.changed',
          actor: { type: 'user' },
          resource: { type: 'user', id: user.id },
          result: 'success',
        })
      }
      expect(entries.map((entry) => entry.metadata)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ added: ['coaching', 'facilitation'], removed: [] }),
          expect.objectContaining({ added: [], removed: ['facilitation'] }),
        ])
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-044: anyone but an administrator — a member, even on their own account, a viewer, a console viewer, a non-admin’s API key, a caller signed out — receives the same 404 as an unknown account and moves no membership',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signUp,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: a participant in no group, and the route's subject id known to all
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      const attempt = () =>
        page.request.put(`/api/admin/users/${user.id}/groups`, {
          data: { groups: ['facilitation'] },
        })

      // WHEN: a member — who could otherwise put themself in a group — tries it
      const member = await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
      })
      // THEN: 404
      expect((await attempt()).status()).toBe(404)

      // WHEN: the member names their OWN account — the self-service shape of the
      // same escalation
      const onSelf = await page.request.put(`/api/admin/users/${member.user.id}/groups`, {
        data: { groups: ['facilitation'] },
      })
      // THEN: 404 as well — being the subject grants nothing
      expect(onSelf.status()).toBe(404)
      const refusedBody = await onSelf.json()

      // AND: the member's refusal for an account that EXISTS reads byte for byte
      // like its refusal for one that does not — the route is no oracle on who
      // has an account
      const onNobody = await page.request.put('/api/admin/users/no-such-account/groups', {
        data: { groups: ['facilitation'] },
      })
      expect(onNobody.status()).toBe(404)
      expect(await onNobody.json()).toEqual(refusedBody)

      // WHEN: the member mints an API key and a script calls with it alone
      const memberKey = await createApiKey({ name: 'member-script' })
      await signOut()
      // AND (positive control): the key does authenticate — as the member — so
      // the 404 below is about the caller's tier, not an unread credential
      const keySession = await page.request.get('/api/auth/get-session', {
        headers: { 'x-api-key': memberKey.key },
      })
      expect((await keySession.json())?.user?.id).toBe(member.user.id)
      const byMemberKey = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        headers: { 'x-api-key': memberKey.key },
        data: { groups: ['facilitation'] },
      })
      // THEN: 404
      expect(byMemberKey.status()).toBe(404)

      // WHEN / THEN: a viewer
      await createAuthenticatedViewer({ email: 'viewer@example.com', password: 'ViewerPass123!' })
      expect((await attempt()).status()).toBe(404)

      // WHEN: a console viewer — an operator who may READ the directory but is
      // not admin-equivalent — tries it
      const operator = { email: 'operator@example.com', password: 'OperatorPass123!' }
      await signUp({ ...operator, name: 'Operator' })
      const authUser =
        (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
          ? 'auth_user'
          : 'auth."user"'
      await executeQuery(
        `UPDATE ${authUser} SET role = 'admin-viewer' WHERE email = '${operator.email}'`
      )
      await signIn(operator)
      // AND (positive control): the console tier reads the directory, so the
      // refusal below is the write gate and not a session the console ignores
      expect((await page.request.get('/api/admin/users')).status()).toBe(200)
      // THEN: the write is still 404
      expect((await attempt()).status()).toBe(404)

      // WHEN / THEN: nobody signed in — 404, never 401: the route does not admit it exists
      await signOut()
      expect((await attempt()).status()).toBe(404)

      // AND: none of the callers moved anything, on the participant or the member
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await nativeGroupsOf(page.request, user.id)).toEqual([])
      expect(await nativeGroupsOf(page.request, member.user.id)).toEqual([])

      // AND (positive control): the admin's identical request is accepted, so the
      // refusals above are about the caller and not about the request
      expect((await attempt()).status()).toBe(200)

      // AND: an account id that names nobody is a 404 for the admin too
      const ghost = await page.request.put('/api/admin/users/no-such-account/groups', {
        data: { groups: ['facilitation'] },
      })
      expect(ghost.status()).toBe(404)

      // AND: the admin's unknown-account 404 and the non-admin's refusal carry the
      // same code and only a generic message — neither body names the account it
      // was asked about
      const ghostBody = await ghost.json()
      expect(ghostBody).toMatchObject({ success: false, code: refusedBody.code })
      expect(refusedBody.code).toBe('NOT_FOUND')
      expect(JSON.stringify(refusedBody)).not.toContain(member.user.id)
      expect(JSON.stringify(ghostBody)).not.toContain('no-such-account')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-045: a group the config does not declare refuses the whole request with 400, and nothing changes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a participant already in coaching
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const seeded = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['coaching'] },
      })
      expect(seeded.status()).toBe(200)

      // WHEN: a request mixes a declared group with one the app never declared
      const mixed = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['facilitation', 'board-of-directors'] },
      })

      // THEN: 400, naming the group it does not know
      expect(mixed.status()).toBe(400)
      expect(await mixed.text()).toContain('board-of-directors')

      // AND: the request is all or nothing — coaching was not withdrawn and
      // facilitation was not granted on the way to the refusal
      expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching'])

      // AND: a body that is not a list of names is refused the same way
      const malformed = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: 'facilitation' },
      })
      expect(malformed.status()).toBe(400)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-046: an administrator API key sets an account’s groups without naming an organization',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, createApiKey }) => {
      // GIVEN: an admin's API key, and a participant in no group
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminKey = await createApiKey({ name: 'membership-sync' })

      // AND: the browser context now belongs to the participant, so a cookie
      // cannot be what authorises the call — a member's session would get 404
      await signIn({ email: ENDUSER.email, password: ENDUSER.password })

      // WHEN: a script calls the route with the key alone — the body names the
      // groups and nothing else: no `organizationId`, which the native team route
      // demands of a key and which an operator has no way to know
      const res = await page.request.put(`/api/admin/users/${user.id}/groups`, {
        headers: { 'x-api-key': adminKey.key },
        data: { groups: ['facilitation'] },
      })

      // THEN: 200 and the membership moved
      expect(res.status()).toBe(200)
      expect(decodeOrThrow(adminUserGroupsUpdateResponseSchema)(await res.json()).groups).toEqual([
        'facilitation',
      ])
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await nativeGroupsOf(page.request, user.id)).toEqual(['facilitation'])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-047: GET /api/admin/groups lists the declared groups, and each directory row carries the groups its account holds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a participant in facilitation, and the admin in no group
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['facilitation'] },
      })

      // WHEN: the admin reads the declared groups
      const declared = await page.request.get('/api/admin/groups')

      // THEN: both groups, sorted, with the description the config gives them —
      // and nothing about who belongs, which this read never says
      expect(declared.status()).toBe(200)
      expect(decodeOrThrow(adminGroupsResponseSchema)(await declared.json())).toMatchObject({
        groups: [
          { name: 'coaching', description: 'Follows each participant' },
          { name: 'facilitation', description: 'Runs the workshops' },
        ],
        total: 2,
      })

      // WHEN: the admin reads the directory
      const directory = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await (await page.request.get('/api/admin/users')).json()
      )

      // THEN: each row says what its account holds — the participant one group,
      // the admin none (an empty list, never a missing key)
      const groupsByEmail = Object.fromEntries(
        directory.users.map((account) => [account.email, account.groups])
      )
      expect(groupsByEmail[ENDUSER.email]).toEqual(['facilitation'])
      expect(groupsByEmail[ADMIN.email]).toEqual([])

      // AND: the declared-groups read is hidden from a signed-out caller like
      // every admin read
      await page.context().clearCookies()
      expect((await page.request.get('/api/admin/groups')).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-048: the directory’s Change groups control lists the declared groups preset to the account’s membership, and saving it moves the membership',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on the directory, and a participant already in coaching
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      const { user } = await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.put(`/api/admin/users/${user.id}/groups`, {
        data: { groups: ['coaching'] },
      })

      // AND: the groups, past an item's three lines, are read on the person's
      // page — the participant's names coaching, the admin's names no group
      await page.goto(await accountAddress(page, ENDUSER.email))
      const groupsFact = accountFact(page, 'Groups')
      await expect(groupsFact).toContainText(/coaching/i)
      await expect(groupsFact).not.toContainText(/facilitation/i)
      await page.goto(await accountAddress(page, ADMIN.email))
      await expect(accountFact(page, 'Groups')).toHaveCount(1)
      await expect(accountFact(page, 'Groups')).not.toContainText(/coaching|facilitation/i)

      await page.goto('/_admin/users')
      const row = accountItem(page, ENDUSER.email)
      await expect(row).toBeVisible()

      // WHEN: the admin opens Change groups from the item's Actions — beside
      // Change role, the other answer to "what may this person do"
      expect(await rowActionNames(row)).toContain('Change role')
      await clickRowAction(row, 'Change groups')

      // THEN: a submenu of exactly the declared groups as checkbox items,
      // preset to the membership
      const groups = page.getByRole('menu', { name: 'Groups' })
      await expect(groups).toBeVisible()
      await expect(groups.getByRole('menuitemcheckbox')).toHaveText([
        /^coaching$/i,
        /^facilitation$/i,
      ])
      await expect(groups.getByRole('menuitemcheckbox', { checked: true })).toHaveText([
        /^coaching$/i,
      ])

      // WHEN: facilitation is ticked and the edit saved
      await groups.getByRole('menuitemcheckbox', { name: 'facilitation' }).click()
      const write = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === `/api/admin/users/${user.id}/groups` &&
          res.request().method() === 'PUT'
      )
      await groups.getByRole('menuitem', { name: 'Save', exact: true }).click()
      expect((await write).status()).toBe(200)

      // THEN: the operator is told, and the membership really moved
      await expect(page.getByText('Groups updated')).toBeVisible()
      expect(await nativeGroupsOf(page.request, user.id)).toEqual(['coaching', 'facilitation'])

      // AND: the item re-read its row — its Change groups now presets both
      await clickRowAction(row, 'Change groups')
      await expect(
        page.getByRole('menu', { name: 'Groups' }).getByRole('menuitemcheckbox', { checked: true })
      ).toHaveText([/^coaching$/i, /^facilitation$/i])
      await page.keyboard.press('Escape')

      // AND: the person's page names both groups
      await page.goto(await accountAddress(page, ENDUSER.email))
      await expect(accountFact(page, 'Groups')).toContainText(/coaching/i)
      await expect(accountFact(page, 'Groups')).toContainText(/facilitation/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-055: the Groups column is not a sort control — clicking its header asks for no sort, while Email still sorts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an admin on the directory of an app declaring two groups. An
      // account holds a SET of groups, so there is no one value per row to
      // order the directory by, and the directory read refuses `sort=groups`.
      await startServerWithSchema(groupsApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const sortedReads: string[] = []
      page.on('request', (req) => {
        const url = new URL(req.url())
        if (url.pathname === '/api/admin/users' && url.searchParams.has('sort')) {
          sortedReads.push(url.searchParams.get('sort') ?? '')
        }
      })
      await page.goto('/_admin/users')
      const table = usersList(page)
      await expect(accountItem(table, ENDUSER.email)).toBeVisible()

      // THEN: the directory is a table from the `sm` breakpoint up, and its
      // Groups header is a plain heading — no sort button, and no `aria-sort`
      // telling assistive technology it could be ordered
      const groupsHeader = table.getByRole('columnheader', { name: 'Groups', exact: true })
      await expect(groupsHeader).toBeVisible()
      await expect(groupsHeader.getByRole('button')).toHaveCount(0)
      await expect(groupsHeader).not.toHaveAttribute('aria-sort')

      // AND (control): a column the directory can order by is a sort control
      const emailHeader = table.getByRole('columnheader', { name: 'Email', exact: true })
      await expect(emailHeader).toHaveAttribute('aria-sort', 'none')
      await expect(emailHeader.getByRole('button', { name: 'Email' })).toBeVisible()

      // WHEN: the admin clicks the Groups header
      await groupsHeader.click()

      // THEN: nothing claims a sort, and no sorted read is asked for
      await expect(groupsHeader).not.toHaveAttribute('aria-sort')
      await expect(page.getByText('Couldn’t sort by Groups.', { exact: true })).toHaveCount(0)

      // WHEN: the admin then sorts by Email
      const emailSorted = page.waitForRequest((req) => {
        const url = new URL(req.url())
        return url.pathname === '/api/admin/users' && url.searchParams.has('sort')
      })
      await emailHeader.getByRole('button', { name: 'Email' }).click()
      await emailSorted

      // THEN: Email sorts, and the only sorted read the page ever asked for is
      // the Email one — the Groups click sent none
      await expect(emailHeader).toHaveAttribute('aria-sort', 'ascending')
      expect(sortedReads).toEqual(['email:asc'])
    }
  )
})
