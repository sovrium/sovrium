/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the CONFIG half of a public view.
 *
 * Source story: docs/user-stories/as-developer/tables/views.md
 *   -> US-TABLES-VIEWS-PUBLIC
 *
 * `{ public: true }` opens one view to visitors who hold no account. What they
 * are served is the view's `fields` and nothing more, so the one shape that
 * would make that promise false is refused when the config loads — the same
 * decode pipeline `sovrium validate`, `start` and `build` share: a public view
 * with no `fields`, or an empty list. There is no whitelist to serve then, and
 * "every column" is the one answer a public view must never give by omission.
 *
 * A public view on a table with `rowLevelPermissions` is accepted: the
 * view-records read applies the row rule to a visitor as to anyone, and a
 * visitor matches no row of a rule that names `$currentUser`. The HTTP half of
 * the contract lives in `view-api-access.spec.ts`, except what a grouped view
 * serves (API-TABLES-VIEW-RECORDS-027, -028), which is pinned here on both engines.
 */

type PublicViewShape = {
  readonly fields?: readonly string[]
  readonly permissions: { readonly public: true } | { readonly read: 'all' }
}

/** A campaign table with one view whose shape is the only variable. */
const campaignApp = (view: PublicViewShape, rowLevel: boolean) =>
  ({
    name: 'campaign-register',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'campaigns',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'status', type: 'single-line-text' as const },
          { id: 3, name: 'owner_email', type: 'email' as const },
        ],
        permissions: { read: ['admin', 'member'] as readonly string[] },
        ...(rowLevel
          ? {
              rowLevelPermissions: {
                read: {
                  when: {
                    field: 'owner_email',
                    operator: 'eq' as const,
                    value: '$currentUser.email',
                  },
                },
              },
            }
          : {}),
        views: [{ id: 'open_campaigns', name: 'Open campaigns', ...view }],
      },
    ],
  }) as const

/**
 * A campaign register read by owners who hold no account, its rows scoped by a
 * row rule `when`, and one public view over it (API-TABLES-VIEW-RECORDS-022,
 * -023). The view keeps the enabled campaigns, deadline first, and serves three
 * columns; `owner_email` and `disabled` stay outside it.
 */
const rowRuledCampaignsApp = (when: {
  readonly field: string
  readonly operator: 'eq'
  readonly value: string
}) =>
  ({
    name: 'campaign-register',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'campaigns',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'status', type: 'single-line-text' as const },
          { id: 3, name: 'deadline', type: 'date' as const },
          { id: 4, name: 'owner_email', type: 'email' as const },
          { id: 5, name: 'disabled', type: 'checkbox' as const },
        ],
        permissions: { read: ['admin', 'member'] as readonly string[] },
        rowLevelPermissions: { read: { when } },
        views: [
          {
            id: 'open_campaigns',
            name: 'Open campaigns',
            fields: ['name', 'status', 'deadline'],
            filters: { and: [{ field: 'disabled', operator: 'isFalse' as const, value: false }] },
            sorts: [{ field: 'deadline', direction: 'asc' as const }],
            permissions: { public: true as const },
          },
          {
            id: 'by_owner',
            name: 'By owner',
            fields: ['name'],
            groupBy: { field: 'owner_email', direction: 'asc' as const },
            permissions: { public: true as const },
          },
        ],
      },
    ],
  }) as const

/**
 * A sales ledger only an admin may read, with one view written as a query
 * (orders and revenue per status) whose extra keys are the only variable
 * (APP-TABLES-VIEWS-031, -032). The app declares the variable a feed's key
 * would read, so a feed is refused for being on a query view and nothing else.
 */
const ledgerWithQueryView = (extra: Readonly<Record<string, unknown>>) =>
  ({
    name: 'sales-ledger',
    env: [{ key: 'LEDGER_TOTALS_FEED_KEY', secret: true, required: false }],
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'status', type: 'single-line-text' as const },
          { id: 3, name: 'amount', type: 'integer' as const },
        ],
        permissions: { read: ['admin'] as readonly string[] },
        views: [
          {
            id: 'totals_by_status',
            name: 'Totals by status',
            query:
              'SELECT status, COUNT(*) AS orders, SUM(amount) AS revenue FROM orders GROUP BY status',
            ...extra,
          },
        ],
      },
    ],
  }) as const

