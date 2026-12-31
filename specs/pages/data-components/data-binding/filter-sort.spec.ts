/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Filtering and Sorting
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-002
 */

/**
 * A support queue: two tickets nobody has taken — one never assigned (NULL),
 * one whose assignee was cleared (empty text) — and two that are assigned.
 * The same filter drives a server-drawn list and a grid.
 */
const queueApp = (operator: 'isEmpty' | 'isNotEmpty') => ({
  name: 'tallyline-support',
  tables: [
    {
      name: 'tickets',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'subject', type: 'single-line-text' as const },
        { name: 'assignee', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'queue',
      path: '/queue',
      meta: { lang: 'en-US', title: 'Queue', description: 'The support queue' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'queue-list' },
          dataSource: { table: 'tickets', filter: [{ field: 'assignee', operator }] },
          children: [{ type: 'text' as const, content: '$record.subject' }],
        },
        {
          type: 'table' as const,
          props: { 'data-testid': 'queue-grid' },
          dataSource: { table: 'tickets', filter: [{ field: 'assignee', operator }] },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'assignee', label: 'Assignee' },
          ],
        },
      ],
    },
  ],
})

const QUEUE_ROWS = [
  "INSERT INTO tickets (subject, assignee) VALUES ('Password reset email never arrives', NULL)",
  "INSERT INTO tickets (subject, assignee) VALUES ('Depot tablets stuck in a sign-in loop', '')",
  "INSERT INTO tickets (subject, assignee) VALUES ('VAT missing on September invoice', 'Clara Dumas')",
  "INSERT INTO tickets (subject, assignee) VALUES ('Upload fails silently above 10 MB', 'Yann Kerbrat')",
]

const UNASSIGNED = ['Password reset email never arrives', 'Depot tablets stuck in a sign-in loop']
const ASSIGNED = ['VAT missing on September invoice', 'Upload fails silently above 10 MB']

/**
 * A print-run checklist filtered on a `checkbox` with the integer literals (`-057`). The two
 * engines store a ticked box differently — SQLite `1` / `0`, PostgreSQL a real boolean — and the
 * filter must read `1` and `0` as yes and no on both.
 */
const checklistFilterApp = {
  name: 'print-run',
  tables: [
    {
      name: 'items',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const, required: true },
        { name: 'done', type: 'checkbox' as const, default: false },
      ],
    },
  ],
  pages: [
    {
      name: 'ticked',
      path: '/ticked',
      meta: { lang: 'en-US', title: 'Ticked', description: 'Tasks done' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'ticked-list' },
          dataSource: {
            table: 'items',
            filter: [{ field: 'done', operator: 'eq' as const, value: 1 }],
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.title' }],
        },
      ],
    },
    {
      name: 'open',
      path: '/open',
      meta: { lang: 'en-US', title: 'Open', description: 'Tasks to do' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'open-list' },
          dataSource: {
            table: 'items',
            filter: [{ field: 'done', operator: 'eq' as const, value: 0 }],
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.title' }],
        },
      ],
    },
  ],
}

/** Two ticked tasks and one open, each in the spelling its engine stores. */
const checklistFilterRows = (dialect: 'sqlite' | 'postgres'): string[] => {
  const [ticked, open] = dialect === 'sqlite' ? ['1', '0'] : ['true', 'false']
  return [
    `INSERT INTO items (title, done) VALUES ('Approve the cover proof', ${ticked})`,
    `INSERT INTO items (title, done) VALUES ('Book the press slot', ${ticked})`,
    `INSERT INTO items (title, done) VALUES ('Order the paper stock', ${open})`,
  ]
}

/**
 * A shop's promotions board filtered with `contains` on text holding the LIKE
 * wildcards `%` and `_` (`-058`). The text an author writes is matched as
 * written: `50%` names the half-price promotion, not every label holding a
 * `50`, and `a_b` names the one voucher code with an underscore, not any
 * letter between `a` and `b`, so neither list shows the 500- and 5000-unit
 * deals or `axb`.
 */
const promotionsApp = {
  name: 'corner-shop',
  tables: [
    {
      name: 'promotions',
      permissions: { read: 'all' as const },
      fields: [{ name: 'label', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      name: 'half-price',
      path: '/half-price',
      meta: { lang: 'en-US', title: 'Half price', description: 'Half-price promotions' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'half-price-list' },
          dataSource: {
            table: 'promotions',
            filter: [{ field: 'label', operator: 'contains' as const, value: '50%' }],
            sort: [{ field: 'label', direction: 'asc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.label' }],
        },
      ],
    },
    {
      name: 'voucher',
      path: '/voucher',
      meta: { lang: 'en-US', title: 'Voucher', description: 'The a_b voucher' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'voucher-list' },
          dataSource: {
            table: 'promotions',
            filter: [{ field: 'label', operator: 'contains' as const, value: 'a_b' }],
            sort: [{ field: 'label', direction: 'asc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.label' }],
        },
      ],
    },
  ],
}

const PROMOTION_ROWS = [
  "INSERT INTO promotions (label) VALUES ('Summer sale: 50% off')",
  "INSERT INTO promotions (label) VALUES ('Bulk deal: 500 units')",
  "INSERT INTO promotions (label) VALUES ('Bulk deal: 5000 units')",
  "INSERT INTO promotions (label) VALUES ('Voucher code a_b')",
  "INSERT INTO promotions (label) VALUES ('Voucher code axb')",
]

/** A server-drawn list of the catalogue's product names under one filter. */
const productList = (id: string, filter: Readonly<Record<string, unknown>>) => ({
  type: 'list' as const,
  props: { id },
  dataSource: {
    table: 'products',
    filter: [filter],
    sort: [{ field: 'name', direction: 'asc' as const }],
  },
  children: [{ type: 'text' as const, element: 'p' as const, content: '$record.name' }],
})

/**
 * APP-PAGES-DATA-068: a stationery catalogue filtered by prefix (`startsWith`)
 * and by range (`between`), on a number and on a date.
 */
const stationeryApp = {
  name: 'stationery-catalogue',
  tables: [
    {
      name: 'products',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'sku', type: 'single-line-text' as const },
        { name: 'code', type: 'single-line-text' as const },
        { name: 'promo', type: 'single-line-text' as const },
        { name: 'price', type: 'integer' as const },
        { name: 'restock', type: 'date' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Stationery catalogue' },
      components: [
        productList('linen-line', { field: 'sku', operator: 'startsWith', value: 'LN-' }),
        productList('a-codes', { field: 'code', operator: 'startsWith', value: 'A_' }),
        productList('ten-percent', { field: 'promo', operator: 'startsWith', value: '10%' }),
        productList('mid-priced', { field: 'price', operator: 'between', value: [10, 20] }),
        productList('november', {
          field: 'restock',
          operator: 'between',
          value: ['2026-11-01', '2026-11-30'],
        }),
      ],
    },
  ],
} as const

const STATIONERY_ROWS = [
  `INSERT INTO products (name, sku, code, promo, price, restock) VALUES
     ('Linen notebook', 'LN-001', 'A_1', '100 pack', 10, '2026-10-31'),
     ('Linen journal', 'ln-002', 'AB1', 'none', 24, '2026-12-01'),
     ('Pocket linen pad', 'PK-LN-003', 'B_2', 'none', 6, NULL),
     ('Brass pen', 'BR-010', 'C3', 'none', 20, '2026-11-01'),
     ('Ink refill', 'IN-020', 'D4', '10% off', 15, NULL),
     ('Leather folio', 'LF-030', 'E5', 'none', 21, '2026-11-30'),
     ('Pencil set', 'PS-040', 'F6', 'none', 9, '2026-11-15')`,
]

/** One server-drawn list of the apps a job uses, under one filter. */
const appsOfJobList = (id: string, filter: Readonly<Record<string, unknown>>) => ({
  type: 'list' as const,
  props: { id },
  dataSource: {
    table: 'apps',
    filter: [filter],
    sort: [{ field: 'name', direction: 'asc' as const }],
  },
  listDisplay: { emptyMessage: 'No app is listed for this job yet.' },
  children: [{ type: 'text' as const, element: 'p' as const, content: 'APP: $record.name' }],
})

/**
 * APP-PAGES-DATA-072 to -074: a use-case catalogue whose job pages list the
 * apps each job uses. A job and an app are linked by a native many-to-many
 * (`jobs.apps` ↔ `apps.jobs`); each app also names one main job through a
 * many-to-one (`main_job`), which serves as the
 * positive control. Each job page lists the apps four ways: by the job's id
 * with `eq` and with `in`, by the job's title with `contains`, and by the
 * many-to-one.
 */
const useCaseCatalogueApp = {
  name: 'use-case-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 3,
          name: 'apps',
          type: 'relationship' as const,
          relatedTable: 'apps',
          relationType: 'many-to-many' as const,
          reciprocalField: 'jobs',
          displayField: 'name',
        },
      ],
    },
    {
      id: 2,
      name: 'apps',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'jobs',
          type: 'relationship' as const,
          relatedTable: 'jobs',
          relationType: 'many-to-many' as const,
          reciprocalField: 'apps',
          displayField: 'title',
        },
        {
          id: 3,
          name: 'main_job',
          type: 'relationship' as const,
          relatedTable: 'jobs',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'job',
      path: '/jobs/:slug',
      collection: { table: 'jobs', slugField: 'slug' },
      meta: { lang: 'en-US', title: '$record.title', description: 'The apps this job uses' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        appsOfJobList('apps-by-id', { field: 'jobs', operator: 'eq', value: '$record.id' }),
        appsOfJobList('apps-by-id-in', { field: 'jobs', operator: 'in', value: ['$record.id'] }),
        appsOfJobList('apps-by-title', {
          field: 'jobs',
          operator: 'contains',
          value: '$record.title',
        }),
        appsOfJobList('apps-by-main-job', {
          field: 'main_job',
          operator: 'eq',
          value: '$record.id',
        }),
      ],
    },
  ],
} as const

/**
 * APP-PAGES-DATA-075 to -079: a stationery shop whose item pages list the
 * category each item belongs to, by filters whose value is read from the item.
 *
 * Categories: Paper (id 1), Pens (id 2), Inks (id 3). Two items:
 *  - `notebook`, in Pens, tag `pa`, code `3`: every filter finds something on
 *    its page, which is the positive control;
 *  - `mystery-box`, in no category (an empty relationship), an empty tag, and
 *    the code `three`, a value no category id can hold.
 *
 * Each operator gets its own collection page, so one failing filter cannot
 * hide what another does. A `$record.<field>` token that resolves to nothing
 * matches nothing, whatever the operator; a value the column cannot hold
 * matches nothing too, and the page still answers 200.
 */
const categoryList = (filter: Readonly<Record<string, unknown>>) => ({
  type: 'list' as const,
  props: { id: 'categories' },
  dataSource: {
    table: 'categories',
    filter: [filter],
    sort: [{ field: 'title', direction: 'asc' as const }],
  },
  listDisplay: { emptyMessage: 'No category matches this item.' },
  children: [{ type: 'text' as const, element: 'p' as const, content: 'CAT: $record.title' }],
})

/** One collection page over the items, listing categories by one filter; its path is the name in lower case. */
const itemPage = (name: string, filter: Readonly<Record<string, unknown>>) => ({
  name,
  path: `/${name.toLowerCase()}/:slug`,
  collection: { table: 'items', slugField: 'slug' },
  meta: { lang: 'en-US', title: '$record.slug', description: 'The category of an item' },
  components: [categoryList(filter)],
})

