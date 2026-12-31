/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for row rules that read a grant's role and test membership
 *
 * Source: docs/user-stories/as-developer/tables/permissions/row-level-membership.md
 * User Story: US-TABLES-PERMISSIONS-ROW-LEVEL-MEMBERSHIP
 *
 * Two gaps of the row rule, both met by teams modelling "who is on this
 * project" as data:
 *
 *  - A grant carries a role, but `$currentUser.assignments.<table>` returned
 *    every record granted in the table, whatever the role. A rule could not
 *    say "the projects I manage" apart from "the projects I follow as a
 *    client". The assignment path takes an optional `role`
 *    (`{ kind: assignment, tableSlug, role }`, or
 *    `$currentUser.assignments.<table>.<role>`).
 *  - A rule compared ONE stored value. A field holding several — a
 *    many-to-many relationship, a `user` field with `allowMultiple` — had no
 *    operator. `contains` is membership: the row passes when the field holds
 *    the value, or one of the values of a list. It is never the text match
 *    `contains` means in a page filter, and a field holding one value refuses
 *    it before the app starts.
 *
 * Every door answers a rule the same way, so each criterion reads the list AND
 * a single record: the list asks the database, a single read asks the row in
 * memory, and the two must agree.
 *
 * The fixture is an engineering firm's project desk. Inès Moreau manages the
 * Harbour refit and follows the Quay lighting job as a client; Nadia Benali is
 * a client on the Harbour refit only.
 */

const OPERATOR = {
  email: 'margot.ops@harbourworks.example',
  password: 'MargotOps123!',
  name: 'Margot Lefèvre',
}
const INES = {
  email: 'ines.moreau@harbourworks.example',
  password: 'InesManager123!',
  name: 'Inès Moreau',
}
const NADIA = {
  email: 'nadia.client@quayside.example',
  password: 'NadiaClient123!',
  name: 'Nadia Benali',
}

const deskAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'project-manager' }, { name: 'client' }],
  scopeTables: ['projects', 'teams'],
}

/** The projects of the desk — a scope table, so a grant names its records. */
const projectsTable = {
  id: 1,
  name: 'projects',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
  permissions: { read: ['admin'], create: ['admin'] },
}

/** A request belongs to one project. */
const requestFields = [
  { id: 1, name: 'title', type: 'single-line-text' as const },
  { id: 2, name: 'status', type: 'single-line-text' as const },
  {
    id: 3,
    name: 'project',
    type: 'relationship' as const,
    relatedTable: 'projects',
    relationType: 'many-to-one' as const,
  },
]

/** The structured reference to the projects a person is granted as a project manager. */
const managedProjects = {
  kind: 'currentUser' as const,
  path: { kind: 'assignment' as const, tableSlug: 'projects', role: 'project-manager' },
}

/** The structured reference to every project a person is granted, whatever the role. */
const grantedProjects = {
  kind: 'currentUser' as const,
  path: { kind: 'assignment' as const, tableSlug: 'projects' },
}

/** Create one record as the signed-in operator and return its id. */
async function createRecord(
  request: APIRequestContext,
  table: string,
  fields: Record<string, unknown>
): Promise<string> {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status(), `create ${table} ${JSON.stringify(fields)}`).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Grant an account records of a scope table under a role, as the signed-in operator. */
async function grant(
  request: APIRequestContext,
  access: {
    readonly userId: string
    readonly tableSlug: string
    readonly recordIds: readonly string[]
    readonly role: string
  }
): Promise<void> {
  const minted = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: access.userId,
        table_slug: access.tableSlug,
        record_ids: access.recordIds,
        role: access.role,
      },
    },
  })
  expect(minted.status()).toBe(201)
}

/** The titles the signed-in account lists in `table`, sorted. */
async function titlesListed(request: APIRequestContext, table: string): Promise<string[]> {
  const listed = await request.get(`/api/tables/${table}/records`)
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { title?: string } }>
  }
  return records.map((record) => String(record.fields.title)).toSorted()
}

/** The desk whose request rule names the manager grants of one role, `role`. */
const deskWithRole = (role: string) => ({
  name: 'harbour-desk',
  auth: deskAuth,
  tables: [
    projectsTable,
    {
      id: 2,
      name: 'requests',
      fields: requestFields,
      permissions: { read: ['project-manager', 'client'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'project',
            operator: 'in',
            value: {
              kind: 'currentUser',
              path: { kind: 'assignment', tableSlug: 'projects', role },
            },
          },
        },
      },
    },
  ],
})

/** A desk whose request rule compares the single-value `owner` field with `operator`. */
const deskWithOperator = (operator: 'contains' | 'eq') => ({
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'user' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator, value: '$currentUser.id' } },
      },
    },
  ],
})

// ============================================================================
// Pages and hosted forms answer the rules every other door answers
// (APP-TABLES-ROW-MEMBERSHIP-013 … -016)
//
// The records API answers a rule that follows a relationship, or tests
// membership with `contains`, by looking the matching ids up once per request.
// A server-rendered page and a hosted form judge a row in memory. Each of the
// three rule shapes below must show a member on a bound list, and offer her in
// a hosted form's choices, exactly the rows the records API lists her.
// ============================================================================

/**
 * A harbour desk with one table per rule shape, a page listing each, and a
 * hosted form whose three relationships offer a row of each:
 *
 *  - `entries` — `labels contains 2`, a many-to-many relationship (client-visible entries);
 *  - `projects` — `managers contains $currentUser.id`, a user field holding several people;
 *  - `requests` — `site.client eq $currentUser.id`, a rule one relationship away.
 *
 * Every display field is readable by whoever may read the table, so the form
 * may offer it; which rows each reader sees is the row rule's alone.
 */
const doorsDeskApp = {
  name: 'harbour-doors',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'entries',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
        },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'title', read: 'all' }] },
      rowLevelPermissions: {
        read: { when: { field: 'labels', operator: 'contains', value: 2 } },
      },
    },
    {
      id: 3,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'managers', type: 'user', allowMultiple: true },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'name', read: 'all' }] },
      rowLevelPermissions: {
        read: { when: { field: 'managers', operator: 'contains', value: '$currentUser.id' } },
      },
    },
    {
      id: 4,
      name: 'sites',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'client', type: 'user' },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 5,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'site',
          type: 'relationship',
          relatedTable: 'sites',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'title', read: 'all' }] },
      rowLevelPermissions: {
        read: { when: { field: 'site.client', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    {
      id: 6,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'entry',
          type: 'relationship',
          relatedTable: 'entries',
          relationType: 'many-to-one',
          displayField: 'title',
        },
        {
          id: 3,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 4,
          name: 'request',
          type: 'relationship',
          relatedTable: 'requests',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-visit',
      title: 'Log a site visit',
      access: { require: 'authenticated' },
      submitTo: { table: 'site_visits' },
      fields: [
        { kind: 'table-field', column: 'summary', label: 'Summary', required: true },
        { kind: 'table-field', column: 'entry', label: 'Diary entry' },
        { kind: 'table-field', column: 'project', label: 'Project' },
        { kind: 'table-field', column: 'request', label: 'Request' },
      ],
    },
  ],
  pages: [
    {
      name: 'diary',
      path: '/diary',
      meta: { lang: 'en-GB', title: 'Site diary', description: 'The site diary' },
      components: [
        {
          type: 'list',
          props: { id: 'diary' },
          dataSource: { table: 'entries' },
          children: [{ type: 'text', element: 'h2', content: '$record.title' }],
        },
      ],
    },
    {
      name: 'my-projects',
      path: '/my-projects',
      meta: { lang: 'en-GB', title: 'My projects', description: 'The projects you manage' },
      components: [
        {
          type: 'list',
          props: { id: 'my-projects' },
          dataSource: { table: 'projects' },
          children: [{ type: 'text', element: 'h2', content: '$record.name' }],
        },
      ],
    },
    {
      name: 'my-requests',
      path: '/my-requests',
      meta: { lang: 'en-GB', title: 'My requests', description: 'The requests of your sites' },
      components: [
        {
          type: 'list',
          props: { id: 'my-requests' },
          dataSource: { table: 'requests' },
          children: [{ type: 'text', element: 'h2', content: '$record.title' }],
        },
      ],
    },
  ],
} as const

type DoorsFixtures = { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'signUp' | 'signIn'
>

/**
 * Boot the desk and file its rows as the operator, then sign Inès in. Inès
 * manages the Harbour refit with Nadia and is the client of the North quay;
 * Nadia alone manages the Quay lighting job and is the client of the South
 * basin. One diary entry is labelled client-visible, the other is not.
 */
const bootDoorsDesk = async (f: DoorsFixtures): Promise<void> => {
  await f.startServerWithSchema(doorsDeskApp, { freshDatabase: true })
  const { user: ines } = await f.signUp(INES)
  const { user: nadia } = await f.signUp(NADIA)
  await f.createAuthenticatedAdmin(OPERATOR)
  const safety = await createRecord(f.request, 'labels', { name: 'Safety' })
  const clientVisible = await createRecord(f.request, 'labels', { name: 'Client visible' })
  const internal = await createRecord(f.request, 'labels', { name: 'Internal' })
  expect(clientVisible).toBe('2')
  await createRecord(f.request, 'entries', {
    title: 'Fenders delivered on site',
    labels: [safety, clientVisible],
  })
  await createRecord(f.request, 'entries', {
    title: 'Subcontractor dispute',
    labels: [internal, safety],
  })
  await createRecord(f.request, 'projects', {
    name: 'Harbour refit',
    managers: [nadia.id, ines.id],
  })
  await createRecord(f.request, 'projects', { name: 'Quay lighting', managers: [nadia.id] })
  const north = await createRecord(f.request, 'sites', { name: 'North quay', client: ines.id })
  const south = await createRecord(f.request, 'sites', { name: 'South basin', client: nadia.id })
  await createRecord(f.request, 'requests', { title: 'Order replacement fenders', site: north })
  await createRecord(f.request, 'requests', { title: 'Move the lamp posts', site: south })
  await f.signIn({ email: INES.email, password: INES.password })
}

/** The names the records API lists the signed-in account in `table`, by `field`, sorted. */
async function namesListed(
  request: APIRequestContext,
  table: string,
  field: 'title' | 'name'
): Promise<string[]> {
  const listed = await request.get(`/api/tables/${table}/records`)
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: Record<string, unknown> }>
  }
  return records.map((record) => String(record.fields[field])).toSorted()
}

