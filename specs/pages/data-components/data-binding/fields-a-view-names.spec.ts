/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the fields a component names when it reads a table through a
 * view: those the view lists, each under its own rule.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 *   -> US-PAGES-DATA-COMPONENTS-DATA-BINDING-FIELDS-A-VIEW-NAMES
 *
 * The binding itself (rows, order, grouping, grants) is exercised in
 * `view-or-table-binding.spec.ts`, which the ids below continue. One app serves
 * every test: the people working on the projects, whose table opens to admins
 * and whose views open to members or to anyone. Each page is read as its reader
 * is served it, beside an admin who is served every part.
 */

/** The current month, so the calendar's default month view shows every arrival. */
const MONTH = new Date().toISOString().slice(0, 7)

/** A member of the project desk, who reads every task on the table, the archived one included. */
const CARLA = { email: 'carla.mendes@project-desk.example', name: 'Carla Mendes' } as const

/**
 * The offices the contributors work from, open to members. One of its fields
 * shares its name with a field the contributors keep to admins, and one of its
 * views, `openings`, is kept to them too.
 */
const officesTable = {
  id: 8,
  name: 'offices',
  fields: [
    { id: 1, name: 'city', type: 'single-line-text' as const },
    { id: 2, name: 'content', type: 'single-line-text' as const },
  ],
  permissions: { read: ['admin', 'member'] as readonly string[] },
  views: [
    {
      id: 'openings',
      name: 'Openings',
      fields: ['city'],
      permissions: { read: ['admin'] as readonly string[] },
    },
  ],
}

/** The colours of the squads people move to next, which only admins may read. */
const PLANNED_COLOURS = ['#7C2D12', '#365314'] as const

/** The colour of the squads people started in, a field two of the views leave out. */
const FIRST_SQUAD_COLOUR = '#4A1D96'

/**
 * The people working on the projects. The table opens to admins alone, and six
 * of its fields are kept to them by their own rule. Members are let in by the
 * views `directory`, which lists no field, `reviews`, which lists only two of
 * the six, `content` and `badges`; anyone at all by `staff_list`. The last two
 * list four fields, and leave out seven that have no rule of their own.
 */
const contributorsTable = {
  id: 7,
  name: 'contributors',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'squad',
      type: 'single-select' as const,
      options: [
        { value: 'studio', label: 'Studio squad' },
        { value: 'field', label: 'Field squad' },
        // An open choice spelled like a field kept to admins, below.
        { value: 'content', label: 'Content squad' },
      ],
    },
    { id: 3, name: 'joined_on', type: 'date' as const },
    { id: 4, name: 'review_note', type: 'single-line-text' as const },
    {
      id: 5,
      name: 'pay_band',
      type: 'single-select' as const,
      options: [
        { value: 'b7', label: 'Band seven' },
        { value: 'b8', label: 'Band eight' },
      ],
    },
    { id: 6, name: 'notice_on', type: 'date' as const },
    { id: 8, name: 'review_at', type: 'datetime' as const, timeZone: 'Pacific/Auckland' },
    // Kept to admins too, and named like a word every card template is written with.
    { id: 9, name: 'content', type: 'long-text' as const },
    // Kept to admins too: the same choices as `squad`, each in a colour of its own.
    {
      id: 10,
      name: 'next_squad',
      type: 'single-select' as const,
      options: [
        { value: 'studio', label: 'Moves to the studio', color: PLANNED_COLOURS[0] },
        { value: 'field', label: 'Moves to the field', color: PLANNED_COLOURS[1] },
      ],
    },
    {
      id: 11,
      name: 'office',
      type: 'relationship' as const,
      relatedTable: 'offices',
      relationType: 'many-to-one' as const,
      displayField: 'city',
    },
    { id: 12, name: 'place', type: 'geolocation' as const },
    // Under no rule of their own, and listed by neither `staff_list` nor `badges`.
    { id: 13, name: 'short_bio', type: 'single-line-text' as const },
    {
      id: 14,
      name: 'first_squad',
      type: 'single-select' as const,
      options: [
        { value: 'archive', label: 'Started in the archive', color: FIRST_SQUAD_COLOUR },
        { value: 'press', label: 'Started at the press', color: FIRST_SQUAD_COLOUR },
      ],
    },
    { id: 15, name: 'birthday', type: 'date' as const },
    { id: 16, name: 'next_visit', type: 'datetime' as const, timeZone: 'Pacific/Chatham' },
    { id: 17, name: 'travel_budget', type: 'currency' as const, currency: 'CHF' },
    { id: 18, name: 'trips_made', type: 'integer' as const },
    { id: 19, name: 'lives_at', type: 'geolocation' as const },
  ],
  permissions: {
    read: ['admin'] as readonly string[],
    create: ['admin'] as readonly string[],
    update: ['admin'] as readonly string[],
    delete: ['admin'] as readonly string[],
    fields: [
      { field: 'review_note', read: ['admin'] as readonly string[] },
      { field: 'pay_band', read: ['admin'] as readonly string[] },
      { field: 'notice_on', read: ['admin'] as readonly string[] },
      { field: 'review_at', read: ['admin'] as readonly string[] },
      { field: 'content', read: ['admin'] as readonly string[] },
      { field: 'next_squad', read: ['admin'] as readonly string[] },
    ],
  },
  views: [
    {
      id: 'directory',
      name: 'Directory',
      permissions: { read: ['member'] as readonly string[] },
    },
    {
      id: 'reviews',
      name: 'Reviews',
      fields: ['review_note', 'pay_band'],
      permissions: { read: ['member'] as readonly string[] },
    },
    {
      // Named like the field kept to admins, above.
      id: 'content',
      name: 'Writers',
      permissions: { read: ['member'] as readonly string[] },
    },
    {
      id: 'staff_list',
      name: 'Staff list',
      fields: ['full_name', 'squad', 'joined_on', 'place'],
      permissions: { public: true as const },
    },
    {
      id: 'badges',
      name: 'Badges',
      fields: ['full_name', 'squad', 'joined_on', 'place'],
      permissions: { read: ['member'] as readonly string[] },
    },
  ],
}