/** Comparisons on the category id, each with what `notebook` (in Pens, id 2) lists. */
const CATEGORY_COMPARISONS = [
  { operator: 'neq', value: '$record.category', notebook: ['CAT: Inks', 'CAT: Paper'] },
  { operator: 'gt', value: '$record.category', notebook: ['CAT: Inks'] },
  { operator: 'lt', value: '$record.category', notebook: ['CAT: Paper'] },
  { operator: 'gte', value: '$record.category', notebook: ['CAT: Inks', 'CAT: Pens'] },
  { operator: 'lte', value: '$record.category', notebook: ['CAT: Paper', 'CAT: Pens'] },
  {
    operator: 'between',
    value: ['$record.category', '$record.category'],
    notebook: ['CAT: Pens'],
  },
  { operator: 'in', value: '$record.category', notebook: ['CAT: Pens'] },
] as const

/** Text operators on the category title, read from the item's tag. */
const TITLE_TEXT_OPERATORS = ['contains', 'startsWith'] as const

/** A list of items, drawn as their slugs. */
const itemList = (id: string, filter: Readonly<Record<string, unknown>>, emptyMessage: string) => ({
  type: 'list' as const,
  props: { id },
  dataSource: { table: 'items', filter: [filter] },
  listDisplay: { emptyMessage },
  children: [{ type: 'text' as const, element: 'p' as const, content: 'ITEM: $record.slug' }],
})

/**
 * APP-PAGES-DATA-081: one condition each holding a value its column cannot
 * hold, written once on a page's own list (its `dataSource.filter`) and sent
 * once through the catalogue's filter bar, from the address. Each names what
 * both surfaces keep: an `in` on the item id where `first` is no id, and an
 * `in` and an `eq` on the category relationship where `pens` is no category id.
 */
const PICKED_CONDITIONS = [
  { page: 'picked', field: 'id', operator: 'in', value: ['1', 'first'], kept: ['ITEM: notebook'] },
  {
    page: 'in-category',
    field: 'category',
    operator: 'in',
    value: ['2', 'pens'],
    kept: ['ITEM: notebook'],
  },
  { page: 'named-category', field: 'category', operator: 'eq', value: 'pens', kept: [] },
] as const

/** One page per picked condition, listing the items it keeps from its own `dataSource.filter`. */
const PICKED_ITEM_PAGES = PICKED_CONDITIONS.map(({ page, field, operator, value }) => ({
  name: page,
  path: `/${page}`,
  meta: { lang: 'en-US', title: `Items, ${page}`, description: 'Items kept by one condition' },
  components: [itemList(`${page}-items`, { field, operator, value }, 'No item kept.')],
}))

/** The catalogue with one condition in the bar's address, in the records-API vocabulary. */
const catalogueAt = (condition: (typeof PICKED_CONDITIONS)[number]): string =>
  `/catalogue?${new URLSearchParams({
    'items-filter.filter': JSON.stringify({
      and: [
        {
          field: condition.field,
          operator: condition.operator === 'eq' ? 'equals' : condition.operator,
          value: condition.value,
        },
      ],
    }),
  }).toString()}`

/**
 * The page as the server sent it, read with scripts off, and the rows the list
 * `listId` draws: what the server drew, which no channel refresh has redrawn.
 */
const servedDrawn = async (
  browser: Browser,
  origin: string,
  path: string,
  listId: string
): Promise<{ readonly status: number | undefined; readonly drawn: readonly string[] }> => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  try {
    const served = await context.newPage()
    const response = await served.goto(`${origin}${path}`)
    const drawn = await served
      .locator(`#${listId} p`)
      .filter({ hasText: /^ITEM: / })
      .allTextContents()
    return { status: response?.status(), drawn }
  } finally {
    await context.close()
  }
}

const stationeryShopApp = {
  name: 'stationery-shop',
  tables: [
    {
      id: 1,
      name: 'categories',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'items',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const, required: true, unique: true },
        {
          id: 2,
          name: 'category',
          type: 'relationship' as const,
          relatedTable: 'categories',
          relationType: 'many-to-one' as const,
        },
        { id: 3, name: 'tag', type: 'single-line-text' as const },
        { id: 4, name: 'code', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    itemPage('eq', { field: 'id', operator: 'eq', value: '$record.category' }),
    ...CATEGORY_COMPARISONS.map(({ operator, value }) =>
      itemPage(operator, { field: 'id', operator, value })
    ),
    ...TITLE_TEXT_OPERATORS.map((operator) =>
      itemPage(operator, { field: 'title', operator, value: '$record.tag' })
    ),
    itemPage('code', { field: 'id', operator: 'eq', value: '$record.code' }),
    {
      name: 'by-category',
      path: '/by-category/:category',
      meta: { lang: 'en-US', title: 'Items by category', description: 'Items of one category' },
      components: [
        itemList(
          'items-of-category',
          { field: 'category', operator: 'eq', value: '$param.category' },
          'No item in this category.'
        ),
      ],
    },
    {
      name: 'untagged',
      path: '/untagged',
      meta: { lang: 'en-US', title: 'Untagged items', description: 'Items with an empty tag' },
      components: [
        itemList(
          'untagged-items',
          { field: 'tag', operator: 'eq', value: '' },
          'Every item is tagged.'
        ),
      ],
    },
    ...PICKED_ITEM_PAGES,
    {
      name: 'catalogue',
      path: '/catalogue',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'Every item, narrowed by a bar' },
      components: [
        {
          type: 'filter-bar' as const,
          publishes: { bindTo: 'items-filter' },
          fields: [{ name: 'slug', label: 'Item', kind: 'text' as const }],
        },
        {
          type: 'list' as const,
          props: { id: 'catalogue-items' },
          dataSource: { table: 'items', bindTo: 'items-filter', sharedFilter: {} },
          listDisplay: { emptyMessage: 'No item matches these filters.' },
          children: [
            { type: 'text' as const, element: 'p' as const, content: 'ITEM: $record.slug' },
          ],
        },
      ],
    },
  ],
}

const STATIONERY_SHOP_ROWS = [
  `INSERT INTO categories (id, title) VALUES (1, 'Paper'), (2, 'Pens'), (3, 'Inks')`,
  `INSERT INTO items (slug, category, tag, code) VALUES ('notebook', 2, 'pa', '3')`,
  `INSERT INTO items (slug, category, tag, code) VALUES ('mystery-box', NULL, '', 'three')`,
]

/**
 * A press office's notes on a public page (`APP-PAGES-DATA-101`): each list
 * compares a field holding several values, the topics of a note or the people
 * following it, with one value or with a list.
 */
const NOTE_LISTS = [
  { id: 'topics-eq', field: 'topics', operator: 'eq', value: 'internal' },
  { id: 'topics-in', field: 'topics', operator: 'in', value: ['internal'] },
  { id: 'topics-neq', field: 'topics', operator: 'neq', value: 'internal' },
  { id: 'topics-neq-list', field: 'topics', operator: 'neq', value: ['internal', 'press'] },
  { id: 'followers-eq', field: 'followers', operator: 'eq', value: 'usr-ada' },
  { id: 'followers-neq', field: 'followers', operator: 'neq', value: 'usr-ada' },
] as const

const pressNotesApp = {
  name: 'press-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'notes',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        {
          name: 'topics',
          type: 'multi-select' as const,
          options: ['internal', 'open', 'press'],
        },
        { name: 'followers', type: 'user' as const, allowMultiple: true },
      ],
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Notes', description: 'The notes of the press office' },
      components: NOTE_LISTS.map(({ id, field, operator, value }) => ({
        type: 'list' as const,
        props: { id },
        dataSource: {
          table: 'notes',
          filter: [{ field, operator, value }],
          sort: [{ field: 'title', direction: 'asc' as const }],
        },
        listDisplay: { emptyMessage: 'No note.' },
        children: [
          { type: 'text' as const, element: 'p' as const, content: 'NOTE: $record.title' },
        ],
      })),
    },
  ],
}

/** The notes and the two accounts following them, each list as its engine stores it. */
const pressNotesRows = (dialect: 'sqlite' | 'postgres'): string[] => {
  const held = (values: readonly string[]) =>
    dialect === 'sqlite' ? `'${JSON.stringify(values)}'` : `'{${values.join(',')}}'`
  const accounts = [
    ['usr-ada', 'Ada Lovelace', 'ada@press.example'],
    ['usr-bo', 'Bo Lindqvist', 'bo@press.example'],
  ].map(([id, name, email]) =>
    dialect === 'sqlite'
      ? `INSERT INTO auth_user (id, name, email, created_at, updated_at) VALUES ('${id}', '${name}', '${email}', 0, 0)`
      : `INSERT INTO auth.user (id, name, email, email_verified, created_at, updated_at) VALUES ('${id}', '${name}', '${email}', false, NOW(), NOW())`
  )
  return [
    ...accounts,
    `INSERT INTO notes (title, topics, followers) VALUES
       ('Budget cuts', ${held(['internal'])}, ${held(['usr-ada'])}),
       ('Merger talks', ${held(['open', 'internal'])}, ${held(['usr-bo', 'usr-ada'])}),
       ('Opening hours', ${held(['open'])}, ${held(['usr-bo'])}),
       ('Prize winners', ${held(['open', 'press'])}, ${held(['usr-bo'])}),
       ('Cleared draft', ${held([])}, ${held([])}),
       ('Untouched draft', NULL, NULL)`,
  ]
}
/** APP-PAGES-DATA-101's criterion, shared by the @spec and the regression. */
const expectNoteListsDrawn = async (page: Page, dialect: string): Promise<void> => {
  // WHEN: a visitor opens the page
  const response = await page.goto('/notes')
  expect(response?.status(), dialect).toBe(200)

  // THEN: each list draws the notes its condition keeps, and no other
  const drawn: Record<string, readonly string[]> = {}
  for (const { id } of NOTE_LISTS) {
    drawn[id] = await page
      .locator(`#${id} p`)
      .filter({ hasText: /^NOTE: / })
      .allTextContents()
  }
  const holding = ['NOTE: Budget cuts', 'NOTE: Merger talks']
  const without = ['NOTE: Opening hours', 'NOTE: Prize winners']
  expect(drawn, dialect).toEqual({
    'topics-eq': holding,
    'topics-in': holding,
    'topics-neq': without,
    'topics-neq-list': ['NOTE: Opening hours'],
    'followers-eq': holding,
    'followers-neq': without,
  })
}

/** Opens one page and answers its status and the rows the list `listId` draws. */
const drawnOn = async (
  page: Page,
  path: string,
  listId = 'categories'
): Promise<{ readonly status: number | undefined; readonly drawn: readonly string[] }> => {
  const response = await page.goto(path)
  const drawn = await page
    .locator(`#${listId} p`)
    .filter({ hasText: /^(CAT|ITEM): / })
    .allTextContents()
  return { status: response?.status(), drawn }
}

/**
 * Seeds the catalogue through the records API and answers the jobs' ids:
 * "Customer relationships" (`crm`) used by App A, "Helpdesk" (`helpdesk`)
 * used by App B, and "Payroll" (`payroll`), which no app uses.
 */
