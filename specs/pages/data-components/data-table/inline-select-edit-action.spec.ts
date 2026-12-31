/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC table **inline select-edit action** capability.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-INLINE-SELECT-EDIT
 *
 * An action-column item normally renders a button that DISPATCHES its action immediately. The
 * optional `editSelect` block turns that button into a per-row inline SINGLE-SELECT editor:
 * clicking the trigger reveals a `<select>` (accessible name `editSelect.label`) preset to the
 * row's current `editSelect.field` value, plus a commit button (`saveLabel`, default
 * "Enregistrer"). On commit the item's `action` is dispatched with the PICKED value overriding
 * `$record.<field>` — so a `fetch` body referencing `$record.<field>` resolves to the SELECTION,
 * POSTing an ARBITRARY endpoint (NOT the records API the field-column `editable` flag PATCHes). The
 * grid then reads itself again so the cell reflects the new value.
 *
 * It suits any "change this one value through its own endpoint" gesture, such as changing an
 * account's role. It is proven here on a PLAIN app over a `dataSource.system` grid + two mocked
 * custom endpoints (no admin surface, no auth), the grid reading itself again after the action.
 *
 * Each test's FIRST assertion anchors on the inline `<select>` appearing after the trigger click,
 * before the POST and the re-read are checked.
 */

const MOCK_ACCOUNTS_PATTERN = /\/api\/mock\/accounts/
const MOCK_SET_ROLE_PATTERN = /\/api\/mock\/set-role/