/** The refusal of a grant on a view written as a query, with what to write instead. */
const QUERY_VIEW_GRANT_REFUSAL =
  /View "totals_by_status" of table "orders": a view written as a query is never served as records, so it takes no permissions and cannot be public\. Remove permissions, or describe the view with fields, filters and sorts instead\./

/** The refusal of a feed on a view written as a query, with what to write instead. */
const QUERY_VIEW_FEED_REFUSAL =
  /View "totals_by_status" of table "orders": a view written as a query is never served as records, so it cannot be published as a feed\. Remove feed, or describe the view with fields, filters and sorts instead\./

/** Five campaigns, two disabled; Léa owns an enabled running and an enabled closed one. */
const CAMPAIGN_ROWS = `
  INSERT INTO campaigns (id, name, status, deadline, owner_email, disabled) VALUES
  (1, 'Spring Open Day', 'running', '2026-10-05', 'lea.martin@campus.example', false),
  (2, 'Spring Alumni Mixer', 'running', '2026-10-12', 'hugo.bernard@campus.example', true),
  (3, 'Autumn Fair', 'planned', '2026-11-20', 'ines.petit@campus.example', false),
  (4, 'Winter Gala', 'closed', '2026-12-15', 'lea.martin@campus.example', false),
  (5, 'Legacy Webinar', 'closed', '2026-09-01', 'paul.durand@campus.example', true)
`

/**
 * A lift-maintenance firm's visits. The table opens to admins and to viewers (the
 * back office). Its views open past it, each listing `title` and `due_on`, and
 * one `lift`: a visitor reads the public ones, a member, whom the table
 * refuses, reads them and `crew_week`.
 *
 * - `week` and `crew_week` group by `building`, which they do not list
 * - `days` groups by `due_on`, which it lists, then by `building`
 * - `lifts` groups by `lift`, which it lists
 * - `costs` groups by `price`, which only admins read
 */
const VISIT_FIELDS = ['title', 'due_on']
const BY_BUILDING = {
  groupBy: { field: 'building', direction: 'asc' as const },
  sorts: [
    { field: 'building', direction: 'asc' as const },
    { field: 'title', direction: 'asc' as const },
  ],
  filters: {
    and: [
      { field: 'building', operator: 'isNotEmpty' as const, value: '' },
      { field: 'title', operator: 'isNotEmpty' as const, value: '' },
    ],
  },
}
const BY_TITLE = [{ field: 'title', direction: 'asc' as const }]
const IS_PUBLIC = { public: true as const }

const visitsApp = {
  name: 'lift-maintenance',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'due_on', type: 'date' as const },
        { id: 3, name: 'building', type: 'single-line-text' as const },
        { id: 4, name: 'lift', type: 'single-line-text' as const },
        { id: 5, name: 'price', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'viewer'] as readonly string[],
        fields: [{ field: 'price', read: ['admin'] as readonly string[] }],
      },
      views: [
        { id: 'week', name: 'Week', fields: VISIT_FIELDS, ...BY_BUILDING, permissions: IS_PUBLIC },
        {
          id: 'crew_week',
          name: 'Crew week',
          fields: VISIT_FIELDS,
          ...BY_BUILDING,
          permissions: { read: ['admin', 'member', 'viewer'] as readonly string[] },
        },
        {
          id: 'days',
          name: 'Days',
          fields: VISIT_FIELDS,
          groupBy: {
            field: 'due_on',
            direction: 'asc' as const,
            thenBy: [{ field: 'building', direction: 'asc' as const }],
          },
          sorts: BY_TITLE,
          permissions: IS_PUBLIC,
        },
        {
          id: 'lifts',
          name: 'Lifts',
          fields: [...VISIT_FIELDS, 'lift'],
          groupBy: { field: 'lift', direction: 'asc' as const },
          sorts: BY_TITLE,
          permissions: IS_PUBLIC,
        },
        {
          id: 'costs',
          name: 'Costs',
          fields: VISIT_FIELDS,
          groupBy: { field: 'price', direction: 'asc' as const },
          sorts: BY_TITLE,
          permissions: IS_PUBLIC,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'planning',
      path: '/planning',
      meta: { lang: 'en-US', title: 'Planning', description: 'The visits of the week' },
      components: [
        {
          type: 'table' as const,
          props: { id: 'week' },
          dataSource: { table: 'visits', view: 'week' },
        },
        {
          type: 'list' as const,
          props: { id: 'week-list' },
          dataSource: { table: 'visits', view: 'week' },
          children: [{ type: 'text' as const, content: '$record.title' }],
        },
        {
          type: 'gallery' as const,
          props: { id: 'week-cards' },
          dataSource: { table: 'visits', view: 'week' },
          galleryCard: { children: [{ type: 'text' as const, content: '$record.title' }] },
        },
      ],
    },
  ],
}