/**
 * One bound list, read by the signed-in Inès: it draws `shown` and none of
 * `hidden`, and the records API lists her exactly `shown` from that table.
 */
const expectPageListsWhatTheApiLists = async (
  request: APIRequestContext,
  door: {
    readonly path: string
    readonly table: string
    readonly field: 'title' | 'name'
    readonly shown: string
    readonly hidden: string
  }
) => {
  // AND (control): the records API lists her the one row the rule admits
  expect(await namesListed(request, door.table, door.field), door.table).toEqual([door.shown])

  // WHEN: she opens the page listing the table
  const response = await request.get(door.path)
  const html = await response.text()

  // THEN: the page draws that row, and not the row the rule hides
  expect(response.status(), door.path).toBe(200)
  expect(html, door.path).toContain(door.shown)
  expect(html, door.path).not.toContain(door.hidden)
}

/** APP-TABLES-ROW-MEMBERSHIP-013 */
const expectPageListUnderManyToManyContains = async (f: DoorsFixtures) => {
  // GIVEN: the desk, Inès signed in
  await bootDoorsDesk(f)
  // THEN: the diary page draws the client-visible entry, as the records API lists it
  await expectPageListsWhatTheApiLists(f.request, {
    path: '/diary',
    table: 'entries',
    field: 'title',
    shown: 'Fenders delivered on site',
    hidden: 'Subcontractor dispute',
  })
}

/** APP-TABLES-ROW-MEMBERSHIP-014 */
const expectPageListUnderUserListContains = async (f: DoorsFixtures) => {
  // GIVEN: the desk, Inès signed in
  await bootDoorsDesk(f)
  // THEN: "My projects" draws the project naming her among its managers, as the records API lists it
  await expectPageListsWhatTheApiLists(f.request, {
    path: '/my-projects',
    table: 'projects',
    field: 'name',
    shown: 'Harbour refit',
    hidden: 'Quay lighting',
  })
}

/** APP-TABLES-ROW-MEMBERSHIP-015 */
const expectPageListUnderRelationshipChain = async (f: DoorsFixtures) => {
  // GIVEN: the desk, Inès signed in
  await bootDoorsDesk(f)
  // THEN: "My requests" draws the request of the site she is the client of, as the records API lists it
  await expectPageListsWhatTheApiLists(f.request, {
    path: '/my-requests',
    table: 'requests',
    field: 'title',
    shown: 'Order replacement fenders',
    hidden: 'Move the lamp posts',
  })
}

/**
 * The real choices of a hosted form's Select — its empty "no answer" option
 * excluded — read from the listbox its trigger opens, then closed again.
 */
const formChoices = async (page: Page, name: string): Promise<string[]> => {
  await page.locator(`[role="combobox"][data-name="${name}"]`).click()
  const listbox = page.getByRole('listbox')
  await expect(listbox).toBeVisible()
  // The list loads on demand: read it once its options are drawn
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const labels = await listbox
    .locator('[role="option"]:not([data-value=""])')
    .evaluateAll((options) => options.map((option) => (option.textContent ?? '').trim()))
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return labels
}

/** APP-TABLES-ROW-MEMBERSHIP-016 */
const expectHostedFormOffersWhatTheApiLists = async (
  f: DoorsFixtures & { readonly page: Page }
) => {
  // GIVEN: the desk, Inès signed in
  await bootDoorsDesk(f)

  // AND (control): the records API lists her one row of each table
  expect(await namesListed(f.request, 'entries', 'title')).toEqual(['Fenders delivered on site'])
  expect(await namesListed(f.request, 'projects', 'name')).toEqual(['Harbour refit'])
  expect(await namesListed(f.request, 'requests', 'title')).toEqual(['Order replacement fenders'])

  // WHEN: she opens the hosted form logging a site visit
  await f.page.goto('/forms/log-visit')

  // THEN: each relationship offers her exactly that row
  expect(await formChoices(f.page, 'entry')).toEqual(['Fenders delivered on site'])
  expect(await formChoices(f.page, 'project')).toEqual(['Harbour refit'])
  expect(await formChoices(f.page, 'request')).toEqual(['Order replacement fenders'])

  // AND: none of the rows the rules hide from her is anywhere in the page
  const html = await f.page.content()
  expect(html).not.toContain('Subcontractor dispute')
  expect(html).not.toContain('Quay lighting')
  expect(html).not.toContain('Move the lamp posts')
}

/** A rule passing the rows whose `field` does not hold the signed-in person. */
const neqReader = (field: string) => ({
  field,
  operator: 'neq' as const,
  value: '$currentUser.id',
})

/** A rule passing the rows whose `field` holds the signed-in person. */
const ownBy = (field: string) => ({
  field,
  operator: 'eq' as const,
  value: '$currentUser.id',
})

/**
 * Submissions listing people in `people`, their reviewers unless named otherwise,
 * changed by anyone signed in unless `rules` says otherwise.
 */
const submissionsApp = (rules: Readonly<Record<string, unknown>>, people = 'reviewers') => ({
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'submissions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: people, type: 'user' as const, allowMultiple: true },
        { id: 3, name: 'score', type: 'integer' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rowLevelPermissions: rules,
    },
  ],
})

/** Creates four submissions, listing Inès, Inès and Nadia, Nadia, and no one; their ids by title. */
async function seedSubmissions(
  request: APIRequestContext,
  people: { readonly ines: string; readonly nadia: string },
  table = 'submissions',
  field = 'reviewers'
): Promise<Readonly<Record<string, string>>> {
  const ids: Record<string, string> = {}
  for (const [title, reviewers] of [
    ['Reviewed by Inès', [people.ines]],
    ['Reviewed by both', [people.nadia, people.ines]],
    ['Reviewed by Nadia', [people.nadia]],
    ['Reviewed by no one', []],
  ] as const) {
    ids[title] = await createRecord(request, table, { title, [field]: reviewers, score: 1 })
  }
  return ids
}

/** A table of diary entries carrying labels, read under one rule on them. */
const labelledEntries = (
  id: number,
  name: string,
  when: { readonly operator: 'neq' | 'in'; readonly value: string | readonly string[] }
) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'labels',
      type: 'relationship' as const,
      relatedTable: 'labels',
      relationType: 'many-to-many' as const,
    },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: ['admin'],
    update: 'authenticated' as const,
    delete: 'authenticated' as const,
  },
  rowLevelPermissions: { read: { when: { field: 'labels', ...when } } },
})

/** The entries not labelled "Confidential" (label 1), and the ones that are. */
const labelledDiaryApp = {
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
    labelledEntries(2, 'open_entries', { operator: 'neq', value: '1' }),
    labelledEntries(3, 'sealed_entries', { operator: 'in', value: ['1'] }),
  ],
}

/** The notices of the site, read by anyone unless they are labelled "Confidential" (label 1). */
const noticeboardTable = {
  id: 4,
  name: 'notices',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'slug', type: 'single-line-text' as const },
    {
      id: 3,
      name: 'labels',
      type: 'relationship' as const,
      relatedTable: 'labels',
      relationType: 'many-to-many' as const,
    },
  ],
  permissions: { read: 'all' as const, create: ['admin'] },
  rowLevelPermissions: {
    read: { when: { field: 'labels', operator: 'neq' as const, value: '1' } },
  },
}

