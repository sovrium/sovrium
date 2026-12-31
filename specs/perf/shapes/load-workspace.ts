/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `load-*` shapes: one synthetic workspace, built at several sizes, that
 * reproduces the heaviest structures found in large business apps built with
 * Sovrium (a 150-field project table, relation chains four hops deep with
 * lookups and rollups across them, dashboards of many figures, record pages
 * with several related lists, field rules and per-user row rules).
 *
 * Nothing here is copied from any real app: every name is generic and every
 * row comes from the fixed-seed generator in `seed.ts`.
 *
 * The chain, from leaf to root:
 *
 *   request_lines -> requests -> projects -> companies -> regions
 *
 * Each hop carries a many-to-one link, lookups read back up the chain (a
 * line's region name is read through four links), and rollups and counts read
 * down it (a company's total of line amounts sums a rollup of a rollup).
 *
 * Only business options appear. No loading, refresh, cache or navigation key
 * is set, so a load shape measures the engine's defaults.
 */

import { between, dayOf2026, insertStatements, nameOf, pick, range, seededRandom } from './seed'

/** The sizes a load shape runs at when it names none of its own. */
export const DEFAULT_LOAD_SCALES: readonly number[] = [1000, 10_000]

/**
 * The sizes a load shape runs at: `SOVRIUM_PERF_LOAD_SCALES` when set (`1000,10000`),
 * else the shape's own (`load-wide-table` adds 100,000), else {@link DEFAULT_LOAD_SCALES}.
 */
export const loadScales = (
  defaults: readonly number[] = DEFAULT_LOAD_SCALES,
  raw: string | undefined = process.env['SOVRIUM_PERF_LOAD_SCALES']
): readonly number[] => {
  const scales = (raw ?? '')
    .trim()
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0)
  return scales.length > 0 ? scales : defaults
}

/** How many rows each table holds at scale `n` (n = projects = requests = lines). */
export const rowCounts = (n: number) => ({
  regions: 20,
  companies: Math.max(10, Math.round(n / 20)),
  projects: n,
  requests: n,
  request_lines: n,
  time_entries: n,
})

export const PROJECT_STATUSES = ['draft', 'active', 'paused', 'done'] as const
export const REQUEST_STATUSES = ['todo', 'doing', 'review', 'done'] as const
const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
const KINDS = ['build', 'fix', 'audit', 'support'] as const

/** The email of the member the row rules let read a share of the projects. */
export const MEMBER_EMAIL = 'member.load@example.com'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })
const longText = (id: number, name: string, fullTextSearch = false) => ({
  id,
  name,
  type: 'long-text' as const,
  ...(fullTextSearch ? { fullTextSearch: true } : {}),
})
const decimal = (id: number, name: string) => ({ id, name, type: 'decimal' as const })
const integer = (id: number, name: string) => ({ id, name, type: 'integer' as const })
const date = (id: number, name: string) => ({ id, name, type: 'date' as const })
const checkbox = (id: number, name: string) => ({ id, name, type: 'checkbox' as const })
const email = (id: number, name: string) => ({ id, name, type: 'email' as const })
const select = (id: number, name: string, options: readonly string[]) => ({
  id,
  name,
  type: 'single-select' as const,
  options: [...options],
})
const manyToOne = (id: number, name: string, relatedTable: string) => ({
  id,
  name,
  type: 'relationship' as const,
  relatedTable,
  relationType: 'many-to-one' as const,
})
const oneToMany = (id: number, name: string, relatedTable: string, reciprocalField: string) => ({
  id,
  name,
  type: 'relationship' as const,
  relatedTable,
  relationType: 'one-to-many' as const,
  reciprocalField,
})
const lookup = (id: number, name: string, relationshipField: string, relatedField: string) => ({
  id,
  name,
  type: 'lookup' as const,
  relationshipField,
  relatedField,
})
const rollup = (
  id: number,
  name: string,
  [relationshipField, relatedField]: readonly [string, string],
  aggregation: 'sum' | 'max' | 'avg'
) => ({ id, name, type: 'rollup' as const, relationshipField, relatedField, aggregation })
const count = (
  id: number,
  name: string,
  relationshipField: string,
  filters?: { field: string; operator: 'equals'; value: string }
) => ({ id, name, type: 'count' as const, relationshipField, ...(filters ? { filters } : {}) })
const formula = (
  id: number,
  name: string,
  expression: string,
  resultType: 'string' | 'number' | 'decimal' | 'boolean'
) => ({ id, name, type: 'formula' as const, formula: expression, resultType })

