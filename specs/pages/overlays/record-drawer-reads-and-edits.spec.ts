/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for a record drawer that reads like the grid, edits like the form,
 * opens another drawer from its footer, carries its author's class, is named
 * in the address, and offers a relationship as a picker of named linked records
 * (US-PAGES-OVERLAYS-012, beside the record drawer story US-PAGES-OVERLAYS-009).
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  watchDismissal,
} from '@/specs/fixtures/in-flight'
import type { APIRequestContext, Browser, Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

// ============================================================================
// A drawer reads like the grid and edits like the form
//
// A receipt reads as its file, a footer action opens another drawer, an editable drawer offers the
// owner by name and the status among its options, the drawer wears its `props.className`, and
// `?record=` opens the FIRST drawer declared on a page holding two.
// ============================================================================

/** A read-only claim drawer: description, receipt, and optional footer actions. */
const claimDetail = (id: string, extra: Record<string, unknown> = {}) => ({
  type: 'sheet' as const,
  id,
  canEdit: false,
  props: { title: 'Claim', className: 'claim-drawer' },
  dataSource: { table: 'claims' },
  recordFields: [
    { name: 'description', type: 'single-line-text', label: 'Description' },
    { name: 'receipt', type: 'single-attachment', label: 'Receipt' },
  ],
  ...extra,
})

/** The editable decision drawer: status and owner. */
const claimDecision = (id: string) => ({
  type: 'sheet' as const,
  id,
  props: { title: 'Decision' },
  dataSource: { table: 'claims' },
  recordFields: [
    { name: 'status', type: 'single-select', label: 'Status' },
    { name: 'owner', type: 'user', label: 'Owner' },
  ],
})

const claimsGrid = (drawer: string) => ({
  type: 'table' as const,
  props: { 'data-testid': 'claims-grid' },
  dataSource: { table: 'claims' },
  columns: [
    { field: 'description', label: 'Description' },
    { field: 'status', label: 'Status' },
  ],
  onRowClick: { action: 'openSheet' as const, component: drawer },
})

const claimsPage = (path: string, components: readonly unknown[]) => ({
  id: path.slice(1),
  name: path.slice(1),
  path,
  meta: { lang: 'en-US', title: 'Claims', description: 'Expense claims' },
  components,
})

const claimsApp = {
  name: 'record-drawer-claims-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'description', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['Pending', 'Approved', 'Rejected'] },
        { name: 'owner', type: 'user' },
        { name: 'receipt', type: 'single-attachment' },
      ],
    },
    {
      id: 2,
      name: 'teams',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ name: 'label', type: 'single-line-text' }],
    },
  ],
  pages: [
    // One drawer, opened by its address — the receipt and the class.
    claimsPage('/receipt', [claimDetail('claim-receipt')]),
    // One editable drawer, opened by its address — the controls.
    claimsPage('/decide', [claimDecision('claim-decide')]),
    // A detail drawer whose footer opens the decision drawer.
    claimsPage('/claims', [
      claimsGrid('claim-card'),
      claimDetail('claim-card', {
        actions: [{ label: 'Decide', action: { action: 'openSheet', component: 'claim-verdict' } }],
      }),
      claimDecision('claim-verdict'),
    ]),
    // Two drawers on two tables whose records share an id — the address.
    claimsPage('/review', [
      claimsGrid('claim-detail'),
      claimDetail('claim-detail'),
      {
        type: 'sheet',
        id: 'team-detail',
        canEdit: false,
        props: { title: 'Team' },
        dataSource: { table: 'teams' },
        recordFields: [{ name: 'label', type: 'single-line-text', label: 'Team' }],
      },
    ]),
    // Two drawers on the SAME table: the editable decision drawer is declared
    // first, the claim the row opens second — the expenses Review page's shape.
    claimsPage('/triage', [
      claimsGrid('claim-look'),
      claimDecision('claim-verdict'),
      claimDetail('claim-look'),
    ]),
    // One editable drawer on a text field, opened by its address — the load gate.
    claimsPage('/describe', [
      {
        type: 'sheet',
        id: 'claim-describe',
        props: { title: 'Description' },
        dataSource: { table: 'claims' },
        recordFields: [{ name: 'description', type: 'single-line-text', label: 'Description' }],
      },
    ]),
  ],
} as const

/** One claim owned by `ownerId`, with a receipt; one team, so id 1 exists on both tables. */
const CLAIM_ROWS = (ownerId: string): string[] => [
  `INSERT INTO claims (description, status, owner, receipt) VALUES ('Client dinner in Lyon', 'Pending', '${ownerId}', 'receipts/dinner-lyon.pdf')`,
  "INSERT INTO teams (label) VALUES ('Finance')",
]

