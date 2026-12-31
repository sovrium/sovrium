/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, freshOnFirstBoot } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Hidden Field Names
 *
 * Source: docs/user-stories/as-developer/pages/access/hidden-field-names.md
 * User Story: US-PAGES-ACCESS-HIDDEN-FIELD-NAMES
 *
 * A structural answer to « does a hidden field's name survive anywhere on a
 * page? ». Per-prop checks answer it one key at a time and miss the key nobody
 * thought of; these specs search the WHOLE served page — its HTML and, inside
 * it, every `data-island-props` JSON — for every string that identifies a field
 * the reader may not read: its name, its label, its option values, and the
 * values seeded in it. The strings are deliberately unlike anything an engine
 * writes on its own, so a hit can only come from the hidden fields.
 *
 * Every test reads one page built around one component type, so a finding
 * names its component. The admin's copy of the same page is the control: it
 * must carry the strings the component is configured with, or the absence
 * proves nothing.
 */

/** Every string that identifies a field a member may not read. */
const HIDDEN_STRINGS = [
  // Field names
  'quarantine_flag',
  'sealed_memo',
  'embargo_until',
  'bounty_cents',
  'kyc_grade',
  // Field labels
  'Isotope quarantine marker',
  'Magistrate sealed annotation',
  'Tribunal embargo horizon',
  'Informant bounty ledger',
  'Sanctions screening grade',
  // Option values
  'Vermilion lockdown',
  'Cobalt watchlist',
  'Grade Tungsten',
  'Grade Beryllium',
  // Values seeded in the hidden fields
  'Perihelion clause',
  '918273',
  '2031-07-19',
] as const

const adminOnly = { read: ['admin'], write: ['admin'] } as const