/** The plain (stored) columns of `projects`, beyond its links: the width of a large project table. */
const PROJECT_EXTRA_TEXT = range(10).map((i) => `note_${i + 1}`)
const PROJECT_EXTRA_INT = range(6).map((i) => `metric_${i + 1}`)
const PROJECT_EXTRA_BOOL = range(4).map((i) => `flag_${i + 1}`)
const PROJECT_EXTRA_DATE = range(4).map((i) => `milestone_${i + 1}`)

/** The fields of `projects`: 59 in all, 9 of them computed through links, 6 formulas. */
const projectFields = () => {
  let id = 0
  const next = () => ++id
  return [
    text(next(), 'name'),
    manyToOne(next(), 'company', 'companies'),
    select(next(), 'status', PROJECT_STATUSES),
    select(next(), 'priority', PRIORITIES),
    select(next(), 'kind', KINDS),
    decimal(next(), 'budget'),
    decimal(next(), 'spent'),
    date(next(), 'start_date'),
    date(next(), 'due_date'),
    email(next(), 'owner_email'),
    text(next(), 'code'),
    longText(next(), 'description', true),
    ...PROJECT_EXTRA_TEXT.map((name) => text(next(), name)),
    ...PROJECT_EXTRA_INT.map((name) => integer(next(), name)),
    ...PROJECT_EXTRA_BOOL.map((name) => checkbox(next(), name)),
    ...PROJECT_EXTRA_DATE.map((name) => date(next(), name)),
    // Read up the chain: one hop, then two.
    lookup(next(), 'company_name', 'company', 'name'),
    lookup(next(), 'company_region_name', 'company', 'region_name'),
    lookup(next(), 'company_tier', 'company', 'tier'),
    // Read down the chain: counts, rollups, and a rollup of a rollup.
    // Read down to the time entries: counts and rollups. (A rollup of a rollup is
    // refused, and so is a child looking up a parent lookup while the parent
    // aggregates that child, so the aggregates sit on their own link.)
    oneToMany(next(), 'entries', 'time_entries', 'project'),
    count(next(), 'entry_count', 'entries'),
    count(next(), 'billable_count', 'entries', {
      field: 'billable',
      operator: 'equals',
      value: 'yes',
    }),
    rollup(next(), 'total_hours', ['entries', 'hours'], 'sum'),
    rollup(next(), 'max_hours', ['entries', 'hours'], 'max'),
    rollup(next(), 'total_cost', ['entries', 'cost'], 'sum'),
    // Row-local and cross-link formulas.
    formula(next(), 'margin', 'budget - spent', 'decimal'),
    formula(
      next(),
      'burn_percent',
      'CASE WHEN budget > 0 THEN spent * 100 / budget ELSE 0 END',
      'decimal'
    ),
    formula(
      next(),
      'label',
      "CASE WHEN company_name IS NULL THEN name ELSE company_name || ' · ' || name END",
      'string'
    ),
    formula(
      next(),
      'budget_band',
      "CASE WHEN budget >= 40000 THEN 'large' WHEN budget >= 10000 THEN 'medium' ELSE 'small' END",
      'string'
    ),
    formula(next(), 'hours_left', 'budget / 100 - total_hours', 'decimal'),
    formula(
      next(),
      'status_label',
      "CASE status WHEN 'draft' THEN 'Draft' WHEN 'active' THEN 'Active' WHEN 'paused' THEN 'Paused' ELSE 'Done' END",
      'string'
    ),
  ]
}