const seedUseCaseCatalogue = async (
  request: APIRequestContext
): Promise<Readonly<Record<'crm' | 'helpdesk' | 'payroll', string>>> => {
  const jobIds: Record<string, string> = {}
  for (const [slug, title] of [
    ['crm', 'Customer relationships'],
    ['helpdesk', 'Helpdesk'],
    ['payroll', 'Payroll'],
  ] as const) {
    const created = await request.post('/api/tables/jobs/records', { data: { slug, title } })
    expect(created.status(), slug).toBe(201)
    const { id } = (await created.json()) as { id: string | number }
    jobIds[slug] = String(id)
  }
  for (const [name, slug] of [
    ['App A', 'crm'],
    ['App B', 'helpdesk'],
  ] as const) {
    const created = await request.post('/api/tables/apps/records', {
      data: { name, jobs: [jobIds[slug]], main_job: jobIds[slug] },
    })
    expect(created.status(), name).toBe(201)
  }
  return {
    crm: jobIds['crm'] ?? '',
    helpdesk: jobIds['helpdesk'] ?? '',
    payroll: jobIds['payroll'] ?? '',
  }
}

/** The apps the records API answers for one filter condition, as a job page prints them. */
const appsTheApiLists = async (
  request: APIRequestContext,
  condition: Readonly<Record<string, unknown>>
): Promise<string[]> => {
  const filter = JSON.stringify({ and: [condition] })
  const response = await request.get(
    `/api/tables/apps/records?filter=${encodeURIComponent(filter)}`
  )
  expect(response.status(), filter).toBe(200)
  const { records } = (await response.json()) as { records: { fields: { name: string } }[] }
  return records.map((record) => `APP: ${record.fields.name}`).toSorted()
}

/**
 * One list of the studio task board (`APP-PAGES-DATA-082`): the tasks whose
 * `status` compares by `operator` with `value`, a scalar or a list, by title.
 */
const boardList = (id: string, operator: 'eq' | 'neq', value: string | readonly string[]) => ({
  type: 'list' as const,
  props: { id },
  dataSource: {
    table: 'tasks',
    filter: [{ field: 'status', operator, value }],
    sort: [{ field: 'title', direction: 'asc' as const }],
  },
  children: [{ type: 'text' as const, content: '$record.title' }],
})

/**
 * The board's "Archive the old sketches" button (`APP-PAGES-DATA-083`): a write
 * filing a task the open work leaves out, after which every element reading
 * the tasks reads them again. A list of plain values takes the page the server
 * drew as its first read and reads it again on no load
 * (APP-LIST-ITEM-LAYOUT-013), so this is how the island's own read through the
 * records API is reached.
 */
const refreshOpenWork = {
  type: 'button' as const,
  content: 'Archive the old sketches',
  props: { id: 'archive-old-sketches' },
  action: {
    type: 'fetch' as const,
    method: 'POST' as const,
    url: '/api/tables/tasks/records',
    body: { slug: 'sketches', title: 'Old sketches', status: 'archived' },
    onSuccess: {
      type: 'toast' as const,
      variant: 'success' as const,
      message: 'Sketches archived',
    },
  },
}

/**
 * Open the board, wait for its islands to mount on the page the server drew,
 * then file the archived sketches and wait for the island's own filtered read.
 */
