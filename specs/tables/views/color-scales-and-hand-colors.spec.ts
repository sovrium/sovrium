/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { paintOfCell } from './cell-paint'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for colour scales and colours set by hand
 *
 * User story: docs/user-stories/as-developer/tables/views.md
 *   (US-TABLES-VIEWS-COLOR-SCALES)
 * Decision: docs/user-stories/decisions.md (DEC-1515)
 *
 * A view's `colors` takes scales over a number field; `tables[].cellColors`
 * keeps a colour per cell, set by hand through the records API.
 *
 * The expected fills are computed by hand from the contract: each channel is
 * `a + (b - a) * t`, rounded half up. White to red over 0..100 gives
 * 0 -> #ffffff, 50 -> #ff8080 (127.5 rounds to 128), 100 -> #ff0000.
 */

const budgetDesk = {
  name: 'budget-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      cellColors: true,
      fields: [
        { id: 1, name: 'line', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'spent', type: 'integer' as const },
        { id: 3, name: 'owner', type: 'single-line-text' as const },
        { id: 4, name: 'risk_score', type: 'integer' as const },
        { id: 5, name: 'region', type: 'single-line-text' as const },
        { id: 6, name: 'closed', type: 'checkbox' as const },
      ],
      rules: [
        {
          name: 'closed-lines-fixed',
          kind: 'lock' as const,
          when: { field: 'closed', operator: 'eq' as const, value: true },
          fields: ['spent'],
        },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        update: ['admin', 'member'],
        fields: [
          { field: 'owner', write: ['admin'] },
          { field: 'risk_score', read: ['admin'], write: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: {
          when: { field: 'region', operator: 'neq', value: 'hq' },
          exemptRoles: ['admin'],
        },
        write: {
          when: { field: 'region', operator: 'neq', value: 'archive' },
          exemptRoles: ['admin'],
        },
      },
      views: [
        {
          id: 'overview',
          name: 'Overview',
          fields: ['line', 'spent', 'owner'],
          colors: [{ target: 'spent', scale: { min: '#ffffff', max: '#ff0000' } }],
        },
        {
          id: 'banded',
          name: 'Banded',
          fields: ['line', 'spent'],
          colors: [
            {
              target: 'spent',
              scale: { min: '#00ff00', mid: '#ffff00', max: '#ff0000', from: 0, to: 100 },
            },
          ],
        },
        {
          id: 'risk',
          name: 'Risk',
          fields: ['line', 'risk_score'],
          colors: [{ target: 'risk_score', scale: { min: '#ffffff', max: '#ff0000' } }],
        },
        {
          id: 'layered',
          name: 'Layered',
          fields: ['line', 'spent', 'owner'],
          colors: [
            {
              when: { field: 'spent', operator: 'greaterThan', value: 90 },
              color: '#7f1d1d',
              target: 'spent',
            },
            { target: 'spent', scale: { min: '#ffffff', max: '#ff0000', from: 0, to: 100 } },
          ],
        },
      ],
    },
    {
      id: 2,
      name: 'vendors',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member', 'viewer'], update: ['admin', 'member'] },
    },
  ],
  pages: [
    {
      id: 'budgets',
      name: 'budgets',
      path: '/budgets',
      meta: { lang: 'en-US', title: 'Budgets', description: 'Budget lines' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'budgets' },
          columns: [
            { field: 'line', label: 'Line' },
            { field: 'spent', label: 'Spent' },
          ],
        },
      ],
    },
    {
      id: 'budgets-overview',
      name: 'budgets-overview',
      path: '/budgets/overview',
      meta: { lang: 'en-US', title: 'Budget overview', description: 'Budget lines on a scale' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'budgets', view: 'overview' },
          columns: [
            { field: 'line', label: 'Line' },
            { field: 'spent', label: 'Spent' },
          ],
        },
      ],
    },
  ],
} as const

/** A copy of the desk whose overview scale is replaced, for the refusal checks. */
const withOverviewColors = <C>(colors: C) => ({
  ...budgetDesk,
  tables: [
    {
      ...budgetDesk.tables[0],
      views: [{ id: 'overview', name: 'Overview', fields: ['line', 'spent', 'owner'], colors }],
    },
    budgetDesk.tables[1],
  ],
})

const seedBudgets =
  "INSERT INTO budgets (id, line, spent, owner, risk_score, region) VALUES (100, 'Venue', 0, 'Ada', 10, 'east'), (101, 'Catering', 50, 'Ada', 90, 'east'), (102, 'Travel', 100, 'Bo', 40, 'west'), (103, 'Printing', NULL, 'Bo', 20, 'west'), (104, 'Board dinner', 400, 'Cy', 70, 'hq'), (105, 'Archive boxes', 20, 'Cy', 5, 'archive')"
const seedVendors = "INSERT INTO vendors (id, company) VALUES (300, 'Fabrikam')"

/** The same desk, plus a ledger whose records are identified by two fields and keep cell colours. */
const withCompositeLedger = {
  ...budgetDesk,
  tables: [
    ...budgetDesk.tables,
    {
      id: 3,
      name: 'ledger_lines',
      cellColors: true,
      primaryKey: { type: 'composite' as const, fields: ['batch', 'line_no'] },
      fields: [
        { id: 1, name: 'batch', type: 'integer' as const, required: true },
        { id: 2, name: 'line_no', type: 'integer' as const, required: true },
        { id: 3, name: 'amount', type: 'integer' as const },
      ],
    },
  ],
}

type Colours = { readonly row?: string; readonly cells?: Readonly<Record<string, string>> }

