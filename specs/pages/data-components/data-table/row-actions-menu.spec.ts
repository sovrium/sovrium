/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `rowActions.display` on `table`: a row's actions drawn as
 * shadcn/ui's `DataTableRowActions` (one `…` button per row opening a dropdown
 * menu), and the modal alert dialog every `confirm` gate asks in.
 *
 * Source: src/domain/models/app/pages/components/component-types/data/table/schema.ts
 *   (`DataTableRowActionsSchema`)
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-ACTIONS
 *
 * The grid is an account directory read from a mocked system endpoint, so every
 * action is a `fetch` to a mocked route and the oracle of a dispatch is the
 * request itself: its method, its route and the record id in its body. Nothing
 * is read by class: the menu through ARIA (`button` with `aria-haspopup`,
 * `menu`, `menuitem`, `menuitemradio`), a destructive item through
 * `data-variant`, the confirm button through `data-action-type`.
 *
 * Two things do NOT depend on `display`, and the inline criteria pin them: an `inline` grid draws a
 * row of buttons, and its `editSelect` opens the in-row native select
 * (`inline-select-edit-action.spec.ts`, `specs/pages/account/account-actions.spec.ts` and
 * `specs/admin/dashboard/data-users.spec.ts` read it as a combobox). In both displays a `confirm`
 * asks in a modal alert dialog over the page, so the row does not swap its button for a question
 * and grow.
 *
 * A confirm dialog is modal: while it is open everything outside it is
 * `aria-hidden`, so a ROLE locator into the grid resolves to nothing. Every read
 * of a row made while a dialog may be open goes through `domRowOf`, which finds
 * the `<tr data-row-id>` by DOM rather than by role.
 */

type Account = { id: string; email: string; role: string; status: string }

const SEED_ACCOUNTS: readonly Account[] = [
  { id: 'acc-1', email: 'nadia.benali@example.com', role: 'member', status: 'active' },
  { id: 'acc-2', email: 'tom.richter@example.com', role: 'editor', status: 'suspended' },
]

const ACCOUNTS_PATTERN = /\/api\/mock\/accounts(\?|$)/
const WRITE_PATTERN = /\/api\/mock\/(set-role|resend-invite|suspend|reinstate|delete)/

/** The directory's five row actions, in the order the menu must list them. */
const directoryActions = [
  {
    label: 'Change role',
    editSelect: {
      field: 'role',
      label: 'Role',
      saveLabel: 'Save',
      options: [{ value: 'member' }, { value: 'editor' }, { value: 'admin' }],
    },
    action: {
      type: 'fetch',
      url: '/api/mock/set-role',
      method: 'POST',
      body: { id: '$record.id', role: '$record.role' },
      onSuccess: { type: 'toast', message: 'Role updated' },
    },
  },
  {
    label: 'Resend invite',
    visibleWhen: { field: 'status', eq: 'active' },
    action: {
      type: 'fetch',
      url: '/api/mock/resend-invite',
      method: 'POST',
      body: { id: '$record.id' },
      onSuccess: { type: 'toast', message: 'Invite sent' },
    },
  },
  {
    label: 'Suspend',
    variant: 'destructive',
    visibleWhen: { field: 'status', eq: 'active' },
    confirm: 'Suspend this account?',
    action: {
      type: 'fetch',
      url: '/api/mock/suspend',
      method: 'POST',
      body: { id: '$record.id' },
      onSuccess: { type: 'toast', message: 'Account suspended' },
    },
  },
  {
    label: 'Reinstate',
    visibleWhen: { field: 'status', eq: 'suspended' },
    action: {
      type: 'fetch',
      url: '/api/mock/reinstate',
      method: 'POST',
      body: { id: '$record.id' },
      onSuccess: { type: 'toast', message: 'Account reinstated' },
    },
  },
  {
    label: 'Delete',
    variant: 'destructive',
    confirm: {
      title: 'Delete this account',
      message: 'The account and its sign-in are removed for good.',
      input: { label: 'Type the email address to confirm', matchValue: '$record.email' },
    },
    action: {
      type: 'fetch',
      url: '/api/mock/delete',
      method: 'POST',
      body: { id: '$record.id' },
      onSuccess: { type: 'toast', message: 'Account deleted' },
    },
  },
] as const

/**
 * The account directory, its row actions drawn as `display` says — or with no
 * `rowActions` at all when `display` is `undefined`.
 */
const directoryApp = (display: 'inline' | 'menu' | undefined) => ({
  name: 'data-table-row-actions-menu-app',
  pages: [
    {
      id: 'accounts',
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Account directory' },
      components: [
        {
          type: 'table',
          props: { id: 'accounts-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          ...(display === undefined ? {} : { rowActions: { display } }),
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
            { field: 'status', label: 'Status' },
            { type: 'actions', label: 'Actions', actions: directoryActions },
          ],
        },
      ],
    },
  ],
})

/**
 * Serve the directory from a mutable copy of the seed, and record every write
 * the grid sends — the oracle of a dispatch. A write answers 200 and, for the
 * role and the status, updates the row so a refetch reads it back.
 */