const CONTRIBUTOR_ROWS = [
  `INSERT INTO offices (city, content) VALUES ('Lyon', 'Print and web')`,
  `INSERT INTO contributors (full_name, squad, next_squad, joined_on, review_note, pay_band, notice_on, office) VALUES
     ('Ines Morel', 'studio', 'field', '${MONTH}-10', 'Ready to lead', 'b7', '${MONTH}-12', 1)`,
]

const DIRECTORY = { table: 'contributors', view: 'directory' } as const

/** A board, a grid, a calendar and a map, each coloured by a field kept to admins. */
const colouredByNextSquad = (dataSource: Record<string, unknown>) => [
  {
    type: 'kanban',
    props: { id: 'plans-board' },
    dataSource,
    kanbanGroupBy: { field: 'squad' },
    card: {
      colorField: 'next_squad',
      children: [{ type: 'text', element: 'h3', content: '$record.full_name' }],
    },
  },
  { type: 'table', props: { id: 'plans-grid' }, dataSource, rowColorField: 'next_squad' },
  {
    type: 'event-calendar',
    props: { id: 'plans-calendar' },
    dataSource,
    dateField: 'joined_on',
    labelField: 'full_name',
    colorField: 'next_squad',
    defaultView: 'month',
  },
  {
    type: 'map',
    props: { id: 'plans-map' },
    dataSource,
    locationField: 'place',
    labelField: 'full_name',
    colorField: 'next_squad',
  },
]

const COLOURED_COMPONENTS = ['kanban', 'table', 'event-calendar', 'map'].map(
  (name) => `data-island="${name}"`
)

const boardOver = (dataSource: Record<string, unknown>) => ({
  type: 'kanban',
  props: { id: 'squad-board' },
  dataSource,
  kanbanGroupBy: { field: 'squad' },
  card: { children: [{ type: 'text', element: 'h3', content: '$record.full_name' }] },
})

const throughBadges = { table: 'contributors', view: 'badges' } as const

/** What stands on a field `badges` leaves out: a chart, a board, a map and a figure. */
const componentsPlacedByAFieldLeftOut = (id: string) => [
  {
    type: 'chart',
    props: { id: `${id}-chart` },
    dataSource: throughBadges,
    chartType: 'bar',
    xAxis: { field: 'first_squad' },
    chartAggregate: { function: 'count', groupBy: 'first_squad' },
  },
  {
    type: 'kanban',
    props: { id: `${id}-board` },
    dataSource: throughBadges,
    kanbanGroupBy: { field: 'first_squad' },
    card: { children: [{ type: 'text', element: 'h3', content: '$record.full_name' }] },
  },
  {
    type: 'map',
    props: { id: `${id}-map` },
    dataSource: throughBadges,
    locationField: 'lives_at',
    labelField: 'full_name',
  },
  {
    type: 'kpi',
    props: { id: `${id}-figure` },
    dataSource: throughBadges,
    label: 'Yearly travel, all together',
    kpiAggregate: { function: 'sum', field: 'travel_budget' },
  },
]

/**
 * An office's page: its people in a drawer, in a drawer placed in a container,
 * and in each row of a list. The member reads the offices; `badges` lets her in
 * to the people. The grid's steps ask a question before they run, and one of its
 * author's words spells a field `badges` leaves out.
 */
const officeComponents = [
  { type: 'text', element: 'h1', content: 'Who sits where' },
  {
    type: 'sheet',
    id: 'office-people',
    title: 'People of the office',
    dataSource: { table: 'offices' },
    children: [
      { type: 'text', content: 'Everyone here' },
      ...componentsPlacedByAFieldLeftOut('drawer'),
      {
        type: 'table',
        props: { id: 'drawer-grid' },
        dataSource: { table: 'offices', view: 'openings' },
        columns: [{ field: 'city', label: 'Opening soon in' }],
      },
    ],
  },
  {
    type: 'container',
    children: [
      {
        type: 'sheet',
        id: 'office-people-again',
        title: 'People of the office, again',
        dataSource: { table: 'offices' },
        children: componentsPlacedByAFieldLeftOut('nested'),
      },
    ],
  },
  {
    type: 'list',
    props: { id: 'office-rows' },
    dataSource: { table: 'offices' },
    children: [
      { type: 'text', content: 'Office of $record.city' },
      ...componentsPlacedByAFieldLeftOut('row').filter(({ type }) => type !== 'kpi'),
    ],
  },
  {
    type: 'table',
    props: { id: 'office-steps' },
    dataSource: throughBadges,
    columns: [
      { field: 'full_name', label: 'Contributor' },
      {
        type: 'actions',
        label: 'Steps',
        actions: [
          {
            label: 'Say goodbye',
            confirm: 'Say goodbye to $record.short_bio for good?',
            action: { type: 'navigate', path: '/people' },
          },
          {
            label: 'Send a card',
            confirm: { title: 'birthday', message: 'Send a card for the day?' },
            action: { type: 'navigate', path: '/people' },
          },
        ],
      },
    ],
  },
]

