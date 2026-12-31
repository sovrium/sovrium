/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Access views** — who may see which
 * scoped records, read from the account (its page, `/_admin/users/:email`) and
 * from the record (its drawer's Access tab,
 * `/_admin/records/:table?record=:id&tab=access`)
 * (US-ADMIN-DASHBOARD-DATA-USERS-ACCESS).
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/data-users-access.md
 * Split out of: US-ADMIN-DASHBOARD-AUTH-ENDUSERS
 * (`docs/user-stories/as-business-admin/admin/dashboard/auth-endusers.md`,
 * `specs/admin/dashboard/data-users.spec.ts`), which owns the directory and the
 * one-account page these views extend.
 *
 * An app that declares `auth.scopeTables` decides some reads by GRANTS: one
 * account, some records of one scope table, one role. Grants are created,
 * changed and revoked through the API, the seed and automations — never here.
 * The console is READ-ONLY on them (ADR-022), and that is the whole contract
 * these specs hold: it SHOWS the grants, from both ends, and offers no gesture
 * that would change one.
 *
 *   - from the account: the account's page (`/users/:id`) carries an
 *     "Access" section listing the account's grants, read through
 *     `GET /api/tables/user_access/records?user_id=` — the page is addressed
 *     by the account's opaque id, and the listing narrows by it, so no email
 *     ever has to travel through the URL;
 *   - from the record: the record drawer of `/records/:table` carries an
 *     Access tab (`?record=:id&tab=access`) whose "Who has access" section
 *     lists the accounts granted that record (`?table_slug=&record_id=`).
 *
 * Both read the listing's readable fields — `user_email`, `user_name`,
 * `record_labels` — so the operator reads names, never raw ids.
 */

import { openRecordItem } from '@/specs/admin/_items'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * A client portal: `projects` is a scope table, so its reads are decided by
 * grants, and `client` is the role a grant gives over the projects it names.
 */
const accessApp = {
  name: 'admin-dashboard-access-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'client' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
      ],
    },
  ],
}

/**
 * The access portal with one more table, `suppliers`, that `auth.scopeTables`
 * does not list: its records are read by role like any other, and nobody is
 * granted one.
 */
const accessAppWithPlainTable = {
  ...accessApp,
  tables: [
    ...accessApp.tables,
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'city', type: 'single-line-text' as const },
      ],
    },
  ],
}

const CLIENT_NADIA = {
  email: 'nadia.client@quaysidegroup.example',
  password: 'NadiaClient123!',
  name: 'Nadia Benali',
}
const CLIENT_TOMAS = {
  email: 'tomas.client@quaysidegroup.example',
  password: 'TomasClient123!',
  name: 'Tomas Ferreira',
}

/** Create one project as the signed-in admin and return its generated id. */
async function createAccessProject(request: APIRequestContext, name: string): Promise<string> {
  const created = await request.post('/api/tables/projects/records', {
    data: { fields: { name, stage: 'Survey' } },
  })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: string }).id
}

/** Mint one grant as the signed-in admin — the API being the way grants are made. */
async function grantAccess(
  request: APIRequestContext,
  userId: string,
  recordIds: readonly string[]
): Promise<void> {
  const minted = await request.post('/api/tables/user_access/records', {
    data: {
      fields: { user_id: userId, table_slug: 'projects', record_ids: recordIds, role: 'client' },
    },
  })
  expect(minted.status()).toBe(201)
}

/**
 * The portal every spec below starts from: Nadia granted the harbour refit and
 * the lighting project, Tomas granted the lighting project only, a dry-dock
 * survey nobody holds, and the admin signed back in.
 */
async function bootAccessPortal(
  fixtures: Readonly<{
    startServerWithSchema: (
      app: typeof accessApp,
      options: { adminBootstrap: typeof ADMIN }
    ) => Promise<unknown>
    page: Page
    signIn: (data: { email: string; password: string }) => Promise<unknown>
    signUp: (data: typeof CLIENT_NADIA) => Promise<{ user: { id: string } }>
  }>
): Promise<{ refit: string; lighting: string; survey: string }> {
  const { startServerWithSchema, page, signIn, signUp } = fixtures
  await startServerWithSchema(accessApp, { adminBootstrap: ADMIN })
  const { user: nadia } = await signUp(CLIENT_NADIA)
  const { user: tomas } = await signUp(CLIENT_TOMAS)
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  const refit = await createAccessProject(page.request, 'Harbour refit')
  const lighting = await createAccessProject(page.request, 'Quayside lighting')
  const survey = await createAccessProject(page.request, 'Dry dock survey')
  await grantAccess(page.request, nadia.id, [refit, lighting])
  await grantAccess(page.request, tomas.id, [lighting])
  return { refit, lighting, survey }
}