/** One page per notice with its RSS feed, and a not-found page listing the notices. */
const noticeboardPages = [
  {
    name: 'notice',
    path: '/notices/:slug',
    collection: { table: 'notices', slugField: 'slug' },
    rss: { path: '/notices.xml', title: 'Site notices' },
    meta: { title: '$record.title', description: 'A notice from the site' },
    components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
  },
  {
    name: 'not-found',
    path: '/404',
    meta: { title: 'Page not found', description: 'No page at this address' },
    components: [
      { type: 'text' as const, element: 'h1' as const, content: 'No page here' },
      {
        type: 'list' as const,
        props: { id: 'latest-notices' },
        dataSource: { table: 'notices' },
        children: [{ type: 'text' as const, content: '$record.title' }],
      },
    ],
  },
]

/** The noticeboard on its own. */
const noticeboardApp = {
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [labelledDiaryApp.tables[0]!, { ...noticeboardTable, id: 2 }],
  pages: noticeboardPages,
}

/** Creates four notices, labelled "Confidential", both, "Safety" and nothing, as the operator. */
async function seedNotices(request: APIRequestContext): Promise<void> {
  for (const [title, slug, labels] of [
    ['Quay closed for the inquiry', 'inquiry', ['1']],
    ['Diver rota under review', 'diver-rota', ['2', '1']],
    ['Hard hats beyond the gate', 'hard-hats', ['2']],
    ['Untagged reminder', 'reminder', []],
  ] as const) {
    await createRecord(request, 'notices', { title, slug, labels })
  }
}

/** A visitor reads the one notice labelled otherwise in the feed and on the not-found page. */
async function expectNoticesOfAVisitor(request: APIRequestContext): Promise<void> {
  const visible = 'Hard hats beyond the gate'
  const withheld = ['Quay closed for the inquiry', 'Diver rota under review', 'Untagged reminder']

  // The records API lists her that one notice: the reference both follow
  expect(await titlesListed(request, 'notices')).toEqual([visible])

  const feed = await request.get('/notices.xml')
  expect(feed.status()).toBe(200)
  const missing = await request.get('/no-such-page')
  expect(missing.status()).toBe(404)
  for (const [place, body] of [
    ['feed', await feed.text()],
    ['not-found page', await missing.text()],
  ] as const) {
    expect(body, place).toContain(visible)
    for (const title of withheld) expect(body, place).not.toContain(title)
  }
}

/** Requests read by anyone who does not manage the project they belong to. */
const independentRequestsApp = {
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'managers', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      rowLevelPermissions: { read: { when: neqReader('project.managers') } },
    },
  ],
}

/**
 * The tables of APP-TABLES-ROW-MEMBERSHIP-017 to -021 under names of their own,
 * so the regression reads them on boots it already makes.
 */
const severalValuesTables = [
  ...(
    [
      ['blind_submissions', { read: { when: neqReader('reviewers') } }],
      [
        'guarded_submissions',
        {
          write: { when: neqReader('reviewers') },
          delete: { when: neqReader('reviewers') },
        },
      ],
      [
        'own_submissions_eq',
        { read: { when: { field: 'reviewers', operator: 'eq', value: '$currentUser.id' } } },
      ],
      [
        'own_submissions_in',
        { read: { when: { field: 'reviewers', operator: 'in', value: '$currentUser.id' } } },
      ],
    ] as const
  ).flatMap(([name, rules]) =>
    submissionsApp(rules).tables.map((table) => ({ ...table, name: name as string }))
  ),
  ...submissionsApp({ read: { when: ownBy('parent') } }, 'parent').tables.map((table) => ({
    ...table,
    name: 'own_submissions_parent',
  })),
  ...labelledDiaryApp.tables,
  noticeboardTable,
  ...independentRequestsApp.tables.map((table) => ({
    ...table,
    name: `independent_${table.name}`,
    fields: table.fields.map((field) =>
      'relatedTable' in field ? { ...field, relatedTable: 'independent_projects' } : field
    ),
  })),
].map((table, index) => ({ ...table, id: index + 11 }))

