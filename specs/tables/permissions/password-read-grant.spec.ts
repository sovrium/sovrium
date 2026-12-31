/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
// The suite's `test`, with `startReloadableServer` for the reload criteria (-014, -015)
import { test } from '@/specs/fixtures/config-reload'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for a table read granted to a page password (`readPassword`)
 *
 * Source story: docs/user-stories/as-developer/tables/permissions.md
 *   (US-TABLES-PERMISSIONS-007)
 * Schema: src/domain/models/app/tables/permissions.ts (`readPassword`)
 *
 * A rowing club's site with no sign-in: the members' directory is a table
 * whose `readPassword` names the variable the members page's `access.password`
 * names. A visitor who typed that password on the page reads the directory on
 * every read door, and only there; a visitor who did not is answered exactly
 * as for a table that does not exist. The regattas table, open to everyone,
 * is the control on every door.
 */

test.use({ serverMode: 'inprocess' })

const MEMBERS_PASSWORD = 'harbour-lantern-58'
const PRESS_PASSWORD = 'press-room-2026'
const clubEnv = { MEMBERS_PASSWORD, PRESS_KIT_PASSWORD: PRESS_PASSWORD }

const MEMBERS_SQL = [
  `INSERT INTO members (id, name, crew, slug, phone) VALUES
     (101, 'Ines Garnier', 'Coxed four', 'ines', '+33 6 39 98 56 78'),
     (102, 'Tomas Lindqvist', 'Single scull', 'tomas', '+44 7700 900467')`,
  `INSERT INTO regattas (id, title, slug) VALUES (201, 'Spring Head of the River', 'spring-head')`,
]