/**
 * Every component that reads records through a view, each with parts on the
 * fields `staff_list` and `badges` list and parts on fields they leave out.
 */
const everyComponentOver = (dataSource: Record<string, unknown>) => {
  const name = { type: 'text', element: 'h3', content: '$record.full_name' }
  const bio = { type: 'text', element: 'p', content: '$record.short_bio' }
  const travelled = {
    type: 'text',
    element: 'p',
    content: 'Has travelled',
    visibility: { record: { field: 'trips_made', gt: 0 } },
  }
  return [
    {
      type: 'tabs',
      defaultTab: 'grid',
      panels: [{ id: 'grid', label: 'Everyone' }],
      children: [
        {
          type: 'table',
          props: { id: 'parts-grid' },
          dataSource,
          rowColorField: 'first_squad',
          columns: [
            { field: 'full_name', label: 'Contributor' },
            { field: 'first_squad', label: 'Where they began' },
            { field: 'travel_budget', label: 'Yearly travel' },
            {
              type: 'actions',
              label: 'Steps',
              actions: [
                {
                  label: 'Book the trip',
                  visibleWhen: { field: 'trips_made', gt: 0 },
                  action: { type: 'navigate', path: '/people' },
                },
                { label: 'See the team', action: { type: 'navigate', path: '/teams' } },
              ],
            },
          ],
        },
      ],
    },
    { type: 'table', props: { id: 'parts-plain-grid' }, dataSource },
    {
      type: 'kanban',
      props: { id: 'parts-board' },
      dataSource,
      kanbanGroupBy: { field: 'squad', aggregate: { function: 'sum', field: 'travel_budget' } },
      swimlanes: { field: 'first_squad' },
      card: {
        colorField: 'first_squad',
        footer: [{ field: 'next_visit' }],
        children: [name, bio, travelled],
      },
    },
    {
      type: 'event-calendar',
      props: { id: 'parts-calendar' },
      dataSource,
      dateField: 'joined_on',
      endDateField: 'birthday',
      labelField: 'full_name',
      colorField: 'first_squad',
      defaultView: 'month',
    },
    {
      type: 'gallery',
      props: { id: 'parts-gallery' },
      dataSource,
      galleryCard: { children: [name, bio, travelled] },
    },
    {
      type: 'carousel',
      props: { id: 'parts-carousel' },
      dataSource,
      galleryCard: { children: [name, bio] },
    },
    {
      type: 'list',
      props: { id: 'parts-list' },
      dataSource,
      listDisplay: {
        itemTemplate: {
          title: '$record.full_name',
          subtitle: '$record.birthday',
          metadata: [{ field: 'squad' }, { field: 'travel_budget' }],
          badge: '$record.first_squad',
        },
      },
    },
    {
      type: 'map',
      props: { id: 'parts-map' },
      dataSource,
      locationField: 'place',
      labelField: 'full_name',
      colorField: 'first_squad',
    },
    {
      type: 'map',
      props: { id: 'parts-home-map' },
      dataSource,
      locationField: 'lives_at',
      labelField: 'full_name',
    },
    {
      type: 'chart',
      props: { id: 'parts-chart' },
      dataSource,
      chartType: 'bar',
      xAxis: { field: 'first_squad' },
      chartAggregate: { function: 'count', groupBy: 'first_squad' },
    },
    {
      type: 'kpi',
      props: { id: 'parts-figure' },
      dataSource,
      label: 'Yearly travel, all together',
      kpiAggregate: { function: 'sum', field: 'travel_budget' },
    },
  ]
}

/**
 * One page per component reading the contributors through a view. No address
 * spells a field's name: every page of the app lists them all.
 */