const CREW_PASSWORD = 'harbour-lantern-58'

/**
 * The same firm with no accounts: every reader is a visitor. The public view
 * `week` is what she reads, on a page that adds a carousel; the password of the
 * crew's page opens the table itself.
 */
const visitsWithoutAccounts = {
  name: visitsApp.name,
  env: [{ key: 'CREW_PASSWORD', description: 'Password of the crew page', required: true }],
  tables: visitsApp.tables.map(({ id, name, fields, views }) => ({
    id,
    name,
    fields,
    permissions: { readPassword: '$env.CREW_PASSWORD' },
    views: views.filter(({ id: viewId }) => viewId === 'week'),
  })),
  pages: [
    ...visitsApp.pages.map((planning) => ({
      ...planning,
      components: [
        ...planning.components,
        { type: 'carousel' as const, dataSource: { table: 'visits', view: 'week' } },
      ],
    })),
    {
      name: 'crew',
      path: '/crew',
      meta: { lang: 'en-US', title: 'Crew', description: 'For the crew' },
      access: { require: 'all' as const, password: '$env.CREW_PASSWORD' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'The crew room' }],
    },
  ],
}

/** Three visits, two in the same building. */
const VISIT_ROWS = `
  INSERT INTO visits (title, due_on, building, lift, price) VALUES
  ('Brake check', '2026-11-03', 'Harbour House', 'Lift A', '480 euros'),
  ('Cable change', '2026-11-04', 'Mill Court', 'Lift B', '2900 euros'),
  ('Door repair', '2026-11-03', 'Harbour House', 'Lift B', '310 euros')
`

type CampaignRow = { readonly fields: Readonly<Record<string, unknown>> }

const campaignNames = (records: readonly CampaignRow[]): readonly unknown[] =>
  records.map((record) => record.fields.name)

type Boot = { readonly startServerWithSchema: ServerFixtures['startServerWithSchema'] }
type ReadFixtures = Boot &
  Pick<ServerFixtures, 'executeQuery'> & { readonly request: APIRequestContext }

/** APP-TABLES-VIEWS-018, shared by the @spec and the regression. */
const expectPublicViewOnRowRuledTableBoots = async ({ startServerWithSchema }: Boot) => {
  // GIVEN/WHEN: a public view on a table whose rows are scoped to their
  // owner by `rowLevelPermissions.read.when`
  // THEN: the config boots — the view-records read applies the row rule to
  // a visitor as to anyone, and a visitor with no identity matches no row
  // of a `$currentUser` rule (API-TABLES-VIEW-RECORDS-022, -023)
  await startServerWithSchema(
    campaignApp({ fields: ['name', 'status'], permissions: { public: true } }, true)
  )

  // AND (control): the same table with a view open to every signed-in
  // role boots as before
  await startServerWithSchema(
    campaignApp({ fields: ['name', 'status'], permissions: { read: 'all' } }, true)
  )

  // AND (control): a public view with no `fields` is still refused on the
  // same row-ruled table, so accepting the rule opened nothing else
  await expect(
    startServerWithSchema(campaignApp({ permissions: { public: true } }, true))
  ).rejects.toThrow(/open_campaigns[\s\S]*fields|fields[\s\S]*open_campaigns/)
}

