/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a filter bar whose choices are read from a table, and for a
 * text condition on a link field
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR-OPTIONS-SOURCE
 *
 * Source: src/domain/models/app/pages/components/component-types/data/filter-bar.ts
 *         (`fields[].optionsSource`, the binding a page `select` already reads)
 *
 * Like the bar's own specs, these assert the SUBSCRIBER's rows rather than the
 * published attribute: only a narrowed grid proves anything listens.
 */

/**
 * The first cell of every record row in a grid, in DOM order — the header row
 * (no `td`) and the trailing add-row (`data-add-row`) excluded by what they are.
 */
const recordNamesIn = (page: Page, grid: string) =>
  page
    .getByTestId(grid)
    .getByRole('row')
    .evaluateAll((rows) =>
      rows
        .filter((row) => !row.hasAttribute('data-add-row') && row.querySelector('td') !== null)
        .map((row) => row.querySelector('td')?.textContent?.trim() ?? '')
    )

// ============================================================================
// Choices read from a table, and a text filter over a link
// (APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-016 … -020)
// ============================================================================

/**
 * A support desk: requests, each linked to one project. Projects carry a row
 * rule — a reader sees the projects whose `member_email` is hers — and a
 * `stage`, so the binding's own `filter` has something to drop.
 *
 * - Atlas and Borealis are Camille's, Cassiopée is someone else's, Draco is
 *   Camille's but archived.
 * - An admin bypasses the row rule and is offered Atlas, Borealis, Cassiopée
 *   (Draco dropped by the binding's filter); Camille is offered Atlas and
 *   Borealis only.
 */
const PROJECTS_TABLE = {
  name: 'projects',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'member_email', type: 'single-line-text' },
    { name: 'stage', type: 'single-line-text' },
  ],
  permissions: { read: ['admin', 'member'] },
  rowLevelPermissions: {
    read: { when: { field: 'member_email', operator: 'eq', value: '$currentUser.email' } },
  },
} as const

const REQUESTS_TABLE = {
  name: 'requests',
  fields: [
    { name: 'title', type: 'single-line-text' },
    {
      name: 'project',
      type: 'relationship',
      relatedTable: 'projects',
      relationType: 'many-to-one',
      displayField: 'name',
    },
  ],
  permissions: { read: ['admin', 'member'] },
} as const

const DESK_ROWS = [
  `INSERT INTO projects (id, name, member_email, stage) VALUES (1, 'Atlas', 'camille@example.com', 'active')`,
  `INSERT INTO projects (id, name, member_email, stage) VALUES (2, 'Borealis', 'camille@example.com', 'active')`,
  `INSERT INTO projects (id, name, member_email, stage) VALUES (3, 'Cassiopée', 'yanis@example.com', 'active')`,
  `INSERT INTO projects (id, name, member_email, stage) VALUES (4, 'Draco', 'camille@example.com', 'archived')`,
  `INSERT INTO requests (title, project) VALUES ('Fix the login loop', 1)`,
  `INSERT INTO requests (title, project) VALUES ('New invoice layout', 2)`,
  `INSERT INTO requests (title, project) VALUES ('Rename the export', 3)`,
  `INSERT INTO requests (title, project) VALUES ('Translate onboarding', 1)`,
]

/** A `project` field whose choices are the active projects, by name. */
const PROJECT_FROM_ROWS = {
  name: 'project',
  label: 'Project',
  kind: 'select',
  optionsSource: {
    table: 'projects',
    displayField: 'name',
    filter: [{ field: 'stage', operator: 'eq', value: 'active' }],
    sort: [{ field: 'name', direction: 'asc' }],
  },
} as const

const deskApp = (fields: readonly unknown[]) => ({
  name: 'kit-filter-bar-desk-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [PROJECTS_TABLE, REQUESTS_TABLE],
  pages: [
    {
      id: 'requests',
      name: 'requests',
      path: '/requests',
      meta: { lang: 'en-US', title: 'Requests', description: 'Requests by project' },
      components: [
        {
          type: 'filter-bar',
          publishes: { bindTo: 'requests-filter' },
          fields,
          props: { 'data-testid': 'bar' },
        },
        {
          type: 'table',
          dataSource: { table: 'requests', bindTo: 'requests-filter', sharedFilter: {} },
          columns: [{ field: 'title', label: 'Title' }],
          props: { 'data-testid': 'requests' },
        },
      ],
    },
  ],
})

