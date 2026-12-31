/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the FACET composed above a grid: a multiple-choice `select`
 * publishing its picks as one `in` condition on the channel the grid
 * subscribes to — what the library block `block/data-table-toolbar` places
 * beside the search box.
 *
 * Source: src/domain/models/app/pages/components/data-source-publishers.ts
 *   (`SharedFilterLeafPublisherSchema`, the `in` operator)
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-FACETED-FILTER
 *
 * A facet is a page control, not a grid option. Its picks are ONE "is any of" condition on its
 * field, ANDed with every other facet and with the search box on the same channel, answered by the
 * server so matches beyond the loaded rows are found, and stored nowhere. Which options a facet
 * offers (`optionsFrom`, and the refusal of a field with no options) belongs to the select's own
 * specs.
 *
 * Nothing is read by class. A facet is the `combobox` named by its label; each
 * option is an `option`. Rows are `tbody tr[data-row-id]`.
 */

const STAGES = ['Prospect', 'Qualified', 'Negotiation', 'Won', 'Lost'] as const
const HEALTH = ['On track', 'At risk', 'Blocked'] as const

/** The two facets a test may place, by the field they narrow. */
const FACETS = {
  stage: { label: 'Stage', values: STAGES },
  health: { label: 'Health', values: HEALTH },
} as const

type FacetField = keyof typeof FACETS

interface PipelineOptions {
  readonly facets: readonly FacetField[]
  readonly loadMore?: boolean
  readonly numbered?: boolean
}

/** A multiple-choice facet publishing its picks as one `in` condition on `deals`. */
const facetControl = (field: FacetField) => ({
  type: 'select' as const,
  multiple: true,
  props: { label: FACETS[field].label },
  options: FACETS[field].values.map((value) => ({ value, label: value })),
  publishes: { bindTo: 'deals', field, operator: 'in' as const },
})

const pipelineApp = ({ facets, loadMore = false, numbered = false }: PipelineOptions) =>
  ({
    name: 'faceted-pipeline-app',
    tables: [
      {
        name: 'deals',
        permissions: { read: 'all' },
        fields: [
          { name: 'name', type: 'single-line-text', required: true },
          { name: 'stage', type: 'single-select', options: [...STAGES] },
          { name: 'health', type: 'status', options: [...HEALTH] },
          { name: 'amount', type: 'integer' },
        ],
      },
    ],
    pages: [
      {
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-US', title: 'Pipeline', description: 'Sales pipeline' },
        components: [
          {
            type: 'search-input' as const,
            placeholder: 'Search deals',
            publishes: { bindTo: 'deals', param: 'q' },
          },
          ...facets.map(facetControl),
          {
            type: 'table' as const,
            dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: {} },
            ...(loadMore && { pagination: { pageSize: 10, style: 'loadMore' as const } }),
            ...(numbered && { pagination: { pageSize: 10, style: 'numbered' as const } }),
            columns: [
              { field: 'name', label: 'Deal' },
              { field: 'stage', label: 'Stage' },
              { field: 'health', label: 'Health' },
              { field: 'amount', label: 'Amount' },
            ],
          },
        ],
      },
    ],
  }) as const

/** Eight deals covering every stage and every health; served in id order. */
const SEED_DEALS = `INSERT INTO deals (name, stage, health, amount) VALUES
  ('Acme renewal', 'Qualified', 'On track', 12000),
  ('Borealis pilot', 'Prospect', 'At risk', 4500),
  ('Cobalt expansion', 'Won', 'On track', 38000),
  ('Delta onboarding', 'Negotiation', 'Blocked', 21000),
  ('Ember migration', 'Won', 'At risk', 17500),
  ('Fjord licence', 'Lost', 'Blocked', 9000),
  ('Granite upsell', 'Qualified', 'At risk', 6400),
  ('Helix audit', 'Negotiation', 'On track', 14200)`

/**
 * Forty accounts ACC-0001..ACC-0040, all Qualified except four Won deals at
 * ACC-0031..ACC-0034 — so on a grid loading ten at a time, no Won deal is on
 * the first page, and a facet that narrowed only the loaded rows would show
 * none.
 */