/**
 * One account's page, at `/users/:id`; its main landmark is the surface.
 */
const accountView = (page: Page) => page.getByRole('main')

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

/** One account's address, by its id. */
const accountPath = async (page: Page, email: string): Promise<string> =>
  `/_admin/users/${await accountIdOf(page, email)}`

/** The address of one record's drawer, opened on its Access tab. */
const recordAccessPath = (record: string): string =>
  `/_admin/records/projects?record=${record}&tab=access`

/**
 * The address a drawer turned to its Access tab writes: the record and the tab
 * under the console's mount, followed by whatever else the drawer names
 * (every record drawer also writes its own `drawer=` id).
 */
const recordAccessAddress = (record: string): RegExp =>
  new RegExp(`/_admin/records/projects\\?record=${record}&tab=access(&|$)`)

/** An operator on the console's read-only tier: they read every console page and make no write. */
const READER = {
  email: 'morgan.reader@quaysidegroup.example',
  password: 'MorganReader123!',
  name: 'Morgan Reed',
}

/**
 * Put a signed-up account on the console's read-only tier, in whichever dialect
 * the run uses: Postgres keeps the auth tables in the `auth` schema, SQLite
 * flattens them into one file with an `auth_` prefix.
 */
const promoteToConsoleReaderSql = (email: string): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `UPDATE auth_user SET role = 'admin-viewer' WHERE email = '${email}'`
    : `UPDATE auth."user" SET role = 'admin-viewer' WHERE email = '${email}'`

/** Collect every request the page makes to the grants listing. */
const grantsReads = (page: Page): string[] => {
  const reads: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/tables/user_access/records') reads.push(req.url())
  })
  return reads
}

/** The Access section's grid columns, in order. */
const GRANT_COLUMNS = ['Table', 'Records', 'Role', 'Granted'] as const

/**
 * Nothing in the Access section changes a grant.
 *
 * A reader may sort any grid whose rows compare, this read-only ledger
 * included, so each column header holds a sort button named exactly its column
 * label (its `↕` glyph is `aria-hidden`). Sorting reorders the reader's view;
 * it writes nothing. So the section's buttons must be EXACTLY those four
 * header sort controls: a fifth button, whatever its name, fails the count,
 * and a button outside a header fails the header-scoped count beside it. No
 * form field, and no control or link whose name is a write verb, may appear.
 */
const expectNoGrantControl = async (access: Locator): Promise<void> => {
  const headerSorts = access.getByRole('columnheader').getByRole('button')
  await expect(headerSorts).toHaveCount(GRANT_COLUMNS.length)
  await expect(access.getByRole('button')).toHaveCount(GRANT_COLUMNS.length)
  for (const [index, name] of GRANT_COLUMNS.entries()) {
    await expect(headerSorts.nth(index)).toHaveAccessibleName(name, { ignoreCase: false })
    await expect(headerSorts.nth(index)).toHaveAttribute('data-sort-control', 'true')
  }
  for (const role of [
    'textbox',
    'combobox',
    'checkbox',
    'radio',
    'switch',
    'spinbutton',
  ] as const) {
    await expect(access.getByRole(role)).toHaveCount(0)
  }
  await expect(access.locator('form')).toHaveCount(0)
  // Word-bounded, so the `Granted` column's own sort button is not a write verb
  const writeVerb = /\b(grant|revoke|remove|edit|delete|save|add|change)\b/i
  await expect(access.getByRole('button', { name: writeVerb })).toHaveCount(0)
  await expect(access.getByRole('link', { name: writeVerb })).toHaveCount(0)
}