/** Each budget line the view returns, with the cell colours it carries. */
const cellsOf = async (
  request: APIRequestContext,
  view: string
): Promise<Record<string, Readonly<Record<string, string>> | null>> => {
  const response = await request.get(`/api/tables/budgets/views/${view}/records`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as {
    records: ReadonlyArray<{ fields: Record<string, unknown>; _colors?: Colours }>
  }
  return Object.fromEntries(
    records.map((record) => [String(record.fields['line']), record._colors?.cells ?? null])
  )
}

/** One budget line as the records API returns it. */
const readLine = async (request: APIRequestContext, id: number) => {
  const response = await request.get(`/api/tables/budgets/records/${id}`)
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as {
    updatedAt: string
    _cellColors?: Readonly<Record<string, string>>
    _cellTextColors?: Readonly<Record<string, string>>
  }
}

type Receipt = {
  readonly tables: ReadonlyArray<{
    readonly table: string
    readonly generation: number
    readonly ids?: readonly string[]
  }>
}

/** The decoded `X-Sovrium-Wrote` of an answer, or undefined when it carries none. */
const receiptOf = (response: APIResponse): Receipt | undefined => {
  const raw = response.headers()['x-sovrium-wrote']
  return raw === undefined ? undefined : (JSON.parse(raw) as Receipt)
}

/**
 * Open the table's change stream from the page, as the page's signed-in reader,
 * and keep everything it sends. The stream stays that reader's after the
 * context signs in as someone else.
 */
const openTableStream = async (page: Page, table: string) => {
  await page.goto('/')
  await page.evaluate(async (path) => {
    const sink = window as unknown as { streamText: string }
    sink.streamText = ''
    const response = await fetch(path, { headers: { Accept: 'text/event-stream' } })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.streamText += decoder.decode(value)
      }
    })()
  }, `/api/tables/${table}/subscribe/sse`)
  const text = () => page.evaluate(() => (window as unknown as { streamText: string }).streamText)
  await expect.poll(text).toContain('"type":"subscribed"')
  const frames = async () =>
    (await text())
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>)
  return { text, frames }
}

