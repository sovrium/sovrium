/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for a record drawer whose record cannot be read, and for the date
 * a drawer edits (US-PAGES-OVERLAYS-013, continuing US-PAGES-OVERLAYS-012).
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 *
 * - A failed record read: an empty, editable drawer could write blanks over the stored record. So
 *   the read is retried once on its own; a read that still fails says
 *   so, offers Retry, and draws no field and no Save until the record is in.
 *   Both drawer bodies are covered: one declaring its fields, one deriving
 *   them from its table.
 * - A date in a drawer: the editable drawer and the inline "New record" form under a related
 *   section draw the date picker a form draws — the box in the page's date format, a
 *   "Pick a date" calendar inside its end, the format as placeholder.
 */

test.use({ serverMode: 'inprocess' })

/**
 * A harbour office: the moorings of a marina, each with its arrival day, in an
 * editable drawer on `/berths` and in a register drawer deriving its fields on
 * `/register`; and the berth contracts on `/contracts`, whose drawer lists the
 * contract's inspections and adds one from there.
 */
const harbourOfficeApp = {
  name: 'record-drawer-harbour-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'moorings',
      label: 'Mooring',
      labelPlural: 'Moorings',
      fields: [
        { id: 1, name: 'vessel', type: 'single-line-text' as const, label: 'Vessel' },
        { id: 2, name: 'berth', type: 'single-line-text' as const, label: 'Berth' },
        { id: 3, name: 'arrival', type: 'date' as const, label: 'Arrival' },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'contracts',
      fields: [{ id: 1, name: 'holder', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'inspections',
      fields: [
        { id: 1, name: 'topic', type: 'single-line-text' as const },
        { id: 2, name: 'due', type: 'date' as const },
        {
          id: 3,
          name: 'contract',
          type: 'relationship' as const,
          relatedTable: 'contracts',
          relationType: 'many-to-one' as const,
          displayField: 'holder',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'berths',
      path: '/berths',
      meta: { lang: 'en-US', title: 'Berths', description: 'The marina berths' },
      components: [
        {
          type: 'sheet' as const,
          id: 'mooring-edit',
          props: { title: 'Mooring' },
          dataSource: { table: 'moorings' },
          recordFields: [
            { name: 'vessel', type: 'single-line-text' as const, label: 'Vessel' },
            { name: 'berth', type: 'single-line-text' as const, label: 'Berth' },
            { name: 'arrival', type: 'date' as const, label: 'Arrival' },
          ],
        },
      ],
    },
    {
      name: 'register',
      path: '/register',
      meta: { lang: 'en-US', title: 'Register', description: 'The mooring register' },
      components: [
        { type: 'sheet' as const, id: 'mooring-register', dataSource: { table: 'moorings' } },
      ],
    },
    {
      name: 'contracts',
      path: '/contracts',
      meta: { lang: 'en-US', title: 'Contracts', description: 'The berth contracts' },
      components: [
        {
          type: 'sheet' as const,
          id: 'contract-detail',
          props: { title: 'Contract' },
          dataSource: { table: 'contracts' },
          recordFields: [{ name: 'holder', type: 'single-line-text' as const, label: 'Holder' }],
          related: [
            {
              label: 'Inspections',
              table: 'inspections',
              field: 'contract',
              columns: [
                { field: 'topic', label: 'Topic' },
                { field: 'due', label: 'Due' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** The Marie-Galante on berth B-12 since 14 October 2025, and the Morvan family's contract. */
const SEED_HARBOUR = [
  "INSERT INTO moorings (id, vessel, berth, arrival) VALUES (100, 'Marie-Galante', 'B-12', '2025-10-14')",
  "INSERT INTO contracts (id, holder) VALUES (1, 'Famille Morvan')",
]

/** Boot the harbour office with its records, signed in as Inès, the harbour master. */
async function bootHarbourOffice(fixtures: {
  readonly startServerWithSchema: (app: typeof harbourOfficeApp) => Promise<unknown>
  readonly executeQuery: (sql: string | string[]) => Promise<unknown>
  readonly createAuthenticatedUser: (data: { email: string; name: string }) => Promise<unknown>
}): Promise<void> {
  await fixtures.startServerWithSchema(harbourOfficeApp)
  await fixtures.executeQuery(SEED_HARBOUR)
  await fixtures.createAuthenticatedUser({ email: 'ines@marina.example', name: 'Inès Morvan' })
}

/** The one record GET a drawer sends for mooring 100. */
const MOORING_RECORD = '**/api/tables/moorings/records/100'

/** What the drawer says when the record could not be read. */
const READ_FAILED = 'This record couldn’t be read.'

/**
 * Fail the first `failures` reads of mooring 100 — `abort` drops the
 * connection, `503` answers as an overloaded proxy would — then let the reads
 * through. Returns a reader of how many reads the page sent.
 */
async function failMooringReads(
  page: Page,
  failures: number,
  how: 'abort' | 503
): Promise<() => number> {
  let reads = 0
  await page.route(MOORING_RECORD, async (route) => {
    reads += 1
    if (reads > failures) return route.continue()
    if (how === 'abort') return route.abort('failed')
    return route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Service unavailable' }),
    })
  })
  return () => reads
}

/**
 * Watch, every frame from the first paint, for an editable Vessel box that is
 * empty — the state a drawer must never show after a failed read. What was seen is read back with
 * {@link sawEmptyVesselBox}.
 */
async function watchForEmptyVesselBox(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const look = (): void => {
      const box = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="vessel"]')
      if (box !== null && !box.disabled && !box.readOnly && box.value === '') {
        ;(window as { emptyVesselBox?: boolean }).emptyVesselBox = true
      }
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
}

const sawEmptyVesselBox = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as { emptyVesselBox?: boolean }).emptyVesselBox === true)

/** The stored mooring 100. */
const STORED_MOORING = 'SELECT vessel, berth, arrival::text AS arrival FROM moorings WHERE id = 100'

/** The inspections stored for the Morvan contract. */
const STORED_INSPECTIONS =
  'SELECT topic, due::text AS due, contract FROM inspections WHERE contract = 1 ORDER BY id'

/** Open the Morvan contract and its Inspections section's inline create form. */
async function openInspectionCreate(page: Page): Promise<Locator> {
  await page.goto('/contracts?record=1')
  const inspections = page
    .getByRole('dialog', { name: 'Contract' })
    .getByRole('region', { name: 'Inspections' })
  await inspections.getByRole('button', { name: 'New record' }).click()
  const form = inspections.locator('form')
  await expect(form).toBeVisible()
  return form
}

const rowsOf = async (
  executeQuery: (sql: string | string[]) => Promise<unknown>,
  sql: string
): Promise<unknown[]> => ((await executeQuery(sql)) as { rows: unknown[] }).rows

test.describe('US-PAGES-OVERLAYS-013: a drawer whose record cannot be read offers nothing to edit', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-READ-001: an editable drawer whose record read keeps failing says the record could not be read, offers Retry, and draws no field and no Save until the record is in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the Marie-Galante on berth B-12, and Inès, the harbour master,
      // whose connection drops the record read twice in a row
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      const reads = await failMooringReads(page, 2, 'abort')

      // WHEN: she opens the mooring's editable drawer
      await page.goto('/berths?record=100')
      const drawer = page.getByRole('dialog', { name: 'Mooring' })

      // THEN: the drawer says the record could not be read and offers Retry
      await expect(drawer.getByText(READ_FAILED, { exact: true })).toBeVisible()
      const retry = drawer.getByRole('button', { name: 'Retry', exact: true })
      await expect(retry).toBeVisible()

      // AND: it tried the read twice on its own — the first read and one retry
      expect(reads()).toBe(2)

      // AND: there is nothing to type into and nothing to save
      await expect(drawer.getByRole('textbox')).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: /save/i })).toHaveCount(0)

      // WHEN: the connection is back and she presses Retry
      await retry.click()

      // THEN: the drawer holds the record, and the failure line is gone
      await expect(drawer.getByRole('textbox', { name: 'Vessel' })).toHaveValue('Marie-Galante')
      await expect(drawer.getByRole('textbox', { name: 'Berth' })).toHaveValue('B-12')
      await expect(drawer.getByText(READ_FAILED, { exact: true })).toHaveCount(0)

      // AND: an edit saves over the record it loaded, the other values kept
      await drawer.getByRole('textbox', { name: 'Berth' }).fill('C-03')
      await drawer.getByRole('button', { name: /save/i }).click()
      await expect
        .poll(() => rowsOf(executeQuery, STORED_MOORING))
        .toEqual([{ vessel: 'Marie-Galante', berth: 'C-03', arrival: '2025-10-14' }])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-READ-002: an editable drawer whose first record read fails retries it once on its own and opens on the record, never on empty editable fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the Marie-Galante on berth B-12, and one dropped record read
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      const reads = await failMooringReads(page, 1, 'abort')
      await watchForEmptyVesselBox(page)

      // WHEN: she opens the mooring's editable drawer, and nobody presses anything
      await page.goto('/berths?record=100')
      const drawer = page.getByRole('dialog', { name: 'Mooring' })

      // THEN: the drawer opens on the record, from a second read it sent itself
      await expect(drawer.getByRole('textbox', { name: 'Vessel' })).toHaveValue('Marie-Galante')
      await expect(drawer.getByRole('textbox', { name: 'Berth' })).toHaveValue('B-12')
      expect(reads()).toBe(2)

      // AND: no failure line is left, and at no frame was an empty, editable
      // Vessel box offered
      await expect(drawer.getByText(READ_FAILED, { exact: true })).toHaveCount(0)
      expect(await sawEmptyVesselBox(page), 'an empty editable Vessel box was offered').toBe(false)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-READ-003: a drawer that derives its fields from its table, whose record read is answered 503, says the record could not be read and draws no field and no Save until Retry brings the record in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the mooring register, whose drawer names no field of its own,
      // and a proxy answering 503 to the record read twice
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      const reads = await failMooringReads(page, 2, 503)

      // WHEN: she opens the mooring in the register
      await page.goto('/register?record=100')
      const drawer = page.getByRole('dialog')

      // THEN: the drawer says the record could not be read, after the read and one retry
      await expect(drawer.getByText(READ_FAILED, { exact: true })).toBeVisible()
      expect(reads()).toBe(2)

      // AND: no field is drawn, empty or otherwise, and nothing can be saved
      await expect(drawer.getByRole('textbox')).toHaveCount(0)
      await expect(drawer.getByRole('button', { name: /save/i })).toHaveCount(0)

      // WHEN: she presses Retry once the proxy recovers
      await drawer.getByRole('button', { name: 'Retry', exact: true }).click()

      // THEN: the register drawer holds the mooring's values
      await expect(drawer.getByRole('textbox', { name: 'Vessel' })).toHaveValue('Marie-Galante')
      await expect(drawer.getByRole('textbox', { name: 'Berth' })).toHaveValue('B-12')
      await expect(drawer.getByText(READ_FAILED, { exact: true })).toHaveCount(0)
    }
  )
})

test.describe('US-PAGES-OVERLAYS-013: a drawer draws a date as the date picker forms draw', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-DATE-001: an editable drawer draws a date field as the forms’ date picker — the box in the page’s date format, the format as placeholder, a Pick a date calendar — and saves the picked day as YYYY-MM-DD',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the Marie-Galante, arrived 14 October 2025, open in the editable
      // drawer of an English (US) page
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      await page.goto('/berths?record=100')
      const drawer = page.getByRole('dialog', { name: 'Mooring' })
      const arrival = drawer.getByRole('textbox', { name: 'Arrival' })
      await expect(arrival).toHaveValue('10/14/2025')

      // THEN: the box shows the page's date format as its placeholder, and a
      // calendar button sits beside it
      await expect(arrival).toHaveAttribute('placeholder', 'MM/DD/YYYY')
      const pick = drawer.getByRole('button', { name: 'Pick a date', exact: true })
      await expect(pick).toBeVisible()

      // WHEN: she opens the calendar
      await pick.click()

      // THEN: it opens on the held day's month, the held day chosen
      const calendar = page.getByRole('grid')
      await expect(calendar).toBeVisible()
      await expect(calendar.locator('button[data-day="2025-10-14"]')).toHaveAttribute(
        'data-selected-single',
        'true'
      )

      // WHEN: she picks the 21st
      await calendar.locator('button[data-day="2025-10-21"]').click()

      // THEN: the calendar closes, the box reads the picked day in the page's format
      await expect(calendar).toBeHidden()
      await expect(arrival).toHaveValue('10/21/2025')

      // WHEN: she saves
      await drawer.getByRole('button', { name: /save/i }).click()

      // THEN: the day is stored as YYYY-MM-DD
      await expect
        .poll(() => rowsOf(executeQuery, STORED_MOORING))
        .toEqual([{ vessel: 'Marie-Galante', berth: 'B-12', arrival: '2025-10-21' }])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-DATE-002: a related record created from a drawer draws its date column as the forms’ date picker — the format as placeholder, a Pick a date calendar — and stores the picked day as YYYY-MM-DD',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the Morvan contract open in its drawer, an inspection being
      // added from its Inspections section on an English (US) page
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      const form = await openInspectionCreate(page)
      const due = form.getByRole('textbox', { name: 'Due' })

      // THEN: the Due box shows the page's date format as its placeholder, and
      // a calendar button sits beside it
      await expect(due).toHaveAttribute('placeholder', 'MM/DD/YYYY')
      const pick = form.getByRole('button', { name: 'Pick a date', exact: true })
      await expect(pick).toBeVisible()

      // WHEN: she types 3 November 2026 in the page's format, then opens the calendar
      await form.getByLabel('Topic').fill('Hull survey')
      await due.fill('11/03/2026')
      await pick.click()

      // THEN: the calendar opens on that month, the typed day chosen
      const calendar = page.getByRole('grid')
      await expect(calendar).toBeVisible()
      await expect(calendar.locator('button[data-day="2026-11-03"]')).toHaveAttribute(
        'data-selected-single',
        'true'
      )

      // WHEN: she picks the 30th from it, and saves
      await calendar.locator('button[data-day="2026-11-30"]').click()
      await expect(calendar).toBeHidden()
      await expect(due).toHaveValue('11/30/2026')
      await form.locator('button[type="submit"]').click()

      // THEN: the inspection is stored with the picked day as YYYY-MM-DD, on the contract
      await expect
        .poll(() => rowsOf(executeQuery, STORED_INSPECTIONS))
        .toEqual([{ topic: 'Hull survey', due: '2026-11-30', contract: 1 }])
    }
  )
})