/** The columns a seeded project row fills, in insert order (links stored as ids). */
const PROJECT_COLUMNS = [
  'name',
  'company',
  'status',
  'priority',
  'kind',
  'budget',
  'spent',
  'start_date',
  'due_date',
  'owner_email',
  'code',
  'description',
  ...PROJECT_EXTRA_TEXT,
  ...PROJECT_EXTRA_INT,
  ...PROJECT_EXTRA_BOOL,
  ...PROJECT_EXTRA_DATE,
] as const

/** The options the `load-permissions` shape varies. */
export interface WorkspaceOptions {
  /** Field rules on projects (eight fields an admin alone reads) and a per-user row rule. */
  readonly permissions?: boolean
  /** A record automation on requests that writes back to its project, and to a log table. */
  readonly writeAutomations?: boolean
  /**
   * The field types real apps carry on their main tables and the synthetic
   * table lacks: a person (`user`), a file (`single-attachment`) and a
   * `button`. Used to see whether the read cache still keeps the table.
   *
   * `shapes.test.ts` validates every shape config, so a key that leaves the schema
   * fails a unit test rather than a boot of the rig.
   */
  readonly realFields?: boolean
}

/** The extra fields `realFields` adds to projects. */
const realProjectFields = (from: number) => [
  { id: from, name: 'manager', type: 'user' as const },
  { id: from + 1, name: 'brief', type: 'single-attachment' as const },
  {
    id: from + 2,
    name: 'open_tracker',
    type: 'button' as const,
    label: 'Open tracker',
    action: 'url' as const,
    url: 'https://tracker.example.com/projects',
  },
]

const projectPermissions = (options: WorkspaceOptions) =>
  options.permissions
    ? {
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
          fields: [
            { field: 'budget', read: ['admin'] as const },
            { field: 'spent', read: ['admin'] as const },
            { field: 'margin', read: ['admin'] as const },
            { field: 'burn_percent', read: ['admin'] as const },
            { field: 'note_1', read: ['admin'] as const },
            { field: 'note_2', read: ['admin'] as const },
            { field: 'metric_1', read: ['admin'] as const },
            { field: 'metric_2', read: ['admin'] as const },
          ],
        },
        rowLevelPermissions: {
          read: {
            when: { field: 'owner_email', operator: 'eq' as const, value: '$currentUser.email' },
          },
        },
      }
    : { permissions: OPEN }

const OPEN = {
  read: 'authenticated' as const,
  create: 'authenticated' as const,
  update: 'authenticated' as const,
  delete: 'authenticated' as const,
}