test.describe('US-TABLES-VIEWS-COLOR-SCALES: Color Scales and Hand Colors', () => {
  test(
    'APP-TABLES-VIEW-COLOURS-007: a scale fills each cell of its field by where the value sits between the lowest and the highest value the view returns, and leaves an empty value unfilled',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: budget lines spending 0, 50 and 100 (and 20 on the archive boxes),
      // the printing line not yet costed, and the board dinner hidden from members
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: Lena reads the overview, whose scale runs from white to red
      const cells = await cellsOf(request, 'overview')

      // THEN: the lowest value is white, the highest red, and the middle halfway
      expect(cells['Venue']).toEqual({ spent: '#ffffff' })
      expect(cells['Catering']).toEqual({ spent: '#ff8080' })
      expect(cells['Travel']).toEqual({ spent: '#ff0000' })

      // AND: the printing line, with no value, is not filled
      expect(cells['Printing']).toBeNull()
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-008: a scale with set ends and a middle colour interpolates through the middle, and a value outside the ends takes the nearer end's colour",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the banded view, green at 0, yellow halfway, red at 100
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedAdmin({ email: 'omar@budget.example' })

      // WHEN: Omar reads it
      const cells = await cellsOf(request, 'banded')

      // THEN: 0 is green, 50 the middle yellow, 100 red
      expect(cells['Venue']).toEqual({ spent: '#00ff00' })
      expect(cells['Catering']).toEqual({ spent: '#ffff00' })
      expect(cells['Travel']).toEqual({ spent: '#ff0000' })

      // AND: 20, a fifth of the way, sits 40% from green to yellow (102 rounds to #66)
      expect(cells['Archive boxes']).toEqual({ spent: '#66ff00' })

      // AND: 400, past the end, takes the end's red
      expect(cells['Board dinner']).toEqual({ spent: '#ff0000' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-009: a scale takes its ends over the rows the reader may read, and a scale on a field she may not read fills nothing for her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the board dinner, 400 spent, which a row rule hides from members
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)

      // WHEN: Lena, a member, reads the overview
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const asMember = await cellsOf(request, 'overview')

      // THEN: her scale ends at the 100 she can see, so travel is fully red
      expect(asMember['Travel']).toEqual({ spent: '#ff0000' })

      // AND: the risk scores, which she may not read, colour nothing for her
      const memberRisk = await cellsOf(request, 'risk')
      expect(Object.values(memberRisk).every((cells) => cells === null)).toBe(true)

      // WHEN: Omar, an admin who reads every row, reads the same overview
      await createAuthenticatedAdmin({ email: 'omar@budget.example' })
      const asAdmin = await cellsOf(request, 'overview')

      // THEN: his scale ends at 400, so travel is a quarter of the way to red
      // (255 - 255 x 0.25 = 191.25, rounded to #bf)
      expect(asAdmin['Travel']).toEqual({ spent: '#ffbfbf' })

      // AND: the risk scores colour his rows
      const adminRisk = await cellsOf(request, 'risk')
      expect(adminRisk['Catering']).toEqual({ risk_score: '#ff0000' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-010: a scale on a field that is not a number and a scale whose start is not lower than its end are each refused, naming the view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a scale over the line names, which are text
      // THEN: the config is refused, naming the view and the field
      await expect(
        startServerWithSchema(
          withOverviewColors([{ target: 'line', scale: { min: '#ffffff', max: '#ff0000' } }])
        )
      ).rejects.toThrow(
        /View "overview" of table "budgets": a color scale reads "line", which is not a number, an integer, a decimal, a currency, a percentage, a duration or a rating/
      )

      // WHEN: a scale running from 100 down to 50
      // THEN: the config is refused
      await expect(
        startServerWithSchema(
          withOverviewColors([
            { target: 'spent', scale: { min: '#ffffff', max: '#ff0000', from: 100, to: 50 } },
          ])
        )
      ).rejects.toThrow(
        /View "overview" of table "budgets": a color scale's from must be lower than its to/
      )

      // AND (control): the desk as declared boots
      await startServerWithSchema(budgetDesk)
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-011: a writer colours a cell by hand and every reader of the record receives the colour, a null clears it, and the change does not move the record's update time",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the catering line, and Lena, a member who may update it
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const before = await readLine(request, 101)

      // WHEN: she colours its line cell yellow
      const coloured = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: '#fde68a' } },
      })

      // THEN: the write is accepted, and the record carries the colour
      expect(coloured.status(), await coloured.text()).toBe(200)
      const after = await readLine(request, 101)
      expect(after._cellColors).toEqual({ line: '#fde68a' })

      // AND: the colour did not move the record's update time
      expect(after.updatedAt).toBe(before.updatedAt)

      // AND: Vic, a viewer, receives the colour too
      await createAuthenticatedViewer({ email: 'vic@budget.example' })
      expect((await readLine(request, 101))._cellColors).toEqual({ line: '#fde68a' })

      // WHEN: Lena clears it
      await createAuthenticatedMember({ email: 'lena.again@budget.example' })
      const cleared = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: null } },
      })

      // THEN: the record carries no colour any more
      expect(cleared.status(), await cleared.text()).toBe(200)
      expect((await readLine(request, 101))._cellColors).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-012: a batch update colours a range of records together, and an entry the writer may not update leaves none of the range coloured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Lena, a member, and the archive boxes line, which a row rule
      // keeps her from updating
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: she colours the spent cells of three lines in one batch
      const range = await request.patch('/api/tables/budgets/records/batch', {
        data: {
          records: [100, 101, 102].map((id) => ({ id, cellColors: { spent: '#bfdbfe' } })),
        },
      })

      // THEN: all three carry the colour
      expect(range.status(), await range.text()).toBe(200)
      for (const id of [100, 101, 102]) {
        expect((await readLine(request, id))._cellColors).toEqual({ spent: '#bfdbfe' })
      }

      // WHEN: she colours the venue and the archive boxes red in one batch
      const refused = await request.patch('/api/tables/budgets/records/batch', {
        data: {
          records: [100, 105].map((id) => ({ id, cellColors: { spent: '#fecaca' } })),
        },
      })

      // THEN: the batch is refused
      expect(refused.ok()).toBe(false)

      // AND: the venue keeps its earlier blue, so no part of the range was stored
      expect((await readLine(request, 100))._cellColors).toEqual({ spent: '#bfdbfe' })
      const archive = await executeQuery('SELECT _cell_colors FROM budgets WHERE id = 105')
      expect(archive.rows[0]?.['_cell_colors'] ?? null).toBeNull()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-013: a writer cannot colour a field she may not write, and a reader who may not read a field receives no colour for it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the owner field, which only an admin may write
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: Lena writes a new owner, then colours the owner cell
      const write = await request.patch('/api/tables/budgets/records/101', {
        data: { fields: { owner: 'Lena' } },
      })
      const colour = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { owner: '#fde68a' } },
      })

      // THEN: the colour is refused exactly as the write of the field is
      expect(write.ok()).toBe(false)
      expect(colour.status()).toBe(write.status())
      expect((await readLine(request, 101))._cellColors).toBeUndefined()

      // WHEN: Omar, an admin, colours the risk score, which members may not read
      await createAuthenticatedAdmin({ email: 'omar@budget.example' })
      const risk = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { risk_score: '#fecaca', line: '#bfdbfe' } },
      })
      expect(risk.status(), await risk.text()).toBe(200)
      expect((await readLine(request, 101))._cellColors).toEqual({
        risk_score: '#fecaca',
        line: '#bfdbfe',
      })

      // THEN: Lena receives the line's colour and never the risk score's
      await createAuthenticatedMember({ email: 'lena.again@budget.example' })
      expect((await readLine(request, 101))._cellColors).toEqual({ line: '#bfdbfe' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-014: a table that keeps no cell colours refuses a colour with its own message and stores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the vendors table, which declares no cell colours
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedVendors)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: Lena colours a vendor's company cell
      const response = await request.patch('/api/tables/vendors/records/300', {
        data: { fields: { company: 'Fabrikam Ltd' }, cellColors: { company: '#fde68a' } },
      })

      // THEN: the write is refused with the table's own message
      expect(response.status()).toBe(400)
      expect(await response.text()).toContain('does not keep cell colours')

      // AND: nothing was stored, the company included
      const stored = await executeQuery('SELECT company FROM vendors WHERE id = 300')
      expect(stored.rows).toEqual([{ company: 'Fabrikam' }])
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-015: on a view, a cell takes a matching rule's colour before its scale's, and its scale's before its hand colour",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: hand colours on the spent cells of travel, catering and printing,
      // and on catering's owner
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedAdmin({ email: 'omar@budget.example' })
      for (const [id, colors] of [
        [102, { spent: '#bfdbfe' }],
        [101, { spent: '#bfdbfe', owner: '#e9d5ff' }],
        [103, { spent: '#bfdbfe' }],
      ] as const) {
        const response = await request.patch(`/api/tables/budgets/records/${id}`, {
          data: { cellColors: colors },
        })
        expect(response.status(), await response.text()).toBe(200)
      }

      // WHEN: Omar reads the layered view: a rule above 90, then a scale
      const cells = await cellsOf(request, 'layered')

      // THEN: travel, above 90, takes the rule's colour over its scale and its hand colour
      expect(cells['Travel']).toEqual({ spent: '#7f1d1d' })

      // AND: catering's spent takes the scale over its hand colour, and its owner its hand colour
      expect(cells['Catering']).toEqual({ spent: '#ff8080', owner: '#e9d5ff' })

      // AND: printing, with no value to scale, keeps its hand colour
      expect(cells['Printing']).toEqual({ spent: '#bfdbfe' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-016: a data table fills a cell coloured by hand with that colour',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the printing line, its line cell coloured yellow by hand
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const coloured = await request.patch('/api/tables/budgets/records/103', {
        data: { cellColors: { line: '#fde68a' } },
      })
      expect(coloured.status(), await coloured.text()).toBe(200)

      // WHEN: Lena opens the budgets grid
      await page.goto('/budgets')
      await expect(page.getByRole('row').filter({ hasText: 'Printing' })).toBeVisible()

      // THEN: the printing line's cell is filled yellow, its text legible
      const printing = await paintOfCell(page, 'Printing', 'Printing')
      expect(printing.fill).toBe('#fde68a')
      expect(printing.contrast).toBeGreaterThanOrEqual(4.5)

      // AND: the venue's line cell, coloured by nobody, is not
      expect((await paintOfCell(page, 'Venue', 'Venue')).fill).not.toBe('#fde68a')
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-017: a colour on a record of a table the writer may not update answers exactly what a write of a field there answers, whether or not the table keeps cell colours, and stores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: Vic, a viewer, who reads the budgets and the vendors but may
      // update neither; only the budgets keep cell colours
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await executeQuery(seedVendors)
      await createAuthenticatedViewer({ email: 'vic@budget.example' })

      // WHEN: he writes a vendor's company, then colours it
      const vendorWrite = await request.patch('/api/tables/vendors/records/300', {
        data: { fields: { company: 'Fabrikam Ltd' } },
      })
      const vendorColour = await request.patch('/api/tables/vendors/records/300', {
        data: { cellColors: { company: '#fde68a' } },
      })

      // THEN: both are answered as a write out of his reach, body for body,
      // and the colour says nothing of whether the vendors keep colours
      expect(vendorWrite.status()).toBe(404)
      expect(vendorColour.status()).toBe(404)
      expect(await vendorColour.json()).toEqual(await vendorWrite.json())

      // WHEN: he writes a budget line, then colours it
      const budgetWrite = await request.patch('/api/tables/budgets/records/101', {
        data: { fields: { line: 'Catering and drinks' } },
      })
      const budgetColour = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: '#fde68a' } },
      })

      // THEN: the colour is answered exactly as the write is
      expect(budgetWrite.ok()).toBe(false)
      expect(budgetColour.status()).toBe(budgetWrite.status())
      expect(await budgetColour.json()).toEqual(await budgetWrite.json())

      // AND: no colour was stored on either record
      const stored = await executeQuery('SELECT _cell_colors FROM budgets WHERE id = 101')
      expect(stored.rows[0]?.['_cell_colors'] ?? null).toBeNull()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-018: a colour on a field a record-state lock freezes is refused as a write of that field is, and a field the lock leaves free can still be coloured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the travel line, closed, whose spent amount the lock freezes
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await executeQuery('UPDATE budgets SET closed = true WHERE id = 102')
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: Lena writes the travel spend, then colours it
      const write = await request.patch('/api/tables/budgets/records/102', {
        data: { fields: { spent: 120 } },
      })
      const colour = await request.patch('/api/tables/budgets/records/102', {
        data: { cellColors: { spent: '#fecaca' } },
      })

      // THEN: the colour is refused exactly as the write is
      expect(write.ok()).toBe(false)
      expect(colour.status()).toBe(write.status())
      expect(await colour.json()).toEqual(await write.json())
      expect((await readLine(request, 102))._cellColors).toBeUndefined()

      // WHEN (control): she colours the line name, which the lock leaves free
      const free = await request.patch('/api/tables/budgets/records/102', {
        data: { cellColors: { line: '#bfdbfe' } },
      })

      // THEN: that colour is stored
      expect(free.status(), await free.text()).toBe(200)
      expect((await readLine(request, 102))._cellColors).toEqual({ line: '#bfdbfe' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-019: the answer to a write carrying colours is the record with its colours as stored after the write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the catering line, coloured by nobody
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: Lena writes its spend and colours it in one write
      const both = await request.patch('/api/tables/budgets/records/101', {
        data: { fields: { spent: 60 }, cellColors: { spent: '#bfdbfe' } },
      })

      // THEN: the answer carries the new spend and the colour just stored
      expect(both.status(), await both.text()).toBe(200)
      const first = (await both.json()) as {
        fields: Record<string, unknown>
        _cellColors?: Record<string, string>
      }
      expect(first.fields['spent']).toBe(60)
      expect(first._cellColors).toEqual({ spent: '#bfdbfe' })

      // WHEN: she colours the line name alone
      const colourOnly = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: '#fde68a' } },
      })

      // THEN: the answer carries both colours, as stored now
      expect(colourOnly.status(), await colourOnly.text()).toBe(200)
      const second = (await colourOnly.json()) as { _cellColors?: Record<string, string> }
      expect(second._cellColors).toEqual({ spent: '#bfdbfe', line: '#fde68a' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-020: a table whose records are identified by several fields cannot keep cell colours, and the configuration is refused naming the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a ledger keyed by its batch and line number that keeps cell colours
      // THEN: the configuration is refused, naming the ledger
      await expect(startServerWithSchema(withCompositeLedger)).rejects.toThrow(
        /Table "ledger_lines": cellColors needs records identified by a single field, and this table's primary key spans several/
      )

      // AND (control): the same ledger without cell colours boots
      await startServerWithSchema({
        ...withCompositeLedger,
        tables: withCompositeLedger.tables.map((table) =>
          table.name === 'ledger_lines' ? { ...table, cellColors: false } : table
        ),
      })
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-021: a writer colours a cell's text by hand beside its fill, every reader receives it, and a null clears the text colour and keeps the fill",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the catering line, its line cell filled yellow by Lena, a member
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const filled = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: '#fde68a' } },
      })
      expect(filled.status(), await filled.text()).toBe(200)
      const before = await readLine(request, 101)

      // WHEN: she colours the same cell's text dark red
      const coloured = await request.patch('/api/tables/budgets/records/101', {
        data: { cellTextColors: { line: '#7f1d1d' } },
      })

      // THEN: the record carries the text colour, and its fill as before
      expect(coloured.status(), await coloured.text()).toBe(200)
      const after = await readLine(request, 101)
      expect(after._cellTextColors).toEqual({ line: '#7f1d1d' })
      expect(after._cellColors).toEqual({ line: '#fde68a' })

      // AND: the text colour did not move the record's update time
      expect(after.updatedAt).toBe(before.updatedAt)

      // AND: Vic, a viewer, receives the text colour too
      await createAuthenticatedViewer({ email: 'vic@budget.example' })
      expect((await readLine(request, 101))._cellTextColors).toEqual({ line: '#7f1d1d' })

      // WHEN: Lena clears the text colour
      await createAuthenticatedMember({ email: 'lena.again@budget.example' })
      const cleared = await request.patch('/api/tables/budgets/records/101', {
        data: { cellTextColors: { line: null } },
      })

      // THEN: the text colour is gone and the fill stays
      expect(cleared.status(), await cleared.text()).toBe(200)
      const last = await readLine(request, 101)
      expect(last._cellTextColors).toBeUndefined()
      expect(last._cellColors).toEqual({ line: '#fde68a' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-022: a text colour where the writer may not write the field is answered as that write is, a reader receives no text colour for a field she may not read, and a table without cell colours refuses one',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Lena, a member, who may not write the owner field
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await executeQuery(seedVendors)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: she writes a new owner, then colours the owner's text
      const write = await request.patch('/api/tables/budgets/records/101', {
        data: { fields: { owner: 'Lena' } },
      })
      const colour = await request.patch('/api/tables/budgets/records/101', {
        data: { cellTextColors: { owner: '#7f1d1d' } },
      })

      // THEN: the text colour is refused exactly as the write is, and nothing is stored
      expect(write.ok()).toBe(false)
      expect(colour.status()).toBe(write.status())
      expect(await colour.json()).toEqual(await write.json())
      expect((await readLine(request, 101))._cellTextColors).toBeUndefined()

      // WHEN: she colours a vendor's text, on a table that keeps no cell colours
      const vendor = await request.patch('/api/tables/vendors/records/300', {
        data: { cellTextColors: { company: '#7f1d1d' } },
      })

      // THEN: it is refused with the table's own message
      expect(vendor.status()).toBe(400)
      expect(((await vendor.json()) as { message?: string }).message).toContain(
        'Table "vendors" does not keep cell colours'
      )

      // WHEN (control): Omar, an admin, colours the text of the risk score and of the line
      await createAuthenticatedAdmin({ email: 'omar@budget.example' })
      const risk = await request.patch('/api/tables/budgets/records/101', {
        data: { cellTextColors: { risk_score: '#b91c1c', line: '#1e3a8a' } },
      })
      expect(risk.status(), await risk.text()).toBe(200)
      expect((await readLine(request, 101))._cellTextColors).toEqual({
        risk_score: '#b91c1c',
        line: '#1e3a8a',
      })

      // THEN: Lena receives the line's text colour and never the risk score's
      await createAuthenticatedMember({ email: 'lena.again@budget.example' })
      expect((await readLine(request, 101))._cellTextColors).toEqual({ line: '#1e3a8a' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-023: a batch update colours the text of a range together, and an entry the writer may not update leaves none of the range coloured',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Lena, a member, and the archive boxes line, which a row rule
      // keeps her from updating
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })

      // WHEN: she colours the text of three spent cells in one batch
      const range = await request.patch('/api/tables/budgets/records/batch', {
        data: {
          records: [100, 101, 102].map((id) => ({ id, cellTextColors: { spent: '#166534' } })),
        },
      })

      // THEN: all three carry the text colour
      expect(range.status(), await range.text()).toBe(200)
      for (const id of [100, 101, 102]) {
        expect((await readLine(request, id))._cellTextColors).toEqual({ spent: '#166534' })
      }

      // WHEN: she colours the text of the venue and the archive boxes in one batch
      const refused = await request.patch('/api/tables/budgets/records/batch', {
        data: {
          records: [100, 105].map((id) => ({ id, cellTextColors: { spent: '#991b1b' } })),
        },
      })

      // THEN: the batch is refused, and the venue keeps its earlier green
      expect(refused.ok()).toBe(false)
      expect((await readLine(request, 100))._cellTextColors).toEqual({ spent: '#166534' })
      const archive = await executeQuery('SELECT _cell_colors FROM budgets WHERE id = 105')
      expect(archive.rows[0]?.['_cell_colors'] ?? null).toBeNull()
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-024: a data table draws a cell's text in its hand colour over its fill, and a cell with a fill alone keeps legible text",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the printing line filled yellow with dark blue text, and the
      // travel line filled yellow alone
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const printing = await request.patch('/api/tables/budgets/records/103', {
        data: { cellColors: { line: '#fde68a' }, cellTextColors: { line: '#1e3a8a' } },
      })
      expect(printing.status(), await printing.text()).toBe(200)
      const travel = await request.patch('/api/tables/budgets/records/102', {
        data: { cellColors: { line: '#fde68a' } },
      })
      expect(travel.status(), await travel.text()).toBe(200)

      // WHEN: Lena opens the budgets grid
      await page.goto('/budgets')
      await expect(page.getByRole('row').filter({ hasText: 'Printing' })).toBeVisible()

      // THEN: the printing line's text is drawn dark blue on its yellow fill
      const coloured = await paintOfCell(page, 'Printing', 'Printing')
      expect(coloured.fill).toBe('#fde68a')
      expect(coloured.text).toBe('#1e3a8a')

      // AND (control): the travel line keeps a derived, legible text on the same fill
      const derived = await paintOfCell(page, 'Travel', 'Travel')
      expect(derived.fill).toBe('#fde68a')
      expect(derived.text).not.toBe('#1e3a8a')
      expect(derived.contrast).toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-025: a hand text colour is drawn over a hand fill or no fill, and a cell a view's scale fills keeps that fill's legible text",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the catering line, spent 50, its spent cell's text coloured dark blue by hand
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedMember({ email: 'lena@budget.example' })
      const catering = await request.patch('/api/tables/budgets/records/101', {
        data: { cellTextColors: { spent: '#1e3a8a' } },
      })
      expect(catering.status(), await catering.text()).toBe(200)

      // WHEN: Lena opens the budgets grid, where nothing fills the cell
      await page.goto('/budgets')
      await expect(page.getByRole('row').filter({ hasText: 'Catering' })).toBeVisible()

      // THEN (control): the cell's text is drawn in its hand colour, with no fill
      const plain = await paintOfCell(page, 'Catering', '50')
      expect(plain.text).toBe('#1e3a8a')

      // WHEN: she opens the overview, whose white-to-red scale fills the same cell
      await page.goto('/budgets/overview')
      await expect(page.getByRole('row').filter({ hasText: 'Catering' })).toBeVisible()

      // THEN: the cell takes the scale's fill, which she did not see when choosing
      // the colour, and that fill's derived legible text rather than her colour
      const scaled = await paintOfCell(page, 'Catering', '50')
      expect(scaled.fill).toBe('#ff8080')
      expect(scaled.text).not.toBe('#1e3a8a')
      expect(scaled.contrast).toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-026: a colour-only write answers a receipt naming each coloured record it lets the writer read, under a higher generation than the table's last write, and a refused colour answers none",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the budget lines, and Lena, a member, who writes the venue's spend
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await executeQuery(seedVendors)
      await createAuthenticatedMember({ email: 'lena.receipt@budget.example' })
      const spend = await request.patch('/api/tables/budgets/records/100', {
        data: { fields: { spent: 5 } },
      })
      expect(spend.status(), await spend.text()).toBe(200)
      const before = receiptOf(spend)?.tables[0]?.generation ?? 0

      // WHEN: she colours the catering line's cell, and nothing else
      const single = await request.patch('/api/tables/budgets/records/101', {
        data: { cellColors: { line: '#fde68a' } },
      })

      // THEN: the answer names the catering line under the budgets, at a higher generation
      expect(single.status(), await single.text()).toBe(200)
      expect(receiptOf(single)).toEqual({
        tables: [{ table: 'budgets', generation: expect.any(Number), ids: ['101'] }],
      })
      expect(receiptOf(single)?.tables[0]?.generation).toBeGreaterThan(before)

      // WHEN: she colours the travel and printing lines' spent cells in one batch
      const range = await request.patch('/api/tables/budgets/records/batch', {
        data: { records: [102, 103].map((id) => ({ id, cellColors: { spent: '#bfdbfe' } })) },
      })

      // THEN: the answer names both lines
      expect(range.status(), await range.text()).toBe(200)
      expect(receiptOf(range)?.tables.map((entry) => entry.ids)).toEqual([['102', '103']])

      // WHEN: she colours the board dinner, a line her row rule lets her update
      // but hides from her reads
      const hidden = await request.patch('/api/tables/budgets/records/104', {
        data: { cellColors: { line: '#fecaca' } },
      })

      // THEN: her answer never names that line, nor its table for it
      expect(JSON.stringify(receiptOf(hidden) ?? {})).not.toContain('104')
      expect(receiptOf(hidden)?.tables ?? []).toEqual([])

      // WHEN: she colours a vendor, a table that keeps no colours
      const refused = await request.patch('/api/tables/vendors/records/300', {
        data: { cellColors: { company: '#fde68a' } },
      })

      // THEN: the refusal carries no receipt, since nothing was written
      expect(refused.status()).toBe(400)
      expect(receiptOf(refused)).toBeUndefined()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-027: a page open on the table is told to read it again by one notice carrying no colour, no row and no field when a colour is set on a line its reader reads, and is told nothing when the line is hidden from her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the budget lines, and Vic, a viewer, with the budgets open on his
      // page; his row rule hides the board dinner (hq)
      await startServerWithSchema(budgetDesk)
      await executeQuery(seedBudgets)
      await createAuthenticatedViewer({ email: 'vic.live@budget.example' })
      const stream = await openTableStream(page, 'budgets')

      // WHEN: Omar, an admin, colours the board dinner's line (hidden from Vic), then
      // the catering line's spent cell (which Vic reads), sending a mutation id
      await createAuthenticatedAdmin({ email: 'omar.live@budget.example' })
      const hidden = await request.patch('/api/tables/budgets/records/104', {
        data: { cellColors: { line: '#fecaca' } },
      })
      expect(hidden.status(), await hidden.text()).toBe(200)
      const shown = await request.patch('/api/tables/budgets/records/101', {
        headers: { 'X-Sovrium-Mutation-Id': 'omar-colours-catering' },
        data: { cellColors: { spent: '#fde68a' } },
      })
      expect(shown.status(), await shown.text()).toBe(200)

      // THEN: Vic's page is told once to read the budgets again, for the catering
      // line only: the board dinner's colour told him nothing
      await expect
        .poll(async () =>
          (await stream.frames()).filter(
            (frame) => frame['type'] === 'resync' && frame['table'] === 'budgets'
          )
        )
        .toHaveLength(1)

      // AND: no frame carries a change, a colour, a row, a field or Omar's mutation id
      expect((await stream.frames()).filter((frame) => frame['type'] === 'change')).toEqual([])
      const received = await stream.text()
      for (const trace of ['#fde68a', '#fecaca', 'Catering', 'Board dinner', 'omar-colours']) {
        expect(received).not.toContain(trace)
      }

      // AND (control): a write of the venue's spend reaches the same page as a change,
      // so the stream that heard one notice is live
      const spend = await request.patch('/api/tables/budgets/records/100', {
        data: { fields: { spent: 5 } },
      })
      expect(spend.status(), await spend.text()).toBe(200)
      await expect
        .poll(async () => (await stream.frames()).filter((frame) => frame['type'] === 'change'))
        .toHaveLength(1)

      // AND (control): his next read shows the catering colour he was told to fetch
      await createAuthenticatedViewer({ email: 'vic.reads@budget.example' })
      expect((await readLine(request, 101))._cellColors).toEqual({ spent: '#fde68a' })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-REGRESSION-2: a team spreads a scale over its budget lines and colours a range by hand, and each reader receives only the colours of the fields she may read',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // Four boots: three refused configs, then the desk (with a ledger keeping no
      // colours) that serves every other step
      await test.step('APP-TABLES-VIEW-COLOURS-020: a ledger keyed by two fields cannot keep cell colours', async () => {
        await expect(startServerWithSchema(withCompositeLedger)).rejects.toThrow(
          /Table "ledger_lines": cellColors needs records identified by a single field/
        )
      })

      await test.step('APP-TABLES-VIEW-COLOURS-010: a text scale and a reversed scale are refused', async () => {
        await expect(
          startServerWithSchema(
            withOverviewColors([{ target: 'line', scale: { min: '#ffffff', max: '#ff0000' } }])
          )
        ).rejects.toThrow(/a color scale reads "line", which is not a number/)
        await expect(
          startServerWithSchema(
            withOverviewColors([
              { target: 'spent', scale: { min: '#ffffff', max: '#ff0000', from: 100, to: 50 } },
            ])
          )
        ).rejects.toThrow(/a color scale's from must be lower than its to/)
      })

      // The control of APP-TABLES-VIEW-COLOURS-020: the same ledger keeping no colours boots.
      await startServerWithSchema({
        ...withCompositeLedger,
        tables: withCompositeLedger.tables.map((table) =>
          table.name === 'ledger_lines' ? { ...table, cellColors: false } : table
        ),
      })
      await executeQuery(seedBudgets)
      await executeQuery(seedVendors)

      await test.step('APP-TABLES-VIEW-COLOURS-008: set ends and a middle colour', async () => {
        await createAuthenticatedAdmin({ email: 'omar@budget.example' })
        const cells = await cellsOf(request, 'banded')
        expect(cells['Catering']).toEqual({ spent: '#ffff00' })
        expect(cells['Archive boxes']).toEqual({ spent: '#66ff00' })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-015: a rule beats a scale, a scale beats a hand colour', async () => {
        await request.patch('/api/tables/budgets/records/102', {
          data: { cellColors: { spent: '#bfdbfe' } },
        })
        await request.patch('/api/tables/budgets/records/103', {
          data: { cellColors: { spent: '#bfdbfe' } },
        })
        const cells = await cellsOf(request, 'layered')
        expect(cells['Travel']).toEqual({ spent: '#7f1d1d' })
        expect(cells['Printing']).toEqual({ spent: '#bfdbfe' })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-013: an admin colours a field members may not read', async () => {
        const response = await request.patch('/api/tables/budgets/records/101', {
          data: { cellColors: { risk_score: '#fecaca', line: '#bfdbfe' } },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-009: the scale ends over the rows each reader reads', async () => {
        expect((await cellsOf(request, 'overview'))['Travel']).toEqual({ spent: '#ffbfbf' })
        await createAuthenticatedMember({ email: 'lena@budget.example' })
        expect((await cellsOf(request, 'overview'))['Travel']).toEqual({ spent: '#ff0000' })
        // The catering line keeps the line colour the admin set above: only the
        // risk-score scale, on a field she may not read, colours nothing for her.
        const risk = await cellsOf(request, 'risk')
        expect(Object.values(risk).every((cells) => cells?.['risk_score'] === undefined)).toBe(true)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-013: the member never receives the risk score colour', async () => {
        expect((await readLine(request, 101))._cellColors).toEqual({ line: '#bfdbfe' })
        const write = await request.patch('/api/tables/budgets/records/101', {
          data: { fields: { owner: 'Lena' } },
        })
        const colour = await request.patch('/api/tables/budgets/records/101', {
          data: { cellColors: { owner: '#fde68a' } },
        })
        expect(colour.status()).toBe(write.status())
      })

      await test.step('APP-TABLES-VIEW-COLOURS-007: the overview scale and an empty value', async () => {
        // Beside the scale, the catering line carries the line colour set by hand above.
        const cells = await cellsOf(request, 'overview')
        expect(cells['Catering']).toEqual({ spent: '#ff8080', line: '#bfdbfe' })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-011: a hand colour leaves the update time alone and clears with null', async () => {
        const before = await readLine(request, 100)
        await request.patch('/api/tables/budgets/records/100', {
          data: { cellColors: { line: '#fde68a' } },
        })
        const after = await readLine(request, 100)
        expect(after._cellColors).toEqual({ line: '#fde68a' })
        expect(after.updatedAt).toBe(before.updatedAt)
        await request.patch('/api/tables/budgets/records/100', {
          data: { cellColors: { line: null } },
        })
        expect((await readLine(request, 100))._cellColors).toBeUndefined()
      })

      await test.step('APP-TABLES-VIEW-COLOURS-012: a range is coloured together or not at all', async () => {
        const refused = await request.patch('/api/tables/budgets/records/batch', {
          data: { records: [100, 105].map((id) => ({ id, cellColors: { spent: '#fecaca' } })) },
        })
        expect(refused.ok()).toBe(false)
        expect((await readLine(request, 100))._cellColors).toBeUndefined()
      })

      await test.step('APP-TABLES-VIEW-COLOURS-026: a colour-only write answers a receipt of what she may read', async () => {
        const coloured = await request.patch('/api/tables/budgets/records/100', {
          data: { cellColors: { line: '#fde68a' } },
        })
        expect(receiptOf(coloured)?.tables.map((entry) => [entry.table, entry.ids])).toEqual([
          ['budgets', ['100']],
        ])
        const cleared = await request.patch('/api/tables/budgets/records/100', {
          data: { cellColors: { line: null } },
        })
        expect(receiptOf(cleared)?.tables[0]?.generation).toBeGreaterThan(
          receiptOf(coloured)?.tables[0]?.generation ?? Infinity
        )
        const hidden = await request.patch('/api/tables/budgets/records/104', {
          data: { cellColors: { line: '#fecaca' } },
        })
        expect(receiptOf(hidden)?.tables ?? []).toEqual([])
        const refused = await request.patch('/api/tables/vendors/records/300', {
          data: { cellColors: { company: '#fde68a' } },
        })
        expect(receiptOf(refused)).toBeUndefined()
      })

      await test.step('APP-TABLES-VIEW-COLOURS-014: a table without cell colours refuses one', async () => {
        const response = await request.patch('/api/tables/vendors/records/300', {
          data: { cellColors: { company: '#fde68a' } },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-016: the grid fills a hand-coloured cell', async () => {
        await request.patch('/api/tables/budgets/records/103', {
          data: { cellColors: { line: '#fde68a' } },
        })
        await page.goto('/budgets')
        await expect(page.getByRole('row').filter({ hasText: 'Printing' })).toBeVisible()
        expect((await paintOfCell(page, 'Printing', 'Printing')).fill).toBe('#fde68a')
      })

      await test.step('APP-TABLES-VIEW-COLOURS-019: the answer carries the colours as stored after the write', async () => {
        const both = await request.patch('/api/tables/budgets/records/101', {
          data: { fields: { spent: 60 }, cellColors: { spent: '#bfdbfe' } },
        })
        expect(both.status(), await both.text()).toBe(200)
        expect(((await both.json()) as { _cellColors?: object })._cellColors).toEqual({
          line: '#bfdbfe',
          spent: '#bfdbfe',
        })
        const colourOnly = await request.patch('/api/tables/budgets/records/101', {
          data: { cellColors: { line: '#fde68a' } },
        })
        expect(((await colourOnly.json()) as { _cellColors?: object })._cellColors).toEqual({
          line: '#fde68a',
          spent: '#bfdbfe',
        })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-018: a colour on a locked field is refused as its write is', async () => {
        await executeQuery('UPDATE budgets SET closed = true WHERE id = 102')
        const write = await request.patch('/api/tables/budgets/records/102', {
          data: { fields: { spent: 120 } },
        })
        const colour = await request.patch('/api/tables/budgets/records/102', {
          data: { cellColors: { spent: '#fecaca' } },
        })
        expect(write.ok()).toBe(false)
        expect(colour.status()).toBe(write.status())
        expect(await colour.json()).toEqual(await write.json())
        expect((await readLine(request, 102))._cellColors).toEqual({ spent: '#bfdbfe' })
        const free = await request.patch('/api/tables/budgets/records/102', {
          data: { cellColors: { line: '#bfdbfe' } },
        })
        expect(free.status(), await free.text()).toBe(200)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-017: a viewer colouring where he may not write is answered as his write', async () => {
        await createAuthenticatedViewer({ email: 'vic@budget.example' })
        const vendorWrite = await request.patch('/api/tables/vendors/records/300', {
          data: { fields: { company: 'Fabrikam Ltd' } },
        })
        const vendorColour = await request.patch('/api/tables/vendors/records/300', {
          data: { cellColors: { company: '#fde68a' } },
        })
        expect(vendorColour.status()).toBe(404)
        expect(await vendorColour.json()).toEqual(await vendorWrite.json())
        const before = await executeQuery('SELECT _cell_colors FROM budgets WHERE id = 101')
        const budgetWrite = await request.patch('/api/tables/budgets/records/101', {
          data: { fields: { line: 'Catering and drinks' } },
        })
        const budgetColour = await request.patch('/api/tables/budgets/records/101', {
          data: { cellColors: { line: '#bbf7d0' } },
        })
        expect(budgetColour.status()).toBe(budgetWrite.status())
        expect(await budgetColour.json()).toEqual(await budgetWrite.json())
        const after = await executeQuery('SELECT _cell_colors FROM budgets WHERE id = 101')
        expect(after.rows).toEqual(before.rows)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-021: a text colour beside a fill, cleared by null', async () => {
        await createAuthenticatedMember({ email: 'lena.text@budget.example' })
        const before = await readLine(request, 101)
        const coloured = await request.patch('/api/tables/budgets/records/101', {
          data: { cellTextColors: { line: '#7f1d1d' } },
        })
        expect(coloured.status(), await coloured.text()).toBe(200)
        const after = await readLine(request, 101)
        expect(after._cellTextColors).toEqual({ line: '#7f1d1d' })
        expect(after._cellColors).toEqual(before._cellColors)
        expect(after.updatedAt).toBe(before.updatedAt)
        await request.patch('/api/tables/budgets/records/101', {
          data: { cellTextColors: { line: null } },
        })
        const last = await readLine(request, 101)
        expect(last._cellTextColors).toBeUndefined()
        expect(last._cellColors).toEqual(before._cellColors)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-022: a text colour is judged as the write of its field', async () => {
        const write = await request.patch('/api/tables/budgets/records/101', {
          data: { fields: { owner: 'Lena' } },
        })
        const colour = await request.patch('/api/tables/budgets/records/101', {
          data: { cellTextColors: { owner: '#7f1d1d' } },
        })
        expect(colour.status()).toBe(write.status())
        expect(await colour.json()).toEqual(await write.json())
        const vendor = await request.patch('/api/tables/vendors/records/300', {
          data: { cellTextColors: { company: '#7f1d1d' } },
        })
        expect(vendor.status()).toBe(400)
        await createAuthenticatedAdmin({ email: 'omar.text@budget.example' })
        const risk = await request.patch('/api/tables/budgets/records/101', {
          data: { cellTextColors: { risk_score: '#b91c1c', line: '#1e3a8a' } },
        })
        expect(risk.status(), await risk.text()).toBe(200)
        await createAuthenticatedMember({ email: 'lena.text.again@budget.example' })
        expect((await readLine(request, 101))._cellTextColors).toEqual({ line: '#1e3a8a' })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-023: a range of text colours is stored together or not at all', async () => {
        const range = await request.patch('/api/tables/budgets/records/batch', {
          data: {
            records: [100, 103].map((id) => ({ id, cellTextColors: { spent: '#166534' } })),
          },
        })
        expect(range.status(), await range.text()).toBe(200)
        expect((await readLine(request, 103))._cellTextColors).toEqual({ spent: '#166534' })
        const refused = await request.patch('/api/tables/budgets/records/batch', {
          data: {
            records: [100, 105].map((id) => ({ id, cellTextColors: { spent: '#991b1b' } })),
          },
        })
        expect(refused.ok()).toBe(false)
        expect((await readLine(request, 100))._cellTextColors).toEqual({ spent: '#166534' })
      })

      await test.step("APP-TABLES-VIEW-COLOURS-024: the grid draws a cell's hand text colour over its fill", async () => {
        await request.patch('/api/tables/budgets/records/103', {
          data: { cellTextColors: { line: '#1e3a8a' } },
        })
        await page.goto('/budgets')
        await expect(page.getByRole('row').filter({ hasText: 'Printing' })).toBeVisible()
        const coloured = await paintOfCell(page, 'Printing', 'Printing')
        expect(coloured.fill).toBe('#fde68a')
        expect(coloured.text).toBe('#1e3a8a')
        const derived = await paintOfCell(page, 'Travel', 'Travel')
        expect(derived.text).not.toBe('#1e3a8a')
        expect(derived.contrast).toBeGreaterThanOrEqual(4.5)
      })

      await test.step("APP-TABLES-VIEW-COLOURS-025: a scale's fill keeps its legible text over a hand text colour", async () => {
        const catering = await request.patch('/api/tables/budgets/records/101', {
          data: { cellTextColors: { spent: '#1e3a8a' } },
        })
        expect(catering.status(), await catering.text()).toBe(200)
        await page.goto('/budgets')
        await expect(page.getByRole('row').filter({ hasText: 'Catering' })).toBeVisible()
        // By now the catering line spends 60 under a hand fill (APP-TABLES-VIEW-COLOURS-019).
        expect((await paintOfCell(page, 'Catering', '60')).text).toBe('#1e3a8a')
        await page.goto('/budgets/overview')
        await expect(page.getByRole('row').filter({ hasText: 'Catering' })).toBeVisible()
        const scaled = await paintOfCell(page, 'Catering', '60')
        expect(scaled.fill).toBe((await cellsOf(request, 'overview'))['Catering']?.['spent'])
        expect(scaled.text).not.toBe('#1e3a8a')
        expect(scaled.contrast).toBeGreaterThanOrEqual(4.5)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-027: a colour tells a page open on the table to read it again, naming nothing', async () => {
        await createAuthenticatedViewer({ email: 'vic.live@budget.example' })
        const stream = await openTableStream(page, 'budgets')
        await createAuthenticatedAdmin({ email: 'omar.live@budget.example' })
        const hidden = await request.patch('/api/tables/budgets/records/104', {
          data: { cellColors: { line: '#fca5a5' } },
        })
        expect(hidden.status(), await hidden.text()).toBe(200)
        const shown = await request.patch('/api/tables/budgets/records/101', {
          headers: { 'X-Sovrium-Mutation-Id': 'omar-colours-catering' },
          data: { cellColors: { spent: '#fde68a' } },
        })
        expect(shown.status(), await shown.text()).toBe(200)
        await expect
          .poll(async () =>
            (await stream.frames()).filter(
              (frame) => frame['type'] === 'resync' && frame['table'] === 'budgets'
            )
          )
          .toHaveLength(1)
        expect((await stream.frames()).filter((frame) => frame['type'] === 'change')).toEqual([])
        const received = await stream.text()
        for (const trace of ['#fde68a', '#fca5a5', 'Catering', 'Board dinner', 'omar-colours']) {
          expect(received).not.toContain(trace)
        }
        const spend = await request.patch('/api/tables/budgets/records/100', {
          data: { fields: { spent: 5 } },
        })
        expect(spend.status(), await spend.text()).toBe(200)
        await expect
          .poll(async () => (await stream.frames()).filter((frame) => frame['type'] === 'change'))
          .toHaveLength(1)
        await createAuthenticatedViewer({ email: 'vic.reads@budget.example' })
        // Earlier steps coloured other cells of the catering line too.
        expect((await readLine(request, 101))._cellColors?.['spent']).toBe('#fde68a')
      })
    }
  )
})