/** API-TABLES-VIEW-RECORDS-022, shared by the @spec and the regression. */
const expectVisitorReadsThroughRowRule = async ({
  request,
  startServerWithSchema,
  executeQuery,
}: ReadFixtures) => {
  // GIVEN: the campaign register, its rows readable only while running
  await startServerWithSchema(
    rowRuledCampaignsApp({ field: 'status', operator: 'eq', value: 'running' })
  )
  await executeQuery(CAMPAIGN_ROWS)

  // WHEN: a visitor with no account lists the public view
  const response = await request.get('/api/tables/1/views/open_campaigns/records')

  // THEN: only the running, enabled campaign — the planned and closed ones
  // the view would otherwise keep are left out, as if they did not exist
  expect(response.status()).toBe(200)
  const body = await response.json()
  expect(campaignNames(body.records)).toEqual(['Spring Open Day'])
  expect(JSON.stringify(body)).not.toContain('Autumn Fair')
  expect(JSON.stringify(body)).not.toContain('Winter Gala')
  for (const record of body.records as readonly CampaignRow[]) {
    expect(Object.keys(record.fields).sort()).toEqual(['deadline', 'name', 'status'])
  }
  expect(JSON.stringify(body)).not.toContain('campus.example')

  // AND: the table's own list stays closed to her
  expect((await request.get('/api/tables/1/records')).status()).toBe(401)
}

/** API-TABLES-VIEW-RECORDS-023, shared by the @spec and the regression. */
const expectVisitorMatchesNoCurrentUserRow = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: ReadFixtures & Pick<ServerFixtures, 'createAuthenticatedMember'>) => {
  // GIVEN: the campaign register, each row readable only by its owner
  await startServerWithSchema(
    rowRuledCampaignsApp({ field: 'owner_email', operator: 'eq', value: '$currentUser.email' })
  )
  await executeQuery(CAMPAIGN_ROWS)

  // WHEN: a visitor with no account lists the public view
  const anonymous = await request.get('/api/tables/1/views/open_campaigns/records')

  // THEN: an empty list — no identity, so the rule keeps nothing
  expect(anonymous.status()).toBe(200)
  expect((await anonymous.json()).records).toEqual([])

  // AND: a view grouped by a field it does not list answers her no row and no group
  const byOwner = await request.get('/api/tables/1/views/by_owner/records')
  expect(byOwner.status()).toBe(200)
  const noRow = await byOwner.json()
  expect(noRow.records).toEqual([])
  expect(noRow).not.toHaveProperty('groups')

  // WHEN (control): Léa, who owns two enabled campaigns, lists the same view
  await createAuthenticatedMember({ email: 'lea.martin@campus.example' })
  const owner = await request.get('/api/tables/1/views/open_campaigns/records')

  // THEN: she receives exactly her own, in the view's order
  expect(owner.status()).toBe(200)
  expect(campaignNames((await owner.json()).records)).toEqual(['Spring Open Day', 'Winter Gala'])
}

/** What a view's records route answers, reduced to what each row and each group carries. */
const visitsThrough = async (request: APIRequestContext, view: string, query = '') => {
  const response = await request.get(`/api/tables/visits/views/${view}/records${query}`)
  expect(response.status(), `${view} admits the reader`).toBe(200)
  const text = await response.text()
  const body = JSON.parse(text) as {
    readonly records: readonly CampaignRow[]
    readonly groups?: readonly { readonly path: readonly string[]; readonly count: number }[]
  }
  return {
    text,
    titles: body.records.map((record) => record.fields.title),
    columns: [...new Set(body.records.flatMap((record) => Object.keys(record.fields)))].sort(),
    groups: (body.groups ?? []).map(({ path, count }) => [path.join(' / '), count]),
  }
}

const VISIT_TITLES = ['Brake check', 'Cable change', 'Door repair']
const BUILDING_GROUPS = [
  ['Harbour House', 2],
  ['Mill Court', 1],
]
const BUILDINGS = /Harbour House|Mill Court/