/** Boot the claims app with Léa Morel's claim, signed in as her. */
async function bootClaims(
  startServerWithSchema: (app: typeof claimsApp) => Promise<unknown>,
  createAuthenticatedUser: (data: {
    email: string
    name: string
  }) => Promise<{ user: { id: string } }>,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<string> {
  await startServerWithSchema(claimsApp)
  const { user } = await createAuthenticatedUser({
    email: 'lea.morel@halden.example',
    name: 'Léa Morel',
  })
  await executeQuery(CLAIM_ROWS(user.id))
  return user.id
}

// ============================================================================
// A relationship in an editable drawer is a choice of linked records, named
//
// The grid cell and the edit form offer a many-to-one link as a search over the related table's
// `displayField`, saving the key; the drawer offers the same control, never the linked record's raw
// key in a text box.
// ============================================================================

/**
 * A consultancy's engagements, each linked to one client. Clients carry a
 * row-level read rule: a team client is readable by everyone signed in, a
 * private one only by the account that owns it.
 */
const engagementsApp = {
  name: 'record-drawer-engagements-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 2,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
        { id: 3, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or',
            conditions: [
              { field: 'visibility', operator: 'eq', value: 'team' },
              { field: 'owner_id', operator: 'eq', value: '$currentUser.id' },
            ],
          },
        },
      },
    },
    {
      id: 1,
      name: 'engagements',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated', update: 'authenticated' },
    },
  ],
  pages: [
    {
      id: 'engagements',
      name: 'engagements',
      path: '/engagements',
      meta: { lang: 'en-US', title: 'Engagements', description: 'Client engagements' },
      components: [
        {
          type: 'sheet',
          id: 'engagement-edit',
          props: { title: 'Engagement' },
          dataSource: { table: 'engagements' },
          recordFields: [
            { name: 'title', type: 'single-line-text', label: 'Title' },
            { name: 'client', type: 'relationship', label: 'Client' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Two team clients and one client Theo keeps private, and the brand-refresh
 * engagement linked to Brightwater Café.
 */
const ENGAGEMENT_ROWS = [
  "INSERT INTO clients (id, name, owner_id, visibility) VALUES (1, 'Brightwater Café', 'nobody', 'team'), (2, 'Maison Lefèvre', 'nobody', 'team'), (3, 'Northwind Holdings', 'theo', 'private')",
  "INSERT INTO engagements (id, title, client) VALUES (1, 'Brand refresh', 1)",
]

/**
 * APP-PAGES-RECORD-DRAWER-EDIT-017 / -018 — the editable drawer reads the
 * record's `_locks`. The engagements app with a `stage`, and a lock: a signed
 * engagement keeps its title and client. The drawer draws what the lock holds
 * as read-only with the rule's message, and a save the rule refuses after the
 * drawer opened shows that message rather than "Operation failed".
 */
const SIGNED_ENGAGEMENT_MESSAGE = 'A signed engagement keeps its title and client.'
const signedEngagementsApp = {
  ...engagementsApp,
  name: 'record-drawer-signed-engagements-app',
  tables: [
    engagementsApp.tables[0],
    {
      ...engagementsApp.tables[1],
      fields: [
        ...engagementsApp.tables[1].fields,
        { id: 3, name: 'stage', type: 'single-select', options: ['proposal', 'signed'] },
      ],
      rules: [
        {
          name: 'engagement-frozen-once-signed',
          kind: 'lock',
          when: { field: 'stage', operator: 'eq', value: 'signed' },
          fields: ['title', 'client'],
          message: SIGNED_ENGAGEMENT_MESSAGE,
        },
      ],
    },
  ],
} as const

/** The brand refresh still a proposal, and the annual report already signed. */
const SIGNED_ENGAGEMENT_ROWS = [
  "INSERT INTO clients (id, name, owner_id, visibility) VALUES (1, 'Brightwater Café', 'nobody', 'team'), (2, 'Maison Lefèvre', 'nobody', 'team')",
  "INSERT INTO engagements (id, title, client, stage) VALUES (1, 'Brand refresh', 1, 'proposal'), (2, 'Annual report', 2, 'signed')",
]

/** Boot the engagements app with its rows, signed in as Maya, a member. */
async function bootEngagements(
  startServerWithSchema: (app: typeof engagementsApp) => Promise<unknown>,
  createAuthenticatedMember: (data: { email: string; name: string }) => Promise<unknown>,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<void> {
  await startServerWithSchema(engagementsApp)
  await executeQuery(ENGAGEMENT_ROWS)
  await createAuthenticatedMember({ email: 'maya@studio.example', name: 'Maya Duval' })
}

/** The engagement as the records API reads it back. */
async function storedEngagement(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/engagements/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** The key a link holds, whether the API returns it bare or as `{ id }`. */
const linkedKey = (value: unknown): string | undefined => {
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value === 'object' && 'id' in value) return String(value.id)
  return String(value)
}

/** Open the engagement drawer and pick a client by the name it displays. */
async function chooseClient(drawer: Locator, page: Page, name: string): Promise<void> {
  const picker = drawer.getByRole('combobox', { name: 'Client' })
  await picker.click()
  await picker.fill(name.split(' ')[0] ?? name)
  await page.getByRole('option', { name }).click()
}

// ============================================================================
// A read-only drawer reads each value as the grid does; an editable drawer
// draws each field with its own control, at the input component's size
//
// A task with a coloured status, an assignee, a due date, a checkbox, a project link, a brief,
// notes and hours. The grid draws a status badge in the option's colour, the assignee as an avatar
// and a name, the date through the cell formatter ("Oct 14, 2025") and the checkbox as a check, and
// the read-only drawer draws them the same way. The project link reads as its display label and the
// brief as a file link (APP-PAGES-RECORD-DRAWER-FILE-001).
// ============================================================================

/** The task's fields, in the order both drawers list them. */
const TASK_FIELDS = [
  { name: 'title', type: 'single-line-text', label: 'Title' },
  { name: 'status', type: 'single-select', label: 'Status' },
  { name: 'assignee', type: 'user', label: 'Assignee' },
  { name: 'due', type: 'date', label: 'Due' },
  { name: 'done', type: 'checkbox', label: 'Done' },
  { name: 'project', type: 'relationship', label: 'Project' },
  { name: 'brief', type: 'single-attachment', label: 'Brief' },
  { name: 'notes', type: 'long-text', label: 'Notes' },
  { name: 'hours', type: 'number', label: 'Hours' },
] as const

const taskPage = (path: string, component: Record<string, unknown>) => ({
  id: path.slice(1),
  name: path.slice(1),
  path,
  meta: { lang: 'en-US', title: 'Tasks', description: 'Launch tasks' },
  components: [component],
})

const tasksApp = {
  name: 'record-drawer-tasks-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 2,
      name: 'projects',
      permissions: { read: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 1,
      name: 'tasks',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'Blocked', color: '#DC2626' },
            { value: 'Active', color: '#16A34A' },
          ],
        },
        { name: 'assignee', type: 'user' },
        { name: 'due', type: 'date' },
        { name: 'done', type: 'checkbox' },
        {
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { name: 'brief', type: 'single-attachment' },
        { name: 'notes', type: 'long-text' },
        { name: 'hours', type: 'number' },
      ],
    },
  ],
  pages: [
    taskPage('/task', {
      type: 'sheet',
      id: 'task-look',
      canEdit: false,
      props: { title: 'Task' },
      dataSource: { table: 'tasks' },
      recordFields: TASK_FIELDS,
    }),
    taskPage('/task-edit', {
      type: 'sheet',
      id: 'task-edit',
      props: { title: 'Edit task' },
      dataSource: { table: 'tasks' },
      recordFields: TASK_FIELDS,
    }),
  ],
} as const

/**
 * Boot the tasks app with one blocked, done task assigned to Nora Lind, due on
 * 14 October 2025 — a past year, so the date reads the same under any
 * short-date rule — and open it in the drawer at `path`.
 */
async function openTask(
  path: '/task' | '/task-edit',
  fixtures: {
    readonly page: Page
    readonly startServerWithSchema: (app: typeof tasksApp) => Promise<unknown>
    readonly createAuthenticatedUser: (data: {
      email: string
      name: string
    }) => Promise<{ user: { id: string } }>
    readonly executeQuery: (sql: string | string[]) => Promise<unknown>
  }
): Promise<Locator> {
  await fixtures.startServerWithSchema(tasksApp)
  const { user } = await fixtures.createAuthenticatedUser({
    email: 'nora.lind@halden.example',
    name: 'Nora Lind',
  })
  await fixtures.executeQuery([
    "INSERT INTO projects (name) VALUES ('Harbour relaunch')",
    `INSERT INTO tasks (title, status, assignee, due, done, project, brief, notes, hours) VALUES ('Draft the press kit', 'Blocked', '${user.id}', '2025-10-14', true, 1, 'briefs/press-kit.pdf', 'Waiting on legal', 6)`,
  ])
  await fixtures.page.goto(`${path}?record=1`)
  const drawer = fixtures.page.getByRole('dialog', {
    name: path === '/task' ? 'Task' : 'Edit task',
  })
  // (control) the drawer holds the task
  await expect(drawer).toContainText(path === '/task' ? 'Draft the press kit' : 'Title')
  return drawer
}

/**
 * Choose an option of the design system's Select: open its combobox, then
 * press the option named `option` in the listbox it opens.
 */
async function chooseOption(combobox: Locator, option: string): Promise<void> {
  await combobox.click()
  await combobox
    .page()
    .getByRole('listbox')
    .getByRole('option', { name: option, exact: true })
    .click()
}

/** The options a Select offers, by label, read from the listbox it opens (then closed again). */
async function optionsOf(combobox: Locator): Promise<string[]> {
  await combobox.click()
  const listbox = combobox.page().getByRole('listbox')
  await expect(listbox).toBeVisible()
  // The list loads on demand: read it once its options are drawn
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const labels = (await listbox.getByRole('option').allTextContents()).map((text) => text.trim())
  await combobox.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return labels
}

/** What an editable drawer draws for one field: element, type, name, height. */
async function controlDrawn(drawer: Locator, name: string) {
  const control = drawer.locator(`[name="${name}"]`).first()
  await expect(control, name).toBeAttached()
  return control.evaluate((element) => ({
    element: element.tagName.toLowerCase(),
    type: element.getAttribute('type'),
    component: element.getAttribute('data-component-type'),
    height: element.getBoundingClientRect().height,
  }))
}

// ============================================================================
// Field-level permissions in the drawer (APP-PAGES-RECORD-DRAWER-PERM-001 …
// -003) and its required-field message (APP-PAGES-RECORD-DRAWER-EDIT-008)
//
// A claims app whose audit note only an admin reads and whose cost centre only an admin writes. For
// a member, neither drawer names the audit note, the editable drawer offers no control for the cost
// centre, and Save asks only for the fields he may write, in the page's language.
// ============================================================================

const ADMIN_EMAIL = 'ines@claims.example'
const MEMBER_EMAIL = 'theo@claims.example'
const PERM_PASSWORD = 'TestPassword123!'

/** The drawer's three entries: one every reader writes, one only an admin writes, one only an admin reads. */
const PERM_FIELDS = [
  { name: 'description', type: 'single-line-text', label: 'Description' },
  { name: 'cost_centre', type: 'single-line-text', label: 'Cost centre' },
  { name: 'audit_note', type: 'long-text', label: 'Audit note' },
] as const

const permClaimsPage = (path: string, drawer: Record<string, unknown>) => ({
  id: path.slice(1),
  name: path.slice(1),
  path,
  meta: { lang: 'en-US', title: 'Claim', description: 'One expense claim' },
  components: [
    {
      type: 'sheet',
      props: { title: 'Claim' },
      dataSource: { table: 'claims' },
      recordFields: PERM_FIELDS,
      ...drawer,
    },
  ],
})

const permClaimsApp = {
  name: 'record-drawer-field-permissions-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { name: 'description', type: 'single-line-text', required: true },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'audit_note', type: 'long-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'audit_note', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    permClaimsPage('/claim', { id: 'claim-read', canEdit: false }),
    permClaimsPage('/claim-edit', { id: 'claim-edit' }),
  ],
}

/**
 * Boot the claims app, file one claim as Ines (an admin) — description, cost
 * centre and an audit note — and sign up Théo, a member. Ines stays signed in.
 */
async function bootPermClaims(fixtures: {
  readonly startServerWithSchema: (app: never) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: { email: string; name: string }) => Promise<unknown>
  readonly createAuthenticatedMember: (data: { email: string; name: string }) => Promise<unknown>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  readonly page: Page
}): Promise<void> {
  const {
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signIn,
    page,
  } = fixtures
  await startServerWithSchema(permClaimsApp as never)
  await createAuthenticatedMember({ email: MEMBER_EMAIL, name: 'Théo Marchal' })
  await createAuthenticatedAdmin({ email: ADMIN_EMAIL, name: 'Inès Garnier' })
  const created = await page.request.post('/api/tables/claims/records', {
    data: {
      description: 'Client dinner in Lyon',
      cost_centre: 'FIN-204',
      audit_note: 'Second dinner with this client this month; check the guest list',
    },
  })
  expect(created.status()).toBe(201)
  await signIn({ email: ADMIN_EMAIL, password: PERM_PASSWORD })
}

/**
 * Whether the drawer shows the cost centre FIN-204 — as text, or as the value of
 * a control the reader cannot edit. Either rendering is the implementer's call.
 */
const shownValue = async (drawer: Locator, name: string): Promise<boolean> => {
  if ((await drawer.innerText()).includes('FIN-204')) return true
  const control = drawer.locator(`[name="${name}"]`)
  return (await control.count()) === 1 && (await control.inputValue()) === 'FIN-204'
}

/** The editable controls a drawer draws for a field: enabled and not read-only. */
const editableControls = (drawer: Locator, name: string): Locator =>
  drawer.locator(`[name="${name}"]:not([disabled]):not([readonly])`)

/** An order desk whose sheet resends an order to the warehouse through a manual automation. */
const warehouseDeskApp = {
  name: 'warehouse-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'order_ref', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'warehouse_log',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'resend-to-warehouse',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'logResend',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'warehouse_log',
            data: { note: 'resent {{trigger.data.body.order_ref}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Orders' },
      components: [
        {
          type: 'sheet' as const,
          id: 'order',
          role: 'region' as const,
          props: { title: 'Order' },
          dataSource: { table: 'orders' },
          recordFields: [{ name: 'order_ref', type: 'single-line-text' as const, label: 'Order' }],
          actions: [
            {
              label: 'Resend to warehouse',
              action: {
                type: 'automation' as const,
                name: 'resend-to-warehouse',
                inputData: { order_ref: '$record.order_ref' },
                await: true,
                onSuccess: {
                  toast: { message: 'Resent: run $response.id, $response.status' },
                },
              },
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-OVERLAYS-012: Record drawer reads and edits', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-FILE-001: an attachment in a drawer shows its file name as a download link, never an object or a signed address in the text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's dinner claim, whose receipt is `dinner-lyon.pdf`
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: the claim opens in the read-only detail drawer
      await page.goto('/receipt?record=1')
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer).toContainText('Client dinner in Lyon')

      // THEN: the receipt is a link named after the file, pointing at it
      const receipt = drawer.locator('[data-field="receipt"]')
      const link = receipt.getByRole('link', { name: 'dinner-lyon.pdf' })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /dinner-lyon\.pdf/)

      // AND: nothing else is printed in its place
      await expect(receipt).not.toContainText('[object Object]')
      await expect(receipt).not.toContainText('http')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-001: an editable drawer offers a status as a choice of its options and a user as a choice of accounts named, as the form does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's pending claim, owned by her
      const leaId = await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: the decision drawer opens on it
      await page.goto('/decide?record=1')
      const drawer = page.getByRole('dialog', { name: 'Decision' })

      // THEN: the status is a choice of the three options, set to Pending
      const status = drawer.getByRole('combobox', { name: 'Status' })
      await expect(status).toHaveText(/Pending/)
      await expect(drawer.locator('input[name="status"]')).toHaveValue('Pending')
      expect(await optionsOf(status)).toEqual(
        expect.arrayContaining(['Pending', 'Approved', 'Rejected'])
      )

      // AND: the owner is a choice of accounts, showing Léa by name: a button
      // named by its field, then the person it holds (DEC-1771)
      const owner = drawer.getByRole('button', { name: /^Owner, / })
      await expect(drawer.locator('input[name="owner"]')).toHaveValue(leaId)
      await expect(owner).toHaveText(/Léa Morel/)

      // AND: no text box holds the account id
      await expect(drawer.getByRole('textbox', { name: 'Owner' })).toHaveCount(0)

      // WHEN: the reviewer approves it and saves
      await chooseOption(status, 'Approved')
      await drawer.getByRole('button', { name: 'Save' }).click()
      // A saved drawer closes once the write has landed
      await expect(drawer).toBeHidden()

      // THEN: the claim is Approved and its owner unchanged
      const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
      expect(saved.fields.status).toBe('Approved')
      expect(saved.fields.owner).toBe(leaId)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-009: a footer openSheet action opens the named drawer on the same record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the claim open in its detail drawer, whose footer carries "Decide"
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)
      await page.goto('/claims')
      await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
      const detail = page.getByRole('dialog', { name: 'Claim' })
      await expect(detail).toContainText('Client dinner in Lyon')

      // WHEN: the reviewer clicks Decide
      await detail.getByRole('button', { name: 'Decide' }).click()

      // THEN: the decision drawer opens on the same claim
      const decision = page.getByRole('dialog', { name: 'Decision' })
      await expect(decision).toBeVisible()
      await expect(decision.getByRole('combobox', { name: 'Status' })).toHaveText(/Pending/)
      await expect(decision.locator('input[name="status"]')).toHaveValue('Pending')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-010: a drawer props.className reaches the drawer surface the reader sees',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the detail drawer declares `props.className: claim-drawer`
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: it opens
      await page.goto('/receipt?record=1')
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer).toContainText('Client dinner in Lyon')

      // THEN: the surface carrying the dialog role carries the class
      await expect(drawer).toHaveClass(/\bclaim-drawer\b/)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-ADDRESS-001: on a page with several drawers the address names the drawer, and exactly that one opens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a review page declaring a claim drawer first and a team drawer
      // last, and a claim and a team that both have the id 1
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: a claim row is clicked in the grid
      await page.goto('/review')
      await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()

      // THEN: the claim drawer opens, and the address names it with the record
      await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
      await expect(page).toHaveURL(/[?&]drawer=claim-detail\b/)
      await expect(page).toHaveURL(/[?&]record=1\b/)

      // WHEN: that address is reloaded
      await page.reload()

      // THEN: exactly one drawer opens — the claim — and not the team drawer
      await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)

      // WHEN: a bare `?record=1` is opened, naming no drawer
      await page.goto('/review?record=1')

      // THEN: still exactly one drawer opens, the first one the page declares
      await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-ADDRESS-002: when two drawers read the same table, a bare record address opens the first one declared and a named one opens only that drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a triage page declaring the editable decision drawer FIRST and
      // the claim drawer the row opens SECOND, both reading `claims`
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      // WHEN: a bare `?record=1` is opened, naming no drawer
      await page.goto('/triage?record=1')

      // THEN: exactly one drawer opens, and it is the first one the page
      // declares — declaration order decides, whichever table each reads
      await expect(page.getByRole('dialog', { name: 'Decision' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)

      // WHEN: the address names the claim drawer
      await page.goto('/triage?record=1&drawer=claim-look')

      // THEN: only the claim drawer opens, on that claim
      const claim = page.getByRole('dialog', { name: 'Claim' })
      await expect(claim).toContainText('Client dinner in Lyon')
      await expect(page.getByRole('dialog')).toHaveCount(1)

      // WHEN: the reader closes it and clicks the claim's row instead
      await page.goto('/triage')
      await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()

      // THEN: the row writes the drawer it opened into the address, so a
      // shared link reopens the claim and never the decision drawer
      await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
      await expect(page).toHaveURL(/[?&]drawer=claim-look\b/)
      await page.reload()
      await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-002: an editable drawer shows a relationship as the linked record named, offers the other records to pick from, and saving stores the picked key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the brand-refresh engagement, linked to Brightwater Café, and
      // Maya signed in as a member who may edit it
      await bootEngagements(startServerWithSchema, createAuthenticatedMember, executeQuery)

      // WHEN: the engagement opens in the editable drawer
      await page.goto('/engagements?record=1')
      const drawer = page.getByRole('dialog', { name: 'Engagement' })
      await expect(drawer.getByRole('textbox', { name: 'Title' })).toHaveValue('Brand refresh')

      // THEN: the client reads as the linked client's name, in a picker
      const client = drawer.getByRole('combobox', { name: 'Client' })
      await expect(client).toHaveValue('Brightwater Café')

      // AND: no text box holds the client's key
      await expect(drawer.getByRole('textbox', { name: 'Client' })).toHaveCount(0)

      // WHEN: Maya picks Maison Lefèvre and saves
      await chooseClient(drawer, page, 'Maison Lefèvre')
      await expect(client).toHaveValue('Maison Lefèvre')
      await drawer.getByRole('button', { name: 'Save' }).click()
      // A saved drawer closes once the write has landed
      await expect(drawer).toBeHidden()

      // THEN: the engagement links Maison Lefèvre's key, and its title is unchanged
      const saved = await storedEngagement(page)
      expect(linkedKey(saved['client'])).toBe('2')
      expect(saved['title']).toBe('Brand refresh')

      // AND: reopening the drawer names the new client
      await page.goto('/engagements?record=1')
      await expect(
        page.getByRole('dialog', { name: 'Engagement' }).getByRole('combobox', { name: 'Client' })
      ).toHaveValue('Maison Lefèvre')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-003: clearing an optional relationship in an editable drawer and saving unlinks the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the brand-refresh engagement, linked to Brightwater Café through
      // an optional `client` link
      await bootEngagements(startServerWithSchema, createAuthenticatedMember, executeQuery)
      await page.goto('/engagements?record=1')
      const drawer = page.getByRole('dialog', { name: 'Engagement' })
      await expect(drawer.getByRole('combobox', { name: 'Client' })).toHaveValue('Brightwater Café')

      // WHEN: Maya presses "Clear Client", as the edit form offers, and saves
      await drawer.getByRole('button', { name: 'Clear Client' }).click()
      await expect(drawer.getByRole('combobox', { name: 'Client' })).toHaveValue('')
      await drawer.getByRole('button', { name: 'Save' }).click()
      await expect(drawer).toBeHidden()

      // THEN: the engagement links no client, and its title is unchanged
      const saved = await storedEngagement(page)
      expect(linkedKey(saved['client'])).toBeUndefined()
      expect(saved['title']).toBe('Brand refresh')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-004: a relationship picker in a drawer offers and names only the linked records its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two team clients and Northwind Holdings, a client Theo keeps
      // private, with Maya — who may not read it — signed in
      await bootEngagements(startServerWithSchema, createAuthenticatedMember, executeQuery)

      // WHEN: Maya opens the engagement and the client picker
      await page.goto('/engagements?record=1')
      const drawer = page.getByRole('dialog', { name: 'Engagement' })
      const client = drawer.getByRole('combobox', { name: 'Client' })
      await expect(client).toHaveValue('Brightwater Café')
      await client.click()
      await client.fill('')

      // THEN (control): the picker lists the clients she may read
      await expect(page.getByRole('option', { name: 'Maison Lefèvre' })).toBeVisible()

      // AND: the private client is not offered
      await expect(page.getByRole('option', { name: 'Northwind Holdings' })).toHaveCount(0)

      // WHEN: she searches for it by name
      await client.fill('Northwind')

      // THEN: still no option names it, and the page nowhere prints it
      await expect(page.getByRole('option', { name: 'Northwind Holdings' })).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText('Northwind Holdings')

      // AND (control): the same search finds a readable client by its name
      await client.fill('Maison')
      await expect(page.getByRole('option', { name: 'Maison Lefèvre' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-005: an editable drawer accepts no typing until its fields hold the record values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's dinner claim, and a page that watches the drawer's
      // Description box from the first moment it exists: every time the page
      // changes, it notes whether the box is locked and, the first time it is
      // not, what it holds. Watching every change rather than sampling makes the
      // unlocked-but-empty moment visible however briefly it lasts.
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)
      await page.addInitScript(() => {
        const seen: { locked: boolean; firstEditable?: string } = { locked: false }
        Object.assign(window, { descriptionBox: seen })
        new MutationObserver(() => {
          const box = document.querySelector<HTMLInputElement>(
            '[role="dialog"] input[name="description"]'
          )
          if (box === null || seen.firstEditable !== undefined) return
          if (box.disabled) seen.locked = true
          else seen.firstEditable = box.value
        }).observe(document, { subtree: true, childList: true, attributes: true })
      })

      // WHEN: the claim opens in the editable Description drawer
      await page.goto('/describe?record=1')
      const box = page.getByRole('dialog', { name: 'Description' }).getByRole('textbox', {
        name: 'Description',
      })
      await expect(box).toHaveValue('Client dinner in Lyon')

      // THEN (control): the box was locked while the record loaded
      const seen = await page.evaluate(
        () =>
          (window as unknown as { descriptionBox: { locked: boolean; firstEditable?: string } })
            .descriptionBox
      )
      expect(seen.locked).toBe(true)

      // AND: the first moment it accepted typing, it already held the claim's
      // description — never an empty box a fast keystroke could land in and be
      // overwritten
      expect(seen.firstEditable).toBe('Client dinner in Lyon')

      // WHEN: the reviewer clears it and types a new description
      await box.fill('Client dinner in Lyon, with the Halden team')
      await page
        .getByRole('dialog', { name: 'Description' })
        .getByRole('button', { name: 'Save' })
        .click()

      // THEN: the new description is saved
      await expect
        .poll(async () => {
          const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
          return saved.fields.description
        })
        .toBe('Client dinner in Lyon, with the Halden team')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-014: an editable drawer offers Save only once a value differs from the record it loaded, and Enter on an untouched drawer saves nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's dinner claim, and every write the page sends to it noted
      await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)
      const writes: string[] = []
      page.on('request', (request) => {
        if (
          ['PATCH', 'PUT', 'POST'].includes(request.method()) &&
          request.url().includes('/api/tables/claims/records')
        ) {
          writes.push(`${request.method()} ${request.postData() ?? ''}`)
        }
      })

      // WHEN: the claim opens in the editable Description drawer
      await page.goto('/describe?record=1')
      const drawer = page.getByRole('dialog', { name: 'Description' })
      const box = drawer.getByRole('textbox', { name: 'Description' })
      const save = drawer.getByRole('button', { name: 'Save' })
      // (control) the record is in the box, so the load gate has lifted
      await expect(box).toHaveValue('Client dinner in Lyon')
      await expect(box).toBeEditable()

      // THEN: nothing has been changed, so there is nothing to save
      await expect(save).toBeDisabled()

      // WHEN: the reviewer presses Enter in the untouched box
      await box.press('Enter')

      // THEN: the drawer stays open on the claim and Save stays off
      await expect(drawer).toBeVisible()
      await expect(save).toBeDisabled()

      // WHEN: she adds to the description
      await box.fill('Client dinner in Lyon, with the Halden team')

      // THEN: Save turns on
      await expect(save).toBeEnabled()

      // WHEN: she types the description back to what the claim holds
      await box.fill('Client dinner in Lyon')

      // THEN: the drawer again holds the record as loaded, and Save turns off
      await expect(save).toBeDisabled()

      // WHEN: she changes it once more and saves
      await box.fill('Client dinner in Lyon, with the Halden team')
      await save.click()

      // THEN: the claim holds the new description
      await expect
        .poll(async () => {
          const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
          return saved.fields.description
        })
        .toBe('Client dinner in Lyon, with the Halden team')

      // AND: that Save was the only write the drawer ever sent — the Enter on
      // the untouched drawer, pressed before it, sent none
      expect(writes).toHaveLength(1)
      expect(writes[0]).toContain('with the Halden team')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REGRESSION-2: a reviewer opens a claim, reads its receipt, decides it from the drawer, and a shared link reopens the same drawer',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      request,
      createAuthenticatedAdmin,
      signIn,
      browser,
      signOut,
    }) => {
      const leaId = await bootClaims(startServerWithSchema, createAuthenticatedUser, executeQuery)

      await test.step('APP-PAGES-RECORD-DRAWER-ADDRESS-001: a row click opens the claim drawer and names it in the address', async () => {
        await page.goto('/review')
        await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
        await expect(page).toHaveURL(/[?&]drawer=claim-detail\b/)
        await page.reload()
        await expect(page.getByRole('dialog')).toHaveCount(1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-ADDRESS-002: two drawers on one table — a bare address opens the first declared, a named one only itself', async () => {
        await page.goto('/triage?record=1')
        await expect(page.getByRole('dialog', { name: 'Decision' })).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(1)
        await page.goto('/triage?record=1&drawer=claim-look')
        await expect(page.getByRole('dialog', { name: 'Claim' })).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-010: the drawer carries its class', async () => {
        await page.goto('/receipt?record=1')
        await expect(page.getByRole('dialog', { name: 'Claim' })).toHaveClass(/\bclaim-drawer\b/)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-FILE-001: the receipt is a named link', async () => {
        await expect(
          page
            .getByRole('dialog', { name: 'Claim' })
            .locator('[data-field="receipt"]')
            .getByRole('link', { name: 'dinner-lyon.pdf' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-009: Decide opens the decision drawer', async () => {
        await page.goto('/claims')
        await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
        await page
          .getByRole('dialog', { name: 'Claim' })
          .getByRole('button', { name: 'Decide' })
          .click()
        await expect(page.getByRole('dialog', { name: 'Decision' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-EDIT-001: the decision is a choice, the owner a name', async () => {
        await page.goto('/decide?record=1')
        const decision = page.getByRole('dialog', { name: 'Decision' })
        await expect(decision.locator('input[name="owner"]')).toHaveValue(leaId)
        await chooseOption(decision.getByRole('combobox', { name: 'Status' }), 'Approved')
        await decision.getByRole('button', { name: 'Save' }).click()
        await expect(decision).toBeHidden()
        const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
        expect(saved.fields.status).toBe('Approved')
      })

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-3: a member relinks an engagement to another client from its drawer, among the clients she may read, then unlinks it', async () => {
          await bootEngagements(
            freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedMember,
            executeQuery
          )
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-004: the picker offers only the clients she may read', async () => {
          await page.goto('/engagements?record=1')
          const client = page
            .getByRole('dialog', { name: 'Engagement' })
            .getByRole('combobox', { name: 'Client' })
          await client.click()
          await client.fill('Northwind')
          await expect(page.getByRole('option', { name: 'Northwind Holdings' })).toHaveCount(0)
          await client.fill('Maison')
          await expect(page.getByRole('option', { name: 'Maison Lefèvre' })).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-002: the client reads by name and a picked client is saved by key', async () => {
          await page.goto('/engagements?record=1')
          const drawer = page.getByRole('dialog', { name: 'Engagement' })
          await expect(drawer.getByRole('combobox', { name: 'Client' })).toHaveValue(
            'Brightwater Café'
          )
          await expect(drawer.getByRole('textbox', { name: 'Client' })).toHaveCount(0)
          await chooseClient(drawer, page, 'Maison Lefèvre')
          await drawer.getByRole('button', { name: 'Save' }).click()
          await expect(drawer).toBeHidden()
          expect(linkedKey((await storedEngagement(page))['client'])).toBe('2')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-003: clearing the client and saving unlinks it', async () => {
          await page.goto('/engagements?record=1')
          const drawer = page.getByRole('dialog', { name: 'Engagement' })
          await expect(drawer.getByRole('combobox', { name: 'Client' })).toHaveValue(
            'Maison Lefèvre'
          )
          await drawer.getByRole('button', { name: 'Clear Client' }).click()
          await drawer.getByRole('button', { name: 'Save' }).click()
          await expect(drawer).toBeHidden()
          expect(linkedKey((await storedEngagement(page))['client'])).toBeUndefined()
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-4: a reviewer opens a claim in an editable drawer and its box holds the description the moment it accepts typing — APP-PAGES-RECORD-DRAWER-EDIT-005: the drawer accepts no typing until its fields hold the record values', async () => {
          await bootClaims(
            freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedUser,
            executeQuery
          )
          await page.addInitScript(() => {
            const seen: { locked: boolean; firstEditable?: string } = { locked: false }
            Object.assign(window, { descriptionBox: seen })
            new MutationObserver(() => {
              const box = document.querySelector<HTMLInputElement>(
                '[role="dialog"] input[name="description"]'
              )
              if (box === null || seen.firstEditable !== undefined) return
              if (box.disabled) seen.locked = true
              else seen.firstEditable = box.value
            }).observe(document, { subtree: true, childList: true, attributes: true })
          })
          await page.goto('/describe?record=1')
          const drawer = page.getByRole('dialog', { name: 'Description' })
          const box = drawer.getByRole('textbox', { name: 'Description' })
          await expect(box).toHaveValue('Client dinner in Lyon')
          const seen = await page.evaluate(
            () =>
              (window as unknown as { descriptionBox: { locked: boolean; firstEditable?: string } })
                .descriptionBox
          )
          expect(seen).toEqual({ locked: true, firstEditable: 'Client dinner in Lyon' })
          await box.fill('Client dinner in Lyon, with the Halden team')
          await drawer.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(async () => {
              const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
              return saved.fields.description
            })
            .toBe('Client dinner in Lyon, with the Halden team')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-014: Save is off until a value differs from the loaded record, and Enter on the untouched drawer sends nothing', async () => {
          const writes: string[] = []
          const noteWrite = (request: Request): void => {
            if (
              ['PATCH', 'PUT', 'POST'].includes(request.method()) &&
              request.url().includes('/api/tables/claims/records')
            ) {
              writes.push(request.postData() ?? '')
            }
          }
          page.on('request', noteWrite)
          await page.goto('/describe?record=1')
          const drawer = page.getByRole('dialog', { name: 'Description' })
          const box = drawer.getByRole('textbox', { name: 'Description' })
          const save = drawer.getByRole('button', { name: 'Save' })
          await expect(box).toHaveValue('Client dinner in Lyon, with the Halden team')
          await expect(box).toBeEditable()
          await expect(save).toBeDisabled()
          await box.press('Enter')
          await expect(drawer).toBeVisible()
          await expect(save).toBeDisabled()
          await box.fill('Client dinner in Lyon')
          await expect(save).toBeEnabled()
          await box.fill('Client dinner in Lyon, with the Halden team')
          await expect(save).toBeDisabled()
          await box.fill('Client dinner in Lyon')
          await save.click()
          await expect
            .poll(async () => {
              const saved = await (await page.request.get('/api/tables/claims/records/1')).json()
              return saved.fields.description
            })
            .toBe('Client dinner in Lyon')
          page.off('request', noteWrite)
          expect(writes).toHaveLength(1)
          expect(writes[0]).toContain('Client dinner in Lyon')
        })
      }

      {
        const { drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-5: a lead reads a task in the drawer as the grid shows it, then edits it with the controls a form would draw', async () => {
            const drawer = await openTask('/task', {
              page,
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              createAuthenticatedUser,
              executeQuery,
            })

            return { drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-001: the status is a badge in its option colour', async () => {
          const badge = drawer.locator('[data-field="status"] [data-component-type="badge"]')
          await expect(badge).toHaveText('Blocked')
          await expect(badge).toHaveCSS('background-color', 'rgb(220, 38, 38)')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-002: the assignee has an avatar beside the name', async () => {
          const assignee = drawer.locator('[data-field="assignee"]')
          await expect(assignee).toContainText('Nora Lind')
          await expect(assignee.locator('[data-component-type="avatar"]')).toHaveCount(1)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-003: the date reads as the grid writes it', async () => {
          await expect(drawer.locator('[data-field="due"]')).toHaveText('Oct 14, 2025')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-004: done is a check mark', async () => {
          const done = drawer.locator('[data-field="done"]')
          await expect(done.getByRole('checkbox', { checked: true })).toBeDisabled()
          await expect(done).not.toContainText('true')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-005: the project reads by its name', async () => {
          await expect(drawer.locator('[data-field="project"]')).toHaveText('Harbour relaunch')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-006: the fields are a description list', async () => {
          const list = drawer.locator('dl[data-component-type="description-list"]')
          await expect(list.locator('dt')).toHaveText(TASK_FIELDS.map((field) => field.label))
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-006: the editable drawer draws each control at 32 px', async () => {
          await page.goto('/task-edit?record=1')
          const editor = page.getByRole('dialog', { name: 'Edit task' })
          await expect(editor.locator('[name="title"]')).toHaveValue('Draft the press kit')
          expect(await controlDrawn(editor, 'due')).toMatchObject({
            type: 'text',
            component: 'date-picker',
            height: 32,
          })
          expect(await controlDrawn(editor, 'hours')).toMatchObject({
            type: 'number',
            component: 'number-input',
            height: 32,
          })
          expect(await controlDrawn(editor, 'notes')).toMatchObject({ component: 'textarea' })
          expect(await controlDrawn(editor, 'done')).toMatchObject({ component: 'checkbox' })
          expect(await controlDrawn(editor, 'brief')).toMatchObject({ component: 'file-upload' })
          expect(await controlDrawn(editor, 'project')).toMatchObject({
            component: 'record-picker',
            height: 32,
          })
        })
      }

      {
        const { drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-6: a reviewer edits a claim that carries photos from its drawer, and the photos stay', async () => {
            const drawer = await openFiledClaim({
              page,
              request,
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              createAuthenticatedUser,
            })

            return { drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-007: saving keeps the multiple-attachments field', async () => {
          await drawer.locator('[name="description"]').fill('Edited with photos')
          const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
          await drawer.getByRole('button', { name: 'Save' }).click()
          expect((await saved).status()).toBe(200)
          const claim = (await (await request.get('/api/tables/1/records/1')).json()) as {
            fields: { photos: readonly unknown[] }
          }
          expect(claim.fields.photos).toHaveLength(2)
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-7: a member opens a claim whose audit note and cost centre belong to an admin, edits the description, and saves', async () => {
          await bootPermClaims({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            page,
          })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-008: a cleared required field is refused in the page language', async () => {
          await page.goto('/claim-edit?record=1')
          const drawer = page.getByRole('dialog', { name: 'Claim' })
          await expect(drawer.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')
          await drawer.locator('[name="description"]').fill('')
          await drawer.getByRole('button', { name: 'Save' }).click()
          await expect(drawer.getByRole('alert')).toHaveText('Description is required')
        })

        await signIn({ email: MEMBER_EMAIL, password: PERM_PASSWORD })

        await test.step('APP-PAGES-RECORD-DRAWER-PERM-001: the read-only drawer leaves out the audit note', async () => {
          await page.goto('/claim?record=1')
          const drawer = page.getByRole('dialog', { name: 'Claim' })
          await expect(drawer.locator('dt')).toHaveText(['Description', 'Cost centre'])
        })

        await test.step('APP-PAGES-RECORD-DRAWER-PERM-002: the cost centre is read-only and the audit note absent', async () => {
          await page.goto('/claim-edit?record=1')
          const drawer = page.getByRole('dialog', { name: 'Claim' })
          await expect(drawer.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')
          await expect(editableControls(drawer, 'cost_centre')).toHaveCount(0)
          await expect.poll(() => shownValue(drawer, 'cost_centre')).toBe(true)
          await expect(drawer.locator('[name="audit_note"]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-PERM-003: saving sends the description alone', async () => {
          const drawer = page.getByRole('dialog', { name: 'Claim' })
          await drawer.locator('[name="description"]').fill('Client dinner in Lyon, four guests')
          const patch = page.waitForRequest((request) => request.method() === 'PATCH', {
            timeout: 5000,
          })
          await drawer.getByRole('button', { name: 'Save' }).click()
          const sent = await patch
          expect(Object.keys(sent.postDataJSON() as Record<string, unknown>)).toEqual([
            'description',
          ])
          expect((await sent.response())?.status()).toBe(200)
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-8: an operator reads a logged entry in the drawer at her own wall clock with its receipt by name, and a visitor reads a claim without the admin-only note', async () => {
          await bootActivity(
            {
              request,
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              createAuthenticatedUser,
            },
            activityAndClaimsApp
          )
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-007: the logged instant reads in the operator zone', async () => {
          const reader = await readerInTokyo(browser, page)
          try {
            await reader.goto('/activity?record=1')
            const drawer = reader.getByRole('dialog', { name: 'Entry' })
            await expect(drawer.locator('[data-field="logged_at"]')).toHaveText(
              'Sep 23, 2026, 5:49 AM'
            )
          } finally {
            await reader.context().close()
          }
        })

        await test.step('APP-PAGES-RECORD-DRAWER-VALUE-008: a ticket drawer writes its date and its midnight instant as the grid does', async () => {
          await executeQuery([
            "INSERT INTO tickets (subject, opened_on, first_reply_due) VALUES ('VPN drops every hour', '2026-09-24', '2026-09-24T00:00:00.000Z')",
          ])
          const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })
            ._options?.baseURL
          const context = await browser.newContext({
            timezoneId: OPERATOR_ZONE,
            ...(baseURL === undefined ? {} : { baseURL }),
          })
          const reader = await context.newPage()
          try {
            await reader.goto('/tickets?record=1')
            const drawer = reader.getByRole('dialog', { name: 'Ticket' })
            await expect(drawer.locator('[data-field="opened_on"]')).toHaveText('Sep 24, 2026')
            await expect(drawer.locator('[data-field="first_reply_due"]')).toHaveText(
              'Sep 23, 2026, 8:00 PM'
            )
          } finally {
            await context.close()
          }
        })

        await test.step('APP-PAGES-RECORD-DRAWER-FILE-002: the receipt reads by its uploaded name', async () => {
          await page.goto('/activity?record=1')
          const receipt = page
            .getByRole('dialog', { name: 'Entry' })
            .locator('[data-field="receipt"]')
          await expect(receipt).toHaveText('dinner-lyon.pdf')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-PERM-004: a visitor reads no admin-only note', async () => {
          await createAuthenticatedAdmin({ email: ADMIN_EMAIL, name: 'Inès Garnier' })
          const created = await page.request.post('/api/tables/claims/records', {
            data: {
              description: 'Client dinner in Lyon',
              cost_centre: 'FIN-204',
              audit_note: 'Check the guest list',
            },
          })
          expect(created.status()).toBe(201)
          await signOut()
          await page.goto('/claim?record=1')
          const drawer = page.getByRole('dialog', { name: 'Claim' })
          await expect(drawer.locator('dt')).toHaveText(['Description', 'Cost centre'])
          await expect(drawer).not.toContainText('Audit note')
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-9: a drawer shows nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(hrDrawersApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@hr-drawers.example' })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-PERM-005: a drawer over a table the visitor may not read renders nothing of that table', async () => {
          const html = await (await page.request.get('/desk')).text()
          expect(html.match(/data-island="record-drawer"/g) ?? []).toHaveLength(1)
          expect(html).not.toContain('case_subject')
          expect(html).not.toContain('Dismissal hearing')
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-10: a member saves from a drawer only the court files she may read', async () => {
          await startServerWithSchema(courtDrawerApp, { freshDatabase: true })
          await executeQuery(SEED_DRAWER_COURT_FILES)
          await createAuthenticatedMember({ email: 'theo@registry.example' })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-009: saving a drawer on a row sealed while open fails', async () => {
          await retitleFromOpenDrawer(page, 100, 'Harbor lease dispute (appeal)', () =>
            executeQuery("UPDATE court_files SET clearance = 'sealed' WHERE id = 100")
          )
          await expect(
            page
              .getByRole('region', { name: 'Court file' })
              .getByText('You can’t change this record, or it no longer exists.')
          ).toBeVisible()
          const rows = await executeQuery('SELECT title FROM court_files WHERE id = 100')
          expect(rows.rows[0]?.title).toBe('Harbor lease dispute')
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-11: a member meets the same not-found drawer for a missing and a sealed court file', async () => {
          await startServerWithSchema(courtDrawerApp, { freshDatabase: true })
          await executeQuery(SEED_DRAWER_COURT_FILES)
          await createAuthenticatedMember({ email: 'theo@registry.example' })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-010: missing and hidden records share one not-found state', async () => {
          const missing = await drawerStateOf(page, 999)
          await expect(missing.getByRole('textbox')).toHaveCount(0)
          const missingText = await missing.innerText()
          const sealed = await drawerStateOf(page, 101)
          await expect(sealed.getByRole('textbox')).toHaveCount(0)
          await expect(sealed).toHaveText(missingText, { useInnerText: true })
        })
      }

      {
        await test.step('APP-PAGES-RECORD-DRAWER-REGRESSION-12: a member retitles an engagement and presses Escape while it saves — APP-PAGES-RECORD-DRAWER-EDIT-011: the drawer waits for its save, then closes itself', async () => {
          // The signed-engagements app: the engagements app plus a stage and a
          // lock, which binds no engagement here until one is signed (EDIT-017/018).
          await startServerWithSchema(signedEngagementsApp, { freshDatabase: true })
          await executeQuery(ENGAGEMENT_ROWS)
          await createAuthenticatedMember({ email: 'maya@studio.example', name: 'Maya Duval' })
          const save = await holdRequests(page, ENGAGEMENT_RECORD, { method: 'PATCH' })
          await page.goto('/engagements?record=1')
          const drawer = page.getByRole('dialog', { name: 'Engagement' })
          await drawer.getByRole('textbox', { name: 'Title' }).fill('Brand refresh, phase two')
          const saveButton = drawer.getByRole('button', { name: /Save|Saving/ })
          await saveButton.click()
          await expect(saveButton).toBeDisabled()
          await expect(saveButton).toHaveAttribute('aria-busy', 'true')
          const dismissed = await watchDismissal(page, '[role="dialog"]')
          await page.keyboard.press('Escape')
          expect(await dismissed()).toBe(false)
          save.release()
          await expect(drawer).toBeHidden()
          expect((await storedEngagement(page))['title']).toBe('Brand refresh, phase two')
        })

        // Same boot: a signed engagement beside the retitled proposal
        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-017: an editable drawer draws a field a lock rule keeps from changing on the record as read-only, with the rule message', async () => {
          await executeQuery(
            "INSERT INTO engagements (id, title, client, stage) VALUES (2, 'Annual report', 2, 'signed')"
          )
          await page.goto('/engagements?record=1')
          const proposal = page.getByRole('dialog', { name: 'Engagement' })
          await expect(proposal.getByRole('textbox', { name: 'Title' })).toHaveValue(
            'Brand refresh, phase two'
          )
          await expect(editableControls(proposal, 'title')).toHaveCount(1)
          await expect(proposal).not.toContainText(SIGNED_ENGAGEMENT_MESSAGE)

          await page.goto('/engagements?record=2')
          const signed = page.getByRole('dialog', { name: 'Engagement' })
          await expect(signed.getByText(SIGNED_ENGAGEMENT_MESSAGE)).toBeVisible()
          await expect(signed).toContainText('Annual report')
          await expect(editableControls(signed, 'title')).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-EDIT-018: a drawer save a table rule refuses shows the rule message, never only that the operation failed, and keeps what was typed', async () => {
          await page.goto('/engagements?record=1')
          const drawer = page.getByRole('dialog', { name: 'Engagement' })
          const title = drawer.getByRole('textbox', { name: 'Title' })
          await expect(title).toHaveValue('Brand refresh, phase two')
          await expect(title).toBeEditable()
          await executeQuery("UPDATE engagements SET stage = 'signed' WHERE id = 1")
          await title.fill('Brand refresh, phase three')
          await drawer.getByRole('button', { name: 'Save' }).click()
          await expect(drawer.getByText(SIGNED_ENGAGEMENT_MESSAGE)).toBeVisible()
          await expect(drawer.getByText('Operation failed', { exact: true })).toHaveCount(0)
          await expect(title).toHaveValue('Brand refresh, phase three')
          expect((await storedEngagement(page))['title']).toBe('Brand refresh, phase two')
        })
      }

      await test.step('APP-PAGES-RECORD-DRAWER-OUTCOME-REGRESSION + APP-PAGES-RECORD-DRAWER-011: the drawer closes once the approval succeeds', async () => {
        await bootApprovals(
          freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedUser,
          executeQuery
        )
        await page.goto('/approve')
        await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
        const drawer = page.getByRole('dialog', { name: 'Claim' })
        await drawer.getByRole('button', { name: 'Approve' }).click()
        await expect
          .poll(
            async () =>
              (await (await page.request.get('/api/tables/claims/records/1')).json()).fields.status
          )
          .toBe('Approved')
        await expect(drawer).toBeHidden()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-EDIT-012: on a French page the drawer Save in flight reads Enregistrement…', async () => {
        await startServerWithSchema(frenchJobsApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery("INSERT INTO jobs (id, title) VALUES (1, 'Rénovation cuisine Moreau')")
        await page.goto('/jobs?record=1')
        const drawer = page.getByRole('dialog', { name: 'Chantier' })
        const title = drawer.getByRole('textbox', { name: 'Intitulé' })
        await expect(title).toHaveValue('Rénovation cuisine Moreau')
        const held = await holdRequests(page, '**/api/tables/jobs/records/1', { method: 'PATCH' })
        const save = drawer.getByRole('button', { name: /^(Enregistrer|Enregistrement…|Saving…)$/ })
        await title.fill('Rénovation cuisine et salle de bain Moreau')
        await save.click()
        await expectInFlight(save, 'Enregistrement…')
        held.release()
        await page.unroute('**/api/tables/jobs/records/1')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-EDIT-013: a related create in flight holds its Save and creates once', async () => {
        await startServerWithSchema(frenchCrmApp, { freshDatabase: true })
        await executeQuery("INSERT INTO companies (id, name) VALUES (1, 'Lumen Conseil')")
        await page.goto('/companies?record=1')
        const contacts = page
          .getByRole('region', { name: 'Fiche entreprise' })
          .getByRole('region', { name: 'Contacts' })
        await contacts.getByRole('button', { name: 'Nouvel enregistrement' }).click()
        await contacts.getByLabel('Nom').fill('Inès Garnier')
        await contacts.getByLabel('Fonction').fill('Responsable achats')
        const held = await holdRequests(page, /\/api\/tables\/contacts\/records$/)
        const save = contacts.locator('form button[type="submit"]')
        await save.click()
        await expectInFlight(save, 'Enregistrement…')
        await pressAgain(page, save)
        // The label turns before the write code is loaded and the request sent:
        // wait for the request to reach the gate
        await expect.poll(() => held.count()).toBe(1)
        held.release()
        await expect(contacts.getByRole('row', { name: /Inès Garnier/ })).toBeVisible()
        expect(held.count()).toBe(1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-015: footer actions wear their declared variant', async () => {
        await startServerWithSchema(variantClaimsApp, { freshDatabase: true })
        const { user } = await createAuthenticatedUser({
          email: 'lea.morel@halden.example',
          name: 'Léa Morel',
        })
        await executeQuery(CLAIM_ROWS(user.id))
        await page.goto('/variants')
        const destructive = await buttonPaint(
          page.getByRole('button', { name: 'Destructive reference' })
        )
        const outline = await buttonPaint(page.getByRole('button', { name: 'Outline reference' }))
        await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
        const drawer = page.getByRole('dialog', { name: 'Claim' })
        expect(await buttonPaint(drawer.getByRole('button', { name: 'Reject' }))).toBe(destructive)
        expect(await buttonPaint(drawer.getByRole('button', { name: 'File for later' }))).toBe(
          outline
        )
      })

      await test.step('APP-PAGES-RECORD-DRAWER-LABELS-005: in a drawer that derives its fields, an empty read-only value — an empty one-to-many relation — reads as the muted em-dash, never an empty span', async () => {
        // GIVEN: two clients — Maison Leclerc with one quote, Atelier Brun with none
        await startServerWithSchema(clientQuotesApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO clients (name) VALUES ('Maison Leclerc'), ('Atelier Brun')",
          "INSERT INTO quotes (number, client) VALUES ('DV-2026-0124', 1)",
        ])

        // WHEN: the read-only drawer opens on Atelier Brun
        await page.goto('/clients?record=2')
        const drawer = page.getByRole('dialog', { name: 'Atelier Brun' })
        await expect(drawer).toBeVisible()

        // THEN: the empty Quotes relation reads the em-dash, not nothing
        const quotes = drawer.locator('[data-field="quotes"]')
        await expect(quotes).toHaveCount(1)
        await expect(quotes).toContainText('—')
        const dash = quotes.locator('span', { hasText: /^—$/ })
        await expect(dash).toHaveCount(1)
        await expect(dash).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)

        // AND (control): the count beside it still reads 0
        await expect(drawer.locator('[data-field="quote_count"]')).toContainText('0')

        // AND (control): a client with a quote shows it, not the dash
        await page.goto('/clients?record=1')
        const leclerc = page.getByRole('dialog', { name: 'Maison Leclerc' })
        await expect(leclerc.locator('[data-field="quotes"]')).toContainText('DV-2026-0124')
        await expect(leclerc.locator('[data-field="quotes"]')).not.toContainText('—')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-EDIT-015: a related task created from a deal drawer is typed like the drawer and stored in its columns', async () => {
        await startServerWithSchema(dealTasksApp, { freshDatabase: true })
        await executeQuery("INSERT INTO deals (id, name) VALUES (1, 'Harbor renewal')")
        await page.goto('/deals?record=1')
        const tasks = page
          .getByRole('dialog', { name: 'Deal' })
          .getByRole('region', { name: 'Tasks' })
        await tasks.getByRole('button', { name: 'New record' }).click()
        const form = tasks.locator('form')
        await expect(form.locator('[name="due"]')).toHaveAttribute(
          'data-component-type',
          'date-picker'
        )
        await form.getByLabel('Task').fill('Send the renewal proposal')
        await form.getByLabel('Due').fill('11/30/2026')
        await chooseOption(form.getByRole('combobox', { name: 'Status' }), 'Waiting')
        await form.getByLabel('Hours').fill('3')
        await form.getByLabel('Reference').fill('HR-101')
        await form.locator('button[type="submit"]').click()
        await expect(tasks.getByRole('row', { name: /Send the renewal proposal/ })).toBeVisible()
        await expect
          .poll(async () => ((await executeQuery(STORED_TASKS)) as { rows: unknown[] }).rows)
          .toEqual([
            {
              title: 'Send the renewal proposal',
              due: '2026-11-30',
              status: 'Waiting',
              hours: 3,
              reference: 'HR-101',
              deal: 1,
            },
          ])
      })

      // Same boot: HR-101 now exists, so a second task reusing it is refused on that field
      await test.step('APP-PAGES-RECORD-DRAWER-EDIT-016: a related task refused on its reference says why on that field', async () => {
        const tasks = page
          .getByRole('dialog', { name: 'Deal' })
          .getByRole('region', { name: 'Tasks' })
        await tasks.getByRole('button', { name: 'New record' }).click()
        const form = tasks.locator('form')
        await form.getByLabel('Task').fill('Book the kickoff call')
        const reference = form.getByLabel('Reference')
        await reference.fill('HR-101')
        await form.locator('button[type="submit"]').click()
        await expect(reference).toHaveAttribute('aria-invalid', 'true')
        await expect(
          form.getByText('The record could not be created.', { exact: true })
        ).toHaveCount(0)
        expect(((await executeQuery(STORED_TASKS)) as { rows: unknown[] }).rows).toHaveLength(1)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-016: a footer action runs an automation on the order the sheet shows, and its message reads the run', async () => {
        await startServerWithSchema(warehouseDeskApp, { freshDatabase: true })
        await executeQuery("INSERT INTO orders (id, order_ref) VALUES (1, 'BC-1034')")
        await page.goto('/orders?record=1')
        const sheet = page.getByRole('region', { name: 'Order' })
        await expect(sheet.getByRole('textbox', { name: 'Order' })).toHaveValue('BC-1034')
        await sheet.getByRole('button', { name: 'Resend to warehouse' }).click()
        await expect
          .poll(async () => (await executeQuery('SELECT note FROM warehouse_log')).rows)
          .toEqual([{ note: 'resent BC-1034' }])
        await expect(page.getByText(/^Resent: run \S+, completed$/)).toBeVisible()
      })
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-001: a read-only drawer draws a single-select as a badge in its option colour, as the grid does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a blocked task, whose status option is red (#DC2626)
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: the status is one badge reading Blocked, painted in the option colour
      const badge = drawer.locator('[data-field="status"] [data-component-type="badge"]')
      await expect(badge).toHaveCount(1)
      await expect(badge).toHaveText('Blocked')
      await expect(badge).toHaveCSS('background-color', 'rgb(220, 38, 38)')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-002: a read-only drawer draws a user as an avatar beside the name, as the grid does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task assigned to Nora Lind
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: the assignee reads Nora Lind, with one avatar beside the name
      const assignee = drawer.locator('[data-field="assignee"]')
      await expect(assignee).toContainText('Nora Lind')
      await expect(assignee.locator('[data-component-type="avatar"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-003: a read-only drawer writes a date through the cell formatter, as the grid does, never as a stored ISO string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task due on 14 October 2025
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: the date reads as the grid cell writes it in the page language
      const due = drawer.locator('[data-field="due"]')
      await expect(due).toHaveText('Oct 14, 2025')
      await expect(due).not.toContainText('2025-10-14')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-004: a read-only drawer draws a checkbox as a check mark, never as the word true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task that is done
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: done is a checked mark the reader cannot toggle, and no word
      const done = drawer.locator('[data-field="done"]')
      const mark = done.getByRole('checkbox', { checked: true })
      await expect(mark).toHaveCount(1)
      await expect(mark).toBeDisabled()
      await expect(done).not.toContainText('true')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-005: a read-only drawer names a relationship by its display label, never by its key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task linked to the project Harbour relaunch, whose key is 1
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: the project reads by its name, and the key is not printed
      await expect(drawer.locator('[data-field="project"]')).toHaveText('Harbour relaunch')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-006: a read-only drawer lists its fields as a description list — each label a term, each value its detail',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a task with nine fields
      // WHEN: the task opens in the read-only drawer
      const drawer = await openTask('/task', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })

      // THEN: the fields sit in one list named `description-list`
      const list = drawer.locator('dl[data-component-type="description-list"]')
      await expect(list).toHaveCount(1)

      // AND: each label is a term and its value the detail after it, in order
      await expect(list.locator('dt')).toHaveText(TASK_FIELDS.map((field) => field.label))
      await expect(list.locator('dd')).toHaveCount(TASK_FIELDS.length)
      await expect(list.locator('dd').first()).toHaveText('Draft the press kit')
      await expect(list.locator('dd [data-field="hours"], dd[data-field="hours"]')).toHaveText('6')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-006: an editable drawer draws each field with its own control — date picker, number input, text area, checkbox, select, record picker, file upload — at the input component height of 32 px',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the task, in the drawer that edits it
      // WHEN: the drawer has drawn its controls
      const drawer = await openTask('/task-edit', {
        page,
        startServerWithSchema,
        createAuthenticatedUser,
        executeQuery,
      })
      await expect(drawer.locator('[name="title"]')).toHaveValue('Draft the press kit')

      const drawn: Record<string, unknown> = {}
      for (const field of TASK_FIELDS) {
        // A choice is the Select: its control is the combobox named by the field.
        // A person is the people picker: a button named by the field, then the
        // people it holds, opening a dialog
        const choice =
          field.type === 'user'
            ? drawer.getByRole('button', { name: new RegExp(`^${field.label}, `) })
            : drawer.getByRole('combobox', { name: field.label })
        const control =
          field.type === 'single-select' || field.type === 'user'
            ? await choice.evaluate((element) => ({
                element: element.tagName.toLowerCase(),
                type: element.getAttribute('type'),
                component: element.getAttribute('data-component-type'),
                height: element.getBoundingClientRect().height,
              }))
            : await controlDrawn(drawer, field.name)
        drawn[field.name] = {
          element: control.element,
          type: control.type,
          component: control.component,
          // a box control is exactly one input high; a text area at least that;
          // a checkbox and a file picker are not measured
          height:
            control.component === 'checkbox' || control.component === 'file-upload'
              ? 'not measured'
              : control.component === 'textarea'
                ? control.height >= 32
                : control.height,
        }
      }

      // THEN: each field draws the control its type calls for, named after the
      // page component that draws it, one input (32 px) high
      expect(drawn).toEqual({
        title: { element: 'input', type: 'text', component: 'input', height: 32 },
        status: { element: 'button', type: 'button', component: 'select', height: 32 },
        assignee: { element: 'button', type: 'button', component: 'select', height: 32 },
        // A date is typed in the page's own format, so it is a text box, not the
        // browser's date input, which follows the browser's locale instead
        due: { element: 'input', type: 'text', component: 'date-picker', height: 32 },
        done: {
          element: 'input',
          type: 'checkbox',
          component: 'checkbox',
          height: 'not measured',
        },
        project: { element: 'input', type: 'text', component: 'record-picker', height: 32 },
        brief: { element: 'input', type: 'file', component: 'file-upload', height: 'not measured' },
        notes: { element: 'textarea', type: null, component: 'textarea', height: true },
        hours: { element: 'input', type: 'number', component: 'number-input', height: 32 },
      })

      // AND: each control holds the task's value
      await expect(drawer.locator('[name="due"]')).toHaveValue('10/14/2025')
      await expect(drawer.locator('[name="hours"]')).toHaveValue('6')
      await expect(drawer.locator('[name="notes"]')).toHaveValue('Waiting on legal')
      await expect(drawer.locator('[name="done"]')).toBeChecked()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-007: an editable drawer saves a record whose multiple-attachments field holds files, keeping them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a claim with a receipt and two photos, in the drawer that edits it
      const drawer = await openFiledClaim({
        page,
        request,
        startServerWithSchema,
        createAuthenticatedUser,
      })

      // WHEN: the description is edited and the drawer saved
      await drawer.locator('[name="description"]').fill('Client dinner in Lyon, with receipts')
      const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the save is accepted, and the claim keeps its receipt and both photos
      expect((await saved).status()).toBe(200)
      const claim = (await (await request.get('/api/tables/1/records/1')).json()) as {
        fields: { description: string; photos: readonly { key: string }[] }
      }
      expect(claim.fields.description).toBe('Client dinner in Lyon, with receipts')
      expect(claim.fields.photos).toHaveLength(2)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-PERM-001: a read-only drawer leaves out a field its reader may not read — no label, no value — while an admin sees it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a claim carrying an audit note only an admin reads
      await bootPermClaims({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        page,
      })

      // WHEN: Inès, an admin, opens the claim in the read-only drawer (control)
      await page.goto('/claim?record=1')
      const forAdmin = page.getByRole('dialog', { name: 'Claim' })

      // THEN: she reads all three entries, the audit note among them
      await expect(forAdmin.locator('dt')).toHaveText(['Description', 'Cost centre', 'Audit note'])

      // WHEN: Théo, a member, opens the same claim
      await signIn({ email: MEMBER_EMAIL, password: PERM_PASSWORD })
      await page.goto('/claim?record=1')
      const forMember = page.getByRole('dialog', { name: 'Claim' })
      await expect(forMember.locator('[data-field="description"]')).toHaveText(
        'Client dinner in Lyon'
      )

      // THEN: the audit note is not in his drawer at all — no label, no empty value
      await expect(forMember.locator('dt')).toHaveText(['Description', 'Cost centre'])
      await expect(forMember.locator('[data-field="audit_note"]')).toHaveCount(0)
      await expect(forMember).not.toContainText('Audit note')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-PERM-002: an editable drawer draws a field its reader may not write as its value, read-only, and leaves out a field it may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a claim whose cost centre only an admin writes and whose audit
      // note only an admin reads
      await bootPermClaims({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        page,
      })

      // WHEN: Inès, an admin, opens it in the editable drawer (control)
      await page.goto('/claim-edit?record=1')
      const forAdmin = page.getByRole('dialog', { name: 'Claim' })
      await expect(forAdmin.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')

      // THEN: she may edit all three fields
      await expect(editableControls(forAdmin, 'cost_centre')).toHaveCount(1)
      await expect(editableControls(forAdmin, 'audit_note')).toHaveCount(1)

      // WHEN: Théo, a member, opens the same claim in the same drawer
      await signIn({ email: MEMBER_EMAIL, password: PERM_PASSWORD })
      await page.goto('/claim-edit?record=1')
      const forMember = page.getByRole('dialog', { name: 'Claim' })
      await expect(forMember.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')

      // THEN: he may still edit the description
      await expect(editableControls(forMember, 'description')).toHaveCount(1)

      // AND: the cost centre offers no editable control, and still shows FIN-204
      await expect(forMember).toContainText('Cost centre')
      await expect(editableControls(forMember, 'cost_centre')).toHaveCount(0)
      await expect.poll(() => shownValue(forMember, 'cost_centre')).toBe(true)

      // AND: the audit note is not in his drawer at all
      await expect(forMember.locator('[name="audit_note"]')).toHaveCount(0)
      await expect(forMember).not.toContainText('Audit note')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-PERM-003: a member saves an editable drawer that holds fields the member may not read or write — only the fields the member may write are sent, and nothing blocks the save',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Théo, a member, has the claim open in the editable drawer
      await bootPermClaims({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        page,
      })
      await signIn({ email: MEMBER_EMAIL, password: PERM_PASSWORD })
      await page.goto('/claim-edit?record=1')
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')

      // WHEN: he rewrites the description and saves
      await drawer.locator('[name="description"]').fill('Client dinner in Lyon, four guests')
      const patch = page.waitForRequest((request) => request.method() === 'PATCH', {
        timeout: 5000,
      })
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: no validation message stops him, and the save sends the description alone
      const sent = await patch
      expect(Object.keys(sent.postDataJSON() as Record<string, unknown>)).toEqual(['description'])
      expect((await sent.response())?.status()).toBe(200)
      await expect(drawer.getByRole('alert')).toHaveCount(0)

      // AND: the claim keeps its cost centre and its audit note, read back by Inès
      await signIn({ email: ADMIN_EMAIL, password: PERM_PASSWORD })
      const claim = (await (await page.request.get('/api/tables/claims/records/1')).json()) as {
        fields: Record<string, unknown>
      }
      expect(claim.fields).toMatchObject({
        description: 'Client dinner in Lyon, four guests',
        cost_centre: 'FIN-204',
        audit_note: 'Second dinner with this client this month; check the guest list',
      })
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-008: an editable drawer that refuses to save a cleared required field says so in the page language, naming the field by its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Inès has the claim open in the editable drawer of an English page
      await bootPermClaims({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        page,
      })
      await page.goto('/claim-edit?record=1')
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')

      // WHEN: she clears the required description and saves
      let patched = false
      page.on('request', (request) => {
        if (request.method() === 'PATCH') patched = true
      })
      await drawer.locator('[name="description"]').fill('')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer refuses in English, naming the field by its label,
      // in the words the form uses
      await expect(drawer.getByRole('alert')).toHaveText('Description is required')

      // AND: nothing was sent
      expect(patched).toBe(false)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-011: while a record drawer save is on its way, Escape does not close the drawer, which closes itself once the save has landed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the brand-refresh engagement open in Maya's editable drawer, its save held open
      await bootEngagements(startServerWithSchema, createAuthenticatedMember, executeQuery)
      const save = await holdRequests(page, ENGAGEMENT_RECORD, { method: 'PATCH' })
      await page.goto('/engagements?record=1')
      const drawer = page.getByRole('dialog', { name: 'Engagement' })
      await expect(drawer.getByRole('textbox', { name: 'Title' })).toHaveValue('Brand refresh')

      // WHEN: Maya retitles it, saves, and presses Escape while it saves
      await drawer.getByRole('textbox', { name: 'Title' }).fill('Brand refresh, phase two')
      const saveButton = drawer.getByRole('button', { name: /Save|Saving/ })
      await saveButton.click()
      await expect(saveButton).toBeDisabled()
      await expect(saveButton).toHaveAttribute('aria-busy', 'true')
      const dismissed = await watchDismissal(page, '[role="dialog"]')
      await page.keyboard.press('Escape')

      // THEN: the drawer did not start to close
      expect(await dismissed()).toBe(false)

      // WHEN: the save lands
      save.release()

      // THEN: the drawer closes itself, as a saved drawer does, and the title is stored
      await expect(drawer).toBeHidden()
      expect((await storedEngagement(page))['title']).toBe('Brand refresh, phase two')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-017: an editable drawer draws a field a lock rule keeps from changing on the record as read-only, with the rule message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya, a member, and two engagements — a proposal and a signed one
      await startServerWithSchema(signedEngagementsApp)
      await executeQuery(SIGNED_ENGAGEMENT_ROWS)
      await createAuthenticatedMember({ email: 'maya@studio.example', name: 'Maya Duval' })

      // GIVEN (control): the proposal opens with its title editable and no lock message
      await page.goto('/engagements?record=1')
      const proposal = page.getByRole('dialog', { name: 'Engagement' })
      await expect(proposal.getByRole('textbox', { name: 'Title' })).toHaveValue('Brand refresh')
      await expect(editableControls(proposal, 'title')).toHaveCount(1)
      await expect(proposal).not.toContainText(SIGNED_ENGAGEMENT_MESSAGE)

      // WHEN: Maya opens the signed engagement
      await page.goto('/engagements?record=2')
      const signed = page.getByRole('dialog', { name: 'Engagement' })
      // (shown as text or as a control's value — either rendering is the implementer's call)
      await expect
        .poll(async () => {
          if ((await signed.innerText()).includes('Annual report')) return true
          const title = signed.locator('[name="title"]')
          return (await title.count()) === 1 && (await title.inputValue()) === 'Annual report'
        })
        .toBe(true)

      // THEN: its title is shown but cannot be edited, and the drawer says why
      await expect(editableControls(signed, 'title')).toHaveCount(0)
      await expect(signed.getByText(SIGNED_ENGAGEMENT_MESSAGE)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-018: a drawer save a table rule refuses shows the rule message, never only that the operation failed, and keeps what was typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Maya has the brand-refresh proposal open in her editable drawer
      await startServerWithSchema(signedEngagementsApp)
      await executeQuery(SIGNED_ENGAGEMENT_ROWS)
      await createAuthenticatedMember({ email: 'maya@studio.example', name: 'Maya Duval' })
      await page.goto('/engagements?record=1')
      const drawer = page.getByRole('dialog', { name: 'Engagement' })
      const title = drawer.getByRole('textbox', { name: 'Title' })
      await expect(title).toHaveValue('Brand refresh')
      await expect(title).toBeEditable()

      // AND: a colleague signs the engagement while her drawer is open
      await executeQuery("UPDATE engagements SET stage = 'signed' WHERE id = 1")

      // WHEN: she retitles it and saves
      await title.fill('Brand refresh, phase two')
      await drawer.getByRole('button', { name: 'Save' }).click()

      // THEN: the drawer stays open and reads the rule's message, not a bare failure
      await expect(drawer.getByText(SIGNED_ENGAGEMENT_MESSAGE)).toBeVisible()
      await expect(drawer.getByText('Operation failed', { exact: true })).toHaveCount(0)

      // AND: what she typed is still in the box, and the engagement keeps its title
      await expect(title).toHaveValue('Brand refresh, phase two')
      const stored = await executeQuery('SELECT title FROM engagements WHERE id = 1')
      expect((stored as { rows: Array<{ title: string }> }).rows[0]?.title).toBe('Brand refresh')
    }
  )
})

/** A claim with a receipt and two photos, opened in a drawer that edits all three. */
async function openFiledClaim(fixtures: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly startServerWithSchema: (app: never) => Promise<unknown>
  readonly createAuthenticatedUser: () => Promise<unknown>
}): Promise<Locator> {
  const { page, request, startServerWithSchema, createAuthenticatedUser } = fixtures
  await startServerWithSchema({
    name: 'record-drawer-filed-claims-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'receipts' }],
    tables: [
      {
        id: 1,
        name: 'claims',
        permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
        fields: [
          { name: 'description', type: 'single-line-text' },
          { name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
          { name: 'photos', type: 'multiple-attachments', bucket: 'receipts' },
        ],
      },
    ],
    pages: [
      {
        id: 'claim-edit',
        name: 'claim-edit',
        path: '/claim-edit',
        meta: { lang: 'en-US', title: 'Claim' },
        components: [
          {
            type: 'sheet',
            id: 'claim-files',
            props: { title: 'Edit claim' },
            dataSource: { table: 'claims' },
            recordFields: [
              { name: 'description', type: 'single-line-text', label: 'Description' },
              { name: 'receipt', type: 'single-attachment', label: 'Receipt' },
              { name: 'photos', type: 'multiple-attachments', label: 'Photos' },
            ],
          },
        ],
      },
    ],
  } as never)
  await createAuthenticatedUser()
  const upload = async (name: string): Promise<string> => {
    const response = await request.post('/api/buckets/receipts/files', {
      multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(name) } },
    })
    expect(response.status()).toBe(201)
    return ((await response.json()) as { key: string }).key
  }
  const receipt = await upload('receipt.txt')
  const photos = [await upload('front.txt'), await upload('back.txt')]
  const created = await request.post('/api/tables/1/records', {
    data: { description: 'Client dinner in Lyon', receipt, photos },
  })
  expect(created.status()).toBe(201)
  await page.goto('/claim-edit?record=1')
  const drawer = page.getByRole('dialog', { name: 'Edit claim' })
  await expect(drawer.locator('[name="description"]')).toHaveValue('Client dinner in Lyon')
  return drawer
}

// ============================================================================
// A date-time in the operator's time zone, a stored file by the name it was
// uploaded under, and an anonymous reader's drawer (APP-PAGES-RECORD-DRAWER-
// VALUE-007, -FILE-002, -PERM-004)
//
// An activity log whose server runs with `SOVRIUM_TIMEZONE=America/New_York`, read from a browser
// in Asia/Tokyo: the drawer and the grid cell beside it print the logged instant in the OPERATOR's
// wall clock, not the browser's. A receipt uploaded as `dinner-lyon.pdf` is stored under the key
// `<uuid>-dinner-lyon.pdf`, and both print the uploaded name. With no session, a read-only drawer
// does not name a field only an admin reads.
// ============================================================================

/** The operator time zone the activity log's server runs in. */
const OPERATOR_ZONE = 'America/New_York'

/** 09:49 UTC on 23 September 2026 is 05:49 in New York and 18:49 in Tokyo. */
const LOGGED_AT = '2026-09-23T09:49:36.062Z'

const activityApp = {
  name: 'record-drawer-activity-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'receipts' }],
  tables: [
    {
      id: 1,
      name: 'activity',
      permissions: { read: 'all', create: 'authenticated', update: 'authenticated' },
      fields: [
        { name: 'summary', type: 'single-line-text' },
        { name: 'logged_at', type: 'datetime' },
        { name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
      ],
    },
  ],
  pages: [
    {
      id: 'activity',
      name: 'activity',
      path: '/activity',
      meta: { lang: 'en-US', title: 'Activity', description: 'What the automations did' },
      components: [
        {
          type: 'sheet',
          id: 'activity-entry',
          canEdit: false,
          props: { title: 'Entry' },
          dataSource: { table: 'activity' },
          recordFields: [
            { name: 'summary', type: 'single-line-text', label: 'Summary' },
            { name: 'logged_at', type: 'datetime', label: 'Logged' },
            { name: 'receipt', type: 'single-attachment', label: 'Receipt' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Boot the activity log in the operator zone, upload `dinner-lyon.pdf` through
 * the bucket API, and log one entry carrying it. Returns the stored key.
 */
async function bootActivity(
  fixtures: {
    readonly request: APIRequestContext
    readonly startServerWithSchema: (
      app: never,
      options: { env: Record<string, string> }
    ) => Promise<unknown>
    readonly createAuthenticatedUser: () => Promise<unknown>
  },
  app: unknown = activityApp
): Promise<string> {
  const { request } = fixtures
  await fixtures.startServerWithSchema(app as never, { env: { SOVRIUM_TIMEZONE: OPERATOR_ZONE } })
  await fixtures.createAuthenticatedUser()
  const upload = await request.post('/api/buckets/receipts/files', {
    multipart: {
      file: {
        name: 'dinner-lyon.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4'),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const key = ((await upload.json()) as { key: string }).key
  const created = await request.post('/api/tables/activity/records', {
    data: { summary: 'Lead captured from the website', logged_at: LOGGED_AT, receipt: key },
  })
  expect(created.status()).toBe(201)
  return key
}

/** A page in a browser context whose clock reads Tokyo time. */
async function readerInTokyo(browser: Browser, page: Page): Promise<Page> {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await browser.newContext({
    timezoneId: 'Asia/Tokyo',
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  return context.newPage()
}

/** The claims app of the PERM specs, its claims readable by anyone, signed in or not. */
const publicPermClaimsApp = {
  ...permClaimsApp,
  name: 'record-drawer-public-field-permissions-app',
  tables: permClaimsApp.tables.map((table) => ({
    ...table,
    permissions: { ...table.permissions, read: 'all' },
  })),
}

/**
 * A help desk's ticket queue: a grid and a read-only ticket drawer on one page.
 * `opened_on` is a `date`; `first_reply_due` a `datetime` the seed sets to
 * midnight UTC, as the helpdesk template's is.
 */
const ticketDeskApp = {
  name: 'record-drawer-ticket-desk-app',
  tables: [
    {
      id: 1,
      name: 'tickets',
      permissions: { read: 'all' },
      fields: [
        { name: 'subject', type: 'single-line-text' },
        { name: 'opened_on', type: 'date' },
        { name: 'first_reply_due', type: 'datetime' },
      ],
    },
  ],
  pages: [
    {
      id: 'tickets',
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-US', title: 'Tickets', description: 'The support queue' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'tickets' },
          columns: [
            { field: 'subject', label: 'Subject' },
            { field: 'opened_on', label: 'Opened' },
            { field: 'first_reply_due', label: 'First reply due' },
          ],
        },
        {
          type: 'sheet',
          id: 'tickets-drawer',
          canEdit: false,
          props: { title: 'Ticket' },
          dataSource: { table: 'tickets' },
          recordFields: [
            { name: 'subject', type: 'single-line-text', label: 'Subject' },
            { name: 'opened_on', type: 'date', label: 'Opened' },
            { name: 'first_reply_due', type: 'datetime', label: 'First reply due' },
          ],
        },
      ],
    },
  ],
} as const

/** A page in a browser context set in Paris, the operator's own zone. */
async function readerInParis(browser: Browser, page: Page): Promise<Page> {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await browser.newContext({
    timezoneId: 'Europe/Paris',
    ...(baseURL === undefined ? {} : { baseURL }),
  })
  return context.newPage()
}

/** The activity log and the public claims, on one server, for the regression. */
const activityAndClaimsApp = {
  ...activityApp,
  name: 'record-drawer-activity-and-claims-app',
  tables: [
    ...activityApp.tables,
    ...publicPermClaimsApp.tables.map((table) => ({ ...table, id: 2 })),
    ...ticketDeskApp.tables.map((table) => ({ ...table, id: 3 })),
  ],
  pages: [...activityApp.pages, ...publicPermClaimsApp.pages, ...ticketDeskApp.pages],
}

test.describe('US-PAGES-OVERLAYS-012: Record drawer values in the operator zone, files by name, anonymous readers', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-007: a read-only drawer writes a date-time as the grid writes it — date and time in the page language and the operator time zone, never the stored instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, browser, createAuthenticatedUser }) => {
      // GIVEN: an activity entry logged at 09:49 UTC on 23 September 2026, on a
      // server whose operator zone is New York, read from a browser in Tokyo
      await bootActivity({ request, startServerWithSchema, createAuthenticatedUser })
      const reader = await readerInTokyo(browser, page)
      try {
        // WHEN: the entry opens in the read-only drawer
        await reader.goto('/activity?record=1')
        const drawer = reader.getByRole('dialog', { name: 'Entry' })
        await expect(drawer.locator('[data-field="summary"]')).toHaveText(
          'Lead captured from the website'
        )

        // THEN: the logged instant reads as New York's wall clock, in English
        const logged = drawer.locator('[data-field="logged_at"]')
        await expect(logged).toHaveText('Sep 23, 2026, 5:49 AM')

        // AND: neither the stored instant nor the reader's own clock is printed
        await expect(logged).not.toContainText('2026-09-23T')
        await expect(logged).not.toContainText('6:49 PM')
      } finally {
        await reader.context().close()
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-VALUE-008: a second read-only drawer writes a date and a date-time at midnight exactly as the grid cells beside it write them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, browser }) => {
      // GIVEN: a ticket opened on 24 September 2026, its first reply due at
      // midnight UTC that day, on a server and a browser both in Paris
      await startServerWithSchema(ticketDeskApp, { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } })
      await executeQuery([
        "INSERT INTO tickets (subject, opened_on, first_reply_due) VALUES ('VPN drops every hour', '2026-09-24', '2026-09-24T00:00:00.000Z')",
      ])
      const reader = await readerInParis(browser, page)
      try {
        // WHEN (control): the reader looks at the queue
        await reader.goto('/tickets')
        const row = reader.getByRole('row').filter({ hasText: 'VPN drops every hour' })

        // THEN: the grid writes the day, and the due instant in Paris (2 am)
        await expect(row.locator('[data-field="opened_on"]')).toHaveText('Sep 24, 2026')
        await expect(row.locator('[data-field="first_reply_due"]')).toHaveText(
          'Sep 24, 2026, 2:00 AM'
        )

        // WHEN: the ticket opens in its drawer
        await reader.goto('/tickets?record=1')
        const drawer = reader.getByRole('dialog', { name: 'Ticket' })
        await expect(drawer.locator('[data-field="subject"]')).toHaveText('VPN drops every hour')

        // THEN: the drawer writes both values exactly as the grid does
        await expect(drawer.locator('[data-field="opened_on"]')).toHaveText('Sep 24, 2026')
        await expect(drawer.locator('[data-field="first_reply_due"]')).toHaveText(
          'Sep 24, 2026, 2:00 AM'
        )
        await expect(drawer).not.toContainText('T00:00:00')
      } finally {
        await reader.context().close()
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-FILE-002: a drawer names a stored file by the name it was uploaded under, never by its storage key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: an entry whose receipt was uploaded as `dinner-lyon.pdf`, stored
      // under a key the bucket prefixed to keep it unique
      const key = await bootActivity({ request, startServerWithSchema, createAuthenticatedUser })
      expect(key).toMatch(/^[0-9a-f-]{36}-dinner-lyon\.pdf$/)

      // WHEN: the entry opens in the read-only drawer
      await page.goto('/activity?record=1')
      const drawer = page.getByRole('dialog', { name: 'Entry' })
      const receipt = drawer.locator('[data-field="receipt"]')

      // THEN: the receipt is a link to the file, named as it was uploaded
      const link = receipt.getByRole('link', { name: 'dinner-lyon.pdf', exact: true })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', /dinner-lyon\.pdf/)

      // AND: the storage key's prefix is not printed
      await expect(receipt).toHaveText('dinner-lyon.pdf')
      await expect(receipt).not.toContainText(key.slice(0, 8))
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-PERM-004: with no session, a read-only drawer leaves out a field the anonymous reader may not read, while an admin sees it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a claim anyone may read, whose audit note only an admin reads
      await bootPermClaims({
        startServerWithSchema: () => startServerWithSchema(publicPermClaimsApp as never),
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        page,
      })

      // WHEN: Inès, an admin, opens it (control)
      await page.goto('/claim?record=1')
      const forAdmin = page.getByRole('dialog', { name: 'Claim' })

      // THEN: she reads all three entries
      await expect(forAdmin.locator('dt')).toHaveText(['Description', 'Cost centre', 'Audit note'])

      // WHEN: a visitor with no session opens the same claim
      await signOut()
      await page.goto('/claim?record=1')
      const forVisitor = page.getByRole('dialog', { name: 'Claim' })
      await expect(forVisitor.locator('[data-field="description"]')).toHaveText(
        'Client dinner in Lyon'
      )

      // THEN: the audit note is not in the drawer — no label, no empty value
      await expect(forVisitor.locator('dt')).toHaveText(['Description', 'Cost centre'])
      await expect(forVisitor.locator('[data-field="audit_note"]')).toHaveCount(0)
      await expect(forVisitor).not.toContainText('Audit note')
    }
  )

  // ── A drawer over a table its visitor may not read ────────────────────────
  //
  // A record-bound drawer mounts an island whose props — the fields it draws,
  // with their types and options — are written into the page. Over a table the
  // records API refuses its visitor, it must render nothing of that table, as a grid does: no
  // island, no field name, no option. A drawer over a readable table on the same page is the
  // control that the island would otherwise be there.

  test(
    'APP-PAGES-RECORD-DRAWER-PERM-005: a drawer over a table the visitor may not read renders nothing of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a task drawer every signed-in person may read, and a drawer of
      // disciplinary cases only an admin may read, on one page — neither names
      // its fields
      await startServerWithSchema(hrDrawersApp)
      await createAuthenticatedMember({ email: 'omar@hr-drawers.example' })

      // AND: the records API lists the tasks to Omar, a member, and refuses him
      // the cases
      expect((await page.request.get('/api/tables/tasks/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/cases/records')).status()).toBe(404)

      // WHEN: Omar opens the page
      const html = await (await page.request.get('/desk')).text()

      // THEN: the task drawer mounts, its fields in its props
      expect(html.match(/data-island="record-drawer"/g) ?? []).toHaveLength(1)
      expect(html).toContain('task_title')

      // AND: nothing of the cases table is named anywhere in the page
      expect(html).not.toContain('case_subject')
      expect(html).not.toContain('hearing_outcome')
      expect(html).not.toContain('Dismissal hearing')
    }
  )
})

/**
 * Two record-bound drawers on one page (APP-PAGES-RECORD-DRAWER-PERM-005):
 * `tasks` is readable by every signed-in person, `cases` by an admin alone.
 * Neither drawer lists `recordFields`, so each draws its table's fields.
 */
const hrDrawersApp = {
  name: 'hr-drawers',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'tasks',
      fields: [{ name: 'task_title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'cases',
      fields: [
        { name: 'case_subject', type: 'single-line-text' },
        {
          name: 'hearing_outcome',
          type: 'single-select',
          options: ['Formal warning', 'Dismissal hearing'],
        },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      meta: { lang: 'en-US', title: 'Desk', description: 'Team desk' },
      components: [
        { type: 'sheet', id: 'task-detail', dataSource: { table: 'tasks' } },
        { type: 'sheet', id: 'case-detail', dataSource: { table: 'cases' } },
      ],
    },
  ],
} as const

/**
 * An editable drawer saves no row the read rule hides from its reader
 * (`APP-PAGES-RECORD-DRAWER-EDIT-009`).
 *
 * The read rule governs updates as well as reads. A court registry hides sealed
 * files from members and freezes frozen ones; members may update the registry.
 * A drawer addressed to a sealed id offers no editor
 * (`APP-PAGES-RECORD-DRAWER-EDIT-010`), so the save is reached the only way
 * open: the
 * drawer is opened on a file its reader may read, and the file is sealed (or
 * deleted) while the drawer is open, before Save.
 */
const courtDrawerApp = {
  name: 'court-registry',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'court_files',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'clearance', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'clearance', operator: 'neq' as const, value: 'sealed' } },
        write: { when: { field: 'clearance', operator: 'neq' as const, value: 'frozen' } },
      },
    },
  ],
  pages: [
    {
      name: 'files',
      path: '/files',
      meta: { lang: 'en-US', title: 'Files', description: 'Court files' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'court_files' },
          columns: [{ field: 'title' }],
          onRowClick: { action: 'openSheet' as const, component: 'file-detail' },
        },
        {
          type: 'sheet' as const,
          id: 'file-detail',
          role: 'region',
          props: { title: 'Court file' },
          dataSource: { table: 'court_files' },
          recordFields: [{ name: 'title', type: 'single-line-text' as const }],
        },
      ],
    },
  ],
} as const

const SEED_DRAWER_COURT_FILES =
  "INSERT INTO court_files (id, title, clearance) VALUES (100, 'Harbor lease dispute', 'open'), (101, 'Witness protection order', 'sealed')"

/**
 * Open the drawer on a file its reader may read, type a new title, let `meanwhile`
 * change the stored row while the drawer is open, then save.
 */
const retitleFromOpenDrawer = async (
  page: Page,
  id: number,
  title: string,
  meanwhile: () => Promise<unknown> = async () => undefined
): Promise<void> => {
  const drawer = page.getByRole('region', { name: 'Court file' })
  await page.goto(`/files?record=${id}`)
  await expect(page.locator('table')).toContainText('Harbor lease dispute')
  const titleBox = drawer.getByRole('textbox', { name: 'title' })
  await expect(titleBox).not.toHaveValue('')
  await titleBox.fill(title)
  await meanwhile()
  await drawer.getByRole('button', { name: /save/i }).click()
}

test.describe('US-PAGES-OVERLAYS-012: an editable drawer saves only rows its reader may read', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-009: saving an editable drawer whose row the read rule hid from its reader while it was open fails as on a deleted row, and the row keeps its value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: three open court files, and Théo, a member who may update files
      await startServerWithSchema(courtDrawerApp)
      await executeQuery(SEED_DRAWER_COURT_FILES)
      await executeQuery(
        "INSERT INTO court_files (id, title, clearance) VALUES (102, 'Fishing quota appeal', 'open'), (103, 'Port authority tender', 'open')"
      )
      await createAuthenticatedMember({ email: 'theo@registry.example' })
      const drawer = page.getByRole('region', { name: 'Court file' })

      // AND (control): saving an open file from its drawer retitles it
      await retitleFromOpenDrawer(page, 100, 'Harbor lease dispute (appeal)')
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT title FROM court_files WHERE id = 100')).rows[0]?.title
        )
        .toBe('Harbor lease dispute (appeal)')

      // AND (control): saving a drawer whose file was deleted while it was open fails, and says so
      await retitleFromOpenDrawer(page, 102, 'Fishing quota appeal (lifted)', () =>
        executeQuery('DELETE FROM court_files WHERE id = 102')
      )
      await expect(
        drawer.getByText('You can’t change this record, or it no longer exists.')
      ).toBeVisible()

      // WHEN: Théo saves a drawer whose file was sealed while it was open
      await retitleFromOpenDrawer(page, 103, 'Port authority tender (lifted)', () =>
        executeQuery("UPDATE court_files SET clearance = 'sealed' WHERE id = 103")
      )

      // THEN: the save fails, as on the deleted file
      await expect(
        drawer.getByText('You can’t change this record, or it no longer exists.')
      ).toBeVisible()

      // AND: the sealed file keeps its title
      const rows = await executeQuery('SELECT title FROM court_files WHERE id = 103')
      expect(rows.rows[0]?.title).toBe('Port authority tender')
    }
  )
})

/**
 * A drawer addressed to a record it cannot show says so, and says it the same
 * way whether the record does not exist or its reader may not read it
 * (`APP-PAGES-RECORD-DRAWER-EDIT-010`).
 *
 * In both cases the drawer offers no box to type in and no Save.
 */
const drawerStateOf = async (page: Page, id: number) => {
  const drawer = page.getByRole('region', { name: 'Court file' })
  await page.goto(`/files?record=${id}`)
  await expect(page.locator('table')).toContainText('Harbor lease dispute')
  await expect(drawer).toBeVisible()
  return drawer
}

test.describe('US-PAGES-OVERLAYS-012: a drawer on a record it cannot show says so, the same way for a missing and a hidden one', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-010: a drawer addressed to a missing record shows a not-found state with nothing to edit, and shows the same state for a record its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an open and a sealed court file, and Théo, a member who may update files
      await startServerWithSchema(courtDrawerApp)
      await executeQuery(SEED_DRAWER_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })

      // AND (control): addressed to the open file, the drawer offers its title to edit
      const open = await drawerStateOf(page, 100)
      await expect(open.getByRole('textbox', { name: 'title' })).toHaveValue('Harbor lease dispute')

      // WHEN: the drawer is addressed to a file that does not exist
      const missing = await drawerStateOf(page, 999)

      // THEN: it offers nothing to edit and nothing to save
      await expect(missing.getByRole('textbox')).toHaveCount(0)
      await expect(missing.getByRole('button', { name: /save/i })).toHaveCount(0)
      const missingText = await missing.innerText()

      // WHEN: it is addressed to the sealed file
      const sealed = await drawerStateOf(page, 101)

      // THEN: it shows exactly the missing file's state
      await expect(sealed.getByRole('textbox')).toHaveCount(0)
      await expect(sealed.getByRole('button', { name: /save/i })).toHaveCount(0)
      await expect(sealed).toHaveText(missingText, { useInnerText: true })
    }
  )
})

const ENGAGEMENT_RECORD = '**/api/tables/engagements/records/1'

// ============================================================================
// A footer action can close its drawer (APP-PAGES-RECORD-DRAWER-011)
//
// A record drawer's footer action may set `onSuccess.close`: once its request
// succeeds the drawer closes on the list, after the toast. A refused request
// closes nothing and leaves the drawer on its record.
// ============================================================================

/** The claims list, whose detail drawer approves the claim from its footer and closes. */
const approveClaimsApp = {
  ...claimsApp,
  pages: [
    claimsPage('/approve', [
      claimsGrid('claim-approve'),
      claimDetail('claim-approve', {
        actions: [
          {
            label: 'Approve',
            action: {
              type: 'fetch',
              method: 'PATCH',
              url: '/api/tables/claims/records/$record.id',
              body: { status: 'Approved' },
              onSuccess: { type: 'toast', message: 'Claim approved', close: true },
              onError: {
                type: 'toast',
                variant: 'destructive',
                message: 'The claim could not be approved',
              },
            },
          },
        ],
      }),
    ]),
  ],
} as const

/** Boot the approval page with Léa Morel's claim, signed in as her. */
async function bootApprovals(
  startServerWithSchema: (app: typeof approveClaimsApp) => Promise<unknown>,
  createAuthenticatedUser: (data: { email: string; name: string }) => Promise<{
    user: { id: string }
  }>,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<void> {
  await startServerWithSchema(approveClaimsApp)
  const { user } = await createAuthenticatedUser({
    email: 'lea.morel@halden.example',
    name: 'Léa Morel',
  })
  await executeQuery(CLAIM_ROWS(user.id))
}

test.describe('US-PAGES-OVERLAYS-012: a footer action that closes its drawer', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-011: a footer action whose onSuccess sets close closes the record drawer once its request succeeds, and a refused request leaves it open on its record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's claim open in its detail drawer, from the list, the first
      // approval about to be refused
      await bootApprovals(startServerWithSchema, createAuthenticatedUser, executeQuery)
      const patches: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'PATCH') patches.push(new URL(request.url()).pathname)
      })
      const refusal = await holdRequests(page, '**/api/tables/claims/records/1', {
        method: 'PATCH',
        answer: { status: 409, body: { message: 'The claim is already being reviewed' } },
      })
      await page.goto('/approve')
      await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer).toContainText('Client dinner in Lyon')

      // WHEN: the reviewer approves it and the server refuses
      await drawer.getByRole('button', { name: 'Approve' }).click()
      await expect.poll(() => patches).toEqual(['/api/tables/claims/records/1'])
      refusal.release()

      // THEN: the drawer stays open on the claim, which is unchanged
      await expect(drawer.getByRole('button', { name: 'Approve' })).toBeEnabled()
      await expect(drawer).toContainText('Client dinner in Lyon')
      const refused = await (await page.request.get('/api/tables/claims/records/1')).json()
      expect(refused.fields.status).toBe('Pending')

      // WHEN: the reviewer approves it again and the server accepts
      await page.unroute('**/api/tables/claims/records/1')
      await drawer.getByRole('button', { name: 'Approve' }).click()

      // THEN: the claim is approved and the drawer closes on the list
      await expect
        .poll(
          async () =>
            (await (await page.request.get('/api/tables/claims/records/1')).json()).fields.status
        )
        .toBe('Approved')
      await expect(drawer).toBeHidden()
      await expect(page.getByTestId('claims-grid')).toBeVisible()
    }
  )
})

