/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `crm-readmodel`: a sales workspace whose dashboards are KPI-heavy and
 * one of whose pages reads its rows from an automation.
 *
 * The pattern it reproduces, generically: an app with no declarative read
 * model writes one as a webhook automation and binds a page to it as a
 * `system` source, so every page view runs a code step that calls the record
 * API once per item, in sequence. The step here makes 40 sequential record
 * calls. Twelve tables, about five thousand rows from a fixed-seed generator.
 *
 * Only business options appear: tables, fields, pages, components, bindings
 * and automations. No loading, refresh, cache or navigation key is set
 * anywhere, so the measurement is of what the engine does by default.
 */

import { between, dayOf2026, insertStatements, nameOf, pick, range, seededRandom } from './seed'

const READ = { read: 'authenticated' as const }

/** Row counts per table, summing to about five thousand. */
export const CRM_ROW_COUNTS = {
  regions: 10,
  accounts: 250,
  contacts: 700,
  deals: 800,
  activities: 1200,
  tasks: 500,
  products: 60,
  invoices: 450,
  payments: 350,
  campaigns: 30,
  tickets: 400,
  notes: 200,
} as const

const STAGES = ['lead', 'qualified', 'proposal', 'won', 'lost'] as const
const ACTIVITY_KINDS = ['call', 'email', 'meeting', 'demo'] as const
const PRIORITIES = ['low', 'normal', 'high'] as const
const INVOICE_STATES = ['draft', 'sent', 'paid', 'overdue'] as const
const TICKET_STATES = ['open', 'pending', 'closed'] as const
const ORDER_STAGES = ['open', 'packed', 'shipped'] as const

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })
const decimal = (id: number, name: string) => ({ id, name, type: 'decimal' as const })
const integer = (id: number, name: string) => ({ id, name, type: 'integer' as const })
const date = (id: number, name: string) => ({ id, name, type: 'date' as const })
const select = (id: number, name: string, options: readonly string[]) => ({
  id,
  name,
  type: 'single-select' as const,
  options: [...options],
})

const TABLES = [
  { id: 1, name: 'regions', fields: [text(1, 'name')] },
  {
    id: 2,
    name: 'accounts',
    fields: [text(1, 'name'), integer(2, 'region_id'), decimal(3, 'annual_value')],
  },
  {
    id: 3,
    name: 'contacts',
    fields: [text(1, 'name'), integer(2, 'account_id'), text(3, 'role')],
  },
  {
    id: 4,
    name: 'deals',
    fields: [
      text(1, 'name'),
      integer(2, 'account_id'),
      select(3, 'stage', STAGES),
      decimal(4, 'value'),
      date(5, 'closed_at'),
    ],
  },
  {
    id: 5,
    name: 'activities',
    fields: [
      text(1, 'subject'),
      integer(2, 'account_id'),
      select(3, 'kind', ACTIVITY_KINDS),
      date(4, 'happened_at'),
    ],
  },
  {
    id: 6,
    name: 'tasks',
    fields: [text(1, 'title'), integer(2, 'account_id'), select(3, 'priority', PRIORITIES)],
  },
  { id: 7, name: 'products', fields: [text(1, 'name'), decimal(2, 'price')] },
  {
    id: 8,
    name: 'invoices',
    fields: [
      text(1, 'reference'),
      integer(2, 'account_id'),
      select(3, 'state', INVOICE_STATES),
      decimal(4, 'amount'),
    ],
  },
  {
    id: 9,
    name: 'payments',
    fields: [text(1, 'reference'), integer(2, 'invoice_id'), decimal(3, 'amount')],
  },
  { id: 10, name: 'campaigns', fields: [text(1, 'name'), decimal(2, 'budget')] },
  {
    id: 11,
    name: 'tickets',
    fields: [text(1, 'subject'), integer(2, 'account_id'), select(3, 'state', TICKET_STATES)],
  },
  { id: 12, name: 'notes', fields: [text(1, 'body'), integer(2, 'account_id')] },
  {
    id: 13,
    name: 'orders',
    fields: [
      text(1, 'reference'),
      select(2, 'stage', ORDER_STAGES),
      decimal(3, 'amount'),
      date(4, 'placed_at'),
    ],
    views: [
      {
        id: 'open',
        name: 'Open orders',
        filters: { field: 'stage', operator: 'equals' as const, value: 'open' },
        sorts: [{ field: 'reference', direction: 'asc' as const }],
      },
    ],
  },
].map((table) => ({ ...table, permissions: READ }))