const SEED_FORTY_DEALS = `INSERT INTO deals (name, stage, health, amount) VALUES ${Array.from(
  { length: 40 },
  (_, i) => {
    const n = i + 1
    const stage = n >= 31 && n <= 34 ? 'Won' : 'Qualified'
    return `('ACC-${String(n).padStart(4, '0')}', '${stage}', 'On track', ${1000 + n * 250})`
  }
).join(', ')}`

const dataRows = (page: Page): Locator => page.locator('tbody tr[data-row-id]')
const facet = (page: Page, label: string): Locator => page.getByRole('combobox', { name: label })

/** Toggle each named option of one facet, then close its list. */
const toggleFacet = async (page: Page, label: string, values: readonly string[]): Promise<void> => {
  await facet(page, label).click()
  for (const value of values) {
    await page.getByRole('option', { name: value, exact: true }).click()
  }
  await page.keyboard.press('Escape')
}

const rowNames = async (page: Page): Promise<readonly string[]> =>
  (await dataRows(page).locator('td[data-field="name"]').allTextContents()).map((t) => t.trim())

/** The numbered pager: its row summary ("1–10 of 40") and page label ("Page 1 of 4"). */
const pager = (page: Page): Locator => page.locator('[data-pagination]')

/** Resolves on the records request carrying a stage `in` condition naming Won. */
const wonFilterRequest = (page: Page) =>
  page.waitForRequest((request) => {
    const url = new URL(request.url())
    if (!url.pathname.endsWith('/records')) return false
    const filter = url.searchParams.get('filter') ?? ''
    return filter.includes('"in"') && filter.includes('"Won"') && filter.includes('"stage"')
  })