const tables = (options: WorkspaceOptions) => [
  { id: 1, name: 'regions', fields: [text(1, 'name')], permissions: OPEN },
  {
    id: 2,
    name: 'companies',
    fields: [
      text(1, 'name'),
      manyToOne(2, 'region', 'regions'),
      select(3, 'tier', ['bronze', 'silver', 'gold']),
      lookup(4, 'region_name', 'region', 'name'),
    ],
    permissions: OPEN,
  },
  // No lookup here: a lookup into `projects` while `projects` rolls this table up is
  // accepted by `validate` and stops a PostgreSQL boot.
  {
    id: 7,
    name: 'time_entries',
    fields: [
      manyToOne(1, 'project', 'projects'),
      decimal(2, 'hours'),
      decimal(3, 'cost'),
      select(4, 'billable', ['yes', 'no']),
      date(5, 'worked_on'),
    ],
    permissions: OPEN,
  },
  {
    id: 3,
    name: 'projects',
    fields: options.realFields
      ? [...projectFields(), ...realProjectFields(projectFields().length + 1)]
      : projectFields(),
    views: [
      {
        id: 'late_by_due',
        name: 'Late, by due date',
        filters: { and: [{ field: 'status', operator: 'notEquals' as const, value: 'done' }] },
        sorts: [{ field: 'due_date', direction: 'asc' as const }],
      },
      {
        id: 'by_status',
        name: 'By status',
        sorts: [{ field: 'budget', direction: 'desc' as const }],
        groupBy: { field: 'status' },
      },
    ],
    ...projectPermissions(options),
  },
  {
    id: 4,
    name: 'requests',
    fields: [
      text(1, 'title'),
      manyToOne(2, 'project', 'projects'),
      select(3, 'status', REQUEST_STATUSES),
      date(4, 'due_date'),
      decimal(5, 'hours'),
      longText(6, 'details'),
      lookup(7, 'project_name', 'project', 'name'),
      lookup(8, 'company_name', 'project', 'company_name'),
      lookup(9, 'region_name', 'project', 'company_region_name'),
      formula(13, 'hours_band', "CASE WHEN hours >= 20 THEN 'long' ELSE 'short' END", 'string'),
      date(14, 'touched_on'),
    ],
    permissions: OPEN,
  },
  {
    id: 5,
    name: 'request_lines',
    fields: [
      text(1, 'label'),
      manyToOne(2, 'request', 'requests'),
      manyToOne(3, 'project', 'projects'),
      decimal(4, 'amount'),
      lookup(5, 'request_title', 'request', 'title'),
      lookup(6, 'project_name', 'request', 'project_name'),
      lookup(7, 'company_name', 'request', 'company_name'),
      lookup(8, 'region_name', 'request', 'region_name'),
    ],
    permissions: OPEN,
  },
  ...(options.writeAutomations
    ? [
        {
          id: 6,
          name: 'change_log',
          fields: [text(1, 'what'), integer(2, 'request_id')],
          permissions: OPEN,
        },
      ]
    : []),
]

const meta = (title: string) => ({ lang: 'en-US', title, description: `${title} page` })
const h1 = (content: string) => ({ type: 'text' as const, element: 'h1' as const, content })

/** The pages a sidebar joins, for the navigation and revisit scenarios. */
export const NAV_PAGES = [
  { id: 'dashboard', path: '/dashboard', title: 'Dashboard' },
  { id: 'projects', path: '/projects', title: 'Projects' },
  { id: 'board', path: '/board', title: 'Board' },
  { id: 'agenda', path: '/agenda', title: 'Agenda' },
] as const

const sidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Work',
      items: NAV_PAGES.map((page) => ({ label: page.title, href: page.path })),
    },
  ],
}

const kpi = (
  label: string,
  table: string,
  aggregate: { function: 'count' | 'sum' | 'avg' | 'max'; field?: string },
  filter?: readonly { field: string; operator: 'eq'; value: string }[]
) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table, ...(filter ? { filter: [...filter] } : {}) },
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

/** The wide grid: 14 columns, of which 9 read through links or formulas. */
const PROJECT_GRID_COLUMNS = [
  { field: 'name', label: 'Project' },
  { field: 'company_name', label: 'Company' },
  { field: 'company_region_name', label: 'Region' },
  { field: 'status', label: 'Status' },
  { field: 'priority', label: 'Priority' },
  { field: 'budget', label: 'Budget' },
  { field: 'spent', label: 'Spent' },
  { field: 'margin', label: 'Margin' },
  { field: 'burn_percent', label: 'Burn %' },
  { field: 'entry_count', label: 'Entries' },
  { field: 'billable_count', label: 'Billable' },
  { field: 'total_hours', label: 'Hours' },
  { field: 'total_cost', label: 'Cost' },
  { field: 'due_date', label: 'Due' },
]

/** The fields the projects grid shows, in its order: what a person sorts it on (`load-people`). */
export const PROJECT_GRID_FIELDS: readonly string[] = PROJECT_GRID_COLUMNS.map(({ field }) => field)