// ============================================================================
// The drawer's in-flight word follows the page language (APP-PAGES-RECORD-
// DRAWER-EDIT-012)
//
// On a French page the drawer's Save reads the page's language at rest and in flight, as the grid's
// own row action does.
// ============================================================================

/** A French job board whose drawer edits a job's title. */
const frenchJobsApp = {
  name: 'record-drawer-french-pending-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
  },
  tables: [
    {
      id: 1,
      name: 'jobs',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      id: 'jobs',
      name: 'jobs',
      path: '/jobs',
      meta: { lang: 'fr-FR', title: 'Chantiers', description: 'Les chantiers en cours' },
      components: [
        {
          type: 'sheet',
          id: 'job-detail',
          props: { title: 'Chantier' },
          dataSource: { table: 'jobs' },
          recordFields: [{ name: 'title', type: 'single-line-text', label: 'Intitulé' }],
        },
      ],
    },
  ],
} as const

/** A French CRM whose company drawer lists its contacts and adds one from there. */
const frenchCrmApp = {
  name: 'record-drawer-french-related-app',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
  },
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'contacts',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'role', type: 'single-line-text' },
        {
          id: 3,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'companies',
      name: 'companies',
      path: '/companies',
      meta: { lang: 'fr-FR', title: 'Entreprises', description: 'Les entreprises suivies' },
      components: [
        {
          type: 'sheet',
          id: 'company-detail',
          role: 'region',
          props: { title: 'Fiche entreprise' },
          dataSource: { table: 'companies' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Nom' }],
          related: [
            {
              label: 'Contacts',
              table: 'contacts',
              field: 'company',
              columns: [
                { field: 'name', label: 'Nom' },
                { field: 'role', label: 'Fonction' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-012: Record drawer in flight on a French page', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-012: on a French page the drawer Save in flight reads Enregistrement…, never Saving…',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: one job, an admin, and the save of that job held at a gate
      await startServerWithSchema(frenchJobsApp)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO jobs (id, title) VALUES (1, 'Rénovation cuisine Moreau')")
      await page.goto('/jobs?record=1')
      const drawer = page.getByRole('dialog', { name: 'Chantier' })
      const title = drawer.getByRole('textbox', { name: 'Intitulé' })
      await expect(title).toHaveValue('Rénovation cuisine Moreau')
      const held = await holdRequests(page, '**/api/tables/jobs/records/1', { method: 'PATCH' })
      const save = drawer.getByRole('button', { name: /^(Enregistrer|Enregistrement…|Saving…)$/ })
      // CONTROL: before any edit the Save reads the French rest label and stays
      // disabled, since nothing differs yet from what loaded
      await expect(save).toHaveText('Enregistrer')
      await expect(save).toBeDisabled()

      // WHEN: the reader renames the job
      await title.fill('Rénovation cuisine et salle de bain Moreau')
      // CONTROL: the edit wakes the Save, at rest under its French label, so the
      // page language reached the drawer
      await expectAtRest(save, 'Enregistrer')

      // WHEN: they save
      await save.click()

      // THEN: the Save in flight reads the French built-in word
      await expectInFlight(save, 'Enregistrement…')
      // The label turns before the write code is loaded and the request sent:
      // wait for the request to reach the gate
      await expect.poll(() => held.count()).toBe(1)
      held.release()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-013: a related record being created from a drawer holds its Save in flight, and a second press creates nothing more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Lumen Conseil open in its drawer, a contact being added, and the
      // create request held at a gate
      await startServerWithSchema(frenchCrmApp)
      await executeQuery("INSERT INTO companies (id, name) VALUES (1, 'Lumen Conseil')")
      await page.goto('/companies?record=1')
      const contacts = page
        .getByRole('region', { name: 'Fiche entreprise' })
        .getByRole('region', { name: 'Contacts' })
      await contacts.getByRole('button', { name: 'Nouvel enregistrement' }).click()
      await contacts.getByLabel('Nom').fill('Inès Garnier')
      await contacts.getByLabel('Fonction').fill('Responsable achats')
      const held = await holdRequests(page, /\/api\/tables\/contacts\/records$/)
      const save = contacts.locator('form button[type="submit"]')
      // CONTROL: the Save is at rest before the press
      await expectAtRest(save, 'Enregistrer')

      // WHEN: they press Save, then press it again while the create is on its way
      await save.click()
      await expectInFlight(save, 'Enregistrement…')
      await pressAgain(page, save)

      // THEN: one create left the page
      // The label turns before the write code is loaded and the request sent:
      // wait for the request to reach the gate
      await expect.poll(() => held.count()).toBe(1)

      // WHEN: the server answers
      held.release()

      // THEN: the new contact is listed, and stored once
      await expect(contacts.getByRole('row', { name: /Inès Garnier/ })).toBeVisible()
      const stored = await executeQuery(
        "SELECT count(*) AS n FROM contacts WHERE name = 'Inès Garnier'"
      )
      expect(Number((stored.rows[0] as { readonly n: number | string }).n)).toBe(1)
      expect(held.count()).toBe(1)
    }
  )
})

// ============================================================================
// A footer action wears the variant it declares (APP-PAGES-RECORD-DRAWER-015)
//
// A drawer footer action takes the `button` component's `variant`, so a destructive "Reject" does
// not look like a neutral "Close". The reference below is a `button` of the same variant on the
// same page, so the spec asks for "the look a button of that variant has" and never for a class
// string.
// ============================================================================

/** The claims list, whose detail drawer rejects, approves or files a claim from its footer. */
const variantClaimsApp = {
  ...claimsApp,
  pages: [
    claimsPage('/variants', [
      { type: 'button', variant: 'destructive', content: 'Destructive reference' },
      { type: 'button', variant: 'default', content: 'Default reference' },
      { type: 'button', variant: 'outline', content: 'Outline reference' },
      claimsGrid('claim-variants'),
      claimDetail('claim-variants', {
        actions: [
          {
            label: 'Reject',
            variant: 'destructive',
            action: {
              type: 'fetch',
              method: 'PATCH',
              url: '/api/tables/claims/records/$record.id',
              body: { status: 'Rejected' },
            },
          },
          {
            label: 'Approve',
            variant: 'default',
            action: {
              type: 'fetch',
              method: 'PATCH',
              url: '/api/tables/claims/records/$record.id',
              body: { status: 'Approved' },
            },
          },
          {
            label: 'File for later',
            action: {
              type: 'fetch',
              method: 'PATCH',
              url: '/api/tables/claims/records/$record.id',
              body: { status: 'Pending' },
            },
          },
        ],
      }),
    ]),
  ],
} as const

/** The paint that tells one button variant from another, once its transitions settle. */
const buttonPaint = async (button: Locator): Promise<string> => {
  await expect(button).toBeVisible()
  return button.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished))
    const style = getComputedStyle(element)
    return `background ${style.backgroundColor} / text ${style.color} / border ${style.borderTopColor}`
  })
}