type DeskFixtures = { readonly page: Page } & Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
>

const requestTitles = (page: Page) => recordNamesIn(page, 'requests')

/** Opens the builder on `project is …` and returns the value control. */
const openProjectCondition = async (page: Page) => {
  const bar = page.getByTestId('bar')
  await pickFilterField(bar, 'project')
  await bar.locator('[data-filter-operator-select]').last().selectOption('eq')
  return bar.locator('[data-filter-value-input]')
}

/** The choices a value `<select>` offers, without its empty placeholder. */
const offeredChoices = (control: ReturnType<Page['locator']>) =>
  control
    .locator('option')
    .evaluateAll((options) =>
      options
        .filter((option) => (option as HTMLOptionElement).value !== '')
        .map((option) => option.textContent?.trim() ?? '')
    )

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-016, shared by the @spec and the regression. */
const expectChoicesReadFromRows = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: DeskFixtures) => {
  // GIVEN: a bar whose `project` field reads its choices from the active
  // projects, over a grid of requests, read by an admin
  await startServerWithSchema(deskApp([PROJECT_FROM_ROWS]))
  await executeQuery(DESK_ROWS)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await page.goto('/requests')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect.poll(() => requestTitles(page)).toHaveLength(4)

  // WHEN: the admin builds `project is …`
  const control = await openProjectCondition(page)

  // THEN: one choice per active project, labelled by its name, in name order —
  // the archived Draco is dropped by the binding's own filter
  expect(await offeredChoices(control)).toEqual(['Atlas', 'Borealis', 'Cassiopée'])

  // WHEN: she picks Borealis and applies it
  await control.selectOption({ label: 'Borealis' })
  await commitFilterRow(page.getByTestId('bar'))

  // THEN: the grid keeps only the request linked to Borealis — the choice's
  // value is the project's id, which is what the link column stores
  await expect.poll(() => requestTitles(page)).toEqual(['New invoice layout'])
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-017, shared by the @spec and the regression. */
const expectChoicesScopedToReader = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: DeskFixtures) => {
  // GIVEN: the same bar, read by Camille, a member whose row rule shows her
  // the projects she belongs to
  await startServerWithSchema(deskApp([PROJECT_FROM_ROWS]))
  await executeQuery(DESK_ROWS)
  await createAuthenticatedMember({ email: 'camille@example.com' })

  // WHEN: the page is served, then hydrated
  const html = await (await page.request.get('/requests')).text()
  await page.goto('/requests')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  const control = await openProjectCondition(page)

  // THEN: she is offered her two active projects — the positive control that
  // proves the choices resolved at all
  expect(await offeredChoices(control)).toEqual(['Atlas', 'Borealis'])

  // AND: another member's project is not in the page, as a choice or anywhere
  // in the served document
  expect(html).not.toContain('Cassiopée')
  expect(html).not.toContain('yanis@example.com')

  // AND: the bar's own payload carries the resolved choices and nothing of
  // the binding — no table name, no filter, no column the choices were not
  // drawn from
  const props = await page.locator('[data-island="filter-bar"]').getAttribute('data-island-props')
  expect(props).toContain('Borealis')
  expect(props).not.toContain('optionsSource')
  expect(props).not.toContain('projects')
  expect(props).not.toContain('member_email')
}

/** APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-020, shared by the @spec and the regression. */
const expectTextFilterMatchesLinkedName = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: DeskFixtures) => {
  // GIVEN: a bar offering the `project` link as a TEXT field
  await startServerWithSchema(deskApp([{ name: 'project', label: 'Project', kind: 'text' }]))
  await executeQuery(DESK_ROWS)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await page.goto('/requests')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect.poll(() => requestTitles(page)).toHaveLength(4)

  // WHEN: the reader types part of a project's NAME
  const bar = page.getByTestId('bar')
  await pickFilterField(bar, 'project')
  await bar.locator('[data-filter-operator-select]').last().selectOption('contains')
  await bar.locator('[data-filter-value-input]').last().fill('atla')
  await commitFilterRow(bar)

  // THEN: the grid keeps the two requests linked to Atlas — the condition is
  // read against the linked record's display field, not the stored id
  await expect
    .poll(() => requestTitles(page).then((titles) => titles.toSorted()))
    .toEqual(['Fix the login loop', 'Translate onboarding'])

  // WHEN: the condition is replaced by `project is Borealis`
  await bar.getByRole('button', { name: 'Remove Project filter' }).click()
  await expect.poll(() => requestTitles(page)).toHaveLength(4)
  await pickFilterField(bar, 'project')
  await bar.locator('[data-filter-operator-select]').last().selectOption('eq')
  await bar.locator('[data-filter-value-input]').last().fill('Borealis')
  await commitFilterRow(bar)

  // THEN: an exact name matches too
  await expect.poll(() => requestTitles(page)).toEqual(['New invoice layout'])
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR-OPTIONS-SOURCE: choices read from a table', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-016: a select field with optionsSource offers one choice per row, labelled by its display field, and choosing one narrows the subscribers to that id',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a `project` field reading the active projects, sorted by name
      // WHEN: an admin builds `project is Borealis`
      // THEN: Atlas, Borealis and Cassiopée are offered, and the grid keeps Borealis's request
      await expectChoicesReadFromRows({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-017: a reader is offered only the rows she may read, and neither the binding nor another reader’s record reaches the page',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same bar, read by a member whose row rule shows her two projects
      // WHEN: the page is served and the builder opened
      // THEN: she is offered those two, and the third project, its owner and the binding are absent from the HTML
      await expectChoicesScopedToReader({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-018: a field declaring both options and optionsSource is refused at boot, naming the field',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a `project` field carrying a written list AND a table binding
      const both = { ...PROJECT_FROM_ROWS, options: [{ value: '1', label: 'Atlas' }] }

      // WHEN: the app is asked to boot on it
      const boot = startServerWithSchema(deskApp([both]))

      // THEN: the boot is refused, naming the field and the two keys — a list
      // silently winning over the other would offer choices the author
      // thought were replaced
      await expect(boot).rejects.toThrow(/project/)
      await expect(boot).rejects.toThrow(/optionsSource/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-019: an optionsSource naming a table or a display field that does not exist is refused at boot',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a binding over a table the app does not declare
      const unknownTable = {
        ...PROJECT_FROM_ROWS,
        optionsSource: { table: 'programmes', displayField: 'name' },
      }

      // WHEN: the app is asked to boot on it
      // THEN: it is refused, naming the missing table — a picker that would
      // otherwise draw no choice and say nothing
      await expect(startServerWithSchema(deskApp([unknownTable]))).rejects.toThrow(/programmes/)

      // GIVEN: a binding naming a display field the table does not have
      const unknownField = {
        ...PROJECT_FROM_ROWS,
        optionsSource: { table: 'projects', displayField: 'title' },
      }

      // WHEN / THEN: refused too, naming the field
      await expect(startServerWithSchema(deskApp([unknownField]))).rejects.toThrow(/title/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-020: a text filter on a link field matches the linked record’s display field, not its stored id',
    { tag: ['@spec', '@domain:design-system'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a bar offering the `project` link as a text field
      // WHEN: the reader filters `project contains atla`, then `project is Borealis`
      // THEN: the grid keeps the requests of Atlas, then the request of Borealis
      await expectTextFilterMatchesLinkedName({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-OPTIONS-SOURCE-REGRESSION: an admin and a member each pick a project from the rows they may read',
    { tag: ['@regression', '@domain:design-system'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // Each story boots its own desk on a fresh database: the seed names its ids.
      const story = () => ({
        page,
        startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-016: an admin picks a project from the rows', async () => {
        await expectChoicesReadFromRows(story())
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-017: a member is offered only her projects', async () => {
        await signOut()
        await expectChoicesScopedToReader(story())
      })

      // ── Choices read from a table, and a text filter over a link ──
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-5: a desk checks its project picker at boot and finds requests by project name', async () => {
        await signOut()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-018: both lists on one field are refused', async () => {
        await expect(
          startServerWithSchema(
            deskApp([{ ...PROJECT_FROM_ROWS, options: [{ value: '1', label: 'Atlas' }] }])
          )
        ).rejects.toThrow(/project/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-019: an unknown table is refused', async () => {
        await expect(
          startServerWithSchema(
            deskApp([
              {
                ...PROJECT_FROM_ROWS,
                optionsSource: { table: 'programmes', displayField: 'name' },
              },
            ])
          )
        ).rejects.toThrow(/programmes/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-020: a typed name matches the linked project', async () => {
        await expectTextFilterMatchesLinkedName(story())
      })
    }
  )
})