async function installDirectoryMocks(page: Page): Promise<Request[]> {
  const accounts = SEED_ACCOUNTS.map((account) => ({ ...account }))
  const writes: Request[] = []
  await page.route(ACCOUNTS_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: accounts }),
    })
  )
  await page.route(WRITE_PATTERN, async (route) => {
    writes.push(route.request())
    const payload = route.request().postDataJSON() as { id?: string; role?: string }
    const target = accounts.find((account) => account.id === payload.id)
    const path = new URL(route.request().url()).pathname
    if (target && path.endsWith('/set-role') && typeof payload.role === 'string') {
      target.role = payload.role
    }
    if (target && path.endsWith('/suspend')) target.status = 'suspended'
    if (target && path.endsWith('/reinstate')) target.status = 'active'
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  return writes
}

/** Boot the directory and wait for the grid island to mount. */
async function openDirectory(
  page: Page,
  startServerWithSchema: (app: never) => Promise<unknown>,
  display: 'inline' | 'menu' | undefined
): Promise<Request[]> {
  await startServerWithSchema(directoryApp(display) as never)
  const writes = await installDirectoryMocks(page)
  await page.goto('/accounts')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(rowOf(page, 'nadia.benali@example.com')).toBeVisible()
  return writes
}

/** The destructive and primary colour roles, theme variable first (`specs/fixtures/token-contract.ts`). */
const DESTRUCTIVE_ROLE = ['--color-destructive', '--destructive'] as const
const PRIMARY_ROLE = ['--color-primary', '--primary'] as const

/**
 * The directory with its actions split over TWO columns, as an operator console
 * declares them: Open in an ungated Account column, and the account gestures in
 * an Actions column only an account administrator may see.
 */
const twoColumnDirectoryApp = {
  name: 'data-table-row-actions-two-columns-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'accounts',
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Account directory' },
      components: [
        {
          type: 'table',
          props: { id: 'accounts-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          rowActions: { display: 'menu' },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
            {
              type: 'actions',
              label: 'Account',
              actions: [
                {
                  label: 'Open',
                  action: { type: 'fetch', mode: 'navigate', url: '/accounts/$record.id' },
                },
              ],
            },
            {
              type: 'actions',
              label: 'Actions',
              capability: 'administer-accounts',
              actions: [directoryActions[0], directoryActions[2]],
            },
          ],
        },
      ],
    },
  ],
}

/** A confirmed action of the weight-test directory, posting to `/api/mock/<path>`. */
const confirmedAction = (
  label: string,
  path: string,
  method: 'POST' | 'DELETE',
  variant?: 'destructive'
) => ({
  label,
  ...(variant === undefined ? {} : { variant }),
  confirm: `${label} this account?`,
  action: { type: 'fetch', url: `/api/mock/${path}`, method, body: { id: '$record.id' } },
})

/** The directory whose menu holds one confirmed action of each weight. */
const confirmWeightApp = {
  name: 'data-table-row-actions-confirm-weight-app',
  pages: [
    {
      id: 'accounts',
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Account directory' },
      components: [
        {
          type: 'table',
          props: { id: 'accounts-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          rowActions: { display: 'menu' },
          columns: [
            { field: 'email', label: 'Email' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                confirmedAction('Pause', 'suspend', 'POST'),
                confirmedAction('Archive', 'delete', 'DELETE'),
                confirmedAction('Suspend', 'suspend', 'POST', 'destructive'),
              ],
            },
          ],
        },
      ],
    },
  ],
}

/**
 * The directory whose actions ask before an account is removed for good:
 * Suspend, which can be lifted, and Delete account, whose confirm declares the
 * action `irreversible`. The same two actions are offered from a row menu and as
 * inline buttons, since both displays ask in the same dialog.
 */
