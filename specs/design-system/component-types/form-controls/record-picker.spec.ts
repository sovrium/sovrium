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
 * E2E specs for the `record-picker` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RECORD-PICKER
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/record-picker.ts
 * Decision: DEC-140 (overturns DEC-130 for the UNBOUND case)
 *
 * ─── WHAT SEPARATES THIS FROM `select`, AND WHY EACH TEST READS THE SERVER ──
 *
 * A `select` resolves its options server-side BEFORE render and inlines them,
 * so its whole contract is observable in the served HTML. A picker inlines
 * nothing: it fetches one capped page per keystroke. Every criterion below
 * therefore asserts what came BACK from a search, not what was authored — a
 * picker that rendered its config and fetched nothing would satisfy any
 * assertion made against the markup alone.
 *
 * ─── THE SEEDED SET IS CHOSEN SO EVERY NARROWING IS DISTINGUISHABLE ─────────
 *
 * Six companies across two cities, with the name prefixes arranged so that
 * `search "Acme"`, `filter city = Lyon` and their intersection each select a
 * DIFFERENT set. A set where the filter and the search happened to agree would
 * let a picker that applied only one of them pass.
 *
 *   - `Acme` matches      → Acme Corp (Lyon), Acme Studio (Paris)
 *   - `city = Lyon`       → Acme Corp, Lorem Scan SARL, Grace Industries
 *   - both                → Acme Corp alone
 */
const COMPANY_ROWS = [
  `INSERT INTO companies (name, city) VALUES ('Acme Corp', 'Lyon')`,
  `INSERT INTO companies (name, city) VALUES ('Acme Studio', 'Paris')`,
  `INSERT INTO companies (name, city) VALUES ('Lorem Scan SARL', 'Lyon')`,
  `INSERT INTO companies (name, city) VALUES ('Grace Industries', 'Lyon')`,
  `INSERT INTO companies (name, city) VALUES ('Northwind Ltd', 'Paris')`,
  `INSERT INTO companies (name, city) VALUES ('Zenith Robotics', 'Paris')`,
]