/**
 * An incident log whose entries carry a `details` object with no table schema
 * of its own, read in a sheet through `renderAs: key-value` (DEC-1425). The
 * same entry is read on an English page and on a French one, each sheet
 * declaring the labels of two of the four keys in its own language.
 */
const incidentLogSheet = (
  keyLabels: Readonly<Record<string, string>>,
  valueLabels?: Readonly<Record<string, string>>
) => ({
  type: 'sheet' as const,
  id: 'incident-detail',
  dataSource: { table: 'incidents' },
  recordFields: [
    { name: 'title', type: 'single-line-text', label: 'Title' },
    {
      name: 'details',
      type: 'json',
      label: 'Details',
      renderAs: 'key-value' as const,
      keyLabels,
      ...(valueLabels === undefined ? {} : { valueLabels }),
    },
  ],
})

const incidentLogApp = {
  name: 'record-drawer-incident-log',
  tables: [
    {
      id: 1,
      name: 'incidents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'details', type: 'json' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      id: 'incidents',
      name: 'incidents',
      path: '/incidents',
      meta: { lang: 'en-US', title: 'Incidents' },
      components: [incidentLogSheet({ field: 'Field', reason: 'Reason' })],
    },
    {
      id: 'incidents-fr',
      name: 'incidents-fr',
      path: '/incidents-fr',
      meta: { lang: 'fr-FR', title: 'Incidents' },
      components: [incidentLogSheet({ field: 'Champ', reason: 'Motif' })],
    },
    {
      // The same sheet naming some of the values it prints (KEYS-005): two
      // field names, and `retry_after`, which the value holds only as a KEY,
      // so naming it must leave that key's label alone
      id: 'incidents-worded',
      name: 'incidents-worded',
      path: '/incidents-worded',
      meta: { lang: 'en-US', title: 'Incidents' },
      components: [
        incidentLogSheet(
          { field: 'Field', reason: 'Reason' },
          { amount_due: 'Amount due', status: 'Status', retry_after: 'Wait until' }
        ),
      ],
    },
  ],
}