/** A table whose records belong to a dossier, each holding one amount (021). */
const dossierPart = <const P extends object>(name: string, amount: string, permissions: P) => ({
  name,
  fields: [
    { name: amount, type: 'integer' as const },
    {
      name: 'dossier',
      type: 'relationship' as const,
      relatedTable: 'dossiers',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions,
})

/** One page per component type, each over the same two tables; and a dossier's own page (021). */
const payloadGuardApp = {
  name: 'case-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        {
          name: 'kyc_grade',
          label: 'Sanctions screening grade',
          type: 'single-select' as const,
          options: ['Grade Tungsten', 'Grade Beryllium'],
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'kyc_grade', ...adminOnly }],
      },
    },
    {
      name: 'cases',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-select' as const, options: ['Open', 'Closed'] },
        { name: 'opened_on', type: 'date' as const },
        { name: 'amount', type: 'integer' as const },
        {
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          name: 'quarantine_flag',
          label: 'Isotope quarantine marker',
          type: 'single-select' as const,
          options: [
            { value: 'Vermilion lockdown', color: '#EF4444' },
            { value: 'Cobalt watchlist', color: '#3B82F6' },
          ],
        },
        {
          name: 'sealed_memo',
          label: 'Magistrate sealed annotation',
          type: 'single-line-text' as const,
        },
        { name: 'embargo_until', label: 'Tribunal embargo horizon', type: 'date' as const },
        { name: 'bounty_cents', label: 'Informant bounty ledger', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [
          { field: 'quarantine_flag', ...adminOnly },
          { field: 'sealed_memo', ...adminOnly },
          { field: 'embargo_until', ...adminOnly },
          { field: 'bounty_cents', ...adminOnly },
        ],
      },
    },
    // A dossier and what adds up on it (021). A member reads the filings and
    // their total; the seized goods are the admin's table; the hearings are open
    // to her but their total is not; the escorts and their total are open, but
    // not the cost that total adds up.
    {
      name: 'dossiers',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        ...(
          [
            ['papers', 'case_filings', 'pages_filed', 'pages'],
            ['goods', 'contraband_vault', 'goods_total', 'worth'],
            ['sittings', 'tribunal_hearings', 'sittings_total', 'fee'],
            ['trips', 'convoy_escorts', 'trips_total', 'cost'],
          ] as const
        ).flatMap(([link, relatedTable, total, relatedField]) => [
          {
            name: link,
            type: 'relationship' as const,
            relatedTable,
            relationType: 'one-to-many' as const,
          },
          {
            name: total,
            type: 'rollup' as const,
            relationshipField: link,
            relatedField,
            aggregation: 'SUM' as const,
          },
        ]),
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'sittings_total', ...adminOnly }],
      },
    },
    dossierPart('case_filings', 'pages', { read: ['admin', 'member'] }),
    dossierPart('contraband_vault', 'worth', { read: ['admin'] }),
    dossierPart('tribunal_hearings', 'fee', { read: ['admin', 'member'] }),
    dossierPart('convoy_escorts', 'cost', {
      read: ['admin', 'member'],
      fields: [{ field: 'cost', ...adminOnly }],
    }),
  ],
  // Adding a case from a page goes through a `forms[]` entry placed with
  // `formRef` — the page form never creates a row on its own.
  forms: [
    {
      id: 1,
      name: 'new-case',
      title: 'New case',
      submitTo: { table: 'cases' },
      fields: [
        { kind: 'table-field' as const, column: 'title' },
        { kind: 'table-field' as const, column: 'status' },
        { kind: 'table-field' as const, column: 'quarantine_flag' },
        { kind: 'table-field' as const, column: 'sealed_memo' },
        { kind: 'table-field' as const, column: 'embargo_until' },
        { kind: 'table-field' as const, column: 'bounty_cents' },
      ],
    },
    {
      id: 2,
      name: 'open-case',
      title: 'Open a case',
      submitTo: { table: 'cases' },
      fields: [
        { kind: 'table-field' as const, column: 'title' },
        { kind: 'table-field' as const, column: 'client' },
        { kind: 'table-field' as const, column: 'quarantine_flag' },
      ],
    },
  ],
  pages: [
    {
      name: 'grid',
      path: '/g-grid',
      meta: { lang: 'en-US', title: 'Cases grid', description: 'Cases as a grid' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'cases' },
          columns: [
            { field: 'title' },
            { field: 'status' },
            { field: 'quarantine_flag' },
            { field: 'sealed_memo' },
            { field: 'embargo_until' },
            { field: 'bounty_cents' },
          ],
          rowColorField: 'quarantine_flag',
          rowExpand: true,
        },
        { type: 'form' as const, props: { id: 'new-case-form' }, formRef: 'new-case' },
      ],
    },
    {
      name: 'board',
      path: '/g-kanban',
      meta: { lang: 'en-US', title: 'Cases board', description: 'Cases as a board' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'cases' },
          kanbanGroupBy: { field: 'status' },
          colorField: 'quarantine_flag',
          card: {
            children: [
              { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: 'Memo $record.sealed_memo' },
            ],
            footer: [{ field: 'embargo_until', format: 'short-date' as const }],
          },
        },
      ],
    },
    {
      name: 'calendar',
      path: '/g-calendar',
      meta: { lang: 'en-US', title: 'Cases calendar', description: 'Cases on a calendar' },
      components: [
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'cases' },
          dateField: 'opened_on',
          endDateField: 'embargo_until',
          labelField: 'title',
          colorField: 'quarantine_flag',
          calendarEvent: {
            onEventClick: { type: 'navigate' as const, path: '/memos/$record.sealed_memo' },
          },
        },
      ],
    },
    {
      name: 'timeline',
      path: '/g-timeline',
      meta: { lang: 'en-US', title: 'Cases timeline', description: 'Cases on a timeline' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'cases' },
          props: {
            startField: 'opened_on',
            endField: 'embargo_until',
            labelField: 'title',
            colorField: 'quarantine_flag',
          },
        },
      ],
    },
    {
      name: 'chart',
      path: '/g-chart',
      meta: { lang: 'en-US', title: 'Cases chart', description: 'Cases charted' },
      components: [
        {
          type: 'chart' as const,
          chartType: 'bar' as const,
          dataSource: { table: 'cases' },
          xAxis: { field: 'quarantine_flag' },
          chartAggregate: { function: 'count' as const, groupBy: 'quarantine_flag' },
        },
        {
          type: 'chart' as const,
          chartType: 'bar' as const,
          dataSource: { table: 'cases' },
          xAxis: { field: 'status' },
          chartAggregate: { function: 'sum' as const, field: 'bounty_cents', groupBy: 'status' },
        },
      ],
    },
    {
      name: 'gallery',
      path: '/g-gallery',
      meta: { lang: 'en-US', title: 'Cases gallery', description: 'Cases as cards' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: { table: 'cases' },
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: 'Memo $record.sealed_memo' },
            ],
          },
        },
      ],
    },
    {
      name: 'list',
      path: '/g-list',
      meta: { lang: 'en-US', title: 'Cases list', description: 'Cases as a list' },
      components: [
        {
          type: 'list' as const,
          dataSource: { table: 'cases' },
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
            { type: 'text' as const, element: 'p' as const, content: 'Memo $record.sealed_memo' },
          ],
        },
      ],
    },
    {
      name: 'kpi',
      path: '/g-kpi',
      meta: { lang: 'en-US', title: 'Cases KPI', description: 'Cases counted' },
      components: [
        {
          type: 'kpi' as const,
          label: 'Bounty paid',
          dataSource: { table: 'cases' },
          kpiAggregate: { function: 'sum' as const, field: 'bounty_cents' },
        },
      ],
    },
    {
      name: 'search',
      path: '/g-search',
      meta: { lang: 'en-US', title: 'Cases search', description: 'Search the cases' },
      components: [
        {
          type: 'list' as const,
          dataSource: {
            table: 'cases',
            mode: 'search' as const,
            searchFields: ['title', 'sealed_memo'],
          },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              subtitle: '$record.sealed_memo',
              badge: '$record.quarantine_flag',
            },
          },
        },
      ],
    },
    {
      name: 'sidebar',
      path: '/g-sidebar',
      meta: { lang: 'en-US', title: 'Cases sidebar', description: 'Cases in the sidebar' },
      layout: {
        sidebar: [
          {
            dataSource: { table: 'cases' },
            template: { label: '$record.title $record.sealed_memo', href: '/g-sidebar' },
          },
        ],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Case desk' }],
    },
    {
      name: 'drawer',
      path: '/g-drawer',
      meta: { lang: 'en-US', title: 'Case drawer', description: 'One case in a drawer' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'cases' },
          columns: [{ field: 'title' }],
          onRowClick: { action: 'openSheet' as const, component: 'case-detail' },
        },
        {
          type: 'sheet' as const,
          id: 'case-detail',
          role: 'region',
          props: { title: 'Case file' },
          dataSource: { table: 'cases' },
          recordFields: [
            { name: 'title', type: 'single-line-text' as const },
            { name: 'quarantine_flag', type: 'single-select' as const },
            { name: 'sealed_memo', type: 'single-line-text' as const },
            { name: 'embargo_until', type: 'date' as const },
            { name: 'bounty_cents', type: 'integer' as const },
          ],
        },
      ],
    },
    {
      name: 'related',
      path: '/g-related',
      meta: { lang: 'en-US', title: 'Client drawer', description: 'A client and its cases' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'clients' },
          columns: [{ field: 'name' }],
          onRowClick: { action: 'openSheet' as const, component: 'client-detail' },
        },
        {
          type: 'sheet' as const,
          id: 'client-detail',
          role: 'region',
          props: { title: 'Client file' },
          dataSource: { table: 'clients' },
          recordFields: [{ name: 'name', type: 'single-line-text' as const }],
          related: [
            {
              label: 'Cases',
              table: 'cases',
              field: 'client',
              columns: [
                { field: 'title', label: 'Case' },
                { field: 'sealed_memo', label: 'Memo' },
                { field: 'quarantine_flag', label: 'Flag' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'form',
      path: '/g-form',
      meta: { lang: 'en-US', title: 'New case', description: 'Open a case for a client' },
      components: [
        { type: 'form' as const, props: { id: 'open-case-form' }, formRef: 'open-case' },
      ],
    },
    {
      name: 'dossier',
      path: '/g-dossier/:id',
      meta: { lang: 'en-US', title: 'Dossier', description: 'One dossier and its totals' },
      dataSource: { table: 'dossiers', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        { type: 'text' as const, content: 'Pages: $record.pages_filed' },
        { type: 'text' as const, content: 'Goods: $record.goods_total' },
        { type: 'text' as const, content: 'Sittings: $record.sittings_total' },
        { type: 'text' as const, content: 'Trips: $record.trips_total' },
      ],
    },
  ],
} as const

const SEED: string[] = [
  "INSERT INTO clients (id, name, kyc_grade) VALUES (100, 'Northwind Atelier', 'Grade Tungsten')",
  "INSERT INTO cases (id, title, status, opened_on, amount, client, quarantine_flag, sealed_memo, embargo_until, bounty_cents) VALUES (100, 'Harbor lease dispute', 'Open', CURRENT_DATE, 4200, 100, 'Vermilion lockdown', 'Perihelion clause', '2031-07-19', 918273)",
  "INSERT INTO dossiers (id, title) VALUES (100, 'Quayside warehouse')",
  'INSERT INTO case_filings (pages, dossier) VALUES (73461, 100)',
  'INSERT INTO contraband_vault (worth, dossier) VALUES (58237, 100)',
  'INSERT INTO tribunal_hearings (fee, dossier) VALUES (64918, 100)',
  'INSERT INTO convoy_escorts (cost, dossier) VALUES (39572, 100)',
]

/** The page as served to its reader — HTML and island props, entities decoded. */
const servedPage = async (page: Page, path: string): Promise<string> => {
  const html = await (await page.request.get(path)).text()
  const decoded = html
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
  return `${html}\n${decoded}`
}

/** The hidden-field strings a payload carries. */
const hiddenStringsIn = (payload: string): readonly string[] =>
  HIDDEN_STRINGS.filter((needle) => payload.includes(needle))

/** Control: the admin's copy of the page carries the strings its component is configured with. */
const expectAdminPageToName = async (
  page: Page,
  path: string,
  strings: readonly string[]
): Promise<void> => {
  const payload = await servedPage(page, path)
  expect(strings.filter((needle) => !payload.includes(needle))).toEqual([])
}

/** Control: the records API hands the member the case without any hidden field. */
const expectApiToWithholdHiddenFields = async (page: Page): Promise<void> => {
  const body = await (await page.request.get('/api/tables/cases/records')).json()
  expect(body.records[0].fields.title).toBe('Harbor lease dispute')
  expect(hiddenStringsIn(JSON.stringify(body))).toEqual([])
}

/** The member's copy of the page carries none of the hidden-field strings, anywhere. */
const expectPageToNameNoHiddenField = async (page: Page, path: string): Promise<void> => {
  expect(hiddenStringsIn(await servedPage(page, path))).toEqual([])
}

/** What a member may not be told on a dossier's page: the tables behind totals closed to her, and those totals. */
const CLOSED_TO_MEMBER = [
  // The seized goods: a table she may not read
  'contraband_vault',
  '58237',
  // The hearings: a table she reads, whose total on the dossier she may not
  'tribunal_hearings',
  '64918',
  // The escorts: a table and a total she reads, over a cost she may not
  'convoy_escorts',
  '39572',
] as const

/** The tables a served record page says its record is read from. */
const tablesNamedByRecordPage = (payload: string): readonly string[] =>
  (/<main\b[^>]*\bdata-reads="([^"]*)"/.exec(payload)?.[1] ?? '').split(',').toSorted()

/** APP-PAGES-HIDDEN-NAMES-021, as a member */
const expectDossierPageToNameOnlyWhatSheReads = async (page: Page): Promise<void> => {
  const payload = await servedPage(page, '/g-dossier/100')

  // (control) the page is served to her with the total she reads, and names the table behind it
  expect(payload).toContain('Quayside warehouse')
  expect(payload).toContain('Pages: 73461')
  expect(tablesNamedByRecordPage(payload)).toEqual(['case_filings', 'dossiers'])

  // Nothing in the page names a table behind a total closed to her, nor gives that total
  expect(CLOSED_TO_MEMBER.filter((needle) => payload.includes(needle))).toEqual([])
}

/** Boot the desk, seed one client and one case, and sign Inès in as an admin. */
const bootAsAdmin = async (fixtures: {
  readonly startServerWithSchema: (app: typeof payloadGuardApp) => Promise<unknown>
  readonly executeQuery: (sql: string[]) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string; password: string }) => Promise<unknown>
}): Promise<void> => {
  await fixtures.startServerWithSchema(payloadGuardApp)
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedAdmin({
    email: 'ines@case-desk.example',
    password: 'AdminPass123!',
  })
}