/** The club's site: no `auth`, a members directory behind a password, a public calendar. */
const clubApp = {
  name: 'rowing-club',
  env: [
    { key: 'MEMBERS_PASSWORD', description: 'Password of the members area', required: true },
    { key: 'PRESS_KIT_PASSWORD', description: 'Password of the press kit', required: true },
  ],
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'crew', type: 'single-line-text' as const },
        { id: 3, name: 'slug', type: 'single-line-text' as const },
        { id: 4, name: 'phone', type: 'phone-number' as const },
      ],
      permissions: {
        readPassword: '$env.MEMBERS_PASSWORD',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        // The phone numbers are for the club secretary, never for the site
        fields: [{ field: 'phone', read: ['admin'] }],
      },
      views: [{ id: 'all-members', name: 'All members' }],
    },
    {
      id: 2,
      name: 'regattas',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      views: [{ id: 'all-regattas', name: 'All regattas' }],
    },
    {
      // Anyone may add an outing; the logbook is read with the members password
      id: 3,
      name: 'outings',
      fields: [{ id: 1, name: 'route', type: 'single-line-text' as const, label: 'Route rowed' }],
      permissions: { readPassword: '$env.MEMBERS_PASSWORD', create: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'members',
      path: '/members',
      meta: { lang: 'en-GB', title: 'Members', description: 'The club directory' },
      access: { require: 'all' as const, password: '$env.MEMBERS_PASSWORD' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Members' },
        {
          type: 'list' as const,
          props: { 'aria-label': 'Members' },
          dataSource: { table: 'members' },
          children: [{ type: 'text' as const, content: '$record.name' }],
        },
      ],
    },
    {
      // Not guarded itself: it draws the directory for whoever may read it
      name: 'crews',
      path: '/crews',
      meta: { lang: 'en-GB', title: 'Crews', description: 'Who rows in which boat' },
      components: [
        {
          type: 'list' as const,
          props: { 'aria-label': 'Crews' },
          dataSource: { table: 'members' },
          children: [{ type: 'text' as const, content: '$record.name, $record.crew' }],
        },
      ],
    },
    {
      name: 'logbook',
      path: '/logbook',
      meta: { lang: 'en-GB', title: 'Logbook', description: 'The outings of the season' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Logbook' },
        {
          type: 'button' as const,
          content: 'Import outings',
          action: { action: 'openImport' as const, table: 'outings' },
        },
      ],
    },
    {
      name: 'member',
      path: '/m/:slug',
      collection: { table: 'members', slugField: 'slug' },
      rss: { path: '/members.xml', title: 'Members' },
      meta: { title: '$record.name', description: 'A member of the club' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
    {
      name: 'regatta',
      path: '/r/:slug',
      collection: { table: 'regattas', slugField: 'slug' },
      rss: { path: '/regattas.xml', title: 'Regattas' },
      meta: { title: '$record.title', description: 'A regatta of the season' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'press-kit',
      path: '/press-kit',
      meta: { lang: 'en-GB', title: 'Press kit', description: 'For journalists' },
      access: { require: 'all' as const, password: '$env.PRESS_KIT_PASSWORD' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Press kit' }],
    },
  ],
}

/** The same site with `auth`, so the doors kept to signed-in readers exist. */
const clubWithAuthApp = {
  ...clubApp,
  name: 'rowing-club-staff',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: clubApp.tables.map((table) =>
    table.name === 'members'
      ? { ...table, permissions: { ...table.permissions, read: ['admin'] } }
      : table
  ),
}

/** The site with a biography per member, which the crews page draws under each name. */
const clubWithBiosApp = {
  ...clubApp,
  name: 'rowing-club-bios',
  tables: clubApp.tables.map((table) =>
    table.name === 'members'
      ? { ...table, fields: [...table.fields, { id: 5, name: 'bio', type: 'long-text' as const }] }
      : table
  ),
  pages: clubApp.pages.map((page) =>
    page.name === 'crews'
      ? {
          ...page,
          components: [
            {
              type: 'list' as const,
              props: { 'aria-label': 'Crews' },
              dataSource: { table: 'members' },
              listDisplay: { itemTemplate: { title: '$record.name', body: '$record.bio' } },
            },
          ],
        }
      : page
  ),
}

/** What the visitor's page is made of: the view of the directory, which has no grant of its own. */
const ALL_MEMBERS = { table: 'members', view: 'all-members' } as const

/** The site with a page drawing the directory through its view, one component of each kind. */
const clubThroughAViewApp = {
  ...clubApp,
  name: 'rowing-club-boats',
  tables: clubApp.tables.map((table) =>
    table.name === 'members'
      ? {
          ...table,
          fields: [
            ...table.fields,
            {
              id: 5,
              name: 'boat',
              type: 'single-select' as const,
              options: [
                { value: 'heron', label: 'The Heron' },
                { value: 'swift', label: 'The Swift' },
              ],
            },
          ],
        }
      : table
  ),
  pages: [
    ...clubApp.pages,
    {
      name: 'boats',
      path: '/boats',
      meta: { lang: 'en-GB', title: 'Boats', description: 'Who rows in which boat' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Boats' },
        {
          type: 'table' as const,
          props: { id: 'boats-grid' },
          dataSource: ALL_MEMBERS,
          columns: [
            { field: 'name', label: 'Rower' },
            { field: 'phone', label: 'Reached at' },
          ],
        },
        {
          type: 'list' as const,
          props: { id: 'boats-list' },
          dataSource: ALL_MEMBERS,
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
        {
          type: 'gallery' as const,
          props: { id: 'boats-gallery' },
          dataSource: ALL_MEMBERS,
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
        {
          type: 'kanban' as const,
          props: { id: 'boats-board' },
          dataSource: ALL_MEMBERS,
          kanbanGroupBy: { field: 'boat' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
      ],
    },
  ],
}

const BOATS_SQL = [
  `UPDATE members SET boat = 'heron' WHERE id = 101`,
  `UPDATE members SET boat = 'swift' WHERE id = 102`,
]

const BOATS_COMPONENTS = ['#boats-grid', '#boats-list', '#boats-gallery', '#boats-board'] as const

const BIOS_SQL = [
  `UPDATE members SET bio = 'Strokes the coxed four since the spring of 2019.' WHERE id = 101`,
  `UPDATE members SET bio = 'Sculls the river every morning before work.' WHERE id = 102`,
]

/** Type a password into the prompt a page shows, and press Unlock. */
async function unlockWith(page: Page, path: string, password: string): Promise<void> {
  await page.goto(path)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page).toHaveURL(new RegExp(`${path}$`))
}

/** APP-TABLES-PASSWORD-READ-017, shared by the @spec and the regression: the app is up. */
async function expectDirectoryDrawnThroughItsView(page: Page): Promise<void> {
  // WHEN (control): a visitor opens the page of boats without the password
  // THEN (control): no member is drawn
  await page.goto('/boats')
  await expect(page.getByRole('heading', { name: 'Boats' })).toBeVisible()
  await expect(page.getByText('Ines Garnier')).toHaveCount(0)

  // WHEN: she types the members password, then opens it
  await unlockWith(page, '/members', MEMBERS_PASSWORD)
  const view = await page.request.get('/api/tables/members/views/all-members/records')
  expect(view.status(), 'the records API answers her the view').toBe(200)
  await page.goto('/boats')

  // THEN: the grid, the list, the gallery and the board each draw the members
  for (const component of BOATS_COMPONENTS) {
    await expect(page.locator(component), component).toContainText('Ines Garnier')
    await expect(page.locator(component), component).toContainText('Tomas Lindqvist')
  }
  await expect(page.locator('#boats-board')).toContainText('The Heron')

  // AND: none of them names the phone, kept to the club secretary
  expect(await page.content()).not.toContain('Reached at')
}

/** A read answered exactly as one of a table that does not exist: same status, same body. */
async function expectAnsweredAsMissing(
  request: APIRequestContext,
  door: (table: string) => string
): Promise<void> {
  const locked = await request.get(door('members'))
  const missing = await request.get(door('no_such_table'))
  expect(locked.status()).toBe(missing.status())
  expect(await locked.text()).toBe(await missing.text())
  expect(await locked.text()).not.toContain('Ines Garnier')
}

/** A password reader reads the logbook and may add an outing, and has no import of it, on the page or the API. */
async function expectNoImportWithThePassword(page: Page): Promise<void> {
  const added = await page.request.post('/api/tables/outings/records', {
    data: { fields: { route: 'Boathouse to the weir' } },
  })
  expect(added.status()).toBe(201)
  const read = await page.request.get('/api/tables/outings/records')
  expect(await read.text()).toContain('Boathouse to the weir')

  await page.goto('/logbook')
  await expect(page.getByRole('heading', { name: 'Logbook' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Import outings' })).toHaveCount(0)
  expect(await page.content()).not.toContain('Route rowed')

  const importInto = (table: string) =>
    page.request.post(`/api/tables/${table}/records/import`, {
      data: { strategy: 'create', records: [{ fields: { route: 'Weir to the bridge' } }] },
    })
  const answer = await importInto('outings')
  const missing = await importInto('no_such_table')
  expect(answer.status()).toBe(404)
  expect(await answer.text()).toBe(await missing.text())
}

/**
 * The members password of the next season, and a value one character short of
 * a table password. A reload cannot change a variable's value, so the club
 * sets both at the start and the reload points the config at another variable.
 */
const NEXT_SEASON_PASSWORD = 'quay-signal-2027'
const TOO_SHORT_PASSWORD = 'oar-and-cox'
const rotationEnv = {
  ...clubEnv,
  MEMBERS_PASSWORD_NEXT: NEXT_SEASON_PASSWORD,
  MEMBERS_PASSWORD_SHORT: TOO_SHORT_PASSWORD,
}

/** The club's site, its directory and members page guarded by the variable named. */
const clubGuardedBy = (variable: string) => ({
  ...clubApp,
  env: [
    ...clubApp.env,
    { key: 'MEMBERS_PASSWORD_NEXT', description: 'Next season members password', required: true },
    { key: 'MEMBERS_PASSWORD_SHORT', description: 'A password too short', required: true },
  ],
  tables: clubApp.tables.map((table) =>
    'readPassword' in table.permissions
      ? { ...table, permissions: { ...table.permissions, readPassword: `$env.${variable}` } }
      : table
  ),
  pages: clubApp.pages.map((page) =>
    page.name === 'members'
      ? { ...page, access: { require: 'all' as const, password: `$env.${variable}` } }
      : page
  ),
})

const tooShortRefusal =
  'MEMBERS_PASSWORD_SHORT holds fewer than 12 characters, and as the readPassword of table "members" it opens every record of it and its download: give it at least 12 characters.'

test.describe('US-TABLES-PERMISSIONS-007: Password Read Grant', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  // It pins what the grant must never widen
  test(
    'APP-TABLES-PASSWORD-READ-001: a visitor who has not typed the password is answered on the list, a record, a view, the figures and the export exactly as for a table that does not exist, while the public table answers',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN (control): a visitor reads the public regattas on each door
      // THEN: each answers with the regatta
      for (const door of [
        '/api/tables/regattas/records',
        '/api/tables/regattas/records/201',
        '/api/tables/regattas/views/all-regattas/records',
        '/api/tables/regattas/export',
      ]) {
        const answer = await page.request.get(door)
        expect(answer.status(), door).toBe(200)
        expect(await answer.text(), door).toContain('Spring Head of the River')
      }

      // WHEN: she reads the directory on the same doors without the password
      // THEN: each answers exactly as for a table that does not exist
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records/101`)
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/views/all-${t}/records`)
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/aggregate`)
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/export`)
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-002: once a visitor typed the password on the members page, the list, a record, a view, the figures and the export answer her the directory',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN: a member of the club types the password on the members page
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN: the list answers both members
      const list = await page.request.get('/api/tables/members/records')
      expect(list.status()).toBe(200)
      const listed = await list.text()
      expect(listed).toContain('Ines Garnier')
      expect(listed).toContain('Tomas Lindqvist')

      // AND: a single record, the saved view, the figures and the export answer too
      const single = await page.request.get('/api/tables/members/records/101')
      expect(single.status()).toBe(200)
      expect(await single.text()).toContain('Ines Garnier')
      const view = await page.request.get('/api/tables/members/views/all-members/records')
      expect(view.status()).toBe(200)
      expect(await view.text()).toContain('Tomas Lindqvist')
      const figures = await page.request.get('/api/tables/members/aggregate')
      expect(figures.status()).toBe(200)
      expect(
        Number(((await figures.json()) as { aggregations: { count: number } }).aggregations.count)
      ).toBe(2)
      const exported = await page.request.get('/api/tables/members/export')
      expect(exported.status()).toBe(200)
      expect(await exported.text()).toContain('Tomas Lindqvist')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-003: the pages, the record pages and the search palette show the directory to a visitor who typed the password, and the pages, the feed, the sitemap and the search palette show nothing of it to one who did not',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN (control): a visitor opens the public regatta page and its feed
      // THEN: both carry the regatta
      await page.goto('/r/spring-head')
      await expect(page.getByRole('heading', { name: 'Spring Head of the River' })).toBeVisible()
      expect(await (await page.request.get('/regattas.xml')).text()).toContain(
        'Spring Head of the River'
      )

      // WHEN: she opens the crews page, a member page, the members feed, the
      // sitemap and the search palette without the password
      await page.goto('/crews')

      // THEN: the crews page draws no member
      await expect(page.getByText('Ines Garnier')).toHaveCount(0)
      // AND: a member page answers as a record that does not exist
      const lockedMember = await page.request.get('/m/ines')
      const missingMember = await page.request.get('/m/nobody-of-that-name')
      expect(lockedMember.status()).toBe(missingMember.status())
      expect(lockedMember.status()).toBe(404)
      // AND: the feed, the sitemap and the search palette carry no member
      // (a feed item is titled by a `title` field, else by its slug: her address names her)
      expect(await (await page.request.get('/members.xml')).text()).not.toContain('/m/ines')
      expect(await (await page.request.get('/sitemap.xml')).text()).not.toContain('/m/ines')
      expect(await (await page.request.get('/api/command-search?q=Ines')).json()).toEqual([])

      // WHEN: she types the password on the members page
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN: the members page draws the directory
      await expect(page.getByRole('list', { name: 'Members' })).toContainText('Ines Garnier')
      // AND: the unguarded crews page draws it as well
      await page.goto('/crews')
      await expect(page.getByText('Ines Garnier, Coxed four')).toBeVisible()
      // AND: the member page is drawn
      await page.goto('/m/tomas')
      await expect(page.getByRole('heading', { name: 'Tomas Lindqvist' })).toBeVisible()
      // AND: the search palette finds the members (the feed and the sitemap,
      // documents for machines, never take the unlock: -009)
      expect(await (await page.request.get('/api/command-search?q=Ines')).text()).toContain(
        'Ines Garnier'
      )
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-004: the unlock of a page guarded by another password admits nothing of the directory, and a password sent with a request instead of typed on the page admits nothing either',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN: a journalist types the press-kit password on the press kit
      await unlockWith(page, '/press-kit', PRESS_PASSWORD)

      // THEN (control): the press kit is open to her
      await expect(page.getByRole('heading', { name: 'Press kit' })).toBeVisible()
      // AND: the directory still answers as a table that does not exist
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)

      // WHEN: she sends the members password with the request itself
      const asQuery = await page.request.get(
        `/api/tables/members/records?password=${MEMBERS_PASSWORD}`
      )

      // THEN: it reads no member
      expect(await asQuery.text()).not.toContain('Ines Garnier')

      // WHEN (control): she types the members password on the members page
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN: the directory answers
      expect(await (await page.request.get('/api/tables/members/records')).text()).toContain(
        'Ines Garnier'
      )
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-005: a visitor who typed the password cannot create, change or delete a member, and nothing is stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, and a visitor who typed the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN (control): she reads the directory
      expect((await page.request.get('/api/tables/members/records/101')).status()).toBe(200)

      // WHEN: she tries to add a member, rename one and delete one
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Uninvited Guest' } },
      })
      const updated = await page.request.patch('/api/tables/members/records/101', {
        data: { fields: { name: 'Renamed by a visitor' } },
      })
      const deleted = await page.request.delete('/api/tables/members/records/102')

      // THEN: each is refused as for a visitor who never typed the password
      for (const answer of [created, updated, deleted]) {
        expect(answer.status()).toBeGreaterThanOrEqual(400)
        expect(answer.status()).toBeLessThan(500)
      }
      // AND: the directory is unchanged
      const rows = await executeQuery(`SELECT name, deleted_at FROM members ORDER BY id`)
      expect(rows.rows).toEqual([
        { name: 'Ines Garnier', deleted_at: null },
        { name: 'Tomas Lindqvist', deleted_at: null },
      ])
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-006: a visitor who typed the password never receives a field kept to the club secretary, on the API or on a page, while the rest of the record reaches her',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, and a visitor who typed the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // WHEN: she reads a member through the records API
      const single = await page.request.get('/api/tables/members/records/101')
      const body = await single.text()

      // THEN: the name and the crew reach her
      expect(single.status()).toBe(200)
      expect(body).toContain('Ines Garnier')
      expect(body).toContain('Coxed four')
      // AND: the phone number does not, under any name
      expect(body).not.toContain('+33 6 39 98 56 78')
      expect(body).not.toContain('"phone"')

      // WHEN: she reads the export and opens the crews page
      const exported = await (await page.request.get('/api/tables/members/export')).text()
      await page.goto('/crews')

      // THEN: neither carries a phone number
      expect(exported).toContain('Tomas Lindqvist')
      expect(exported).not.toContain('+44 7700 900467')
      expect(await page.content()).not.toContain('+44 7700 900467')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-007: on an app with sign-in, the typed password admits a signed-out visitor to the directory, an admin reads it by her role, and the history of a record stays closed to a visitor',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the staff's version of the site, the directory read by admins
      // or by the members password
      await startServerWithSchema(clubWithAuthApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN: a signed-out visitor types the members password
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN: the directory answers her
      const list = await page.request.get('/api/tables/members/records')
      expect(list.status()).toBe(200)
      expect(await list.text()).toContain('Ines Garnier')

      // AND: the history of a record, a door kept to signed-in readers, still
      // answers her as it answers a visitor who never typed it
      const unlockedHistory = await page.request.get('/api/tables/members/records/101/history')
      const missingHistory = await page.request.get('/api/tables/no_such_table/records/101/history')
      expect(unlockedHistory.status()).toBe(missingHistory.status())
      expect(await unlockedHistory.text()).not.toContain('Ines Garnier')

      // WHEN (control): the club's admin signs in, in a fresh browser state
      await page.context().clearCookies()
      await createAuthenticatedAdmin({ email: 'secretary@rowing-club.example' })

      // THEN: the admin reads the directory by her role, with no password
      const asAdmin = await page.request.get('/api/tables/members/records')
      expect(asAdmin.status()).toBe(200)
      expect(await asAdmin.text()).toContain('Tomas Lindqvist')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-008: a readPassword written as a literal, on a table everyone may read, or naming a variable no page asks for is refused when the config is read, naming the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      const withMembers = (permissions: Record<string, unknown>) => ({
        ...clubApp,
        tables: clubApp.tables.map((table) =>
          table.name === 'members' ? { ...table, permissions } : table
        ),
      })

      // GIVEN: the directory's password written in the config
      // WHEN: the config is read
      // THEN: it is refused, asking for $env.NAME
      await expect(
        startServerWithSchema(withMembers({ readPassword: MEMBERS_PASSWORD }), { env: clubEnv })
      ).rejects.toThrow(/\$env\.NAME/)

      // GIVEN: a directory everyone may read, with a password as well
      // WHEN: the config is read
      // THEN: it is refused, naming the table and saying the password admits nobody new
      await expect(
        startServerWithSchema(withMembers({ read: 'all', readPassword: '$env.MEMBERS_PASSWORD' }), {
          env: clubEnv,
        })
      ).rejects.toThrow(/members[\s\S]*readPassword|readPassword[\s\S]*members/)

      // GIVEN: a directory whose password names a variable no page asks for
      // WHEN: the config is read
      // THEN: it is refused, naming the table and the variable
      await expect(
        startServerWithSchema(withMembers({ readPassword: '$env.PRESS_KIT_PASSWORD_TYPO' }), {
          env: clubEnv,
        })
      ).rejects.toThrow(/PRESS_KIT_PASSWORD_TYPO/)

      // GIVEN (control): the club's site as written
      await startServerWithSchema(clubApp, { env: clubEnv })

      // THEN: it boots, and the public calendar answers
      expect((await request.get('/api/tables/regattas/records')).status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-009: the feed and the sitemap list no member for a visitor who typed the password, nor for a signed-in account below the read rule holding the same unlock, whose list and search answer as her role does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the staff's version of the site, the directory read by admins
      // or by the members password
      await startServerWithSchema(clubWithAuthApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      // WHEN: a signed-out visitor types the members password
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN (control): the records API answers her the directory
      expect(await (await page.request.get('/api/tables/members/records')).text()).toContain(
        'Ines Garnier'
      )
      // AND: the feed and the sitemap, documents for machines, list no member
      expect(await (await page.request.get('/members.xml')).text()).not.toContain('/m/ines')
      expect(await (await page.request.get('/sitemap.xml')).text()).not.toContain('/m/ines')

      // WHEN: a club member with an account signs in, in the same browser,
      // the unlock still held
      await createAuthenticatedMember({ email: 'rower@rowing-club.example' })

      // THEN: the directory answers her as her role does, as a table that does not exist
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
      // AND: neither the feed, the sitemap nor the search palette lists a member
      expect(await (await page.request.get('/members.xml')).text()).not.toContain('/m/ines')
      expect(await (await page.request.get('/sitemap.xml')).text()).not.toContain('/m/ines')
      expect(await (await page.request.get('/api/command-search?q=Ines')).text()).not.toContain(
        'Ines Garnier'
      )
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-010: a list whose items draw a member biography shows each member and her biography to a visitor who typed the password, on the page and on every read the list makes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the site whose crews page draws each member with her biography
      await startServerWithSchema(clubWithBiosApp, { env: clubEnv })
      await executeQuery([...MEMBERS_SQL, ...BIOS_SQL])

      // WHEN (control): a visitor opens the crews page without the password
      await page.goto('/crews')

      // THEN (control): no member is drawn
      await expect(page.getByText('Ines Garnier')).toHaveCount(0)

      // WHEN: she types the members password, then opens the crews page
      await unlockWith(page, '/members', MEMBERS_PASSWORD)
      await page.goto('/crews')

      // THEN: each member is drawn with her biography
      const crews = page.getByRole('list', { name: 'Crews' })
      await expect(crews).toContainText('Ines Garnier')
      await expect(crews).toContainText('Strokes the coxed four since the spring of 2019.')
      await expect(crews).toContainText('Sculls the river every morning before work.')

      // AND: the read the list makes for its next pages answers her the bodies
      const read = await page.request.get('/api/tables/members/records?listBody=bio')
      expect(read.status()).toBe(200)
      expect(await read.text()).toContain('Sculls the river every morning before work.')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-011: every read the typed password opened is marked private and never stored, and every answer of the directory doors, locked or open, varies with the cookie',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)
      const doors = [
        '/api/tables/members/records',
        '/api/tables/members/records/102',
        '/api/tables/members/views/all-members/records',
        '/api/tables/members/aggregate',
        '/api/tables/members/export',
      ]

      // WHEN: a visitor reads the doors and the crews page without the password
      // THEN: each answer varies with the cookie, so no cache hands it to another visitor
      for (const door of [...doors, '/crews']) {
        const locked = await page.request.get(door)
        expect(locked.headers()['vary'] ?? '', door).toMatch(/cookie/i)
      }

      // WHEN: she types the members password
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // THEN: every door and the crews page answer her the directory, marked
      // private, never stored, and varying with the cookie
      for (const door of [...doors, '/crews']) {
        const open = await page.request.get(door)
        expect(open.status(), door).toBe(200)
        // The figures answer a count, as -002 reads them, not the members' names
        expect(await open.text(), door).toMatch(
          door.endsWith('/aggregate') ? /"count":"?2"?/ : /Tomas Lindqvist/
        )
        expect(open.headers()['cache-control'], door).toBe('private, no-store')
        expect(open.headers()['vary'] ?? '', door).toMatch(/cookie/i)
      }

      // AND: the feed, the same for every reader, keeps its shared caching
      const feed = await page.request.get('/members.xml')
      expect(feed.headers()['cache-control']).toContain('public')
    }
  )

  // The unlock is the page door's sealed cookie, so a tampered copy and a copy sealed under a
  // former value admit nothing
  test(
    'APP-TABLES-PASSWORD-READ-012: a tampered unlock cookie admits nothing of the directory, nor does the unlock once the password value changes and the server starts again',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's site, and a visitor who typed the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)
      const before = new Set((await page.context().cookies()).map((cookie) => cookie.name))
      await unlockWith(page, '/members', MEMBERS_PASSWORD)
      const unlock = (await page.context().cookies()).find((cookie) => !before.has(cookie.name))
      expect(unlock).toBeDefined()

      // WHEN: the cookie's value is altered by one character
      const flipped = unlock!.value.endsWith('A') ? 'B' : 'A'
      await page
        .context()
        .addCookies([{ ...unlock!, value: `${unlock!.value.slice(0, -1)}${flipped}` }])

      // THEN: the directory answers as a table that does not exist
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)

      // WHEN (control): the cookie is put back as the server sealed it
      await page.context().addCookies([unlock!])

      // THEN (control): the directory answers her
      expect((await page.request.get('/api/tables/members/records')).status()).toBe(200)

      // WHEN: the club changes the members password and the server starts again
      await startServerWithSchema(clubApp, {
        env: { ...clubEnv, MEMBERS_PASSWORD: 'tideway-compass-91' },
      })

      // THEN: the unlock she holds admits nothing
      await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)

      // WHEN (control): she types the new password
      await unlockWith(page, '/members', 'tideway-compass-91')

      // THEN (control): the directory answers her again
      expect(await (await page.request.get('/api/tables/members/records')).text()).toContain(
        'Ines Garnier'
      )
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-013: a start whose table password holds fewer than 12 characters is refused, naming the variable and the table and never the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the directory's password set to 11 characters
      const shortValue = 'oar-and-cox'

      // WHEN: the server starts
      const failure = await startServerWithSchema(clubApp, {
        env: { ...clubEnv, MEMBERS_PASSWORD: shortValue },
      }).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: it is refused, naming the variable, the table and the 12 characters
      expect(failure).toBeDefined()
      expect(failure).toContain('MEMBERS_PASSWORD')
      expect(failure).toContain('members')
      expect(failure).toContain('12')
      // AND: the value itself is never printed
      expect(failure).not.toContain(shortValue)

      // WHEN (control): the press kit, a page password alone, holds 9 characters
      await startServerWithSchema(clubApp, {
        env: { MEMBERS_PASSWORD, PRESS_KIT_PASSWORD: 'press2026' },
      })

      // THEN (control): the site starts, and the public calendar answers
      expect((await request.get('/api/tables/regattas/records')).status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-014: a reload that points the directory and its page at another password variable closes every unlock typed under the former one, and the new password opens the directory',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startReloadableServer, executeQuery }) => {
      // GIVEN: the club's site started from its config file, the directory and the
      // members page guarded by MEMBERS_PASSWORD, and a visitor who typed it
      const server = await startReloadableServer(clubGuardedBy('MEMBERS_PASSWORD'), {
        env: rotationEnv,
      })
      await executeQuery(MEMBERS_SQL)
      await unlockWith(page, `${server.url}/members`, MEMBERS_PASSWORD)
      const records = `${server.url}/api/tables/members/records`
      expect(await (await page.request.get(records)).text()).toContain('Ines Garnier')

      // WHEN: the file is saved with the directory and the page guarded by the next
      // season's variable
      await server.reloadSchema(clubGuardedBy('MEMBERS_PASSWORD_NEXT'))

      // THEN: the unlock she holds admits nothing of the directory
      await expectAnsweredAsMissing(page.request, (t) => `${server.url}/api/tables/${t}/records`)

      // WHEN (control): she types the next season's password on the members page
      await unlockWith(page, `${server.url}/members`, NEXT_SEASON_PASSWORD)

      // THEN (control): the directory answers her again
      expect(await (await page.request.get(records)).text()).toContain('Ines Garnier')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-015: a reload whose table password holds fewer than 12 characters is refused, naming the variable and the table and never the value, and the running configuration keeps serving',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startReloadableServer, executeQuery }) => {
      // GIVEN: the club's site started from its config file, and a visitor who typed
      // the members password
      const server = await startReloadableServer(clubGuardedBy('MEMBERS_PASSWORD'), {
        env: rotationEnv,
      })
      await executeQuery(MEMBERS_SQL)
      await unlockWith(page, `${server.url}/members`, MEMBERS_PASSWORD)

      // WHEN: the file is saved with the directory guarded by a variable of 11 characters
      // THEN: the reload is refused with the sentence naming the variable and the table
      const refused = await server.expectReloadRefused(
        clubGuardedBy('MEMBERS_PASSWORD_SHORT'),
        tooShortRefusal
      )

      // AND: the value itself is never printed
      expect(JSON.stringify(refused.findings)).not.toContain(TOO_SHORT_PASSWORD)
      expect(server.output()).not.toContain(TOO_SHORT_PASSWORD)

      // AND: the running configuration keeps serving: her unlock still opens the directory
      expect(
        await (await page.request.get(`${server.url}/api/tables/members/records`)).text()
      ).toContain('Ines Garnier')
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-016: a visitor who typed the password reads a table and may add to it, and is offered no import of it, on the page or the API',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a logbook anyone may add to and the members password opens, and a visitor who typed it
      await startServerWithSchema(clubApp, { env: clubEnv })
      await unlockWith(page, '/members', MEMBERS_PASSWORD)

      // WHEN: she reads it, adds an outing, opens the page of its Import button and sends an import
      // THEN: only the import is not hers, as expectNoImportWithThePassword asserts
      await expectNoImportWithThePassword(page)
    }
  )

  test(
    'APP-TABLES-PASSWORD-READ-017: on an app with no auth, a grid, a list, a gallery and a board reading the directory through a saved view draw the members for a visitor who typed the password, without the field kept to the secretary',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: the site whose page of boats draws the directory through its view
        await startServerWithSchema(clubThroughAViewApp, {
          env: clubEnv,
          databaseEngine,
          freshDatabase: true,
          // An in-process worker keeps the first database it boots
          mode: 'spawn',
        })
        await executeQuery([...MEMBERS_SQL, ...BOATS_SQL])
        await page.context().clearCookies()

        // WHEN: a visitor opens it, without the password and then with it
        // THEN: it draws the members to her once she typed it
        await expectDirectoryDrawnThroughItsView(page)
      }
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  test(
    'APP-TABLES-PASSWORD-READ-REGRESSION: a club member types the password once and reads the directory on every door, and nothing more',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      startReloadableServer,
    }) => {
      // GIVEN: the club's site, its directory behind the members password
      await startServerWithSchema(clubApp, { env: clubEnv })
      await executeQuery(MEMBERS_SQL)

      await test.step('APP-TABLES-PASSWORD-READ-001: Without the password the directory answers as missing', async () => {
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/aggregate`)
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/export`)
      })

      await test.step('APP-TABLES-PASSWORD-READ-004: Another page password admits nothing', async () => {
        await unlockWith(page, '/press-kit', PRESS_PASSWORD)
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
      })

      await test.step('APP-TABLES-PASSWORD-READ-002: The typed password opens the API doors', async () => {
        await unlockWith(page, '/members', MEMBERS_PASSWORD)
        expect(await (await page.request.get('/api/tables/members/records')).text()).toContain(
          'Tomas Lindqvist'
        )
      })

      await test.step('APP-TABLES-PASSWORD-READ-003: The pages show the directory', async () => {
        await page.goto('/crews')
        await expect(page.getByText('Ines Garnier, Coxed four')).toBeVisible()
      })

      await test.step('APP-TABLES-PASSWORD-READ-011: What the unlock opened is never stored, and varies with the cookie', async () => {
        const open = await page.request.get('/api/tables/members/export')
        expect(await open.text()).toContain('Tomas Lindqvist')
        expect(open.headers()['cache-control']).toBe('private, no-store')
        expect(open.headers()['vary'] ?? '').toMatch(/cookie/i)
        expect((await page.request.get('/crews')).headers()['vary'] ?? '').toMatch(/cookie/i)
        const feed = await page.request.get('/members.xml')
        expect(feed.headers()['cache-control']).toContain('public')
      })

      await test.step('APP-TABLES-PASSWORD-READ-005: Never a write', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Uninvited Guest' } },
        })
        expect(created.status()).toBeGreaterThanOrEqual(400)
      })

      await test.step('APP-TABLES-PASSWORD-READ-016: Never an import', async () => {
        await expectNoImportWithThePassword(page)
      })

      await test.step('APP-TABLES-PASSWORD-READ-006: Never the secretary field', async () => {
        const body = await (await page.request.get('/api/tables/members/records/101')).text()
        expect(body).not.toContain('+33 6 39 98 56 78')
      })

      await test.step('APP-TABLES-PASSWORD-READ-012: A changed password closes the unlock', async () => {
        // A restart on a new value is the subject of this step
        await startServerWithSchema(clubApp, {
          env: { ...clubEnv, MEMBERS_PASSWORD: 'tideway-compass-91' },
        })
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
      })

      await test.step('APP-TABLES-PASSWORD-READ-008: Load-time refusals', async () => {
        await expect(
          startServerWithSchema(
            {
              ...clubApp,
              tables: clubApp.tables.map((table) =>
                table.name === 'members'
                  ? { ...table, permissions: { readPassword: MEMBERS_PASSWORD } }
                  : table
              ),
            },
            { env: clubEnv }
          )
        ).rejects.toThrow(/\$env\.NAME/)
      })

      await test.step('APP-TABLES-PASSWORD-READ-013: A table password under 12 characters stops the start', async () => {
        await expect(
          startServerWithSchema(clubApp, { env: { ...clubEnv, MEMBERS_PASSWORD: 'oar-and-cox' } })
        ).rejects.toThrow(/MEMBERS_PASSWORD[\s\S]*"members"[\s\S]*12 characters/)
      })

      await test.step('APP-TABLES-PASSWORD-READ-010: A list drawing a body reads it for her', async () => {
        await startServerWithSchema(clubWithBiosApp, { env: clubEnv, freshDatabase: true })
        await executeQuery([...MEMBERS_SQL, ...BIOS_SQL])
        await unlockWith(page, '/members', MEMBERS_PASSWORD)
        await page.goto('/crews')
        await expect(page.getByRole('list', { name: 'Crews' })).toContainText(
          'Sculls the river every morning before work.'
        )
        const read = await page.request.get('/api/tables/members/records?listBody=bio')
        expect(await read.text()).toContain('Strokes the coxed four since the spring of 2019.')
      })

      await test.step('APP-TABLES-PASSWORD-READ-017: Its saved view opens to her on every component of a page', async () => {
        await startServerWithSchema(clubThroughAViewApp, { env: clubEnv, freshDatabase: true })
        await executeQuery([...MEMBERS_SQL, ...BOATS_SQL])
        await page.context().clearCookies()
        await expectDirectoryDrawnThroughItsView(page)
      })

      await test.step('APP-TABLES-PASSWORD-READ-007: With sign-in, the history stays closed to a visitor', async () => {
        await startServerWithSchema(clubWithAuthApp, { env: clubEnv, freshDatabase: true })
        await executeQuery(MEMBERS_SQL)
        await page.context().clearCookies()
        await unlockWith(page, '/members', MEMBERS_PASSWORD)
        expect((await page.request.get('/api/tables/members/records')).status()).toBe(200)
        const history = await page.request.get('/api/tables/members/records/101/history')
        expect(await history.text()).not.toContain('Ines Garnier')
        await page.context().clearCookies()
        await createAuthenticatedAdmin({ email: 'secretary@rowing-club.example' })
        expect((await page.request.get('/api/tables/members/records')).status()).toBe(200)
      })

      await test.step('APP-TABLES-PASSWORD-READ-009: The feed and the sitemap never take the unlock, and an account reads by her role', async () => {
        await page.context().clearCookies()
        await unlockWith(page, '/members', MEMBERS_PASSWORD)
        expect(await (await page.request.get('/members.xml')).text()).not.toContain('/m/ines')
        expect(await (await page.request.get('/sitemap.xml')).text()).not.toContain('/m/ines')
        await createAuthenticatedMember({ email: 'rower@rowing-club.example' })
        await expectAnsweredAsMissing(page.request, (t) => `/api/tables/${t}/records`)
        expect(await (await page.request.get('/api/command-search?q=Ines')).text()).not.toContain(
          'Ines Garnier'
        )
      })

      // A watched server on a database of its own: the reload path
      await page.context().clearCookies()
      const watched = await startReloadableServer(clubGuardedBy('MEMBERS_PASSWORD'), {
        env: rotationEnv,
      })
      await executeQuery(MEMBERS_SQL)
      const watchedRecords = `${watched.url}/api/tables/members/records`
      await unlockWith(page, `${watched.url}/members`, MEMBERS_PASSWORD)

      await test.step('APP-TABLES-PASSWORD-READ-015: A reload to a table password under 12 characters is refused, and the club keeps serving', async () => {
        await watched.expectReloadRefused(clubGuardedBy('MEMBERS_PASSWORD_SHORT'), tooShortRefusal)
        expect(watched.output()).not.toContain(TOO_SHORT_PASSWORD)
        expect(await (await page.request.get(watchedRecords)).text()).toContain('Ines Garnier')
      })

      await test.step('APP-TABLES-PASSWORD-READ-014: A reload to another password variable closes the unlock', async () => {
        await watched.reloadSchema(clubGuardedBy('MEMBERS_PASSWORD_NEXT'))
        await expectAnsweredAsMissing(page.request, (t) => `${watched.url}/api/tables/${t}/records`)
        await unlockWith(page, `${watched.url}/members`, NEXT_SEASON_PASSWORD)
        expect(await (await page.request.get(watchedRecords)).text()).toContain('Ines Garnier')
      })
    }
  )
})