const pages = () => [
  {
    id: 'about',
    name: 'about',
    path: '/about',
    meta: meta('About'),
    components: [
      h1('About'),
      { type: 'text' as const, element: 'p' as const, content: 'A page that reads no data.' },
    ],
  },
  {
    id: 'dashboard',
    name: 'dashboard',
    path: '/dashboard',
    meta: meta('Dashboard'),
    components: [
      sidebar,
      h1('Dashboard'),
      kpi('Projects', 'projects', { function: 'count' }),
      kpi('Active projects', 'projects', { function: 'count' }, [
        { field: 'status', operator: 'eq', value: 'active' },
      ]),
      kpi('Budget', 'projects', { function: 'sum', field: 'budget' }),
      kpi('Average budget', 'projects', { function: 'avg', field: 'budget' }),
      kpi('Requests', 'requests', { function: 'count' }),
      kpi('Hours logged', 'requests', { function: 'sum', field: 'hours' }),
      kpi('Line amount', 'request_lines', { function: 'sum', field: 'amount' }),
      kpi('Companies', 'companies', { function: 'count' }),
      chart('projects-by-status', 'projects', 'status'),
      chart('projects-by-priority', 'projects', 'priority'),
      chart('requests-by-status', 'requests', 'status'),
      chart('companies-by-tier', 'companies', 'tier'),
      {
        type: 'table' as const,
        props: { 'data-testid': 'dash-projects', id: 'dash-projects' },
        dataSource: { table: 'projects' },
        columns: PROJECT_GRID_COLUMNS.slice(0, 8),
      },
      {
        type: 'table' as const,
        props: { 'data-testid': 'dash-requests', id: 'dash-requests' },
        dataSource: { table: 'requests' },
        columns: [
          { field: 'title', label: 'Request' },
          { field: 'project_name', label: 'Project' },
          { field: 'company_name', label: 'Company' },
          { field: 'status', label: 'Status' },
          { field: 'region_name', label: 'Region' },
        ],
      },
      {
        type: 'table' as const,
        props: { 'data-testid': 'dash-lines', id: 'dash-lines' },
        dataSource: { table: 'request_lines' },
        columns: [
          { field: 'label', label: 'Line' },
          { field: 'request_title', label: 'Request' },
          { field: 'region_name', label: 'Region' },
          { field: 'amount', label: 'Amount' },
        ],
      },
      {
        type: 'list' as const,
        props: { 'data-testid': 'dash-companies' },
        dataSource: { table: 'companies' },
        listDisplay: { itemTemplate: { title: '$record.name' } },
      },
    ],
  },
  {
    id: 'projects',
    name: 'projects',
    path: '/projects',
    meta: meta('Projects'),
    components: [
      sidebar,
      h1('Projects'),
      {
        type: 'table' as const,
        props: { 'data-testid': 'projects-grid', id: 'projects-grid' },
        dataSource: { table: 'projects' },
        columns: PROJECT_GRID_COLUMNS,
        pagination: { pageSize: 50 },
      },
    ],
  },
  {
    id: 'projects-late',
    name: 'projects-late',
    path: '/projects-late',
    meta: meta('Late projects'),
    components: [
      h1('Late projects'),
      {
        type: 'table' as const,
        props: { 'data-testid': 'late-grid', id: 'late-grid' },
        dataSource: { table: 'projects', view: 'late_by_due' },
        columns: PROJECT_GRID_COLUMNS,
        pagination: { pageSize: 50 },
      },
    ],
  },
  {
    id: 'projects-grouped',
    name: 'projects-grouped',
    path: '/projects-grouped',
    meta: meta('Projects by status'),
    components: [
      h1('Projects by status'),
      {
        type: 'table' as const,
        props: { 'data-testid': 'grouped-grid', id: 'grouped-grid' },
        dataSource: { table: 'projects', view: 'by_status' },
        columns: PROJECT_GRID_COLUMNS,
        summary: [
          { field: 'name', function: 'count' as const, label: 'Projects' },
          { field: 'budget', function: 'sum' as const, label: 'Budget' },
        ],
        pagination: { pageSize: 50 },
      },
    ],
  },
  {
    id: 'board',
    name: 'board',
    path: '/board',
    meta: meta('Board'),
    components: [
      sidebar,
      h1('Board'),
      {
        type: 'kanban' as const,
        props: { id: 'requests-board' },
        dataSource: { table: 'requests' },
        kanbanGroupBy: { field: 'status' },
        card: {
          children: [
            { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
            { type: 'text' as const, element: 'p' as const, content: '$record.project_name' },
          ],
        },
      },
    ],
  },
  {
    id: 'agenda',
    name: 'agenda',
    path: '/agenda',
    meta: meta('Agenda'),
    components: [
      sidebar,
      h1('Agenda'),
      {
        type: 'event-calendar' as const,
        props: { id: 'requests-calendar' },
        dataSource: { table: 'requests' },
        dateField: 'due_date',
        labelField: 'title',
        defaultView: 'month' as const,
      },
    ],
  },
  {
    id: 'lines',
    name: 'lines',
    path: '/lines',
    meta: meta('Lines'),
    components: [
      h1('Lines'),
      {
        type: 'table' as const,
        props: { 'data-testid': 'lines-grid', id: 'lines-grid' },
        dataSource: { table: 'request_lines' },
        columns: [
          { field: 'label', label: 'Line' },
          { field: 'request_title', label: 'Request' },
          { field: 'project_name', label: 'Project' },
          { field: 'company_name', label: 'Company' },
          { field: 'region_name', label: 'Region' },
          { field: 'amount', label: 'Amount' },
        ],
        pagination: { pageSize: 100, style: 'infinite' as const },
      },
    ],
  },
  {
    id: 'project',
    name: 'project',
    path: '/projects/:id',
    dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
    meta: meta('Project'),
    components: [
      h1('Project'),
      ...[
        'name',
        'company_name',
        'company_region_name',
        'status',
        'priority',
        'budget',
        'spent',
        'margin',
        'burn_percent',
        'entry_count',
        'billable_count',
        'total_hours',
        'total_cost',
        'label',
        'due_date',
      ].map((field) => ({ type: 'record-field' as const, props: { field } })),
      kpi('Requests of this project', 'requests', { function: 'count' }, [
        { field: 'project', operator: 'eq', value: '$param.id' },
      ]),
      kpi('Hours of this project', 'requests', { function: 'sum', field: 'hours' }, [
        { field: 'project', operator: 'eq', value: '$param.id' },
      ]),
      {
        type: 'list' as const,
        props: { 'data-testid': 'project-requests' },
        dataSource: {
          table: 'requests',
          filter: [{ field: 'project', operator: 'eq' as const, value: '$param.id' }],
        },
        listDisplay: { itemTemplate: { title: '$record.title' } },
      },
      {
        type: 'table' as const,
        props: { 'data-testid': 'project-lines', id: 'project-lines' },
        dataSource: {
          table: 'request_lines',
          filter: [{ field: 'project', operator: 'eq' as const, value: '$param.id' }],
        },
        columns: [
          { field: 'label', label: 'Line' },
          { field: 'request_title', label: 'Request' },
          { field: 'amount', label: 'Amount' },
        ],
      },
      {
        type: 'table' as const,
        props: { 'data-testid': 'project-open-requests', id: 'project-open-requests' },
        dataSource: {
          table: 'requests',
          filter: [
            { field: 'project', operator: 'eq' as const, value: '$param.id' },
            { field: 'status', operator: 'neq' as const, value: 'done' },
          ],
        },
        columns: [
          { field: 'title', label: 'Request' },
          { field: 'status', label: 'Status' },
          { field: 'hours', label: 'Hours' },
          { field: 'region_name', label: 'Region' },
        ],
      },
      chart('project-requests-by-status', 'requests', 'status'),
    ],
  },
]

const writeAutomations = () => [
  {
    name: 'request-touches-project',
    trigger: {
      type: 'record' as const,
      table: 'requests',
      events: ['create' as const, 'update' as const],
    },
    actions: [
      {
        name: 'log',
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'change_log',
          data: { what: 'request changed', request_id: '{{trigger.record.id}}' },
        },
      },
    ],
  },
]