/** The grouped views as a reader they alone let in is served them. */
const expectGroupsFromListedFields = async (
  request: APIRequestContext,
  ungrouped: readonly string[]
) => {
  for (const view of ungrouped) {
    // The three visits, with the columns the view lists: no group, no building, no price
    for (const query of ['', '?fields=title,due_on', '?fields=title,due_on,building,price']) {
      const served = await visitsThrough(request, view, query)
      expect([...served.titles].sort(), `${view}${query}`).toEqual(VISIT_TITLES)
      expect(served.columns, `${view}${query}`).toEqual(['due_on', 'title'])
      expect(served.groups, `${view}${query}`).toEqual([])
      expect(served.text, `${view}${query}`).not.toMatch(BUILDINGS)
      expect(served.text, `${view}${query}`).not.toContain('euros')
    }

    // A page past the last row carries no group either
    const past = await request.get(`/api/tables/visits/views/${view}/records?page=9`)
    expect(past.status()).toBe(200)
    expect(await past.json(), `${view}, past the last row`).not.toHaveProperty('groups')

    // The definition names the fields the view lists, and no other
    const definition = await request.get(`/api/tables/visits/views/${view}`)
    expect(definition.status()).toBe(200)
    const text = await definition.text()
    expect((JSON.parse(text) as { fields: readonly string[] }).fields).toEqual(VISIT_FIELDS)
    expect(text, `${view} definition`).not.toMatch(/groupBy|building|price/)
  }

  // Control: a view grouped by a field it lists is served grouped
  const lifts = await visitsThrough(request, 'lifts')
  expect(lifts.columns).toEqual(['due_on', 'lift', 'title'])
  expect(lifts.groups).toEqual([
    ['Lift A', 1],
    ['Lift B', 2],
  ])
}

/** The grouped views as someone who reads the table is served them. */
const expectGroupsKeptForTableReader = async (request: APIRequestContext) => {
  expect((await request.get('/api/tables/visits/records')).status()).toBe(200)
  for (const view of ['week', 'crew_week']) {
    const served = await visitsThrough(request, view)
    expect(served.titles, view).toEqual(['Brake check', 'Door repair', 'Cable change'])
    expect(served.columns, view).toEqual(['building', 'due_on', 'title'])
    expect(served.groups, view).toEqual(BUILDING_GROUPS)
    const definition = await request.get(`/api/tables/visits/views/${view}`)
    expect((await definition.json()).groupBy).toEqual({ field: 'building', direction: 'asc' })
  }
}

type Readers = Pick<
  ServerFixtures,
  'createAuthenticatedMember' | 'createAuthenticatedViewer' | 'createAuthenticatedAdmin'
>

/** API-TABLES-VIEW-RECORDS-027, shared by the @spec and the regression: the app is up. */
const expectGroupedViewsFollowTheirFields = async (page: Page, readers: Readers) => {
  // WHEN: a visitor, whom the table refuses, reads the public views
  // THEN: she is served the fields they list, grouped only by one of those
  await page.context().clearCookies()
  expect((await page.request.get('/api/tables/visits/records')).status()).toBe(401)
  await expectGroupsFromListedFields(page.request, ['week', 'days', 'costs'])

  // WHEN: a member, whom the table refuses too, reads them and the crew's own
  // THEN: the same
  await readers.createAuthenticatedMember({ email: 'nora.lindqvist@lifts.example' })
  expect((await page.request.get('/api/tables/visits/records')).status()).toBe(404)
  await expectGroupsFromListedFields(page.request, ['week', 'crew_week', 'days', 'costs'])

  // WHEN: the back office, which reads the table except its prices, reads the same views
  // THEN: they are grouped by building, and the one grouped by price is not grouped
  await page.context().clearCookies()
  await readers.createAuthenticatedViewer({ email: 'theo.maes@lifts.example' })
  await expectGroupsKeptForTableReader(page.request)
  expect((await visitsThrough(page.request, 'costs')).groups).toEqual([])

  // WHEN: an admin reads them
  // THEN: every grouping is served
  await page.context().clearCookies()
  await readers.createAuthenticatedAdmin({ email: 'irina.costa@lifts.example' })
  await expectGroupsKeptForTableReader(page.request)
  expect((await visitsThrough(page.request, 'costs')).groups).toHaveLength(3)
}

/** The page's grid, list and gallery, all on the public view grouped by building. */
const planningParts = (page: Page) =>
  [
    page.locator('[data-island="table"]'),
    page.locator('#week-list'),
    page.locator('#week-cards'),
  ] as const

const expectVisitsInEveryPart = async (page: Page) => {
  await page.goto('/planning')
  for (const part of planningParts(page)) {
    for (const title of VISIT_TITLES) await expect(part.getByText(title)).toBeVisible()
  }
}