/** The status a member's read, amendment and removal of each record answers, by title. */
const statusesByTitle = async (
  request: APIRequestContext,
  table: string,
  ids: Readonly<Record<string, string>>,
  doors: readonly ('get' | 'patch' | 'delete')[] = ['get']
): Promise<Readonly<Record<string, readonly number[]>>> => {
  const answers: Record<string, readonly number[]> = {}
  for (const [title, id] of Object.entries(ids)) {
    const statuses: number[] = []
    for (const door of doors) {
      const path = `/api/tables/${table}/records/${id}`
      const response =
        door === 'patch'
          ? await request.patch(path, { data: { fields: { title } } })
          : await request[door](path)
      statuses.push(response.status())
    }
    answers[title] = statuses
  }
  return answers
}

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-MEMBERSHIP: Row rules by grant role and membership', () => {
  test(
    'APP-TABLES-ROW-MEMBERSHIP-001: a read rule naming the assignments of one grant role shows only the records of the projects granted under that role',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a desk whose requests are read by the people who manage their
      // project, and whose notes are read by everyone granted their project —
      // the notes are the control that tells the role apart from the grant
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: managedProjects } },
            },
          },
          {
            id: 3,
            name: 'notes',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: grantedProjects } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const lighting = await createRecord(request, 'projects', { name: 'Quay lighting' })
      await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })
      const lightingRequest = await createRecord(request, 'requests', {
        title: 'Move the lamp posts',
        status: 'open',
        project: lighting,
      })
      await createRecord(request, 'notes', { title: 'Refit kickoff', project: refit })
      await createRecord(request, 'notes', { title: 'Lighting survey', project: lighting })

      // AND: Inès manages the refit and follows the lighting job as a client
      const { user: ines } = await signUp(INES)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'project-manager',
      })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [lighting],
        role: 'client',
      })

      // WHEN: Inès signs in and reads the desk
      await signIn({ email: INES.email, password: INES.password })

      // THEN (control): a rule naming every grant shows her both projects' notes
      expect(await titlesListed(request, 'notes')).toEqual(['Lighting survey', 'Refit kickoff'])

      // AND: the rule naming her manager grants lists the refit's request only
      expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])

      // AND: the lighting request, which she reaches only as a client, answers as a missing record
      const single = await request.get(`/api/tables/requests/records/${lightingRequest}`)
      expect(single.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-002: the string form $currentUser.assignments.<table>.<role> narrows a rule to one grant role exactly as the structured form does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the desk, its request rule written as a string template
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'project',
                  operator: 'in',
                  value: '$currentUser.assignments.projects.project-manager',
                },
              },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const lighting = await createRecord(request, 'projects', { name: 'Quay lighting' })
      const refitRequest = await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })
      const lightingRequest = await createRecord(request, 'requests', {
        title: 'Move the lamp posts',
        status: 'open',
        project: lighting,
      })
      const { user: ines } = await signUp(INES)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'project-manager',
      })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [lighting],
        role: 'client',
      })

      // WHEN: Inès signs in and reads the requests
      await signIn({ email: INES.email, password: INES.password })

      // THEN: she lists the request of the project she manages, and only that one
      expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])

      // AND: a single read agrees with the list, both ways
      expect((await request.get(`/api/tables/requests/records/${refitRequest}`)).status()).toBe(200)
      expect((await request.get(`/api/tables/requests/records/${lightingRequest}`)).status()).toBe(
        404
      )
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-003: a write rule naming one grant role lets the project manager amend a request, while a client of the same project reads it and is refused the change',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: requests anyone granted the project reads, and only its manager amends
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: {
              read: ['project-manager', 'client'],
              update: ['project-manager', 'client'],
            },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: grantedProjects } },
              write: { when: { field: 'project', operator: 'in', value: managedProjects } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const fenders = await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })

      // AND: Inès manages the refit; Nadia is a client on it
      const { user: ines } = await signUp(INES)
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'project-manager',
      })
      await grant(request, {
        userId: nadia.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'client',
      })

      // WHEN: Nadia, who reads the request, tries to approve it
      await signIn({ email: NADIA.email, password: NADIA.password })
      expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])
      const refused = await request.patch(`/api/tables/requests/records/${fenders}`, {
        data: { fields: { status: 'approved' } },
      })

      // THEN: the change answers as a missing record, and the request is unchanged
      expect(refused.status()).toBe(404)

      // WHEN: Inès, who manages the project, approves it
      await signIn({ email: INES.email, password: INES.password })
      const approved = await request.patch(`/api/tables/requests/records/${fenders}`, {
        data: { fields: { status: 'approved' } },
      })

      // THEN: the change is accepted and stored
      expect(approved.status()).toBe(200)
      const read = await request.get(`/api/tables/requests/records/${fenders}`)
      expect(((await read.json()) as { fields: { status: string } }).fields.status).toBe('approved')
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-004: a manual automation run applies a rule narrowed to one grant role — the manager approves through it, a client of the same project is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the desk, and an "Approve request" automation any member may start
      // by hand — a manual run acts as the person who started it, under the
      // table's row rules
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: {
              read: ['project-manager', 'client'],
              update: ['project-manager', 'client'],
            },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: grantedProjects } },
              write: { when: { field: 'project', operator: 'in', value: managedProjects } },
            },
          },
        ],
        automations: [
          {
            name: 'approve-request',
            trigger: { type: 'manual', label: 'Approve request', requiredRole: 'member' },
            actions: [
              {
                name: 'approve',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'requests',
                  filter: {
                    conditions: [
                      { field: 'id', operator: 'equals', value: '{{trigger.data.request}}' },
                    ],
                  },
                  data: { status: 'approved' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const fenders = await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })
      const { user: ines } = await signUp(INES)
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'project-manager',
      })
      await grant(request, {
        userId: nadia.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'client',
      })

      // WHEN: Nadia, a client of the project, starts the automation on the request
      await signIn({ email: NADIA.email, password: NADIA.password })
      const byClient = await request.post('/api/automations/approve-request/trigger', {
        data: { request: fenders },
      })

      // THEN: the run records the refusal, and the request stays open
      expect(byClient.status()).toBe(200)
      expect(((await byClient.json()) as { status: string }).status).toBe('failed')
      const stillOpen = await request.get(`/api/tables/requests/records/${fenders}`)
      expect(((await stillOpen.json()) as { fields: { status: string } }).fields.status).toBe(
        'open'
      )

      // WHEN: Inès, who manages the project, starts it
      await signIn({ email: INES.email, password: INES.password })
      const byManager = await request.post('/api/automations/approve-request/trigger', {
        data: { request: fenders },
      })

      // THEN: the run completes and the request is approved
      expect(byManager.status()).toBe(200)
      expect(((await byManager.json()) as { status: string }).status).toBe('completed')
      const approved = await request.get(`/api/tables/requests/records/${fenders}`)
      expect(((await approved.json()) as { fields: { status: string } }).fields.status).toBe(
        'approved'
      )
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-005: a rule naming a grant role the app does not declare is refused by sovrium validate, naming the role',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a desk whose request rule names "project-lead", a role nobody declared,
      // and the same desk naming the declared "project-manager"
      const refusedPath = await createTempConfigFile(
        JSON.stringify(deskWithRole('project-lead')),
        'json'
      )
      const acceptedPath = await createTempConfigFile(
        JSON.stringify(deskWithRole('project-manager')),
        'json'
      )

      try {
        // AND (control): the rule naming a declared role is valid
        const control = await captureCliCommand('validate', [acceptedPath])
        expect(control.exitCode).toBe(0)

        // WHEN: the config naming the undeclared role is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [refusedPath])

        // THEN: it is refused, naming the role and where roles are declared
        expect(exitCode).not.toBe(0)
        const output = `${stdout}\n${stderr}`
        expect(output).toMatch(/project-lead/)
        expect(output).toMatch(/auth\.roles/)
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-006: a read rule `contains` on a many-to-many relationship shows a record linked to the value among others, and hides one not linked to it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a site diary whose entries carry several labels, and whose
      // members read only the entries labelled "Client visible" (label 2)
      await startServerWithSchema({
        name: 'site-diary',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'labels',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
          },
          {
            id: 2,
            name: 'entries',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'labels',
                type: 'relationship' as const,
                relatedTable: 'labels',
                relationType: 'many-to-many' as const,
              },
            ],
            permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
            rowLevelPermissions: {
              read: { when: { field: 'labels', operator: 'contains', value: 2 } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const safety = await createRecord(request, 'labels', { name: 'Safety' })
      const clientVisible = await createRecord(request, 'labels', { name: 'Client visible' })
      const internal = await createRecord(request, 'labels', { name: 'Internal' })
      expect(clientVisible).toBe('2')
      // The client-visible label is the SECOND link of the first entry, so a
      // rule reading one link instead of every link would miss it
      await createRecord(request, 'entries', {
        title: 'Fenders delivered on site',
        labels: [safety, clientVisible],
      })
      const internalEntry = await createRecord(request, 'entries', {
        title: 'Subcontractor dispute',
        labels: [internal, safety],
      })

      // WHEN: a member reads the diary
      await createAuthenticatedMember(NADIA)

      // THEN: she lists the entry labelled client-visible among other labels, and not the other
      expect(await titlesListed(request, 'entries')).toEqual(['Fenders delivered on site'])

      // AND: the internal entry answers as a missing record to a read and to an update
      expect((await request.get(`/api/tables/entries/records/${internalEntry}`)).status()).toBe(404)
      const amended = await request.patch(`/api/tables/entries/records/${internalEntry}`, {
        data: { fields: { title: 'Dispute settled' } },
      })
      expect(amended.status()).toBe(404)

      // AND (control): the operator, whose role bypasses row rules, still reads both
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      expect(await titlesListed(request, 'entries')).toEqual([
        'Fenders delivered on site',
        'Subcontractor dispute',
      ])
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-007: a read rule `contains` one relationship away — the many-to-many teams of the project a brief belongs to — shows the briefs of projects shared with one of the reader’s teams',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: projects shared with several teams, and briefs a reader sees when
      // the brief's project is shared with one of the teams she is granted.
      // The teams are a scope table, keyed by text, so the projects' link to
      // them also rests on APP-TABLES-USERACCESS-025.
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          {
            id: 1,
            name: 'teams',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
            permissions: { read: ['admin'], create: ['admin'] },
          },
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'teams',
                type: 'relationship' as const,
                relatedTable: 'teams',
                relationType: 'many-to-many' as const,
              },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
          {
            id: 3,
            name: 'briefs',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'project.teams',
                  operator: 'contains',
                  value: '$currentUser.assignments.teams',
                },
              },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const structures = await createRecord(request, 'teams', { name: 'Structures' })
      const electrical = await createRecord(request, 'teams', { name: 'Electrical' })
      const marine = await createRecord(request, 'teams', { name: 'Marine works' })
      const refit = await createRecord(request, 'projects', {
        name: 'Harbour refit',
        teams: [structures, electrical],
      })
      const dredging = await createRecord(request, 'projects', {
        name: 'Basin dredging',
        teams: [marine],
      })
      await createRecord(request, 'briefs', {
        title: 'Refit cabling plan',
        status: 'draft',
        project: refit,
      })
      const dredgingBrief = await createRecord(request, 'briefs', {
        title: 'Dredging schedule',
        status: 'draft',
        project: dredging,
      })

      // AND: Inès belongs to the Electrical team — the second team the refit names
      const { user: ines } = await signUp(INES)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'teams',
        recordIds: [electrical],
        role: 'project-manager',
      })

      // WHEN: Inès signs in and lists the briefs
      await signIn({ email: INES.email, password: INES.password })

      // THEN: she sees the refit brief, and not the dredging one
      expect(await titlesListed(request, 'briefs')).toEqual(['Refit cabling plan'])

      // AND: the dredging brief answers as a missing record
      expect((await request.get(`/api/tables/briefs/records/${dredgingBrief}`)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-008: a read rule `contains` on a user field holding several people shows a project to each person it lists, and to no one else',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: projects whose managers are listed on the project itself
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'managers', type: 'user' as const, allowMultiple: true },
            ],
            permissions: { read: 'authenticated' as const },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'managers',
                  operator: 'contains',
                  value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
                },
              },
            },
          },
        ],
      })
      const { user: ines } = await signUp(INES)
      const { user: nadia } = await signUp(NADIA)
      await createAuthenticatedAdmin(OPERATOR)
      await createRecord(request, 'projects', {
        title: 'Harbour refit',
        managers: [nadia.id, ines.id],
      })
      const lighting = await createRecord(request, 'projects', {
        title: 'Quay lighting',
        managers: [nadia.id],
      })

      // WHEN: Inès — the second manager the refit lists — reads the projects
      await signIn({ email: INES.email, password: INES.password })

      // THEN: she lists the refit, and the lighting job answers as a missing record
      expect(await titlesListed(request, 'projects')).toEqual(['Harbour refit'])
      expect((await request.get(`/api/tables/projects/records/${lighting}`)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-009: a read rule `contains` one relationship away — the managers listed on a request’s project — shows the request to each of them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: requests read by every manager listed on their project
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const },
              { id: 2, name: 'managers', type: 'user' as const, allowMultiple: true },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: { read: 'authenticated' as const },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'project.managers',
                  operator: 'contains',
                  value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
                },
              },
            },
          },
        ],
      })
      const { user: ines } = await signUp(INES)
      const { user: nadia } = await signUp(NADIA)
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', {
        name: 'Harbour refit',
        managers: [nadia.id, ines.id],
      })
      const lighting = await createRecord(request, 'projects', {
        name: 'Quay lighting',
        managers: [nadia.id],
      })
      await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })
      const lightingRequest = await createRecord(request, 'requests', {
        title: 'Move the lamp posts',
        status: 'open',
        project: lighting,
      })

      // WHEN: Inès reads the requests
      await signIn({ email: INES.email, password: INES.password })

      // THEN: she lists the request of the project that names her among its
      // managers, and the other answers as a missing record
      expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])
      expect((await request.get(`/api/tables/requests/records/${lightingRequest}`)).status()).toBe(
        404
      )
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-010: a rule `contains` on a field holding one value is refused by sovrium validate, naming the field and saying to use eq',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a desk whose request rule tests membership in "owner", a user
      // field holding one person — and the same rule written with eq
      const refusedPath = await createTempConfigFile(
        JSON.stringify(deskWithOperator('contains')),
        'json'
      )
      const acceptedPath = await createTempConfigFile(
        JSON.stringify(deskWithOperator('eq')),
        'json'
      )

      try {
        // AND (control): the same rule written with eq is valid
        const control = await captureCliCommand('validate', [acceptedPath])
        expect(control.exitCode).toBe(0)

        // WHEN: the rule testing membership in a single-value field is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [refusedPath])

        // THEN: it is refused, naming the field and pointing at eq
        expect(exitCode).not.toBe(0)
        const output = `${stdout}\n${stderr}`
        expect(output).toMatch(/"owner"/)
        expect(output).toMatch(/contains/)
        expect(output).toMatch(/\beq\b/)
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-011: on SQLite, a read rule `contains` on a many-to-many relationship shows and hides the same records as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: the multi-project tasks of APP-TABLES-ROW-MEMBERSHIP-006, on SQLite
      await startServerWithSchema(
        {
          name: 'harbour-desk',
          auth: deskAuth,
          tables: [
            projectsTable,
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'projects',
                  type: 'relationship' as const,
                  relatedTable: 'projects',
                  relationType: 'many-to-many' as const,
                },
              ],
              permissions: { read: ['project-manager', 'client'] },
              rowLevelPermissions: {
                read: {
                  when: { field: 'projects', operator: 'contains', value: grantedProjects },
                },
              },
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const lighting = await createRecord(request, 'projects', { name: 'Quay lighting' })
      const dredging = await createRecord(request, 'projects', { name: 'Basin dredging' })
      const craneTask = await createRecord(request, 'tasks', {
        title: 'Book the crane for both sites',
        projects: [refit, lighting],
      })
      const dredgingTask = await createRecord(request, 'tasks', {
        title: 'Sample the basin silt',
        projects: [dredging],
      })
      const { user: ines } = await signUp(INES)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [lighting],
        role: 'client',
      })

      // WHEN: Inès signs in and reads the tasks
      await signIn({ email: INES.email, password: INES.password })

      // THEN: the list and a single read agree — the crane task is hers, the dredging task is not
      expect(await titlesListed(request, 'tasks')).toEqual(['Book the crane for both sites'])
      expect((await request.get(`/api/tables/tasks/records/${craneTask}`)).status()).toBe(200)
      expect((await request.get(`/api/tables/tasks/records/${dredgingTask}`)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-012: a read rule `contains` on a many-to-many relationship to a scope table, with the reader’s grants as the list, shows a task linked to one of her projects and hides one linked to none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: tasks that can span several projects, read by anyone granted
      // one of the projects a task is linked to — on PostgreSQL, where the
      // projects are keyed by text because they are a scope table (the link
      // itself rests on APP-TABLES-USERACCESS-025)
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'projects',
                type: 'relationship' as const,
                relatedTable: 'projects',
                relationType: 'many-to-many' as const,
              },
            ],
            permissions: { read: ['project-manager', 'client'], update: ['project-manager'] },
            rowLevelPermissions: {
              read: { when: { field: 'projects', operator: 'contains', value: grantedProjects } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const lighting = await createRecord(request, 'projects', { name: 'Quay lighting' })
      const dredging = await createRecord(request, 'projects', { name: 'Basin dredging' })
      await createRecord(request, 'tasks', {
        title: 'Book the crane for both sites',
        projects: [refit, lighting],
      })
      const dredgingTask = await createRecord(request, 'tasks', {
        title: 'Sample the basin silt',
        projects: [dredging],
      })

      // AND: Inès is granted the lighting job only — not the first project the
      // crane task names, so a rule reading one link instead of all would miss it
      const { user: ines } = await signUp(INES)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [lighting],
        role: 'project-manager',
      })

      // WHEN: Inès signs in and lists the tasks
      await signIn({ email: INES.email, password: INES.password })

      // THEN: she sees the task linked to her project among others, and not the dredging task
      expect(await titlesListed(request, 'tasks')).toEqual(['Book the crane for both sites'])

      // AND: the dredging task answers as a missing record to a read and to an update
      expect((await request.get(`/api/tables/tasks/records/${dredgingTask}`)).status()).toBe(404)
      const amended = await request.patch(`/api/tables/tasks/records/${dredgingTask}`, {
        data: { fields: { title: 'Skip the silt samples' } },
      })
      expect(amended.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-REGRESSION: a project desk scopes its records by grant role and by membership, on every door',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signUp,
      signIn,
      signOut,
    }) => {
      test.setTimeout(240_000)

      // -017 to -021, on a boot carrying `severalValuesTables`, left signed in as Inès
      const walkSeveralValues = async (ines: string, dialect: string) => {
        const { user: nadia } = await signUp(NADIA)
        const people = { ines, nadia: nadia.id }
        const every = ['get', 'patch', 'delete'] as const
        const hidden = [404, 404, 404]
        const shown = [200, 200, 204]

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-017: a neq read rule hides a submission from each person it lists, and one listing no one (${dialect})`, async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const ids = await seedSubmissions(request, people, 'blind_submissions')
          await signIn({ email: INES.email, password: INES.password })
          expect(await titlesListed(request, 'blind_submissions')).toEqual(['Reviewed by Nadia'])
          expect(await statusesByTitle(request, 'blind_submissions', ids, every)).toEqual({
            'Reviewed by Inès': hidden,
            'Reviewed by both': hidden,
            'Reviewed by Nadia': shown,
            'Reviewed by no one': hidden,
          })
        })

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-018: neq write and delete rules keep each person listed from changing a submission she reads (${dialect})`, async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const ids = await seedSubmissions(request, people, 'guarded_submissions')
          await signIn({ email: INES.email, password: INES.password })
          expect(await statusesByTitle(request, 'guarded_submissions', ids, every)).toEqual({
            'Reviewed by Inès': [200, 404, 404],
            'Reviewed by both': [200, 404, 404],
            'Reviewed by Nadia': shown,
            'Reviewed by no one': [200, 404, 404],
          })
        })

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-019: an eq or in read rule shows a submission to each person it lists (${dialect})`, async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const seeded: Record<string, Readonly<Record<string, string>>> = {}
          for (const [table, field] of [
            ['own_submissions_eq', 'reviewers'],
            ['own_submissions_in', 'reviewers'],
            ['own_submissions_parent', 'parent'],
          ] as const) {
            seeded[table] = await seedSubmissions(request, people, table, field)
          }
          await signIn({ email: INES.email, password: INES.password })
          for (const [table, ids] of Object.entries(seeded)) {
            expect(await titlesListed(request, table), table).toEqual([
              'Reviewed by Inès',
              'Reviewed by both',
            ])
            expect(await statusesByTitle(request, table, ids), table).toEqual({
              'Reviewed by Inès': [200],
              'Reviewed by both': [200],
              'Reviewed by Nadia': [404],
              'Reviewed by no one': [404],
            })
          }
        })

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-020: a rule on a many-to-many compares its links, neq and in, on every door (${dialect})`, async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          for (const name of ['Confidential', 'Safety']) {
            await createRecord(request, 'labels', { name })
          }
          for (const [table, confidential, safetyOnly] of [
            ['open_entries', hidden, shown],
            ['sealed_entries', shown, hidden],
          ] as const) {
            await signIn({ email: OPERATOR.email, password: OPERATOR.password })
            const ids: Record<string, string> = {}
            for (const [title, labels] of [
              ['Accident report', ['1']],
              ['Audit visit', ['2', '1']],
              ['Fire drill', ['2']],
              ['Unlabelled entry', []],
            ] as const) {
              ids[title] = await createRecord(request, table, { title, labels })
            }
            await signIn({ email: INES.email, password: INES.password })
            expect(await titlesListed(request, table), table).toEqual(
              table === 'open_entries' ? ['Fire drill'] : ['Accident report', 'Audit visit']
            )
            expect(await statusesByTitle(request, table, ids, every), table).toEqual({
              'Accident report': confidential,
              'Audit visit': confidential,
              'Fire drill': safetyOnly,
              'Unlabelled entry': hidden,
            })
          }
        })

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-021: a neq rule one relationship away hides the requests of a project she manages, or nobody does (${dialect})`, async () => {
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          const ids: Record<string, string> = {}
          for (const [title, managers] of [
            ['Extend the crane hire', [people.nadia, people.ines]],
            ['Repaint the bollards', [people.nadia]],
            ['Survey the old slipway', []],
          ] as const) {
            const project = await createRecord(request, 'independent_projects', {
              name: `Project of: ${title}`,
              managers,
            })
            ids[title] = await createRecord(request, 'independent_requests', { title, project })
          }
          await signIn({ email: INES.email, password: INES.password })
          expect(await titlesListed(request, 'independent_requests')).toEqual([
            'Repaint the bollards',
          ])
          expect(await statusesByTitle(request, 'independent_requests', ids)).toEqual({
            'Extend the crane hire': [404],
            'Repaint the bollards': [200],
            'Survey the old slipway': [404],
          })
        })

        await test.step(`APP-TABLES-ROW-MEMBERSHIP-022: an RSS feed and the app’s own not-found page follow a neq rule on a many-to-many (${dialect})`, async () => {
          // -020 has created the two labels
          await signIn({ email: OPERATOR.email, password: OPERATOR.password })
          await seedNotices(request)
          await signOut()
          await expectNoticesOfAVisitor(request)
        })
      }

      // GIVEN: the project desk — requests scoped by the manager grants, notes
      // by every grant, and a manual approval that runs as its starter
      await startServerWithSchema({
        name: 'harbour-desk',
        auth: deskAuth,
        tables: [
          projectsTable,
          {
            id: 2,
            name: 'requests',
            fields: requestFields,
            permissions: {
              read: ['project-manager', 'client'],
              update: ['project-manager', 'client'],
            },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: grantedProjects } },
              write: { when: { field: 'project', operator: 'in', value: managedProjects } },
            },
          },
          {
            id: 3,
            name: 'decisions',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: { when: { field: 'project', operator: 'in', value: managedProjects } },
            },
          },
          {
            id: 4,
            name: 'handovers',
            fields: requestFields,
            permissions: { read: ['project-manager', 'client'] },
            rowLevelPermissions: {
              read: {
                when: {
                  field: 'project',
                  operator: 'in',
                  value: '$currentUser.assignments.projects.project-manager',
                },
              },
            },
          },
        ],
        automations: [
          {
            name: 'approve-request',
            trigger: { type: 'manual', label: 'Approve request', requiredRole: 'member' },
            actions: [
              {
                name: 'approve',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'requests',
                  filter: {
                    conditions: [
                      { field: 'id', operator: 'equals', value: '{{trigger.data.request}}' },
                    ],
                  },
                  data: { status: 'approved' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(OPERATOR)
      const refit = await createRecord(request, 'projects', { name: 'Harbour refit' })
      const lighting = await createRecord(request, 'projects', { name: 'Quay lighting' })
      const fenders = await createRecord(request, 'requests', {
        title: 'Order replacement fenders',
        status: 'open',
        project: refit,
      })
      await createRecord(request, 'decisions', { title: 'Refit budget signed', project: refit })
      const lightingDecision = await createRecord(request, 'decisions', {
        title: 'Lamp model chosen',
        project: lighting,
      })
      await createRecord(request, 'handovers', { title: 'Refit handover', project: refit })
      await createRecord(request, 'handovers', { title: 'Lighting handover', project: lighting })
      const { user: ines } = await signUp(INES)
      const { user: nadia } = await signUp(NADIA)
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'project-manager',
      })
      await grant(request, {
        userId: ines.id,
        tableSlug: 'projects',
        recordIds: [lighting],
        role: 'client',
      })
      await grant(request, {
        userId: nadia.id,
        tableSlug: 'projects',
        recordIds: [refit],
        role: 'client',
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-001: a rule naming the manager grants shows the managed project only', async () => {
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'decisions')).toEqual(['Refit budget signed'])
        expect(
          (await request.get(`/api/tables/decisions/records/${lightingDecision}`)).status()
        ).toBe(404)
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-002: the string form narrows to the same role', async () => {
        expect(await titlesListed(request, 'handovers')).toEqual(['Refit handover'])
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-003: a client reads the request and is refused the change', async () => {
        await signIn({ email: NADIA.email, password: NADIA.password })
        expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])
        const refused = await request.patch(`/api/tables/requests/records/${fenders}`, {
          data: { fields: { status: 'approved' } },
        })
        expect(refused.status()).toBe(404)
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-004: the manual approval is refused to the client and runs for the manager', async () => {
        const byClient = await request.post('/api/automations/approve-request/trigger', {
          data: { request: fenders },
        })
        expect(((await byClient.json()) as { status: string }).status).toBe('failed')
        await signIn({ email: INES.email, password: INES.password })
        const byManager = await request.post('/api/automations/approve-request/trigger', {
          data: { request: fenders },
        })
        expect(((await byManager.json()) as { status: string }).status).toBe('completed')
        const approved = await request.get(`/api/tables/requests/records/${fenders}`)
        expect(((await approved.json()) as { fields: { status: string } }).fields.status).toBe(
          'approved'
        )
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-005: an undeclared grant role is refused by sovrium validate', async () => {
        const refusedPath = await createTempConfigFile(
          JSON.stringify({
            name: 'harbour-desk',
            auth: deskAuth,
            tables: [
              projectsTable,
              {
                id: 2,
                name: 'requests',
                fields: requestFields,
                permissions: { read: ['project-manager', 'client'] },
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'project',
                      operator: 'in',
                      value: '$currentUser.assignments.projects.project-lead',
                    },
                  },
                },
              },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [refusedPath])
          expect(exitCode).not.toBe(0)
          expect(`${stdout}\n${stderr}`).toMatch(/project-lead/)
        } finally {
          await cleanupTempConfigFile(refusedPath)
        }
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-010: contains on a single-value field is refused by sovrium validate', async () => {
        const refusedPath = await createTempConfigFile(
          JSON.stringify({
            name: 'harbour-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'requests',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'owner', type: 'user' },
                ],
                permissions: { read: 'authenticated' },
                rowLevelPermissions: {
                  read: {
                    when: { field: 'owner', operator: 'contains', value: '$currentUser.id' },
                  },
                },
              },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [refusedPath])
          expect(exitCode).not.toBe(0)
          expect(`${stdout}\n${stderr}`).toMatch(/"owner"/)
        } finally {
          await cleanupTempConfigFile(refusedPath)
        }
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-006: contains on a many-to-many shows the entry labelled with the value', async () => {
        await startServerWithSchema(
          {
            name: 'site-diary',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            tables: [
              {
                id: 1,
                name: 'labels',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
              },
              {
                id: 2,
                name: 'entries',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'labels',
                    type: 'relationship' as const,
                    relatedTable: 'labels',
                    relationType: 'many-to-many' as const,
                  },
                ],
                permissions: { read: 'authenticated' as const },
                rowLevelPermissions: {
                  read: { when: { field: 'labels', operator: 'contains', value: 2 } },
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(OPERATOR)
        const safety = await createRecord(request, 'labels', { name: 'Safety' })
        const clientVisible = await createRecord(request, 'labels', { name: 'Client visible' })
        await createRecord(request, 'entries', {
          title: 'Fenders delivered on site',
          labels: [safety, clientVisible],
        })
        const internalEntry = await createRecord(request, 'entries', {
          title: 'Subcontractor dispute',
          labels: [safety],
        })
        await createAuthenticatedMember(NADIA)
        expect(await titlesListed(request, 'entries')).toEqual(['Fenders delivered on site'])
        expect((await request.get(`/api/tables/entries/records/${internalEntry}`)).status()).toBe(
          404
        )
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-007: contains one relationship away follows the project’s teams', async () => {
        await startServerWithSchema(
          {
            name: 'harbour-desk',
            auth: deskAuth,
            tables: [
              {
                id: 1,
                name: 'teams',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
              },
              {
                id: 2,
                name: 'projects',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'teams',
                    type: 'relationship' as const,
                    relatedTable: 'teams',
                    relationType: 'many-to-many' as const,
                  },
                ],
              },
              {
                id: 3,
                name: 'briefs',
                fields: requestFields,
                permissions: { read: ['project-manager', 'client'] },
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'project.teams',
                      operator: 'contains',
                      value: '$currentUser.assignments.teams',
                    },
                  },
                },
              },
            ],
          },
          { freshDatabase: true, databaseEngine: 'postgres' }
        )
        await createAuthenticatedAdmin(OPERATOR)
        const structures = await createRecord(request, 'teams', { name: 'Structures' })
        const electrical = await createRecord(request, 'teams', { name: 'Electrical' })
        const refitProject = await createRecord(request, 'projects', {
          name: 'Harbour refit',
          teams: [structures, electrical],
        })
        const dredging = await createRecord(request, 'projects', {
          name: 'Basin dredging',
          teams: [structures],
        })
        await createRecord(request, 'briefs', {
          title: 'Refit cabling plan',
          project: refitProject,
        })
        await createRecord(request, 'briefs', { title: 'Dredging schedule', project: dredging })
        const { user: electrician } = await signUp(INES)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await grant(request, {
          userId: electrician.id,
          tableSlug: 'teams',
          recordIds: [electrical],
          role: 'project-manager',
        })
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'briefs')).toEqual(['Refit cabling plan'])
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-008: contains on a user field holding several people', async () => {
        await startServerWithSchema(
          {
            name: 'harbour-desk',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const },
                  { id: 2, name: 'managers', type: 'user' as const, allowMultiple: true },
                ],
                permissions: { read: 'authenticated' as const },
                rowLevelPermissions: {
                  read: {
                    when: { field: 'managers', operator: 'contains', value: '$currentUser.id' },
                  },
                },
              },
              {
                id: 2,
                name: 'requests',
                fields: requestFields,
                permissions: { read: 'authenticated' as const },
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'project.managers',
                      operator: 'contains',
                      value: '$currentUser.id',
                    },
                  },
                },
              },
            ],
          },
          { freshDatabase: true, databaseEngine: 'postgres' }
        )
        const { user: manager } = await signUp(INES)
        const { user: other } = await signUp(NADIA)
        await createAuthenticatedAdmin(OPERATOR)
        const shared = await createRecord(request, 'projects', {
          title: 'Harbour refit',
          managers: [other.id, manager.id],
        })
        const alone = await createRecord(request, 'projects', {
          title: 'Quay lighting',
          managers: [other.id],
        })
        await createRecord(request, 'requests', {
          title: 'Order replacement fenders',
          project: shared,
        })
        await createRecord(request, 'requests', { title: 'Move the lamp posts', project: alone })
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'projects')).toEqual(['Harbour refit'])
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-009: contains one relationship away on the project’s managers', async () => {
        expect(await titlesListed(request, 'requests')).toEqual(['Order replacement fenders'])
      })

      let inesId = ''

      await test.step('APP-TABLES-ROW-MEMBERSHIP-012: on PostgreSQL, contains on a many-to-many to a scope table with the reader’s grants', async () => {
        await startServerWithSchema(
          {
            name: 'harbour-desk',
            auth: deskAuth,
            tables: [
              projectsTable,
              {
                id: 2,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'projects',
                    type: 'relationship' as const,
                    relatedTable: 'projects',
                    relationType: 'many-to-many' as const,
                  },
                ],
                permissions: { read: ['project-manager', 'client'] },
                rowLevelPermissions: {
                  read: {
                    when: { field: 'projects', operator: 'contains', value: grantedProjects },
                  },
                },
              },
              ...severalValuesTables,
            ],
            pages: noticeboardPages,
          },
          { freshDatabase: true, databaseEngine: 'postgres' }
        )
        await createAuthenticatedAdmin(OPERATOR)
        const refitProject = await createRecord(request, 'projects', { name: 'Harbour refit' })
        const lightingProject = await createRecord(request, 'projects', { name: 'Quay lighting' })
        const dredgingProject = await createRecord(request, 'projects', { name: 'Basin dredging' })
        await createRecord(request, 'tasks', {
          title: 'Book the crane for both sites',
          projects: [refitProject, lightingProject],
        })
        await createRecord(request, 'tasks', {
          title: 'Sample the basin silt',
          projects: [dredgingProject],
        })
        const { user: reader } = await signUp(INES)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await grant(request, {
          userId: reader.id,
          tableSlug: 'projects',
          recordIds: [lightingProject],
          role: 'client',
        })
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'tasks')).toEqual(['Book the crane for both sites'])
        inesId = reader.id
      })

      await walkSeveralValues(inesId, 'postgres')

      await test.step('APP-TABLES-ROW-MEMBERSHIP-011: on SQLite, the same many-to-many rule shows the same tasks', async () => {
        await startServerWithSchema(
          {
            name: 'harbour-desk',
            auth: deskAuth,
            tables: [
              projectsTable,
              {
                id: 2,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'projects',
                    type: 'relationship' as const,
                    relatedTable: 'projects',
                    relationType: 'many-to-many' as const,
                  },
                ],
                permissions: { read: ['project-manager', 'client'] },
                rowLevelPermissions: {
                  read: {
                    when: { field: 'projects', operator: 'contains', value: grantedProjects },
                  },
                },
              },
              ...severalValuesTables,
            ],
            pages: noticeboardPages,
          },
          { freshDatabase: true, databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin(OPERATOR)
        const refitProject = await createRecord(request, 'projects', { name: 'Harbour refit' })
        const lightingProject = await createRecord(request, 'projects', { name: 'Quay lighting' })
        await createRecord(request, 'tasks', {
          title: 'Book the crane for both sites',
          projects: [refitProject, lightingProject],
        })
        await createRecord(request, 'tasks', {
          title: 'Sample the basin silt',
          projects: [refitProject],
        })
        const { user: reader } = await signUp(INES)
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await grant(request, {
          userId: reader.id,
          tableSlug: 'projects',
          recordIds: [lightingProject],
          role: 'client',
        })
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'tasks')).toEqual(['Book the crane for both sites'])
        inesId = reader.id
      })

      await walkSeveralValues(inesId, 'sqlite')

      // Pages and a hosted form, on a desk of their own
      const desk = { request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }

      await test.step('APP-TABLES-ROW-MEMBERSHIP-013: the diary page draws the client-visible entry', async () => {
        await expectPageListUnderManyToManyContains(desk)
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-014: "My projects" draws the project naming her', async () => {
        await expectPageListUnderUserListContains(desk)
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-015: "My requests" draws the request of her site', async () => {
        await expectPageListUnderRelationshipChain(desk)
      })

      await test.step('APP-TABLES-ROW-MEMBERSHIP-016: the visit form offers the rows the records API lists her', async () => {
        await expectHostedFormOffersWhatTheApiLists({ ...desk, page })
      })
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-013: a page list over a table whose read rule is contains on a many-to-many relationship draws the records the records API lists the same member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a site diary whose members read only the client-visible entries
      // WHEN: Inès, a member, opens the diary page
      // THEN: it draws the client-visible entry and not the other, as the records API lists them
      await expectPageListUnderManyToManyContains({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-014: a page list over a table whose read rule is contains on a user field holding several people draws the records the records API lists the same member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: projects read by each manager they list
      // WHEN: Inès opens "My projects"
      // THEN: it draws the project naming her and not the other, as the records API lists them
      await expectPageListUnderUserListContains({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-015: a page list over a table whose read rule follows a relationship draws the records the records API lists the same member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: requests read by the client of their site, one relationship away
      // WHEN: Inès opens "My requests"
      // THEN: it draws the request of her site and not the other, as the records API lists them
      await expectPageListUnderRelationshipChain({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
    }
  )

  test(
    'APP-TABLES-ROW-MEMBERSHIP-016: a hosted form offers a member, in each relationship choice, the records the records API lists her under a contains rule and under a rule that follows a relationship',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: a site-visit form linking a diary entry, a project and a request,
      // each table read under one of the three rule shapes
      // WHEN: Inès opens the form
      // THEN: each choice list offers the one row the records API lists her, and nothing hidden
      await expectHostedFormOffersWhatTheApiLists({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        signUp,
        signIn,
      })
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // `eq`, `in` and `neq` on a field holding several values (-017 .. -021)
  //
  // `eq` and `in` pass a row whose field holds at least one of the values, as
  // `contains` does; `neq` passes a row whose field holds something and none
  // of them. An empty field satisfies no operator, `neq` included, as on a
  // field holding one value (APP-TABLES-ROW-LEVEL-038). The list answers in
  // SQL and the other doors in memory, so every criterion reads both.
  // ───────────────────────────────────────────────────────────────────────────

  eachDialect('a field holding several values', (dialect) => {
    test(
      'APP-TABLES-ROW-MEMBERSHIP-017: a read rule `neq` on a user field holding several people hides a submission from each person it lists, alone or among others, on the list, a single read, an update and a delete, and hides one listing no one',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
        // GIVEN: submissions a reviewer may read, amend and delete, except the
        // ones that list her among their reviewers
        await startServerWithSchema(submissionsApp({ read: { when: neqReader('reviewers') } }), {
          databaseEngine: dialect,
        })
        const { user: ines } = await signUp(INES)
        const { user: nadia } = await signUp(NADIA)
        await createAuthenticatedAdmin(OPERATOR)
        const ids = await seedSubmissions(request, { ines: ines.id, nadia: nadia.id })

        // WHEN: Inès signs in
        await signIn({ email: INES.email, password: INES.password })

        // THEN: she lists the one submission reviewed by someone else only
        expect(await titlesListed(request, 'submissions')).toEqual(['Reviewed by Nadia'])

        // AND: a single read, an update and a delete answer as the list does:
        // the shown one is hers to open and amend, the three others answer 404
        const answers: Record<string, readonly number[]> = {}
        for (const [title, id] of Object.entries(ids)) {
          const path = `/api/tables/submissions/records/${id}`
          const read = await request.get(path)
          const amended = await request.patch(path, { data: { fields: { score: 9 } } })
          const removed = title === 'Reviewed by Nadia' ? undefined : await request.delete(path)
          answers[title] = [read, amended, removed].flatMap((r) => (r ? [r.status()] : []))
        }
        expect(answers).toEqual({
          'Reviewed by Inès': [404, 404, 404],
          'Reviewed by both': [404, 404, 404],
          'Reviewed by Nadia': [200, 200],
          'Reviewed by no one': [404, 404, 404],
        })

        // AND: the operator finds the three hidden submissions still there, their
        // score untouched
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        for (const title of ['Reviewed by Inès', 'Reviewed by both', 'Reviewed by no one']) {
          const kept = await request.get(`/api/tables/submissions/records/${ids[title]}`)
          expect(kept.status(), title).toBe(200)
          const { fields } = (await kept.json()) as { fields: { score: number } }
          expect(fields.score, title).toBe(1)
        }
      }
    )

    test(
      'APP-TABLES-ROW-MEMBERSHIP-018: write and delete rules `neq` on a user field holding several people keep each person it lists from amending or deleting a submission she reads, and let a person it does not list do both',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
        // GIVEN: submissions everyone signed in reads, and nobody amends or
        // deletes when the submission lists her among its reviewers
        await startServerWithSchema(
          submissionsApp({
            write: { when: neqReader('reviewers') },
            delete: { when: neqReader('reviewers') },
          }),
          { databaseEngine: dialect }
        )
        const { user: ines } = await signUp(INES)
        const { user: nadia } = await signUp(NADIA)
        await createAuthenticatedAdmin(OPERATOR)
        const ids = await seedSubmissions(request, { ines: ines.id, nadia: nadia.id })

        // WHEN: Inès, who lists all four (control), amends then deletes each
        await signIn({ email: INES.email, password: INES.password })
        expect(await titlesListed(request, 'submissions')).toEqual([
          'Reviewed by Inès',
          'Reviewed by Nadia',
          'Reviewed by both',
          'Reviewed by no one',
        ])
        const answers: Record<string, readonly number[]> = {}
        for (const [title, id] of Object.entries(ids)) {
          const path = `/api/tables/submissions/records/${id}`
          const amended = await request.patch(path, { data: { fields: { score: 9 } } })
          const removed = await request.delete(path)
          answers[title] = [amended.status(), removed.status()]
        }

        // THEN: only the submission listing someone else alone is hers to change
        expect(answers).toEqual({
          'Reviewed by Inès': [404, 404],
          'Reviewed by both': [404, 404],
          'Reviewed by Nadia': [200, 204],
          'Reviewed by no one': [404, 404],
        })
      }
    )

    test(
      'APP-TABLES-ROW-MEMBERSHIP-019: a read rule `eq` or `in` on a user field holding several people shows a submission to each person it lists, alone or among others, as `contains` does, whatever the field is called',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
        for (const [operator, field] of [
          ['eq', 'reviewers'],
          ['in', 'reviewers'],
          ['eq', 'parent'],
        ] as const) {
          // GIVEN: submissions read by the people they list in this field, the
          // rule written with this operator
          await startServerWithSchema(
            submissionsApp(
              { read: { when: { field, operator, value: '$currentUser.id' } } },
              field
            ),
            { databaseEngine: dialect, freshDatabase: true }
          )
          const { user: ines } = await signUp(INES)
          const { user: nadia } = await signUp(NADIA)
          await createAuthenticatedAdmin(OPERATOR)
          const people = { ines: ines.id, nadia: nadia.id }
          const ids = await seedSubmissions(request, people, 'submissions', field)
          const rule = `${operator} on ${field}`

          // WHEN: Inès signs in
          await signIn({ email: INES.email, password: INES.password })

          // THEN: she lists the two submissions naming her, alone or with Nadia
          expect(await titlesListed(request, 'submissions'), rule).toEqual([
            'Reviewed by Inès',
            'Reviewed by both',
          ])

          // AND: a single read of each answers as the list does
          const answers: Record<string, number> = {}
          for (const [title, id] of Object.entries(ids)) {
            answers[title] = (await request.get(`/api/tables/submissions/records/${id}`)).status()
          }
          expect(answers, rule).toEqual({
            'Reviewed by Inès': 200,
            'Reviewed by both': 200,
            'Reviewed by Nadia': 404,
            'Reviewed by no one': 404,
          })
        }
      }
    )

    test(
      'APP-TABLES-ROW-MEMBERSHIP-020: a read rule on a many-to-many relationship compares its links: `neq` hides an entry linked to the record, alone or among others, and one with no link, and `in` shows exactly the entries linked to it, on the list, a single read, an update and a delete',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
        // GIVEN: a site diary whose entries carry labels, "Confidential" being
        // label 1: the crew reads the entries not labelled so, and a second
        // table of the same entries only the ones labelled so
        await startServerWithSchema(labelledDiaryApp, { databaseEngine: dialect })
        await signUp(INES)
        await createAuthenticatedAdmin(OPERATOR)
        for (const name of ['Confidential', 'Safety']) {
          await createRecord(request, 'labels', { name })
        }
        const ids: Record<string, Record<string, string>> = { open_entries: {}, sealed_entries: {} }
        for (const [table, entries] of Object.entries(ids)) {
          for (const [title, labels] of [
            ['Accident report', ['1']],
            ['Audit visit', ['2', '1']],
            ['Fire drill', ['2']],
            ['Unlabelled entry', []],
          ] as const) {
            entries[title] = await createRecord(request, table, { title, labels })
          }
        }

        // WHEN: Inès signs in and reads both tables
        await signIn({ email: INES.email, password: INES.password })

        // THEN: the first lists the one entry labelled otherwise only, the
        // second the two entries labelled "Confidential"
        expect({
          open: await titlesListed(request, 'open_entries'),
          sealed: await titlesListed(request, 'sealed_entries'),
        }).toEqual({ open: ['Fire drill'], sealed: ['Accident report', 'Audit visit'] })

        // AND: a single read, an update and a delete answer as each list does
        const answersOf = async (table: string): Promise<Record<string, readonly number[]>> => {
          const answers: Record<string, readonly number[]> = {}
          for (const [title, id] of Object.entries(ids[table] ?? {})) {
            const path = `/api/tables/${table}/records/${id}`
            const read = await request.get(path)
            const amended = await request.patch(path, { data: { fields: { title } } })
            const removed = await request.delete(path)
            answers[title] = [read.status(), amended.status(), removed.status()]
          }
          return answers
        }
        const hidden = [404, 404, 404]
        const shown = [200, 200, 204]
        expect({
          open: await answersOf('open_entries'),
          sealed: await answersOf('sealed_entries'),
        }).toEqual({
          open: {
            'Accident report': hidden,
            'Audit visit': hidden,
            'Fire drill': shown,
            'Unlabelled entry': hidden,
          },
          sealed: {
            'Accident report': shown,
            'Audit visit': shown,
            'Fire drill': hidden,
            'Unlabelled entry': hidden,
          },
        })
      }
    )

    test(
      'APP-TABLES-ROW-MEMBERSHIP-021: a read rule `neq` one relationship away, the managers listed on a request’s project, hides the request from each of them and hides one whose project lists no one',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
        // GIVEN: requests read by anyone who does not manage their project
        await startServerWithSchema(independentRequestsApp, { databaseEngine: dialect })
        const { user: ines } = await signUp(INES)
        const { user: nadia } = await signUp(NADIA)
        await createAuthenticatedAdmin(OPERATOR)
        const ids: Record<string, string> = {}
        for (const [title, managers] of [
          ['Order replacement fenders', [ines.id]],
          ['Extend the crane hire', [nadia.id, ines.id]],
          ['Repaint the bollards', [nadia.id]],
          ['Survey the old slipway', []],
        ] as const) {
          const project = await createRecord(request, 'projects', {
            name: `Project of: ${title}`,
            managers,
          })
          ids[title] = await createRecord(request, 'requests', { title, project })
        }

        // WHEN: Inès signs in and lists the requests
        await signIn({ email: INES.email, password: INES.password })

        // THEN: she sees the request of the project someone else manages alone
        expect(await titlesListed(request, 'requests')).toEqual(['Repaint the bollards'])

        // AND: a single read of each answers as the list does
        const answers: Record<string, number> = {}
        for (const [title, id] of Object.entries(ids)) {
          answers[title] = (await request.get(`/api/tables/requests/records/${id}`)).status()
        }
        expect(answers).toEqual({
          'Order replacement fenders': 404,
          'Extend the crane hire': 404,
          'Repaint the bollards': 200,
          'Survey the old slipway': 404,
        })
      }
    )

    test(
      'APP-TABLES-ROW-MEMBERSHIP-022: under a read rule `neq` on a many-to-many relationship, the RSS feed of a collection and the app’s own not-found page show a visitor the records the records API lists her, and no other',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
        // GIVEN: site notices anyone reads unless they are labelled
        // "Confidential" (label 1), with an RSS feed, and an app whose own
        // not-found page lists them
        await startServerWithSchema(noticeboardApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin(OPERATOR)
        for (const name of ['Confidential', 'Safety']) {
          await createRecord(request, 'labels', { name })
        }
        await seedNotices(request)
        await signOut()

        // WHEN: a visitor who is not signed in reads the feed, and an address
        // that names no page
        // THEN: both carry the notice labelled "Safety" only, as the records
        // API does, and none labelled "Confidential" or not labelled at all
        await expectNoticesOfAVisitor(request)
      }
    )
  })
})