const contributorPages = {
  '/people': [{ type: 'table', props: { id: 'people-grid' }, dataSource: DIRECTORY }],
  '/reviews': [
    {
      type: 'table',
      props: { id: 'reviews-grid' },
      dataSource: { table: 'contributors', view: 'reviews' },
      // The other views she may open list their own fields; this grid offers none of them.
      viewSwitcher: false,
    },
  ],
  '/writers': [
    {
      type: 'table',
      props: { id: 'writers-grid' },
      dataSource: { table: 'contributors', view: 'content' },
    },
  ],
  '/teams': [boardOver(DIRECTORY)],
  '/roll-call': [
    {
      type: 'list',
      props: { id: 'roll-call' },
      dataSource: DIRECTORY,
      listDisplay: { itemTemplate: { title: '$record.full_name', subtitle: '$record.squad' } },
    },
  ],
  '/arrivals': [
    {
      type: 'event-calendar',
      props: { id: 'arrivals' },
      dataSource: DIRECTORY,
      dateField: 'joined_on',
      labelField: 'full_name',
      defaultView: 'month',
    },
  ],
  '/pay-grid': [
    {
      type: 'table',
      props: { id: 'pay-grid' },
      dataSource: DIRECTORY,
      columns: [
        { field: 'full_name', label: 'Contributor' },
        { field: 'pay_band', label: 'Current band' },
      ],
    },
  ],
  '/desks': [
    {
      type: 'table',
      props: { id: 'desks' },
      dataSource: DIRECTORY,
      columns: [
        { field: 'full_name', label: 'Contributor' },
        { field: 'office', label: 'Office', displayField: 'content' },
      ],
    },
  ],
  '/plans': colouredByNextSquad(DIRECTORY),
  // Parts that depend on a field kept to admins: a figure, a button and a badge.
  '/signals': [
    {
      type: 'kpi',
      props: { id: 'ready' },
      dataSource: DIRECTORY,
      label: 'Ready to move up',
      kpiAggregate: {
        function: 'ratio',
        numerator: {
          filter: [
            { field: 'squad', operator: 'eq', value: 'studio' },
            { field: 'pay_band', operator: 'eq', value: 'b8' },
          ],
        },
        denominator: { filter: [{ field: 'full_name', operator: 'isNotEmpty' }] },
      },
      kpiFormat: { type: 'percentage' },
    },
    {
      type: 'table',
      props: { id: 'signals' },
      dataSource: DIRECTORY,
      columns: [
        { field: 'full_name', label: 'Contributor' },
        {
          type: 'actions',
          label: 'Steps',
          actions: [
            {
              label: 'Plan the raise',
              visibleWhen: { field: 'pay_band', eq: 'b7' },
              action: { type: 'navigate', path: '/people' },
            },
            { label: 'See the team', action: { type: 'navigate', path: '/teams' } },
          ],
        },
      ],
    },
    {
      type: 'list',
      props: { id: 'moves' },
      dataSource: DIRECTORY,
      listDisplay: {
        itemTemplate: { title: '$record.full_name', badge: '$record.next_squad' },
      },
    },
  ],
  '/plans-for-all': colouredByNextSquad({ table: 'contributors', view: 'staff_list' }),
  '/everyone': everyComponentOver({ table: 'contributors', view: 'staff_list' }),
  '/desk-cards': everyComponentOver({ table: 'contributors', view: 'badges' }),
  '/seats': officeComponents,
  '/openings': [
    {
      type: 'table',
      props: { id: 'openings' },
      dataSource: { table: 'offices', view: 'openings' },
      columns: [{ field: 'city', label: 'Opening soon in' }],
    },
  ],
  '/pay-steps': [
    {
      type: 'table',
      props: { id: 'pay-steps' },
      dataSource: DIRECTORY,
      columns: [
        { field: 'full_name', label: 'Contributor' },
        {
          type: 'actions',
          label: 'Steps',
          actions: [
            {
              label: 'Move to the field',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'contributors',
                data: { squad: 'field', pay_band: 'b8' },
              },
            },
          ],
        },
      ],
    },
  ],
  '/pay-cards': [
    {
      type: 'gallery',
      props: { id: 'pay-cards' },
      dataSource: DIRECTORY,
      galleryCard: {
        children: [
          { type: 'text', element: 'h3', content: '$record.full_name' },
          { type: 'text', element: 'p', content: '$record.review_note' },
        ],
      },
    },
  ],
  '/find': [
    {
      type: 'list',
      props: { id: 'find' },
      dataSource: {
        ...DIRECTORY,
        mode: 'search',
        searchFields: ['full_name', 'review_note'],
      },
      listDisplay: {
        itemTemplate: {
          title: '$record.full_name',
          subtitle: '$record.review_note',
          badge: '$record.pay_band',
        },
      },
    },
  ],
} as const

const contributorsApp = {
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [contributorsTable, officesTable],
  pages: Object.entries(contributorPages).map(([path, components]) => ({
    name: `people${path.replaceAll('/', '-')}`,
    path,
    meta: { lang: 'en-US', title: 'People', description: 'Who works on the projects' },
    components,
  })),
}

/** Both databases: what a page names is the same on each. */
const DATABASES = ['sqlite', 'postgres'] as const

/** What the page at `path` says to whoever is signed in. */
const servedPage = async (page: Page, path: string): Promise<string> => {
  const response = await page.request.get(path)
  expect(response.status(), path).toBe(200)
  return response.text()
}

type ContributorAccounts = Pick<
  ServerFixtures,
  'createAuthenticatedMember' | 'createAuthenticatedAdmin'
>

/**
 * The pages `paths`, as a member and then as an admin are served them. Their
 * accounts are named after the pages, so several calls share one running app.
 */
