/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { paintOfCell } from './cell-paint'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a view's colour rules
 *
 * User story: docs/user-stories/as-developer/tables/views.md
 *   (US-TABLES-VIEWS-COLOR-RULES)
 * Decision: docs/user-stories/decisions.md (DEC-1514)
 *
 * `views[].colors` fills a row, or one cell, when a condition holds. The
 * server resolves the colours of each record it returns through the view
 * (`_colors`), on the fields the reader may read: a rule reading any other
 * field colours nothing for her.
 *
 * The rules of the pipeline view, in order:
 *   1. owner_note = priority (a field only an admin may read)  -> row #fde68a
 *   2. stage = lost                                             -> row #fecaca
 *   3. amount > 10000                                           -> row #bbf7d0
 *   4. stage = won                                              -> amount cell #16a34a
 */

const RULE = {
  priority: '#fde68a',
  lost: '#fecaca',
  large: '#bbf7d0',
  won: '#16a34a',
} as const

const pipelineView = {
  id: 'pipeline',
  name: 'Pipeline',
  fields: ['company', 'amount', 'stage'],
  sorts: [{ field: 'company', direction: 'asc' as const }],
  colors: [
    { when: { field: 'owner_note', operator: 'equals', value: 'priority' }, color: RULE.priority },
    { when: { field: 'stage', operator: 'equals', value: 'lost' }, color: RULE.lost },
    { when: { field: 'amount', operator: 'greaterThan', value: 10_000 }, color: RULE.large },
    {
      when: { field: 'stage', operator: 'equals', value: 'won' },
      color: RULE.won,
      target: 'amount',
    },
  ],
} as const

const showcaseView = {
  id: 'showcase',
  name: 'Showcase',
  fields: ['company', 'amount'],
  sorts: [{ field: 'company', direction: 'asc' as const }],
  permissions: { public: true },
  colors: [
    { when: { field: 'stage', operator: 'equals', value: 'lost' }, color: RULE.lost },
    { when: { field: 'amount', operator: 'greaterThan', value: 10_000 }, color: RULE.large },
  ],
} as const

/** The pipeline view written as a SQL query, still carrying its colours. */
const queryPipeline = {
  id: 'pipeline',
  name: 'Pipeline',
  query: 'SELECT * FROM deals',
  colors: pipelineView.colors,
} as const

/** A pipeline whose one rule reads a margin field the table does not declare. */
const undeclaredFieldPipeline = {
  ...pipelineView,
  colors: [{ when: { field: 'margin', operator: 'greaterThan', value: 0 }, color: '#bbf7d0' }],
} as const

/** A pipeline whose one rule colours the owner note, which the view does not show. */
const hiddenTargetPipeline = {
  ...pipelineView,
  colors: [
    {
      when: { field: 'stage', operator: 'equals', value: 'won' },
      color: '#16a34a',
      target: 'owner_note',
    },
  ],
} as const

/**
 * The sales desk, its pipeline view replaceable for the refusal checks. The
 * page's grid binds `boundView`: a view written as a query is never bound to
 * a page, so the query-view check binds the showcase and is refused for its
 * colours alone.
 */
const salesDesk = <V>(pipeline: V, boundView: 'pipeline' | 'showcase' = 'pipeline') =>
  ({
    name: 'sales-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'amount', type: 'integer' as const },
          {
            id: 3,
            name: 'stage',
            type: 'single-select' as const,
            options: ['lead', 'won', 'lost'],
          },
          { id: 4, name: 'owner_note', type: 'single-line-text' as const },
        ],
        permissions: {
          read: ['admin', 'member'],
          fields: [{ field: 'owner_note', read: ['admin'] }],
        },
        views: [pipeline, showcaseView],
      },
    ],
    pages: [
      {
        id: 'pipeline',
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'deals', view: boundView },
            columns: [
              { field: 'company', label: 'Company' },
              { field: 'amount', label: 'Amount' },
            ],
          },
        ],
      },
    ],
  }) as const

const seedDeals =
  "INSERT INTO deals (id, company, amount, stage, owner_note) VALUES (100, 'Northwind', 25000, 'lead', NULL), (101, 'Contoso', 30000, 'lost', NULL), (102, 'Fabrikam', 18000, 'won', NULL), (103, 'Fjord Fisheries', 4000, 'lead', 'priority'), (104, 'Litware', 2000, 'lead', NULL)"

interface ColouredRecord {
  readonly fields: Readonly<Record<string, unknown>>
  readonly _colors?: { readonly row?: string; readonly cells?: Readonly<Record<string, string>> }
}