const irreversibleConfirmApp = (display: 'inline' | 'menu') => ({
  name: 'data-table-row-actions-irreversible-app',
  pages: [
    {
      id: 'accounts',
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Account directory' },
      components: [
        {
          type: 'table',
          props: { id: 'accounts-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          rowActions: { display },
          columns: [
            { field: 'email', label: 'Email' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Suspend',
                  variant: 'destructive',
                  confirm: {
                    title: 'Suspend $record.email?',
                    message: 'They cannot sign in until an administrator reinstates them.',
                  },
                  action: {
                    type: 'fetch',
                    url: '/api/mock/suspend',
                    method: 'POST',
                    body: { id: '$record.id' },
                  },
                },
                {
                  label: 'Delete account',
                  variant: 'destructive',
                  confirm: {
                    title: 'Delete $record.email?',
                    message: 'The account, its sessions and its sign-in are removed for good.',
                    irreversible: true,
                  },
                  action: {
                    type: 'fetch',
                    url: '/api/mock/delete',
                    method: 'DELETE',
                    body: { id: '$record.id' },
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

/** Whether a computed background is a translucent tint rather than a solid fill. */
const isTranslucent = (color: string): boolean => /\/\s*0?\.\d|rgba\(.*,\s*0?\.\d+\)/.test(color)

/** The computed background colour of a button. */
const backgroundOf = (button: Locator): Promise<string> =>
  button.evaluate((element) => getComputedStyle(element).backgroundColor)

const rowOf = (page: Page, email: string): Locator =>
  page.getByRole('row').filter({ hasText: email })

/**
 * The same row found by DOM, not by role — the only way to read it while a
 * modal dialog hides the page behind it from the accessibility tree.
 */
const domRowOf = (page: Page, email: string): Locator =>
  page.locator('[data-island="table"] tbody tr[data-row-id]').filter({ hasText: email })

/** The row's `…` trigger, named after its column and its row's first field. */
const menuTrigger = (page: Page, email: string): Locator =>
  rowOf(page, email).getByRole('button', { name: `Actions for ${email}`, exact: true })

/** The row's painted height, read from its box. */
const rowHeight = async (row: Locator): Promise<number> =>
  row.evaluate((element) => element.getBoundingClientRect().height)

/** The path of a recorded write, for a readable failure. */
const pathOf = (request: Request): string => new URL(request.url()).pathname

/**
 * APP-PAGES-DATATABLE-ROWMENU-011 — a row action's request body is filled at every depth.
 *
 * A `$record.<field>` is replaced wherever it sits in the body — among its own keys, inside a
 * nested object or in a list — as `$param.<name>` is, which the page fills before the grid is
 * drawn. A records-API write uses the nested `{ fields: { … } }` envelope, so depth is the ordinary
 * case.
 *
 * On a project's page, each member row offers "Grant access", which writes an
 * access grant naming the clicked member and the project the page is for. The
 * endpoint is stood in for, so the assertion is on the body the action sent.
 */
const projectMembersApp = {
  name: 'datatable-row-action-nested-body-app',
  tables: [
    {
      name: 'members',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'email', type: 'email' },
        // The number of the badge the member holds, as the front desk types it
        { name: 'badge', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'badges',
      fields: [{ name: 'holder', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'project-members',
      path: '/projects/:id/members',
      meta: { lang: 'en-US', title: 'Project members', description: 'Who may open the project' },
      components: [
        {
          type: 'table',
          props: { id: 'members-grid', 'aria-label': 'Members' },
          dataSource: { table: 'members' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'email', label: 'Email' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Grant access',
                  action: {
                    type: 'fetch',
                    method: 'POST',
                    url: '/api/mock/grants',
                    body: {
                      // CONTROL: a top-level token
                      requested_by: '$record.email',
                      fields: {
                        user_id: '$record.id',
                        table_slug: 'projects',
                        record_ids: ['$param.id'],
                        note: 'Granted to $record.name',
                        audience: { emails: ['$record.email'] },
                      },
                    },
                  },
                },
                {
                  // -014: the address takes a value from the row
                  label: 'Return badge',
                  action: {
                    type: 'fetch',
                    method: 'DELETE',
                    url: '/api/tables/badges/records/$record.badge',
                    onSuccess: { type: 'toast', message: 'Badge returned' },
                    onError: { type: 'toast', message: 'Badge not returned' },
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

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-ACTIONS: row actions in a menu', () => {
  test(
    'APP-PAGES-DATATABLE-ROWMENU-001: in menu display each row carries one actions button, named for its column and its row, and no inline action buttons, and its menu lists the visible actions of that row in declared order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the account directory with its row actions drawn as a menu — an
      // active account and a suspended one
      await openDirectory(page, startServerWithSchema, 'menu')
      const nadia = rowOf(page, 'nadia.benali@example.com')

      // THEN: the row carries exactly one trigger, announced as opening a menu
      await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveCount(1)
      await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveAttribute(
        'aria-haspopup',
        'menu'
      )

      // AND: none of the actions is drawn as a button in the row
      for (const label of ['Change role', 'Resend invite', 'Suspend', 'Delete']) {
        await expect(nadia.getByRole('button', { name: label, exact: true })).toHaveCount(0)
      }

      // WHEN: the operator opens the active account's menu
      await menuTrigger(page, 'nadia.benali@example.com').click()

      // THEN: its items are the actions visible on that row, in the order the
      // config declares them — Reinstate is gated to suspended accounts
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Change role',
        'Resend invite',
        'Suspend',
        'Delete',
      ])

      // WHEN: the operator closes it and opens the suspended account's menu
      await page.keyboard.press('Escape')
      await menuTrigger(page, 'tom.richter@example.com').click()

      // THEN: `visibleWhen` still filters per row — Reinstate in, Resend invite
      // and Suspend out
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Change role',
        'Reinstate',
        'Delete',
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-002: a destructive action is a destructive menu item, and an action without a variant is a plain one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the directory in menu display, whose Suspend and Delete declare
      // `variant: destructive`
      await openDirectory(page, startServerWithSchema, 'menu')

      // WHEN: the operator opens the active account's menu
      await menuTrigger(page, 'nadia.benali@example.com').click()
      const menu = page.getByRole('menu')

      // THEN: the two destructive actions are destructive items
      await expect(menu.getByRole('menuitem', { name: 'Suspend' })).toHaveAttribute(
        'data-variant',
        'destructive'
      )
      await expect(menu.getByRole('menuitem', { name: 'Delete' })).toHaveAttribute(
        'data-variant',
        'destructive'
      )

      // AND: an action that names no variant is not — the weight is opt-in
      await expect(menu.getByRole('menuitem', { name: 'Resend invite' })).not.toHaveAttribute(
        'data-variant',
        'destructive'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-003: choosing a plain item runs its action on that row, closes the menu and returns focus to the row trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the directory in menu display
      const writes = await openDirectory(page, startServerWithSchema, 'menu')
      const trigger = menuTrigger(page, 'nadia.benali@example.com')

      // WHEN: the operator resends Nadia's invite from her row's menu
      await trigger.click()
      const resend = page.waitForRequest(
        (request) =>
          request.url().includes('/api/mock/resend-invite') && request.method() === 'POST'
      )
      await page.getByRole('menu').getByRole('menuitem', { name: 'Resend invite' }).click()

      // THEN: the action is dispatched once, for Nadia's record
      const request = await resend
      expect(request.postDataJSON()).toEqual({ id: 'acc-1' })
      expect(writes.map(pathOf)).toEqual(['/api/mock/resend-invite'])

      // AND: the menu is gone and focus is back on the trigger that opened it,
      // so a keyboard operator continues from the row she acted on
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-004: a confirm prompt from the menu asks in a modal alert dialog over the page, where Cancel runs nothing and the confirm button runs the action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the directory in menu display, whose Suspend asks
      // "Suspend this account?"
      const writes = await openDirectory(page, startServerWithSchema, 'menu')
      const nadia = rowOf(page, 'nadia.benali@example.com')
      const heightAtRest = await rowHeight(domRowOf(page, 'nadia.benali@example.com'))

      // WHEN: the operator chooses Suspend from Nadia's menu
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()

      // THEN: a modal alert dialog named by the prompt opens over the page — not
      // inside the row
      const dialog = page.getByRole('alertdialog', { name: 'Suspend this account?' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      await expect(
        domRowOf(page, 'nadia.benali@example.com').locator('[role="alertdialog"]')
      ).toHaveCount(0)

      // AND: the row keeps its height while the question is open
      expect(await rowHeight(domRowOf(page, 'nadia.benali@example.com'))).toBe(heightAtRest)

      // AND: its confirm button carries the action's label and type
      const confirm = dialog.getByRole('button', { name: 'Suspend', exact: true })
      await expect(confirm).toHaveAttribute('data-action-type', 'fetch')

      // WHEN: the operator cancels
      await dialog.getByRole('button', { name: 'Cancel' }).click()

      // THEN: the dialog closes and nothing was sent
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      expect(writes).toHaveLength(0)

      // WHEN: the operator asks again and confirms
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()
      const suspend = page.waitForRequest((request) => request.url().includes('/api/mock/suspend'))
      await page
        .getByRole('alertdialog', { name: 'Suspend this account?' })
        .getByRole('button', { name: 'Suspend', exact: true })
        .click()

      // THEN: the action runs once, for Nadia, and the refetched row reads suspended
      expect((await suspend).postDataJSON()).toEqual({ id: 'acc-1' })
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      await expect(nadia.getByRole('cell', { name: 'suspended', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-005: a confirm object from the menu is a modal alert dialog named by its title, showing its message, whose confirm button waits for the typed value to match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the directory in menu display, whose Delete asks for the
      // account's own email to be typed
      const writes = await openDirectory(page, startServerWithSchema, 'menu')

      // WHEN: the operator chooses Delete from Tom's menu
      await menuTrigger(page, 'tom.richter@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click()

      // THEN: the modal alert dialog is named by the title, and the message is
      // its body
      const dialog = page.getByRole('alertdialog', { name: 'Delete this account' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      await expect(dialog).toContainText('The account and its sign-in are removed for good.')
      await expect(
        domRowOf(page, 'tom.richter@example.com').locator('[role="alertdialog"]')
      ).toHaveCount(0)

      // AND: the confirm button stays disabled until the email is typed exactly
      const confirm = dialog.getByRole('button', { name: 'Delete', exact: true })
      const typed = dialog.getByRole('textbox', { name: 'Type the email address to confirm' })
      await expect(confirm).toBeDisabled()
      await typed.fill('tom.richter@example.c')
      await expect(confirm).toBeDisabled()
      expect(writes).toHaveLength(0)

      // WHEN: the operator finishes the address and confirms
      await typed.fill('tom.richter@example.com')
      await expect(confirm).toBeEnabled()
      const remove = page.waitForRequest((request) => request.url().includes('/api/mock/delete'))
      await confirm.click()

      // THEN: the delete runs once, for Tom
      expect((await remove).postDataJSON()).toEqual({ id: 'acc-2' })
      expect(writes.map(pathOf)).toEqual(['/api/mock/delete'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-006: an editSelect action in menu display is a submenu of radio items with the current value checked, and picking one commits it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the directory in menu display — Nadia is a member
      const writes = await openDirectory(page, startServerWithSchema, 'menu')

      // WHEN: the operator opens Nadia's menu
      await menuTrigger(page, 'nadia.benali@example.com').click()

      // THEN: Change role is a submenu trigger, not an item that runs at once
      const changeRole = page.getByRole('menu').getByRole('menuitem', { name: 'Change role' })
      await expect(changeRole).toHaveAttribute('aria-haspopup', 'menu')

      // WHEN: the operator opens it
      await changeRole.click()

      // THEN: the options are radio items, the row's current role checked
      const roles = page.getByRole('menu').last()
      await expect(roles.getByRole('menuitemradio')).toHaveText(['member', 'editor', 'admin'])
      await expect(roles.getByRole('menuitemradio', { name: 'member' })).toHaveAttribute(
        'aria-checked',
        'true'
      )
      await expect(roles.getByRole('menuitemradio', { name: 'admin' })).toHaveAttribute(
        'aria-checked',
        'false'
      )
      expect(writes).toHaveLength(0)

      // WHEN: the operator picks admin
      const setRole = page.waitForRequest((request) => request.url().includes('/api/mock/set-role'))
      await roles.getByRole('menuitemradio', { name: 'admin' }).click()

      // THEN: the picked value is committed for Nadia — no separate Save step —
      // and the refetched row reads it
      expect((await setRole).postDataJSON()).toEqual({ id: 'acc-1', role: 'admin' })
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(
        rowOf(page, 'nadia.benali@example.com').getByRole('cell', { name: 'admin', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-007: in inline display the actions stay a row of buttons, and a confirm asks in a modal alert dialog without changing the height of the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same directory with `rowActions.display: inline`
      const writes = await openDirectory(page, startServerWithSchema, 'inline')
      const nadia = rowOf(page, 'nadia.benali@example.com')

      // THEN: the row draws its visible actions as buttons, and no menu trigger
      await expect(nadia.getByRole('button', { name: 'Suspend', exact: true })).toBeVisible()
      await expect(nadia.getByRole('button', { name: 'Resend invite', exact: true })).toBeVisible()
      await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveCount(0)

      // WHEN: the operator arms Suspend
      const heightAtRest = await rowHeight(domRowOf(page, 'nadia.benali@example.com'))
      await nadia.getByRole('button', { name: 'Suspend', exact: true }).click()

      // THEN: the question is a modal alert dialog over the page, not a row of
      // its own swapped into the cell
      const dialog = page.getByRole('alertdialog', { name: 'Suspend this account?' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      await expect(
        domRowOf(page, 'nadia.benali@example.com').locator('[role="alertdialog"]')
      ).toHaveCount(0)

      // AND: the row is exactly as tall as before it was armed
      expect(await rowHeight(domRowOf(page, 'nadia.benali@example.com'))).toBe(heightAtRest)

      // WHEN: the operator cancels
      await dialog.getByRole('button', { name: 'Cancel' }).click()

      // THEN: nothing was sent and the row's button is back in place
      await expect(page.getByRole('alertdialog')).toHaveCount(0)
      expect(writes).toHaveLength(0)
      await expect(nadia.getByRole('button', { name: 'Suspend', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-008: a table that declares no rowActions draws its actions inline, its editSelect keeping the in-row select',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same directory with no `rowActions` key
      await openDirectory(page, startServerWithSchema, undefined)
      const nadia = rowOf(page, 'nadia.benali@example.com')

      // THEN: the actions are buttons in the row, and there is no menu trigger
      await expect(nadia.getByRole('button', { name: 'Change role', exact: true })).toBeVisible()
      await expect(nadia.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
      await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveCount(0)

      // WHEN: the operator presses Change role
      await nadia.getByRole('button', { name: 'Change role', exact: true }).click()

      // THEN: the in-row select opens, preset to the row's role
      const select = nadia.getByRole('combobox', { name: 'Role' })
      await expect(select).toBeVisible()
      await expect(select).toHaveValue('member')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-009: in menu display every action column the caller can see contributes to ONE menu per row, in column order, and a column the caller may not see contributes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an account directory with TWO action columns — an ungated
      // Account column holding Open, and an Actions column gated on the
      // power to administer accounts — drawn as menus, read by an admin
      await startServerWithSchema(twoColumnDirectoryApp as never)
      await installDirectoryMocks(page)
      await createAuthenticatedAdmin({ email: 'admin@example.com' })
      await page.goto('/accounts')
      await waitForIslandReady(page, '[data-island="table"]')
      const nadia = rowOf(page, 'nadia.benali@example.com')
      await expect(nadia).toBeVisible()

      // THEN: the row carries ONE menu trigger, not one per column, and the
      // grid draws ONE action column, headed Actions
      await expect(nadia.getByRole('button', { name: /^(Account|Actions) for / })).toHaveCount(1)
      await expect(page.getByRole('columnheader', { name: 'Actions', exact: true })).toHaveCount(1)
      await expect(page.getByRole('columnheader', { name: 'Account', exact: true })).toHaveCount(0)

      // WHEN: the admin opens it
      await menuTrigger(page, 'nadia.benali@example.com').click()

      // THEN: it lists Open first, then the gated column's actions, in the
      // order the columns and their actions are declared
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Open',
        'Change role',
        'Suspend',
      ])
      await page.keyboard.press('Escape')

      // WHEN: a member — who may not administer accounts — reads the same row
      await createAuthenticatedMember({ email: 'member@example.com' })
      await page.goto('/accounts')
      await waitForIslandReady(page, '[data-island="table"]')
      const memberRow = rowOf(page, 'nadia.benali@example.com')
      await expect(memberRow).toBeVisible()

      // THEN: still one trigger, and its menu holds Open alone — the gated
      // column added nothing, not even an empty section
      const triggers = memberRow.getByRole('button', { name: /^(Account|Actions) for / })
      await expect(triggers).toHaveCount(1)
      await triggers.click()
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Open'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-010: a confirm asked from a row action uses the destructive button only for a destructive action — one that declares the destructive variant or deletes — and the default button otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a directory whose menu holds three confirmed actions: Pause, a
      // reversible POST naming no variant; Archive, a DELETE naming no variant;
      // and Suspend, which declares `variant: destructive`
      await startServerWithSchema(confirmWeightApp as never)
      await installDirectoryMocks(page)
      await page.goto('/accounts')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(rowOf(page, 'nadia.benali@example.com')).toBeVisible()

      // WHEN: the operator chooses Pause
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Pause' }).click()
      const pauseDialog = page.getByRole('alertdialog', { name: 'Pause this account?' })
      await expect(pauseDialog).toBeVisible()

      // THEN: its confirm button is the default one — the primary fill — and
      // not painted in the destructive colour
      const pause = pauseDialog.getByRole('button', { name: 'Pause', exact: true })
      await expectTokenBound(pause, 'background-color', PRIMARY_ROLE)
      await expectTokenNotBound(pause, 'color', DESTRUCTIVE_ROLE)
      await pauseDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)

      // WHEN: the operator chooses Archive, which deletes without naming a variant
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Archive' }).click()
      const archiveDialog = page.getByRole('alertdialog', { name: 'Archive this account?' })
      await expect(archiveDialog).toBeVisible()

      // THEN: its confirm button is destructive — a deletion is, whatever the
      // item says
      await expectTokenBound(
        archiveDialog.getByRole('button', { name: 'Archive', exact: true }),
        'color',
        DESTRUCTIVE_ROLE
      )
      await archiveDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)

      // WHEN: the operator chooses Suspend, which declares the destructive variant
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()
      const suspendDialog = page.getByRole('alertdialog', { name: 'Suspend this account?' })
      await expect(suspendDialog).toBeVisible()

      // THEN: its confirm button stays destructive
      const suspend = suspendDialog.getByRole('button', { name: 'Suspend', exact: true })
      await expectTokenBound(suspend, 'color', DESTRUCTIVE_ROLE)
      await expectTokenNotBound(suspend, 'background-color', PRIMARY_ROLE)
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-011: a row action body fills $record and $param at every depth — inside a nested object and inside a list — as it fills its top-level values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the members of project 42, each row offering "Grant access",
      // whose body nests the grant under `fields`
      await startServerWithSchema(projectMembersApp)
      await executeQuery([
        "INSERT INTO members (id, name, email) VALUES (7, 'Inès Moreau', 'ines.moreau@example.com')",
      ])
      const sent: unknown[] = []
      await page.route('**/api/mock/grants', async (route) => {
        sent.push(route.request().postDataJSON())
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
      })
      await page.goto('/projects/42/members')
      const ines = page
        .getByRole('grid', { name: 'Members' })
        .getByRole('row', { name: /Inès Moreau/ })

      // WHEN: the operator grants Inès access
      await ines.getByRole('button', { name: 'Grant access' }).click()

      // THEN (control): the request left, its top-level token filled
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]).toMatchObject({ requested_by: 'ines.moreau@example.com' })

      // AND: every nested token is filled — the member's id inside `fields`,
      // the project id inside a list, the name inside a sentence, the email two
      // levels down — and nothing is sent as written
      expect(sent[0]).toEqual({
        requested_by: 'ines.moreau@example.com',
        fields: {
          user_id: '7',
          table_slug: 'projects',
          record_ids: ['42'],
          note: 'Granted to Inès Moreau',
          audience: { emails: ['ines.moreau@example.com'] },
        },
      })
      expect(JSON.stringify(sent[0])).not.toContain('$record')
      expect(JSON.stringify(sent[0])).not.toContain('$param')
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-014: a row action whose address takes a value from the row requests the address its author wrote with that value as one value, and a value that cannot be one sends nothing and shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: three badges at the front desk, and two members whose row offers
      // "Return badge" — an action addressed by the badge number the row holds
      await startServerWithSchema(projectMembersApp)
      await executeQuery([
        "INSERT INTO badges (id, holder) VALUES (2, 'Inès Moreau'), (3, 'Visitor'), (4, 'Hugo Lefèvre')",
        "INSERT INTO members (id, name, email, badge) VALUES (7, 'Inès Moreau', 'ines.moreau@example.com', '2'), (8, 'Hugo Lefèvre', 'hugo.lefevre@example.com', '4')",
      ])
      // AND: Hugo's badge number is retyped as two numbers, the way a shared
      // badge gets written down
      const retyped = await page.request.patch('/api/tables/members/records/8', {
        data: { fields: { badge: '3/4' } },
      })
      expect(retyped.ok(), await retyped.text()).toBe(true)

      const returned: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'DELETE') returned.push(new URL(request.url()).pathname)
      })
      await page.goto('/projects/42/members')
      const members = page.getByRole('grid', { name: 'Members' })

      // WHEN: the front desk returns Inès's badge
      await members
        .getByRole('row', { name: /Inès Moreau/ })
        .getByRole('button', { name: 'Return badge' })
        .click()

      // THEN (control): the request went to the address the author wrote, the
      // badge number in the place the author gave it, and the badge is returned
      await expect(page.getByText('Badge returned')).toBeVisible()
      expect(returned).toEqual(['/api/tables/badges/records/2'])
      expect(
        await executeQuery('SELECT id FROM badges WHERE deleted_at IS NULL ORDER BY id')
      ).toMatchObject({
        rows: [{ id: 3 }, { id: 4 }],
      })

      // WHEN: the front desk returns Hugo's, whose number is not one number
      await members
        .getByRole('row', { name: /Hugo Lefèvre/ })
        .getByRole('button', { name: 'Return badge' })
        .click()

      // THEN: the action fails as a refused request does, and nothing was sent —
      // a value is one value in the address, never a longer path
      await expect(page.getByText('Badge not returned')).toBeVisible()
      expect(returned).toEqual(['/api/tables/badges/records/2'])
      // AND: both badges the two numbers name are still at the desk
      expect(
        await executeQuery('SELECT id FROM badges WHERE deleted_at IS NULL ORDER BY id')
      ).toMatchObject({
        rows: [{ id: 3 }, { id: 4 }],
      })
    }
  )

  test(
    'APP-PAGES-DATATABLE-ROWMENU-013: a row action whose confirm declares irreversible fills its confirm button in solid destructive, in a menu and inline alike, while a destructive action that can be undone keeps the tint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an account directory whose row menu offers Suspend, which can be
      // lifted, and Delete account, whose confirm declares it irreversible
      await startServerWithSchema(irreversibleConfirmApp('menu') as never)
      await installDirectoryMocks(page)
      await page.goto('/accounts')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(rowOf(page, 'nadia.benali@example.com')).toBeVisible()

      // WHEN: the operator chooses Suspend from Nadia's row
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()
      const suspendDialog = page.getByRole('alertdialog', {
        name: 'Suspend nadia.benali@example.com?',
      })
      await expect(suspendDialog).toBeVisible()

      // THEN (control): its confirm button is destructive text on a tint
      const suspend = suspendDialog.getByRole('button', { name: 'Suspend', exact: true })
      await expectTokenBound(suspend, 'color', DESTRUCTIVE_ROLE)
      expect(isTranslucent(await backgroundOf(suspend)), 'Suspend is not a tint').toBe(true)
      await suspendDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)

      // WHEN: the operator chooses Delete account from the same row
      await menuTrigger(page, 'nadia.benali@example.com').click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Delete account' }).click()
      const deleteDialog = page.getByRole('alertdialog', {
        name: 'Delete nadia.benali@example.com?',
      })
      await expect(deleteDialog).toBeVisible()

      // THEN: its confirm button is the solid destructive fill, the heaviest
      // weight a confirm has, as a standalone button's irreversible confirm is
      const remove = deleteDialog.getByRole('button', { name: 'Delete account', exact: true })
      await expectTokenBound(remove, 'background-color', DESTRUCTIVE_ROLE)
      expect(isTranslucent(await backgroundOf(remove)), 'Delete account is a tint').toBe(false)
      await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.getByRole('alertdialog')).toHaveCount(0)

      // WHEN: the same actions are drawn as inline buttons, and the operator
      // presses Delete account on Nadia's row
      await startServerWithSchema(irreversibleConfirmApp('inline') as never, {
        freshDatabase: true,
      })
      await installDirectoryMocks(page)
      await page.goto('/accounts')
      await waitForIslandReady(page, '[data-island="table"]')
      await rowOf(page, 'nadia.benali@example.com')
        .getByRole('button', { name: 'Delete account', exact: true })
        .click()
      const inlineDialog = page.getByRole('alertdialog', {
        name: 'Delete nadia.benali@example.com?',
      })
      await expect(inlineDialog).toBeVisible()

      // THEN: the inline confirm draws the same solid fill
      const inlineRemove = inlineDialog.getByRole('button', {
        name: 'Delete account',
        exact: true,
      })
      await expectTokenBound(inlineRemove, 'background-color', DESTRUCTIVE_ROLE)
      expect(isTranslucent(await backgroundOf(inlineRemove)), 'inline Delete is a tint').toBe(false)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the directory.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-ROWMENU-REGRESSION: an operator manages accounts from the actions menu of each row, confirming in a dialog that never moves the row',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      const writes = await openDirectory(page, startServerWithSchema, 'menu')
      const nadia = rowOf(page, 'nadia.benali@example.com')

      await test.step('APP-PAGES-DATATABLE-ROWMENU-001: one actions button per row, named for its column and its row, its menu listing the visible actions in order', async () => {
        await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveAttribute(
          'aria-haspopup',
          'menu'
        )
        await expect(nadia.getByRole('button', { name: 'Suspend', exact: true })).toHaveCount(0)
        await menuTrigger(page, 'tom.richter@example.com').click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
          'Change role',
          'Reinstate',
          'Delete',
        ])
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-002: a destructive action is a destructive item', async () => {
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await expect(
          page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' })
        ).toHaveAttribute('data-variant', 'destructive')
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-003: a plain item runs on its row and focus returns to the trigger', async () => {
        const resend = page.waitForRequest((request) =>
          request.url().includes('/api/mock/resend-invite')
        )
        await page.getByRole('menu').getByRole('menuitem', { name: 'Resend invite' }).click()
        expect((await resend).postDataJSON()).toEqual({ id: 'acc-1' })
        await expect(menuTrigger(page, 'nadia.benali@example.com')).toBeFocused()
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-006: Change role is a submenu of radio items that commits the pick', async () => {
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Change role' }).click()
        const roles = page.getByRole('menu').last()
        await expect(roles.getByRole('menuitemradio', { name: 'member' })).toHaveAttribute(
          'aria-checked',
          'true'
        )
        const setRole = page.waitForRequest((request) =>
          request.url().includes('/api/mock/set-role')
        )
        await roles.getByRole('menuitemradio', { name: 'editor' }).click()
        expect((await setRole).postDataJSON()).toEqual({ id: 'acc-1', role: 'editor' })
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-004: Suspend asks in a modal alert dialog that leaves the row its height', async () => {
        const heightAtRest = await rowHeight(domRowOf(page, 'nadia.benali@example.com'))
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()
        const dialog = page.getByRole('alertdialog', { name: 'Suspend this account?' })
        await expect(dialog).toHaveAttribute('aria-modal', 'true')
        expect(await rowHeight(domRowOf(page, 'nadia.benali@example.com'))).toBe(heightAtRest)
        const suspend = page.waitForRequest((request) =>
          request.url().includes('/api/mock/suspend')
        )
        await dialog.getByRole('button', { name: 'Suspend', exact: true }).click()
        expect((await suspend).postDataJSON()).toEqual({ id: 'acc-1' })
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-005: Delete waits for the typed email before it runs', async () => {
        await menuTrigger(page, 'tom.richter@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click()
        const dialog = page.getByRole('alertdialog', { name: 'Delete this account' })
        const confirm = dialog.getByRole('button', { name: 'Delete', exact: true })
        await expect(confirm).toBeDisabled()
        await dialog
          .getByRole('textbox', { name: 'Type the email address to confirm' })
          .fill('tom.richter@example.com')
        const remove = page.waitForRequest((request) => request.url().includes('/api/mock/delete'))
        await confirm.click()
        expect((await remove).postDataJSON()).toEqual({ id: 'acc-2' })
        expect(writes.map(pathOf)).toEqual([
          '/api/mock/resend-invite',
          '/api/mock/set-role',
          '/api/mock/suspend',
          '/api/mock/delete',
        ])
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-007: an inline grid keeps its buttons and asks in the same modal dialog', async () => {
        const inlineWrites = await openDirectory(page, startServerWithSchema, 'inline')
        const row = rowOf(page, 'nadia.benali@example.com')
        const heightAtRest = await rowHeight(domRowOf(page, 'nadia.benali@example.com'))
        await row.getByRole('button', { name: 'Suspend', exact: true }).click()
        const dialog = page.getByRole('alertdialog', { name: 'Suspend this account?' })
        await expect(dialog).toHaveAttribute('aria-modal', 'true')
        await expect(
          domRowOf(page, 'nadia.benali@example.com').locator('[role="alertdialog"]')
        ).toHaveCount(0)
        expect(await rowHeight(domRowOf(page, 'nadia.benali@example.com'))).toBe(heightAtRest)
        await dialog.getByRole('button', { name: 'Cancel' }).click()
        expect(inlineWrites).toHaveLength(0)
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-008: no rowActions key keeps inline buttons and the in-row select', async () => {
        await openDirectory(page, startServerWithSchema, undefined)
        const row = rowOf(page, 'nadia.benali@example.com')
        await expect(menuTrigger(page, 'nadia.benali@example.com')).toHaveCount(0)
        await row.getByRole('button', { name: 'Change role', exact: true }).click()
        await expect(row.getByRole('combobox', { name: 'Role' })).toHaveValue('member')
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-010: a row confirm is red only for a destructive action', async () => {
        await startServerWithSchema(confirmWeightApp as never, { freshDatabase: true })
        await installDirectoryMocks(page)
        await page.goto('/accounts')
        await waitForIslandReady(page, '[data-island="table"]')
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Pause' }).click()
        const pauseDialog = page.getByRole('alertdialog', { name: 'Pause this account?' })
        await expectTokenBound(
          pauseDialog.getByRole('button', { name: 'Pause', exact: true }),
          'background-color',
          PRIMARY_ROLE
        )
        await pauseDialog.getByRole('button', { name: 'Cancel' }).click()
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Archive' }).click()
        const archiveDialog = page.getByRole('alertdialog', { name: 'Archive this account?' })
        await expectTokenBound(
          archiveDialog.getByRole('button', { name: 'Archive', exact: true }),
          'color',
          DESTRUCTIVE_ROLE
        )
        await archiveDialog.getByRole('button', { name: 'Cancel' }).click()
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-013: an irreversible row confirm fills its button in solid destructive, a reversible one keeps the tint', async () => {
        await startServerWithSchema(irreversibleConfirmApp('menu') as never, {
          freshDatabase: true,
        })
        await installDirectoryMocks(page)
        await page.goto('/accounts')
        await waitForIslandReady(page, '[data-island="table"]')
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Suspend' }).click()
        const suspendDialog = page.getByRole('alertdialog', {
          name: 'Suspend nadia.benali@example.com?',
        })
        const suspend = suspendDialog.getByRole('button', { name: 'Suspend', exact: true })
        await expectTokenBound(suspend, 'color', DESTRUCTIVE_ROLE)
        expect(isTranslucent(await backgroundOf(suspend)), 'Suspend is not a tint').toBe(true)
        await suspendDialog.getByRole('button', { name: 'Cancel' }).click()
        await expect(page.getByRole('alertdialog')).toHaveCount(0)
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Delete account' }).click()
        const deleteDialog = page.getByRole('alertdialog', {
          name: 'Delete nadia.benali@example.com?',
        })
        const remove = deleteDialog.getByRole('button', { name: 'Delete account', exact: true })
        await expectTokenBound(remove, 'background-color', DESTRUCTIVE_ROLE)
        expect(isTranslucent(await backgroundOf(remove)), 'Delete account is a tint').toBe(false)
        await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-009: every action column the reader sees feeds one menu per row', async () => {
        await startServerWithSchema(twoColumnDirectoryApp as never, { freshDatabase: true })
        await installDirectoryMocks(page)
        await createAuthenticatedAdmin({ email: 'admin@example.com' })
        await page.goto('/accounts')
        await waitForIslandReady(page, '[data-island="table"]')
        const nadia = rowOf(page, 'nadia.benali@example.com')
        await expect(nadia.getByRole('button', { name: /^(Account|Actions) for / })).toHaveCount(1)
        await menuTrigger(page, 'nadia.benali@example.com').click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
          'Open',
          'Change role',
          'Suspend',
        ])
        await page.keyboard.press('Escape')
        await createAuthenticatedMember({ email: 'member@example.com' })
        await page.goto('/accounts')
        await waitForIslandReady(page, '[data-island="table"]')
        const triggers = rowOf(page, 'nadia.benali@example.com').getByRole('button', {
          name: /^(Account|Actions) for /,
        })
        await expect(triggers).toHaveCount(1)
        await triggers.click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Open'])
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-011: a row action body fills $record and $param at every depth', async () => {
        await startServerWithSchema(projectMembersApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO members (id, name, email) VALUES (7, 'Inès Moreau', 'ines.moreau@example.com')",
        ])
        const sent: unknown[] = []
        await page.route('**/api/mock/grants', async (route) => {
          sent.push(route.request().postDataJSON())
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
        })
        await page.goto('/projects/42/members')
        await page
          .getByRole('grid', { name: 'Members' })
          .getByRole('row', { name: /Inès Moreau/ })
          .getByRole('button', { name: 'Grant access' })
          .click()
        await expect.poll(() => sent.length).toBe(1)
        expect(sent[0]).toEqual({
          requested_by: 'ines.moreau@example.com',
          fields: {
            user_id: '7',
            table_slug: 'projects',
            record_ids: ['42'],
            note: 'Granted to Inès Moreau',
            audience: { emails: ['ines.moreau@example.com'] },
          },
        })
      })

      await test.step('APP-PAGES-DATATABLE-ROWMENU-014: a row value in an action address is one value, or nothing is sent', async () => {
        // Same boot as -011: the members page also offers "Return badge"
        await executeQuery([
          "INSERT INTO badges (id, holder) VALUES (2, 'Chloé Martin'), (3, 'Visitor'), (4, 'Hugo Lefèvre')",
          "INSERT INTO members (id, name, email, badge) VALUES (8, 'Chloé Martin', 'chloe.martin@example.com', '2'), (9, 'Hugo Lefèvre', 'hugo.lefevre@example.com', '3/4')",
        ])
        const returned: string[] = []
        page.on('request', (request) => {
          if (request.method() === 'DELETE') returned.push(new URL(request.url()).pathname)
        })
        await page.goto('/projects/42/members')
        const members = page.getByRole('grid', { name: 'Members' })
        await members
          .getByRole('row', { name: /Chloé Martin/ })
          .getByRole('button', { name: 'Return badge' })
          .click()
        await expect(page.getByText('Badge returned')).toBeVisible()
        await members
          .getByRole('row', { name: /Hugo Lefèvre/ })
          .getByRole('button', { name: 'Return badge' })
          .click()
        await expect(page.getByText('Badge not returned')).toBeVisible()
        expect(returned).toEqual(['/api/tables/badges/records/2'])
        expect(
          await executeQuery('SELECT id FROM badges WHERE deleted_at IS NULL ORDER BY id')
        ).toMatchObject({ rows: [{ id: 3 }, { id: 4 }] })
      })
    }
  )
})