const MEMBER = { email: 'theo@case-desk.example', password: 'MemberPass123!' }

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a page names no field its reader may not read', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-001: a grid page, with its row-expand panel and a form placed with formRef, names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a case grid showing four admin-only fields, with a row-expand
      // panel and a `forms[]` entry placed beside it with formRef
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names every one of them
      await expectAdminPageToName(page, '/g-grid', [
        'quarantine_flag',
        'sealed_memo',
        'embargo_until',
        'bounty_cents',
        'Vermilion lockdown',
      ])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-grid')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-002: a board page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a board coloured by an admin-only flag, whose cards print an
      // admin-only memo and an admin-only date
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names the flag, the memo and the date
      await expectAdminPageToName(page, '/g-kanban', [
        'quarantine_flag',
        'sealed_memo',
        'embargo_until',
      ])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-kanban')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-003: a calendar page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a calendar ending its events on an admin-only date, coloured by
      // an admin-only flag, each event opening a path built from an admin-only memo
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names all three fields
      await expectAdminPageToName(page, '/g-calendar', [
        'embargo_until',
        'quarantine_flag',
        'Vermilion lockdown',
        'sealed_memo',
      ])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-calendar')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-004: a timeline page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a timeline ending its bars on an admin-only date and colouring
      // them by an admin-only flag
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names both fields
      await expectAdminPageToName(page, '/g-timeline', [
        'embargo_until',
        'quarantine_flag',
        'Vermilion lockdown',
      ])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-timeline')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-005: a chart page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one chart grouped by an admin-only flag, one summing an
      // admin-only amount
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names the flag, its options and the amount
      await expectAdminPageToName(page, '/g-chart', [
        'quarantine_flag',
        'Vermilion lockdown',
        'bounty_cents',
      ])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-chart')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-006: a gallery page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a gallery whose cards print an admin-only memo
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names the memo field
      await expectAdminPageToName(page, '/g-gallery', ['sealed_memo'])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-gallery')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-007: a list page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a server-drawn list whose rows print an admin-only memo
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page prints the memo
      await expectAdminPageToName(page, '/g-list', ['Perihelion clause'])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-list')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-008: a KPI page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a KPI summing an admin-only amount
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names the amount, or prints its sum
      const adminPayload = await servedPage(page, '/g-kpi')
      expect(hiddenStringsIn(adminPayload).length).toBeGreaterThan(0)

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-kpi')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-009: a search page names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a search list over an admin-only memo, whose items print the
      // memo and badge the admin-only flag
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names the memo field
      await expectAdminPageToName(page, '/g-search', ['sealed_memo'])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-search')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-010: a page whose sidebar lists records names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a sidebar section whose entries print an admin-only memo
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's sidebar prints the memo
      await expectAdminPageToName(page, '/g-sidebar', ['Perihelion clause'])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-sidebar')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-011: a page with a record drawer open names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a drawer listing four admin-only fields of a case, open on it
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names them
      await expectAdminPageToName(page, '/g-drawer?record=100', [
        'quarantine_flag',
        'sealed_memo',
        'embargo_until',
        'bounty_cents',
      ])

      // WHEN: a member opens the same page on the same case
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-drawer?record=100')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-012: a page with a drawer listing related records names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a client drawer whose related section lists the client's cases
      // with an admin-only memo and flag column, open on the client
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page names both columns
      await expectAdminPageToName(page, '/g-related?record=100', ['sealed_memo', 'quarantine_flag'])

      // WHEN: a member opens the same page on the same client
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-related?record=100')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-013: a form offering relationship choices names no field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a `forms[]` entry, placed with formRef, picking the case's client
      // among clients whose screening grade only an admin reads, and offering
      // an admin-only flag
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's form offers the flag with its options
      await expectAdminPageToName(page, '/g-form', ['quarantine_flag', 'Vermilion lockdown'])

      // WHEN: a member opens the same form
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      // THEN: nothing on it names a field she may not read
      await expectPageToNameNoHiddenField(page, '/g-form')
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-021: a record’s own page names no table behind a total its reader is not shown: a table she may not read, a total closed to her, or a total over a field closed to her',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a dossier's page showing four totals, each added up from another
      // table; a member is shown the first, and the other three are closed to her
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })

      // AND (control): the admin's page gives the four totals and names the
      // table behind each
      const adminPayload = await servedPage(page, '/g-dossier/100')
      expect(tablesNamedByRecordPage(adminPayload)).toEqual([
        'case_filings',
        'contraband_vault',
        'convoy_escorts',
        'dossiers',
        'tribunal_hearings',
      ])
      expect(CLOSED_TO_MEMBER.filter((needle) => !adminPayload.includes(needle))).toEqual([])

      // WHEN: a member opens the same page
      await createAuthenticatedMember(MEMBER)

      // THEN: it names the one table behind the total she is shown, and
      // nothing on it names the three others or gives their totals
      await expectDossierPageToNameOnlyWhatSheReads(page)
    }
  )

  // @regression — one boot; no page names a hidden field
  test(
    'APP-PAGES-HIDDEN-NAMES-REGRESSION: a member reads a timeline, chart, list, sidebar and drawer page, none naming a field she may not read',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await bootAsAdmin({ startServerWithSchema, executeQuery, createAuthenticatedAdmin })
      await createAuthenticatedMember(MEMBER)
      await expectApiToWithholdHiddenFields(page)

      await test.step('APP-PAGES-HIDDEN-NAMES-004: a timeline page', async () => {
        await expectPageToNameNoHiddenField(page, '/g-timeline')
      })

      await test.step('APP-PAGES-HIDDEN-NAMES-005: a chart page', async () => {
        await expectPageToNameNoHiddenField(page, '/g-chart')
      })

      await test.step('APP-PAGES-HIDDEN-NAMES-007: a list page', async () => {
        await expectPageToNameNoHiddenField(page, '/g-list')
      })

      await test.step('APP-PAGES-HIDDEN-NAMES-010: a page with a record sidebar', async () => {
        await expectPageToNameNoHiddenField(page, '/g-sidebar')
      })

      await test.step('APP-PAGES-HIDDEN-NAMES-011: a page with a record drawer open', async () => {
        await expectPageToNameNoHiddenField(page, '/g-drawer?record=100')
      })

      await test.step('APP-PAGES-HIDDEN-NAMES-021: a record’s own page over totals closed to her', async () => {
        await expectDossierPageToNameOnlyWhatSheReads(page)
      })

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-2: a member reads a grid, board, calendar, gallery, KPI, search, related-records and form page, none naming a field she may not read', async () => {
          await bootAsAdmin({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            executeQuery,
            createAuthenticatedAdmin,
          })
          await createAuthenticatedMember(MEMBER)
          await expectApiToWithholdHiddenFields(page)
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-001: a grid page with its row-expand panel and a form placed with formRef', async () => {
          await expectPageToNameNoHiddenField(page, '/g-grid')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-002: a board page', async () => {
          await expectPageToNameNoHiddenField(page, '/g-kanban')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-013: a form placed with formRef offering relationship choices', async () => {
          await expectPageToNameNoHiddenField(page, '/g-form')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-003: a calendar page', async () => {
          await expectPageToNameNoHiddenField(page, '/g-calendar')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-006: a gallery page', async () => {
          await expectPageToNameNoHiddenField(page, '/g-gallery')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-008: a KPI page', async () => {
          await expectPageToNameNoHiddenField(page, '/g-kpi')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-009: a search page', async () => {
          await expectPageToNameNoHiddenField(page, '/g-search')
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-012: a drawer listing related records', async () => {
          await expectPageToNameNoHiddenField(page, '/g-related?record=100')
        })
      }

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-3: a member reads deal cards that name no field she may not read', async () => {
          await startServerWithSchema(kanbanCardTemplateApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, settlement_code) VALUES ('Harbor renewal', 'Prospect', 'ESC-7781')"
          )
          await createAuthenticatedMember({
            email: 'theo@cards.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-014: a card drops its parts naming a hidden field', async () => {
          await page.goto('/deal-cards')
          await expect(page.locator('[data-card]').first()).toContainText('Harbor renewal')
          await expect(page.locator('[data-card]').first()).not.toContainText('Ref')
          const memberPayload = await dealCardsPayloadOf(page)
          expect(memberPayload).not.toContain('settlement_code')
          expect(memberPayload).not.toContain('Escrow settlement reference')
        })
      }

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-4: a signed-out visitor reads a public events page that names no staff-only field', async () => {
          await startServerWithSchema(publicEventsApp, { freshDatabase: true })
          await executeQuery(SEED_PUBLIC_EVENTS)
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-015: a public page names no staff-only field', async () => {
          expect(publicHiddenStringsIn(await servedPage(page, '/whats-on'))).toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-5: a member reads a case search that names no admin-only field, though projects share the names', async () => {
          await startServerWithSchema(sharedNamesApp, { freshDatabase: true })
          await executeQuery(SEED)
          await createAuthenticatedMember(MEMBER)
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-016: the case search names no admin-only field', async () => {
          const memberCases = await searchListPropsOf(page, 'case-search')
          expect(memberCases).not.toContain('sealed_memo')
          expect(memberCases).not.toContain('quarantine_flag')
          expect(await searchListPropsOf(page, 'project-search')).toContain('$record.sealed_memo')
        })
      }

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-6: a signed-out visitor reads a locker page and a crew drawer that name nothing of a table only signed-in members read', async () => {
          await startServerWithSchema(clubhouseApp, { freshDatabase: true })
          await executeQuery(SEED_CLUBHOUSE)
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-017: the page, the table doors and the drawer name nothing she may not read', async () => {
          const refusal = await page.request.get('/api/tables/lockers/records')
          expect(refusal.status()).toBe(401)
          const visitorPayload = await servedPage(page, '/lockers')
          expect(visitorPayload).toContain('<title>Lockers')
          expect(LOCKER_STRINGS.filter((needle) => visitorPayload.includes(needle))).toEqual([])
          for (const door of GATED_TABLE_DOORS) {
            expect((await page.request.get(door)).status(), door).toBe(refusal.status())
          }
          const crewPayload = await servedPage(page, '/crews?record=100')
          expect(crewPayload).toContain('Crew file')
          expect(
            [...LOCKER_STRINGS, ...KEY_STRINGS].filter((needle) => crewPayload.includes(needle))
          ).toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-HIDDEN-NAMES-REGRESSION-7: a visitor signs in on a front desk whose contacts hide their email, and sign-in forms keep their credentials while a bound sign-up form still hides its admin-only field', async () => {
          await startServerWithSchema(harbourOfficeApp, { freshDatabase: true })
          await executeQuery(SEED_HARBOUR_CONTACTS)
          await createAuthenticatedAdmin(HARBOURMASTER)
          await page.context().clearCookies()
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-018: the sign-in form keeps its email input once its scripts run', async () => {
          const visitorCopy = await servedPage(page, '/front-desk')
          expect(visitorCopy).not.toContain('Mailbox on file')
          await page.goto('/front-desk')
          expect(fieldNamesOf(await authFormPropsOf(page, 'staff-sign-in'))).toEqual([
            'email',
            'password',
          ])
          expect(await hydratedAuthInputs(page)).toEqual(['email:email', 'password:password'])
          await page.getByLabel('Email address').fill(HARBOURMASTER.email)
          await page.getByLabel('Password', { exact: true }).fill(HARBOURMASTER.password)
          await page.getByRole('button', { name: 'Sign in' }).click()
          await expect(page.getByText('ilse.varga@harbour-office.example')).toBeVisible()
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-019: a sign-up form bound to a table names no field of it the visitor may not read', async () => {
          await startServerWithSchema(berthApplicationsApp, { freshDatabase: true })
          await page.context().clearCookies()
          const visitorCopy = await servedPage(page, '/apply')
          expect(visitorCopy).not.toContain('vetting_remark')
          expect(visitorCopy).not.toContain('Harbour vetting remark')
          await page.goto('/apply')
          expect(await hydratedAuthInputs(page)).toEqual(['email:email', 'password:password'])
        })

        await test.step('APP-PAGES-HIDDEN-NAMES-020: a social sign-in keeps its provider', async () => {
          await startServerWithSchema(memberPortalApp, { freshDatabase: true, env: GOOGLE_ENV })
          await page.goto('/login')
          expect((await authFormPropsOf(page, 'social-sign-in'))['provider']).toBe('google')
          await expect(
            page.locator('[data-island="auth-form"][data-island-ready="true"]')
          ).toBeAttached()
          await expect(page.locator('[data-oauth-provider="google"]')).toBeEnabled()
        })
      }

      const claim =
        await test.step('APP-PAGES-HIDDEN-NAMES-023: a grid on a view its reader may not open names nothing of it', async () => {
          await page.context().clearCookies()
          return expectClosedGridToNameNothing(
            {
              page,
              request: page.request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              createAuthenticatedMember,
            },
            'sqlite'
          )
        })

      await test.step('APP-PAGES-HIDDEN-NAMES-022: a text naming a field through a link prints nothing in its place', async () => {
        await expectLinkedTextToPrintNothing(page, claim)
      })
    }
  )
})