/** Each company the view returns, with the colours it carries. */
const coloursOf = async (
  request: APIRequestContext,
  view = 'pipeline'
): Promise<Record<string, ColouredRecord['_colors'] | null>> => {
  const response = await request.get(`/api/tables/deals/views/${view}/records`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as { records: ReadonlyArray<ColouredRecord> }
  return Object.fromEntries(
    records.map((record) => [String(record.fields['company']), record._colors ?? null])
  )
}

test.describe('US-TABLES-VIEWS-COLOR-RULES: View Color Rules', () => {
  test(
    'APP-TABLES-VIEW-COLOURS-001: the view records carry the colour of the first row rule that holds, and a record no rule matches carries none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: five deals, Contoso both lost and above 10,000
      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)
      await createAuthenticatedMember({ email: 'nadia@sales.example' })

      // WHEN: Nadia reads the pipeline view
      const colours = await coloursOf(request)

      // THEN: Northwind, above 10,000, takes the large-deal colour
      expect(colours['Northwind']?.row).toBe(RULE.large)

      // AND: Contoso takes the lost colour, the first of the two rules it matches
      expect(colours['Contoso']?.row).toBe(RULE.lost)

      // AND: Litware, which matches no rule, carries no colour at all
      expect(colours['Litware']).toBeNull()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-002: a rule targeting a field colours that one cell of the records it matches, beside the row colour',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Fabrikam, won and above 10,000
      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)
      await createAuthenticatedMember({ email: 'nadia@sales.example' })

      // WHEN: Nadia reads the pipeline view
      const colours = await coloursOf(request)

      // THEN: Fabrikam's amount cell takes the won colour, and its row the large-deal colour
      expect(colours['Fabrikam']).toEqual({ row: RULE.large, cells: { amount: RULE.won } })

      // AND: Northwind, not won, has no coloured cell
      expect(colours['Northwind']).toEqual({ row: RULE.large })
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-003: a rule reading a field the reader may not read colours nothing for her, while an admin who may read it receives the colour',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Fjord Fisheries, whose owner note, readable by admins only, says priority
      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)

      // WHEN: Nadia, a member, reads the pipeline view
      await createAuthenticatedMember({ email: 'nadia@sales.example' })
      const asMember = await coloursOf(request)

      // THEN: the priority rule is skipped for her, so Fjord Fisheries carries no colour
      expect(asMember['Fjord Fisheries']).toBeNull()

      // AND (control): the other rules still colour her rows
      expect(asMember['Northwind']?.row).toBe(RULE.large)

      // WHEN: Omar, an admin, reads the same view
      await createAuthenticatedAdmin({ email: 'omar@sales.example' })
      const asAdmin = await coloursOf(request)

      // THEN: Fjord Fisheries takes the priority colour
      expect(asAdmin['Fjord Fisheries']?.row).toBe(RULE.priority)
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-004: a data table bound to the view fills the matching rows with their colour and draws their text in a legible colour',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pipeline grid, bound to the view
      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)
      await createAuthenticatedMember({ email: 'nadia@sales.example' })

      // WHEN: Nadia opens it
      await page.goto('/pipeline')
      await expect(page.getByRole('row').filter({ hasText: 'Litware' })).toBeVisible()

      // THEN: Northwind's row is filled with the large-deal colour, its text legible
      const northwind = await paintOfCell(page, 'Northwind', 'Northwind')
      expect(northwind.fill).toBe(RULE.large)
      expect(northwind.contrast).toBeGreaterThanOrEqual(4.5)

      // AND: Fabrikam's amount cell is filled with the won colour, its figure legible
      const fabrikamAmount = await paintOfCell(page, 'Fabrikam', '18000')
      expect(fabrikamAmount.fill).toBe(RULE.won)
      expect(fabrikamAmount.contrast).toBeGreaterThanOrEqual(4.5)

      // AND: Litware's row, which no rule matches, takes none of the rule colours
      const litware = await paintOfCell(page, 'Litware', 'Litware')
      expect(Object.values(RULE)).not.toContain(litware.fill)
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-005: a view written as a query, a rule reading an undeclared field and a rule colouring a field the view does not show are each refused, naming the view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the pipeline view written as a SQL query, still carrying colours
      // THEN: the config is refused, naming the view
      await expect(startServerWithSchema(salesDesk(queryPipeline, 'showcase'))).rejects.toThrow(
        /View "pipeline" of table "deals": colors apply to a view described by filters, sorts and fields, not to a view written as a query/
      )

      // WHEN: a rule reads a margin field the table does not declare
      // THEN: the config is refused, naming the field
      await expect(startServerWithSchema(salesDesk(undeclaredFieldPipeline))).rejects.toThrow(
        /View "pipeline" of table "deals": a color rule reads "margin", which the table does not declare/
      )

      // WHEN: a rule colours the owner note, which the view does not show
      // THEN: the config is refused, naming the field
      await expect(startServerWithSchema(salesDesk(hiddenTargetPipeline))).rejects.toThrow(
        /View "pipeline" of table "deals": a color rule colours "owner_note", which the view does not show/
      )

      // AND (control): the pipeline as declared boots
      await startServerWithSchema(salesDesk(pipelineView))
    }
  )

  test(
    "APP-TABLES-VIEW-COLOURS-006: a visitor of a public view receives the colours of the rules reading the view's fields, and none of a rule reading a field the view leaves out",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the showcase view, public, showing company and amount only
      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)

      // WHEN: a visitor with no account reads it
      const colours = await coloursOf(request, 'showcase')

      // THEN: Contoso is not coloured as lost, since the stage is not shown to her;
      // it takes the large-deal colour its amount gives it
      expect(colours['Contoso']?.row).toBe(RULE.large)

      // AND: Northwind takes the large-deal colour, Litware none
      expect(colours['Northwind']?.row).toBe(RULE.large)
      expect(colours['Litware']).toBeNull()
    }
  )

  test(
    'APP-TABLES-VIEW-COLOURS-REGRESSION: a team colours its pipeline view by conditions, and a reader never receives a colour drawn from a value she cannot read',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // Four boots: three refused configs, then the desk that serves every other step
      await test.step('APP-TABLES-VIEW-COLOURS-005: the three shapes a view cannot colour are refused', async () => {
        await expect(startServerWithSchema(salesDesk(queryPipeline, 'showcase'))).rejects.toThrow(
          /colors apply to a view described by filters, sorts and fields/
        )
        await expect(startServerWithSchema(salesDesk(undeclaredFieldPipeline))).rejects.toThrow(
          /reads "margin", which the table does not declare/
        )
        await expect(startServerWithSchema(salesDesk(hiddenTargetPipeline))).rejects.toThrow(
          /colours "owner_note", which the view does not show/
        )
      })

      await startServerWithSchema(salesDesk(pipelineView))
      await executeQuery(seedDeals)

      await test.step('APP-TABLES-VIEW-COLOURS-006: a visitor is coloured by the shown fields only', async () => {
        const colours = await coloursOf(request, 'showcase')
        expect(colours['Contoso']?.row).toBe(RULE.large)
        expect(colours['Litware']).toBeNull()
      })

      await createAuthenticatedMember({ email: 'nadia@sales.example' })

      await test.step('APP-TABLES-VIEW-COLOURS-001: the first matching row rule wins', async () => {
        const colours = await coloursOf(request)
        expect(colours['Northwind']?.row).toBe(RULE.large)
        expect(colours['Contoso']?.row).toBe(RULE.lost)
        expect(colours['Litware']).toBeNull()
      })

      await test.step('APP-TABLES-VIEW-COLOURS-002: a cell rule colours its one cell', async () => {
        const colours = await coloursOf(request)
        expect(colours['Fabrikam']).toEqual({ row: RULE.large, cells: { amount: RULE.won } })
      })

      await test.step('APP-TABLES-VIEW-COLOURS-003: a rule on an unreadable field colours nothing for a member', async () => {
        expect((await coloursOf(request))['Fjord Fisheries']).toBeNull()
        await createAuthenticatedAdmin({ email: 'omar@sales.example' })
        expect((await coloursOf(request))['Fjord Fisheries']?.row).toBe(RULE.priority)
      })

      await test.step('APP-TABLES-VIEW-COLOURS-004: the bound grid fills the matching rows legibly', async () => {
        await createAuthenticatedMember({ email: 'nadia.grid@sales.example' })
        await page.goto('/pipeline')
        await expect(page.getByRole('row').filter({ hasText: 'Litware' })).toBeVisible()
        const northwind = await paintOfCell(page, 'Northwind', 'Northwind')
        expect(northwind.fill).toBe(RULE.large)
        expect(northwind.contrast).toBeGreaterThanOrEqual(4.5)
        expect((await paintOfCell(page, 'Fabrikam', '18000')).fill).toBe(RULE.won)
      })
    }
  )
})