const gridReady = async (page: Page, count: number): Promise<void> => {
  await page.goto('/pipeline')
  await expect(dataRows(page)).toHaveCount(count)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-FACETED-FILTER: Faceted filter', () => {
  test(
    'APP-PAGES-DATATABLE-FACET-002: picking options in a facet keeps only the rows holding any of them, and removing the last pick restores every row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the eight-deal pipeline with a Stage facet above the grid
      await startServerWithSchema(pipelineApp({ facets: ['stage'] }))
      await executeQuery(SEED_DEALS)
      await gridReady(page, 8)

      // WHEN: the reader picks Won
      await toggleFacet(page, 'Stage', ['Won'])

      // THEN: only the two Won deals remain
      await expect(dataRows(page)).toHaveCount(2)
      expect(await rowNames(page)).toEqual(['Cobalt expansion', 'Ember migration'])

      // WHEN: the reader also picks Negotiation
      await toggleFacet(page, 'Stage', ['Negotiation'])

      // THEN: the rows holding EITHER value remain — any of, not all of
      await expect(dataRows(page)).toHaveCount(4)
      expect(await rowNames(page)).toEqual([
        'Cobalt expansion',
        'Delta onboarding',
        'Ember migration',
        'Helix audit',
      ])

      // WHEN: a third value is picked
      await toggleFacet(page, 'Stage', ['Qualified'])

      // THEN: six deals hold one of the three
      await expect(dataRows(page)).toHaveCount(6)

      // WHEN: the reader removes all three picks
      await toggleFacet(page, 'Stage', ['Won', 'Negotiation', 'Qualified'])

      // THEN: every deal is back — an empty facet narrows nothing
      await expect(dataRows(page)).toHaveCount(8)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FACET-003: two facets narrow together, a row having to hold a picked value of each, and a facet narrows the rows the search box already narrowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline with a Stage and a Health facet beside the search box
      await startServerWithSchema(pipelineApp({ facets: ['stage', 'health'] }))
      await executeQuery(SEED_DEALS)
      await gridReady(page, 8)

      // WHEN: the reader picks Qualified and Won on Stage
      await toggleFacet(page, 'Stage', ['Qualified', 'Won'])

      // THEN (control): four deals hold one of those stages
      await expect(dataRows(page)).toHaveCount(4)

      // WHEN: the reader picks At risk on Health
      await toggleFacet(page, 'Health', ['At risk'])

      // THEN: only the deals that are BOTH Qualified-or-Won AND At risk remain
      // — Borealis is At risk but Prospect, Cobalt is Won but On track
      await expect(dataRows(page)).toHaveCount(2)
      expect(await rowNames(page)).toEqual(['Ember migration', 'Granite upsell'])

      // WHEN: the reader also searches for "granite"
      await page.getByRole('searchbox', { name: 'Search deals' }).fill('granite')

      // THEN: the search and both facets narrow together
      await expect(dataRows(page)).toHaveCount(1)
      expect(await rowNames(page)).toEqual(['Granite upsell'])

      // WHEN: the reader searches for a deal the facets exclude
      await page.getByRole('searchbox', { name: 'Search deals' }).fill('cobalt')

      // THEN: nothing matches — the facets still hold
      await expect(dataRows(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FACET-004: emptying one facet restores its rows while another facet keeps its picks, and a reload starts with nothing picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Won picked on Stage and Blocked picked on Health
      await startServerWithSchema(pipelineApp({ facets: ['stage', 'health'] }))
      await executeQuery(SEED_DEALS)
      await gridReady(page, 8)
      await toggleFacet(page, 'Stage', ['Won'])
      await toggleFacet(page, 'Health', ['Blocked'])

      // THEN (control): no deal is both Won and Blocked
      await expect(dataRows(page)).toHaveCount(0)

      // WHEN: the reader removes the Stage pick
      await toggleFacet(page, 'Stage', ['Won'])

      // THEN: the Blocked deals are back — Health kept its pick
      await expect(dataRows(page)).toHaveCount(2)
      expect(await rowNames(page)).toEqual(['Delta onboarding', 'Fjord licence'])

      // WHEN: the reader reloads the page
      await page.reload()

      // THEN: the picks were stored nowhere — every deal is shown
      await expect(dataRows(page)).toHaveCount(8)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FACET-005: on a grid that loads page by page the facet narrows on the server, so matches beyond the loaded pages are shown from the first one and load more appears only while matches remain',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: forty deals, ten at a time, the four Won deals at 31..34 —
      // none of them on the first page
      await startServerWithSchema(pipelineApp({ facets: ['stage'], loadMore: true }))
      await executeQuery(SEED_FORTY_DEALS)
      await gridReady(page, 10)
      await expect(dataRows(page).filter({ hasText: 'ACC-0031' })).toHaveCount(0)

      // WHEN: the reader picks Won
      const filtered = wonFilterRequest(page)
      await toggleFacet(page, 'Stage', ['Won'])

      // THEN: the request carries the pick as an `in` condition on stage
      await filtered

      // AND: the four Won deals are shown from the start, though none was loaded
      await expect(dataRows(page)).toHaveCount(4)
      expect(await rowNames(page)).toEqual(['ACC-0031', 'ACC-0032', 'ACC-0033', 'ACC-0034'])

      // AND: every match is on screen, so there is nothing more to load
      await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FACET-007: on a grid with numbered pages the facet narrows the whole table, not the page in hand, so matches on later pages are shown from page 1 and the row summary and page count count the matches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: forty deals on a numbered grid of ten per page, the four Won
      // deals at 31..34 — all of them on page 4
      await startServerWithSchema(pipelineApp({ facets: ['stage'], numbered: true }))
      await executeQuery(SEED_FORTY_DEALS)
      await gridReady(page, 10)
      await expect(pager(page)).toContainText(/1–10 of 40(?!\d)/)
      await expect(pager(page)).toContainText(/Page 1 of 4(?!\d)/)
      await expect(dataRows(page).filter({ hasText: 'ACC-0031' })).toHaveCount(0)

      // WHEN: the reader picks Won
      const filtered = wonFilterRequest(page)
      await toggleFacet(page, 'Stage', ['Won'])

      // THEN: the records request carries the pick as an `in` condition on stage
      await filtered

      // AND: page 1 shows the four Won deals, though none was on the page in hand
      await expect(dataRows(page)).toHaveCount(4)
      expect(await rowNames(page)).toEqual(['ACC-0031', 'ACC-0032', 'ACC-0033', 'ACC-0034'])

      // AND: the pager counts the four matches on one page, not the forty stored
      await expect(pager(page)).toContainText(/1–4 of 4(?!\d)/)
      await expect(pager(page)).toContainText(/Page 1 of 1(?!\d)/)
      await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()

      // WHEN: the reader removes the pick
      await toggleFacet(page, 'Stage', ['Won'])

      // THEN: the forty deals and the four pages come back
      await expect(dataRows(page)).toHaveCount(10)
      await expect(pager(page)).toContainText(/1–10 of 40(?!\d)/)
      await expect(pager(page)).toContainText(/Page 1 of 4(?!\d)/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FACET-REGRESSION: a sales lead narrows the pipeline by stage and health from the facets above the grid, across pages, and clears it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(pipelineApp({ facets: ['stage', 'health'] }))
      await executeQuery(SEED_DEALS)
      await gridReady(page, 8)

      await test.step('APP-PAGES-DATATABLE-FACET-002: picking keeps any-of rows, removing every pick restores them', async () => {
        await toggleFacet(page, 'Stage', ['Won'])
        await expect(dataRows(page)).toHaveCount(2)
        await toggleFacet(page, 'Stage', ['Negotiation'])
        await expect(dataRows(page)).toHaveCount(4)
        await toggleFacet(page, 'Stage', ['Qualified'])
        await expect(dataRows(page)).toHaveCount(6)
        await toggleFacet(page, 'Stage', ['Won', 'Negotiation'])
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-FACET-003: two facets and the search box narrow together', async () => {
        // Stage holds Qualified from the previous step; add Won back
        await toggleFacet(page, 'Stage', ['Won'])
        await expect(dataRows(page)).toHaveCount(4)
        await toggleFacet(page, 'Health', ['At risk'])
        await expect(dataRows(page)).toHaveCount(2)
        expect(await rowNames(page)).toEqual(['Ember migration', 'Granite upsell'])
        await page.getByRole('searchbox', { name: 'Search deals' }).fill('granite')
        await expect(dataRows(page)).toHaveCount(1)
        await page.getByRole('searchbox', { name: 'Search deals' }).fill('')
        await expect(dataRows(page)).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-FACET-004: emptying one facet restores its rows, the other holds, a reload forgets both', async () => {
        await toggleFacet(page, 'Stage', ['Qualified', 'Won'])
        await expect(dataRows(page)).toHaveCount(3)
        await page.reload()
        await expect(dataRows(page)).toHaveCount(8)
      })

      await test.step('APP-PAGES-DATATABLE-FACET-005: on a load-more grid the facet narrows on the server', async () => {
        await startServerWithSchema(pipelineApp({ facets: ['stage'], loadMore: true }))
        await executeQuery('DELETE FROM deals')
        await executeQuery(SEED_FORTY_DEALS)
        await gridReady(page, 10)
        const filtered = wonFilterRequest(page)
        await toggleFacet(page, 'Stage', ['Won'])
        await filtered
        await expect(dataRows(page)).toHaveCount(4)
        expect(await rowNames(page)).toEqual(['ACC-0031', 'ACC-0032', 'ACC-0033', 'ACC-0034'])
        await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-FACET-007: on a numbered grid the facet narrows the whole table, its count and its pager', async () => {
        await startServerWithSchema(pipelineApp({ facets: ['stage'], numbered: true }))
        await executeQuery('DELETE FROM deals')
        await executeQuery(SEED_FORTY_DEALS)
        await gridReady(page, 10)
        await expect(pager(page)).toContainText(/Page 1 of 4(?!\d)/)
        const filtered = wonFilterRequest(page)
        await toggleFacet(page, 'Stage', ['Won'])
        await filtered
        await expect(dataRows(page)).toHaveCount(4)
        expect(await rowNames(page)).toEqual(['ACC-0031', 'ACC-0032', 'ACC-0033', 'ACC-0034'])
        await expect(pager(page)).toContainText(/1–4 of 4(?!\d)/)
        await expect(pager(page)).toContainText(/Page 1 of 1(?!\d)/)
        await toggleFacet(page, 'Stage', ['Won'])
        await expect(dataRows(page)).toHaveCount(10)
        await expect(pager(page)).toContainText(/1–10 of 40(?!\d)/)
        await expect(pager(page)).toContainText(/Page 1 of 4(?!\d)/)
      })
    }
  )
})
