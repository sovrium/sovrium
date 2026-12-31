/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for resolving a choice control's options from a SYSTEM endpoint.
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts
 * Source: src/domain/models/app/pages/components/component-types/data/table/columns.ts — `editSelect.optionsSource`
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * A `dataSource` offers a TABLE's rows. The values a control most often needs to offer are not rows
 * of a table: the roles a caller may assign are `assignableRoleNames(app)` — the built-ins, the
 * admin tier names, and every name the operator declared in `app.auth.roles[]` — computed from the
 * auth config and stored in no table at all. Automation names, agent names and table names are the
 * same shape.
 *
 * A hardcoded list of the built-in names, on an app that declares its own roles, may share no
 * member with them: a control offering nothing the operator can pick, which is why `-002` asserts
 * the DECLARED role is there and `-003` asserts the endpoint never reached the browser.
 *
 * NOT COVERED HERE: publishing the chosen value onto the shared-filter bus, which is a primitive of
 * its own.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Roles Admin' }

/**
 * An app declaring a role the built-ins do not contain, so a picker resolved
 * from the endpoint is distinguishable from one hardcoded to the built-ins.
 */
const roleSourceApp = {
  name: 'select-system-option-source-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'field-engineer', level: 40 }],
  },
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'role', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'members',
      name: 'members',
      path: '/members',
      meta: { lang: 'en-US', title: 'Members', description: 'Members and their roles' },
      components: [
        {
          type: 'select',
          props: { id: 'role-filter', label: 'Filter by role' },
          dataSource: {
            system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
            valueKey: 'name',
            labelKey: 'name',
          },
        },
        {
          type: 'table',
          props: { id: 'members-grid' },
          dataSource: { table: 'members' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'role', label: 'Role' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Change role',
                  action: { type: 'fetch', method: 'POST', url: '/api/auth/admin/set-role' },
                  editSelect: {
                    field: 'role',
                    label: 'Role',
                    optionsSource: {
                      system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
                      valueKey: 'name',
                      labelKey: 'name',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Two tables whose `status` fields declare DIFFERENT options, so a control
 * resolved from one is distinguishable from a control resolved from the other,
 * and both are distinguishable from a list read off the rows: `tickets` holds
 * no row in `blocked` and `bugs` holds no row at all.
 */
const statusTables = [
  {
    id: 1,
    name: 'tickets',
    fields: [
      { name: 'subject', type: 'single-line-text' },
      {
        name: 'status',
        type: 'status',
        options: [
          { value: 'open', label: 'Open', color: '#3B82F6' },
          { value: 'blocked', label: 'Blocked', color: '#EF4444' },
          { value: 'done', label: 'Done', color: '#22C55E' },
        ],
      },
      { name: 'internal_note', type: 'single-line-text' },
    ],
  },
  {
    id: 2,
    name: 'bugs',
    fields: [
      { name: 'title', type: 'single-line-text' },
      {
        name: 'status',
        type: 'single-select',
        options: ['triage', { value: 'fixing', label: 'Being fixed' }, 'shipped'],
      },
    ],
  },
] as const

/** A facet over one named table, and one over whichever table the address names. */
const optionsFromApp = {
  name: 'select-options-from-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: statusTables,
  pages: [
    {
      id: 'tickets',
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-US', title: 'Tickets', description: 'Tickets by status' },
      components: [
        {
          type: 'select',
          props: { id: 'status-facet', label: 'Status' },
          emptyOption: { label: 'Any status' },
          optionsFrom: { table: 'tickets', field: 'status' },
        },
      ],
    },
    {
      id: 'records',
      name: 'records',
      path: '/records/:table',
      meta: { lang: 'en-US', title: 'Records', description: 'Records of the named table' },
      components: [
        {
          type: 'select',
          props: { id: 'route-facet', label: 'Status' },
          emptyOption: { label: 'Any status' },
          optionsFrom: { table: '$param.table', field: 'status' },
        },
      ],
    },
  ],
} as const

/**
 * A contacts page in two languages whose status facet, over a field's declared
 * options, has a `$t:` key for its prompt (`-015`): the shape the
 * `data-table-toolbar` library block installs above a grid.
 */
const bilingualFacetApp = {
  name: 'bilingual-status-facet-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'field.status': 'Status' },
      fr: { 'field.status': 'Statut' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'contacts',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'status',
          type: 'single-select',
          options: ['prospect', 'customer'],
        },
      ],
    },
  ],
  pages: [
    {
      id: 'contacts',
      name: 'contacts',
      path: '/contacts',
      meta: { title: 'Contacts', description: 'Everyone we deal with' },
      components: [
        {
          type: 'select',
          props: {
            id: 'status-facet',
            placeholder: '$t:field.status',
            'aria-label': '$t:field.status',
          },
          multiple: true,
          optionsFrom: { table: 'contacts', field: 'status' },
          publishes: { bindTo: 'contacts-filter', field: 'status', operator: 'in' },
        },
        {
          type: 'table',
          props: { id: 'contacts-grid' },
          dataSource: { table: 'contacts', bindTo: 'contacts-filter', sharedFilter: {} },
          columns: [{ field: 'name' }, { field: 'status' }],
        },
      ],
    },
  ],
} as const

/**
 * The options-from app booted AFTER the role picker in the regression: the same
 * database is reused, so the picker's populated `members` table stays declared
 * and the status tables take ids of their own rather than taking over its id.
 */
const beside = <T extends object>(tables: readonly T[]) => ({
  ...optionsFromApp,
  tables: [
    roleSourceApp.tables[0],
    ...tables.map((table, index) => ({ ...table, id: 11 + index })),
  ],
})

/*
 * HOW THE OFFERED OPTIONS ARE READ. The server draws each `select` as a native
 * `<select>`, and its island replaces it a few hundred milliseconds after load
 * with a listbox whose options exist only while it is open. Counting
 * `#control option` therefore passes only when the check lands before the
 * island mounts, and an empty list after it proves nothing. So an offer is read
 * one of two ways, never off the live DOM:
 *   - what the SERVER offered a reader: the options of the control in the page
 *     the server answered to that reader's own request (who is offered what,
 *     which values are submitted, in which order);
 *   - what the READER sees: the island mounted, the control opened, the
 *     listbox read, as a person picking a value does.
 */

/** One option of a control, as the server drew it: the value it submits and its label. */
interface ServedOption {
  readonly value: string
  readonly label: string
}

/**
 * The page at `path` as the server answers it to the current reader, and the
 * options it drew for the control `#id`, in order, the unset row left out.
 */
const servedOptions = async (
  page: Page,
  path: string,
  id: string
): Promise<{ readonly html: string; readonly options: readonly ServedOption[] }> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  const options = await page.evaluate(
    ([markup, selector]) =>
      [...new DOMParser().parseFromString(markup, 'text/html').querySelectorAll(selector)].map(
        (option) => ({
          value: option.getAttribute('value') ?? '',
          label: (option.textContent ?? '').trim(),
        })
      ),
    [html, `#${id} option`] as const
  )
  return { html, options: options.filter((option) => option.value !== '') }
}

/**
 * The labels the reader is offered once the control named `name` is open, in
 * order, the unset row included. It waits for a first option to show, so it
 * never answers before the listbox is drawn.
 */
const openedLabels = async (page: Page, name: string): Promise<readonly string[]> => {
  await waitForIslandReady(page, '[data-island="select"]')
  await page.getByRole('combobox', { name, exact: true }).click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const labels = (await listbox.getByRole('option').allTextContents()).map((label) => label.trim())
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return labels
}

/** The tickets page with one facet naming `field` of `tickets`. */
const facetOn = (field: string) => ({
  name: 'options-from-field-app',
  // No auth here: the tables say outright that a visitor reads them.
  tables: statusTables.map((table) => ({
    ...table,
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  })),
  pages: [
    {
      id: 'tickets',
      name: 'tickets',
      path: '/tickets',
      meta: { lang: 'en-US', title: 'Tickets', description: 'Tickets' },
      components: [
        {
          type: 'select',
          props: { id: 'facet', label: 'Facet' },
          optionsFrom: { table: 'tickets', field },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-FORM-CONTROLS-SELECT-OPTION-SOURCE: select option source', () => {
  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-001: a select resolves its options from the endpoint rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a select bound to the roles endpoint rather than to a table
      await startServerWithSchema(roleSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/members')

      // THEN: opened, the control offers the built-in roles it read from the
      // endpoint. Whole labels are compared, because `admin` is a substring of
      // `admin-editor` and `admin-viewer`, which the assignable set also holds.
      const offered = await openedLabels(page, 'Filter by role')
      expect(offered).toContain('admin')
      expect(offered).toContain('member')

      // AND: the server drew them as options submitting the role names
      const served = await servedOptions(page, '/members', 'role-filter')
      expect(served.options).toContainEqual({ value: 'admin', label: 'admin' })
      expect(served.options).toContainEqual({ value: 'member', label: 'member' })
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-002: the operator OWN declared role is offered, which a built-in list could not reach',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring `field-engineer`, which is in no built-in list
      await startServerWithSchema(roleSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/members')

      // THEN: the declared role is pickable. This is the whole assertion — a hardcoded picker may
      // share no member with the roles an app declares.
      expect(await openedLabels(page, 'Filter by role')).toContain('field-engineer')
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-003: the endpoint is resolved server-side and never reaches the browser',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a resolved option source
      await startServerWithSchema(roleSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/members')
      await expect(page.locator('#role-filter')).toBeVisible()

      // THEN: the delivered markup carries the RESOLVED options and not the
      // binding — an endpoint reaching the client bundle is exactly what rule
      // S4 forbids, and would let a reader enumerate the admin surface.
      const html = await page.content()
      expect(html).toContain('field-engineer')
      expect(html).not.toContain('/api/admin/roles')
      expect(html).not.toContain('labelKey')
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-004: an inline row editor resolves the same source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a role picker on a row action, bound to the same endpoint
      await startServerWithSchema(roleSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(["INSERT INTO members (name, role) VALUES ('Alice', 'member')"])

      // WHEN: the editor is armed on a row
      await page.goto('/members')
      await expect(page.getByRole('table')).toBeVisible()
      await page.getByRole('button', { name: 'Change role' }).first().click()

      // THEN: the inline dropdown offers the operator's declared role too
      const editor = page.getByRole('combobox', { name: 'Role', exact: true })
      await expect(editor).toBeVisible()
      await expect(editor.getByRole('option', { name: 'field-engineer' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-005: an editSelect declaring both a literal list and a source is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: two answers to "what can be picked?", with no defensible
      // precedence between them
      const boot = startServerWithSchema({
        name: 'edit-select-conflict-app',
        tables: [
          {
            name: 'members',
            fields: [{ name: 'role', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'members',
            name: 'members',
            path: '/members',
            meta: { lang: 'en-US', title: 'Members', description: 'Members' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'members' },
                columns: [
                  { field: 'role' },
                  {
                    type: 'actions',
                    actions: [
                      {
                        label: 'Change role',
                        action: { type: 'fetch', url: '/api/auth/admin/set-role' },
                        editSelect: {
                          field: 'role',
                          label: 'Role',
                          options: [{ value: 'admin' }],
                          optionsSource: {
                            system: { endpoint: '/api/admin/roles' },
                            labelKey: 'name',
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused offline, naming the field it is on
      await expect(boot).rejects.toThrow(/"role"/)
      await expect(boot).rejects.toThrow(/keep one/)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-006: an editSelect declaring neither is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: `options` became optional when `optionsSource` arrived, so
      // "neither" is now spellable — and is a dropdown with nothing in it.
      const boot = startServerWithSchema({
        name: 'edit-select-empty-app',
        tables: [
          {
            name: 'members',
            fields: [{ name: 'role', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: 'members',
            name: 'members',
            path: '/members',
            meta: { lang: 'en-US', title: 'Members', description: 'Members' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'members' },
                columns: [
                  { field: 'role' },
                  {
                    type: 'actions',
                    actions: [
                      {
                        label: 'Change role',
                        action: { type: 'fetch', url: '/api/auth/admin/set-role' },
                        editSelect: { field: 'role', label: 'Role' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // THEN: refused offline rather than rendering an empty listbox
      await expect(boot).rejects.toThrow(/nothing to pick/)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-007: a select offers the options a table field declares, in declared order, with no row in the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a facet naming the `status` field of an EMPTY `tickets` table,
      // so a list read off the rows would offer nothing
      await startServerWithSchema(optionsFromApp)

      // WHEN: the page is served
      await page.goto('/tickets')

      // THEN: opened, the facet offers the field's three declared options after
      // its unset row, labelled as the field labels them and in declared order
      expect(await openedLabels(page, 'Status')).toEqual(['Any status', 'Open', 'Blocked', 'Done'])

      // AND: each option the server drew submits the stored value, not the label
      expect((await servedOptions(page, '/tickets', 'status-facet')).options).toEqual([
        { value: 'open', label: 'Open' },
        { value: 'blocked', label: 'Blocked' },
        { value: 'done', label: 'Done' },
      ])
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-008: a facet naming the table from the address offers that table field options, per URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page at `/records/:table` whose facet names `$param.table`,
      // and two tables whose `status` fields declare different options
      await startServerWithSchema(optionsFromApp)

      // WHEN: the page is opened on tickets
      await page.goto('/records/tickets')

      // THEN: the tickets status options are offered
      expect(await openedLabels(page, 'Status')).toEqual(['Any status', 'Open', 'Blocked', 'Done'])

      // WHEN: the same page is opened on bugs
      await page.goto('/records/bugs')

      // THEN: the bugs options are offered instead — a plain option shows its
      // value, a labelled one its label — and none of the tickets options
      expect(await openedLabels(page, 'Status')).toEqual([
        'Any status',
        'triage',
        'Being fixed',
        'shipped',
      ])

      // AND: the server drew each address its own table's options
      expect(
        (await servedOptions(page, '/records/bugs', 'route-facet')).options.map((o) => o.value)
      ).toEqual(['triage', 'fixing', 'shipped'])
      expect(
        (await servedOptions(page, '/records/tickets', 'route-facet')).options.map((o) => o.value)
      ).toEqual(['open', 'blocked', 'done'])
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-009: an address naming no declared table answers 404, as a route-bound grid does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the route-bound facet page
      await startServerWithSchema(optionsFromApp)

      // WHEN: the address names a table the app does not declare
      const missing = await page.goto('/records/invoices')

      // THEN: the page answers 404 — "no such table" never renders as an empty
      // facet, which would read as "a table with no states"
      expect(missing?.status()).toBe(404)

      // AND: a declared table on the same route still answers 200 (control)
      const present = await page.goto('/records/tickets')
      expect(present?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-010: the table and field names are resolved server-side and never reach the browser',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a resolved facet
      await startServerWithSchema(optionsFromApp)

      // WHEN: the page is served
      await page.goto('/tickets')

      // THEN: the delivered markup carries the resolved options...
      const html = await page.content()
      expect(html).toContain('Blocked')

      // ...and not the binding that produced them
      expect(html).not.toContain('optionsFrom')
      expect(html).not.toContain('"field":"status"')
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-011: a reader who may not read the field is offered none of its options',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: the tickets `status` field readable by admins only
      const [tickets, bugs] = statusTables
      await startServerWithSchema(
        {
          ...optionsFromApp,
          tables: [
            { ...tickets, permissions: { fields: [{ field: 'status', read: ['admin'] }] } },
            bugs,
          ],
        },
        { adminBootstrap: ADMIN }
      )

      // WHEN: a member asks for the facet page
      await createAuthenticatedMember({ email: 'member@example.com', password: 'MemberPass123!' })
      const forMember = await servedOptions(page, '/tickets', 'status-facet')

      // THEN: the page the server answered the member draws the facet with none
      // of the field's options, and none of its labels is anywhere in it
      expect(forMember.html).toContain('id="status-facet"')
      expect(forMember.options).toEqual([])
      expect(forMember.html).not.toContain('Blocked')

      // AND: opened, the facet offers the member only its unset row
      await page.goto('/tickets')
      expect(await openedLabels(page, 'Status')).toEqual(['Any status'])

      // WHEN: an admin asks for the same page (control: the same reads offer
      // what a reader allowed to read the field is offered)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const forAdmin = await servedOptions(page, '/tickets', 'status-facet')

      // THEN: the admin's page carries all three, and the opened facet offers them
      expect(forAdmin.options.map((option) => option.label)).toEqual(['Open', 'Blocked', 'Done'])
      await page.goto('/tickets')
      expect(await openedLabels(page, 'Status')).toEqual(['Any status', 'Open', 'Blocked', 'Done'])
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-012: a select declaring optionsFrom beside options or dataSource is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a facet answering "what can be picked?" twice
      const boot = startServerWithSchema({
        name: 'options-from-conflict-app',
        tables: statusTables,
        pages: [
          {
            id: 'tickets',
            name: 'tickets',
            path: '/tickets',
            meta: { lang: 'en-US', title: 'Tickets', description: 'Tickets' },
            components: [
              {
                type: 'select',
                props: { id: 'status-facet', label: 'Status' },
                options: [{ label: 'Open', value: 'open' }],
                optionsFrom: { table: 'tickets', field: 'status' },
              },
            ],
          },
        ],
      })

      // THEN: refused at load, naming both keys
      await expect(boot).rejects.toThrow(/optionsFrom/)
      await expect(boot).rejects.toThrow(/options/)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-013: optionsFrom naming a field that is not a choice field, or no field at all, is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a text field, which declares no options
      // THEN: refused, naming the field — a facet over it would offer nothing
      await expect(startServerWithSchema(facetOn('subject'))).rejects.toThrow(/subject/)

      // GIVEN/WHEN: a field the table does not declare
      // THEN: refused, naming it
      await expect(startServerWithSchema(facetOn('priority'))).rejects.toThrow(/priority/)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-014: a native-select fed by an endpoint names each code through valueLabels in the page language, still submits the code, and shows a code with no entry as itself',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a French members page whose role filter reads the roles endpoint,
      // which answers codes (`admin`, `member`, `field-engineer`), and names two
      // of them through valueLabels, one by a translation key and one literally
      await startServerWithSchema(
        {
          name: 'select-option-source-value-labels-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'field-engineer', level: 40 }],
          },
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
            translations: { fr: { 'role.admin': 'Administrateur' } },
          },
          pages: [
            {
              id: 'membres',
              name: 'membres',
              path: '/membres',
              meta: { lang: 'fr-FR', title: 'Membres', description: 'Les membres et leurs rôles' },
              components: [
                {
                  type: 'native-select',
                  props: { id: 'role-filter', label: 'Filtrer par rôle' },
                  dataSource: {
                    system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
                    valueKey: 'name',
                    labelKey: 'name',
                    valueLabels: { admin: '$t:role.admin', member: 'Membre' },
                  },
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/membres')
      const control = page.locator('#role-filter')
      await expect(control).toBeVisible()

      // THEN: a code mapped through a translation key reads in the page language,
      // and the option still submits the code
      const administrator = control.getByRole('option', { name: 'Administrateur', exact: true })
      await expect(administrator).toHaveCount(1)
      await expect(administrator).toHaveAttribute('value', 'admin')

      // AND: a code mapped to literal words reads as those words
      const memberOption = control.getByRole('option', { name: 'Membre', exact: true })
      await expect(memberOption).toHaveAttribute('value', 'member')

      // AND: a code with no entry shows as itself
      await expect(
        control.getByRole('option', { name: 'field-engineer', exact: true })
      ).toHaveCount(1)

      // AND: no mapped code is offered under its raw name
      await expect(control.getByRole('option', { name: 'admin', exact: true })).toHaveCount(0)
      await expect(control.getByRole('option', { name: 'member', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-015: a select whose placeholder is a translation key prompts in the page language, in every language the app speaks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a contacts page in English and French, whose status facet takes
      // both its accessible name and its prompt from the key `field.status`
      await startServerWithSchema(bilingualFacetApp)

      for (const { path, status } of [
        { path: '/en/contacts', status: 'Status' },
        { path: '/fr/contacts', status: 'Statut' },
      ]) {
        // WHEN: the page is served in this language
        await page.goto(path)
        await waitForIslandReady(page, '[data-island="select"]')

        // THEN (control): the accessible name, the same key, is translated
        const facet = page.getByRole('combobox', { name: status, exact: true })
        await expect(facet).toBeVisible()

        // THEN: the empty control prompts with the same word, never the key
        await expect(facet).toHaveText(status)

        // AND: the page the server answered prompts with it too, before any script runs
        const { html } = await servedOptions(page, path, 'status-facet')
        expect(html).not.toContain('$t:field.status')
      }
    }
  )

  test(
    'APP-PAGES-SELECT-OPTION-SOURCE-REGRESSION: a role picker offers the operator declared roles, keeps the endpoint server-side, and refuses an incoherent option declaration',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(roleSourceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(["INSERT INTO members (name, role) VALUES ('Alice', 'member')"])
      await page.goto('/members')

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-001: the select resolves options from the endpoint rows', async () => {
        expect(await openedLabels(page, 'Filter by role')).toContain('admin')
        expect((await servedOptions(page, '/members', 'role-filter')).options).toContainEqual({
          value: 'admin',
          label: 'admin',
        })
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-002: the declared role is offered', async () => {
        expect(await openedLabels(page, 'Filter by role')).toContain('field-engineer')
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-003: the endpoint never reaches the browser', async () => {
        expect(await page.content()).not.toContain('/api/admin/roles')
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-004: the inline editor resolves the same source', async () => {
        await page.getByRole('button', { name: 'Change role' }).first().click()
        await expect(
          page
            .getByRole('combobox', { name: 'Role', exact: true })
            .getByRole('option', { name: 'field-engineer' })
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-006: an editSelect with no options at all is refused', async () => {
        const boot = startServerWithSchema({
          name: 'edit-select-empty-regression-app',
          tables: [
            {
              name: 'members',
              fields: [{ name: 'role', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: 'members',
              name: 'members',
              path: '/members',
              meta: { lang: 'en-US', title: 'Members', description: 'Members' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'members' },
                  columns: [
                    { field: 'role' },
                    {
                      type: 'actions',
                      actions: [
                        {
                          label: 'Change role',
                          action: { type: 'fetch', url: '/api/auth/admin/set-role' },
                          editSelect: { field: 'role', label: 'Role' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/nothing to pick/)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-005: an editSelect declaring both is refused', async () => {
        const boot = startServerWithSchema({
          name: 'edit-select-conflict-regression-app',
          tables: [
            {
              name: 'members',
              fields: [{ name: 'role', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: 'members',
              name: 'members',
              path: '/members',
              meta: { lang: 'en-US', title: 'Members', description: 'Members' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'members' },
                  columns: [
                    { field: 'role' },
                    {
                      type: 'actions',
                      actions: [
                        {
                          label: 'Change role',
                          action: { type: 'fetch', url: '/api/auth/admin/set-role' },
                          editSelect: {
                            field: 'role',
                            label: 'Role',
                            options: [{ value: 'admin' }],
                            optionsSource: {
                              system: { endpoint: '/api/admin/roles' },
                              labelKey: 'name',
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/keep one/)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-007: the declared options, in order, with no row', async () => {
        await startServerWithSchema(beside(optionsFromApp.tables))
        await page.goto('/tickets')
        expect(await openedLabels(page, 'Status')).toEqual([
          'Any status',
          'Open',
          'Blocked',
          'Done',
        ])
        expect(
          (await servedOptions(page, '/tickets', 'status-facet')).options.map((o) => o.value)
        ).toEqual(['open', 'blocked', 'done'])
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-010: the binding never reaches the browser', async () => {
        expect(await page.content()).not.toContain('optionsFrom')
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-008: the facet follows the table in the address', async () => {
        await page.goto('/records/bugs')
        expect(await openedLabels(page, 'Status')).toEqual([
          'Any status',
          'triage',
          'Being fixed',
          'shipped',
        ])
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-009: an undeclared table answers 404', async () => {
        expect((await page.goto('/records/invoices'))?.status()).toBe(404)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-011: a reader who may not read the field is offered nothing', async () => {
        const [tickets, bugs] = statusTables
        await startServerWithSchema(
          beside([
            { ...tickets, permissions: { fields: [{ field: 'status', read: ['admin'] }] } },
            bugs,
          ]),
          { adminBootstrap: ADMIN }
        )
        await createAuthenticatedMember({ email: 'member@example.com', password: 'MemberPass123!' })
        const forMember = await servedOptions(page, '/tickets', 'status-facet')
        expect(forMember.html).toContain('id="status-facet"')
        expect(forMember.options).toEqual([])
        expect(forMember.html).not.toContain('Blocked')
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const forAdmin = await servedOptions(page, '/tickets', 'status-facet')
        expect(forAdmin.options.map((option) => option.label)).toEqual(['Open', 'Blocked', 'Done'])
        await page.goto('/tickets')
        expect(await openedLabels(page, 'Status')).toEqual([
          'Any status',
          'Open',
          'Blocked',
          'Done',
        ])
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-014: an endpoint-fed select names its codes through valueLabels', async () => {
        await startServerWithSchema(
          {
            name: 'select-option-source-value-labels-regression-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'field-engineer', level: 40 }],
            },
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
              translations: { fr: { 'role.admin': 'Administrateur' } },
            },
            pages: [
              {
                id: 'membres',
                name: 'membres',
                path: '/membres',
                meta: { lang: 'fr-FR', title: 'Membres', description: 'Les membres' },
                components: [
                  {
                    type: 'native-select',
                    props: { id: 'role-filter', label: 'Filtrer par rôle' },
                    dataSource: {
                      system: { endpoint: '/api/admin/roles', rowsKey: 'roles' },
                      valueKey: 'name',
                      labelKey: 'name',
                      valueLabels: { admin: '$t:role.admin', member: 'Membre' },
                    },
                  },
                ],
              },
            ],
          },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/membres')
        const control = page.locator('#role-filter')
        await expect(
          control.getByRole('option', { name: 'Administrateur', exact: true })
        ).toHaveAttribute('value', 'admin')
        await expect(control.getByRole('option', { name: 'Membre', exact: true })).toHaveAttribute(
          'value',
          'member'
        )
        await expect(
          control.getByRole('option', { name: 'field-engineer', exact: true })
        ).toHaveCount(1)
        await expect(control.getByRole('option', { name: 'admin', exact: true })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-015: a placeholder written as a translation key prompts in the page language', async () => {
        await startServerWithSchema(bilingualFacetApp, { freshDatabase: true })
        for (const { path, status } of [
          { path: '/en/contacts', status: 'Status' },
          { path: '/fr/contacts', status: 'Statut' },
        ]) {
          await page.goto(path)
          await waitForIslandReady(page, '[data-island="select"]')
          await expect(page.getByRole('combobox', { name: status, exact: true })).toHaveText(status)
          const { html } = await servedOptions(page, path, 'status-facet')
          expect(html).not.toContain('$t:field.status')
        }
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-012: optionsFrom beside options is refused', async () => {
        const boot = startServerWithSchema({
          name: 'options-from-conflict-regression-app',
          tables: statusTables,
          pages: [
            {
              id: 'tickets',
              name: 'tickets',
              path: '/tickets',
              meta: { lang: 'en-US', title: 'Tickets', description: 'Tickets' },
              components: [
                {
                  type: 'select',
                  props: { id: 'status-facet', label: 'Status' },
                  options: [{ label: 'Open', value: 'open' }],
                  optionsFrom: { table: 'tickets', field: 'status' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/optionsFrom/)
      })

      await test.step('APP-PAGES-SELECT-OPTION-SOURCE-013: a field that is not a choice field is refused', async () => {
        const boot = startServerWithSchema({
          name: 'options-from-field-regression-app',
          tables: statusTables,
          pages: [
            {
              id: 'tickets',
              name: 'tickets',
              path: '/tickets',
              meta: { lang: 'en-US', title: 'Tickets', description: 'Tickets' },
              components: [
                {
                  type: 'select',
                  props: { id: 'facet', label: 'Facet' },
                  optionsFrom: { table: 'tickets', field: 'subject' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/subject/)
      })
    }
  )
})