/**
 * The orders, seeded apart from the twelve tables above (their own seed, after
 * them), so adding them moved none of the figures the older pages draw.
 */
export const CRM_ORDER_COUNT = 120

/** How many sequential record calls the read-model step makes per run. */
export const READ_MODEL_CALLS = 40

/**
 * The code a page reads its rows from: one record call per account, in
 * sequence, the way a hand-written read model loops over its items.
 */
const READ_MODEL_CODE = [
  'async function execute(context: CodeContext) {',
  '  const items: Array<Record<string, unknown>> = []',
  `  for (let account = 1; account <= ${READ_MODEL_CALLS}; account++) {`,
  '    const result = await context.actions.record.list({',
  "      table: 'deals',",
  "      filter: { conditions: [{ field: 'account_id', operator: 'equals', value: account }] },",
  '    })',
  '    const deals = result.records as Array<{ fields?: { value?: number } }>',
  '    const total = deals.reduce((sum, deal) => sum + Number(deal.fields?.value ?? 0), 0)',
  '    items.push({ id: account, account: `Account ${account}`, deals: deals.length, total })',
  '  }',
  '  return { items }',
  '}',
].join('\n')

/** The read model, as an automation answering a GET with its rows. */
export const READ_MODEL_AUTOMATION = 'account-health'

/** A code step that does nothing: its duration is the worker's start-up. */
export const NOOP_CODE_AUTOMATION = 'noop-code-step'

const kpi = (label: string, table: string, aggregate: Record<string, string>) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table },
  kpiAggregate: aggregate,
  kpiFormat: { type: 'number' as const },
})

const chart = (testId: string, table: string, field: string) => ({
  type: 'chart' as const,
  props: { 'data-testid': testId },
  dataSource: { table },
  chartType: 'bar' as const,
  xAxis: { field },
  chartAggregate: { function: 'count' as const, groupBy: field },
})

const meta = (title: string) => ({ lang: 'en-US', title, description: `${title} page` })

const heading = (content: string) => ({ type: 'text' as const, element: 'h1' as const, content })

/**
 * Two pages joined by a sidebar, for the revisit and back-forward scenarios:
 * a reader going back to a dashboard she has already seen. Kept apart from the
 * three measured pages, which carry no sidebar, so their figures do not move.
 */
export const CRM_NAV_PAGES = [
  { id: 'overview', path: '/overview', title: 'Overview' },
  { id: 'deals', path: '/deals', title: 'Deals' },
] as const

const crmSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Sales',
      items: CRM_NAV_PAGES.map((page) => ({ label: page.title, href: page.path })),
    },
  ],
}

const navPages = [
  {
    ...CRM_NAV_PAGES[0],
    components: [
      crmSidebar,
      heading(CRM_NAV_PAGES[0].title),
      kpi('Accounts', 'accounts', { function: 'count' }),
      kpi('Open deals', 'deals', { function: 'count' }),
      kpi('Pipeline value', 'deals', { function: 'sum', field: 'value' }),
      kpi('Tickets', 'tickets', { function: 'count' }),
      chart('overview-deals-by-stage', 'deals', 'stage'),
    ],
  },
  {
    ...CRM_NAV_PAGES[1],
    components: [
      crmSidebar,
      heading(CRM_NAV_PAGES[1].title),
      kpi('Deals', 'deals', { function: 'count' }),
      {
        type: 'table' as const,
        props: { 'data-testid': 'nav-deals-grid' },
        dataSource: { table: 'deals' },
        columns: [
          { field: 'name', label: 'Deal' },
          { field: 'stage', label: 'Stage' },
          { field: 'value', label: 'Value' },
        ],
      },
    ],
  },
].map(({ id, path, title, components }) => ({
  id,
  name: id,
  path,
  meta: meta(title),
  components,
}))

/**
 * Four pages, one element each, that the server should carry whole so that no request
 * follows the page (DEC-1670 point 19: a board, a view-bound list, a KPI with a
 * sparkline, figures read from the app's own records endpoint). The rig holds the
 * counts of the criteria `APP-PAGES-DATA-PLAN-011` to `-014`. Kept apart from the
 * measured pages above, so their figures do not move.
 */