/** The workspace app. `options` add the permission rules or the write automations. */
export const workspaceApp = (options: WorkspaceOptions = {}) => ({
  name: 'perf-load-workspace',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: tables(options),
  ...(options.writeAutomations ? { automations: writeAutomations() } : {}),
  pages: pages(),
})

/**
 * The physical table a row is inserted into: a table with a lookup, a rollup
 * or a count is served through a view over `<name>_base`, and seeding the base
 * directly skips the view's per-row trigger.
 */
const physical = (name: string): string =>
  name === 'regions' || name === 'time_entries' ? name : `${name}_base`

/** The SQL seeding the workspace at scale `n`, from one fixed seed. */
export const workspaceSeed = (n: number): readonly string[] => {
  const random = seededRandom(20_261_203)
  const c = rowCounts(n)
  const projectRow = (i: number): readonly (string | number | boolean)[] => {
    const budget = between(random, 1, 100) * 500
    return [
      nameOf(random, i),
      between(random, 1, c.companies),
      pick(random, PROJECT_STATUSES),
      pick(random, PRIORITIES),
      pick(random, KINDS),
      budget,
      Math.round(budget * random()),
      dayOf2026(random),
      dayOf2026(random),
      // One project in ten belongs to the member the row rule lets read.
      i % 10 === 0 ? MEMBER_EMAIL : `owner${between(random, 1, 50)}@example.com`,
      `P-${i + 1}`,
      `Scope of ${nameOf(random, i)}: deliver the ${pick(random, KINDS)} work for the team.`,
      ...PROJECT_EXTRA_TEXT.map(() => nameOf(random, i)),
      ...PROJECT_EXTRA_INT.map(() => between(random, 0, 1000)),
      // Quoted: PostgreSQL casts '1' to a boolean and SQLite stores it as 1.
      ...PROJECT_EXTRA_BOOL.map(() => (random() < 0.5 ? '1' : '0')),
      ...PROJECT_EXTRA_DATE.map(() => dayOf2026(random)),
    ]
  }
  return [
    ...insertStatements(
      physical('regions'),
      ['name'],
      range(c.regions).map((i) => [nameOf(random, i)])
    ),
    ...insertStatements(
      physical('companies'),
      ['name', 'region', 'tier'],
      range(c.companies).map((i) => [
        nameOf(random, i),
        between(random, 1, c.regions),
        pick(random, ['bronze', 'silver', 'gold']),
      ])
    ),
    ...insertStatements(physical('projects'), PROJECT_COLUMNS, range(c.projects).map(projectRow)),
    ...insertStatements(
      physical('requests'),
      ['title', 'project', 'status', 'due_date', 'hours', 'details', 'touched_on'],
      range(c.requests).map((i) => [
        nameOf(random, i),
        between(random, 1, c.projects),
        pick(random, REQUEST_STATUSES),
        dayOf2026(random),
        between(random, 1, 40),
        `Details of request ${i + 1}`,
        dayOf2026(random),
      ])
    ),
    ...insertStatements(
      physical('request_lines'),
      ['label', 'request', 'project', 'amount'],
      range(c.request_lines).map((i) => {
        const request = between(random, 1, c.requests)
        return [`Line ${i + 1}`, request, between(random, 1, c.projects), between(random, 1, 900)]
      })
    ),
    ...insertStatements(
      physical('time_entries'),
      ['project', 'hours', 'cost', 'billable', 'worked_on'],
      range(c.time_entries).map(() => {
        const hours = between(random, 1, 8)
        return [
          between(random, 1, c.projects),
          hours,
          hours * 90,
          random() < 0.7 ? 'yes' : 'no',
          dayOf2026(random),
        ]
      })
    ),
    ...insertStatements(
      physical('time_entries'),
      ['project', 'hours', 'cost', 'billable', 'worked_on'],
      range(c.time_entries).map(() => {
        const hours = between(random, 1, 8)
        return [
          between(random, 1, c.projects),
          hours,
          hours * 90,
          random() < 0.7 ? 'yes' : 'no',
          dayOf2026(random),
        ]
      })
    ),
  ]
}