/**
 * A board's card template drops every part naming a field its reader may not
 * read (`APP-PAGES-HIDDEN-NAMES-014`), as a list's row template already does. Each
 * deal card prints its name and, below it, the settlement reference only an
 * admin may read, and a click on it follows a path built from that reference.
 * For a member the card prints the name alone, and the page names neither the
 * reference field nor its label.
 */
const kanbanCardTemplateApp = {
  name: 'deal-cards',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
        {
          name: 'settlement_code',
          label: 'Escrow settlement reference',
          type: 'single-line-text' as const,
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'settlement_code', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'cards',
      path: '/deal-cards',
      meta: { lang: 'en-US', title: 'Deal cards', description: 'Deals as cards' },
      components: [
        {
          type: 'kanban' as const,
          dataSource: { table: 'deals' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text' as const, element: 'h2' as const, content: '$record.name' },
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Ref $record.settlement_code',
              },
            ],
            onClick: { type: 'navigate' as const, path: '/settlements/$record.settlement_code' },
          },
        },
      ],
    },
  ],
} as const

/** The page a reader is served, island props decoded. */
const dealCardsPayloadOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/deal-cards')).text()
  return html.replace(/&quot;/g, '"').replace(/&amp;/g, '&')
}

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a board card names no field its reader may not read', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-014: a board card drops every part of its template naming a field its reader may not read, and the page does not name that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a deal board whose cards print a settlement reference only an admin reads
      await startServerWithSchema(kanbanCardTemplateApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, settlement_code) VALUES ('Harbor renewal', 'Prospect', 'ESC-7781')"
      )

      // AND (control): an admin's card prints the reference
      await createAuthenticatedAdmin({ email: 'ines@cards.example', password: 'AdminPass123!' })
      await page.goto('/deal-cards')
      await expect(page.locator('[data-card]').first()).toContainText('ESC-7781')
      expect(await dealCardsPayloadOf(page)).toContain('settlement_code')

      // AND (control): the records API hands a member the deal without its reference
      await createAuthenticatedMember({ email: 'theo@cards.example', password: 'MemberPass123!' })
      const records = await (await page.request.get('/api/tables/deals/records')).json()
      expect(records.records[0].fields.name).toBe('Harbor renewal')
      expect(records.records[0].fields.settlement_code).toBeUndefined()

      // WHEN: the member opens the board
      await page.goto('/deal-cards')

      // THEN: her card prints the deal's name...
      await expect(page.locator('[data-card]').first()).toContainText('Harbor renewal')

      // AND: not the line naming the reference
      await expect(page.locator('[data-card]').first()).not.toContainText('Ref')

      // AND: the page names neither the reference field nor its label
      const memberPayload = await dealCardsPayloadOf(page)
      expect(memberPayload).not.toContain('settlement_code')
      expect(memberPayload).not.toContain('Escrow settlement reference')
    }
  )
})

