/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the composed toolbar.
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR
 * Source: src/domain/models/app/pages/components/component-types/data/table/removed-keys.ts
 *         src/domain/models/app/pages/components/component-types/modules/removed-keys.ts
 *         src/domain/models/app/pages/components/action-client.ts (`openImport`)
 *         src/domain/models/app/pages/components/data-source-publishers.ts (the channel)
 *
 * A grid takes no toolbar of its own: search, filter builder, facets, sort, export and refresh are
 * controls on the page, where they reach the grid through the shared-filter channel and can reach
 * every other data component on it too. These specs pin the two halves: the toolbar keys are
 * refused at load, naming what to compose instead, and the composed page does a toolbar's job —
 * narrowing, exporting, creating and importing.
 *
 * The narrowing criterion reads the grid's ROWS. The seeded deals are chosen so
 * the search, the facet and the filter bar each keep a different set, and only
 * their conjunction keeps one deal:
 *
 *   search "renewal"        → Acme renewal, Initech renewal
 *   stage in (won, lead)    → Acme renewal, Globex pilot, Initech renewal
 *   owner is Ines (bar)     → Acme renewal, Umbrella expansion
 *   all three               → Acme renewal
 */

const DEALS = {
  id: 1,
  name: 'deals',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    {
      id: 2,
      name: 'stage',
      type: 'single-select',
      options: [{ value: 'lead' }, { value: 'won' }, { value: 'lost' }],
    },
    { id: 3, name: 'owner', type: 'single-line-text' },
  ],
  permissions: { read: 'all', create: ['admin'] },
} as const

const DEAL_ROWS = [
  "INSERT INTO deals (id, title, stage, owner) VALUES (100, 'Acme renewal', 'won', 'Ines')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (101, 'Globex pilot', 'lead', 'Marc')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (102, 'Initech renewal', 'lead', 'Marc')",
  "INSERT INTO deals (id, title, stage, owner) VALUES (103, 'Umbrella expansion', 'lost', 'Ines')",
]

const ALL_DEALS = ['Acme renewal', 'Globex pilot', 'Initech renewal', 'Umbrella expansion']

const ADMIN = { email: 'lead@deals.test', password: 'LeadPass123!', name: 'Sales lead' }
const MEMBER = { email: 'rep@deals.test', password: 'RepPass123!', name: 'Sales rep' }

/**
 * What the library block `block/data-table-toolbar` lays out, written by hand:
 * a search box, a multiple-choice facet, a filter bar, an Export and a New
 * button, and an Import button — all above the grid, the first three on the
 * grid's channel.
 */
const COMPOSED_CONTROLS = [
  {
    type: 'search-input',
    placeholder: 'Search deals',
    publishes: { bindTo: 'deals', param: 'q' },
  },
  {
    type: 'select',
    multiple: true,
    props: { id: 'stage-facet', label: 'Stage' },
    options: [
      { value: 'lead', label: 'Lead' },
      { value: 'won', label: 'Won' },
      { value: 'lost', label: 'Lost' },
    ],
    publishes: { bindTo: 'deals', field: 'stage', operator: 'in' },
  },
  {
    type: 'filter-bar',
    props: { 'data-testid': 'bar' },
    publishes: { bindTo: 'deals' },
    fields: [{ name: 'owner', label: 'Owner', kind: 'text' }],
  },
  {
    type: 'button',
    content: 'Export CSV',
    action: {
      type: 'fetch',
      mode: 'download',
      url: '/api/tables/deals/export?format=csv',
      filename: 'deals.csv',
    },
  },
  {
    type: 'button',
    content: 'Import',
    props: { 'data-testid': 'import-button' },
    action: { action: 'openImport', table: 'deals' },
  },
]

/** The composed Import button, located by its test id. */
const importButton = (page: Page) => page.getByTestId('import-button')

const GRID = {
  type: 'table',
  props: { id: 'deals-grid', 'data-testid': 'deals-grid' },
  dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: {} },
  columns: [
    { field: 'title', label: 'Title' },
    { field: 'stage', label: 'Stage' },
    { field: 'owner', label: 'Owner' },
  ],
}