export const CRM_CARRIED_PAGES = [
  { scenario: 'board-load', path: '/orders-board' },
  { scenario: 'view-list-load', path: '/open-orders' },
  { scenario: 'sparkline-load', path: '/order-trend' },
  { scenario: 'system-figures-load', path: '/order-figures' },
] as const

const carriedPages = [
  {
    id: 'orders-board',
    title: 'Orders board',
    components: [
      {
        type: 'kanban' as const,
        props: { 'data-testid': 'orders-board' },
        dataSource: { table: 'orders' },
        kanbanGroupBy: { field: 'stage' },
        card: {
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.reference' },
          ],
        },
      },
    ],
  },
  {
    id: 'open-orders',
    title: 'Open orders',
    components: [
      {
        type: 'list' as const,
        props: { id: 'open-orders' },
        dataSource: { table: 'orders', view: 'open' },
        listDisplay: { itemTemplate: { title: '$record.reference' } },
      },
    ],
  },
  {
    id: 'order-trend',
    title: 'Order trend',
    components: [
      {
        ...kpi('Ordered', 'orders', { function: 'sum', field: 'amount' }),
        sparkline: { field: 'amount', groupBy: 'placed_at', interval: 'day' as const, days: 30 },
      },
    ],
  },
  {
    id: 'order-figures',
    title: 'Order figures',
    components: [
      {
        type: 'kpi' as const,
        label: 'Orders',
        dataSource: {
          system: { endpoint: '/api/tables/orders/records', valuePath: 'pagination.total' },
        },
        kpiFormat: { type: 'number' as const },
      },
      {
        type: 'kpi' as const,
        label: 'Pages of orders',
        dataSource: {
          system: { endpoint: '/api/tables/orders/records', valuePath: 'pagination.totalPages' },
        },
        kpiFormat: { type: 'number' as const },
      },
    ],
  },
].map(({ id, title, components }) => ({
  id,
  name: id,
  path: `/${id}`,
  meta: meta(title),
  components: [heading(title), ...components],
}))

export const crmReadModelApp = {
  name: 'perf-crm-readmodel',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: TABLES,
  automations: [
    {
      name: READ_MODEL_AUTOMATION,
      trigger: { type: 'webhook' as const, method: 'GET' as const },
      actions: [
        {
          name: 'summarize',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: READ_MODEL_CODE },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { items: '{{steps.summarize.items}}' } },
        },
      ],
    },
    {
      name: NOOP_CODE_AUTOMATION,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'noop',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute(context: CodeContext) { return { ok: true } }' },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { tookMs: '{{steps.noop.durationMs}}' } },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'dashboard',
      name: 'dashboard',
      path: '/',
      meta: meta('Dashboard'),
      components: [
        heading('Dashboard'),
        kpi('Accounts', 'accounts', { function: 'count' }),
        kpi('Open deals', 'deals', { function: 'count' }),
        kpi('Pipeline value', 'deals', { function: 'sum', field: 'value' }),
        kpi('Average deal', 'deals', { function: 'avg', field: 'value' }),
        kpi('Invoiced', 'invoices', { function: 'sum', field: 'amount' }),
        kpi('Collected', 'payments', { function: 'sum', field: 'amount' }),
        kpi('Tickets', 'tickets', { function: 'count' }),
        kpi('Activities', 'activities', { function: 'count' }),
        chart('deals-by-stage', 'deals', 'stage'),
        chart('activities-by-kind', 'activities', 'kind'),
        {
          type: 'list' as const,
          props: { 'data-testid': 'recent-notes' },
          dataSource: { table: 'notes' },
          listDisplay: { itemTemplate: { title: '$record.body' } },
        },
      ],
    },
    {
      id: 'pipeline',
      name: 'pipeline',
      path: '/pipeline',
      meta: meta('Pipeline'),
      components: [
        heading('Pipeline'),
        kpi('Deals', 'deals', { function: 'count' }),
        kpi('Largest deal', 'deals', { function: 'max', field: 'value' }),
        kpi('Smallest deal', 'deals', { function: 'min', field: 'value' }),
        kpi('Invoices', 'invoices', { function: 'count' }),
        {
          type: 'table' as const,
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage' },
            { field: 'value', label: 'Value' },
          ],
        },
      ],
    },
    {
      id: 'account-health',
      name: 'account-health',
      path: '/account-health',
      meta: meta('Account health'),
      components: [
        heading('Account health'),
        {
          type: 'table' as const,
          props: { 'data-testid': 'account-health-grid' },
          dataSource: {
            system: {
              endpoint: `/api/automations/${READ_MODEL_AUTOMATION}/webhook`,
              rowsKey: 'items',
            },
          },
          columns: [
            { field: 'account', label: 'Account' },
            { field: 'deals', label: 'Deals' },
            { field: 'total', label: 'Total' },
          ],
        },
      ],
    },
    ...navPages,
    ...carriedPages,
  ],
}