/** A visitor opens the page: the three visits in each part, no heading, no building. */
const expectVisitsUnderNoHeading = async (page: Page) => {
  const served = await page.request.get('/planning')
  expect(served.status()).toBe(200)
  expect(await served.text()).not.toMatch(/Harbour House|Mill Court|building/)
  await expectVisitsInEveryPart(page)
  for (const part of planningParts(page)) {
    await expect(part.locator('[data-group-header]')).toHaveCount(0)
  }
  expect(await page.content()).not.toMatch(BUILDINGS)
}

/** API-TABLES-VIEW-RECORDS-028, shared by the @spec and the regression: the app is up. */
const expectPageFollowsTheViewsGroups = async (
  page: Page,
  { createAuthenticatedViewer }: Pick<Readers, 'createAuthenticatedViewer'>
) => {
  // WHEN: a visitor opens the page
  // THEN: each part shows the three visits, with no group heading and no building
  await page.context().clearCookies()
  await expectVisitsUnderNoHeading(page)

  // WHEN: the back office opens it
  // THEN: the visits stand under a heading per building, in the grid and the gallery
  await createAuthenticatedViewer({ email: 'theo.maes-planning@lifts.example' })
  await expectVisitsInEveryPart(page)
  const [grid, , gallery] = planningParts(page)
  for (const part of [grid, gallery]) {
    await expect(part.locator('[data-group-header][data-group="Harbour House"]')).toBeVisible()
    await expect(part.locator('[data-group-header]')).toHaveCount(2)
  }
}

/** The app with no accounts: its visitor, then the same visitor with the crew's password. */
const expectGroupsFollowThePassword = async (page: Page) => {
  // WHEN: its visitor opens the page
  // THEN: she reads the three visits under no heading
  await page.context().clearCookies()
  await expectVisitsUnderNoHeading(page)

  // WHEN: she types the crew's password, which opens the table to her
  await page.goto('/crew')
  await page.getByLabel('Password').fill(CREW_PASSWORD)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('heading', { name: 'The crew room' })).toBeVisible()

  // THEN: she reads the table, so the view is grouped: rows, definition and page
  const week = await visitsThrough(page.request, 'week')
  expect(week.groups).toEqual(BUILDING_GROUPS)
  const definition = await page.request.get('/api/tables/visits/views/week')
  expect((await definition.json()).groupBy).toEqual({ field: 'building', direction: 'asc' })
  await expectVisitsInEveryPart(page)
  await expect(planningParts(page)[0].locator('[data-group-header]')).toHaveCount(2)
}

/** Both engines: what a view serves is the same on each. */
const ENGINES = ['sqlite', 'postgres'] as const

/**
 * Boot options for one engine. An in-process worker keeps the first engine it
 * boots, Postgres in this file, so the SQLite app runs in a process of its own.
 */
const onEngine = (databaseEngine: (typeof ENGINES)[number]) =>
  databaseEngine === 'sqlite' ? { databaseEngine, mode: 'spawn' as const } : { databaseEngine }

