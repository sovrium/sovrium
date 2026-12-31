/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `portal-islands`: a staff portal whose every page carries about
 * fifteen islands.
 *
 * Each page holds the shared sidebar (with section-only entries, which appear
 * only inside their section), six KPIs, three lists (two of them inside
 * containers), a grid over a 300-row table, and two buttons opening dialog
 * forms. The navigation and write scenarios of the performance check run on
 * this shape.
 *
 * Only business options appear. The sidebar leaves every navigation option
 * unset and no component carries a refresh option, so the measurement is of
 * the engine's defaults.
 */

import { between, dayOf2026, insertStatements, nameOf, pick, range, seededRandom } from './seed'

const ACCESS = {
  read: 'authenticated' as const,
  create: 'authenticated' as const,
  update: 'authenticated' as const,
  delete: 'authenticated' as const,
}

/** The grid's table holds this many rows. */
export const PORTAL_GRID_ROWS = 300

export const PORTAL_ROW_COUNTS = {
  clients: 60,
  projects: 120,
  tasks: PORTAL_GRID_ROWS,
  timesheets: 400,
  invoices: 150,
  messages: 200,
} as const

const STATUSES = ['todo', 'doing', 'done'] as const

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })
const decimal = (id: number, name: string) => ({ id, name, type: 'decimal' as const })
const integer = (id: number, name: string) => ({ id, name, type: 'integer' as const })

const TABLES = [
  { id: 1, name: 'clients', fields: [text(1, 'name'), text(2, 'city')] },
  {
    id: 2,
    name: 'projects',
    fields: [text(1, 'name'), integer(2, 'client_id'), decimal(3, 'budget')],
  },
  {
    id: 3,
    name: 'tasks',
    fields: [
      text(1, 'title'),
      integer(2, 'project_id'),
      { id: 3, name: 'status', type: 'single-select' as const, options: [...STATUSES] },
      decimal(4, 'hours'),
    ],
  },
  {
    id: 4,
    name: 'timesheets',
    fields: [
      text(1, 'person'),
      integer(2, 'project_id'),
      decimal(3, 'hours'),
      { id: 4, name: 'day', type: 'date' as const },
    ],
  },
  {
    id: 5,
    name: 'invoices',
    fields: [text(1, 'reference'), integer(2, 'client_id'), decimal(3, 'amount')],
  },
  { id: 6, name: 'messages', fields: [text(1, 'subject'), text(2, 'sender')] },
].map((table) => ({ ...table, permissions: ACCESS }))

/** The section the section-only sidebar entries belong to. */
export const PORTAL_SECTION = '/projects'

/** The portal's pages, in sidebar order: path, title and the table its grid shows. */
export const PORTAL_PAGES = [
  { id: 'home', path: '/', title: 'Home' },
  { id: 'projects', path: '/projects', title: 'Projects' },
  { id: 'project-board', path: '/projects/board', title: 'Project board' },
  { id: 'clients', path: '/clients', title: 'Clients' },
  { id: 'billing', path: '/billing', title: 'Billing' },
] as const

export const portalSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Workspace',
      items: [
        { label: 'Home', href: '/' },
        { label: 'Projects', href: '/projects' },
        // Section-only: drawn only while the reader is inside /projects.
        { label: 'Project board', href: '/projects/board', showWhen: { section: PORTAL_SECTION } },
        { label: 'Clients', href: '/clients' },
        { label: 'Billing', href: '/billing' },
      ],
    },
  ],
}

const kpi = (label: string, table: string, aggregate: Record<string, string>) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table },
  kpiAggregate: aggregate,
  kpiFormat: { type: 'number' as const },
})

const list = (testId: string, table: string, title: string) => ({
  type: 'list' as const,
  props: { 'data-testid': testId },
  dataSource: { table },
  listDisplay: { itemTemplate: { title } },
})

/** The grid every page carries: the 300 tasks. */
export const PORTAL_GRID_TEST_ID = 'tasks-grid'

/** The list the write scenarios watch for a new task. */
export const PORTAL_TASK_LIST_TEST_ID = 'task-list'