/**
 * The same guard for a signed-out visitor on a public page
 * (`APP-PAGES-HIDDEN-NAMES-015`). A public events listing anyone may read
 * keeps a door code, a booking channel and a sponsor fee for signed-in
 * staff. Its public page draws the events through a grid, a board, a
 * calendar, a gallery, a list, a search list and a KPI, each configured with
 * the staff-only fields as an author would.
 */
const staffOnly = { read: ['admin', 'member'], write: ['admin'] } as const

const publicEventsApp = {
  name: 'events-hall',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'events',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'starts_on', type: 'date' as const },
        { name: 'room', type: 'single-select' as const, options: ['Main hall', 'Studio'] },
        {
          name: 'door_code',
          label: 'Backstage keypad sequence',
          type: 'single-line-text' as const,
        },
        {
          name: 'booking_channel',
          label: 'Promoter settlement route',
          type: 'single-select' as const,
          options: [
            { value: 'Quicksilver escrow', color: '#EF4444' },
            { value: 'Tamarind ledger', color: '#3B82F6' },
          ],
        },
        { name: 'sponsor_fee', label: 'Underwriter retainer', type: 'integer' as const },
      ],
      permissions: {
        read: 'all' as const,
        fields: [
          { field: 'door_code', ...staffOnly },
          { field: 'booking_channel', ...staffOnly },
          { field: 'sponsor_fee', ...staffOnly },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'whats-on',
      path: '/whats-on',
      meta: { lang: 'en-US', title: "What's on", description: 'Upcoming events' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'events' },
          columns: [{ field: 'title' }, { field: 'door_code' }, { field: 'booking_channel' }],
          rowColorField: 'booking_channel',
        },
        {
          type: 'kanban' as const,
          dataSource: { table: 'events' },
          kanbanGroupBy: { field: 'room' },
          colorField: 'booking_channel',
          card: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: 'Code $record.door_code' },
            ],
          },
        },
        {
          type: 'event-calendar' as const,
          dataSource: { table: 'events' },
          dateField: 'starts_on',
          labelField: 'title',
          colorField: 'booking_channel',
        },
        {
          type: 'gallery' as const,
          dataSource: { table: 'events' },
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              { type: 'text' as const, element: 'p' as const, content: 'Code $record.door_code' },
            ],
          },
        },
        {
          type: 'list' as const,
          dataSource: { table: 'events' },
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
            { type: 'text' as const, element: 'p' as const, content: 'Code $record.door_code' },
          ],
        },
        {
          type: 'list' as const,
          dataSource: {
            table: 'events',
            mode: 'search' as const,
            searchFields: ['title', 'door_code'],
          },
          listDisplay: { itemTemplate: { title: '$record.title', subtitle: '$record.door_code' } },
        },
        {
          type: 'kpi' as const,
          label: 'Sponsorship raised',
          dataSource: { table: 'events' },
          kpiAggregate: { function: 'sum' as const, field: 'sponsor_fee' },
        },
      ],
    },
  ],
} as const

/** Every string that identifies a field a signed-out visitor may not read. */
const PUBLIC_HIDDEN_STRINGS = [
  'door_code',
  'booking_channel',
  'sponsor_fee',
  'Backstage keypad sequence',
  'Promoter settlement route',
  'Underwriter retainer',
  'Quicksilver escrow',
  'Tamarind ledger',
  'KX-4471-ZB',
  '736251',
] as const

const SEED_PUBLIC_EVENTS: string[] = [
  "INSERT INTO events (id, title, starts_on, room, door_code, booking_channel, sponsor_fee) VALUES (100, 'Harbor jazz night', CURRENT_DATE, 'Main hall', 'KX-4471-ZB', 'Quicksilver escrow', 736251)",
]

/** The public-page strings a payload carries. */
const publicHiddenStringsIn = (payload: string): readonly string[] =>
  PUBLIC_HIDDEN_STRINGS.filter((needle) => payload.includes(needle))

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a public page names no field a signed-out visitor may not read', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-015: a public page names no field a signed-out visitor may not read, whichever component draws it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a public events listing whose door code, booking channel and
      // sponsor fee only signed-in staff read
      await startServerWithSchema(publicEventsApp)
      await executeQuery(SEED_PUBLIC_EVENTS)

      // AND (control): an admin's copy of the public page names those fields
      await createAuthenticatedAdmin({ email: 'ines@events.example', password: 'AdminPass123!' })
      expect(publicHiddenStringsIn(await servedPage(page, '/whats-on'))).toEqual(
        expect.arrayContaining(['door_code', 'booking_channel', 'sponsor_fee'])
      )
      await page.context().clearCookies()

      // AND (control): the records API hands a signed-out visitor the event
      // without any staff-only field
      const api = await (await page.request.get('/api/tables/events/records')).json()
      expect(api.records[0].fields.title).toBe('Harbor jazz night')
      expect(publicHiddenStringsIn(JSON.stringify(api))).toEqual([])

      // WHEN: a signed-out visitor opens the public page
      const visitorPayload = await servedPage(page, '/whats-on')

      // THEN: the page draws the event...
      expect(visitorPayload).toContain('"table":"events"')

      // AND: nothing on it names a field she may not read
      expect(publicHiddenStringsIn(visitorPayload)).toEqual([])
    }
  )
})

/**
 * The guard on a page whose app declares, on ANOTHER table, a readable field
 * of the same name as a hidden one (`APP-PAGES-HIDDEN-NAMES-016`).
 *
 * The case desk's `sealed_memo` and `quarantine_flag` stay admin-only; a
 * projects table, which members read, declares its own `sealed_memo` and
 * `quarantine_flag`. A field name readable on one table is no proof that the
 * same name is readable on the next one.
 */
const sharedNamesApp = {
  ...payloadGuardApp,
  tables: [
    ...payloadGuardApp.tables,
    {
      name: 'projects',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'sealed_memo', label: 'Project memo', type: 'single-line-text' as const },
        {
          name: 'quarantine_flag',
          label: 'Project flag',
          type: 'single-select' as const,
          options: ['Green', 'Amber'],
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'shared-names-search',
      path: '/g-shared-search',
      meta: { lang: 'en-US', title: 'Search', description: 'Search cases and projects' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'case-search' },
          dataSource: {
            table: 'cases',
            mode: 'search' as const,
            searchFields: ['title', 'sealed_memo'],
          },
          listDisplay: {
            itemTemplate: {
              title: '$record.title',
              subtitle: '$record.sealed_memo',
              badge: '$record.quarantine_flag',
            },
          },
        },
        {
          type: 'list' as const,
          props: { id: 'project-search' },
          dataSource: {
            table: 'projects',
            mode: 'search' as const,
            searchFields: ['title', 'sealed_memo'],
          },
          listDisplay: {
            itemTemplate: { title: '$record.title', subtitle: '$record.sealed_memo' },
          },
        },
      ],
    },
  ],
}

/** The island props of the search list with id `id`, entities decoded. */
const searchListPropsOf = async (page: Page, id: string): Promise<string> => {
  const html = await (await page.request.get('/g-shared-search')).text()
  const host = html.match(new RegExp(`id="${id}"[^>]*?data-island-props="([^"]*)"`))
  expect(host).not.toBeNull()
  return (host?.[1] ?? '')
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a field name readable on another table does not unmask a hidden one', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-016: a search list names no field its reader may not read on its own table, though another table declares a readable field of the same name',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the case desk, beside a projects table members read, whose own
      // `sealed_memo` and `quarantine_flag` share the names of two admin-only
      // case fields
      await startServerWithSchema(sharedNamesApp)
      await executeQuery(SEED)
      await createAuthenticatedAdmin({ email: 'ines@case-desk.example', password: 'AdminPass123!' })

      // AND (control): the admin's case search names both case fields
      const adminCases = await searchListPropsOf(page, 'case-search')
      expect(adminCases).toContain('sealed_memo')
      expect(adminCases).toContain('quarantine_flag')

      // WHEN: a member opens the page
      await createAuthenticatedMember(MEMBER)
      const memberCases = await searchListPropsOf(page, 'case-search')

      // THEN: the case search still lists the cases...
      expect(memberCases).toContain('Harbor lease dispute')

      // AND: names neither admin-only case field
      expect(memberCases).not.toContain('sealed_memo')
      expect(memberCases).not.toContain('quarantine_flag')

      // AND (control): the project search keeps the project field she reads
      expect(await searchListPropsOf(page, 'project-search')).toContain('$record.sealed_memo')
    }
  )
})