const servedToMemberAndAdmin = async (
  page: Page,
  accounts: ContributorAccounts,
  paths: readonly (keyof typeof contributorPages)[]
): Promise<{ readonly member: readonly string[]; readonly admin: readonly string[] }> => {
  const desk = paths.join('').replaceAll('/', '-')
  await page.context().clearCookies()
  await accounts.createAuthenticatedMember({
    ...CARLA,
    email: `carla.mendes${desk}@project-desk.example`,
  })
  // The control: the table refuses the member and its view admits her.
  const table = await page.request.get('/api/tables/contributors/records')
  expect(table.status(), 'the table itself refuses the member').toBe(404)
  const view = await page.request.get('/api/tables/contributors/views/directory/records')
  expect(view.status(), 'the view admits the member').toBe(200)
  expect(await view.text()).toContain('Ines Morel')
  const member = await Promise.all(paths.map((path) => servedPage(page, path)))
  await page.context().clearCookies()
  await accounts.createAuthenticatedAdmin({ email: `nadia.keller${desk}@project-desk.example` })
  const admin = await Promise.all(paths.map((path) => servedPage(page, path)))
  return { member, admin }
}

/** `html` says every one of `words`. */
const expectNames = (html: string, words: readonly string[], who: string): void => {
  for (const word of words) expect(html.includes(word), `${who} is told ${word}`).toBe(true)
}

/** `html` says none of `words`. */
const expectNamesNone = (html: string, words: readonly string[], who: string): void => {
  expect(
    words.filter((word) => html.includes(word)),
    `names told to ${who} beyond her fields`
  ).toEqual([])
}

const MEMBER_FIELDS = ['full_name', 'squad', 'Studio squad', 'joined_on']
const ADMIN_FIELDS = [
  'review_note',
  'pay_band',
  'Band seven',
  'notice_on',
  'review_at',
  'next_squad',
  'Moves to the studio',
]

const expectGridNamesReadableFields = async (page: Page, accounts: ContributorAccounts) => {
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, ['/people'])
  expectNames(member[0] ?? '', MEMBER_FIELDS, 'the member')
  expectNamesNone(member[0] ?? '', ADMIN_FIELDS, 'the member')
  expectNames(admin[0] ?? '', [...MEMBER_FIELDS, ...ADMIN_FIELDS], 'the admin')
}

const expectGridOverClosedListNamesNothing = async (page: Page, accounts: ContributorAccounts) => {
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, ['/reviews'])
  expect(member[0]).toContain('data-island="table"')
  expectNamesNone(
    member[0] ?? '',
    ['review_note', 'pay_band', 'Band seven', 'full_name', 'squad', 'joined_on'],
    'the member'
  )
  expectNames(admin[0] ?? '', ['review_note', 'pay_band', 'Band seven'], 'the admin')
}

/** A member is shown the rows of a view whose id is also the name of a field kept from her. */
const expectGridOnViewNamedLikeClosedFieldShowsRows = async (
  page: Page,
  accounts: ContributorAccounts
) => {
  await page.context().clearCookies()
  await accounts.createAuthenticatedMember({
    ...CARLA,
    email: 'carla.mendes-writers-rows@project-desk.example',
  })
  await page.goto('/writers')
  const grid = page.locator('[data-island="table"]')
  await expect(grid.getByRole('row').filter({ hasText: 'Ines Morel' })).toBeVisible()
}

const expectBoardAndListNameReadableChoices = async (page: Page, accounts: ContributorAccounts) => {
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, ['/teams', '/roll-call'])
  for (const html of member) {
    expectNames(html, ['full_name', 'Studio squad', 'Content squad'], 'the member')
    expectNamesNone(html, ADMIN_FIELDS, 'the member')
  }
  for (const html of admin) expectNames(html, ['Studio squad', 'Band seven'], 'the admin')
}

const expectCalendarNamesReadableDates = async (page: Page, accounts: ContributorAccounts) => {
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, ['/arrivals'])
  expectNames(member[0] ?? '', ['joined_on', 'full_name'], 'the member')
  expectNamesNone(member[0] ?? '', [...ADMIN_FIELDS, 'Pacific/Auckland'], 'the member')
  expectNames(admin[0] ?? '', ['joined_on', 'notice_on', 'review_at'], 'the admin')
}

const expectDeclaredClosedFieldsLeftOut = async (page: Page, accounts: ContributorAccounts) => {
  const paths = ['/pay-grid', '/pay-cards', '/find', '/pay-steps', '/plans', '/signals'] as const
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, paths)
  for (const html of member) {
    expectNames(html, ['full_name'], 'the member')
    expectNamesNone(html, [...ADMIN_FIELDS, ...PLANNED_COLOURS, 'Current band'], 'the member')
  }
  expectNames(member[0] ?? '', ['Contributor'], 'the member')
  expectNames(admin[0] ?? '', ['Contributor', 'Current band', 'pay_band'], 'the admin')
  for (const html of admin.slice(1, 3)) expectNames(html, ['review_note'], 'the admin')
  // A step that writes a field she may neither read nor write is not offered to her
  expectNamesNone(member[3] ?? '', ['Move to the field'], 'the member')
  expectNames(admin[3] ?? '', ['Move to the field', 'pay_band'], 'the admin')
  expectNames(member[4] ?? '', COLOURED_COMPONENTS, 'the member')
  expectNames(admin[4] ?? '', [...COLOURED_COMPONENTS, ...PLANNED_COLOURS], 'the admin')
  expectNames(member[5] ?? '', ['Ready to move up', 'See the team'], 'the member')
  expectNames(admin[5] ?? '', ['Plan the raise', 'pay_band', ...PLANNED_COLOURS], 'the admin')
}