// A plain (no-auth) app whose single page mounts a SYSTEM-source directory grid fed by a mocked
// read endpoint, with an action column carrying the `editSelect` inline editor. The editor's commit
// `action` POSTs a mocked custom endpoint (NOT the records API) with the picked role overriding
// `$record.role`, then the grid reads itself again so the cell reflects the new role.
const editSelectApp = {
  name: 'data-table-inline-select-edit-app',
  pages: [
    {
      id: 'edit-select',
      name: 'edit-select',
      path: '/edit-select',
      meta: { lang: 'fr-FR', title: 'Comptes', description: 'Inline role editor' },
      components: [
        {
          type: 'table',
          props: { id: 'accounts-grid' },
          // SYSTEM source: the grid reads the mocked directory endpoint (flat rows,
          // so a `role` column resolves to assertable cell text — unlike the
          // records API which nests values under `fields`).
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'E-mail' },
            { field: 'role', label: 'Rôle' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Modifier le rôle',
                  // The inline select editor: opens a <select> named "Rôle" preset to
                  // the row's role; on commit the picked value overrides $record.role.
                  editSelect: {
                    field: 'role',
                    label: 'Rôle',
                    saveLabel: 'Enregistrer',
                    options: [{ value: 'member' }, { value: 'editor' }, { value: 'admin' }],
                  },
                  // The commit action: POST an ARBITRARY endpoint with the picked role; the grid
                  // then reads itself again.
                  action: {
                    type: 'fetch',
                    url: '/api/mock/set-role',
                    method: 'POST',
                    body: { id: '$record.id', role: '$record.role' },
                    onSuccess: {
                      type: 'toast',
                      message: 'Rôle mis à jour',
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
 * Install the two mocked endpoints over a mutable in-test account list:
 *  - GET  /api/mock/accounts  → `{ items: [...] }` (reflects mutations)
 *  - POST /api/mock/set-role  → mutate the matching row's role, return 200
 * The closure-held `accounts` array is what makes the refetch observable: the POST
 * mutates it, and the next GET (driven by the write's own refresh) returns the new role.
 */
async function installAccountMocks(
  page: Page,
  accounts: Array<{ id: string; email: string; role: string }>
): Promise<void> {
  // Regex routes (NOT a glob) so the mock intercepts the grid's request even when
  // it appends sort/pagination/search query params (a `**/path` glob would miss a
  // `?…` suffix and the request would 404 against the real server).
  await page.route(MOCK_ACCOUNTS_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: accounts }),
    })
  )
  await page.route(MOCK_SET_ROLE_PATTERN, async (route) => {
    const payload = route.request().postDataJSON() as { id?: string; role?: string }
    const target = accounts.find((account) => account.id === payload.id)
    if (target && typeof payload.role === 'string') target.role = payload.role
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

const MOCK_MEMBERS_PATTERN = /\/api\/mock\/members/
const MOCK_SET_GROUPS_PATTERN = /\/api\/mock\/set-groups/

// The LIST-valued sibling of `editSelectApp`: a directory whose rows carry the
// groups each person belongs to, and a "Change groups" item whose `editSelect`
// declares `multiple: true`. The commit PUTs the whole picked set, which is what
// a membership editor has to send — a single value cannot say "in these two
// groups and no longer in the third".
const editMultiSelectApp = {
  name: 'data-table-inline-multi-select-edit-app',
  pages: [
    {
      id: 'edit-groups',
      name: 'edit-groups',
      path: '/edit-groups',
      meta: { lang: 'en-US', title: 'Members', description: 'Inline group editor' },
      components: [
        {
          type: 'table',
          props: { id: 'members-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/members', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'groups', label: 'Groups' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Change groups',
                  editSelect: {
                    field: 'groups',
                    label: 'Groups',
                    saveLabel: 'Save',
                    multiple: true,
                    options: [
                      { value: 'facilitation' },
                      { value: 'coaching' },
                      { value: 'mentoring' },
                    ],
                  },
                  action: {
                    type: 'fetch',
                    url: '/api/mock/set-groups/$record.id',
                    method: 'PUT',
                    body: { groups: '$record.groups' },
                    onSuccess: {
                      type: 'toast',
                      message: 'Groups updated',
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
 * Mock the member directory and its membership write over one mutable list, so
 * a refetch after the PUT reads back what the PUT stored.
 */
async function installMemberMocks(
  page: Page,
  members: Array<{ id: string; email: string; groups: string[] }>
): Promise<void> {
  await page.route(MOCK_MEMBERS_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: members }),
    })
  )
  await page.route(MOCK_SET_GROUPS_PATTERN, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()
    const payload = route.request().postDataJSON() as { groups?: string[] }
    const target = members.find((member) => member.id === id)
    if (target && Array.isArray(payload.groups)) target.groups = payload.groups
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

// The same "Change groups" item with its options read from a table that holds
// no rows yet — the shape of an app that has not declared a single group. The
// editor cannot offer a choice, and has to say so rather than open an empty box.
const editEmptySourceApp = {
  name: 'data-table-inline-select-edit-empty-source-app',
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'edit-teams',
      name: 'edit-teams',
      path: '/edit-teams',
      meta: { lang: 'en-US', title: 'Members', description: 'Inline group editor, no groups' },
      components: [
        {
          type: 'table',
          props: { id: 'members-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/members', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'groups', label: 'Groups' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Change groups',
                  editSelect: {
                    field: 'groups',
                    label: 'Groups',
                    saveLabel: 'Save',
                    multiple: true,
                    optionsSource: { table: 'teams', displayField: 'name', valueField: 'name' },
                  },
                  action: {
                    type: 'fetch',
                    url: '/api/mock/set-groups/$record.id',
                    method: 'PUT',
                    body: { groups: '$record.groups' },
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
 * Whether every option of a list box is drawn inside the box: no option is cut
 * off by the control's own height, and none is pushed past its edges.
 */
async function listboxShowsEveryOption(page: Page, name: string): Promise<boolean> {
  return page.getByRole('listbox', { name }).evaluate((element) => {
    const box = element.getBoundingClientRect()
    const fits = Array.from(element.querySelectorAll('option')).every((option) => {
      const rect = option.getBoundingClientRect()
      return rect.height > 0 && rect.top >= box.top && rect.bottom <= box.bottom
    })
    return fits && element.scrollHeight <= element.clientHeight
  })
}

/**
 * A list cell's entries, read as a grid cell draws them: the chips that fit its
 * column, then one « +N » chip whose accessible name lists the rest. A narrow
 * column (a phone, without phone rows) shows fewer chips and a larger « +N »,
 * never the entries joined into one text.
 */
async function expectCellReadsAsChips(cell: Locator, entries: readonly string[]): Promise<void> {
  await expect
    .poll(async () => {
      const shown = await cell.locator('span > span:not([role="img"])').allTextContents()
      const more = cell.getByRole('img', { name: /^\+\d+:/ })
      const label = (await more.count()) === 0 ? undefined : await more.getAttribute('aria-label')
      const rest =
        label === undefined || label === null ? [] : label.replace(/^\+\d+: /, '').split(', ')
      return [...shown, ...rest]
    })
    .toEqual(entries)
  await expect(cell).not.toContainText(entries.join(','))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-INLINE-SELECT-EDIT: table inline select-edit action', () => {
  test(
    'APP-PAGES-DATATABLE-EDITSELECT-001: the editSelect trigger reveals an inline <select> preset to the row value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a system-source grid with one account whose role is "member"
      await startServerWithSchema(editSelectApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      await page.goto('/edit-select')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /alice@example\.com/ })
      await expect(row.getByRole('cell', { name: 'member' })).toBeVisible()

      // WHEN: the operator clicks the row's "Modifier le rôle" trigger
      await row.getByRole('button', { name: 'Modifier le rôle' }).click()

      // THEN: an inline <select> named "Rôle" appears, preset to the row's value, rather than the
      // action being dispatched at once.
      const select = row.getByRole('combobox', { name: 'Rôle' })
      await expect(select).toBeVisible()
      await expect(select).toHaveValue('member')
    }
  )

  test(
    'APP-PAGES-DATATABLE-EDITSELECT-002: committing a picked option POSTs the custom endpoint with the picked value overriding $record.field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a system-source grid with one "member" account
      await startServerWithSchema(editSelectApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      await page.goto('/edit-select')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /alice@example\.com/ })

      // WHEN: the operator opens the editor, picks "editor", and commits
      await row.getByRole('button', { name: 'Modifier le rôle' }).click()
      // The inline <select> the trigger opened.
      await row.getByRole('combobox', { name: 'Rôle' }).selectOption('editor')
      const setRoleReq = page.waitForRequest(
        (req) => MOCK_SET_ROLE_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await row.getByRole('button', { name: 'Enregistrer' }).click()

      // THEN: the commit POSTs the ARBITRARY endpoint with the PICKED role (not the
      // row's stored "member") — $record.role resolved to the selection.
      const request = await setRoleReq
      expect(request.postDataJSON()).toMatchObject({ id: 'u1', role: 'editor' })
    }
  )

  test(
    'APP-PAGES-DATATABLE-EDITSELECT-004: with multiple, the editor is a multi-select preset to every value of a list field, and saving sends the picked list, possibly empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a member who belongs to one group, on a grid whose "Change groups"
      // item edits the `groups` list with `editSelect.multiple`
      await startServerWithSchema(editMultiSelectApp)
      await installMemberMocks(page, [
        { id: 'm1', email: 'camille@example.com', groups: ['facilitation'] },
      ])
      await page.goto('/edit-groups')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /camille@example\.com/ })

      // WHEN: the operator opens the editor
      await row.getByRole('button', { name: 'Change groups' }).click()

      // THEN: it is a LIST box, not a dropdown, and it opens on what the row holds.
      // A single <select> preset to the array would show one value at best — the
      // operator would read "facilitation" and never see the rest of the list.
      const groups = row.getByRole('listbox', { name: 'Groups' })
      await expect(groups).toBeVisible()
      await expect(groups).toHaveValues(['facilitation'])

      // WHEN: a second group is picked and the edit saved
      await groups.selectOption(['facilitation', 'coaching'])
      const firstWrite = page.waitForRequest(
        (req) => MOCK_SET_GROUPS_PATTERN.test(req.url()) && req.method() === 'PUT'
      )
      await row.getByRole('button', { name: 'Save' }).click()

      // THEN: the action receives the WHOLE picked set, in the order the options
      // list it, at the row's address
      const sent = await firstWrite
      expect(new URL(sent.url()).pathname).toBe('/api/mock/set-groups/m1')
      expect(sent.postDataJSON()).toEqual({ groups: ['facilitation', 'coaching'] })

      // WHEN: the editor is reopened, after the refetch, and every group cleared
      await row.getByRole('button', { name: 'Change groups' }).click()
      await expect(groups).toHaveValues(['facilitation', 'coaching'])
      await groups.selectOption([])
      const secondWrite = page.waitForRequest(
        (req) => MOCK_SET_GROUPS_PATTERN.test(req.url()) && req.method() === 'PUT'
      )
      await row.getByRole('button', { name: 'Save' }).click()

      // THEN: an empty selection is sent as an empty list — "in no group" is an
      // answer, and a commit that sent nothing (or the stale list) would leave the
      // person in groups the operator just took them out of
      expect((await secondWrite).postDataJSON()).toEqual({ groups: [] })
    }
  )

  test(
    'APP-PAGES-DATATABLE-EDITSELECT-005: the multi-select editor shows every option unclipped, even on a phone, takes focus as it opens, and hands it back to its trigger when dismissed or saved; a list cell reads as chips',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a phone-width viewport and a member in one of three groups
      await page.setViewportSize({ width: 375, height: 812 })
      await startServerWithSchema(editMultiSelectApp)
      await installMemberMocks(page, [
        { id: 'm1', email: 'camille@example.com', groups: ['facilitation'] },
      ])
      await page.goto('/edit-groups')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /camille@example\.com/ })
      const trigger = row.getByRole('button', { name: 'Change groups' })

      // WHEN: the operator opens the editor
      await trigger.click()

      // THEN: the list box holds focus, and draws all three options inside itself,
      // wide enough to read
      const groups = row.getByRole('listbox', { name: 'Groups' })
      await expect(groups).toBeFocused()
      expect(await listboxShowsEveryOption(page, 'Groups')).toBe(true)
      expect((await groups.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(160)

      // WHEN: Escape dismisses it
      await page.keyboard.press('Escape')

      // THEN: the editor is gone and focus is back on the trigger, not the page
      await expect(groups).toHaveCount(0)
      await expect(trigger).toBeFocused()

      // WHEN: the editor is reopened, a second group picked, and Save pressed
      // from the keyboard
      await trigger.press('Enter')
      await expect(groups).toBeFocused()
      await groups.selectOption(['facilitation', 'coaching'])
      const write = page.waitForRequest(
        (req) => MOCK_SET_GROUPS_PATTERN.test(req.url()) && req.method() === 'PUT'
      )
      await row.getByRole('button', { name: 'Save' }).press('Enter')
      await write

      // THEN: once the row has re-read, its list cell reads as one chip per group
      // — not as "facilitation,coaching" — on one line: the phone's narrow column
      // shows the chips that fit and names the rest in its « +N » chip; focus is
      // on the trigger again
      const groupsCell = row.getByRole('cell', { name: /coaching/ })
      await expectCellReadsAsChips(groupsCell, ['facilitation', 'coaching'])
      await expect(trigger).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DATATABLE-EDITSELECT-006: when the options source resolves to nothing, the editor says there is nothing to choose and offers only Cancel; an empty list cell reads as the empty-cell dash',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a "Change groups" editor whose options come from a table with no rows
      await startServerWithSchema(editEmptySourceApp)
      await installMemberMocks(page, [{ id: 'm1', email: 'camille@example.com', groups: [] }])
      await page.goto('/edit-teams')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /camille@example\.com/ })
      const trigger = row.getByRole('button', { name: 'Change groups' })

      // AND: a member in no group reads as the dash every empty cell shows, not a
      // blank
      await expect(row.getByRole('cell', { name: '—', exact: true })).toHaveCount(1)

      // WHEN: the operator opens the editor
      await trigger.click()

      // THEN: a hint, named after the editor's label, stands where the list box
      // would — no empty box, and nothing to save
      await expect(row.getByText('No Groups to choose from')).toBeVisible()
      await expect(row.getByRole('listbox')).toHaveCount(0)
      await expect(row.getByRole('button', { name: 'Save' })).toHaveCount(0)
      const cancel = row.getByRole('button', { name: 'Cancel' })
      await expect(cancel).toBeFocused()

      // WHEN: it is dismissed
      await cancel.click()

      // THEN: the trigger is back, and holds focus
      await expect(row.getByText('No Groups to choose from')).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the inline select-edit.
  // Single-dialect (postgres): the grid reads its rows from MOCKED endpoints
  // (installAccountMocks) and the editor + custom-endpoint POST + system refetch
  // are all client-side/mocked, so the workflow is dialect-agnostic. Behaviour-only.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-EDITSELECT-REGRESSION: the inline select-edit reveals a preset <select>, POSTs the picked value to a custom endpoint, and refetches the dataSource.system grid',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(editSelectApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      await page.goto('/edit-select')
      await waitForIslandReady(page, '[data-island="table"]')
      const row = page.getByRole('row', { name: /alice@example\.com/ })

      await test.step('APP-PAGES-DATATABLE-EDITSELECT-001: the trigger reveals an inline <select> preset to the row value', async () => {
        await expect(row.getByRole('cell', { name: 'member' })).toBeVisible()
        await row.getByRole('button', { name: 'Modifier le rôle' }).click()
        const select = row.getByRole('combobox', { name: 'Rôle' })
        await expect(select).toBeVisible()
        await expect(select).toHaveValue('member')
      })

      await test.step('APP-PAGES-DATATABLE-EDITSELECT-002: committing the picked option POSTs the custom endpoint with the picked value', async () => {
        await row.getByRole('combobox', { name: 'Rôle' }).selectOption('editor')
        const setRoleReq = page.waitForRequest(
          (req) => MOCK_SET_ROLE_PATTERN.test(req.url()) && req.method() === 'POST'
        )
        await row.getByRole('button', { name: 'Enregistrer' }).click()
        const request = await setRoleReq
        expect(request.postDataJSON()).toMatchObject({ id: 'u1', role: 'editor' })
      })

      await test.step('APP-PAGES-DATATABLE-EDITSELECT-004: with multiple, the editor is a multi-select preset to every value of a list field, and saving sends the picked list, possibly empty', async () => {
        await startServerWithSchema(editMultiSelectApp)
        await installMemberMocks(page, [
          { id: 'm1', email: 'camille@example.com', groups: ['facilitation'] },
        ])
        await page.goto('/edit-groups')
        await waitForIslandReady(page, '[data-island="table"]')
        const member = page.getByRole('row', { name: /camille@example\.com/ })
        const groups = member.getByRole('listbox', { name: 'Groups' })

        await member.getByRole('button', { name: 'Change groups' }).click()
        await expect(groups).toHaveValues(['facilitation'])
        await groups.selectOption(['facilitation', 'coaching'])
        const firstWrite = page.waitForRequest(
          (req) => MOCK_SET_GROUPS_PATTERN.test(req.url()) && req.method() === 'PUT'
        )
        await member.getByRole('button', { name: 'Save' }).click()
        expect((await firstWrite).postDataJSON()).toEqual({ groups: ['facilitation', 'coaching'] })

        await member.getByRole('button', { name: 'Change groups' }).click()
        await expect(groups).toHaveValues(['facilitation', 'coaching'])
        await groups.selectOption([])
        const secondWrite = page.waitForRequest(
          (req) => MOCK_SET_GROUPS_PATTERN.test(req.url()) && req.method() === 'PUT'
        )
        await member.getByRole('button', { name: 'Save' }).click()
        expect((await secondWrite).postDataJSON()).toEqual({ groups: [] })
      })

      await test.step('APP-PAGES-DATATABLE-EDITSELECT-005: the multi-select editor shows every option unclipped, takes focus as it opens, and hands it back to its trigger; a list cell reads as chips', async () => {
        const member = page.getByRole('row', { name: /camille@example\.com/ })
        const trigger = member.getByRole('button', { name: 'Change groups' })
        const groups = member.getByRole('listbox', { name: 'Groups' })

        await trigger.click()
        await expect(groups).toBeFocused()
        expect(await listboxShowsEveryOption(page, 'Groups')).toBe(true)
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()

        await trigger.press('Enter')
        await groups.selectOption(['coaching', 'mentoring'])
        await member.getByRole('button', { name: 'Save' }).press('Enter')
        const groupsCell = member.getByRole('cell', { name: /mentoring/ })
        await expectCellReadsAsChips(groupsCell, ['coaching', 'mentoring'])
        await expect(trigger).toBeFocused()
      })

      await test.step('APP-PAGES-DATATABLE-EDITSELECT-006: an options source that resolves to nothing gives a hint and only Cancel', async () => {
        await startServerWithSchema(editEmptySourceApp)
        await installMemberMocks(page, [{ id: 'm1', email: 'camille@example.com', groups: [] }])
        await page.goto('/edit-teams')
        await waitForIslandReady(page, '[data-island="table"]')
        const member = page.getByRole('row', { name: /camille@example\.com/ })
        const trigger = member.getByRole('button', { name: 'Change groups' })

        await trigger.click()
        await expect(member.getByText('No Groups to choose from')).toBeVisible()
        await expect(member.getByRole('listbox')).toHaveCount(0)
        await expect(member.getByRole('button', { name: 'Save' })).toHaveCount(0)
        await member.getByRole('button', { name: 'Cancel' }).click()
        await expect(trigger).toBeFocused()
      })
    }
  )
})