/**
 * A page drawing a table that only signed-in members read
 * (`APP-PAGES-HIDDEN-NAMES-017`). The records API answers a signed-out visitor
 * 401 on it, so the page must not tell her what it holds either: no field
 * name, no field type, no view.
 *
 * The table API's own doors — the definition, the view list and the
 * permission map — answer her as the records API does, for a table that says
 * `read: 'authenticated'` and for one whose own `read: 'all'` its inheritance
 * overrides to signed-in members. A public page's drawer listing the records related to a crew she
 * may read answers the same way: it judges each related table on the read its inheritance resolves,
 * never on the table's own `read` alone.
 */
const clubhouseApp = {
  name: 'rowing-club',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 2,
      name: 'crews',
      fields: [{ id: 1, name: 'crew_name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 1,
      name: 'lockers',
      fields: [
        { id: 1, name: 'locker_label', type: 'single-line-text' as const },
        { id: 2, name: 'combination_dial_secret', type: 'single-line-text' as const },
        { id: 3, name: 'steward_hotline', type: 'phone-number' as const },
        { id: 4, name: 'crew', type: 'relationship' as const, relatedTable: 'crews' },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'night-shift',
          name: 'Night shift roster',
          filters: { field: 'locker_label', operator: 'equals', value: 'Boathouse annex' },
        },
      ],
    },
    {
      id: 3,
      name: 'boathouse_keys',
      fields: [
        { id: 1, name: 'key_tag', type: 'single-line-text' as const },
        { id: 2, name: 'alarm_override_pin', type: 'single-line-text' as const },
        { id: 3, name: 'crew', type: 'relationship' as const, relatedTable: 'crews' },
      ],
      permissions: {
        read: 'all' as const,
        inherit: 'lockers',
        override: { read: 'authenticated' as const },
      },
    },
  ],
  pages: [
    {
      name: 'lockers',
      path: '/lockers',
      meta: { lang: 'en-GB', title: 'Lockers', description: 'Club lockers' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'lockers', view: 'night-shift' },
          columns: [{ field: 'locker_label', label: 'Locker' }],
        },
      ],
    },
    {
      name: 'crews',
      path: '/crews',
      meta: { lang: 'en-GB', title: 'Crews', description: 'Club crews' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'crews' },
          columns: [{ field: 'crew_name', label: 'Crew' }],
          onRowClick: { action: 'openSheet' as const, component: 'crew-detail' },
        },
        {
          type: 'sheet' as const,
          id: 'crew-detail',
          role: 'region',
          props: { title: 'Crew file' },
          dataSource: { table: 'crews' },
          recordFields: [{ name: 'crew_name', type: 'single-line-text' as const }],
          related: [
            { label: 'Assigned lockers', table: 'lockers', field: 'crew' },
            { label: 'Keys held', table: 'boathouse_keys', field: 'crew' },
          ],
        },
      ],
    },
  ],
} as const

const SEED_CLUBHOUSE = [
  "INSERT INTO crews (id, crew_name) VALUES (100, 'Dawn eight')",
  "INSERT INTO lockers (id, locker_label, combination_dial_secret, steward_hotline, crew) VALUES (100, 'Locker 3', '27-04-19', '+44 20 7946 0958', 100)",
  "INSERT INTO boathouse_keys (id, key_tag, alarm_override_pin, crew) VALUES (100, 'Boat shed master', '0451', 100)",
]

/** Every string that says what the boathouse keys table holds, its drawer section included. */
const KEY_STRINGS = ['alarm_override_pin', 'Keys held', 'Boat shed master'] as const

/** Every string that says what the lockers table holds. */
const LOCKER_STRINGS = [
  'combination_dial_secret',
  'steward_hotline',
  'Night shift roster',
  'Boathouse annex',
  '27-04-19',
] as const

/** The table API's doors that describe a table rather than list its rows, for both gated tables. */
const GATED_TABLE_DOORS = ['lockers', 'boathouse_keys'].flatMap((table) => [
  `/api/tables/${table}`,
  `/api/tables/${table}/views`,
  `/api/tables/${table}/permissions`,
])

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a page names nothing of a table a signed-out visitor may not read', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-017: a page drawing a table only signed-in members read names none of its fields or views to a visitor who is not signed in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the rowing club's locker page, over a table only signed-in
      // members read; its keys table, whose own `read: 'all'` its inheritance
      // overrides to signed-in members; and the public crews page, whose
      // drawer lists the lockers and keys of a crew
      await startServerWithSchema(clubhouseApp)
      await executeQuery(SEED_CLUBHOUSE)

      // AND (control): a member's copy of each page names what the tables
      // hold, and the table API's doors answer her
      await createAuthenticatedMember({ email: 'oars@club.example', password: 'MemberPass123!' })
      expect(await servedPage(page, '/lockers')).toContain('combination_dial_secret')
      const memberCrew = await servedPage(page, '/crews?record=100')
      expect(memberCrew).toContain('Assigned lockers')
      expect(memberCrew).toContain('Keys held')
      for (const door of GATED_TABLE_DOORS) {
        expect((await page.request.get(door)).status(), door).toBe(200)
      }
      await page.context().clearCookies()

      // AND (control): the records API refuses a visitor who is not signed in
      // on both tables
      const refusal = await page.request.get('/api/tables/lockers/records')
      expect(refusal.status()).toBe(401)
      expect((await page.request.get('/api/tables/boathouse_keys/records')).status()).toBe(401)

      // WHEN: a visitor who is not signed in opens the locker page
      const visitor = await page.request.get('/lockers')
      const visitorPayload = await servedPage(page, '/lockers')

      // THEN: the page is served to her...
      expect(visitor.status()).toBe(200)
      expect(visitorPayload).toContain('<title>Lockers')

      // AND: nothing on it says what the table holds
      expect(LOCKER_STRINGS.filter((needle) => visitorPayload.includes(needle))).toEqual([])

      // WHEN: she asks the table API for each table's definition, its views
      // and its permission map
      // THEN: each door answers her exactly as the records API does, and
      // names nothing either table holds
      for (const door of GATED_TABLE_DOORS) {
        const answer = await page.request.get(door)
        expect(answer.status(), door).toBe(refusal.status())
        const body = await answer.text()
        expect(
          [...LOCKER_STRINGS, ...KEY_STRINGS].filter((needle) => body.includes(needle)),
          door
        ).toEqual([])
      }

      // WHEN: she opens a crew in the public crews page's drawer
      const crewPayload = await servedPage(page, '/crews?record=100')

      // THEN: the drawer is served to her...
      expect(crewPayload).toContain('Crew file')

      // AND: it lists neither the lockers nor the keys of the crew, and names
      // nothing either table holds
      expect(crewPayload).not.toContain('Assigned lockers')
      expect(
        [...LOCKER_STRINGS, ...KEY_STRINGS].filter((needle) => crewPayload.includes(needle))
      ).toEqual([])
    }
  )
})

/**
 * A sign-in form is not a view of a table (`APP-PAGES-HIDDEN-NAMES-018` to
 * `-020`). Its inputs are credentials — the address and the password of an
 * account — and no table's field permissions say anything about them. A harbour office's public
 * front desk lists its contacts, whose `email` column only an admin reads, beside the staff sign-in
 * form; the form keeps both its inputs, in the server's markup and once its scripts have run. A
 * social sign-in keeps its `provider` key the same way when a table hides a field named `provider`.
 *
 * The exemption is the form's, not the field's: a sign-up form BOUND to a
 * table (`dataSource.table`) draws that table's fields, and a field of it the
 * visitor may not read is withheld (`-019`).
 */