test.describe('US-PAGES-OVERLAYS-012: a footer action wears its declared variant', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-015: a drawer footer action declaring a variant is drawn as a button of that variant, and one declaring none keeps the outline look',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Léa's claim, and a page holding a destructive, a default and an
      // outline button beside the claims list
      await startServerWithSchema(variantClaimsApp)
      const { user } = await createAuthenticatedUser({
        email: 'lea.morel@halden.example',
        name: 'Léa Morel',
      })
      await executeQuery(CLAIM_ROWS(user.id))
      await page.goto('/variants')
      const destructiveReference = await buttonPaint(
        page.getByRole('button', { name: 'Destructive reference' })
      )
      const defaultReference = await buttonPaint(
        page.getByRole('button', { name: 'Default reference' })
      )
      const outlineReference = await buttonPaint(
        page.getByRole('button', { name: 'Outline reference' })
      )
      // (oracle: the three variants really paint differently on this page)
      expect(new Set([destructiveReference, defaultReference, outlineReference]).size).toBe(3)

      // WHEN: the reviewer opens the claim's drawer from the list
      await page.getByTestId('claims-grid').getByText('Client dinner in Lyon').click()
      const drawer = page.getByRole('dialog', { name: 'Claim' })
      await expect(drawer).toContainText('Client dinner in Lyon')

      // THEN: "Reject" is drawn as the destructive button is
      expect(await buttonPaint(drawer.getByRole('button', { name: 'Reject' }))).toBe(
        destructiveReference
      )

      // AND: "Approve" is drawn as the default, filled button is
      expect(await buttonPaint(drawer.getByRole('button', { name: 'Approve' }))).toBe(
        defaultReference
      )

      // AND: "File for later", declaring no variant, keeps the outline look —
      // never the filled one
      const neutral = await buttonPaint(drawer.getByRole('button', { name: 'File for later' }))
      expect(neutral).toBe(outlineReference)
      expect(neutral).not.toBe(defaultReference)
    }
  )
})