/** A visitor, on a public view, is given none of the colours of a field she may not read. */
const expectVisitorGivenNoColourOfClosedField = async (page: Page) => {
  await page.context().clearCookies()
  const open = await page.request.get('/api/tables/contributors/views/staff_list/records')
  expect(open.status(), 'the view admits a visitor').toBe(200)
  const visitor = await servedPage(page, '/plans-for-all')
  expectNames(visitor, [...COLOURED_COMPONENTS, 'full_name'], 'the visitor')
  expectNamesNone(visitor, [...ADMIN_FIELDS, ...PLANNED_COLOURS], 'the visitor')
}

/**
 * Whatever the fields kept from her are called, a member is shown each card's
 * name, and a column prints the field of the related table its author chose.
 */
const expectReadablePartsStillShown = async (page: Page, accounts: ContributorAccounts) => {
  await page.context().clearCookies()
  await accounts.createAuthenticatedMember({
    ...CARLA,
    email: 'carla.mendes-cards@project-desk.example',
  })
  await page.goto('/pay-cards')
  await expect(page.getByRole('heading', { name: 'Ines Morel' })).toBeVisible()

  await page.goto('/desks')
  const grid = page.locator('[data-island="table"]')
  const row = grid.getByRole('row').filter({ hasText: 'Ines Morel' })
  await expect(row).toContainText('Print and web')
  await expect(row).not.toContainText('Lyon')
}

/** What `staff_list` and `badges` leave out, and everything the page could say of it. */
const FIELDS_LEFT_OUT = [
  'short_bio',
  'first_squad',
  'Started in the archive',
  FIRST_SQUAD_COLOUR,
  'birthday',
  'next_visit',
  'Pacific/Chatham',
  'travel_budget',
  'CHF',
  'trips_made',
  'lives_at',
]

const PARTS_DRAWN = ['table', 'kanban', 'event-calendar', 'gallery', 'carousel', 'list', 'map'].map(
  (type) => `data-island="${type}"`
)

/** What the author wrote on those fields: a heading, a button and a line of a card. */
const PARTS_LEFT_OUT = ['Where they began', 'Book the trip', 'Has travelled']

const PARTS_FOR_THE_ADMIN = [
  ...PARTS_LEFT_OUT,
  'Yearly travel',
  'short_bio',
  FIRST_SQUAD_COLOUR,
  'birthday',
  'trips_made',
  'lives_at',
]