/** The KPI counting tasks, which a created task should move. */
export const PORTAL_TASK_KPI_LABEL = 'Tasks'

/** The dialog form creating a task. */
export const PORTAL_TASK_FORM = 'new-task'
export const PORTAL_TASK_DIALOG = 'new-task-dialog'
export const PORTAL_TASK_DIALOG_BUTTON = 'open-new-task'

/** The button whose scripted action creates a message. */
export const PORTAL_FETCH_BUTTON = 'log-message'

/** The KPI counting messages, which that action should move. */
export const PORTAL_MESSAGE_KPI_LABEL = 'Messages'

const pageComponents = (title: string) => [
  portalSidebar,
  { type: 'text' as const, element: 'h1' as const, content: title },
  kpi('Clients', 'clients', { function: 'count' }),
  kpi('Projects', 'projects', { function: 'count' }),
  kpi(PORTAL_TASK_KPI_LABEL, 'tasks', { function: 'count' }),
  kpi('Hours logged', 'timesheets', { function: 'sum', field: 'hours' }),
  kpi('Invoiced', 'invoices', { function: 'sum', field: 'amount' }),
  kpi(PORTAL_MESSAGE_KPI_LABEL, 'messages', { function: 'count' }),
  list(PORTAL_TASK_LIST_TEST_ID, 'tasks', '$record.title'),
  {
    type: 'container' as const,
    props: { 'data-testid': 'recent-projects' },
    children: [list('project-list', 'projects', '$record.name')],
  },
  {
    type: 'container' as const,
    props: { 'data-testid': 'inbox' },
    children: [list('message-list', 'messages', '$record.subject')],
  },
  {
    type: 'table' as const,
    props: { 'data-testid': PORTAL_GRID_TEST_ID },
    dataSource: { table: 'tasks' },
    columns: [
      { field: 'title', label: 'Task' },
      { field: 'status', label: 'Status' },
      { field: 'hours', label: 'Hours' },
    ],
  },
  {
    type: 'button' as const,
    props: {
      id: PORTAL_TASK_DIALOG_BUTTON,
      label: 'New task',
      interactions: { click: { modal: PORTAL_TASK_DIALOG } },
    },
  },
  {
    type: 'dialog' as const,
    props: { id: PORTAL_TASK_DIALOG, title: 'New task', description: 'Add a task.' },
    formRef: PORTAL_TASK_FORM,
  },
  {
    // A write made by a scripted action rather than a form.
    type: 'button' as const,
    content: 'Log a message',
    props: { id: PORTAL_FETCH_BUTTON },
    action: {
      type: 'fetch' as const,
      url: '/api/tables/messages/records',
      method: 'POST' as const,
      body: { subject: 'Logged from the page', sender: 'Ada' },
      onSuccess: { type: 'toast' as const, variant: 'default' as const, message: 'Logged.' },
    },
  },
  {
    type: 'button' as const,
    props: {
      id: 'open-new-message',
      label: 'New message',
      interactions: { click: { modal: 'new-message-dialog' } },
    },
  },
  {
    type: 'dialog' as const,
    props: { id: 'new-message-dialog', title: 'New message', description: 'Write a message.' },
    formRef: 'new-message',
  },
]

/**
 * The task desk: the page the grid write and filter scenarios run on. Not in the
 * sidebar and not in {@link PORTAL_PAGES}, so it changes nothing of what the five
 * measured pages and their sidebar draw.
 */
export const PORTAL_DESK = { path: '/tasks-desk', title: 'Task desk' } as const
export const PORTAL_DESK_GRID_TEST_ID = 'desk-grid'
export const PORTAL_DESK_FILTER_TEST_ID = 'desk-filter'