/** A refused invoice change: two labelled keys, one unlabelled key, one list. */
const SEED_INCIDENT = `INSERT INTO incidents (id, title, details) VALUES (100, 'Invoice locked', '{"field":"amount_due","reason":"locked by an approved invoice","retry_after":"2026-09-02","changed_fields":["amount_due","status","due_date"]}')`

/**
 * The terms of the Details block of the open sheet, in order. The sheet is
 * editable, so its other fields are inputs and the Details block holds the
 * only description list in it.
 */
const detailTerms = (sheet: Locator): Promise<readonly string[]> =>
  sheet.getByRole('term').allInnerTexts()

/** The value the Details block prints under `term`. */
const detailValue = (sheet: Locator, term: string): Locator =>
  sheet
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${term}$`) })
    .locator('xpath=following-sibling::*[1]')

test.describe('US-PAGES-OVERLAYS-013: a key-value entry reads its keys as words and a list as a list', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-KEYS-001: a key-value entry prints each key under the label keyLabels gives it, and a key it leaves out in sentence case, never as the raw key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an incident whose details hold `field` and `reason`, which the
      // sheet labels, and `retry_after` and `changed_fields`, which it does not
      await startServerWithSchema(incidentLogApp)
      await executeQuery(SEED_INCIDENT)

      // WHEN: a reader opens the incident on the English page
      await page.goto('/incidents?record=100')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Invoice locked')

      // THEN: the details read under their labels, the unlabelled keys as
      // words with a capital first letter, in the order the value holds them
      await expect
        .poll(() => detailTerms(sheet))
        .toEqual(['Field', 'Reason', 'Retry after', 'Changed fields'])
      await expect(detailValue(sheet, 'Field')).toHaveText('amount_due')
      await expect(detailValue(sheet, 'Reason')).toHaveText('locked by an approved invoice')
      await expect(detailValue(sheet, 'Retry after')).toHaveText('2026-09-02')

      // AND: no raw key is printed as a term
      for (const key of ['field', 'reason', 'retry_after', 'changed_fields']) {
        await expect(
          sheet.getByRole('term').filter({ hasText: new RegExp(`^${key}$`) })
        ).toHaveCount(0)
      }
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-KEYS-002: a key-value entry prints a list of plain values as a list in the page language, never as JSON text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same incident, whose `changed_fields` holds three field names
      await startServerWithSchema(incidentLogApp)
      await executeQuery(SEED_INCIDENT)

      // WHEN: a reader opens it on the English page
      await page.goto('/incidents?record=100')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Invoice locked')

      // THEN: the list reads as an English list, the values as stored
      await expect(detailValue(sheet, 'Changed fields')).toHaveText(
        'amount_due, status, and due_date'
      )
      await expect(sheet).not.toContainText('["amount_due"')

      // WHEN: a reader opens it on the French page
      await page.goto('/incidents-fr?record=100')
      const frenchSheet = page.getByRole('dialog')
      await expect(frenchSheet).toContainText('Invoice locked')

      // THEN: the French sheet reads its own labels, and the list in French
      await expect
        .poll(() => detailTerms(frenchSheet))
        .toEqual(['Champ', 'Motif', 'Retry after', 'Changed fields'])
      await expect(detailValue(frenchSheet, 'Changed fields')).toHaveText(
        'amount_due, status et due_date'
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-KEYS-003: a key-value entry draws a nested group under its title, its pairs one step further in than the top-level pairs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an incident whose details hold a top-level `field` and an
      // `approval` object of its own, read in the English sheet
      await startServerWithSchema(incidentLogApp)
      await executeQuery(
        `INSERT INTO incidents (id, title, details) VALUES (101, 'Invoice approved', '{"field":"amount_due","approval":{"approved_by":"Ines Moreau","approved_on":"2026-08-30"}}')`
      )

      // WHEN: a reader opens it
      await page.goto('/incidents?record=101')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Invoice approved')

      // THEN: the nested object reads as a group named by its key in words,
      // holding its own pairs
      const group = sheet.getByRole('group', { name: 'Approval' })
      await expect(group).toBeVisible()
      await expect(group.getByRole('term')).toHaveText(['Approved by', 'Approved on'])
      await expect(detailValue(sheet, 'Approved by')).toHaveText('Ines Moreau')

      // AND: the group's title is drawn at least in a medium weight
      const title = group.getByText('Approval', { exact: true })
      const weight = await title.evaluate((element) => Number(getComputedStyle(element).fontWeight))
      expect(weight).toBeGreaterThanOrEqual(500)

      // AND: the group's pairs start one step further in than the top-level
      // pairs, so a reader sees where the group begins and ends
      const topLevel = await sheet
        .getByRole('term')
        .filter({ hasText: /^Field$/ })
        .boundingBox()
      const nested = await group.getByRole('term').first().boundingBox()
      expect(nested!.x - topLevel!.x).toBeGreaterThanOrEqual(8)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-KEYS-004: a key-value entry prints the empty mark for a key holding null or the empty text, never an empty definition',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an incident whose details hold a `field`, a `ticket` left as the
      // empty text and a `note` holding null, read in the English sheet
      await startServerWithSchema(incidentLogApp)
      await executeQuery(
        `INSERT INTO incidents (id, title, details) VALUES (102, 'Invoice reopened', '{"field":"status","ticket":"","note":null}')`
      )

      // WHEN: a reader opens it
      await page.goto('/incidents?record=102')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Invoice reopened')

      // THEN: the filled key prints its value
      await expect(detailValue(sheet, 'Field')).toHaveText('status')

      // AND: the two empty keys print the dash an empty grid cell prints, so no
      // term stands over an empty definition
      await expect(detailValue(sheet, 'Ticket')).toHaveText('—')
      await expect(detailValue(sheet, 'Note')).toHaveText('—')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-KEYS-005: a key-value entry prints a value its valueLabels names under that label, in a list too, leaves an unnamed value as stored, and never relabels a key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the refused invoice change, read in a sheet whose valueLabels
      // names `amount_due` and `status`, and `retry_after`, which the value
      // holds only as a key
      await startServerWithSchema(incidentLogApp)
      await executeQuery(SEED_INCIDENT)

      // WHEN: a reader opens it
      await page.goto('/incidents-worded?record=100')
      const sheet = page.getByRole('dialog')
      await expect(sheet).toContainText('Invoice locked')

      // THEN: a value the map names prints its label, never the stored code
      await expect(detailValue(sheet, 'Field')).toHaveText('Amount due')

      // AND: so does each named item of a list, an unnamed item as stored
      await expect(detailValue(sheet, 'Changed fields')).toHaveText(
        'Amount due, Status, and due_date'
      )

      // AND: a value the map leaves out prints as stored
      await expect(detailValue(sheet, 'Reason')).toHaveText('locked by an approved invoice')
      await expect(detailValue(sheet, 'Retry after')).toHaveText('2026-09-02')

      // AND: the keys keep their own labels: the map speaks of values only
      await expect
        .poll(() => detailTerms(sheet))
        .toEqual(['Field', 'Reason', 'Retry after', 'Changed fields'])
      await expect(sheet).not.toContainText('Wait until')
    }
  )
})

test.describe('US-PAGES-OVERLAYS-013: regression', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-READ-REGRESSION: a harbour master meets an unreadable mooring, retries it, and dates a mooring and a new inspection with the date picker',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: one boot of the harbour office serves every step
      await bootHarbourOffice({ startServerWithSchema, executeQuery, createAuthenticatedUser })
      const drawer = page.getByRole('dialog', { name: 'Mooring' })

      await test.step('APP-PAGES-RECORD-DRAWER-READ-001: a read that keeps failing offers Retry and nothing to edit', async () => {
        const reads = await failMooringReads(page, 2, 'abort')
        await page.goto('/berths?record=100')
        await expect(drawer.getByText(READ_FAILED, { exact: true })).toBeVisible()
        expect(reads()).toBe(2)
        await expect(drawer.getByRole('textbox')).toHaveCount(0)
        await expect(drawer.getByRole('button', { name: /save/i })).toHaveCount(0)
        await drawer.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect(drawer.getByRole('textbox', { name: 'Vessel' })).toHaveValue('Marie-Galante')
        await page.unroute(MOORING_RECORD)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-READ-002: one failed read is retried on its own', async () => {
        const reads = await failMooringReads(page, 1, 'abort')
        await page.goto('/berths?record=100')
        await expect(drawer.getByRole('textbox', { name: 'Vessel' })).toHaveValue('Marie-Galante')
        expect(reads()).toBe(2)
        await page.unroute(MOORING_RECORD)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-READ-003: the register drawer says so too, and recovers on Retry', async () => {
        const reads = await failMooringReads(page, 2, 503)
        await page.goto('/register?record=100')
        const register = page.getByRole('dialog')
        await expect(register.getByText(READ_FAILED, { exact: true })).toBeVisible()
        expect(reads()).toBe(2)
        await expect(register.getByRole('textbox')).toHaveCount(0)
        await register.getByRole('button', { name: 'Retry', exact: true }).click()
        await expect(register.getByRole('textbox', { name: 'Berth' })).toHaveValue('B-12')
        await page.unroute(MOORING_RECORD)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-DATE-001: the editable drawer dates the mooring with the date picker', async () => {
        await page.goto('/berths?record=100')
        const arrival = drawer.getByRole('textbox', { name: 'Arrival' })
        await expect(arrival).toHaveAttribute('placeholder', 'MM/DD/YYYY')
        await drawer.getByRole('button', { name: 'Pick a date', exact: true }).click()
        await page.getByRole('grid').locator('button[data-day="2025-10-21"]').click()
        await expect(arrival).toHaveValue('10/21/2025')
        await drawer.getByRole('button', { name: /save/i }).click()
        await expect
          .poll(() => rowsOf(executeQuery, STORED_MOORING))
          .toEqual([{ vessel: 'Marie-Galante', berth: 'B-12', arrival: '2025-10-21' }])
      })

      await test.step('APP-PAGES-RECORD-DRAWER-DATE-002: a new inspection is dated with the date picker', async () => {
        const form = await openInspectionCreate(page)
        await expect(form.getByRole('textbox', { name: 'Due' })).toHaveAttribute(
          'placeholder',
          'MM/DD/YYYY'
        )
        await form.getByLabel('Topic').fill('Hull survey')
        await form.getByRole('textbox', { name: 'Due' }).fill('11/03/2026')
        await form.getByRole('button', { name: 'Pick a date', exact: true }).click()
        await page.getByRole('grid').locator('button[data-day="2026-11-30"]').click()
        await form.locator('button[type="submit"]').click()
        await expect
          .poll(() => rowsOf(executeQuery, STORED_INSPECTIONS))
          .toEqual([{ topic: 'Hull survey', due: '2026-11-30', contract: 1 }])
      })

      await test.step('APP-PAGES-RECORD-DRAWER-KEYS-001: a key-value entry reads its keys under keyLabels, else in sentence case', async () => {
        // Re-boot: the incident log, whose details carry no table schema
        await startServerWithSchema(incidentLogApp, { freshDatabase: true })
        await executeQuery(SEED_INCIDENT)
        await page.goto('/incidents?record=100')
        const sheet = page.getByRole('dialog')
        await expect(sheet).toContainText('Invoice locked')
        await expect
          .poll(() => detailTerms(sheet))
          .toEqual(['Field', 'Reason', 'Retry after', 'Changed fields'])
        await expect(detailValue(sheet, 'Field')).toHaveText('amount_due')
        await expect(detailValue(sheet, 'Retry after')).toHaveText('2026-09-02')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-KEYS-002: a list of plain values reads as a list in the page language', async () => {
        const sheet = page.getByRole('dialog')
        await expect(detailValue(sheet, 'Changed fields')).toHaveText(
          'amount_due, status, and due_date'
        )
        await expect(sheet).not.toContainText('["amount_due"')
        await page.goto('/incidents-fr?record=100')
        const frenchSheet = page.getByRole('dialog')
        await expect(frenchSheet).toContainText('Invoice locked')
        await expect
          .poll(() => detailTerms(frenchSheet))
          .toEqual(['Champ', 'Motif', 'Retry after', 'Changed fields'])
        await expect(detailValue(frenchSheet, 'Changed fields')).toHaveText(
          'amount_due, status et due_date'
        )
      })

      await test.step('APP-PAGES-RECORD-DRAWER-KEYS-003: a nested group sits under its title, its pairs one step in', async () => {
        await executeQuery(
          `INSERT INTO incidents (id, title, details) VALUES (101, 'Invoice approved', '{"field":"amount_due","approval":{"approved_by":"Ines Moreau","approved_on":"2026-08-30"}}')`
        )
        await page.goto('/incidents?record=101')
        const sheet = page.getByRole('dialog')
        await expect(sheet).toContainText('Invoice approved')
        const group = sheet.getByRole('group', { name: 'Approval' })
        await expect(group.getByRole('term')).toHaveText(['Approved by', 'Approved on'])
        const weight = await group
          .getByText('Approval', { exact: true })
          .evaluate((element) => Number(getComputedStyle(element).fontWeight))
        expect(weight).toBeGreaterThanOrEqual(500)
        const topLevel = await sheet
          .getByRole('term')
          .filter({ hasText: /^Field$/ })
          .boundingBox()
        const nested = await group.getByRole('term').first().boundingBox()
        expect(nested!.x - topLevel!.x).toBeGreaterThanOrEqual(8)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-KEYS-004: a key holding nothing prints the empty mark', async () => {
        await executeQuery(
          `INSERT INTO incidents (id, title, details) VALUES (102, 'Invoice reopened', '{"field":"status","ticket":"","note":null}')`
        )
        await page.goto('/incidents?record=102')
        const sheet = page.getByRole('dialog')
        await expect(sheet).toContainText('Invoice reopened')
        await expect(detailValue(sheet, 'Field')).toHaveText('status')
        await expect(detailValue(sheet, 'Ticket')).toHaveText('—')
        await expect(detailValue(sheet, 'Note')).toHaveText('—')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-KEYS-005: valueLabels names the values of a key-value block, never its keys', async () => {
        await page.goto('/incidents-worded?record=100')
        const sheet = page.getByRole('dialog')
        await expect(sheet).toContainText('Invoice locked')
        await expect(detailValue(sheet, 'Field')).toHaveText('Amount due')
        await expect(detailValue(sheet, 'Changed fields')).toHaveText(
          'Amount due, Status, and due_date'
        )
        await expect(detailValue(sheet, 'Reason')).toHaveText('locked by an approved invoice')
        await expect(detailValue(sheet, 'Retry after')).toHaveText('2026-09-02')
        await expect
          .poll(() => detailTerms(sheet))
          .toEqual(['Field', 'Reason', 'Retry after', 'Changed fields'])
        await expect(sheet).not.toContainText('Wait until')
      })
    }
  )
})