// ============================================================================
// An empty read-only value reads as the muted dash (APP-PAGES-RECORD-DRAWER-LABELS-005)
//
// A blank span would leave an empty one-to-many `Quotes` relation beside a `Quotes` count of 0
// reading « Quotes Quotes 0 » — a heading printed twice. A drawer that derives its fields from the
// table (no `recordFields`) draws an empty read-only value as the grid's muted em-dash.
// ============================================================================
const clientQuotesApp = {
  name: 'record-drawer-empty-reading-app',
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'quotes',
          type: 'relationship',
          relatedTable: 'quotes',
          relationType: 'one-to-many',
          reciprocalField: 'client',
        },
        {
          name: 'quote_count',
          type: 'rollup',
          relationshipField: 'quotes',
          relatedField: 'number',
          aggregation: 'count',
        },
      ],
    },
    {
      id: 2,
      name: 'quotes',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'number', type: 'single-line-text' },
        {
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'clients',
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-US', title: 'Clients', description: 'Clients and their quotes' },
      components: [
        {
          type: 'sheet',
          id: 'client-detail',
          canEdit: false,
          props: { title: '$record.name' },
          dataSource: { table: 'clients' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-012: an empty read-only value reads as the dash', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-LABELS-005: in a drawer that derives its fields, an empty read-only value — an empty one-to-many relation — reads as the muted em-dash, never an empty span',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two clients — Maison Leclerc with one quote, Atelier Brun with none
      await startServerWithSchema(clientQuotesApp)
      await executeQuery([
        "INSERT INTO clients (name) VALUES ('Maison Leclerc'), ('Atelier Brun')",
        "INSERT INTO quotes (number, client) VALUES ('DV-2026-0124', 1)",
      ])

      // WHEN: the read-only drawer opens on Atelier Brun
      await page.goto('/clients?record=2')
      const drawer = page.getByRole('dialog', { name: 'Atelier Brun' })
      await expect(drawer).toBeVisible()

      // THEN: the empty Quotes relation reads the em-dash, not nothing
      const quotes = drawer.locator('[data-field="quotes"]')
      await expect(quotes).toHaveCount(1)
      await expect(quotes).toContainText('—')
      const dash = quotes.locator('span', { hasText: /^—$/ })
      await expect(dash).toHaveCount(1)
      await expect(dash).toHaveClass(/(^|\s)text-muted-foreground(\s|$)/)

      // AND (control): the count beside it still reads 0
      await expect(drawer.locator('[data-field="quote_count"]')).toContainText('0')

      // AND (control): a client with a quote shows it, not the dash
      await page.goto('/clients?record=1')
      const leclerc = page.getByRole('dialog', { name: 'Maison Leclerc' })
      await expect(leclerc.locator('[data-field="quotes"]')).toContainText('DV-2026-0124')
      await expect(leclerc.locator('[data-field="quotes"]')).not.toContainText('—')
    }
  )
})