const harbourOfficeApp = {
  name: 'harbour-office',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'display_name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', label: 'Mailbox on file', type: 'email' },
      ],
      permissions: {
        read: 'all',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'email', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'front-desk',
      path: '/front-desk',
      meta: { lang: 'en-GB', title: 'Front desk', description: 'Harbour office front desk' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'contacts' },
          columns: [
            { field: 'display_name', label: 'Contact' },
            { field: 'email', label: 'Mailbox on file' },
          ],
        },
        {
          type: 'form',
          props: { id: 'staff-sign-in' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            submitLabel: 'Sign in',
            fields: [
              { name: 'email', label: 'Email address', placeholder: 'you@example.com' },
              { name: 'password', label: 'Password' },
            ],
            onSuccess: { navigate: '/front-desk' },
          },
        },
      ],
    },
  ],
} as const

const SEED_HARBOUR_CONTACTS =
  "INSERT INTO contacts (id, display_name, email) VALUES (100, 'Quay master Ilse Varga', 'ilse.varga@harbour-office.example')"

const HARBOURMASTER = {
  email: 'harbourmaster@harbour-office.example',
  password: 'HarbourPass123!',
} as const

/** The `name` of every field the auth form's island props carry, as the server wrote them. */
const authFormPropsOf = async (page: Page, formId: string): Promise<Record<string, unknown>> => {
  const raw = await page
    .locator(`[data-island="auth-form"]:has(#${formId}), [data-island="auth-form"]#${formId}`)
    .first()
    .getAttribute('data-island-props')
  return JSON.parse(raw ?? '{}') as Record<string, unknown>
}

/**
 * A berth application page whose sign-up form is bound to the applicants
 * table: the applicant's address and password, and the harbour's vetting
 * remark, which only an admin reads (`-019`).
 */
const berthApplicationsApp = {
  name: 'berth-applications',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'applicants',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'password', type: 'single-line-text', required: true },
        {
          id: 3,
          name: 'vetting_remark',
          label: 'Harbour vetting remark',
          type: 'single-line-text',
        },
      ],
      permissions: {
        read: 'all',
        fields: [{ field: 'vetting_remark', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'apply',
      path: '/apply',
      meta: { lang: 'en-GB', title: 'Apply for a berth', description: 'Berth application' },
      components: [
        {
          type: 'form',
          props: { id: 'berth-sign-up' },
          dataSource: { table: 'applicants' },
          fields: [
            { field: 'email', label: 'Email address' },
            { field: 'password', label: 'Password' },
            { field: 'vetting_remark', label: 'Harbour vetting remark' },
          ],
          action: {
            type: 'auth',
            method: 'signup',
            strategy: 'email',
            onSuccess: { navigate: '/apply' },
          },
        },
      ],
    },
  ],
} as const

const BERTH_OFFICER = { email: 'berths@harbour-office.example', password: 'HarbourPass123!' }

/**
 * A member portal whose sign-in page offers Google, beside a list of linked
 * accounts whose `provider` field only an admin reads (`-020`).
 */
const memberPortalApp = {
  name: 'member-portal',
  auth: { strategies: [{ type: 'oauth', providers: ['google'] }] },
  tables: [
    {
      id: 1,
      name: 'linked_accounts',
      fields: [
        { id: 1, name: 'handle', type: 'single-line-text' },
        { id: 2, name: 'provider', type: 'single-line-text' },
      ],
      permissions: {
        read: 'all',
        fields: [{ field: 'provider', read: ['admin'], write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'login',
      path: '/login',
      meta: { lang: 'en-GB', title: 'Sign in', description: 'Member portal sign-in' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'linked_accounts' },
          columns: [
            { field: 'handle', label: 'Handle' },
            { field: 'provider', label: 'Provider' },
          ],
        },
        {
          type: 'form',
          props: { id: 'social-sign-in' },
          action: { type: 'auth', method: 'login', strategy: 'oauth', provider: 'google' },
        },
      ],
    },
  ],
} as const

const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
}

const fieldNamesOf = (props: Record<string, unknown>): readonly string[] =>
  ((props['fields'] ?? []) as readonly { readonly name: string }[]).map((field) => field.name)

/** The `name:type` of every input of the auth form once its island has rendered. */
const hydratedAuthInputs = async (page: Page): Promise<readonly string[]> => {
  const island = page.locator('[data-island="auth-form"][data-island-ready="true"]').first()
  await expect(island).toBeAttached()
  return island
    .locator('form input:not([type="hidden"])')
    .evaluateAll((inputs) =>
      inputs.map((input) => `${input.getAttribute('name')}:${input.getAttribute('type')}`)
    )
}

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a sign-in form keeps its credential inputs whatever a table hides', () => {
  test(
    'APP-PAGES-HIDDEN-NAMES-018: a sign-in form keeps its email and password inputs once its scripts run, though a table on the page hides a field named email',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a harbour office's public front desk listing its contacts, whose
      // `email` column only an admin reads, beside the staff sign-in form, and
      // a harbourmaster account
      await startServerWithSchema(harbourOfficeApp)
      await executeQuery(SEED_HARBOUR_CONTACTS)
      await createAuthenticatedAdmin(HARBOURMASTER)

      // AND (control): the harbourmaster's copy of the page draws the
      // mailbox column
      expect(await servedPage(page, '/front-desk')).toContain('Mailbox on file')
      await page.context().clearCookies()

      // AND (control): the records API hands a visitor the contact without
      // the mailbox
      const visitorRecords = await (await page.request.get('/api/tables/contacts/records')).text()
      expect(visitorRecords).toContain('Quay master Ilse Varga')
      expect(visitorRecords).not.toContain('ilse.varga@harbour-office.example')

      // WHEN: a visitor who is not signed in opens the front desk
      const visitorCopy = await servedPage(page, '/front-desk')
      await page.goto('/front-desk')

      // THEN: the contacts list names neither the mailbox column nor its value
      expect(visitorCopy).not.toContain('ilse.varga@harbour-office.example')
      expect(visitorCopy).not.toContain('Mailbox on file')
      await expect(page.getByText('Quay master Ilse Varga')).toBeVisible()
      await expect(page.getByText('ilse.varga@harbour-office.example')).toHaveCount(0)

      // AND: the sign-in form's island props carry both credential inputs
      expect(fieldNamesOf(await authFormPropsOf(page, 'staff-sign-in'))).toEqual([
        'email',
        'password',
      ])

      // AND: once the page's scripts have run, the form still has its email
      // input beside the password input
      expect(await hydratedAuthInputs(page)).toEqual(['email:email', 'password:password'])

      // WHEN: the harbourmaster signs in through that form
      await page.getByLabel('Email address').fill(HARBOURMASTER.email)
      await page.getByLabel('Password', { exact: true }).fill(HARBOURMASTER.password)
      await page.getByRole('button', { name: 'Sign in' }).click()

      // THEN: she is signed in, and the front desk now shows her the mailbox
      await expect(page.getByText('ilse.varga@harbour-office.example')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-019: a sign-up form bound to a table still names no field of that table its visitor may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a berth application page whose sign-up form is bound to the
      // applicants table: the applicant's address and password, and the
      // harbour's vetting remark, which only an admin reads
      await startServerWithSchema(berthApplicationsApp)

      // AND (control): an admin's copy of the page draws the vetting remark
      await createAuthenticatedAdmin(BERTH_OFFICER)
      expect(await servedPage(page, '/apply')).toContain('vetting_remark')
      await page.context().clearCookies()

      // WHEN: a visitor who is not signed in opens the application page
      const visitorCopy = await servedPage(page, '/apply')
      await page.goto('/apply')

      // THEN: the page names neither the vetting remark field nor its label —
      // in the form's island props nor in the form the server draws
      expect(visitorCopy).not.toContain('vetting_remark')
      expect(visitorCopy).not.toContain('Harbour vetting remark')

      // AND: the form keeps the inputs she may fill, before and after its
      // scripts run
      expect(fieldNamesOf(await authFormPropsOf(page, 'berth-sign-up'))).toEqual([
        'email',
        'password',
      ])
      expect(await hydratedAuthInputs(page)).toEqual(['email:email', 'password:password'])
    }
  )

  test(
    'APP-PAGES-HIDDEN-NAMES-020: a social sign-in keeps its provider though a table on the page hides a field named provider',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a member portal whose sign-in page offers Google, beside a list
      // of linked accounts whose `provider` field only an admin reads
      await startServerWithSchema(memberPortalApp, { env: GOOGLE_ENV })

      // WHEN: a visitor who is not signed in opens the sign-in page
      await page.goto('/login')

      // THEN: the social sign-in's island props still say which provider it
      // signs in with
      expect((await authFormPropsOf(page, 'social-sign-in'))['provider']).toBe('google')

      // AND: once the page's scripts have run, the Google button is there and
      // can be pressed
      await expect(
        page.locator('[data-island="auth-form"][data-island-ready="true"]')
      ).toBeAttached()
      const google = page.locator('[data-oauth-provider="google"]')
      await expect(google).toBeVisible()
      await expect(google).toBeEnabled()
    }
  )
})