const openBoardAndReread = async (page: Page): Promise<void> => {
  await page.goto('/board')
  await waitForIslandReady(page)
  const reread = page.waitForResponse(
    (response) =>
      response.url().includes('/api/tables/tasks/records?') &&
      response.url().includes('filter') &&
      response.ok()
  )
  await page.getByRole('button', { name: 'Archive the old sketches' }).click()
  await reread
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-002: Filtering and Sorting', () => {
  test(
    'APP-PAGES-DATA-006: filter rules filter records by field value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with dataSource filter for published posts only
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'published-posts',
            path: '/published',
            meta: { lang: 'en-US', title: 'Published', description: 'Published posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  filter: [{ field: 'status', operator: 'eq', value: 'published' }],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, status) VALUES ('Published Guide', 'published')",
        "INSERT INTO posts (title, status) VALUES ('Draft Post', 'draft')",
        "INSERT INTO posts (title, status) VALUES ('Published News', 'published')",
        "INSERT INTO posts (title, status) VALUES ('Draft Guide', 'draft')",
      ])

      // WHEN: navigating to the filtered page
      await page.goto('/published')

      // THEN: only records matching the filter should be rendered
      await expect(page.locator('#posts-list')).toContainText('Published Guide')
      await expect(page.locator('#posts-list')).not.toContainText('Draft Post')
    }
  )

  test(
    'APP-PAGES-DATA-007: all operators supported eq neq contains gt lt gte lte',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with a filter using the "contains" operator
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'views', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'filtered-posts',
            path: '/filtered',
            meta: { lang: 'en-US', title: 'Filtered', description: 'Filtered posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  filter: [{ field: 'title', operator: 'contains', value: 'Guide' }],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, views) VALUES ('Published Guide', 100)",
        "INSERT INTO posts (title, views) VALUES ('Draft Post', 50)",
        "INSERT INTO posts (title, views) VALUES ('Published News', 200)",
        "INSERT INTO posts (title, views) VALUES ('Draft Guide', 75)",
      ])

      // WHEN: navigating to the filtered page
      await page.goto('/filtered')

      // THEN: only records where title contains "Guide" should appear
      const items = page.locator('#posts-list [id="post-title"]')
      const count = await items.count()
      expect(count).toBeGreaterThan(0)
      for (let i = 0; i < count; i++) {
        await expect(items.nth(i)).toContainText(/guide/i)
      }
    }
  )

  test(
    'APP-PAGES-DATA-008: multiple filter rules combine with AND logic',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a dataSource with two filter rules (status=published AND category=tech)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'tech-published',
            path: '/tech-published',
            meta: { lang: 'en-US', title: 'Tech Published', description: 'Published tech posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  filter: [
                    { field: 'status', operator: 'eq', value: 'published' },
                    { field: 'category', operator: 'eq', value: 'tech' },
                  ],
                },
                children: [
                  { type: 'text', props: { id: 'post-title' }, content: '$record.title' },
                  {
                    type: 'text',
                    props: { id: 'post-category' },
                    content: '$record.category',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, status, category) VALUES ('Published Guide', 'published', 'tech')",
        "INSERT INTO posts (title, status, category) VALUES ('Draft Post', 'draft', 'tech')",
        "INSERT INTO posts (title, status, category) VALUES ('Published News', 'published', 'news')",
        "INSERT INTO posts (title, status, category) VALUES ('Draft Guide', 'draft', 'news')",
      ])

      // WHEN: navigating to the double-filtered page
      await page.goto('/tech-published')

      // THEN: only records matching ALL conditions should be rendered
      const categories = page.locator('#posts-list [id="post-category"]')
      const count = await categories.count()
      for (let i = 0; i < count; i++) {
        await expect(categories.nth(i)).toContainText('tech')
      }
    }
  )

  test(
    'APP-PAGES-DATA-009: sort rules order records by field and direction',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with dataSource sort by title ascending
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'created_at', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'sorted-posts',
            path: '/sorted',
            meta: { lang: 'en-US', title: 'Sorted', description: 'Sorted posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  sort: [{ field: 'title', direction: 'asc' }],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title) VALUES ('Published Guide')",
        "INSERT INTO posts (title) VALUES ('Draft Post')",
        "INSERT INTO posts (title) VALUES ('Published News')",
        "INSERT INTO posts (title) VALUES ('Draft Guide')",
      ])

      // WHEN: navigating to the sorted page
      await page.goto('/sorted')

      // THEN: records should be in ascending order by title
      const items = page.locator('#posts-list [id="post-title"]')
      const count = await items.count()
      expect(count).toBeGreaterThan(0)
      const titles: string[] = []
      for (let i = 0; i < count; i++) {
        const text = await items.nth(i).textContent()
        titles.push(text ?? '')
      }
      const sorted = [...titles].sort((a, b) => a.localeCompare(b))
      expect(titles).toEqual(sorted)
    }
  )

  test(
    'APP-PAGES-DATA-010: multiple sort rules apply in order primary then secondary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a section with primary sort by category asc, secondary by title asc
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'multi-sorted',
            path: '/multi-sorted',
            meta: { lang: 'en-US', title: 'Multi Sorted', description: 'Multi-sorted posts' },
            components: [
              {
                type: 'list',
                props: { id: 'posts-list' },
                dataSource: {
                  table: 'posts',
                  sort: [
                    { field: 'category', direction: 'asc' },
                    { field: 'title', direction: 'asc' },
                  ],
                },
                children: [
                  {
                    type: 'text',
                    props: { id: 'post-category' },
                    content: '$record.category',
                  },
                  { type: 'text', props: { id: 'post-title' }, content: '$record.title' },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, category) VALUES ('Published Guide', 'tech')",
        "INSERT INTO posts (title, category) VALUES ('Draft Post', 'tech')",
        "INSERT INTO posts (title, category) VALUES ('Published News', 'news')",
        "INSERT INTO posts (title, category) VALUES ('Draft Guide', 'news')",
      ])

      // WHEN: navigating to the multi-sorted page
      await page.goto('/multi-sorted')

      // THEN: records should be sorted by category first, then by title within each category
      const categories = page.locator('#posts-list [id="post-category"]')
      const count = await categories.count()
      expect(count).toBeGreaterThan(0)
      const categoryTexts: string[] = []
      for (let i = 0; i < count; i++) {
        const text = await categories.nth(i).textContent()
        categoryTexts.push(text ?? '')
      }
      const sortedCategories = [...categoryTexts].sort((a, b) => a.localeCompare(b))
      expect(categoryTexts).toEqual(sortedCategories)
    }
  )

  test(
    'APP-PAGES-DATA-082: a filter eq or neq whose value is a list reads as "any of" or "none of" the list: neq leaves out every row whose value is in it and eq keeps exactly those, as the records API answers in and notIn, while a scalar value compares as one value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a studio's task board with three lists over the same tasks: the
      //        open work (status neq [done, archived]), the closed work (status
      //        eq [done, archived]), and everything not done (status neq done)
      await startServerWithSchema({
        name: 'studio-board',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'board',
            path: '/board',
            meta: { lang: 'en-GB', title: 'Board', description: 'The studio task board' },
            components: [
              boardList('open-list', 'neq', ['done', 'archived']),
              boardList('closed-list', 'eq', ['done', 'archived']),
              boardList('not-done-list', 'neq', 'done'),
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO tasks (title, status) VALUES ('Draft the brochure', 'todo')",
        "INSERT INTO tasks (title, status) VALUES ('Ship the invoices', 'done')",
        "INSERT INTO tasks (title, status) VALUES ('Close the 2025 books', 'archived')",
        "INSERT INTO tasks (title, status) VALUES ('Unfiled note', NULL)",
      ])

      // AND (control): the records API answers notIn [done, archived] with the
      //      brochure alone, and in [done, archived] with the invoices and the books
      const titlesFor = async (operator: 'in' | 'notIn'): Promise<readonly string[]> => {
        const filter = JSON.stringify({
          and: [{ field: 'status', operator, value: ['done', 'archived'] }],
        })
        const response = await request.get(
          `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
        )
        expect(response.status(), filter).toBe(200)
        const { records } = (await response.json()) as {
          records: { fields: { title: string } }[]
        }
        return records.map((record) => record.fields.title).toSorted()
      }
      expect(await titlesFor('notIn')).toEqual(['Draft the brochure'])
      expect(await titlesFor('in')).toEqual(['Close the 2025 books', 'Ship the invoices'])

      // WHEN: a visitor opens the board
      await page.goto('/board')

      // THEN: the open list draws the brochure and neither row whose status is
      //       in the list, nor the note whose status holds no value, as a
      //       scalar neq leaves a missing value out
      const open = page.locator('#open-list')
      await expect(open).toContainText('Draft the brochure')
      await expect(open).not.toContainText('Ship the invoices')
      await expect(open).not.toContainText('Close the 2025 books')
      await expect(open).not.toContainText('Unfiled note')

      // AND: the closed list draws exactly the rows whose status is in the list
      const closed = page.locator('#closed-list')
      await expect(closed).toContainText('Ship the invoices')
      await expect(closed).toContainText('Close the 2025 books')
      await expect(closed).not.toContainText('Draft the brochure')

      // AND (control): the scalar neq leaves out only done
      const notDone = page.locator('#not-done-list')
      await expect(notDone).toContainText('Draft the brochure')
      await expect(notDone).toContainText('Close the 2025 books')
      await expect(notDone).not.toContainText('Ship the invoices')
    }
  )

  test(
    'APP-PAGES-DATA-083: a filter neq whose value is a list keeps a record whose field holds the empty text, and leaves out only one holding no value, on a list drawn on the server, on the first page an island draws and the page it reads again, and on a collection page, as the records API answers notIn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a studio's task board where one task's status is the empty text
      //        ("Sort the post") and another's holds no value ("Unfiled note"),
      //        listed three ways under status neq [done, archived]: a list drawn
      //        on the server, a list island, and a task page whose collection
      //        filter is the same condition; plus a server list under neq []
      const openWork = [{ field: 'status', operator: 'neq' as const, value: ['done', 'archived'] }]
      await startServerWithSchema({
        name: 'studio-board',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'slug', type: 'single-line-text' },
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all' },
          },
        ],
        pages: [
          {
            name: 'board',
            path: '/board',
            meta: { lang: 'en-GB', title: 'Board', description: 'The studio task board' },
            components: [
              boardList('open-list', 'neq', ['done', 'archived']),
              boardList('any-status-list', 'neq', []),
              {
                type: 'list',
                props: { id: 'open-island' },
                dataSource: {
                  table: 'tasks',
                  filter: openWork,
                  sort: [{ field: 'title', direction: 'asc' }],
                },
                listDisplay: { itemTemplate: { title: '$record.title' } },
              },
              refreshOpenWork,
            ],
          },
          {
            name: 'task',
            path: '/tasks/:slug',
            collection: { table: 'tasks', slugField: 'slug', filter: openWork },
            meta: { lang: 'en-GB', title: '$record.title', description: 'One open task' },
            components: [{ type: 'text', element: 'h1', content: '$record.title' }],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO tasks (slug, title, status) VALUES ('brochure', 'Draft the brochure', 'todo')",
        "INSERT INTO tasks (slug, title, status) VALUES ('invoices', 'Ship the invoices', 'done')",
        "INSERT INTO tasks (slug, title, status) VALUES ('post', 'Sort the post', '')",
        "INSERT INTO tasks (slug, title, status) VALUES ('note', 'Unfiled note', NULL)",
      ])

      // AND (control): the records API answers notIn [done, archived] with the
      //      brochure and the post, leaves a null member out of the list rather
      //      than emptying it, reads notIn [null] as "holds a value" and
      //      in [null] as nothing
      const titlesFor = async (operator: 'in' | 'notIn', value: readonly (string | null)[]) => {
        const filter = JSON.stringify({ and: [{ field: 'status', operator, value }] })
        const response = await request.get(
          `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
        )
        expect(response.status(), filter).toBe(200)
        const { records } = (await response.json()) as {
          records: { fields: { title: string } }[]
        }
        return records.map((record) => record.fields.title).toSorted()
      }
      expect(await titlesFor('notIn', ['done', 'archived'])).toEqual([
        'Draft the brochure',
        'Sort the post',
      ])
      expect(await titlesFor('notIn', ['done', 'archived', null])).toEqual([
        'Draft the brochure',
        'Sort the post',
      ])
      expect(await titlesFor('notIn', [null])).toEqual([
        'Draft the brochure',
        'Ship the invoices',
        'Sort the post',
      ])
      expect(await titlesFor('in', [null])).toEqual([])

      // WHEN: the board is served
      const served = await request.get('/board')
      expect(served.status()).toBe(200)
      const html = await served.text()

      // THEN: the first page the island draws, served before any script runs,
      //       already holds the post, as its later read through notIn does
      const islandStart = html.indexOf('id="open-island"')
      expect(islandStart, 'the island is served').toBeGreaterThan(-1)
      const islandHtml = html.slice(islandStart, html.indexOf('</ul>', islandStart))
      expect(islandHtml).toContain('Draft the brochure')
      expect(islandHtml).toContain('Sort the post')
      expect(islandHtml).not.toContain('Unfiled note')

      // WHEN: a visitor opens the board, its island mounts on the page the
      //       server drew, and the board's write makes the island read its
      //       rows again through the records API
      await openBoardAndReread(page)

      // THEN: the island still draws the brochure and the post, and not the note
      const island = page.locator('#open-island')
      await expect(island).toContainText('Draft the brochure')
      await expect(island).toContainText('Sort the post')
      await expect(island).not.toContainText('Unfiled note')
      await expect(island).not.toContainText('Ship the invoices')

      // AND: the list drawn on the server keeps the post and leaves out the note
      const open = page.locator('#open-list')
      await expect(open).toContainText('Draft the brochure')
      await expect(open).toContainText('Sort the post')
      await expect(open).not.toContainText('Unfiled note')
      await expect(open).not.toContainText('Ship the invoices')

      // AND: neq [] keeps every record holding a value, the empty text included
      const anyStatus = page.locator('#any-status-list')
      await expect(anyStatus).toContainText('Draft the brochure')
      await expect(anyStatus).toContainText('Ship the invoices')
      await expect(anyStatus).toContainText('Sort the post')
      await expect(anyStatus).not.toContainText('Unfiled note')

      // AND: the post's own page answers under the same collection filter,
      //      while the done task's and the note's do not
      const postPage = await request.get('/tasks/post')
      expect(postPage.status()).toBe(200)
      expect(await postPage.text()).toContain('Sort the post')
      expect((await request.get('/tasks/invoices')).status()).toBe(404)
      expect((await request.get('/tasks/note')).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATA-084: a collection page filter neq with one value leaves out a record whose field holds no value and keeps one holding the empty text, as the list drawn on the server does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a studio's task board whose task pages answer only for work not
      // done (status neq done), beside a list drawn on the server under the
      // same condition; one task's status is the empty text ("Sort the post")
      // and another's holds no value ("Unfiled note")
      const notDone = [{ field: 'status', operator: 'neq' as const, value: 'done' }]
      await startServerWithSchema({
        name: 'studio-board-scalar',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'slug', type: 'single-line-text' },
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'board',
            path: '/board',
            meta: { lang: 'en-GB', title: 'Board', description: 'The studio task board' },
            components: [boardList('not-done-list', 'neq', 'done')],
          },
          {
            name: 'task',
            path: '/tasks/:slug',
            collection: { table: 'tasks', slugField: 'slug', filter: notDone },
            meta: { lang: 'en-GB', title: '$record.title', description: 'One task not done' },
            components: [{ type: 'text', element: 'h1', content: '$record.title' }],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO tasks (slug, title, status) VALUES ('brochure', 'Draft the brochure', 'todo')",
        "INSERT INTO tasks (slug, title, status) VALUES ('invoices', 'Ship the invoices', 'done')",
        "INSERT INTO tasks (slug, title, status) VALUES ('post', 'Sort the post', '')",
        "INSERT INTO tasks (slug, title, status) VALUES ('note', 'Unfiled note', NULL)",
      ])

      // AND (control): the list drawn on the server, which is SQL `!=`, keeps
      // the brochure and the post and leaves out the done task and the note
      const board = await (await request.get('/board')).text()
      const listStart = board.indexOf('id="not-done-list"')
      expect(listStart, 'the list is served').toBeGreaterThan(-1)
      const listHtml = board.slice(listStart, board.indexOf('</ul>', listStart))
      expect(listHtml).toContain('Draft the brochure')
      expect(listHtml).toContain('Sort the post')
      expect(listHtml).not.toContain('Ship the invoices')
      expect(listHtml).not.toContain('Unfiled note')

      // WHEN: each task's own page is requested
      // THEN: the brochure's and the post's answer, the empty text being a value
      expect((await request.get('/tasks/brochure')).status()).toBe(200)
      const postPage = await request.get('/tasks/post')
      expect(postPage.status()).toBe(200)
      expect(await postPage.text()).toContain('Sort the post')

      // AND: the done task's does not, and neither does the note's, whose
      // status holds no value, exactly as the list leaves it out
      expect((await request.get('/tasks/invoices')).status()).toBe(404)
      expect((await request.get('/tasks/note')).status()).toBe(404)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - covers: filter, operators, AND logic, sort, multi-sort
  // ============================================================================

  test(
    'APP-PAGES-DATA-FILTERSORT-REGRESSION: user can verify full filter and sort workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      await test.step('Setup: Start server with filter and sort configurations', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
                { name: 'category', type: 'single-line-text' },
                { name: 'views', type: 'integer' },
                { name: 'created_at', type: 'date' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              name: 'tasks',
              fields: [
                { name: 'slug', type: 'single-line-text' },
                { name: 'title', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all' },
            },
          ],
          pages: [
            {
              name: 'board',
              path: '/board',
              meta: { lang: 'en-GB', title: 'Board', description: 'The studio task board' },
              components: [
                boardList('open-list', 'neq', ['done', 'archived']),
                boardList('closed-list', 'eq', ['done', 'archived']),
                boardList('not-done-list', 'neq', 'done'),
                boardList('any-status-list', 'neq', []),
                {
                  type: 'list',
                  props: { id: 'open-island' },
                  dataSource: {
                    table: 'tasks',
                    filter: [{ field: 'status', operator: 'neq', value: ['done', 'archived'] }],
                    sort: [{ field: 'title', direction: 'asc' }],
                  },
                  listDisplay: { itemTemplate: { title: '$record.title' } },
                },
                refreshOpenWork,
              ],
            },
            {
              name: 'task',
              path: '/tasks/:slug',
              collection: {
                table: 'tasks',
                slugField: 'slug',
                filter: [{ field: 'status', operator: 'neq', value: ['done', 'archived'] }],
              },
              meta: { lang: 'en-GB', title: '$record.title', description: 'One open task' },
              components: [{ type: 'text', element: 'h1', content: '$record.title' }],
            },
            {
              name: 'published-posts',
              path: '/published',
              meta: {
                lang: 'en-US',
                title: 'Published',
                description: 'Published posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'published-list' },
                  dataSource: {
                    table: 'posts',
                    filter: [{ field: 'status', operator: 'eq', value: 'published' }],
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'filtered-posts',
              path: '/filtered',
              meta: {
                lang: 'en-US',
                title: 'Filtered',
                description: 'Filtered posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'filtered-list' },
                  dataSource: {
                    table: 'posts',
                    filter: [{ field: 'title', operator: 'contains', value: 'Guide' }],
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'tech-published',
              path: '/tech-published',
              meta: {
                lang: 'en-US',
                title: 'Tech Published',
                description: 'Published tech posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'tech-list' },
                  dataSource: {
                    table: 'posts',
                    filter: [
                      { field: 'status', operator: 'eq', value: 'published' },
                      { field: 'category', operator: 'eq', value: 'tech' },
                    ],
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-category' },
                      content: '$record.category',
                    },
                  ],
                },
              ],
            },
            {
              name: 'sorted-posts',
              path: '/sorted',
              meta: {
                lang: 'en-US',
                title: 'Sorted',
                description: 'Sorted posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'sorted-list' },
                  dataSource: {
                    table: 'posts',
                    sort: [{ field: 'title', direction: 'asc' }],
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
            {
              name: 'multi-sorted',
              path: '/multi-sorted',
              meta: {
                lang: 'en-US',
                title: 'Multi Sorted',
                description: 'Multi-sorted posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'multi-list' },
                  dataSource: {
                    table: 'posts',
                    sort: [
                      { field: 'category', direction: 'asc' },
                      { field: 'title', direction: 'asc' },
                    ],
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-category' },
                      content: '$record.category',
                    },
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title, status, category) VALUES ('Published Guide', 'published', 'tech')",
          "INSERT INTO posts (title, status, category) VALUES ('Draft Post', 'draft', 'tech')",
          "INSERT INTO posts (title, status, category) VALUES ('Published News', 'published', 'news')",
          "INSERT INTO posts (title, status, category) VALUES ('Draft Guide', 'draft', 'news')",
          "INSERT INTO tasks (slug, title, status) VALUES ('brochure', 'Draft the brochure', 'todo')",
          "INSERT INTO tasks (slug, title, status) VALUES ('invoices', 'Ship the invoices', 'done')",
          "INSERT INTO tasks (slug, title, status) VALUES ('books', 'Close the 2025 books', 'archived')",
          "INSERT INTO tasks (slug, title, status) VALUES ('note', 'Unfiled note', NULL)",
          "INSERT INTO tasks (slug, title, status) VALUES ('post', 'Sort the post', '')",
        ])
      })

      await test.step('APP-PAGES-DATA-006: Filter records by field value', async () => {
        await page.goto('/published')
        await expect(page.locator('#published-list')).toContainText('Published Guide')
        await expect(page.locator('#published-list')).not.toContainText('Draft Post')
      })

      await test.step('APP-PAGES-DATA-007: Support contains operator', async () => {
        await page.goto('/filtered')
        const items = page.locator('#filtered-list [id="post-title"]')
        const count = await items.count()
        expect(count).toBeGreaterThan(0)
        for (let i = 0; i < count; i++) {
          await expect(items.nth(i)).toContainText(/guide/i)
        }
      })

      await test.step('APP-PAGES-DATA-008: Combine multiple filters with AND logic', async () => {
        await page.goto('/tech-published')
        const categories = page.locator('#tech-list [id="post-category"]')
        const count = await categories.count()
        for (let i = 0; i < count; i++) {
          await expect(categories.nth(i)).toContainText('tech')
        }
      })

      await test.step('APP-PAGES-DATA-009: Sort records by field and direction', async () => {
        await page.goto('/sorted')
        const items = page.locator('#sorted-list [id="post-title"]')
        const count = await items.count()
        expect(count).toBeGreaterThan(0)
        const titles: string[] = []
        for (let i = 0; i < count; i++) {
          const text = await items.nth(i).textContent()
          titles.push(text ?? '')
        }
        const sorted = [...titles].sort((a, b) => a.localeCompare(b))
        expect(titles).toEqual(sorted)
      })

      await test.step('APP-PAGES-DATA-010: Apply multi-sort in order', async () => {
        await page.goto('/multi-sorted')
        const categories = page.locator('#multi-list [id="post-category"]')
        const count = await categories.count()
        expect(count).toBeGreaterThan(0)
        const categoryTexts: string[] = []
        for (let i = 0; i < count; i++) {
          const text = await categories.nth(i).textContent()
          categoryTexts.push(text ?? '')
        }
        const sortedCategories = [...categoryTexts].sort((a, b) => a.localeCompare(b))
        expect(categoryTexts).toEqual(sortedCategories)
      })

      await test.step('APP-PAGES-DATA-082: a list under eq reads as "any of" it, under neq as "none of" it', async () => {
        const filter = JSON.stringify({
          and: [{ field: 'status', operator: 'notIn', value: ['done', 'archived'] }],
        })
        const response = await request.get(
          `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
        )
        expect(response.status()).toBe(200)
        await page.goto('/board')
        const open = page.locator('#open-list')
        await expect(open).toContainText('Draft the brochure')
        await expect(open).not.toContainText('Ship the invoices')
        await expect(open).not.toContainText('Close the 2025 books')
        await expect(open).not.toContainText('Unfiled note')
        const closed = page.locator('#closed-list')
        await expect(closed).toContainText('Ship the invoices')
        await expect(closed).toContainText('Close the 2025 books')
        await expect(closed).not.toContainText('Draft the brochure')
        const notDone = page.locator('#not-done-list')
        await expect(notDone).toContainText('Close the 2025 books')
        await expect(notDone).not.toContainText('Ship the invoices')
      })

      await test.step('APP-PAGES-DATA-083: a neq list keeps the empty text and leaves out no value, on every road', async () => {
        const filter = JSON.stringify({
          and: [{ field: 'status', operator: 'notIn', value: ['done', 'archived'] }],
        })
        const answered = await request.get(
          `/api/tables/tasks/records?filter=${encodeURIComponent(filter)}`
        )
        expect(answered.status()).toBe(200)
        const { records } = (await answered.json()) as {
          records: { fields: { title: string } }[]
        }
        expect(records.map((record) => record.fields.title).toSorted()).toEqual([
          'Draft the brochure',
          'Sort the post',
        ])
        const html = await (await request.get('/board')).text()
        const islandStart = html.indexOf('id="open-island"')
        expect(islandStart).toBeGreaterThan(-1)
        const islandHtml = html.slice(islandStart, html.indexOf('</ul>', islandStart))
        expect(islandHtml).toContain('Sort the post')
        expect(islandHtml).not.toContain('Unfiled note')
        await openBoardAndReread(page)
        const island = page.locator('#open-island')
        await expect(island).toContainText('Sort the post')
        await expect(island).not.toContainText('Unfiled note')
        await expect(island).not.toContainText('Ship the invoices')
        await expect(page.locator('#open-list')).toContainText('Sort the post')
        const anyStatus = page.locator('#any-status-list')
        await expect(anyStatus).toContainText('Ship the invoices')
        await expect(anyStatus).toContainText('Sort the post')
        await expect(anyStatus).not.toContainText('Unfiled note')
        expect((await request.get('/tasks/post')).status()).toBe(200)
        expect((await request.get('/tasks/invoices')).status()).toBe(404)
        expect((await request.get('/tasks/note')).status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-084: a single neq on a collection page leaves out no value and keeps the empty text', async () => {
        await startServerWithSchema(
          {
            name: 'studio-board-scalar',
            tables: [
              {
                name: 'tasks',
                fields: [
                  { name: 'slug', type: 'single-line-text' },
                  { name: 'title', type: 'single-line-text' },
                  { name: 'status', type: 'single-line-text' },
                ],
                permissions: { read: 'all' },
              },
            ],
            pages: [
              {
                name: 'board',
                path: '/board',
                meta: { lang: 'en-GB', title: 'Board', description: 'The studio task board' },
                components: [boardList('not-done-list', 'neq', 'done')],
              },
              {
                name: 'task',
                path: '/tasks/:slug',
                collection: {
                  table: 'tasks',
                  slugField: 'slug',
                  filter: [{ field: 'status', operator: 'neq' as const, value: 'done' }],
                },
                meta: { lang: 'en-GB', title: '$record.title', description: 'One task not done' },
                components: [{ type: 'text', element: 'h1', content: '$record.title' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO tasks (slug, title, status) VALUES ('brochure', 'Draft the brochure', 'todo')",
          "INSERT INTO tasks (slug, title, status) VALUES ('invoices', 'Ship the invoices', 'done')",
          "INSERT INTO tasks (slug, title, status) VALUES ('post', 'Sort the post', '')",
          "INSERT INTO tasks (slug, title, status) VALUES ('note', 'Unfiled note', NULL)",
        ])
        const board = await (await request.get('/board')).text()
        const listStart = board.indexOf('id="not-done-list"')
        const listHtml = board.slice(listStart, board.indexOf('</ul>', listStart))
        expect(listHtml).toContain('Sort the post')
        expect(listHtml).not.toContain('Unfiled note')
        expect((await request.get('/tasks/brochure')).status()).toBe(200)
        expect((await request.get('/tasks/post')).status()).toBe(200)
        expect((await request.get('/tasks/invoices')).status()).toBe(404)
        expect((await request.get('/tasks/note')).status()).toBe(404)
      })

      {
        await test.step('APP-PAGES-DATA-FILTERSORT-REGRESSION-2: a support lead splits the queue into unassigned and assigned tickets — APP-PAGES-DATA-033: the unassigned queue', async () => {
          await startServerWithSchema(queueApp('isEmpty'), { freshDatabase: true })
          await executeQuery(QUEUE_ROWS)
          await page.goto('/queue')
          for (const subject of UNASSIGNED) {
            await expect(page.locator('#queue-list')).toContainText(subject)
          }
          await expect(page.getByTestId('queue-grid')).not.toContainText(ASSIGNED[0]!)
        })

        await test.step('APP-PAGES-DATA-034: the assigned queue', async () => {
          await startServerWithSchema(queueApp('isNotEmpty'))
          await executeQuery(QUEUE_ROWS)
          await page.goto('/queue')
          for (const subject of ASSIGNED) {
            await expect(page.locator('#queue-list')).toContainText(subject)
          }
          await expect(page.getByTestId('queue-grid')).not.toContainText(UNASSIGNED[0]!)
        })
      }

      {
        await test.step('APP-PAGES-DATA-FILTERSORT-REGRESSION-5: a member granted some of a workshop’s quotes reads its client pages — APP-PAGES-DATA-061: a list drawn on the server leaves out a count its reader reads narrowed', async () => {
          await startServerWithSchema(countedClientsApp, { freshDatabase: true })
          const hugo = await createAuthenticatedMember(HUGO)
          await createAuthenticatedAdmin(CAMILLE)
          await seedCountedClients(request, hugo.user.id)
          expect(await clientNamesOn(page, '/client-counts', 'client-counts-list')).toEqual([
            'Lefèvre, Julien counts 3 quotes',
            'Martin Menuiserie counts 2 quotes',
          ])
          await signIn(HUGO)
          const drawn = await clientNamesOn(page, '/client-counts', 'client-counts-list')
          expect(drawn).toHaveLength(2)
          for (const line of drawn) expect(line).not.toMatch(/counts [0-9]/)
        })

        await test.step('APP-PAGES-DATA-059: a list sorted by a count its reader reads narrowed orders the clients as her records list does', async () => {
          const listed = await clientNamesListed(request, BY_COUNT_DESC)
          expect(listed).toEqual(['Martin Menuiserie', 'Lefèvre, Julien'])
          expect(await clientNamesOn(page, '/clients-by-quotes', 'by-quotes-list')).toEqual(listed)
        })

        await test.step('APP-PAGES-DATA-060: a list filtered on such a count keeps exactly the clients her records list keeps', async () => {
          const listed = await clientNamesListed(request, COUNTING_THREE)
          expect(listed).toEqual([])
          expect(await clientNamesOn(page, '/three-quote-clients', 'three-quotes-list')).toEqual(
            listed
          )
        })
      }
    }
  )

  test(
    'APP-PAGES-DATA-033: an isEmpty filter keeps the records whose field holds no value, NULL and empty text alike, on a list and a grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an "Unassigned" queue filtered `assignee isEmpty`, with no value
      await startServerWithSchema(queueApp('isEmpty'))
      await executeQuery(QUEUE_ROWS)

      // WHEN: the queue opens
      await page.goto('/queue')

      // THEN: the list draws the two unassigned tickets and neither assigned one
      const list = page.locator('#queue-list')
      for (const subject of UNASSIGNED) await expect(list).toContainText(subject)
      for (const subject of ASSIGNED) await expect(list).not.toContainText(subject)

      // AND: the grid holds exactly the same two rows
      const grid = page.getByTestId('queue-grid')
      for (const subject of UNASSIGNED) {
        await expect(grid.getByRole('row').filter({ hasText: subject })).toBeVisible()
      }
      for (const subject of ASSIGNED) await expect(grid).not.toContainText(subject)
    }
  )

  test(
    'APP-PAGES-DATA-034: an isNotEmpty filter keeps the records whose field holds a value, on a list and a grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an "Assigned" queue filtered `assignee isNotEmpty`
      await startServerWithSchema(queueApp('isNotEmpty'))
      await executeQuery(QUEUE_ROWS)

      // WHEN: the queue opens
      await page.goto('/queue')

      // THEN: the list and the grid hold the two assigned tickets only
      const list = page.locator('#queue-list')
      for (const subject of ASSIGNED) await expect(list).toContainText(subject)
      for (const subject of UNASSIGNED) await expect(list).not.toContainText(subject)
      const grid = page.getByTestId('queue-grid')
      for (const subject of ASSIGNED) {
        await expect(grid.getByRole('row').filter({ hasText: subject })).toBeVisible()
      }
      for (const subject of UNASSIGNED) await expect(grid).not.toContainText(subject)
    }
  )

  // Spawned, not in-process: one test boots SQLite then PostgreSQL, and the
  // in-process server cannot change engine within one worker test.
  test.describe('checkbox literals on both engines', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATA-057: a filter on a checkbox reads the values 1 and 0 as yes and no, listing the ticked and the open tasks on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a print-run checklist on this engine — two tasks ticked, one
          // open — with a list filtered `done eq 1` and another `done eq 0`
          await startServerWithSchema(checklistFilterApp, { databaseEngine: dialect })
          await executeQuery(checklistFilterRows(dialect))

          // WHEN: the list of ticked tasks opens
          const ticked = await page.goto('/ticked')

          // THEN: the page is served and lists the two ticked tasks only
          expect(ticked?.status(), dialect).toBe(200)
          await expect(page.locator('#ticked-list li'), dialect).toHaveText([
            'Approve the cover proof',
            'Book the press slot',
          ])

          // WHEN: the list of open tasks opens
          const open = await page.goto('/open')

          // THEN: the page is served and lists the open task only
          expect(open?.status(), dialect).toBe(200)
          await expect(page.locator('#open-list li'), dialect).toHaveText(['Order the paper stock'])
        }
      }
    )
  })

  // Spawned, like the checkbox literals above: one test boots both engines.
  // Spawned, not in-process: the test boots SQLite then PostgreSQL.
  test.describe('startsWith and between on both engines', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATA-068: a list drawn on the server keeps what a startsWith and a between filter match — a prefix ignoring case with % and _ taken as written, and a range of numbers or dates keeping both ends — on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a stationery catalogue on this engine, drawn on the server
          // five times: the linen line by SKU prefix, the `A_` codes and the
          // `10%` promotions by prefix, the mid-priced items by a price range
          // and the November restocks by a date range
          await startServerWithSchema(stationeryApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_ROWS)

          // WHEN: a visitor opens the catalogue
          const response = await page.goto('/catalogue')
          expect(response?.status(), dialect).toBe(200)

          // THEN: the linen line lists the SKUs that BEGIN with "LN-", in any
          // case, and not the pad whose SKU only contains it
          await expect(page.locator('#linen-line p'), dialect).toHaveText([
            'Linen journal',
            'Linen notebook',
          ])

          // AND: `A_` matches the underscore as written — not `AB1`, which a
          // single-character wildcard would match
          await expect(page.locator('#a-codes p'), dialect).toHaveText(['Linen notebook'])

          // AND: `10%` matches the percent sign as written — not `100 pack`,
          // which an any-characters wildcard would match
          await expect(page.locator('#ten-percent p'), dialect).toHaveText(['Ink refill'])

          // AND: the price range keeps 10 and 20, both ends, and leaves out 9,
          // 21 and 24
          await expect(page.locator('#mid-priced p'), dialect).toHaveText([
            'Brass pen',
            'Ink refill',
            'Linen notebook',
          ])

          // AND: the date range keeps 1 and 30 November, both ends, and leaves
          // out 31 October and 1 December
          await expect(page.locator('#november p'), dialect).toHaveText([
            'Brass pen',
            'Leather folio',
            'Pencil set',
          ])
        }
      }
    )
  })

  // Spawned, like the checkbox literals above: one test boots SQLite then PostgreSQL.
  test.describe('a filter on a many-to-many field on both engines', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATA-072: a list drawn on the server filtered with eq on a many-to-many field by the linked record’s id draws the records linked to it and no other, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a use-case catalogue on this engine whose job pages list the
          // apps each job uses with `jobs eq $record.id`, App A used by the
          // CRM job and App B by the helpdesk job
          await startServerWithSchema(useCaseCatalogueApp, { databaseEngine: dialect })
          await createAuthenticatedAdmin({
            email: 'ines@example.com',
            password: 'CataloguePass123!',
          })
          await seedUseCaseCatalogue(page.request)

          // WHEN: a visitor opens the helpdesk job's page
          const helpdesk = await page.goto('/jobs/helpdesk')
          expect(helpdesk?.status(), dialect).toBe(200)

          // THEN: the many-to-one list draws App B, so the page reads its
          // record and the data is sound (positive control)
          await expect(page.locator('#apps-by-main-job p'), dialect).toHaveText(['APP: App B'])

          // AND: the many-to-many list draws App B and nothing else
          await expect(page.locator('#apps-by-id p'), dialect).toHaveText(['APP: App B'])

          // WHEN: the visitor opens the CRM job's page
          await page.goto('/jobs/crm')

          // THEN: the many-to-many list draws App A and nothing else
          await expect(page.locator('#apps-by-id p'), dialect).toHaveText(['APP: App A'])
        }
      }
    )

    test(
      'APP-PAGES-DATA-073: a list drawn on the server filtered on a many-to-many field with in by the linked record’s id, or with contains by its display value, draws the records the records API answers for the same filter, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same catalogue on this engine, whose job pages also list
          // the apps with `jobs in [$record.id]` and `jobs contains $record.title`
          await startServerWithSchema(useCaseCatalogueApp, { databaseEngine: dialect })
          await createAuthenticatedAdmin({
            email: 'ines@example.com',
            password: 'CataloguePass123!',
          })
          const jobIds = await seedUseCaseCatalogue(page.request)

          // AND: what the records API answers for the same two conditions,
          // which is App B on both counts
          const apiByIdIn = await appsTheApiLists(page.request, {
            field: 'jobs',
            operator: 'in',
            value: [jobIds.helpdesk],
          })
          const apiByTitle = await appsTheApiLists(page.request, {
            field: 'jobs',
            operator: 'contains',
            value: 'Helpdesk',
          })
          expect(apiByIdIn, dialect).toEqual(['APP: App B'])
          expect(apiByTitle, dialect).toEqual(['APP: App B'])

          // WHEN: a visitor opens the helpdesk job's page
          const helpdesk = await page.goto('/jobs/helpdesk')
          expect(helpdesk?.status(), dialect).toBe(200)

          // THEN: the `in` list draws exactly the rows the API answers
          await expect(page.locator('#apps-by-id-in p'), dialect).toHaveText(apiByIdIn)

          // AND: the `contains` list draws exactly the rows the API answers
          await expect(page.locator('#apps-by-title p'), dialect).toHaveText(apiByTitle)
        }
      }
    )

    test(
      'APP-PAGES-DATA-074: a list drawn on the server filtered on a many-to-many field shows its empty message on the page of a record linked to nothing, and not on the page of a record with links, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same catalogue on this engine, where no app is used by
          // the payroll job
          await startServerWithSchema(useCaseCatalogueApp, { databaseEngine: dialect })
          await createAuthenticatedAdmin({
            email: 'ines@example.com',
            password: 'CataloguePass123!',
          })
          await seedUseCaseCatalogue(page.request)

          // WHEN: a visitor opens the helpdesk job's page, which one app uses
          await page.goto('/jobs/helpdesk')

          // THEN: the many-to-many list draws that app instead of its empty message
          const byId = page.locator('#apps-by-id')
          await expect(byId.locator('p'), dialect).toHaveText(['APP: App B'])
          await expect(byId.getByText('No app is listed for this job yet.'), dialect).toHaveCount(0)

          // WHEN: the visitor opens the payroll job's page
          const payroll = await page.goto('/jobs/payroll')
          expect(payroll?.status(), dialect).toBe(200)

          // THEN: the list shows its empty message and draws no app
          await expect(byId.getByText('No app is listed for this job yet.'), dialect).toBeVisible()
          await expect(byId.getByText(/^APP: /), dialect).toHaveCount(0)
        }
      }
    )
  })

  test.describe('LIKE wildcards in a contains filter', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATA-058: a contains filter matches the percent sign and the underscore as written, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a promotions board on this engine — a half-price sale, a
          // 500- and a 5000-unit deal, and the voucher codes `a_b` and `axb` —
          // with a list filtered `contains 50%` and another `contains a_b`
          await startServerWithSchema(promotionsApp, { databaseEngine: dialect })
          await executeQuery(PROMOTION_ROWS)

          // WHEN: the half-price list opens
          const halfPrice = await page.goto('/half-price')

          // THEN: it lists the promotion whose label holds `50%`, and neither
          // bulk deal, whose labels hold `50` followed by other characters
          expect(halfPrice?.status(), dialect).toBe(200)
          await expect(page.locator('#half-price-list li'), dialect).toHaveText([
            'Summer sale: 50% off',
          ])

          // WHEN: the voucher list opens
          const voucher = await page.goto('/voucher')

          // THEN: it lists the code holding `a_b`, and not `axb`, which only a
          // single-character wildcard would match
          expect(voucher?.status(), dialect).toBe(200)
          await expect(page.locator('#voucher-list li'), dialect).toHaveText(['Voucher code a_b'])
        }
      }
    )
  })

  // Spawned, like the checkbox literals above: each test boots SQLite then PostgreSQL.
  test.describe('a filter value read from the record or the route, on both engines', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATA-075: a list filtered with eq by a relationship the record leaves empty draws its empty message and the page answers 200, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: a stationery shop on this engine whose item page lists the
          // item's category with `id eq $record.category`, and an item, the
          // mystery box, in no category
          await startServerWithSchema(stationeryShopApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_SHOP_ROWS)

          // WHEN: a visitor opens the notebook's page (positive control)
          // THEN: it lists Pens, the notebook's category
          const notebook = await drawnOn(page, '/eq/notebook')
          expect(notebook.status, dialect).toBe(200)
          expect(notebook.drawn, dialect).toEqual(['CAT: Pens'])

          // WHEN: the visitor opens the mystery box's page
          const mystery = await drawnOn(page, '/eq/mystery-box')

          // THEN: the page is served, lists no category, and shows the empty message
          expect(mystery.status, dialect).toBe(200)
          expect(mystery.drawn, dialect).toEqual([])
          await expect(page.getByText('No category matches this item.'), dialect).toBeVisible()
        }
      }
    )

    test(
      'APP-PAGES-DATA-076: a list filtered with neq, gt, lt, gte, lte, between or in by a relationship the record leaves empty draws nothing and the page answers 200, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same shop on this engine, with one item page per
          // comparison of the category id with `$record.category`
          await startServerWithSchema(stationeryShopApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_SHOP_ROWS)

          for (const { operator, notebook } of CATEGORY_COMPARISONS) {
            // WHEN: a visitor opens the notebook's page (positive control)
            // THEN: the comparison keeps the categories it names around Pens
            const control = await drawnOn(page, `/${operator.toLowerCase()}/notebook`)
            expect.soft(control.status, `${dialect} ${operator} control`).toBe(200)
            expect.soft(control.drawn, `${dialect} ${operator} control`).toEqual([...notebook])

            // WHEN: the visitor opens the mystery box's page, whose category is empty
            const mystery = await drawnOn(page, `/${operator.toLowerCase()}/mystery-box`)

            // THEN: the page is served and the list keeps no category at all
            expect.soft(mystery.status, `${dialect} ${operator}`).toBe(200)
            expect.soft(mystery.drawn, `${dialect} ${operator}`).toEqual([])
          }
        }
      }
    )

    test(
      'APP-PAGES-DATA-077: a list filtered with contains or startsWith by a text the record leaves empty draws nothing rather than every row, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same shop on this engine, with item pages listing the
          // categories whose title contains, or starts with, the item's tag
          await startServerWithSchema(stationeryShopApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_SHOP_ROWS)

          for (const operator of TITLE_TEXT_OPERATORS) {
            // WHEN: a visitor opens the notebook's page, tagged `pa` (positive control)
            // THEN: the list keeps Paper alone
            const control = await drawnOn(page, `/${operator.toLowerCase()}/notebook`)
            expect.soft(control.status, `${dialect} ${operator} control`).toBe(200)
            expect.soft(control.drawn, `${dialect} ${operator} control`).toEqual(['CAT: Paper'])

            // WHEN: the visitor opens the mystery box's page, whose tag is empty
            const mystery = await drawnOn(page, `/${operator.toLowerCase()}/mystery-box`)

            // THEN: the page is served and the list keeps no category, never all three
            expect.soft(mystery.status, `${dialect} ${operator}`).toBe(200)
            expect.soft(mystery.drawn, `${dialect} ${operator}`).toEqual([])
          }
        }
      }
    )

    test(
      'APP-PAGES-DATA-078: a filter whose value is written as the empty text still compares with it, keeping the records whose field holds the empty text, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same shop on this engine, with a page listing the items
          // filtered `tag eq ''`, a value the author wrote rather than a token
          await startServerWithSchema(stationeryShopApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_SHOP_ROWS)

          // WHEN: a visitor opens the untagged items' page
          const untagged = await drawnOn(page, '/untagged', 'untagged-items')

          // THEN: it lists the mystery box, whose tag is the empty text, and
          // not the notebook, tagged `pa`
          expect(untagged.status, dialect).toBe(200)
          expect(untagged.drawn, dialect).toEqual(['ITEM: mystery-box'])
        }
      }
    )

    test(
      'APP-PAGES-DATA-079: a filter value read from the record or the route that the column cannot hold matches nothing and the page answers 200, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same shop on this engine, with an item page listing the
          // category whose id equals the item's code, and a page listing the
          // items of the category named by the route
          await startServerWithSchema(stationeryShopApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_SHOP_ROWS)

          // WHEN: a visitor opens the notebook's page, coded `3` (positive control)
          // THEN: it lists Inks, the category with id 3
          const notebook = await drawnOn(page, '/code/notebook')
          expect.soft(notebook.status, `${dialect} record control`).toBe(200)
          expect.soft(notebook.drawn, `${dialect} record control`).toEqual(['CAT: Inks'])

          // WHEN: the visitor opens the mystery box's page, coded `three`
          const mystery = await drawnOn(page, '/code/mystery-box')

          // THEN: the page is served and the list keeps no category
          expect.soft(mystery.status, `${dialect} record`).toBe(200)
          expect.soft(mystery.drawn, `${dialect} record`).toEqual([])

          // WHEN: the visitor opens the items of category 2 (positive control)
          // THEN: the list keeps the notebook
          const pens = await drawnOn(page, '/by-category/2', 'items-of-category')
          expect.soft(pens.status, `${dialect} route control`).toBe(200)
          expect.soft(pens.drawn, `${dialect} route control`).toEqual(['ITEM: notebook'])

          // WHEN: the visitor opens the items of a category named `pens`, a
          // segment no category id can hold
          const named = await drawnOn(page, '/by-category/pens', 'items-of-category')

          // THEN: the page is served and the list keeps no item
          expect.soft(named.status, `${dialect} route`).toBe(200)
          expect.soft(named.drawn, `${dialect} route`).toEqual([])
        }
      }
    )

    test(
      'APP-PAGES-DATA-081: a condition holding a value its column cannot hold keeps the same items whether a page’s own list or a filter bar applies it: an in list keeps the values its column holds, and a relationship refuses a value no linked id can hold, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ browser, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the same shop on this engine, with one page per picked
          // condition and a catalogue whose list follows a filter bar
          const { url: origin } = await startServerWithSchema(stationeryShopApp, {
            databaseEngine: dialect,
          })
          await executeQuery(STATIONERY_SHOP_ROWS)

          // WHEN: a visitor opens the catalogue with no condition (positive control)
          // THEN: it lists both items
          const everything = await servedDrawn(browser, origin, '/catalogue', 'catalogue-items')
          expect.soft(everything.status, `${dialect} control`).toBe(200)
          expect
            .soft([...everything.drawn].sort(), `${dialect} control`)
            .toEqual(['ITEM: mystery-box', 'ITEM: notebook'])

          for (const condition of PICKED_CONDITIONS) {
            const label = `${dialect} ${condition.field} ${condition.operator}`

            // WHEN: the visitor opens the page whose own list holds the condition
            const own = await servedDrawn(
              browser,
              origin,
              `/${condition.page}`,
              `${condition.page}-items`
            )

            // THEN: it keeps what the condition's holdable values name
            expect.soft(own.status, `${label} own list`).toBe(200)
            expect.soft(own.drawn, `${label} own list`).toEqual([...condition.kept])

            // WHEN: the visitor sends the same condition through the catalogue's bar
            const barred = await servedDrawn(
              browser,
              origin,
              catalogueAt(condition),
              'catalogue-items'
            )

            // THEN: the catalogue keeps exactly the same items
            expect.soft(barred.status, `${label} filter bar`).toBe(200)
            expect.soft(barred.drawn, `${label} filter bar`).toEqual([...condition.kept])
          }
        }
      }
    )

    test(
      'APP-PAGES-DATA-101: a list drawn on the server comparing a multi-select or a field holding several people compares the values it holds: eq and in draw the records holding one of them, neq the records holding others only, and a record holding none is in no list, on SQLite and PostgreSQL alike',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: six notes on this engine, two on the topic "internal" and
          // followed by Ada, two on other topics and followed by Bo, one emptied
          // and one never filled in, and a page listing them six ways
          await startServerWithSchema(pressNotesApp, { databaseEngine: dialect })
          await executeQuery(pressNotesRows(dialect))

          // WHEN: a visitor opens the page
          // THEN: each list draws the notes its condition keeps, and no other
          await expectNoteListsDrawn(page, dialect)
        }
      }
    )
  })
})

test.describe('checkbox literals, LIKE wildcards, startsWith and between on both engines, workflow', () => {
  test.use({ serverMode: 'spawn' })

  // REGRESSION-SPLIT: dialect — APP-PAGES-DATA-FILTERSORT-REGRESSION runs in-process on one engine; this one boots SQLite then PostgreSQL, which needs a spawned server
  test(
    'APP-PAGES-DATA-FILTERSORT-REGRESSION-3: a print manager lists the ticked and the open tasks of a checklist with integer filters, a shopkeeper finds promotions by text holding % and _, a stationer filters by prefix and by range, a catalogue lists the apps each job uses through a many-to-many, and the item pages of a stationery shop list nothing for a filter value read empty or untyped, on both engines',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('APP-PAGES-DATA-057: the values 1 and 0 read as yes and no', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(checklistFilterApp, { databaseEngine: dialect })
          await executeQuery(checklistFilterRows(dialect))
          expect((await page.goto('/ticked'))?.status(), dialect).toBe(200)
          await expect(page.locator('#ticked-list li'), dialect).toHaveCount(2)
          expect((await page.goto('/open'))?.status(), dialect).toBe(200)
          await expect(page.locator('#open-list li'), dialect).toHaveText(['Order the paper stock'])
          // The next step boots a different app on this engine's database.
          await emptyAppTables(executeQuery, dialect)
        }
      })

      for (const dialect of ['sqlite', 'postgres'] as const) {
        await test.step(`APP-PAGES-DATA-058: % and _ are matched as written (${dialect})`, async () => {
          // One boot serves -058 and -101: the promotions and the press notes
          // do not overlap
          const withNotes = {
            ...pressNotesApp,
            tables: [...promotionsApp.tables, ...pressNotesApp.tables],
            pages: [...promotionsApp.pages, ...pressNotesApp.pages],
          }
          await startServerWithSchema(withNotes, { databaseEngine: dialect })
          await executeQuery(PROMOTION_ROWS)
          expect((await page.goto('/half-price'))?.status(), dialect).toBe(200)
          await expect(page.locator('#half-price-list li'), dialect).toHaveText([
            'Summer sale: 50% off',
          ])
          expect((await page.goto('/voucher'))?.status(), dialect).toBe(200)
          await expect(page.locator('#voucher-list li'), dialect).toHaveText(['Voucher code a_b'])
        })

        await test.step(`APP-PAGES-DATA-101: a list compares a multi-select or a field holding several people by the values it holds (${dialect})`, async () => {
          await executeQuery(pressNotesRows(dialect))
          await expectNoteListsDrawn(page, dialect)
          // The next step boots a different app on this engine's database.
          await emptyAppTables(executeQuery, dialect)
        })
      }

      await test.step('APP-PAGES-DATA-068: startsWith matches a prefix and between keeps both ends', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(stationeryApp, { databaseEngine: dialect })
          await executeQuery(STATIONERY_ROWS)
          expect((await page.goto('/catalogue'))?.status(), dialect).toBe(200)
          await expect(page.locator('#linen-line p'), dialect).toHaveText([
            'Linen journal',
            'Linen notebook',
          ])
          await expect(page.locator('#a-codes p'), dialect).toHaveText(['Linen notebook'])
          await expect(page.locator('#ten-percent p'), dialect).toHaveText(['Ink refill'])
          await expect(page.locator('#mid-priced p'), dialect).toHaveText([
            'Brass pen',
            'Ink refill',
            'Linen notebook',
          ])
          await expect(page.locator('#november p'), dialect).toHaveText([
            'Brass pen',
            'Leather folio',
            'Pencil set',
          ])
        }
      })

      await test.step('APP-PAGES-DATA-072, APP-PAGES-DATA-073, APP-PAGES-DATA-074: a many-to-many filter by id, by in and by display value draws what the records API answers', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(useCaseCatalogueApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedAdmin({
            email: 'ines@example.com',
            password: 'CataloguePass123!',
          })
          const jobIds = await seedUseCaseCatalogue(page.request)
          const apiByIdIn = await appsTheApiLists(page.request, {
            field: 'jobs',
            operator: 'in',
            value: [jobIds.helpdesk],
          })
          expect(apiByIdIn, dialect).toEqual(['APP: App B'])
          expect((await page.goto('/jobs/helpdesk'))?.status(), dialect).toBe(200)
          await expect(page.locator('#apps-by-main-job p'), dialect).toHaveText(['APP: App B'])
          await expect(page.locator('#apps-by-id p'), dialect).toHaveText(['APP: App B'])
          await expect(page.locator('#apps-by-id-in p'), dialect).toHaveText(apiByIdIn)
          await expect(page.locator('#apps-by-title p'), dialect).toHaveText(['APP: App B'])
          await page.goto('/jobs/crm')
          await expect(page.locator('#apps-by-id p'), dialect).toHaveText(['APP: App A'])
          expect((await page.goto('/jobs/payroll'))?.status(), dialect).toBe(200)
          const byId = page.locator('#apps-by-id')
          await expect(byId.getByText('No app is listed for this job yet.'), dialect).toBeVisible()
          await expect(byId.getByText(/^APP: /), dialect).toHaveCount(0)
        }
      })

      await test.step('APP-PAGES-DATA-075, APP-PAGES-DATA-076, APP-PAGES-DATA-077, APP-PAGES-DATA-078, APP-PAGES-DATA-079, APP-PAGES-DATA-081: a filter value read empty or untyped from the record or the route matches nothing, a written empty text still compares, and a value its column cannot hold keeps the same items on a page’s own list and through a filter bar', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          const { url: origin } = await startServerWithSchema(stationeryShopApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await executeQuery(STATIONERY_SHOP_ROWS)
          const eq = await drawnOn(page, '/eq/notebook')
          expect(eq, dialect).toEqual({ status: 200, drawn: ['CAT: Pens'] })
          expect(await drawnOn(page, '/eq/mystery-box'), dialect).toEqual({
            status: 200,
            drawn: [],
          })
          await expect(page.getByText('No category matches this item.'), dialect).toBeVisible()
          for (const { operator, notebook } of CATEGORY_COMPARISONS) {
            const control = await drawnOn(page, `/${operator.toLowerCase()}/notebook`)
            expect(control, `${dialect} ${operator}`).toEqual({ status: 200, drawn: [...notebook] })
            const mystery = await drawnOn(page, `/${operator.toLowerCase()}/mystery-box`)
            expect(mystery, `${dialect} ${operator}`).toEqual({ status: 200, drawn: [] })
          }
          for (const operator of TITLE_TEXT_OPERATORS) {
            const control = await drawnOn(page, `/${operator.toLowerCase()}/notebook`)
            expect(control, `${dialect} ${operator}`).toEqual({
              status: 200,
              drawn: ['CAT: Paper'],
            })
            const mystery = await drawnOn(page, `/${operator.toLowerCase()}/mystery-box`)
            expect(mystery, `${dialect} ${operator}`).toEqual({ status: 200, drawn: [] })
          }
          expect(await drawnOn(page, '/untagged', 'untagged-items'), dialect).toEqual({
            status: 200,
            drawn: ['ITEM: mystery-box'],
          })
          expect(await drawnOn(page, '/code/notebook'), dialect).toEqual({
            status: 200,
            drawn: ['CAT: Inks'],
          })
          expect(await drawnOn(page, '/code/mystery-box'), dialect).toEqual({
            status: 200,
            drawn: [],
          })
          expect(await drawnOn(page, '/by-category/2', 'items-of-category'), dialect).toEqual({
            status: 200,
            drawn: ['ITEM: notebook'],
          })
          expect(await drawnOn(page, '/by-category/pens', 'items-of-category'), dialect).toEqual({
            status: 200,
            drawn: [],
          })
          // APP-PAGES-DATA-081: a value its column cannot hold keeps the same items on a
          // page's own list and through the catalogue's filter bar
          for (const condition of PICKED_CONDITIONS) {
            const label = `${dialect} ${condition.field} ${condition.operator}`
            const own = await servedDrawn(
              browser,
              origin,
              `/${condition.page}`,
              `${condition.page}-items`
            )
            expect(own, `${label} own list`).toEqual({ status: 200, drawn: [...condition.kept] })
            const barred = await servedDrawn(
              browser,
              origin,
              catalogueAt(condition),
              'catalogue-items'
            )
            expect(barred, `${label} filter bar`).toEqual({
              status: 200,
              drawn: [...condition.kept],
            })
          }
        }
      })
    }
  )
})

/**
 * A workshop's clients and their quotes (`APP-PAGES-DATA-059` to `-061`). The
 * quotes are a scope table whose fields only the admin and the invoicing role
 * read, so a member lists only the quotes a grant gives him the invoicing role
 * on. Each client links to its quotes and counts them.
 *
 * The records list reads such a count, for a reader whose list of the quotes a
 * grant narrows, as EMPTY wherever a query names it — a filter, a sort — and a
 * page drawn on the server leaves the count out of the record it draws. Three
 * pages read the clients: by count, highest first; those counting three
 * quotes; and every client with its count.
 */
const countedClientsApp = {
  name: 'atelier-nord-client-pages',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'quotes',
          type: 'relationship' as const,
          relatedTable: 'quotes',
          relationType: 'one-to-many' as const,
          reciprocalField: 'client',
          displayField: 'reference',
        },
        { id: 3, name: 'quote_count', type: 'count' as const, relationshipField: 'quotes' },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'client', read: ['admin', 'accounting-read'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'clients-by-quotes',
      path: '/clients-by-quotes',
      meta: { lang: 'en-US', title: 'Clients', description: 'Clients by quotes' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'by-quotes-list' },
          dataSource: {
            table: 'clients',
            sort: [{ field: 'quote_count', direction: 'desc' as const }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.name' }],
        },
      ],
    },
    {
      name: 'three-quote-clients',
      path: '/three-quote-clients',
      meta: { lang: 'en-US', title: 'Clients', description: 'Clients with three quotes' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'three-quotes-list' },
          dataSource: {
            table: 'clients',
            filter: [{ field: 'quote_count', operator: 'eq' as const, value: 3 }],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.name' }],
        },
      ],
    },
    {
      name: 'client-counts',
      path: '/client-counts',
      meta: { lang: 'en-US', title: 'Clients', description: 'Clients and their quotes' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'client-counts-list' },
          dataSource: { table: 'clients', sort: [{ field: 'name', direction: 'asc' as const }] },
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: '$record.name counts $record.quote_count quotes',
            },
          ],
        },
      ],
    },
  ],
} as const

/** Camille, the admin who keeps the workshop's quotes. */
const CAMILLE = { email: 'camille@atelier-nord.example' } as const

/** Hugo Martin, an app member granted some of the quotes, for invoicing. */
const HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/**
 * Two clients, created by the signed-in admin: Martin Menuiserie first, with
 * two quotes, then Lefèvre with three — so by their stored counts Lefèvre comes
 * first. Hugo is granted both of Martin's quotes and one of Lefèvre's: the
 * counts he may list are 2 and 1.
 */
const seedCountedClients = async (request: APIRequestContext, hugoId: string): Promise<void> => {
  const granted: string[] = []
  for (const [name, quotes, grantedCount] of [
    ['Martin Menuiserie', ['DV-2026-0031', 'DV-2026-0044'], 2],
    ['Lefèvre, Julien', ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081'], 1],
  ] as const) {
    const client = await request.post('/api/tables/clients/records', { data: { fields: { name } } })
    expect(client.status(), await client.text()).toBe(201)
    const { id: clientId } = (await client.json()) as { readonly id: string | number }
    for (const [index, reference] of quotes.entries()) {
      const quote = await request.post('/api/tables/quotes/records', {
        data: { fields: { reference, client: clientId } },
      })
      expect(quote.status(), await quote.text()).toBe(201)
      if (index < grantedCount) {
        granted.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
    }
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugoId,
        table_slug: 'quotes',
        record_ids: granted,
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
}

/** The client names a page's list draws, in order. */
const clientNamesOn = async (page: Page, path: string, listId: string) => {
  expect((await page.goto(path))?.status()).toBe(200)
  return page.locator(`#${listId} p`).allInnerTexts()
}

/** The client names the signed-in reader's records list answers for `query`. */
const clientNamesListed = async (request: APIRequestContext, query: string) => {
  const list = await request.get(`/api/tables/clients/records?${query}`)
  expect(list.status(), await list.text()).toBe(200)
  return ((await list.json()) as { records: { fields: Record<string, unknown> }[] }).records.map(
    (client) => client.fields['name']
  )
}

const BY_COUNT_DESC = 'sort=quote_count:desc'
const COUNTING_THREE = `filter=${encodeURIComponent(
  JSON.stringify({ and: [{ field: 'quote_count', operator: 'equals', value: 3 }] })
)}`

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-002: a page agrees with the records list on a count over a link', () => {
  test(
    'APP-PAGES-DATA-059: a list sorted by a count its reader reads narrowed orders the clients exactly as her records list sorted by that count does',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Martin Menuiserie with two quotes and Lefèvre with three, and
      // Hugo, a member granted both of Martin's quotes and one of Lefèvre's
      await startServerWithSchema(countedClientsApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      await seedCountedClients(request, hugo.user.id)

      // CONTROL: the admin's page orders them by their stored counts, Lefèvre first
      expect(await clientNamesOn(page, '/clients-by-quotes', 'by-quotes-list')).toEqual([
        'Lefèvre, Julien',
        'Martin Menuiserie',
      ])

      // WHEN: Hugo asks his records list for the clients by count, then opens the page
      await signIn(HUGO)
      const listed = await clientNamesListed(request, BY_COUNT_DESC)
      const drawn = await clientNamesOn(page, '/clients-by-quotes', 'by-quotes-list')

      // CONTROL: his list does not order them by the quotes he may not list
      expect(listed).toEqual(['Martin Menuiserie', 'Lefèvre, Julien'])

      // THEN: the page draws them in the order his list answers
      expect(drawn).toEqual(listed)
    }
  )

  test(
    'APP-PAGES-DATA-060: a list filtered on a count its reader reads narrowed keeps exactly the clients her records list keeps for that filter',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: the same two clients, and Hugo granted three of their five quotes
      await startServerWithSchema(countedClientsApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      await seedCountedClients(request, hugo.user.id)

      // CONTROL: the admin's page lists Lefèvre, who counts three quotes
      expect(await clientNamesOn(page, '/three-quote-clients', 'three-quotes-list')).toEqual([
        'Lefèvre, Julien',
      ])

      // WHEN: Hugo asks his records list for the clients counting three quotes,
      // then opens the page
      await signIn(HUGO)
      const listed = await clientNamesListed(request, COUNTING_THREE)
      const drawn = await clientNamesOn(page, '/three-quote-clients', 'three-quotes-list')

      // CONTROL: his list keeps no client — it never counts a quote he may not list
      expect(listed).toEqual([])

      // THEN: neither does the page
      expect(drawn).toEqual(listed)
    }
  )

  test(
    'APP-PAGES-DATA-061: a list drawn on the server leaves out a count its reader reads narrowed, rather than the stored figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: the same two clients, and Hugo granted three of their five quotes
      await startServerWithSchema(countedClientsApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      await seedCountedClients(request, hugo.user.id)

      // CONTROL: the admin's page draws each client with its stored count
      expect(await clientNamesOn(page, '/client-counts', 'client-counts-list')).toEqual([
        'Lefèvre, Julien counts 3 quotes',
        'Martin Menuiserie counts 2 quotes',
      ])

      // WHEN: Hugo opens the page
      await signIn(HUGO)
      const drawn = await clientNamesOn(page, '/client-counts', 'client-counts-list')

      // THEN: both clients are drawn by name (the control) and neither with a
      // figure counting quotes he may not list
      expect(drawn).toHaveLength(2)
      expect(drawn[0]).toContain('Lefèvre, Julien')
      expect(drawn[1]).toContain('Martin Menuiserie')
      for (const line of drawn) expect(line).not.toMatch(/counts [0-9]/)
    }
  )
})