// ============================================================================
// A related record created from a drawer is typed like the drawer
// (APP-PAGES-RECORD-DRAWER-EDIT-015, -EDIT-016)
//
// Every column of that inline form is a column of the related table, and the editable drawer draws
// each column type with its own control; the inline create draws the same ones, and a refusal the
// server pins to a field is said on that field.
// ============================================================================

/** A pipeline whose deal drawer lists its tasks and adds one from there. */
const dealTasksApp = {
  name: 'record-drawer-deal-tasks-app',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'tasks',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due', type: 'date' },
        {
          id: 3,
          name: 'status',
          type: 'status',
          options: [{ value: 'To do' }, { value: 'Waiting' }, { value: 'Done' }],
        },
        { id: 4, name: 'hours', type: 'number' },
        { id: 5, name: 'reference', type: 'single-line-text', unique: true },
        {
          id: 6,
          name: 'deal',
          type: 'relationship',
          relatedTable: 'deals',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'deals',
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'The open pipeline' },
      components: [
        {
          type: 'sheet',
          id: 'deal-detail',
          props: { title: 'Deal' },
          dataSource: { table: 'deals' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Deal' }],
          related: [
            {
              label: 'Tasks',
              table: 'tasks',
              field: 'deal',
              columns: [
                { field: 'title', label: 'Task' },
                { field: 'due', label: 'Due' },
                { field: 'status', label: 'Status' },
                { field: 'hours', label: 'Hours' },
                { field: 'reference', label: 'Reference' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Open the Harbor renewal deal and the Tasks section's inline create form. */
async function openTaskCreate(fixtures: {
  readonly page: Page
  readonly startServerWithSchema: (app: typeof dealTasksApp) => Promise<unknown>
  readonly executeQuery: (sql: string | string[]) => Promise<unknown>
  readonly seed?: readonly string[]
}): Promise<Locator> {
  await fixtures.startServerWithSchema(dealTasksApp)
  await fixtures.executeQuery([
    "INSERT INTO deals (id, name) VALUES (1, 'Harbor renewal')",
    ...(fixtures.seed ?? []),
  ])
  await fixtures.page.goto('/deals?record=1')
  const tasks = fixtures.page
    .getByRole('dialog', { name: 'Deal' })
    .getByRole('region', { name: 'Tasks' })
  await tasks.getByRole('button', { name: 'New record' }).click()
  const form = tasks.locator('form')
  await expect(form).toBeVisible()
  return form
}

/** The task rows stored for the Harbor renewal deal. */
const STORED_TASKS =
  'SELECT title, due::text AS due, status, hours::float AS hours, reference, deal FROM tasks WHERE deal = 1 ORDER BY id'

test.describe('US-PAGES-OVERLAYS-012: a related record created from a drawer is typed like the drawer', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-015: a related record created from a drawer draws each column with the control the editable drawer draws for its type, and stores the typed values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the Harbor renewal deal open in its drawer, a task being added
      // from its Tasks section
      const form = await openTaskCreate({ page, startServerWithSchema, executeQuery })

      // THEN: each column draws the control its type calls for — the same
      // control the editable drawer draws (a date typed in the page's format,
      // a select of the status options, a number input), never a text box
      const drawn: Record<string, unknown> = {}
      for (const name of ['title', 'due', 'status', 'hours', 'reference']) {
        // A choice is the Select: its control is the combobox, its value a named hidden input
        const control =
          name === 'status'
            ? form.getByRole('combobox', { name: 'Status' })
            : form.locator(`[name="${name}"]`).first()
        await expect(control, name).toBeAttached()
        drawn[name] = await control.evaluate((element) => ({
          element: element.tagName.toLowerCase(),
          type: element.getAttribute('type'),
          component: element.getAttribute('data-component-type'),
        }))
      }
      expect(drawn).toEqual({
        title: { element: 'input', type: 'text', component: 'input' },
        due: { element: 'input', type: 'text', component: 'date-picker' },
        status: { element: 'button', type: 'button', component: 'select' },
        hours: { element: 'input', type: 'number', component: 'number-input' },
        reference: { element: 'input', type: 'text', component: 'input' },
      })

      // AND: the status offers its declared options, and nothing a reader
      // could mistype
      const status = form.getByRole('combobox', { name: 'Status' })
      expect(
        (await optionsOf(status)).filter((label) => ['To do', 'Waiting', 'Done'].includes(label))
      ).toEqual(['To do', 'Waiting', 'Done'])

      // WHEN: they fill the task — the due day in the page's own format — and save
      await form.getByLabel('Task').fill('Send the renewal proposal')
      await form.getByLabel('Due').fill('11/30/2026')
      await chooseOption(status, 'Waiting')
      await form.getByLabel('Hours').fill('3')
      await form.getByLabel('Reference').fill('HR-101')
      await form.locator('button[type="submit"]').click()

      // THEN: the new task is listed in the section, and stored with each value
      // in its column's own kind, linked to the deal
      const tasks = page
        .getByRole('dialog', { name: 'Deal' })
        .getByRole('region', { name: 'Tasks' })
      await expect(tasks.getByRole('row', { name: /Send the renewal proposal/ })).toBeVisible()
      await expect
        .poll(async () => ((await executeQuery(STORED_TASKS)) as { rows: unknown[] }).rows)
        .toEqual([
          {
            title: 'Send the renewal proposal',
            due: '2026-11-30',
            status: 'Waiting',
            hours: 3,
            reference: 'HR-101',
            deal: 1,
          },
        ])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-EDIT-016: a related record the server refuses on one field keeps its form open and says why on that field, never only that the record could not be created',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the deal already holds task HR-101 — a reference is unique — and
      // a second task is being added from the drawer
      const form = await openTaskCreate({
        page,
        startServerWithSchema,
        executeQuery,
        seed: [
          "INSERT INTO tasks (title, reference, deal) VALUES ('Book the kickoff call', 'HR-101', 1)",
        ],
      })

      // WHEN: they give the new task the reference already taken, and save
      await form.getByLabel('Task').fill('Send the renewal proposal')
      await form.getByLabel('Reference').fill('HR-101')
      await form.locator('button[type="submit"]').click()

      // THEN: the form stays open with what they typed, and the Reference
      // control is marked refused, described by the server's reason
      await expect(form).toBeVisible()
      const reference = form.getByLabel('Reference')
      await expect(reference).toHaveValue('HR-101')
      await expect(reference).toHaveAttribute('aria-invalid', 'true')
      const describedBy = await reference.getAttribute('aria-describedby')
      expect(describedBy, 'the refused control names the line saying why').not.toBeNull()
      const reason = form.locator(`[id="${describedBy ?? ''}"]`)
      await expect(reason).toBeVisible()
      await expect(reason).not.toBeEmpty()

      // AND: the generic line alone is not the answer
      await expect(form.getByText('The record could not be created.', { exact: true })).toHaveCount(
        0
      )

      // AND: nothing was written
      expect(((await executeQuery(STORED_TASKS)) as { rows: unknown[] }).rows).toEqual([
        {
          title: 'Book the kickoff call',
          due: null,
          status: null,
          hours: null,
          reference: 'HR-101',
          deal: 1,
        },
      ])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-016: a footer action that runs an automation runs it on the record the sheet shows, and its message reads the run that answered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an order sheet whose footer resends the order to the warehouse,
      // through a manual automation that notes the order it was started on
      await startServerWithSchema(warehouseDeskApp)
      await executeQuery("INSERT INTO orders (id, order_ref) VALUES (1, 'BC-1034')")

      // WHEN: the reader opens order BC-1034 and presses Resend to warehouse
      await page.goto('/orders?record=1')
      const sheet = page.getByRole('region', { name: 'Order' })
      await expect(sheet.getByRole('textbox', { name: 'Order' })).toHaveValue('BC-1034')
      const started = page.waitForRequest((request) =>
        request.url().includes('/api/automations/resend-to-warehouse/')
      )
      await sheet.getByRole('button', { name: 'Resend to warehouse' }).click()

      // THEN: the automation is started, on that order
      await started
      await expect
        .poll(async () => (await executeQuery('SELECT note FROM warehouse_log')).rows)
        .toEqual([{ note: 'resent BC-1034' }])

      // AND: its message names the run and how it ended, no placeholder left empty
      const toast = page.getByText(/^Resent: run \S+, completed$/)
      await expect(toast).toBeVisible()
    }
  )
})