/**
 * A claims desk: anyone signed in reads the claims and the garages; the expert
 * reports are read by admins only, and so is what a garage pays back. Each claim
 * copies a grade from its report, and a name and a rate from its garage.
 */
const claimsOverClosedLinksApp = {
  name: 'claims-over-links',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'expert_reports',
      fields: [
        { id: 1, name: 'report_title', type: 'single-line-text' as const },
        { id: 2, name: 'fraud_grade', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'garages',
      fields: [
        { id: 1, name: 'garage_name', type: 'single-line-text' as const },
        { id: 2, name: 'kickback_rate', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        fields: [{ field: 'kickback_rate', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'claims',
      fields: [
        { id: 1, name: 'claim_title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'report',
          type: 'relationship' as const,
          relatedTable: 'expert_reports',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'suspicion',
          type: 'lookup' as const,
          relationshipField: 'report',
          relatedField: 'fraud_grade',
        },
        {
          id: 4,
          name: 'garage',
          type: 'relationship' as const,
          relatedTable: 'garages',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'garage_label',
          type: 'lookup' as const,
          relationshipField: 'garage',
          relatedField: 'garage_name',
        },
        {
          id: 6,
          name: 'garage_rate',
          type: 'lookup' as const,
          relationshipField: 'garage',
          relatedField: 'kickback_rate',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      views: [
        {
          id: 'by-rate',
          name: 'Claims by rate',
          fields: ['claim_title', 'garage_rate'],
          groupBy: { field: 'garage_rate' },
          permissions: { read: ['admin'] },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'rates',
      path: '/rates',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'claims', view: 'by-rate' },
          columns: [{ field: 'claim_title', label: 'Claim' }],
        },
      ],
    },
    {
      name: 'claim',
      path: '/claims/:id',
      dataSource: { table: 'claims', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.claim_title' },
        {
          type: 'text' as const,
          element: 'p' as const,
          content: 'Repaired by $record.garage_label.',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          content: 'Rate: $record.garage.kickback_rate',
        },
        { type: 'text' as const, element: 'p' as const, content: 'File $record.claim_title.pdf' },
      ],
    },
  ],
}

/** Inès, an admin, files one claim with its report and its garage; answers its id. */
const fileLinkedClaim = async (
  request: APIRequestContext,
  createAuthenticatedAdmin: (data?: { email?: string }) => Promise<unknown>
): Promise<string> => {
  await createAuthenticatedAdmin({ email: 'ines@claims.example' })
  const add = async (table: string, fields: Readonly<Record<string, unknown>>) => {
    const answer = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(answer.status(), await answer.text()).toBe(201)
    return String(((await answer.json()) as { id: string | number }).id)
  }
  const report = await add('expert_reports', {
    report_title: 'Hail on the bonnet',
    fraud_grade: 'severe-doubt',
  })
  const garage = await add('garages', { garage_name: 'Garage Lefort', kickback_rate: 'twelve' })
  return add('claims', { claim_title: 'Hail damage', report, garage })
}

type ClosedGridFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
> & { readonly page: Page; readonly request: APIRequestContext }

/** -023: a grid on a view its reader may not open is empty and names nothing of it; answers the claim. */
const expectClosedGridToNameNothing = async (
  {
    page,
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
  }: ClosedGridFixtures,
  dialect: 'sqlite' | 'postgres'
): Promise<string> => {
  // GIVEN: a grid on a view only admins open, grouped by a field copied from the garage
  await startServerWithSchema(claimsOverClosedLinksApp, {
    databaseEngine: dialect,
    freshDatabase: true,
    mode: 'spawn',
  })
  const claim = await fileLinkedClaim(request, createAuthenticatedAdmin)

  // AND (control): the admin's page draws the claim and names the grouping
  expect(await servedPage(page, '/rates')).toContain('garage_rate')
  await page.goto('/rates')
  await expect(page.getByText('Hail damage')).toBeVisible()

  // WHEN: a member opens the same page
  await createAuthenticatedMember({ email: 'theo@claims.example' })
  const memberPage = await servedPage(page, '/rates')

  // THEN: it holds no claim, no view and no name of the field
  expect(memberPage).toContain('data-component-type="table"')
  for (const name of ['Hail damage', 'by-rate', 'Claims by rate', 'garage_rate']) {
    expect(memberPage, name).not.toContain(name)
  }
  return claim
}

/** -022: the claim's page prints nothing for the text through the link, and validate names it. */
const expectLinkedTextToPrintNothing = async (page: Page, claim: string): Promise<void> => {
  // WHEN: a member opens the claim
  await page.goto(`/claims/${claim}`)

  // THEN (control): the lookup prints its value, and a word after a dot stays text
  await expect(page.getByRole('heading', { name: 'Hail damage' })).toBeVisible()
  await expect(page.getByText('Repaired by Garage Lefort.')).toBeVisible()
  await expect(page.getByText('File Hail damage.pdf')).toBeVisible()

  // AND: the text through the link prints nothing after its label
  await expect(page.getByText(/^Rate:/)).toHaveText(/^Rate:\s*$/)

  // AND: the page does not name the garage's field
  expect(await servedPage(page, `/claims/${claim}`)).not.toContain('kickback_rate')

  // WHEN: the author validates the app
  const configPath = await createTempConfigFile(JSON.stringify(claimsOverClosedLinksApp), 'json')
  try {
    const validated = await captureCliCommand('validate', [configPath])

    // THEN: it is accepted, and one warning names the reference, its page and the remedy
    expect(validated.exitCode, validated.stderr).toBe(0)
    const warnings = validated.stderr
      .split('\n')
      .filter((line) => line.includes('$record.garage.kickback_rate'))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Warning: ')
    expect(warnings[0]).toContain('/claims/:id')
    expect(warnings[0]).toContain('lookup')
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-PAGES-ACCESS-HIDDEN-FIELD-NAMES: a page names no field reached through a link', () => {
  eachDialect('a page over closed links', (dialect) => {
    test(
      'APP-PAGES-HIDDEN-NAMES-022: a text that names a field through a link prints nothing in its place and the page does not name that field, while a lookup of the table prints its value, and validate warns the author with the page, the reference and the lookup to declare',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }) => {
        // GIVEN: a claim's page, one text of which names a field of the garage through the link
        await startServerWithSchema(claimsOverClosedLinksApp, {
          databaseEngine: dialect,
          mode: 'spawn',
        })
        const claim = await fileLinkedClaim(request, createAuthenticatedAdmin)

        // WHEN: a member opens the claim, and the author validates the app
        // THEN: the text prints nothing in its place, and one warning names it (in the helper)
        await createAuthenticatedMember({ email: 'theo@claims.example' })
        await expectLinkedTextToPrintNothing(page, claim)
      }
    )

    test(
      'APP-PAGES-HIDDEN-NAMES-023: a grid on a view its reader may not open is drawn empty, and the page names neither the view nor the field the view groups by',
      { tag: ['@spec', '@domain:pages'] },
      async ({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }) => {
        // GIVEN: a grid on a view only admins open, grouped by a field copied from the garage
        // WHEN: an admin, then a member, opens its page
        // THEN: hers draws the claim and names the grouping, his names nothing (in the helper)
        await expectClosedGridToNameNothing(
          {
            page,
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
          },
          dialect
        )
      }
    )
  })
})