const composedApp = (controls: readonly unknown[] = COMPOSED_CONTROLS) =>
  ({
    name: 'composed-toolbar-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [DEALS],
    pages: [
      {
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-GB', title: 'Pipeline', description: 'A grid and its composed controls' },
        components: [...controls, GRID],
      },
    ],
  }) as const

/** Record titles visible in the grid, header and add-row excluded. */
const titles = (page: Page) =>
  page
    .getByTestId('deals-grid')
    .getByRole('row')
    .evaluateAll((rows) =>
      rows
        .filter((row) => !row.hasAttribute('data-add-row') && row.querySelector('td') !== null)
        .map((row) => row.querySelector('td')?.textContent?.trim() ?? '')
    )

const WINDOW = { timeout: 8000 }

/** Write `config` as `app.yaml` (JSON is YAML) and run `sovrium validate` on it. */
const validate = async (config: object) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-composed-'))
  const path = join(dir, 'app.yaml')
  await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
  try {
    return await captureCliCommand('validate', [path])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A page holding one component, for the refusal criteria. */
const onePage = (component: Record<string, unknown>) => ({
  name: 'refusals-app',
  tables: [DEALS],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-GB', title: 'Pipeline', description: 'One component' },
      components: [component],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR: Composed toolbar', () => {
  test(
    'APP-PAGES-DATATABLE-COMPOSED-001: a grid declaring `toolbar` is refused at load, naming the library block that replaces it',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a grid declaring its own toolbar
      const config = onePage({
        type: 'table',
        dataSource: { table: 'deals' },
        toolbar: { search: true, filters: true, export: true },
        columns: [{ field: 'title', label: 'Title' }],
      })

      // WHEN: the config is validated
      const { exitCode, stdout, stderr } = await validate(config)

      // THEN: it is refused, and the refusal names the key, its place, the
      // block to compose instead and the subscription the grid needs
      expect(exitCode).not.toBe(0)
      expect(stdout).not.toContain('Valid configuration')
      expect(stderr).toContain('`toolbar` has been removed')
      expect(stderr).toContain('pages[0].components[0]')
      expect(stderr).toContain('`block/data-table-toolbar`')
      expect(stderr).toContain('`dataSource.bindTo`')
      expect(stderr).toContain('A grid needs no refresh button')

      // AND: the same grid without the key validates (the control)
      const control = await validate(
        onePage({
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [{ field: 'title', label: 'Title' }],
        })
      )
      expect(control.exitCode).toBe(0)
      expect(control.stdout).toContain('Valid configuration')
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-002: a search box declared inside a grid or a board is refused at load, naming the publishing search box that replaces it',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the in-component search box, on a grid and on a board
      for (const [type, component] of [
        [
          'table',
          {
            type: 'table',
            dataSource: { table: 'deals' },
            search: { enabled: true, placeholder: 'Search deals' },
          },
        ],
        [
          'kanban',
          {
            type: 'kanban',
            dataSource: { table: 'deals' },
            kanbanGroupBy: { field: 'stage' },
            search: { enabled: true },
          },
        ],
      ] as const) {
        // WHEN: the config is validated
        const { exitCode, stderr } = await validate(onePage(component))

        // THEN: refused, naming the component type and the `search-input`
        // that publishes the query on the component's channel
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain(`\`search\` has been removed from \`${type}\``)
        expect(stderr).toContain('`search-input`')
        expect(stderr).toContain('`publishes: { bindTo: <channel>, param: q }`')
      }
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-003: a search box, a facet and a filter bar above a grid narrow it together, as its toolbar did',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the composed controls above the deals grid
      await startServerWithSchema(composedApp())
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect.poll(() => titles(page), WINDOW).toEqual(ALL_DEALS)

      // WHEN: the reader searches "renewal"
      await page.getByRole('searchbox').fill('renewal')

      // THEN: the two renewals remain
      await expect.poll(() => titles(page), WINDOW).toEqual(['Acme renewal', 'Initech renewal'])

      // WHEN: the reader checks Won in the stage facet
      await page.getByRole('combobox', { name: 'Stage' }).click()
      await page.getByRole('option', { name: 'Won', exact: true }).click()
      await page.keyboard.press('Escape')

      // THEN: the search and the facet narrow together
      await expect.poll(() => titles(page), WINDOW).toEqual(['Acme renewal'])

      // WHEN: the reader clears the search and adds `owner is Ines` in the bar
      await page.getByRole('searchbox').fill('')
      const bar = page.getByTestId('bar')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await pickFilterField(bar, 'owner')
      await bar.locator('[data-filter-operator-select]').last().selectOption('eq')
      await bar.locator('[data-filter-value-input]').last().fill('Ines')
      await commitFilterRow(bar)

      // THEN: the facet and the bar narrow together — a won deal of Ines's
      await expect.poll(() => titles(page), WINDOW).toEqual(['Acme renewal'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-004: an Export CSV button beside the grid downloads the table as CSV',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: the composed page, read by an admin
      await startServerWithSchema(composedApp([COMPOSED_CONTROLS[3] as Record<string, unknown>]), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')

      // WHEN: the reader presses Export CSV
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export CSV' }).click()

      // THEN: a CSV of the deals arrives, from a plain button on the page
      const file = await download
      expect(file.suggestedFilename()).toBe('deals.csv')
      const body = await (await file.createReadStream()).toArray()
      const csv = Buffer.concat(body as Buffer[]).toString('utf-8')
      for (const title of ALL_DEALS) expect(csv).toContain(title)
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-005: an `openImport` button opens the import dialog for its table, and the imported rows appear in the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: the composed page, read by an admin, who may create deals
      await startServerWithSchema(composedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(DEAL_ROWS)
      await page.goto('/pipeline')
      await expect.poll(() => titles(page), WINDOW).toEqual(ALL_DEALS)

      // WHEN: the reader presses Import, chooses a CSV of one deal and imports it
      await importButton(page).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const chooser = page.waitForEvent('filechooser')
      await dialog.getByText(/upload.*csv|browse/i).click()
      await (
        await chooser
      ).setFiles({
        name: 'deals.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('title,stage,owner\nHooli merger,lead,Ines'),
      })
      await dialog.getByRole('button', { name: /next|continue/i }).click()
      await dialog.getByRole('button', { name: /^import without/i }).click()

      // THEN: the row is written to the table the button names, and the grid
      // on the page shows it
      await expect(page.getByText(/1.*record.*imported|imported.*1/i)).toBeVisible()
      const written = await executeQuery(
        "SELECT count(*) AS n FROM deals WHERE title = 'Hooli merger'"
      )
      expect(Number(written.rows[0].n)).toBe(1)
      await expect.poll(() => titles(page), WINDOW).toContain('Hooli merger')
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-006: an `openImport` button is drawn only for a reader the table lets create records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the composed page; deals may be created by admins only
      await startServerWithSchema(composedApp(), { adminBootstrap: ADMIN })
      await executeQuery(DEAL_ROWS)

      // WHEN: a member opens the page
      await signUp(MEMBER)
      await signIn({ email: MEMBER.email, password: MEMBER.password })
      await page.goto('/pipeline')
      await expect.poll(() => titles(page), WINDOW).toEqual(ALL_DEALS)

      // THEN: there is no Import button to press — offering a control the
      // records API would refuse is the dead end the gate exists to avoid
      await expect(importButton(page)).toHaveCount(0)

      // WHEN: the admin opens the same page
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/pipeline')

      // THEN: the button is there (the positive control)
      await expect(importButton(page)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-007: an `openImport` naming a table the app does not declare is refused at boot, naming the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an Import button for a table that does not exist
      // THEN: the boot is refused with the unknown name in the message, rather
      // than drawing a button whose dialog writes nowhere
      await expect(
        startServerWithSchema(
          composedApp([
            { type: 'button', content: 'Import', action: { action: 'openImport', table: 'leads' } },
          ])
        )
      ).rejects.toThrow(/openImport[\s\S]*leads|leads[\s\S]*openImport/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-008: a grid on a channel its composed controls publish on reads its records once per page load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the composed controls above the deals grid, every one of them on
      // the grid's channel, and a recorder of the grid's records requests
      await startServerWithSchema(composedApp())
      await executeQuery(DEAL_ROWS)
      const requested: string[] = []
      const inFlight = new Set<unknown>()
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (request.method() === 'GET' && url.pathname === '/api/tables/deals/records') {
          requested.push(`${url.pathname}${url.search}`)
          inFlight.add(request)
        }
      })
      page.on('requestfinished', (request) => inFlight.delete(request))
      page.on('requestfailed', (request) => inFlight.delete(request))

      // WHEN: a reader opens the pipeline, and its records requests have answered with the
      // grid painted and the filter bar hydrated
      await page.goto('/pipeline')
      await expect.poll(() => titles(page), WINDOW).toEqual(ALL_DEALS)
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect.poll(() => inFlight.size).toBe(0)

      // THEN: the grid read its first page once — the controls publishing their
      // initial, empty state on hydration must not re-key an identical request
      expect(requested).toEqual(['/api/tables/deals/records?page=1&limit=25'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-COMPOSED-REGRESSION: a sales lead works her pipeline from controls composed above the grid — narrowing, exporting and importing — while the old toolbar keys are refused',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      await test.step('APP-PAGES-DATATABLE-COMPOSED-001: the toolbar key is refused, naming the block', async () => {
        const { exitCode, stderr } = await validate(
          onePage({ type: 'table', dataSource: { table: 'deals' }, toolbar: { search: true } })
        )
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('`block/data-table-toolbar`')
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-002: an in-component search box is refused', async () => {
        const { exitCode, stderr } = await validate(
          onePage({ type: 'table', dataSource: { table: 'deals' }, search: { enabled: true } })
        )
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('`search-input`')
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-007: an Import for an unknown table is refused', async () => {
        await expect(
          startServerWithSchema(
            composedApp([
              {
                type: 'button',
                content: 'Import',
                action: { action: 'openImport', table: 'leads' },
              },
            ])
          )
        ).rejects.toThrow(/leads/)
      })

      await startServerWithSchema(composedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(DEAL_ROWS)

      await test.step('APP-PAGES-DATATABLE-COMPOSED-008: the grid reads its records once per page load', async () => {
        const requested: string[] = []
        const inFlight = new Set<unknown>()
        page.on('request', (request) => {
          const url = new URL(request.url())
          if (request.method() === 'GET' && url.pathname === '/api/tables/deals/records') {
            requested.push(`${url.pathname}${url.search}`)
            inFlight.add(request)
          }
        })
        page.on('requestfinished', (request) => inFlight.delete(request))
        page.on('requestfailed', (request) => inFlight.delete(request))
        await page.goto('/pipeline')
        await expect.poll(() => titles(page), WINDOW).toEqual(ALL_DEALS)
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect.poll(() => inFlight.size).toBe(0)
        expect(requested).toEqual(['/api/tables/deals/records?page=1&limit=25'])
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-003: the composed controls narrow the grid together', async () => {
        await page.getByRole('searchbox').fill('renewal')
        await page.getByRole('combobox', { name: 'Stage' }).click()
        await page.getByRole('option', { name: 'Won', exact: true }).click()
        await page.keyboard.press('Escape')
        await expect.poll(() => titles(page), WINDOW).toEqual(['Acme renewal'])
        await page.getByRole('searchbox').fill('')
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-004: Export CSV downloads the table', async () => {
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Export CSV' }).click()
        expect((await download).suggestedFilename()).toBe('deals.csv')
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-006: the admin is offered Import', async () => {
        await expect(importButton(page)).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-COMPOSED-005: Import writes to the named table', async () => {
        await importButton(page).click()
        const dialog = page.getByRole('dialog')
        const chooser = page.waitForEvent('filechooser')
        await dialog.getByText(/upload.*csv|browse/i).click()
        await (
          await chooser
        ).setFiles({
          name: 'deals.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from('title,stage,owner\nHooli merger,won,Ines'),
        })
        await dialog.getByRole('button', { name: /next|continue/i }).click()
        await dialog.getByRole('button', { name: /^import without/i }).click()
        await expect.poll(() => titles(page), WINDOW).toContain('Hooli merger')
      })
    }
  )
})