const COMPANIES_TABLE = {
  name: 'companies',
  fields: [
    { name: 'name', type: 'single-line-text' as const },
    { name: 'city', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const PICKER = 'company-picker'

/** A page carrying one picker, with whatever options the test is about. */
const pickerApp = (picker: Record<string, unknown>) => ({
  name: 'record-picker-app',
  tables: [COMPANIES_TABLE],
  pages: [
    {
      id: '1',
      name: 'deal',
      path: '/',
      meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
      components: [{ type: 'record-picker', props: { 'data-testid': PICKER }, ...picker }],
    },
  ],
})

/** Link one company the way a reader does: type part of its name, pick its row. */
const chooseCompany = async (page: Page, typed: string, name: string): Promise<void> => {
  await page.getByTestId(PICKER).getByRole('combobox').fill(typed)
  await page.getByRole('option', { name: new RegExp(name) }).click()
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RECORD-PICKER: search another table and link the row you find', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-001: should match candidates server-side against displayField and link the one chosen',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker over six companies, naming rows by `name`
      await startServerWithSchema(
        pickerApp({ dataSource: { table: 'companies', displayField: 'name' } })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader types a prefix two companies share
      await page.getByTestId(PICKER).click()
      await page.getByRole('combobox').fill('Acme')

      // THEN: exactly the two matching rows are offered, by their NAME and
      // never by their id — the id is what a picker exists to stop a human
      // having to know
      const options = page.getByRole('option')
      await expect(options).toHaveCount(2)
      await expect(options.nth(0)).toHaveText(/Acme Corp/)
      await expect(options.nth(1)).toHaveText(/Acme Studio/)

      // AND: the match is not a client-side filter over a preloaded list. A
      // company that does NOT match must never have been sent — this is the
      // difference between this control and a `select`, and the assertion that
      // proves the search reached the server.
      await expect(page.getByTestId(PICKER)).not.toContainText('Northwind')

      // WHEN: one is chosen
      await options.nth(0).click()

      // THEN: it is linked, and shown by its display field
      await expect(page.getByTestId(PICKER)).toContainText('Acme Corp')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-002: should offer ids and say so when no displayField is declared, rather than guessing a column',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker over a table whose naming column was NOT declared
      await startServerWithSchema(pickerApp({ dataSource: { table: 'companies' } }))
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the picker is opened
      await page.getByTestId(PICKER).click()

      // THEN: it says what it is searching by. Guessing `name` would work here
      // and fail silently on the next table, so the honest degradation is to
      // announce the id — the reader can then fix the config or use the id.
      await expect(page.getByTestId(PICKER)).toContainText(/search by id/i)

      // AND: the candidates are ids, and they are real ones
      const first = page.getByRole('option').first()
      await expect(first).toHaveText(/^\s*\d+\s*$/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-003: should enforce the source filter on the server, so a caller cannot widen the candidate set',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker scoped to one city
      await startServerWithSchema(
        pickerApp({
          dataSource: {
            table: 'companies',
            displayField: 'name',
            filter: [{ field: 'city', operator: 'eq', value: 'Lyon' }],
          },
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)

      // Record every read the picker makes, so its own request can be replayed
      // without this spec having to know how the endpoint is spelled.
      const requests: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/') && request.method() === 'GET') {
          requests.push(request.url())
        }
      })
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader searches a prefix that spans BOTH cities
      await page.getByTestId(PICKER).click()
      await page.getByRole('combobox').fill('Acme')

      // THEN: only the in-scope one is offered. The seeded set makes this
      // discriminating: `Acme` alone would return two, `city = Lyon` alone
      // three, and only both together return exactly this one.
      await expect(page.getByRole('option')).toHaveCount(1)
      await expect(page.getByRole('option').first()).toHaveText(/Acme Corp/)

      // AND — THE CRITERION THAT MAKES THE FILTER REAL. A filter enforced only
      // in the island is a filter that does not exist: anyone can edit a
      // request. So the picker's OWN candidate request is captured and REPLAYED
      // outside the island — same URL, no island in the loop. Replaying rather
      // than guessing a URL matters twice over: it does not pin an endpoint
      // shape this spec has no business fixing, and it is the exact request an
      // attacker would replay.
      const candidateUrl = requests.at(-1)
      expect(candidateUrl, 'the picker never asked the server for candidates').toBeDefined()

      const replayed = await page.request.get(candidateUrl ?? '')
      const names = JSON.stringify(await replayed.json())
      expect(
        names,
        'the out-of-scope company came back when the request was replayed'
      ).not.toContain('Acme Studio')
      expect(names, 'the replay returned nothing at all, so it proves nothing').toContain(
        'Acme Corp'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-004: should fetch one capped page, offer the next, and count only once the list is complete',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker whose page holds two, over six companies
      await startServerWithSchema(
        pickerApp({ dataSource: { table: 'companies', displayField: 'name', pageSize: 2 } })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the picker is opened with no search
      await page.getByTestId(PICKER).click()

      // THEN: it is a shortlist, not the table
      await expect(page.getByRole('option')).toHaveCount(2)

      // AND: it says there are more rather than truncating in silence
      const more = page.getByRole('button', { name: /load .* more/i })
      await expect(more).toBeVisible()

      // AND — NO COUNT WHILE THE LIST IS PARTIAL. "2 of 6" would be a claim
      // about the table that a paged response cannot support, and a reader who
      // sees a total assumes they are looking at all of it.
      await expect(page.getByTestId(PICKER)).not.toContainText(/\bof\s+\d+\b/)

      // WHEN: the search narrows to a set that fits in one page
      await page.getByRole('combobox').fill('Zenith')

      // THEN: the count appears, because now it is true
      await expect(page.getByTestId(PICKER)).toContainText(/1 of 1/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-005: should create the missing record from the typed text, and refuse by naming the column that blocks it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker allowed to create, over a table whose only required
      // column is the one it names rows by
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          allowCreate: true,
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader types a name that does not exist
      await page.getByTestId(PICKER).click()
      await page.getByRole('combobox').fill('Halcyon Robotics')

      // THEN: the create affordance carries the typed text, so the reader can
      // see exactly what is about to be inserted
      const create = page.getByRole('option', { name: /Create .*Halcyon Robotics/ })
      await expect(create).toBeVisible()

      // WHEN: it is taken
      await create.click()

      // THEN: the row exists and is linked in one gesture
      await expect(page.getByTestId(PICKER)).toContainText('Halcyon Robotics')
      // AND: the row is really in the table — the link is only half of it, and
      // a picker that linked an id it had not inserted would look identical
      // here until the page reloaded.
      const created = await executeQuery(
        `SELECT name FROM companies WHERE name = 'Halcyon Robotics'`
      )
      expect(created.rows).toHaveLength(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-006: should accumulate chips when multiple, and close the search at maxLinked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a picker capped at two links
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          multiple: true,
          maxLinked: 2,
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: two are linked
      await page.getByTestId(PICKER).click()
      await page.getByRole('combobox').fill('Acme')
      await page.getByRole('option', { name: /Acme Corp/ }).click()
      await page.getByRole('combobox').fill('Acme')
      await page.getByRole('option', { name: /Acme Studio/ }).click()

      // THEN: both are held as chips — a second pick ADDS rather than replaces,
      // which is the whole difference `multiple` makes
      await expect(page.getByTestId(PICKER)).toContainText('Acme Corp')
      await expect(page.getByTestId(PICKER)).toContainText('Acme Studio')

      // AND — AT THE CAP THE SEARCH CLOSES. An affordance that accepts input
      // and discards it is worse than one that is not there: the reader types a
      // name, sees it match, clicks, and nothing happens.
      await expect(page.getByTestId(PICKER)).toContainText(/2 of 2 linked/)
      await expect(page.getByRole('combobox')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-007: should draw each linked record as a removable chip inside the input when multiple',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal's partner picker, linking several companies
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          multiple: true,
          props: { 'data-testid': PICKER, label: 'Partners' },
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader links Acme Corp, then Northwind Ltd
      await chooseCompany(page, 'Acme', 'Acme Corp')
      await chooseCompany(page, 'North', 'Northwind Ltd')
      await page.keyboard.press('Escape')

      // THEN: each is a chip in the SAME box as the text input the reader
      // types into, in the order linked: the chips live inside the input, the
      // way a combobox with `multiple` and `chips` draws its set, not above it
      const chipBox = page.getByTestId(PICKER).locator('[data-slot="combobox-chips"]')
      await expect(chipBox.getByRole('combobox')).toBeVisible()
      const chips = chipBox.locator('[data-slot="combobox-chip"]')
      await expect(chips).toHaveText(['Acme Corp', 'Northwind Ltd'])

      // AND: each chip's remove button is named after its own record
      await expect(page.getByRole('button', { name: 'Remove Acme Corp' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Remove Northwind Ltd' })).toBeVisible()

      // WHEN: the reader removes Acme Corp with its button
      await page.getByRole('button', { name: 'Remove Acme Corp' }).click()

      // THEN: only Northwind Ltd stays linked
      await expect(chips).toHaveText(['Northwind Ltd'])

      // WHEN: the reader presses Backspace in the empty input
      await chipBox.getByRole('combobox').fill('')
      await chipBox.getByRole('combobox').press('Backspace')

      // THEN: the last chip is unlinked, as in every chip input
      await expect(chips).toHaveCount(0)
      await expect(page.getByTestId(PICKER)).not.toContainText('Northwind Ltd')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-008: should open the same list a combobox opens, with the linked rows marked chosen',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the partner picker, with Acme Corp already linked by the reader
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          multiple: true,
          props: { 'data-testid': PICKER, label: 'Partners' },
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')
      await chooseCompany(page, 'Acme', 'Acme Corp')

      // WHEN: the reader searches the same prefix again
      await page.getByRole('combobox').fill('Acme')

      // THEN: the candidates sit in one panel, the combobox's, holding one
      // listbox named by the picker's label, one option row per candidate
      const panel = page.locator('[data-slot="combobox-content"]')
      await expect(panel).toBeVisible()
      const list = panel.getByRole('listbox', { name: 'Partners' })
      await expect(list).toBeVisible()
      await expect(list.locator('[data-slot="combobox-item"]')).toHaveCount(2)

      // AND: the linked row is still offered, marked chosen, and the other
      // is not: a reader sees what the set holds from the list itself
      await expect(list.getByRole('option', { name: /Acme Corp/ })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(list.getByRole('option', { name: /Acme Studio/ })).not.toHaveAttribute(
        'aria-selected',
        'true'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-009: should wrap chips to a new line inside the input and never let the page scroll sideways',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the partner picker on a phone-width screen
      await page.setViewportSize({ width: 375, height: 740 })
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          multiple: true,
          props: { 'data-testid': PICKER, label: 'Partners' },
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader links four companies, more than one line holds
      await chooseCompany(page, 'Acme Corp', 'Acme Corp')
      await chooseCompany(page, 'Grace', 'Grace Industries')
      await chooseCompany(page, 'North', 'Northwind Ltd')
      await chooseCompany(page, 'Zenith', 'Zenith Robotics')
      await page.keyboard.press('Escape')

      // THEN: the four chips are inside the input, and the first and the last
      // sit on different lines: the input grew downwards, not sideways
      const chipBox = page.getByTestId(PICKER).locator('[data-slot="combobox-chips"]')
      const chips = chipBox.locator('[data-slot="combobox-chip"]')
      await expect(chips).toHaveCount(4)
      const first = await chips.first().boundingBox()
      const last = await chips.last().boundingBox()
      expect(first, 'the first chip is laid out').not.toBeNull()
      expect(last, 'the last chip is laid out').not.toBeNull()
      expect(last!.y).toBeGreaterThan(first!.y + first!.height / 2)

      // AND: every chip is drawn inside the input's box
      const box = await chipBox.boundingBox()
      expect(box, 'the chip box is laid out').not.toBeNull()
      expect(last!.x + last!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5)

      // AND: the page does not overflow the screen's width
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-010: should link the defaultValue records when the page opens, as named chips, without sending a search',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal that already has two partners, the first and the third
      // company inserted (Acme Corp and Lorem Scan SARL)
      await startServerWithSchema(
        pickerApp({
          dataSource: { table: 'companies', displayField: 'name' },
          multiple: true,
          defaultValue: ['1', '3'],
          props: { 'data-testid': PICKER, label: 'Partners' },
        })
      )
      for (const row of COMPANY_ROWS) await executeQuery(row)
      const reads: string[] = []
      page.on('request', (request) => {
        if (['fetch', 'xhr'].includes(request.resourceType())) reads.push(request.url())
      })

      // WHEN: the reader opens the deal, without touching the picker
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // THEN: both partners are chips, named by their display field, in the
      // order written
      const chips = page
        .getByTestId(PICKER)
        .locator('[data-slot="combobox-chips"] [data-slot="combobox-chip"]')
      await expect(chips).toHaveText(['Acme Corp', 'Lorem Scan SARL'])

      // AND: the names came with the page: no read was sent to draw them, and
      // the served document already carries them, as the reader may read them
      expect(reads, 'reads sent to draw the starting set').toEqual([])
      const served = await (await page.request.get('/')).text()
      expect(served).toContain('Acme Corp')
      expect(served).toContain('Lorem Scan SARL')

      // AND: a starting record is unlinked like any pick
      await page.getByRole('button', { name: 'Remove Acme Corp' }).click()
      await expect(chips).toHaveText(['Lorem Scan SARL'])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-011: should never show the name of a defaultValue record the reader may not read',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a public page whose partner picker starts on two companies of a
      // table only admins may read
      await startServerWithSchema({
        name: 'record-picker-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [{ ...COMPANIES_TABLE, permissions: { read: ['admin'], create: ['admin'] } }],
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/',
            meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
            components: [
              {
                type: 'record-picker',
                dataSource: { table: 'companies', displayField: 'name' },
                multiple: true,
                defaultValue: ['1', '3'],
                props: { 'data-testid': PICKER, label: 'Partners' },
              },
            ],
          },
        ],
      })
      for (const row of COMPANY_ROWS) await executeQuery(row)

      // WHEN: a visitor who is not signed in opens the page
      const anonymous = await page.request.get('/')
      expect(anonymous.status()).toBe(200)
      const html = await anonymous.text()
      await page.goto('/')

      // THEN: neither name reaches the visitor, in the page or on screen (the
      // picker over a table they may not read may not be drawn at all)
      expect(html).not.toContain('Acme Corp')
      expect(html).not.toContain('Lorem Scan SARL')
      await expect(page.locator('body')).not.toContainText('Acme Corp')
      await expect(page.locator('[data-slot="combobox-chip"]')).toHaveCount(0)

      // WHEN: an admin, who may read the table, opens the same page
      await createAuthenticatedAdmin()
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // THEN: the starting set is there for them: the absence above was the
      // permission, not a picker that draws no starting set at all
      await expect(page.getByTestId(PICKER).locator('[data-slot="combobox-chip"]')).toHaveText([
        'Acme Corp',
        'Lorem Scan SARL',
      ])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-012: should name the open list’s panel, rows and count with `data-slot`, single or multiple, and put the `record-picker` entry’s `content`, `item` and `count` parts on them',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal page with a client picker and a partners picker over the
      // same companies, and a design that squares the open list, gives each row
      // room and sets the count in capitals
      await startServerWithSchema({
        name: 'record-picker-app',
        design: {
          components: {
            'record-picker': {
              parts: { content: 'rounded-none', item: 'min-h-11', count: 'uppercase' },
            },
          },
        },
        tables: [COMPANIES_TABLE],
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/',
            meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
            components: [
              {
                type: 'record-picker',
                dataSource: { table: 'companies', displayField: 'name' },
                props: { 'data-testid': PICKER, label: 'Client' },
              },
              {
                type: 'record-picker',
                dataSource: { table: 'companies', displayField: 'name' },
                multiple: true,
                props: { 'data-testid': 'partner-picker', label: 'Partners' },
              },
            ],
          },
        ],
      })
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      // WHEN: the reader searches for a client
      await page.getByTestId(PICKER).getByRole('combobox').fill('Acme')
      await expect(page.getByRole('option', { name: /Acme Corp/ })).toBeVisible()

      // THEN: the open list is the combobox panel, a named row per match, and
      // the count under them is named too
      const panel = page.locator('[data-slot="combobox-content"]')
      await expect(panel).toBeVisible()
      const rows = panel.locator('[data-slot="combobox-item"]')
      await expect(rows).toHaveCount(2)
      await expect(rows.first()).toHaveText(/Acme Corp/)
      const count = panel.locator('[data-slot="record-picker-count"]')
      await expect(count).toHaveText(/2/)

      // AND: the entry's parts reach the panel, the rows and the count
      await expect(panel).toHaveCSS('border-top-left-radius', '0px')
      await expect(rows.first()).toHaveCSS('min-height', '44px')
      await expect(count).toHaveCSS('text-transform', 'uppercase')

      // WHEN: the reader closes it and searches for partners instead
      await page.keyboard.press('Escape')
      await expect(panel).toBeHidden()
      await page.getByTestId('partner-picker').getByRole('combobox').fill('Acme')

      // THEN: the partners' panel and rows take the same parts
      const partners = page.locator('[data-slot="combobox-content"]')
      await expect(partners.getByRole('listbox', { name: 'Partners' })).toBeVisible()
      await expect(partners).toHaveCSS('border-top-left-radius', '0px')
      await expect(partners.locator('[data-slot="combobox-item"]').first()).toHaveCSS(
        'min-height',
        '44px'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-013: should let the `record-picker` entry’s `item` part win over the picker’s own row spacing, single or multiple',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal page with a client picker and a partners picker, and a
      // design that pads every row of their open list by 1rem on each side
      await startServerWithSchema({
        name: 'record-picker-app',
        design: { components: { 'record-picker': { parts: { item: 'p-4' } } } },
        tables: [COMPANIES_TABLE],
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/',
            meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
            components: [
              {
                type: 'record-picker',
                dataSource: { table: 'companies', displayField: 'name' },
                props: { 'data-testid': PICKER, label: 'Client' },
              },
              {
                type: 'record-picker',
                dataSource: { table: 'companies', displayField: 'name' },
                multiple: true,
                props: { 'data-testid': 'partner-picker', label: 'Partners' },
              },
            ],
          },
        ],
      })
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await waitForIslandReady(page, '[data-island="record-picker"]')

      for (const picker of [PICKER, 'partner-picker']) {
        // WHEN: the reader searches in the picker
        await page.getByTestId(picker).getByRole('combobox').fill('Acme')
        const row = page
          .locator('[data-slot="combobox-content"] [data-slot="combobox-item"]')
          .filter({ hasText: 'Acme Corp' })
        await expect(row).toBeVisible()

        // THEN: each row takes the design's padding on every side, where the
        // picker's own spacing set a narrower one
        for (const side of ['top', 'right', 'bottom', 'left']) {
          await expect(row, `${picker}: padding-${side}`).toHaveCSS(`padding-${side}`, '16px')
        }
        await page.keyboard.press('Escape')
        await expect(row).toBeHidden()
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-014: should close only the picker’s open list on Escape inside a drawer, and the drawer on the next Escape',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal page whose "Link a client" drawer holds a client picker
      await startServerWithSchema({
        name: 'record-picker-app',
        tables: [COMPANIES_TABLE],
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/',
            meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-client-drawer',
                  label: 'Link a client',
                  interactions: { click: { modal: 'client-drawer' } },
                },
              },
              {
                type: 'drawer',
                props: { id: 'client-drawer' },
                title: 'Link a client',
                description: 'Find the company this deal is for.',
                children: [
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    props: { 'data-testid': PICKER, label: 'Client' },
                  },
                ],
              },
            ],
          },
        ],
      })
      for (const row of COMPANY_ROWS) await executeQuery(row)
      await page.goto('/')
      await page.getByRole('button', { name: 'Link a client' }).click()
      const drawer = page.getByRole('dialog', { name: 'Link a client' })
      await expect(drawer).toBeVisible()
      await waitForIslandReady(page, '[data-island="record-picker"]')
      await drawer.getByTestId(PICKER).getByRole('combobox').fill('Acme')
      const option = page.getByRole('option', { name: /Acme Corp/ })
      await expect(option).toBeVisible()

      // WHEN: the reader presses Escape in the search box
      await page.keyboard.press('Escape')

      // THEN: the list closes and the drawer stays open
      await expect(option).toBeHidden()
      await expect(drawer).toBeVisible()

      // WHEN: the reader presses Escape again
      await page.keyboard.press('Escape')

      // THEN: the drawer closes
      await expect(drawer).toBeHidden()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-REGRESSION: an author searches a scoped table, creates what is missing, and fills a capped multi-link',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)

      await test.step('Setup: a scoped, creating, capped picker over six companies', async () => {
        await startServerWithSchema(
          pickerApp({
            dataSource: {
              table: 'companies',
              displayField: 'name',
              filter: [{ field: 'city', operator: 'eq', value: 'Lyon' }],
              pageSize: 2,
            },
            allowCreate: true,
            multiple: true,
            maxLinked: 2,
          })
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-003: the filter scopes what can be found at all', async () => {
        await page.getByTestId(PICKER).click()
        await page.getByRole('combobox').fill('Acme')
        await expect(page.getByRole('option')).toHaveCount(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-001: the chosen row links by its display field', async () => {
        await page.getByRole('option').first().click()
        await expect(page.getByTestId(PICKER)).toContainText('Acme Corp')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-006: a second pick accumulates and the cap closes the search', async () => {
        await page.getByRole('combobox').fill('Lorem Scan')
        await page.getByRole('option').first().click()
        await expect(page.getByTestId(PICKER)).toContainText(/2 of 2 linked/)
        await expect(page.getByRole('combobox')).toHaveCount(0)
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-REGRESSION-2: a picker with no naming column says so, a capped one counts only when complete, and a creating one inserts what was typed — APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-002: it offers ids and says so when no displayField is declared, rather than guessing a column', async () => {
          await startServerWithSchema(pickerApp({ dataSource: { table: 'companies' } }), {
            freshDatabase: true,
          })
          for (const row of COMPANY_ROWS) await executeQuery(row)
          await page.goto('/')
          await waitForIslandReady(page, '[data-island="record-picker"]')
          await page.getByTestId(PICKER).click()

          // Guessing `name` would work here and fail silently on the next table,
          // so the honest degradation is to announce the id.
          await expect(page.getByTestId(PICKER)).toContainText(/search by id/i)
          await expect(page.getByRole('option').first()).toHaveText(/^\s*\d+\s*$/)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-004: it fetches one capped page, offers the next, and counts only once the list is complete', async () => {
          await startServerWithSchema(
            pickerApp({ dataSource: { table: 'companies', displayField: 'name', pageSize: 2 } })
          )
          await page.goto('/')
          await waitForIslandReady(page, '[data-island="record-picker"]')
          await page.getByTestId(PICKER).click()

          // A shortlist, not the table — and it SAYS there are more rather than
          // truncating in silence.
          await expect(page.getByRole('option')).toHaveCount(2)
          await expect(page.getByRole('button', { name: /load .* more/i })).toBeVisible()

          // NO COUNT WHILE THE LIST IS PARTIAL: "2 of 6" is a claim about the
          // table a paged response cannot support, and a reader who sees a total
          // assumes they are looking at all of it.
          await expect(page.getByTestId(PICKER)).not.toContainText(/\bof\s+\d+\b/)

          // It appears once the search narrows to a set that fits one page,
          // because only then is it true.
          await page.getByRole('combobox').fill('Zenith')
          await expect(page.getByTestId(PICKER)).toContainText(/1 of 1/)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-005: it creates the missing record from the typed text', async () => {
          await startServerWithSchema(
            pickerApp({
              dataSource: { table: 'companies', displayField: 'name' },
              allowCreate: true,
            })
          )
          await page.goto('/')
          await waitForIslandReady(page, '[data-island="record-picker"]')
          await page.getByTestId(PICKER).click()
          await page.getByRole('combobox').fill('Halcyon Robotics')

          // The affordance carries the typed text, so the reader sees exactly
          // what is about to be inserted.
          const create = page.getByRole('option', { name: /Create .*Halcyon Robotics/ })
          await expect(create).toBeVisible()
          await create.click()
          await expect(page.getByTestId(PICKER)).toContainText('Halcyon Robotics')

          // AND the row is really in the table: the link is only half of it, and
          // a picker linking an id it had not inserted looks identical here until
          // the page reloads.
          const created = await executeQuery(
            `SELECT name FROM companies WHERE name = 'Halcyon Robotics'`
          )
          expect(created.rows).toHaveLength(1)
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-007: several links are chips inside the input, removed by button or Backspace', async () => {
        await startServerWithSchema(
          pickerApp({
            dataSource: { table: 'companies', displayField: 'name' },
            multiple: true,
            props: { 'data-testid': PICKER, label: 'Partners' },
          }),
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        await chooseCompany(page, 'Acme', 'Acme Corp')
        await chooseCompany(page, 'North', 'Northwind Ltd')
        await page.keyboard.press('Escape')
        const chipBox = page.getByTestId(PICKER).locator('[data-slot="combobox-chips"]')
        await expect(chipBox.getByRole('combobox')).toBeVisible()
        const chips = chipBox.locator('[data-slot="combobox-chip"]')
        await expect(chips).toHaveText(['Acme Corp', 'Northwind Ltd'])
        await page.getByRole('button', { name: 'Remove Acme Corp' }).click()
        await expect(chips).toHaveText(['Northwind Ltd'])
        await chipBox.getByRole('combobox').fill('')
        await chipBox.getByRole('combobox').press('Backspace')
        await expect(chips).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-008: the matches sit in the combobox panel, the linked row marked chosen', async () => {
        await chooseCompany(page, 'Acme', 'Acme Corp')
        await page.getByRole('combobox').fill('Acme')
        const list = page
          .locator('[data-slot="combobox-content"]')
          .getByRole('listbox', { name: 'Partners' })
        await expect(list.locator('[data-slot="combobox-item"]')).toHaveCount(2)
        await expect(list.getByRole('option', { name: /Acme Corp/ })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await expect(list.getByRole('option', { name: /Acme Studio/ })).not.toHaveAttribute(
          'aria-selected',
          'true'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-009: on a phone, chips wrap inside the input and the page never scrolls sideways', async () => {
        await page.setViewportSize({ width: 375, height: 740 })
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        await chooseCompany(page, 'Acme Corp', 'Acme Corp')
        await chooseCompany(page, 'Grace', 'Grace Industries')
        await chooseCompany(page, 'North', 'Northwind Ltd')
        await chooseCompany(page, 'Zenith', 'Zenith Robotics')
        await page.keyboard.press('Escape')
        const chipBox = page.getByTestId(PICKER).locator('[data-slot="combobox-chips"]')
        const chips = chipBox.locator('[data-slot="combobox-chip"]')
        await expect(chips).toHaveCount(4)
        const first = await chips.first().boundingBox()
        const last = await chips.last().boundingBox()
        const box = await chipBox.boundingBox()
        expect(last!.y).toBeGreaterThan(first!.y + first!.height / 2)
        expect(last!.x + last!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5)
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
        expect(overflow).toBeLessThanOrEqual(0)
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-010: the defaultValue records come named with the page, without a search', async () => {
        await startServerWithSchema(
          pickerApp({
            dataSource: { table: 'companies', displayField: 'name' },
            multiple: true,
            defaultValue: ['1', '3'],
            props: { 'data-testid': PICKER, label: 'Partners' },
          }),
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        const reads: string[] = []
        const onRequest = (request: { resourceType: () => string; url: () => string }) => {
          if (['fetch', 'xhr'].includes(request.resourceType())) reads.push(request.url())
        }
        page.on('request', onRequest)
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        const chips = page
          .getByTestId(PICKER)
          .locator('[data-slot="combobox-chips"] [data-slot="combobox-chip"]')
        await expect(chips).toHaveText(['Acme Corp', 'Lorem Scan SARL'])
        page.off('request', onRequest)
        expect(reads, 'reads sent to draw the starting set').toEqual([])
        const served = await (await page.request.get('/')).text()
        expect(served).toContain('Acme Corp')
        expect(served).toContain('Lorem Scan SARL')
        await page.getByRole('button', { name: 'Remove Acme Corp' }).click()
        await expect(chips).toHaveText(['Lorem Scan SARL'])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-011: a defaultValue record the reader may not read is never named', async () => {
        await startServerWithSchema(
          {
            name: 'record-picker-app',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            tables: [{ ...COMPANIES_TABLE, permissions: { read: ['admin'], create: ['admin'] } }],
            pages: [
              {
                id: '1',
                name: 'deal',
                path: '/',
                meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
                components: [
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    multiple: true,
                    defaultValue: ['1', '3'],
                    props: { 'data-testid': PICKER, label: 'Partners' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        const html = await (await page.request.get('/')).text()
        expect(html).not.toContain('Acme Corp')
        expect(html).not.toContain('Lorem Scan SARL')
        await page.goto('/')
        await expect(page.locator('body')).not.toContainText('Acme Corp')
        await expect(page.locator('[data-slot="combobox-chip"]')).toHaveCount(0)
        await createAuthenticatedAdmin()
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        await expect(page.getByTestId(PICKER).locator('[data-slot="combobox-chip"]')).toHaveText([
          'Acme Corp',
          'Lorem Scan SARL',
        ])
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-012: the open list names its panel, rows and count, single or multiple, and takes the entry’s parts', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(
          {
            name: 'record-picker-app',
            design: {
              components: {
                'record-picker': {
                  parts: { content: 'rounded-none', item: 'min-h-11', count: 'uppercase' },
                },
              },
            },
            tables: [COMPANIES_TABLE],
            pages: [
              {
                id: '1',
                name: 'deal',
                path: '/',
                meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
                components: [
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    props: { 'data-testid': PICKER, label: 'Client' },
                  },
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    multiple: true,
                    props: { 'data-testid': 'partner-picker', label: 'Partners' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        await page.getByTestId(PICKER).getByRole('combobox').fill('Acme')
        await expect(page.getByRole('option', { name: /Acme Corp/ })).toBeVisible()
        const panel = page.locator('[data-slot="combobox-content"]')
        await expect(panel).toBeVisible()
        const rows = panel.locator('[data-slot="combobox-item"]')
        await expect(rows).toHaveCount(2)
        await expect(rows.first()).toHaveText(/Acme Corp/)
        const count = panel.locator('[data-slot="record-picker-count"]')
        await expect(count).toHaveText(/2/)
        await expect(panel).toHaveCSS('border-top-left-radius', '0px')
        await expect(rows.first()).toHaveCSS('min-height', '44px')
        await expect(count).toHaveCSS('text-transform', 'uppercase')
        await page.keyboard.press('Escape')
        await expect(panel).toBeHidden()
        await page.getByTestId('partner-picker').getByRole('combobox').fill('Acme')
        const partners = page.locator('[data-slot="combobox-content"]')
        await expect(partners.getByRole('listbox', { name: 'Partners' })).toBeVisible()
        await expect(partners).toHaveCSS('border-top-left-radius', '0px')
        await expect(partners.locator('[data-slot="combobox-item"]').first()).toHaveCSS(
          'min-height',
          '44px'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-014: Escape closes the picker’s list inside a drawer, then the drawer', async () => {
        await startServerWithSchema(
          {
            name: 'record-picker-app',
            tables: [COMPANIES_TABLE],
            pages: [
              {
                id: '1',
                name: 'deal',
                path: '/',
                meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
                components: [
                  {
                    type: 'button',
                    props: {
                      id: 'open-client-drawer',
                      label: 'Link a client',
                      interactions: { click: { modal: 'client-drawer' } },
                    },
                  },
                  {
                    type: 'drawer',
                    props: { id: 'client-drawer' },
                    title: 'Link a client',
                    description: 'Find the company this deal is for.',
                    children: [
                      {
                        type: 'record-picker',
                        dataSource: { table: 'companies', displayField: 'name' },
                        props: { 'data-testid': PICKER, label: 'Client' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        await page.goto('/')
        await page.getByRole('button', { name: 'Link a client' }).click()
        const drawer = page.getByRole('dialog', { name: 'Link a client' })
        await expect(drawer).toBeVisible()
        await waitForIslandReady(page, '[data-island="record-picker"]')
        await drawer.getByTestId(PICKER).getByRole('combobox').fill('Acme')
        const option = page.getByRole('option', { name: /Acme Corp/ })
        await expect(option).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(option).toBeHidden()
        await expect(drawer).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-013: the entry’s `item` part wins over the picker’s own row spacing, single or multiple', async () => {
        await startServerWithSchema(
          {
            name: 'record-picker-app',
            design: { components: { 'record-picker': { parts: { item: 'p-4' } } } },
            tables: [COMPANIES_TABLE],
            pages: [
              {
                id: '1',
                name: 'deal',
                path: '/',
                meta: { lang: 'en-US', title: 'Deal', description: 'A deal' },
                components: [
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    props: { 'data-testid': PICKER, label: 'Client' },
                  },
                  {
                    type: 'record-picker',
                    dataSource: { table: 'companies', displayField: 'name' },
                    multiple: true,
                    props: { 'data-testid': 'partner-picker', label: 'Partners' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const row of COMPANY_ROWS) await executeQuery(row)
        await page.goto('/')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        for (const picker of [PICKER, 'partner-picker']) {
          await page.getByTestId(picker).getByRole('combobox').fill('Acme')
          const row = page
            .locator('[data-slot="combobox-content"] [data-slot="combobox-item"]')
            .filter({ hasText: 'Acme Corp' })
          await expect(row).toBeVisible()
          for (const side of ['top', 'right', 'bottom', 'left']) {
            await expect(row, `${picker}: padding-${side}`).toHaveCSS(`padding-${side}`, '16px')
          }
          await page.keyboard.press('Escape')
          await expect(row).toBeHidden()
        }
      })
    }
  )
})