test.describe('US-TABLES-VIEWS-PUBLIC: Public View Config', () => {
  test(
    'APP-TABLES-VIEWS-017: a public view that declares no fields is refused, naming the view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a public view with no `fields` at all
      // THEN: the config is refused, and the message names the view and the
      // missing key so the author knows which of their views to fix
      await expect(
        startServerWithSchema(campaignApp({ permissions: { public: true } }, false))
      ).rejects.toThrow(/open_campaigns[\s\S]*fields|fields[\s\S]*open_campaigns/)

      // AND: an empty list is refused the same way — it whitelists nothing, so
      // it cannot stand for "serve these columns"
      await expect(
        startServerWithSchema(campaignApp({ fields: [], permissions: { public: true } }, false))
      ).rejects.toThrow(/open_campaigns[\s\S]*fields|fields[\s\S]*open_campaigns/)

      // AND (control): the same view listing its columns boots, so the refusal
      // is about the missing list and not about `public` itself
      await startServerWithSchema(
        campaignApp({ fields: ['name', 'status'], permissions: { public: true } }, false)
      )
    }
  )

  test(
    'APP-TABLES-VIEWS-018: a public view on a table with row-level read rules is accepted, whether or not its rule names the current user, since the view reads its rows through that rule',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a public view on a table whose rows are scoped by a row rule
      // THEN: the config boots, and a public view with no `fields` is still refused
      await expectPublicViewOnRowRuledTableBoots({ startServerWithSchema })
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-022: on a table whose row rule keeps running campaigns, an anonymous caller lists the public view and receives only the running rows the view keeps, with only its fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the campaign register, its rows readable only while running
      // WHEN: a visitor with no account lists the public view
      // THEN: only the running, enabled campaign, with only the view's fields
      await expectVisitorReadsThroughRowRule({ request, startServerWithSchema, executeQuery })
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-023: on a table whose row rule names the current user, an anonymous caller lists the public view and receives no row, while a signed-in owner receives her own',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the campaign register, each row readable only by its owner
      // WHEN: a visitor with no account, then the owner, lists the public view
      // THEN: the visitor receives no row, the owner exactly her own
      await expectVisitorMatchesNoCurrentUserRow({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-VIEWS-031: a view written as a query that declares permissions, a role list or public, is refused, naming the view and saying what to write instead',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the query view granted to members by a role list
      // THEN: the config is refused with the sentence naming the view and its table
      await expect(
        startServerWithSchema(ledgerWithQueryView({ permissions: { read: ['member'] } }))
      ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)

      // AND: the same view declared public is refused with the same sentence,
      // even though it lists the columns a public view must name
      await expect(
        startServerWithSchema(
          ledgerWithQueryView({ fields: ['status'], permissions: { public: true } })
        )
      ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)

      // AND: a grant open to every signed-in role is refused the same way
      await expect(
        startServerWithSchema(ledgerWithQueryView({ permissions: { read: 'all' } }))
      ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)

      // AND (control): the same view with no permissions block boots, so the
      // refusal is about the grant and not about the query
      await startServerWithSchema(ledgerWithQueryView({}))
    }
  )

  test(
    'APP-TABLES-VIEWS-032: a view written as a query that declares a feed is refused, naming the view and saying what to write instead',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the query view published as a spreadsheet feed
      // THEN: the config is refused with the sentence naming the view and its table
      await expect(
        startServerWithSchema(
          ledgerWithQueryView({
            feed: {
              readAs: 'feeds@ledger.example',
              key: '$env.LEDGER_TOTALS_FEED_KEY',
              formats: ['csv'],
            },
          })
        )
      ).rejects.toThrow(QUERY_VIEW_FEED_REFUSAL)

      // AND (control): the same view with no feed boots
      await startServerWithSchema(ledgerWithQueryView({}))
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-027: a view served to a reader it alone lets in is grouped only by fields it lists, and its rows, its groups and its definition carry no other field; someone who reads the table gets the grouping, as an admin does',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of ENGINES) {
        // GIVEN: the visits, read by the back office, and views grouped by fields they list or not
        await startServerWithSchema(visitsApp, { ...onEngine(databaseEngine), freshDatabase: true })
        await executeQuery(VISIT_ROWS)

        // WHEN: a visitor, a member, the back office and an admin read them
        // THEN: the first two are served the listed fields alone, the others the grouping
        await expectGroupedViewsFollowTheirFields(page, {
          createAuthenticatedMember,
          createAuthenticatedViewer,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-028: a grid, a list and a gallery on a public view grouped by a field it does not list show a visitor its rows under no heading, and someone who reads the table the headings; an app with no accounts shows its visitor the same',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      for (const databaseEngine of ENGINES) {
        // GIVEN: a page whose grid, list and gallery read the visits through the public view grouped by building
        await startServerWithSchema(visitsApp, { ...onEngine(databaseEngine), freshDatabase: true })
        await executeQuery(VISIT_ROWS)

        // WHEN: a visitor, then the back office, opens the page
        // THEN: the visitor reads three visits under no heading, the back office two buildings
        await expectPageFollowsTheViewsGroups(page, { createAuthenticatedViewer })
      }

      // GIVEN: the same page in an app with no accounts
      await startServerWithSchema(visitsWithoutAccounts, {
        env: { CREW_PASSWORD },
        freshDatabase: true,
      })
      await executeQuery(VISIT_ROWS)

      // WHEN: its visitor opens the page, then types the password that opens the table
      // THEN: she reads the visits under no heading, then under a heading per building
      await expectGroupsFollowThePassword(page)
    }
  )

  test(
    'APP-TABLES-VIEWS-PUBLIC-REGRESSION: an author declares a public view and the config refuses the shape it cannot keep',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      // Each step after the first boots its own app on a fresh database.
      const fresh: ServerFixtures['startServerWithSchema'] = (schema, options) =>
        startServerWithSchema(schema, { ...options, freshDatabase: true })

      await test.step('APP-TABLES-VIEWS-017: a public view that declares no fields is refused, naming the view', async () => {
        await expect(
          startServerWithSchema(campaignApp({ permissions: { public: true } }, false))
        ).rejects.toThrow(/open_campaigns[\s\S]*fields|fields[\s\S]*open_campaigns/)
      })

      await test.step('APP-TABLES-VIEWS-031: a view written as a query that declares a role list, all or public is refused', async () => {
        await expect(
          startServerWithSchema(ledgerWithQueryView({ permissions: { read: ['member'] } }))
        ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)
        await expect(
          startServerWithSchema(
            ledgerWithQueryView({ fields: ['status'], permissions: { public: true } })
          )
        ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)
        await expect(
          startServerWithSchema(ledgerWithQueryView({ permissions: { read: 'all' } }))
        ).rejects.toThrow(QUERY_VIEW_GRANT_REFUSAL)
      })

      await test.step('APP-TABLES-VIEWS-032: a view written as a query that declares a feed is refused', async () => {
        await expect(
          startServerWithSchema(
            ledgerWithQueryView({
              feed: {
                readAs: 'feeds@ledger.example',
                key: '$env.LEDGER_TOTALS_FEED_KEY',
                formats: ['csv'],
              },
            })
          )
        ).rejects.toThrow(QUERY_VIEW_FEED_REFUSAL)
      })

      await test.step('Control: the view written as a query with no grant and no feed boots', async () => {
        await fresh(ledgerWithQueryView({}))
      })

      await test.step('APP-TABLES-VIEWS-018: a public view on a table with row-level read rules boots', async () => {
        await expectPublicViewOnRowRuledTableBoots({ startServerWithSchema: fresh })
      })

      await test.step('API-TABLES-VIEW-RECORDS-022: a visitor reads a public view through a row rule naming no one', async () => {
        await expectVisitorReadsThroughRowRule({
          request,
          startServerWithSchema: fresh,
          executeQuery,
        })
      })

      await test.step('API-TABLES-VIEW-RECORDS-023: a visitor matches no row of a rule naming the current user', async () => {
        await expectVisitorMatchesNoCurrentUserRow({
          request,
          startServerWithSchema: fresh,
          executeQuery,
          createAuthenticatedMember,
        })
      })

      await test.step('Control: a public view listing its fields on a table without row rules boots', async () => {
        await fresh(
          campaignApp({ fields: ['name', 'status'], permissions: { public: true } }, false)
        )
      })

      for (const databaseEngine of ENGINES) {
        await test.step(`API-TABLES-VIEW-RECORDS-027: a view serves a reader it alone lets in the fields it lists, its groups and its definition included (${databaseEngine})`, async () => {
          await fresh(visitsApp, onEngine(databaseEngine))
          await executeQuery(VISIT_ROWS)
          await expectGroupedViewsFollowTheirFields(page, {
            createAuthenticatedMember,
            createAuthenticatedViewer,
            createAuthenticatedAdmin,
          })
        })

        await test.step(`API-TABLES-VIEW-RECORDS-028: a page on that view shows a visitor no group heading, and a table reader the headings (${databaseEngine})`, async () => {
          await expectPageFollowsTheViewsGroups(page, { createAuthenticatedViewer })
        })
      }

      await test.step('API-TABLES-VIEW-RECORDS-028: an app with no accounts shows its visitor the same page, and the headings once a password opens the table to her', async () => {
        await fresh(visitsWithoutAccounts, { env: { CREW_PASSWORD } })
        await executeQuery(VISIT_ROWS)
        await expectGroupsFollowThePassword(page)
      })
    }
  )
})