/** The orders, from a seed of their own (see {@link CRM_ORDER_COUNT}). */
const crmOrdersSeed = (): readonly string[] => {
  const random = seededRandom(20_261_211)
  return insertStatements(
    'orders',
    ['reference', 'stage', 'amount', 'placed_at'],
    range(CRM_ORDER_COUNT).map((i) => [
      `ORD-${i + 1}`,
      pick(random, ORDER_STAGES),
      between(random, 1, 400) * 25,
      dayOf2026(random),
    ])
  )
}

/** The SQL seeding the shape, from one fixed seed. */
export const crmReadModelSeed = (): readonly string[] => {
  const random = seededRandom(20_261_124)
  const n = CRM_ROW_COUNTS
  const account = () => between(random, 1, n.accounts)
  return [
    ...insertStatements(
      'regions',
      ['name'],
      range(n.regions).map((i) => [nameOf(random, i)])
    ),
    ...insertStatements(
      'accounts',
      ['name', 'region_id', 'annual_value'],
      range(n.accounts).map((i) => [
        nameOf(random, i),
        between(random, 1, n.regions),
        between(random, 1, 500) * 1000,
      ])
    ),
    ...insertStatements(
      'contacts',
      ['name', 'account_id', 'role'],
      range(n.contacts).map((i) => [
        nameOf(random, i),
        account(),
        pick(random, ['buyer', 'user', 'sponsor']),
      ])
    ),
    ...insertStatements(
      'deals',
      ['name', 'account_id', 'stage', 'value', 'closed_at'],
      range(n.deals).map((i) => [
        nameOf(random, i),
        account(),
        pick(random, STAGES),
        between(random, 1, 100) * 500,
        dayOf2026(random),
      ])
    ),
    ...insertStatements(
      'activities',
      ['subject', 'account_id', 'kind', 'happened_at'],
      range(n.activities).map((i) => [
        nameOf(random, i),
        account(),
        pick(random, ACTIVITY_KINDS),
        dayOf2026(random),
      ])
    ),
    ...insertStatements(
      'tasks',
      ['title', 'account_id', 'priority'],
      range(n.tasks).map((i) => [nameOf(random, i), account(), pick(random, PRIORITIES)])
    ),
    ...insertStatements(
      'products',
      ['name', 'price'],
      range(n.products).map((i) => [nameOf(random, i), between(random, 10, 900)])
    ),
    ...insertStatements(
      'invoices',
      ['reference', 'account_id', 'state', 'amount'],
      range(n.invoices).map((i) => [
        `INV-${i + 1}`,
        account(),
        pick(random, INVOICE_STATES),
        between(random, 1, 200) * 100,
      ])
    ),
    ...insertStatements(
      'payments',
      ['reference', 'invoice_id', 'amount'],
      range(n.payments).map((i) => [
        `PAY-${i + 1}`,
        between(random, 1, n.invoices),
        between(random, 1, 200) * 100,
      ])
    ),
    ...insertStatements(
      'campaigns',
      ['name', 'budget'],
      range(n.campaigns).map((i) => [nameOf(random, i), between(random, 1, 50) * 1000])
    ),
    ...insertStatements(
      'tickets',
      ['subject', 'account_id', 'state'],
      range(n.tickets).map((i) => [nameOf(random, i), account(), pick(random, TICKET_STATES)])
    ),
    ...insertStatements(
      'notes',
      ['body', 'account_id'],
      range(n.notes).map((i) => [`Note ${nameOf(random, i)}`, account()])
    ),
    ...crmOrdersSeed(),
  ]
}