test.describe('US-ADMIN-DASHBOARD-DATA-USERS-ACCESS: Access — who may see which scoped records', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-049: the account page lists the account’s grants — table, records by name, role and date — offers no way to change one, and leads to Access › Reach',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: Nadia holds one grant over the harbour refit and the lighting
      // project; Tomas holds a grant over the lighting project
      await bootAccessPortal({ startServerWithSchema, page, signIn, signUp })

      // WHEN: the admin opens Nadia's account page
      const nadiaId = await accountIdOf(page, CLIENT_NADIA.email)
      const read = page.waitForRequest(
        (req) =>
          new URL(req.url()).pathname === '/api/tables/user_access/records' &&
          new URL(req.url()).searchParams.get('user_id') === nadiaId
      )
      await page.goto(`/_admin/users/${nadiaId}`)

      // THEN: the page opens on her account, and its Access section reads her
      // grants by her account id — the only thing the page knows about her
      await read
      const access = accountView(page).getByRole('region', { name: 'Access' })
      await expect(access).toBeVisible()
      for (const heading of ['Table', 'Records', 'Role', 'Granted']) {
        await expect(access.getByRole('columnheader', { name: heading })).toBeVisible()
      }

      // AND: her one grant is a row naming the table, both projects by NAME —
      // never by their generated ids — and the role it gives
      const grant = access.getByRole('row').filter({ hasText: 'Harbour refit' })
      await expect(grant).toHaveCount(1)
      await expect(grant).toContainText('projects')
      await expect(grant).toContainText('Quayside lighting')
      await expect(grant).toContainText('client')
      await expect(grant).not.toContainText(/[0-9a-f]{32}/)

      // AND: Tomas's grant is not hers, so it is not here
      await expect(access.getByRole('row')).toHaveCount(2)

      // AND: nothing here changes a grant. Grants are made and revoked through
      // the API, the seed and automations; the section says so instead of
      // offering a control the console must not have. Its only buttons are
      // the four column headers' sort controls, which reorder the view and
      // write nothing
      await expectNoGrantControl(access)
      await expect(access).toContainText(/API.*seed.*automations/)

      // AND: the one link the section carries leads to Access › Reach,
      // where every path to a table — roles, teams and grants — is drawn
      // together. It reads; it changes nothing.
      const reach = access.getByRole('link', { name: 'Access › Reach' })
      await expect(reach).toHaveCount(1)
      await expect(reach).toHaveAttribute('href', '/_admin/organisation?tab=reach')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-050: an account holding no grant reads “No access granted yet”, and the page is readable by an admin only',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, createAuthenticatedMember }) => {
      // GIVEN: the portal, and the admin's own account, which holds no grant
      await bootAccessPortal({ startServerWithSchema, page, signIn, signUp })

      // WHEN: the admin opens their own account page
      await page.goto(await accountPath(page, ADMIN.email))

      // THEN: the Access section says plainly that there is nothing to show,
      // rather than drawing an empty grid an operator has to interpret
      const access = accountView(page).getByRole('region', { name: 'Access' })
      await expect(access).toBeVisible()
      await expect(access).toContainText('No access granted yet')
      await expect(access).not.toContainText('Harbour refit')

      // AND: an account that is not an administrator reaches neither the page
      // nor the listing it reads — the same 404 as an address nobody holds
      const nadiaPath = await accountPath(page, CLIENT_NADIA.email)
      await createAuthenticatedMember({
        email: 'member@quaysidegroup.example',
        password: 'MemberPass123!',
      })
      const asMember = await page.goto(nadiaPath)
      expect(asMember?.status()).toBe(404)
      const listing = await page.request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent(CLIENT_NADIA.email)}`
      )
      expect(listing.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-051: a scoped record’s drawer has an Access tab listing the accounts granted that record by name, address and role, and its address opens the drawer on that tab',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, createAuthenticatedMember }) => {
      // GIVEN: the harbour refit is granted to Nadia only; the lighting project
      // to Nadia and Tomas; the dry-dock survey to nobody
      const { refit, survey } = await bootAccessPortal({
        startServerWithSchema,
        page,
        signIn,
        signUp,
      })

      // WHEN: the admin opens the harbour refit from the projects grid and
      // turns to its Access tab
      await page.goto('/_admin/records/projects')
      await openRecordItem(page, 'Harbour refit')
      const drawer = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      await expect(drawer).toBeVisible()
      await drawer.getByRole('tab', { name: 'Access' }).click()

      // THEN: the tab is selected, and the address now names the record and the
      // tab, under the console's mount — so it can be bookmarked and shared
      await expect(drawer.getByRole('tab', { name: 'Access' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page).toHaveURL(recordAccessAddress(refit))
      const holders = drawer.getByRole('region', { name: 'Who has access' })
      await expect(holders).toBeVisible()

      // AND: it lists Nadia, by name and by address, with the role her grant
      // gives — and not Tomas, whose grant names the lighting project only
      const nadia = holders.getByRole('row').filter({ hasText: CLIENT_NADIA.email })
      await expect(nadia).toHaveCount(1)
      await expect(nadia).toContainText(CLIENT_NADIA.name)
      await expect(nadia).toContainText('client')
      await expect(holders).not.toContainText(CLIENT_TOMAS.email)

      // AND: like the account's section, it reads and never writes
      await expect(holders.getByRole('button')).toHaveCount(0)
      await expect(holders).toContainText(/API.*seed.*automations/)

      // AND: opening a record's address with `tab=access` lands on the drawer
      // already on its Access tab — and a record nobody holds says so
      await page.goto(recordAccessPath(survey))
      const surveyDrawer = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      await expect(surveyDrawer.getByRole('tab', { name: 'Access' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(surveyDrawer.getByRole('region', { name: 'Who has access' })).toContainText(
        'Nobody has been granted access to this record'
      )

      // AND: a non-administrator receives 404 at the same address
      await createAuthenticatedMember({
        email: 'member@quaysidegroup.example',
        password: 'MemberPass123!',
      })
      const asMember = await page.goto(recordAccessPath(refit))
      expect(asMember?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-052: the Access tab is offered in the drawer of a scoped table’s record and is absent from the drawer of a table no grant can name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app scoping `projects` to the accounts granted them, and a
      // plain `suppliers` table it does not list in `auth.scopeTables`, each
      // holding one record
      await startServerWithSchema(accessAppWithPlainTable, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await createAccessProject(page.request, 'Harbour refit')
      const supplier = await page.request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Quayside Chandlery', city: 'Brest' } },
      })
      expect(supplier.status()).toBe(201)

      // WHEN: the admin opens the harbour refit from the projects grid
      await page.goto('/_admin/records/projects')
      await openRecordItem(page, 'Harbour refit')
      const projectDrawer = page
        .getByRole('dialog')
        .and(page.locator('[data-slot="sheet-content"]'))
      await expect(projectDrawer).toBeVisible()

      // THEN: the drawer of a scoped table's record offers the way to its grants
      await expect(projectDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(1)

      // WHEN: the admin opens the chandlery from the suppliers grid
      await page.goto('/_admin/records/suppliers')
      await openRecordItem(page, 'Quayside Chandlery')
      const supplierDrawer = page
        .getByRole('dialog')
        .and(page.locator('[data-slot="sheet-content"]'))

      // THEN: the same drawer opens on that record — the positive control that
      // the absence below is about the button, not about a drawer that never
      // opened or a record that never loaded
      await expect(supplierDrawer).toBeVisible()
      await expect(supplierDrawer.getByRole('textbox').first()).toHaveValue(
        /Quayside Chandlery|Brest/
      )

      // AND: no grant can name a supplier, so the drawer offers no Access tab
      // for grants it does not have
      await expect(supplierDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-056: a read-only console operator opening an account page sees the account without an Access section, and the page asks for no grants listing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the portal, where Nadia holds a grant over two projects, and an
      // operator on the console's read-only tier. The grants listing answers an
      // account administrator only, so for this operator the Access section
      // would be a read they cannot make.
      await bootAccessPortal({ startServerWithSchema, page, signIn, signUp })
      await signUp(READER)
      await executeQuery([promoteToConsoleReaderSql(READER.email)])
      await signIn({ email: READER.email, password: READER.password })
      const reads = grantsReads(page)

      // WHEN: the operator opens Nadia's account page
      const opened = await page.goto(await accountPath(page, CLIENT_NADIA.email))

      // THEN: the page opens on her account — the positive control without
      // which the absences below would be free
      expect(opened?.status()).toBe(200)
      await expect(accountView(page).getByText(CLIENT_NADIA.email).first()).toBeVisible()

      // AND: it draws no Access section, and nothing of her grants
      await expect(accountView(page).getByRole('region', { name: 'Access' })).toHaveCount(0)
      await expect(accountView(page)).not.toContainText('Harbour refit')

      // AND: once every island on the page has mounted, it never asked for the
      // grants listing
      await expect(accountView(page).locator('[data-island]:not([data-island-ready])')).toHaveCount(
        0
      )
      expect(reads).toEqual([])

      // WHEN: an administrator opens the same page
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(await accountPath(page, CLIENT_NADIA.email))

      // THEN: the Access section is still drawn for them, over the listing they read
      const access = accountView(page).getByRole('region', { name: 'Access' })
      await expect(access).toBeVisible()
      await expect(access.getByRole('row').filter({ hasText: 'Harbour refit' })).toHaveCount(1)
      expect(reads.length).toBeGreaterThan(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — ONE workflow over both access views.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-DATA-USERS-REGRESSION-7: an operator reads who may see which scoped records, from the account and from the record, and is offered no way to change a grant',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signUp,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      const portal =
        await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-7: an operator reads who may see which scoped records, from the account and from the record, and is offered no way to change a grant', async () => {
          await startServerWithSchema(accessApp, { freshDatabase: true, adminBootstrap: ADMIN })
          const { user: nadia } = await signUp(CLIENT_NADIA)
          const { user: tomas } = await signUp(CLIENT_TOMAS)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const refit = await createAccessProject(page.request, 'Harbour refit')
          const lighting = await createAccessProject(page.request, 'Quayside lighting')
          const survey = await createAccessProject(page.request, 'Dry dock survey')
          await grantAccess(page.request, nadia.id, [refit, lighting])
          await grantAccess(page.request, tomas.id, [lighting])
          return { refit, survey }
        })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-049: the account page lists its grants by table, record name and role, with no control that changes one', async () => {
        await page.goto(await accountPath(page, CLIENT_NADIA.email))
        const access = accountView(page).getByRole('region', { name: 'Access' })
        const grant = access.getByRole('row').filter({ hasText: 'Harbour refit' })
        await expect(grant).toContainText('Quayside lighting')
        await expect(grant).toContainText('client')
        await expectNoGrantControl(access)
        await expect(access).toContainText(/API.*seed.*automations/)
        await expect(access.getByRole('link', { name: 'Access › Reach' })).toHaveAttribute(
          'href',
          '/_admin/organisation?tab=reach'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-050: an account holding no grant reads the empty state', async () => {
        await page.goto(await accountPath(page, ADMIN.email))
        await expect(accountView(page).getByRole('region', { name: 'Access' })).toContainText(
          'No access granted yet'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-056: a read-only console operator sees the account without an Access section, and no grants listing is asked for', async () => {
        await signUp(READER)
        await executeQuery([promoteToConsoleReaderSql(READER.email)])
        await signIn({ email: READER.email, password: READER.password })
        const reads = grantsReads(page)
        await page.goto(await accountPath(page, CLIENT_NADIA.email))
        await expect(accountView(page).getByText(CLIENT_NADIA.email).first()).toBeVisible()
        await expect(accountView(page).getByRole('region', { name: 'Access' })).toHaveCount(0)
        await expect(
          accountView(page).locator('[data-island]:not([data-island-ready])')
        ).toHaveCount(0)
        expect(reads).toEqual([])
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-REGRESSION-9 + ADMIN-DASHBOARD-DATA-USERS-051: the record drawer’s Access tab lists who has access to that record', async () => {
        await page.goto('/_admin/records/projects')
        await openRecordItem(page, 'Harbour refit')
        const drawer = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
        await drawer.getByRole('tab', { name: 'Access' }).click()
        await expect(page).toHaveURL(recordAccessAddress(portal.refit))
        const holders = drawer.getByRole('region', { name: 'Who has access' })
        await expect(
          holders.getByRole('row').filter({ hasText: CLIENT_NADIA.email })
        ).toContainText(CLIENT_NADIA.name)
        await expect(holders).not.toContainText(CLIENT_TOMAS.email)
        await page.goto(recordAccessPath(portal.survey))
        await expect(
          page
            .getByRole('dialog')
            .and(page.locator('[data-slot="sheet-content"]'))
            .getByRole('region', { name: 'Who has access' })
        ).toContainText('Nobody has been granted access to this record')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-050 + ADMIN-DASHBOARD-DATA-USERS-051: a non-administrator reaches no account page and no record’s access address', async () => {
        const nadiaPath = await accountPath(page, CLIENT_NADIA.email)
        await createAuthenticatedMember({
          email: 'access-member@quaysidegroup.example',
          password: 'MemberPass123!',
        })
        expect((await page.goto(nadiaPath))?.status()).toBe(404)
        expect((await page.goto(recordAccessPath(portal.refit)))?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-052: the scoped record offers the Access tab, the plain record does not', async () => {
        await startServerWithSchema(accessAppWithPlainTable, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await createAccessProject(page.request, 'Harbour refit')
        const supplier = await page.request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Quayside Chandlery', city: 'Brest' } },
        })
        expect(supplier.status()).toBe(201)
        await page.goto('/_admin/records/projects')
        await openRecordItem(page, 'Harbour refit')
        const projectDrawer = page
          .getByRole('dialog')
          .and(page.locator('[data-slot="sheet-content"]'))
        await expect(projectDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(1)
        await page.goto('/_admin/records/suppliers')
        await openRecordItem(page, 'Quayside Chandlery')
        const supplierDrawer = page
          .getByRole('dialog')
          .and(page.locator('[data-slot="sheet-content"]'))
        await expect(supplierDrawer).toBeVisible()
        await expect(supplierDrawer.getByRole('textbox').first()).toHaveValue(
          /Quayside Chandlery|Brest/
        )
        await expect(supplierDrawer.getByRole('tab', { name: 'Access' })).toHaveCount(0)
      })
    }
  )
})