/** The grid of `path` shows its reader the row, under the columns the view serves her. */
const expectGridShowsServedColumns = async (page: Page, path: string) => {
  await page.goto(path)
  const grid = page.locator('[data-island="table"]').first()
  const row = grid.getByRole('row').filter({ hasText: 'Ines Morel' })
  await expect(row).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'Contributor' })).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'Where they began' })).toHaveCount(0)
  await expect(grid.getByRole('columnheader', { name: 'Yearly travel' })).toHaveCount(0)
  await expect(row.getByRole('button', { name: 'See the team' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Book the trip' })).toHaveCount(0)
}

/**
 * Whoever a view lets in is served components made of the fields it lists: a
 * visitor on a public view, a member on a view of her own. An admin, who reads
 * the table, keeps the parts their author put on the others.
 */
const expectComponentsMadeOfTheViewsFields = async (page: Page, accounts: ContributorAccounts) => {
  await page.context().clearCookies()
  const open = await page.request.get('/api/tables/contributors/views/staff_list/records')
  expect(open.status(), 'the view admits a visitor').toBe(200)
  expect(await open.text()).toContain('Ines Morel')
  const visitor = await servedPage(page, '/everyone')
  await expectGridShowsServedColumns(page, '/everyone')

  const { member, admin } = await servedToMemberAndAdmin(page, accounts, [
    '/desk-cards',
    '/people',
    '/openings',
  ])
  for (const [html, who] of [
    [visitor, 'the visitor'],
    [member[0] ?? '', 'the member'],
  ] as const) {
    expectNames(html, [...PARTS_DRAWN, 'full_name', 'Studio squad', 'joined_on'], who)
    expectNamesNone(html, [...FIELDS_LEFT_OUT, ...ADMIN_FIELDS, ...PARTS_LEFT_OUT], who)
  }
  // The control: a view listing no field serves an admin all of them, and the
  // same components keep for her the parts their author put on the others.
  expectNames(admin[1] ?? '', FIELDS_LEFT_OUT, 'the admin')
  expectNames(admin[0] ?? '', [...PARTS_DRAWN, ...PARTS_FOR_THE_ADMIN], 'the admin')
  expectNames(admin[2] ?? '', ['Opening soon in'], 'the admin')
}

/** What the page could say of the fields its drawers, its rows and its steps are built on. */
const SEATS_LEFT_OUT = [
  'first_squad',
  'Started in the archive',
  FIRST_SQUAD_COLOUR,
  'lives_at',
  'travel_budget',
  'CHF',
  'short_bio',
  'Opening soon in',
]

/** The chart and the map each row of the list holds, for who may see them. */
const COMPONENTS_OF_A_ROW = ['data-island="chart"', 'data-component-type="map"']

/**
 * In a drawer bound to a record, in one placed in a container and in the rows of
 * a list, a chart or a map standing on a field its view leaves out leaves the
 * page, as it does at the top of one, and a board or a figure names no such field. A step keeps the question its author asks before it runs.
 */
const expectSameAnswerAtAnyDepth = async (page: Page, accounts: ContributorAccounts) => {
  const { member, admin } = await servedToMemberAndAdmin(page, accounts, ['/seats'])
  // The control: the admin is served every part, in the drawers and in the rows.
  expectNames(admin[0] ?? '', SEATS_LEFT_OUT, 'the admin')
  expectNames(admin[0] ?? '', COMPONENTS_OF_A_ROW, 'the admin')

  const html = member[0] ?? ''
  expectNames(html, ['Who sits where', 'Everyone here', 'Office of Lyon'], 'the member')
  expectNamesNone(html, SEATS_LEFT_OUT, 'the member')
  expectNamesNone(html, COMPONENTS_OF_A_ROW, 'the member')
  // Her steps ask first: the question without the value she is not served, and
  // the author's own word, which spells a field, as it is written.
  expectNames(html, ['Say goodbye to ', ' for good?', 'birthday'], 'the member')
}

/**
 * A view that does not admit a reader names none of its fields to her: a visitor
 * on any component, and a member who reads the table the view belongs to.
 */
const expectClosedViewNamesNothing = async (
  page: Page,
  { createAuthenticatedMember }: Pick<ContributorAccounts, 'createAuthenticatedMember'>
) => {
  await page.context().clearCookies()
  const closed = await page.request.get('/api/tables/contributors/views/badges/records')
  expect(closed.status(), 'the view does not admit a visitor').toBe(401)
  const visitor = await servedPage(page, '/desk-cards')
  expect(visitor, 'the page itself is served').toContain('Everyone')
  expectNamesNone(
    visitor,
    [...FIELDS_LEFT_OUT, ...ADMIN_FIELDS, 'full_name', 'joined_on', 'Studio squad'],
    'the visitor'
  )

  await createAuthenticatedMember({ ...CARLA, email: 'carla.mendes-openings@project-desk.example' })
  const offices = await page.request.get('/api/tables/offices/records')
  expect(offices.status(), 'the member reads the offices').toBe(200)
  const openings = await page.request.get('/api/tables/offices/views/openings/records')
  expect(openings.status(), 'the view does not admit the member').toBe(404)
  const member = await servedPage(page, '/openings')
  expect(member, 'the page itself is served').toContain('<title>People')
  expectNamesNone(member, ['Opening soon in', '"city"'], 'the member')
}

/**
 * A part that depends on a field its reader may not read is not drawn for her: a
 * member is given no figure and no button, an admin both.
 */
const expectNothingDrawnWithoutItsCondition = async (page: Page, who: 'member' | 'admin') => {
  await page.goto('/signals')
  const row = page
    .locator('[data-island="table"]')
    .getByRole('row')
    .filter({ hasText: 'Ines Morel' })
  await expect(row.getByRole('button', { name: 'See the team' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Plan the raise' })).toHaveCount(
    who === 'admin' ? 1 : 0
  )
  const figure = page.locator('[data-component-type="kpi"]')
  await expect(figure).toContainText('Ready to move up')
  await expect(figure).toContainText(who === 'admin' ? '0%' : '—')
  if (who === 'member') await expect(figure).not.toContainText('%')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-FIELDS-A-VIEW-NAMES: fields a view names', () => {
  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-047: a grid on a view with its own grant names to a member, whom the table refuses, only the fields she may read, and none when the view lists only others; an admin is told them all',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of DATABASES) {
        // GIVEN: the contributors, whose table opens to admins, on two views opening
        // to members: one lists no field, the other two fields kept to admins
        await startServerWithSchema(contributorsApp, { databaseEngine, freshDatabase: true })
        await executeQuery(CONTRIBUTOR_ROWS)

        // WHEN: a member, then an admin, opens the grid on each view
        // THEN: the first tells the member her three fields and the admin all of them; the
        // second is drawn for the member and names no field, and tells the admin both
        await expectGridNamesReadableFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
        await expectGridOverClosedListNamesNothing(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })

        // AND: a view whose id is also the name of a field kept from the member shows her its rows
        await expectGridOnViewNamedLikeClosedFieldShowsRows(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-048: a board, a list and a calendar on a view with its own grant name to their reader only the choice labels and the dates of the fields she may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of DATABASES) {
        // GIVEN: a board by squad, a list and a calendar of arrivals, all on the view opening to members
        await startServerWithSchema(contributorsApp, { databaseEngine, freshDatabase: true })
        await executeQuery(CONTRIBUTOR_ROWS)

        // WHEN: a member, then an admin, opens each page
        // THEN: the member is given the squads’ labels and the arrival date, the admin the bands’
        // labels and every date too
        await expectBoardAndListNameReadableChoices(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
        await expectCalendarNamesReadableDates(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-049: a component on a view that declares a field its reader may not read is served to her without it, and whole to an admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of DATABASES) {
        // GIVEN: a grid with a column, a gallery with a line, a search list, a button
        // writing a value and four components' colours, each on a field kept to admins;
        // and a column printing a related field that shares its name with one
        await startServerWithSchema(contributorsApp, { databaseEngine, freshDatabase: true })
        await executeQuery(CONTRIBUTOR_ROWS)

        // WHEN: a member, then an admin, opens each page
        // THEN: the member keeps the rest of the component, the admin all of it
        await expectDeclaredClosedFieldsLeftOut(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
        await expectNothingDrawnWithoutItsCondition(page, 'admin')
        await expectReadablePartsStillShown(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })

        // AND: a figure and a button that depend on such a field are drawn for the admin alone
        await expectNothingDrawnWithoutItsCondition(page, 'member')

        // AND: a visitor, on a public view, is given none of the colours of such a field
        await expectVisitorGivenNoColourOfClosedField(page)
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-050: whoever a view lets in is served components made of the fields it lists, and names no other field of the table to her; an admin keeps the parts on the others',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of DATABASES) {
        // GIVEN: every component that reads records, on a public view and on a view opening
        // to members; both list four fields and leave out seven that have no rule of their own
        await startServerWithSchema(contributorsApp, { databaseEngine, freshDatabase: true })
        await executeQuery(CONTRIBUTOR_ROWS)

        // WHEN: a visitor, a member and an admin open the pages
        // THEN: the visitor and the member are served each component with the parts on the
        // four fields, and the page names no other; the admin keeps the parts on the others
        await expectComponentsMadeOfTheViewsFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })

        // AND: the view opening to members names none of its fields to the visitor
        // nor, on the offices, to a member who reads their table
        await expectClosedViewNamesNothing(page, { createAuthenticatedMember })
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-051: in a drawer bound to a record and in the rows of a list, a component is made of the fields its view lists, as at the top of a page, and a step keeps the question asked before it runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      for (const databaseEngine of DATABASES) {
        // GIVEN: a page about the offices, their people drawn in drawers and in rows
        await startServerWithSchema(contributorsApp, { databaseEngine, freshDatabase: true })
        await executeQuery(CONTRIBUTOR_ROWS)

        // WHEN: a member the view lets in, then an admin, opens it
        // THEN: the member is served what is made of the view's fields, at any depth
        await expectSameAnswerAtAnyDepth(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-BINDING-FIELDS-A-VIEW-NAMES-REGRESSION: a member, a visitor and an admin are each served components made of the fields they may read through a view',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // Two server boots and some thirty sign-ins (playwright.config.ts: heavy tests
      // pin their own budget).
      test.setTimeout(240_000)

      const accounts = { createAuthenticatedMember, createAuthenticatedAdmin }

      await test.step('Setup: the contributors, whose table opens to admins and two of whose views open to members', async () => {
        // Its steps sign a member and an admin in again and again, more often than one
        // default window of the sign-in budget holds.
        await startServerWithSchema(contributorsApp, {
          freshDatabase: true,
          rateLimitWindowSeconds: 1,
        })
        await executeQuery(CONTRIBUTOR_ROWS)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-047: a grid on a view with its own grant names only the fields its reader may read', async () => {
        await expectGridNamesReadableFields(page, accounts)
        await expectGridOverClosedListNamesNothing(page, accounts)
        await expectGridOnViewNamedLikeClosedFieldShowsRows(page, accounts)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-048: a board, a list and a calendar name only the labels and dates their reader may read', async () => {
        await expectBoardAndListNameReadableChoices(page, accounts)
        await expectCalendarNamesReadableDates(page, accounts)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-049: a component declaring a field its reader may not read is served to her without it', async () => {
        await expectDeclaredClosedFieldsLeftOut(page, accounts)
        await expectNothingDrawnWithoutItsCondition(page, 'admin')
        await expectReadablePartsStillShown(page, accounts)
        await expectNothingDrawnWithoutItsCondition(page, 'member')
        await expectVisitorGivenNoColourOfClosedField(page)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-050: whoever a view lets in is served components made of the fields it lists', async () => {
        await expectComponentsMadeOfTheViewsFields(page, accounts)
        await expectClosedViewNamesNothing(page, accounts)
      })

      await test.step('APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-051: in a drawer and in the rows of a list, a component is made of the fields its view lists', async () => {
        await expectSameAnswerAtAnyDepth(page, accounts)
      })

      await test.step('The same five answers on SQLite', async () => {
        await startServerWithSchema(contributorsApp, {
          databaseEngine: 'sqlite',
          freshDatabase: true,
          rateLimitWindowSeconds: 1,
        })
        await executeQuery(CONTRIBUTOR_ROWS)
        await expectGridNamesReadableFields(page, accounts)
        await expectGridOverClosedListNamesNothing(page, accounts)
        await expectGridOnViewNamedLikeClosedFieldShowsRows(page, accounts)
        await expectBoardAndListNameReadableChoices(page, accounts)
        await expectCalendarNamesReadableDates(page, accounts)
        await expectDeclaredClosedFieldsLeftOut(page, accounts)
        await expectNothingDrawnWithoutItsCondition(page, 'admin')
        await expectReadablePartsStillShown(page, accounts)
        await expectNothingDrawnWithoutItsCondition(page, 'member')
        await expectVisitorGivenNoColourOfClosedField(page)
        await expectComponentsMadeOfTheViewsFields(page, accounts)
        await expectClosedViewNamesNothing(page, accounts)
        await expectSameAnswerAtAnyDepth(page, accounts)
      })
    }
  )
})
