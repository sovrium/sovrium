/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { countDocumentLoads, recordRequests, TOAST } from './_write-refresh'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Browser, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract, forms: every form and record
 * action changes the page in place, a move to another page of the app starts on
 * the answer without loading the document, and a delete can be undone.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/record-forms.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-RECORD-FORMS
 * Decision: DEC-1667
 *
 * The edit form, a form redirect and the delete button load no document; a dialog form, a
 * questionnaire, a public form and a picker's « create » show what they wrote in the lists of the
 * page.
 *
 * FORMS-002 is the no-script path: the edit form then posts natively (DEC-1667 point 8).
 *
 * Boots: the project desk alone, for every criterion and for the regression.
 */

// ─── The project desk ───────────────────────────────────────────────────────

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/**
 * A joinery's project desk: projects for clients, a client survey run as a
 * questionnaire, and a public guestbook. Every form is a `forms[]` entry placed
 * on a page; the record page edits and deletes its project.
 */
const PROJECT_DESK_APP = {
  name: 'project-desk-forms',
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: OPEN,
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'projects',
      permissions: OPEN,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
          allowCreate: true,
        },
      ],
    },
    {
      id: 3,
      name: 'feedback',
      permissions: OPEN,
      fields: [
        { id: 1, name: 'rating', type: 'single-select', options: ['Good', 'Great'] },
        { id: 2, name: 'comment', type: 'single-line-text' },
      ],
    },
    {
      id: 4,
      name: 'guestbook',
      permissions: OPEN,
      fields: [
        { id: 1, name: 'author', type: 'single-line-text', required: true },
        { id: 2, name: 'message', type: 'single-line-text', required: true },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-project',
      title: 'New project',
      submitTo: { table: 'projects' },
      display: { submitLabel: 'Add project' },
      fields: [{ kind: 'table-field', column: 'name', required: true }],
      onSuccess: { type: 'toast', message: 'Project added' },
    },
    {
      id: 2,
      name: 'start-project',
      title: 'Start a project',
      submitTo: { table: 'projects' },
      display: { submitLabel: 'Start' },
      fields: [{ kind: 'table-field', column: 'name', required: true }],
      onSuccess: { type: 'redirect', url: '/projects/$record.id' },
    },
    {
      id: 3,
      name: 'client-survey',
      title: 'How did we do?',
      submitTo: { table: 'feedback' },
      fields: [
        { kind: 'table-field', column: 'rating' },
        { kind: 'table-field', column: 'comment' },
      ],
    },
    {
      id: 4,
      name: 'guestbook',
      title: 'Sign the guestbook',
      submitTo: { table: 'guestbook' },
      display: { submitLabel: 'Sign' },
      fields: [
        { kind: 'table-field', column: 'author', required: true },
        { kind: 'table-field', column: 'message', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-GB', title: 'Projects', description: 'Every project' },
      components: [
        { type: 'text', element: 'h1', content: 'Projects' },
        {
          type: 'list',
          props: { 'data-testid': 'projects-list' },
          dataSource: { table: 'projects', sort: [{ field: 'name', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
        { type: 'link', props: { href: '/projects/201' }, content: 'Open the oak kitchen' },
        {
          type: 'button',
          props: {
            id: 'open-new-project',
            label: 'New project',
            interactions: { click: { modal: 'new-project-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'new-project-dialog', title: 'New project' },
          formRef: 'new-project',
        },
      ],
    },
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-GB', title: 'Project', description: 'One project' },
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'form',
          dataSource: { table: 'projects' },
          fields: [{ field: 'name', label: 'Name' }],
          action: { type: 'crud', operation: 'update', table: 'projects' },
        },
        {
          type: 'button',
          props: { id: 'delete-project' },
          action: { type: 'crud', operation: 'delete', table: 'projects' },
          content: 'Delete project',
        },
      ],
    },
    // The same record page inside an app shell that names its own main region
    // (a `main` container holding the skip target), as a sidebar layout does (-011)
    {
      name: 'project-in-shell',
      path: '/workshop/:id',
      meta: { lang: 'en-GB', title: 'Project', description: 'One project, in the workshop shell' },
      dataSource: { table: 'projects', mode: 'single', param: 'id' },
      components: [
        {
          type: 'container',
          element: 'main',
          props: { id: 'main-content' },
          children: [
            { type: 'text', element: 'h1', content: '$record.name' },
            {
              type: 'form',
              dataSource: { table: 'projects' },
              fields: [{ field: 'name', label: 'Name' }],
              action: { type: 'crud', operation: 'update', table: 'projects' },
            },
          ],
        },
      ],
    },
    {
      name: 'new-project',
      path: '/start',
      meta: { lang: 'en-GB', title: 'Start a project', description: 'A new project' },
      components: [{ type: 'form', formRef: 'start-project' }],
    },
    {
      name: 'clients',
      path: '/clients',
      meta: { lang: 'en-GB', title: 'Clients', description: 'Projects by client' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'projects', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [
            { field: 'name', label: 'Project' },
            { field: 'client', label: 'Client', editable: true },
          ],
        },
        {
          type: 'list',
          props: { 'data-testid': 'clients-list' },
          dataSource: { table: 'clients', sort: [{ field: 'name', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
      ],
    },
    {
      name: 'survey',
      path: '/survey',
      meta: { lang: 'en-GB', title: 'Survey', description: 'Client survey' },
      components: [
        {
          type: 'questionnaire',
          formRef: 'client-survey',
          submitLabel: 'Send',
          items: [
            {
              name: 'rating',
              prompt: 'How was the fitting?',
              choices: [
                { value: 'Good', label: 'Good' },
                { value: 'Great', label: 'Great' },
              ],
            },
            {
              name: 'comment',
              prompt: 'Anything to add?',
              input: { label: 'Comment', placeholder: 'A word' },
            },
          ],
        },
        {
          type: 'list',
          props: { 'data-testid': 'feedback-list' },
          dataSource: { table: 'feedback' },
          listDisplay: { itemTemplate: { title: '$record.rating', subtitle: '$record.comment' } },
        },
      ],
    },
    {
      name: 'guestbook',
      path: '/guestbook',
      meta: { lang: 'en-GB', title: 'Guestbook', description: 'Sign our guestbook' },
      components: [
        { type: 'form', formRef: 'guestbook' },
        {
          type: 'list',
          props: { 'data-testid': 'guestbook-list' },
          dataSource: { table: 'guestbook' },
          listDisplay: { itemTemplate: { title: '$record.author', subtitle: '$record.message' } },
        },
      ],
    },
  ],
} as const

async function resetDesk(executeQuery: ExecuteQueryFn): Promise<void> {
  for (const table of ['projects', 'clients', 'feedback', 'guestbook']) {
    await executeQuery(`DELETE FROM ${table}`)
  }
  await executeQuery("INSERT INTO clients (id, name) VALUES (101, 'Atelier Morel')")
  await executeQuery(
    `INSERT INTO projects (id, name, client) VALUES
      (201, 'Oak kitchen', 101),
      (202, 'Walnut library', 101)`
  )
}

const projectsList = (page: Page): Locator => page.getByTestId('projects-list')
const deletedNotice = (page: Page): Locator => page.locator(TOAST).filter({ hasText: 'Deleted.' })

interface Desk {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

// ─── Criteria ───────────────────────────────────────────────────────────────

async function expectDefaultEditFormSavesInPlace({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/201')
  await waitForIslandReady(page, '[data-island="crud-form"]')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen')
  const documents = countDocumentLoads(page)
  const scriptSaves = recordRequests(
    page,
    (request) =>
      request.resourceType() === 'fetch' &&
      request.method() !== 'GET' &&
      request.url().includes('/api/tables/projects/records/201')
  )

  await page.getByLabel('Name').fill('Oak kitchen with island')
  await page.getByRole('button', { name: /save|update/i }).click()

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen with island')
  expect(scriptSaves.all(), 'the save did not go by script').toHaveLength(1)
  expect(documents.loads(), 'the save loaded the document').toBe(0)
  expect((await executeQuery('SELECT name FROM projects WHERE id = 201')).rows).toEqual([
    { name: 'Oak kitchen with island' },
  ])
}

async function expectNativePostStillSavesWithoutScript({
  browser,
  baseURL,
  executeQuery,
}: {
  readonly browser: Browser
  readonly baseURL: string
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  await resetDesk(executeQuery)
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL })
  try {
    const page = await context.newPage()
    await page.goto('/projects/202')
    await page.getByLabel('Name').fill('Walnut library, two walls')
    await page.getByRole('button', { name: /save|update/i }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Walnut library, two walls')
  } finally {
    await context.close()
  }
  expect((await executeQuery('SELECT name FROM projects WHERE id = 202')).rows).toEqual([
    { name: 'Walnut library, two walls' },
  ])
}

async function expectRedirectToTheNewRecordInPlace({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/start')
  const documents = countDocumentLoads(page)

  await page.getByLabel(/name/i).fill('Ash staircase')
  await page.getByRole('button', { name: 'Start' }).click()

  await expect(page).toHaveURL(/\/projects\/\d+$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ash staircase')
  expect(documents.loads(), 'the move to the new project loaded the document').toBe(0)
}

async function expectDialogCreateShowsInTheList({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects')
  await waitForIslandReady(page, '[data-island="list"]')
  await expect(projectsList(page).getByRole('listitem')).toHaveCount(2)
  const documents = countDocumentLoads(page)

  const opener = page.getByRole('button', { name: 'New project' })
  await opener.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/name/i).fill('Cherry wardrobe')
  await dialog.getByRole('button', { name: 'Add project' }).click()

  await expect(dialog).toBeHidden()
  // Positive control: the project reached the table, so a stale list is a refresh gap
  await expect
    .poll(
      async () =>
        (await executeQuery("SELECT id FROM projects WHERE name = 'Cherry wardrobe'")).rows.length
    )
    .toBe(1)
  await expect(projectsList(page).getByText('Cherry wardrobe')).toBeVisible()
  await expect(opener).toBeFocused()
  expect(documents.loads(), 'the dialog save loaded the document').toBe(0)
}

async function expectDeletingThePageRecordReturnsToItsList({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects')
  await waitForIslandReady(page, '[data-island="list"]')
  await page.getByRole('link', { name: 'Open the oak kitchen' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen')
  const documents = countDocumentLoads(page)

  await page.getByRole('button', { name: 'Delete project' }).click()

  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Projects')
  await expect(deletedNotice(page)).toBeVisible()
  await expect(projectsList(page).getByText('Walnut library')).toBeVisible()
  await expect(projectsList(page).getByText('Oak kitchen')).toHaveCount(0)
  expect(documents.loads(), 'the delete loaded a document').toBe(0)
}

async function expectDeletingAPageOpenedDirectlyGoesToItsParent({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/202')
  await waitForIslandReady(page, '[data-island="crud-form"]')
  const documents = countDocumentLoads(page)

  await page.getByRole('button', { name: 'Delete project' }).click()

  await expect(page).toHaveURL(/\/projects$/)
  await expect(projectsList(page).getByText('Oak kitchen')).toBeVisible()
  await expect(projectsList(page).getByText('Walnut library')).toHaveCount(0)
  expect(documents.loads(), 'the delete loaded a document').toBe(0)
}

async function expectUndoPutsTheRecordBack({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/202')
  await waitForIslandReady(page, '[data-island="crud-form"]')

  await page.getByRole('button', { name: 'Delete project' }).click()
  await expect(projectsList(page).getByText('Walnut library')).toHaveCount(0)
  const undo = deletedNotice(page).getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  await undo.click()

  await expect(page.locator(TOAST).filter({ hasText: 'Restored.' })).toBeVisible()
  await expect(projectsList(page).getByText('Walnut library')).toBeVisible()
  expect((await executeQuery('SELECT deleted_at FROM projects WHERE id = 202')).rows).toEqual([
    { deleted_at: null },
  ])
}

async function expectQuestionnaireAnswerShowsInTheList({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/survey')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)

  await page.getByRole('radio', { name: 'Great' }).click()
  await page.getByPlaceholder('A word').fill('Spotless fitting')
  await page.getByRole('button', { name: 'Send' }).click()

  // Positive control: the answer reached the table, so a stale list is a refresh gap
  await expect
    .poll(async () => (await executeQuery('SELECT comment FROM feedback')).rows)
    .toEqual([{ comment: 'Spotless fitting' }])
  await expect(page.getByTestId('feedback-list').getByText('Spotless fitting')).toBeVisible()
  expect(documents.loads()).toBe(0)
}

async function expectPickerCreateJoinsTheClientsList({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/clients')
  await waitForIslandReady(page, '[data-island="table"]')
  const clients = page.getByTestId('clients-list')
  await expect(clients.getByRole('listitem')).toHaveCount(1)

  const cell = page
    .locator('tr[data-slot="table-row"]')
    .filter({ hasText: 'Walnut library' })
    .locator('td[data-field="client"]')
  await cell.dblclick()
  await page.keyboard.type('Maison Ferrand')
  await page.getByRole('option', { name: /create/i }).click()

  await expect(cell).toContainText('Maison Ferrand')
  await expect(clients.getByText('Maison Ferrand')).toBeVisible()
}

async function expectVisitorGuestbookEntryShowsInPlace({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/guestbook')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)

  await page.getByLabel(/author/i).fill('Camille')
  await page.getByLabel(/message/i).fill('Lovely workshop, thank you')
  await page.getByRole('button', { name: 'Sign' }).click()

  // Positive control: the entry reached the table, so a stale list is a refresh gap
  await expect
    .poll(async () => (await executeQuery('SELECT author FROM guestbook')).rows)
    .toEqual([{ author: 'Camille' }])
  await expect(
    page.getByTestId('guestbook-list').getByText('Lovely workshop, thank you')
  ).toBeVisible()
  expect(documents.loads()).toBe(0)
}

async function expectOwnMainRegionRedrawnInPlace({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/workshop/201')
  await waitForIslandReady(page, '[data-island="crud-form"]')
  // The page's own `main` is the one landmark (control: the shell is drawn)
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen')
  const documents = countDocumentLoads(page)

  await page.getByLabel('Name').fill('Oak kitchen with pantry')
  await page.getByRole('button', { name: /save|update/i }).click()

  // Positive control: the save reached the table, so a stale heading is a refresh gap
  await expect
    .poll(async () => (await executeQuery('SELECT name FROM projects WHERE id = 201')).rows)
    .toEqual([{ name: 'Oak kitchen with pantry' }])
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen with pantry')
  expect(documents.loads(), 'the save loaded the document').toBe(0)
}

// ─── The Undo notice, for every person (FORMS-012 to -014) ─────────────────

/** The Undo button of the « Deleted. » notice. */
const undoButton = (page: Page): Locator =>
  deletedNotice(page).getByRole('button', { name: 'Undo' })

/**
 * Which ELEMENT holds the focus, or `BODY`: its tag, id, role, own label and
 * test id, then its place in the document (each ancestor's tag and position
 * up to the nearest one with an id). Never its descendants' text, which
 * changes when the page around it redraws (the record Undo brings back is
 * drawn inside the main region that held the focus).
 */
const focusedElement = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement
    if (active === null || active === document.body) return 'BODY'
    const own = ['role', 'aria-label', 'aria-labelledby', 'name', 'data-testid']
      .map((attribute) => `${attribute}=${active.getAttribute(attribute) ?? ''}`)
      .join(';')
    const path: string[] = []
    let node: Element | null = active
    while (node !== null && node !== document.body) {
      if (node.id !== '') {
        path.unshift(`${node.tagName}#${node.id}`)
        break
      }
      const position =
        node.parentElement === null ? 0 : Array.from(node.parentElement.children).indexOf(node)
      path.unshift(`${node.tagName}:${position}`)
      node = node.parentElement
    }
    return `${path.join('>')}[${own}]`
  })

async function expectUndoStaysUntilDismissed({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/202')
  await waitForIslandReady(page, '[data-island="crud-form"]')

  await page.getByRole('button', { name: 'Delete project' }).click()
  await expect(undoButton(page)).toBeVisible()

  // Longer than any timed notice: a person reading slowly, or with a screen
  // magnifier, still finds it
  await page.waitForTimeout(6500)
  await expect(undoButton(page)).toBeVisible()

  // And it still works
  await undoButton(page).click()
  const restored = page.locator(TOAST).filter({ hasText: 'Restored.' })
  await expect(restored).toBeVisible()
  await expect(projectsList(page).getByText('Walnut library')).toBeVisible()
  expect((await executeQuery('SELECT deleted_at FROM projects WHERE id = 202')).rows).toEqual([
    { deleted_at: null },
  ])

  // « Restored. » carries no action, so it closes on its own: still there a
  // moment later, gone a few seconds after (its 5 s, with room for a slow run)
  await page.waitForTimeout(3000)
  await expect(restored).toBeVisible()
  await expect(restored).toBeHidden({ timeout: 6000 })
}

async function expectUndoReachedByKeyboardAlone({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/202')
  await waitForIslandReady(page, '[data-island="crud-form"]')

  // With the keyboard only: the focus on Delete project, then Enter
  await page.getByRole('button', { name: 'Delete project' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/projects$/)
  await expect(undoButton(page)).toBeVisible()
  // The notice did not take the focus from where the person was
  const before = await focusedElement(page)
  expect(await undoButton(page).evaluate((button) => button === document.activeElement)).toBe(false)

  // Alt+T takes the focus to the newest notice, on its Undo
  await page.keyboard.press('Alt+KeyT')
  await expect(undoButton(page)).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page.locator(TOAST).filter({ hasText: 'Restored.' })).toBeVisible()
  await expect(projectsList(page).getByText('Walnut library')).toBeVisible()
  // The notice closed: the focus is back where it was, never on the page body
  const after = await focusedElement(page)
  expect(after, 'the focus fell to the page body').not.toBe('BODY')
  if (before !== 'BODY') expect(after).toBe(before)
  else expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content')
}

async function expectUndoNoticeAnnouncedPolitely({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/202')
  await waitForIslandReady(page, '[data-island="crud-form"]')

  await page.getByRole('button', { name: 'Delete project' }).click()
  await expect(undoButton(page)).toBeVisible()

  // A polite status, not an alert: nothing went wrong
  await expect(deletedNotice(page)).toHaveAttribute('role', 'status')
  // In a landmark named for what it holds and how to reach it
  const notifications = page.getByRole('region', { name: /^Notifications/ })
  await expect(notifications).toHaveAccessibleName(/Alt\+T/i)
  await expect(notifications.getByRole('button', { name: 'Undo' })).toHaveCount(1)

  // A second delete: its notice replaces the first, one Undo at a time
  await page.getByRole('link', { name: 'Open the oak kitchen' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen')
  await page.getByRole('button', { name: 'Delete project' }).click()
  await expect(projectsList(page).getByText('Oak kitchen')).toHaveCount(0)
  await expect(page.locator(TOAST).getByRole('button', { name: 'Undo' })).toHaveCount(1)
  // Its Undo brings back the record it is about: the oak kitchen
  await undoButton(page).click()
  await expect(projectsList(page).getByText('Oak kitchen')).toBeVisible()
}

/**
 * Pending (DEC-1667 amendment 2, point 4): the save is sent by script, and a
 * document load the person starts before it has landed (an address typed, a
 * bookmark, a link out of the app) can cancel it. The criterion asks for the
 * write runtime fetched ahead and every write sent with `keepalive`.
 */
async function expectSaveSurvivesLeavingAtOnce({ page, executeQuery }: Desk): Promise<void> {
  await resetDesk(executeQuery)
  await page.goto('/projects/201')
  await waitForIslandReady(page, '[data-island="crud-form"]')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen')

  await page.getByLabel('Name').fill('Oak kitchen, oiled finish')
  await page.getByRole('button', { name: /save|update/i }).click()
  // Leaves at once, by a document load, without waiting for the save's answer
  await page.goto('/projects')

  await expect
    .poll(async () => (await executeQuery('SELECT name FROM projects WHERE id = 201')).rows, {
      timeout: 5000,
    })
    .toEqual([{ name: 'Oak kitchen, oiled finish' }])
  await page.goto('/projects/201')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Oak kitchen, oiled finish')
}

// ─── Save, then move on to the page's own address (FORMS-016, FORMS-017) ───

/**
 * A finishing log: one record page per piece, whose note form saves and moves
 * on to the same page marked `?saved=1`, where a notice says so; and a long
 * shop-notes page whose form, at its foot, sends the reader back to that foot
 * (`#bottom`) once a note is added. The page's address and the page drawn under
 * it must always agree, fragment included.
 */
const FINISHING_LOG_APP = {
  name: 'finishing-log',
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: OPEN,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'note', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'shop_notes',
      permissions: OPEN,
      fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'shop-note',
      title: 'Add a shop note',
      submitTo: { table: 'shop_notes', storeSubmission: false },
      display: { submitLabel: 'Pin the note' },
      fields: [{ kind: 'table-field', column: 'body', required: true }],
      onSuccess: { type: 'redirect', url: '/shop-notes?sent=1#bottom' },
    },
  ],
  pages: [
    {
      name: 'shop-notes',
      path: '/shop-notes',
      components: [
        { type: 'text', element: 'h1', content: 'Shop notes' },
        { type: 'container', props: { style: 'height: 2000px' } },
        {
          type: 'container',
          element: 'section',
          props: { id: 'bottom' },
          children: [
            { type: 'text', element: 'h2', content: 'Foot of the board' },
            {
              type: 'list',
              props: { 'data-testid': 'shop-notes-list' },
              dataSource: { table: 'shop_notes' },
              listDisplay: { itemTemplate: { title: '$record.body' } },
            },
            { type: 'form', formRef: 'shop-note' },
          ],
        },
        { type: 'container', props: { style: 'height: 600px' } },
      ],
    },
    {
      name: 'piece',
      path: '/pieces/:id',
      dataSource: { table: 'pieces', mode: 'single', param: 'id' },
      query: { saved: { enum: ['0', '1'], default: '0' } },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        {
          type: 'alert',
          alertVariant: 'info',
          visibility: { query: { name: 'saved', eq: '1' } },
          content: 'Finishing note saved.',
        },
        {
          type: 'form',
          dataSource: { table: 'pieces' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'pieces',
            submitLabel: 'Save note',
            onSuccess: { type: 'navigate', navigate: '/pieces/$param.id?saved=1' },
          },
          fields: [{ field: 'note', label: 'Finishing note' }],
        },
      ],
    },
  ],
} as const

/** How many saves in a row FORMS-016 makes, each from a fresh load. */
const SAVES_IN_A_ROW = 10

/**
 * A slow line for the page's own address: every read of `/pieces/301` itself,
 * whole (no part asked, no query), answers late. The move the form asks for,
 * `/pieces/301?saved=1`, is not held. Whatever reads the page left after the
 * save then answers after the page moved to, as it does on a busy server.
 */
const slowLineForThePageLeft = async (page: Page): Promise<Promise<void>[]> => {
  const answered: Promise<void>[] = []
  await page.route(
    (url) => url.pathname === '/pieces/301' && url.search === '',
    async (route) => {
      if (route.request().headers()['x-sovrium-partial'] !== undefined) return route.continue()
      const late = new Promise<void>((resolve) => setTimeout(resolve, 1500)).then(() =>
        route.continue().catch(() => undefined)
      )
      answered.push(late)
      return late
    }
  )
  return answered
}

async function expectSaveThenMoveOnDrawsTheAddressShown({
  page,
  executeQuery,
}: Desk): Promise<void> {
  await executeQuery(
    "INSERT INTO pieces (id, name, note) VALUES (301, 'Walnut sideboard', 'Sanded to 180')"
  )
  for (const round of Array.from({ length: SAVES_IN_A_ROW }, (_, index) => index + 1)) {
    // GIVEN: the walnut sideboard's page, freshly loaded, on a slow line for its own address
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.goto('/pieces/301')
    await waitForIslandReady(page, '[data-island="crud-form"]')
    await expect(page.getByText('Finishing note saved.')).toHaveCount(0)
    const lateReads = await slowLineForThePageLeft(page)

    // WHEN: a finishing note is typed and saved
    const note = `Oiled, coat ${String(round)} of ${String(SAVES_IN_A_ROW)}`
    await page.getByLabel('Finishing note').fill(note)
    await page.getByRole('button', { name: 'Save note' }).click()

    // THEN: the address is the page marked saved, and the page drawn is that page:
    // the notice shows, and still shows once every read of the page left has answered
    await expect(page).toHaveURL(/\/pieces\/301\?saved=1$/)
    await expect(page.getByText('Finishing note saved.'), `save ${String(round)}`).toBeVisible()
    await Promise.all(lateReads)
    // what a late read would draw is drawn within a beat of its answer
    await page.waitForTimeout(750)
    await expect(page.getByText('Finishing note saved.'), `save ${String(round)}`).toBeVisible()
    await expect(page.getByLabel('Finishing note')).toHaveValue(note)
  }
  // AND: the last save was kept
  const kept = await executeQuery('SELECT note FROM pieces WHERE id = 301')
  expect(kept.rows).toEqual([
    { note: `Oiled, coat ${String(SAVES_IN_A_ROW)} of ${String(SAVES_IN_A_ROW)}` },
  ])
}

async function expectRedirectKeepsItsFragment({ page }: Pick<Desk, 'page'>): Promise<void> {
  // GIVEN: the shop-notes board, scrolled down to its form at the foot
  await page.setViewportSize({ width: 1280, height: 800 })
  const documents = countDocumentLoads(page)
  await page.goto('/shop-notes')
  await waitForIslandReady(page, '[data-island="list"]')
  const loadsAfterOpening = documents.loads()
  const body = page.getByLabel(/body/i)
  await body.scrollIntoViewIfNeeded()

  // WHEN: a note is added; the form sends the reader to `/shop-notes?sent=1#bottom`
  await body.fill('Sweep under the planer before closing')
  await page.getByRole('button', { name: 'Pin the note' }).click()

  // THEN (control): the note was added, and shows in the list at the foot
  await expect(page.getByTestId('shop-notes-list')).toContainText(
    'Sweep under the planer before closing'
  )
  // AND: the address keeps its fragment, and the foot of the board is in view
  await expect(page).toHaveURL(/\/shop-notes\?sent=1#bottom$/)
  await expect(page.locator('#bottom')).toBeInViewport()
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  // AND: still in place, with no document loaded for the move
  expect(documents.loads() - loadsAfterOpening, 'a document was loaded').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-RECORD-FORMS: Saving or deleting from a form changes the page in place', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-001: saving the default edit form of a record page sends the save by script and the page heading shows the new name, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page, its heading and its default edit form
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: the name is changed and saved
      // THEN: the heading shows the new name, the save went by script, no document was loaded
      await expectDefaultEditFormSavesInPlace({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-002: without JavaScript, the default edit form of a record page still saves the record by a native post',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page, opened in a browser that runs no script
      await startServerWithSchema(PROJECT_DESK_APP)
      await page.goto('/projects')
      const baseURL = new URL(page.url()).origin
      // WHEN: the name is changed and saved
      // THEN: the server saved it and the page shows it
      await expectNativePostStillSavesWithoutScript({ browser, baseURL, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-003: a form whose success redirects to the new record page draws that page in place, with the new record and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the start-a-project form, which redirects to the new project's page
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: an ash staircase is started
      // THEN: its page is drawn in place, its heading the new name, no document loaded
      await expectRedirectToTheNewRecordInPlace({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-004: a record created in a dialog form closes the dialog, shows in the list on the page and returns focus to the button that opened it, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the projects page, its list and a New project dialog
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: a cherry wardrobe is added through the dialog
      // THEN: the dialog closes, the list shows it, focus is back on the button
      await expectDialogCreateShowsInTheList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-005: deleting the record a page shows, from a page reached from its list, returns to that list in place with a deleted notice and the record gone, never a not-found page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page, reached from the projects page
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: the project is deleted from its own page
      // THEN: the projects page is back in place, « Deleted. » shows, the oak kitchen is gone
      await expectDeletingThePageRecordReturnsToItsList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-006: deleting the record a page shows when that page was opened directly moves in place to its parent path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page, opened directly
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: the project is deleted from its own page
      // THEN: /projects is drawn in place without it
      await expectDeletingAPageOpenedDirectlyGoesToItsParent({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-007: a delete offers Undo, and Undo puts the record back in the list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: it is deleted, then Undo is pressed
      // THEN: « Restored. » shows, the list holds it again and the database restored it
      await expectUndoPutsTheRecordBack({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-008: a questionnaire whose form writes a table shows the sent answer in the list of that table on the page, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the survey page, a questionnaire and the list of answers
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: Great and a comment are sent
      // THEN: the list shows the comment, no document loaded
      await expectQuestionnaireAnswerShowsInTheList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-009: creating a client from a record picker in the grid links it and adds it to the clients list on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the clients page, a grid of projects and the list of clients
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: Maison Ferrand is created from the walnut library's client picker
      // THEN: the cell links it and the clients list shows it
      await expectPickerCreateJoinsTheClientsList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-010: a visitor signing the public guestbook form sees the entry in the guestbook list on the page, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public guestbook page, its form and its list
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: a visitor signs it
      // THEN: the entry shows in the list, no document loaded
      await expectVisitorGuestbookEntryShowsInPlace({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-011: on a record page whose app shell names its own main region, saving the edit form draws the heading taken from the record again in place, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page inside a shell whose own `main` holds the
      // heading drawn from the record and the default edit form
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: the name is changed and saved
      // THEN: the heading shows the new name, and no document was loaded
      await expectOwnMainRegionRedrawnInPlace({ page, executeQuery })
    }
  )

  // FORMS-012 to -014: what an assistive technology is told (DEC-1667 amendment 2, point 3).
  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-012: the Undo notice of a delete stays until it is dismissed, Undo still restores the record after six and a half seconds, and the Restored notice then closes on its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: it is deleted, and the person takes her time
      // THEN: the notice and its Undo are still there, Undo restores the record,
      // and « Restored. » closes on its own
      await expectUndoStaysUntilDismissed({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-013: with the keyboard alone, a person deletes a record, reaches Undo with Alt+T and restores it, and the focus goes back where it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page, used with the keyboard only
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: Enter on Delete project, Alt+T, Enter on Undo
      // THEN: the record is back, and the focus returned where it was
      await expectUndoReachedByKeyboardAlone({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-014: the Undo notice is a polite status in a Notifications landmark that names its Alt+T shortcut, and a later delete replaces it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the walnut library's page
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: it is deleted, then the oak kitchen is deleted too
      // THEN: one polite notice at a time, in the named landmark, whose Undo is the latest
      await expectUndoNoticeAnnouncedPolitely({ page, executeQuery })
    }
  )

  test.fixme(
    'APP-PAGES-WRITE-REFRESH-FORMS-015: a save the person leaves the page right after, by a document load, still reaches the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the oak kitchen's page and its default edit form
      await startServerWithSchema(PROJECT_DESK_APP)
      // WHEN: the name is changed, Save is pressed, and the person goes to the
      // projects page by a document load before the save is answered
      // THEN: the record holds the new name, and its page shows it
      await expectSaveSurvivesLeavingAtOnce({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-016: a record form whose success moves on to the same page with another query draws that page every time, ten saves in a row, even when the page left answers late',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a finishing log whose piece page saves its note and moves on to itself, marked saved
      await startServerWithSchema(FINISHING_LOG_APP)
      // WHEN: a note is saved ten times, each from a fresh load, on a slow line for the page left
      // THEN: every time the address is the page marked saved, and its notice shows and stays
      await expectSaveThenMoveOnDrawsTheAddressShown({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-017: a form whose success redirects to its own page with a #fragment lands on that fragment, scrolled to it, in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a long shop-notes board whose form, at its foot, redirects to `?sent=1#bottom`
      await startServerWithSchema(FINISHING_LOG_APP)
      // WHEN: a note is added from the foot of the board
      // THEN: the address ends in #bottom, the foot is in view, and no document was loaded
      await expectRedirectKeepsItsFragment({ page })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-FORMS-REGRESSION: a day at a joinery project desk, every form saves in place, moves on at once and lets a delete be undone',
    { tag: ['@regression', '@domain:pages'] },
    async ({ browser, page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(PROJECT_DESK_APP)
      const desk = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-001: the default edit form saves in place', async () => {
        await expectDefaultEditFormSavesInPlace(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-002: without script, the native post still saves', async () => {
        const baseURL = new URL(page.url()).origin
        await expectNativePostStillSavesWithoutScript({ browser, baseURL, executeQuery })
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-003: a redirect to the new record is drawn in place', async () => {
        await expectRedirectToTheNewRecordInPlace(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-004: a dialog create shows in the list', async () => {
        await expectDialogCreateShowsInTheList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-005: deleting the page record returns to its list', async () => {
        await expectDeletingThePageRecordReturnsToItsList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-006: deleting a page opened directly goes to its parent', async () => {
        await expectDeletingAPageOpenedDirectlyGoesToItsParent(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-007: Undo puts the record back', async () => {
        await expectUndoPutsTheRecordBack(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-008: a questionnaire answer shows in the list', async () => {
        await expectQuestionnaireAnswerShowsInTheList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-009: a picker create joins the clients list', async () => {
        await expectPickerCreateJoinsTheClientsList(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-010: a visitor guestbook entry shows in place', async () => {
        await expectVisitorGuestbookEntryShowsInPlace(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-011: a shell naming its own main region redraws the record heading in place', async () => {
        await expectOwnMainRegionRedrawnInPlace(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-012: the Undo notice stays until it is dismissed', async () => {
        await expectUndoStaysUntilDismissed(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-013: the keyboard alone reaches Undo with Alt+T and the focus goes back', async () => {
        await expectUndoReachedByKeyboardAlone(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-014: the Undo notice is a polite status in a named landmark, one at a time', async () => {
        await expectUndoNoticeAnnouncedPolitely(desk)
      })

      // A finishing log: a piece page whose save moves on to itself, and a board whose form redirects to a fragment
      await startServerWithSchema(FINISHING_LOG_APP, { freshDatabase: true })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-016: a save that moves on to the same page draws that page every time, even when the page left answers late', async () => {
        await expectSaveThenMoveOnDrawsTheAddressShown(desk)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-FORMS-017: a redirect to its own page with a #fragment lands on that fragment, in place', async () => {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await expectRedirectKeepsItsFragment(desk)
      })
    }
  )
})