const deskComponents = [
  { type: 'text' as const, element: 'h1' as const, content: PORTAL_DESK.title },
  // A derived figure over the grid's table: re-read after every write of it.
  kpi(PORTAL_TASK_KPI_LABEL, 'tasks', { function: 'count' }),
  {
    type: 'filter-bar' as const,
    props: { 'data-testid': PORTAL_DESK_FILTER_TEST_ID },
    publishes: { bindTo: 'desk-tasks' },
    fieldsFrom: { table: 'tasks' },
  },
  {
    type: 'table' as const,
    props: { 'data-testid': PORTAL_DESK_GRID_TEST_ID },
    dataSource: {
      table: 'tasks',
      bindTo: 'desk-tasks',
      sharedFilter: {},
      sort: [{ field: 'title', direction: 'asc' as const }],
    },
    columns: [
      { field: 'title', label: 'Task', editable: true },
      { field: 'status', label: 'Status' },
      { field: 'hours', label: 'Hours' },
      {
        type: 'actions' as const,
        actions: [
          {
            label: 'Delete',
            variant: 'destructive' as const,
            action: { type: 'crud' as const, operation: 'delete' as const, table: 'tasks' },
          },
        ],
      },
    ],
  },
]

export const portalIslandsApp = {
  name: 'perf-portal-islands',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: TABLES,
  forms: [
    {
      id: 1,
      name: PORTAL_TASK_FORM,
      title: 'New task',
      submitTo: { table: 'tasks' },
      display: { submitLabel: 'Save task' },
      fields: [{ kind: 'table-field' as const, column: 'title', required: true }],
      onSuccess: { type: 'toast' as const, message: 'Task saved.' },
    },
    {
      id: 2,
      name: 'new-message',
      title: 'New message',
      submitTo: { table: 'messages' },
      display: { submitLabel: 'Send' },
      fields: [{ kind: 'table-field' as const, column: 'subject', required: true }],
      onSuccess: { type: 'toast' as const, message: 'Message sent.' },
    },
  ],
  pages: [
    ...PORTAL_PAGES.map((page) => ({
      id: page.id,
      name: page.id,
      path: page.path,
      meta: { lang: 'en-US', title: page.title, description: `${page.title} page` },
      components: pageComponents(page.title),
    })),
    {
      id: 'tasks-desk',
      name: 'tasks-desk',
      path: PORTAL_DESK.path,
      meta: { lang: 'en-US', title: PORTAL_DESK.title, description: 'The task desk' },
      components: deskComponents,
    },
  ],
}

/** The SQL seeding the shape, from one fixed seed. */
export const portalIslandsSeed = (): readonly string[] => {
  const random = seededRandom(20_261_125)
  const n = PORTAL_ROW_COUNTS
  return [
    ...insertStatements(
      'clients',
      ['name', 'city'],
      range(n.clients).map((i) => [
        nameOf(random, i),
        pick(random, ['North', 'South', 'East', 'West']),
      ])
    ),
    ...insertStatements(
      'projects',
      ['name', 'client_id', 'budget'],
      range(n.projects).map((i) => [
        nameOf(random, i),
        between(random, 1, n.clients),
        between(random, 5, 90) * 1000,
      ])
    ),
    ...insertStatements(
      'tasks',
      ['title', 'project_id', 'status', 'hours'],
      range(n.tasks).map((i) => [
        `Task ${nameOf(random, i)}`,
        between(random, 1, n.projects),
        pick(random, STATUSES),
        between(random, 1, 40),
      ])
    ),
    ...insertStatements(
      'timesheets',
      ['person', 'project_id', 'hours', 'day'],
      range(n.timesheets).map((i) => [
        nameOf(random, i),
        between(random, 1, n.projects),
        between(random, 1, 8),
        dayOf2026(random),
      ])
    ),
    ...insertStatements(
      'invoices',
      ['reference', 'client_id', 'amount'],
      range(n.invoices).map((i) => [
        `INV-${i + 1}`,
        between(random, 1, n.clients),
        between(random, 1, 90) * 100,
      ])
    ),
    ...insertStatements(
      'messages',
      ['subject', 'sender'],
      range(n.messages).map((i) => [
        `Message ${nameOf(random, i)}`,
        pick(random, ['Ada', 'Ben', 'Cleo', 'Dev']),
      ])
    ),
  ]
}
