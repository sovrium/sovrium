/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a chart that follows the field it plots
 *
 * Source: src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts
 *
 * A sales pipeline grouped by its `stage` select field is the worked case. The
 * field declares its stages in funnel order, each with a colour, and the
 * amounts are whole euros. A chart of that pipeline should read like the
 * pipeline: stages in funnel order, each in its own colour, a donut legend
 * naming every stage, and a value axis in euros.
 */

/** The funnel, in the order the field declares it, with each stage's colour. */
const STAGES = [
  { value: 'Prospect', color: '#94A3B8', rgb: 'rgb(148, 163, 184)' },
  { value: 'Qualified', color: '#3B82F6', rgb: 'rgb(59, 130, 246)' },
  { value: 'Proposal', color: '#A855F7', rgb: 'rgb(168, 85, 247)' },
  { value: 'Won', color: '#10B981', rgb: 'rgb(16, 185, 129)' },
  { value: 'Lost', color: '#EF4444', rgb: 'rgb(239, 68, 68)' },
] as const

const FUNNEL_ORDER: readonly string[] = STAGES.map((s) => s.value)

/** The five stages sorted by their names, as `order: label` draws them. */
const ALPHABETICAL_ORDER = ['Lost', 'Proposal', 'Prospect', 'Qualified', 'Won']

/**
 * Seven deals, inserted neither in funnel order nor alphabetically, so a chart
 * that follows first appearance or the names reads differently from one that
 * follows the field. Totals per stage: Prospect 20,500 · Qualified 18,000 ·
 * Proposal 48,500 · Won 47,000 · Lost 9,000.
 */
const PIPELINE_DEALS = [
  "INSERT INTO deals (name, stage, value) VALUES ('Maison Verdier website', 'Won', 32000)",
  "INSERT INTO deals (name, stage, value) VALUES ('Studio Kaolin rebrand', 'Lost', 9000)",
  "INSERT INTO deals (name, stage, value) VALUES ('Groupe Horizon ERP rollout', 'Proposal', 48500)",
  "INSERT INTO deals (name, stage, value) VALUES ('Atelier Nord renewal', 'Prospect', 12000)",
  "INSERT INTO deals (name, stage, value) VALUES ('Clinique du Hérisson Poli portal', 'Qualified', 18000)",
  "INSERT INTO deals (name, stage, value) VALUES ('Transports Ravel fleet app', 'Won', 15000)",
  "INSERT INTO deals (name, stage, value) VALUES ('Brasserie Lumière till', 'Prospect', 8500)",
]

/** Sum of each stage's deals, grouped by the stage, as the pipeline dashboard draws it. */
const stageAggregate = { function: 'sum', field: 'value', groupBy: 'stage' } as const

const PIPELINE_APP = {
  name: 'pipeline-dashboard',
  tables: [
    {
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: STAGES.map(({ value, color }) => ({ value, color })),
        },
        { name: 'value', type: 'currency', currency: 'EUR', precision: 0 },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline-by-stage',
      path: '/pipeline/by-stage',
      meta: { lang: 'en-US', title: 'Pipeline by stage', description: 'Deal value per stage' },
      components: [
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: stageAggregate,
          yAxis: { field: 'value', format: 'currency' },
        },
      ],
    },
    {
      id: '2',
      name: 'pipeline-ranked',
      path: '/pipeline/ranked',
      meta: { lang: 'en-US', title: 'Pipeline ranked', description: 'Stages by value' },
      components: [
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: { ...stageAggregate, order: 'value-desc' },
          props: { 'aria-label': 'Stages by value' },
        },
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: { ...stageAggregate, order: 'label' },
          props: { 'aria-label': 'Stages by name' },
        },
      ],
    },
    {
      id: '3',
      name: 'pipeline-share',
      path: '/pipeline/share',
      meta: { lang: 'en-US', title: 'Pipeline share', description: 'Share of value per stage' },
      components: [
        {
          type: 'chart',
          chartType: 'donut',
          dataSource: { table: 'deals' },
          chartAggregate: stageAggregate,
          legend: { position: 'bottom', visible: true },
        },
      ],
    },
  ],
} as const

/** The bar keys of one chart, read left to right as a reader sees them. */
const barKeysLeftToRight = async (chart: Locator): Promise<readonly string[]> => {
  const bars = chart.locator('rect[data-bar-key]')
  const placed = await bars.evaluateAll((rects) =>
    rects.map((rect) => ({
      key: rect.getAttribute('data-bar-key') ?? '',
      x: rect.getBoundingClientRect().x,
    }))
  )
  return placed.toSorted((a, b) => a.x - b.x).map((bar) => bar.key)
}

/** The value-axis tick labels of a chart: every SVG text that reads as an amount. */
const valueAxisTicks = async (chart: Locator): Promise<readonly string[]> => {
  const texts = await chart.locator('svg text').allTextContents()
  return texts.map((t) => t.trim()).filter((t) => /\d/.test(t) && !FUNNEL_ORDER.includes(t))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS: field options', () => {
  test(
    'APP-PAGES-CHART-039: a chart grouped by a select field draws its categories in the declared option order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a pipeline whose stage field declares Prospect, Qualified,
      // Proposal, Won, Lost, and deals inserted in neither that order nor
      // alphabetically; the chart declares no order at all
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the pipeline chart
      await page.goto('/pipeline/by-stage')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(5)

      // THEN: the bars run left to right in the funnel order the field declares
      await expect.poll(() => barKeysLeftToRight(chart)).toEqual(FUNNEL_ORDER)

      // AND: the category labels under the axis follow the same order
      const labels = await chart.locator('svg text').allTextContents()
      expect(labels.map((l) => l.trim()).filter((l) => FUNNEL_ORDER.includes(l))).toEqual(
        FUNNEL_ORDER
      )
    }
  )

  test(
    'APP-PAGES-CHART-040: order value-desc ranks the categories by their value, and order label by their names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same pipeline drawn twice, once ranked by value and once by name
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the ranked view
      await page.goto('/pipeline/ranked')
      const byValue = page.locator('[data-component="chart"]').filter({
        has: page.getByRole('img', { name: 'Stages by value' }),
      })
      const byName = page.locator('[data-component="chart"]').filter({
        has: page.getByRole('img', { name: 'Stages by name' }),
      })
      await expect(byValue.locator('rect[data-bar-key]')).toHaveCount(5)
      await expect(byName.locator('rect[data-bar-key]')).toHaveCount(5)

      // THEN: value-desc puts the largest stage first — Proposal 48,500, Won
      // 47,000, Prospect 20,500, Qualified 18,000, Lost 9,000
      await expect
        .poll(() => barKeysLeftToRight(byValue))
        .toEqual(['Proposal', 'Won', 'Prospect', 'Qualified', 'Lost'])

      // AND: label sorts the stage names, overriding the field's own order —
      // the control that the order key is read at all
      await expect.poll(() => barKeysLeftToRight(byName)).toEqual(ALPHABETICAL_ORDER)
    }
  )

  test(
    'APP-PAGES-CHART-041: validate refuses a category order it does not know and names the four it accepts',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a pipeline chart asking for an order that does not exist
      const configPath = await createTempConfigFile(
        JSON.stringify({
          ...PIPELINE_APP,
          pages: [
            {
              id: '1',
              name: 'pipeline-by-stage',
              path: '/pipeline/by-stage',
              components: [
                {
                  type: 'chart',
                  chartType: 'bar',
                  dataSource: { table: 'deals' },
                  chartAggregate: { ...stageAggregate, order: 'by-size' },
                },
              ],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the author validates the config
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, and the message names the key and the orders it accepts
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('Validation failed')
        expect(result.stderr).toContain('order')
        for (const accepted of ['option', 'label', 'value-asc', 'value-desc']) {
          expect(result.stderr).toContain(accepted)
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // DEC-254: a currency tick is written in compact amounts.
  test(
    'APP-PAGES-CHART-042: a currency value axis prints the field currency in compact amounts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a pipeline chart whose value axis is a whole-euro currency field
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the pipeline chart
      await page.goto('/pipeline/by-stage')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(5)

      // THEN: every value tick reads in euros, in compact amounts — `€10K`,
      // never `$10000` and never `€10,000`
      const ticks = await valueAxisTicks(chart)
      expect(ticks.length).toBeGreaterThanOrEqual(3)
      expect(ticks).toContain('€10K')
      for (const tick of ticks) {
        expect(tick, `tick "${tick}" is not a compact euro amount`).toMatch(/^€\d+(\.\d)?K?$/)
      }
    }
  )

  test(
    'APP-PAGES-CHART-043: each bar of a select-grouped chart takes the colour its option declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a pipeline whose stages each declare a colour
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the pipeline chart
      await page.goto('/pipeline/by-stage')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(5)

      // THEN: every bar is painted in its stage colour — Won green, Lost red —
      // rather than all five in the chart palette's first slot
      for (const stage of STAGES) {
        await expect(
          chart.locator(`rect[data-bar-key="${stage.value}"]`),
          `the ${stage.value} bar is not painted ${stage.color}`
        ).toHaveCSS('fill', stage.rgb)
      }
    }
  )

  test(
    'APP-PAGES-CHART-044: each donut slice of a select-grouped chart takes the colour its option declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the pipeline drawn as a donut of value per stage
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the share view
      await page.goto('/pipeline/share')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart.locator('path[data-arc-key]')).toHaveCount(5)

      // THEN: every slice is painted in its stage colour, not in the palette
      // slot its position would give it
      for (const stage of STAGES) {
        await expect(
          chart.locator(`path[data-arc-key="${stage.value}"]`),
          `the ${stage.value} slice is not painted ${stage.color}`
        ).toHaveCSS('fill', stage.rgb)
      }
    }
  )

  test(
    'APP-PAGES-CHART-045: a donut legend lists one entry per slice with the slice label and colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the pipeline donut, with a legend declared below it
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      // WHEN: the sales lead opens the share view
      await page.goto('/pipeline/share')
      const chart = page.locator('[data-component="chart"]')
      await expect(chart.locator('path[data-arc-key]')).toHaveCount(5)

      // THEN: the legend names every stage, in funnel order — one entry per
      // slice, not one per series
      const entries = chart.locator('[data-chart-legend] li')
      await expect(entries).toHaveText(FUNNEL_ORDER)

      // AND: each entry swatch carries its slice colour, so the legend can be
      // read against the donut
      for (const [index, stage] of STAGES.entries()) {
        await expect(
          entries.nth(index).locator('[data-legend-swatch]'),
          `the ${stage.value} legend swatch is not ${stage.color}`
        ).toHaveCSS('background-color', stage.rgb)
      }
    }
  )

  test(
    'APP-PAGES-CHART-OPTIONS-REGRESSION: a sales lead reads the pipeline chart in funnel order, stage colours and euros',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp }) => {
      await startServerWithSchema(PIPELINE_APP)
      await executeQuery(PIPELINE_DEALS)

      await test.step('APP-PAGES-CHART-039: a chart grouped by a select field draws its categories in the declared option order', async () => {
        await page.goto('/pipeline/by-stage')
        const chart = page.locator('[data-component="chart"]')
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(5)
        await expect.poll(() => barKeysLeftToRight(chart)).toEqual(FUNNEL_ORDER)
      })

      await test.step('APP-PAGES-CHART-043: each bar of a select-grouped chart takes the colour its option declares', async () => {
        const chart = page.locator('[data-component="chart"]')
        for (const stage of STAGES) {
          await expect(chart.locator(`rect[data-bar-key="${stage.value}"]`)).toHaveCSS(
            'fill',
            stage.rgb
          )
        }
      })

      await test.step('APP-PAGES-CHART-040: order value-desc ranks the categories by their value, and order label by their names', async () => {
        await page.goto('/pipeline/ranked')
        const byValue = page.locator('[data-component="chart"]').filter({
          has: page.getByRole('img', { name: 'Stages by value' }),
        })
        const byName = page.locator('[data-component="chart"]').filter({
          has: page.getByRole('img', { name: 'Stages by name' }),
        })
        await expect(byValue.locator('rect[data-bar-key]')).toHaveCount(5)
        await expect
          .poll(() => barKeysLeftToRight(byValue))
          .toEqual(['Proposal', 'Won', 'Prospect', 'Qualified', 'Lost'])
        await expect.poll(() => barKeysLeftToRight(byName)).toEqual(ALPHABETICAL_ORDER)
      })

      await test.step('APP-PAGES-CHART-044: each donut slice of a select-grouped chart takes the colour its option declares', async () => {
        await page.goto('/pipeline/share')
        const chart = page.locator('[data-component="chart"]')
        await expect(chart.locator('path[data-arc-key]')).toHaveCount(5)
        for (const stage of STAGES) {
          await expect(chart.locator(`path[data-arc-key="${stage.value}"]`)).toHaveCSS(
            'fill',
            stage.rgb
          )
        }
      })

      await test.step('APP-PAGES-CHART-045: a donut legend lists one entry per slice with the slice label and colour', async () => {
        const entries = page.locator('[data-component="chart"] [data-chart-legend] li')
        await expect(entries).toHaveText(FUNNEL_ORDER)
        for (const [index, stage] of STAGES.entries()) {
          await expect(entries.nth(index).locator('[data-legend-swatch]')).toHaveCSS(
            'background-color',
            stage.rgb
          )
        }
      })

      await test.step('APP-PAGES-CHART-041: validate refuses a category order it does not know and names the four it accepts', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            ...PIPELINE_APP,
            pages: [
              {
                id: '1',
                name: 'pipeline-by-stage',
                path: '/pipeline/by-stage',
                components: [
                  {
                    type: 'chart',
                    chartType: 'bar',
                    dataSource: { table: 'deals' },
                    chartAggregate: { ...stageAggregate, order: 'by-size' },
                  },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          for (const accepted of ['option', 'label', 'value-asc', 'value-desc']) {
            expect(result.stderr).toContain(accepted)
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      {
        await test.step('APP-PAGES-CHART-OPTIONS-REGRESSION-2: a sales lead reads the workload chart by owner and by company name', async () => {
          await startServerWithSchema(OWNED_DEALS_APP, { freshDatabase: true })
          await seedOwnedDeals(signUp, executeQuery)
          await page.goto('/workload')
        })

        await test.step('APP-PAGES-CHART-046: bars named by owner', async () => {
          const chart = chartNamed(page, 'Value per owner')
          await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)
          const labels = await chart.locator('svg text').allTextContents()
          expect(labels.map((t) => t.trim())).toEqual(
            expect.arrayContaining(['Camille Roux', 'Jonas Weber'])
          )
        })

        await test.step('APP-PAGES-CHART-047: bars named by company', async () => {
          const chart = chartNamed(page, 'Value per company')
          await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)
          const labels = await chart.locator('svg text').allTextContents()
          expect(labels.map((t) => t.trim())).toEqual(
            expect.arrayContaining(['Harbor Studio', 'Northwind Traders'])
          )
        })
      }

      {
        await test.step('APP-PAGES-CHART-OPTIONS-REGRESSION-3: a sales lead reads the pipeline value axis in compact euros', async () => {
          await startServerWithSchema(PIPELINE_APP, { freshDatabase: true })
          await executeQuery(PIPELINE_DEALS)
          await page.goto('/pipeline/by-stage')
        })

        await test.step('APP-PAGES-CHART-042: a currency value axis prints the field currency in compact amounts', async () => {
          const chart = page.locator('[data-component="chart"]')
          await expect(chart.locator('rect[data-bar-key]')).toHaveCount(5)
          const ticks = await valueAxisTicks(chart)
          expect(ticks).toContain('€10K')
          for (const tick of ticks) expect(tick).toMatch(/^€\d+(\.\d)?K?$/)
        })
      }

      // An NPS dashboard: the categories of a number field count up.
      {
        await test.step('APP-PAGES-CHART-077: a chart grouped by an integer field draws its categories counting up, while a text field holding numerals keeps the text order', async () => {
          await startServerWithSchema(NPS_APP, { freshDatabase: true })
          await executeQuery([
            ...NPS_ANSWERS,
            "INSERT INTO answers (respondent, score, score_text) VALUES ('Hugo', 7, '7')",
          ])
          await page.goto('/nps')
          const byScore = chartNamedExactly(page, 'Answers by score')
          const byText = chartNamedExactly(page, 'Answers by score as text')
          await expect(byScore.locator('rect[data-bar-key]')).toHaveCount(5)
          await expect.poll(() => barKeysLeftToRight(byScore)).toEqual(['2', '7', '8', '9', '10'])
          await expect
            .poll(() =>
              barKeysLeftToRight(chartNamedExactly(page, 'Answers by score, default order'))
            )
            .toEqual(['2', '7', '8', '9', '10'])
          await expect.poll(() => barKeysLeftToRight(byText)).toEqual(['10', '2', '7', '8', '9'])
        })

        await test.step('APP-PAGES-CHART-078: a chart grouped by a decimal or a rating field draws its categories counting up, and an answer with no value adds no category', async () => {
          await page.goto('/waits')
          const byWait = chartNamedExactly(page, 'Answers by wait')
          await expect(byWait.locator('rect[data-bar-key]')).toHaveCount(4)
          expect((await barKeysLeftToRight(byWait)).map(Number)).toEqual([2.25, 8, 9.75, 12.5])
          await expect
            .poll(async () =>
              (await barKeysLeftToRight(chartNamedExactly(page, 'Answers by stars'))).map(Number)
            )
            .toEqual([2, 8, 9, 10])
        })
      }
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A chart grouped by a user or a relationship names its categories
// (APP-PAGES-CHART-046, 047)
//
// Grouped by a `user` column or by a relationship with a `displayField`, a chart labels each bar
// with the name the records API carries in `_display` (DEC-175), as the grid's group headers do,
// never with an account id or a key.
// ─────────────────────────────────────────────────────────────────────────────

const OWNED_DEALS_APP = {
  name: 'owned-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'companies',
      permissions: { read: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      name: 'deals',
      permissions: { read: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'owner', type: 'user' },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { name: 'value', type: 'number' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'workload',
      path: '/workload',
      meta: { lang: 'en-US', title: 'Workload', description: 'Deal value per owner' },
      components: [
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: { function: 'sum', field: 'value', groupBy: 'owner' },
          props: { 'aria-label': 'Value per owner' },
        },
        {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
          chartAggregate: { function: 'sum', field: 'value', groupBy: 'company' },
          props: { 'aria-label': 'Value per company' },
        },
      ],
    },
  ],
} as const

/** The chart named `name`, located through its accessible image. */
const chartNamed = (page: Page, name: string) =>
  page.locator('[data-component="chart"]').filter({ has: page.getByRole('img', { name }) })

/** Camille and Jonas, each owning deals at Harbor Studio and Northwind Traders. */
const seedOwnedDeals = async (
  signUp: (data: { email: string; password: string; name: string }) => Promise<{
    user: { id: string }
  }>,
  executeQuery: (sql: string | string[]) => Promise<unknown>
) => {
  const camille = await signUp({
    email: 'camille.roux@harbor.example',
    password: 'Harbor-Demo-Password-2026',
    name: 'Camille Roux',
  })
  const jonas = await signUp({
    email: 'jonas.weber@harbor.example',
    password: 'Harbor-Demo-Password-2026',
    name: 'Jonas Weber',
  })
  await executeQuery([
    "INSERT INTO companies (name) VALUES ('Harbor Studio'), ('Northwind Traders')",
    `INSERT INTO deals (name, owner, company, value) VALUES ('Harbor renewal', '${camille.user.id}', 1, 32000)`,
    `INSERT INTO deals (name, owner, company, value) VALUES ('Northwind rollout', '${jonas.user.id}', 2, 18000)`,
  ])
  return { camilleId: camille.user.id, jonasId: jonas.user.id }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS: labelled categories', () => {
  test(
    'APP-PAGES-CHART-046: a chart grouped by a user field names each bar by the account, not by its id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp }) => {
      // GIVEN: deals owned by Camille and by Jonas, charted by owner
      await startServerWithSchema(OWNED_DEALS_APP)
      const { camilleId, jonasId } = await seedOwnedDeals(signUp, executeQuery)

      // WHEN: a reader opens the workload page
      await page.goto('/workload')
      const chart = chartNamed(page, 'Value per owner')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)

      // THEN: the categories read as the two account names
      const labels = (await chart.locator('svg text').allTextContents()).map((t) => t.trim())
      expect(labels).toEqual(expect.arrayContaining(['Camille Roux', 'Jonas Weber']))

      // AND: no account id reaches the chart
      await expect(chart).not.toContainText(camilleId)
      await expect(chart).not.toContainText(jonasId)
    }
  )

  test(
    'APP-PAGES-CHART-047: a chart grouped by a relationship with a display field names each bar by the related row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp }) => {
      // GIVEN: the same deals, charted by their company (`displayField: name`)
      await startServerWithSchema(OWNED_DEALS_APP)
      await seedOwnedDeals(signUp, executeQuery)

      // WHEN: a reader opens the workload page
      await page.goto('/workload')
      const chart = chartNamed(page, 'Value per company')
      await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)

      // THEN: the categories read as the two company names, not 1 and 2
      const labels = (await chart.locator('svg text').allTextContents()).map((t) => t.trim())
      expect(labels).toEqual(expect.arrayContaining(['Harbor Studio', 'Northwind Traders']))
    }
  )
})

// ───────────────────────────────────────────────────────────────────────────
// A number axis counts up (APP-PAGES-CHART-077, -078)
//
// A number field's names are numbers, and a reader of a 0–10 scale reads them counting up: under
// `order: label`, the default for a field without options, they are compared as numbers. A text
// field holding numerals is still text, and keeps the text order: the field's type decides, not the
// look of its values.
// ───────────────────────────────────────────────────────────────────────────

/** An NPS chart page: one chart per grouping, each named for its accessible image. */
const npsChart = (groupBy: string, name: string, order?: 'label') => ({
  type: 'chart' as const,
  chartType: 'bar' as const,
  dataSource: { table: 'answers' },
  chartAggregate: { function: 'count' as const, groupBy, ...(order && { order }) },
  props: { 'aria-label': name },
})

/** The chart whose accessible image is named exactly `name` — the NPS names share a prefix. */
const chartNamedExactly = (page: Page, name: string) =>
  page
    .locator('[data-component="chart"]')
    .filter({ has: page.getByRole('img', { name, exact: true }) })

const NPS_APP = {
  name: 'nps-dashboard',
  tables: [
    {
      name: 'answers',
      permissions: { read: 'all' },
      fields: [
        { name: 'respondent', type: 'single-line-text' },
        { name: 'score', type: 'integer', min: 0, max: 10 },
        // The same score written as text, as an import from a survey tool lands it.
        { name: 'score_text', type: 'single-line-text' },
        { name: 'wait_hours', type: 'decimal' },
        { name: 'stars', type: 'rating', max: 10 },
      ],
    },
  ],
  pages: [
    {
      name: 'nps',
      path: '/nps',
      meta: { lang: 'en-US', title: 'NPS', description: 'Answers by score' },
      components: [
        npsChart('score', 'Answers by score', 'label'),
        npsChart('score', 'Answers by score, default order'),
        npsChart('score_text', 'Answers by score as text', 'label'),
      ],
    },
    {
      name: 'waits',
      path: '/waits',
      meta: { lang: 'en-US', title: 'Waits', description: 'Answers by wait and stars' },
      components: [
        npsChart('wait_hours', 'Answers by wait', 'label'),
        npsChart('stars', 'Answers by stars', 'label'),
      ],
    },
  ],
} as const

/**
 * Seven answers, scored 10, 10, 10, 2, 8, 9, 9 — inserted so that neither the
 * insertion order nor the text order is the counting order.
 */
const NPS_ANSWERS = [
  `INSERT INTO answers (respondent, score, score_text, wait_hours, stars) VALUES
     ('Agnès', 10, '10', 12.5, 10),
     ('Bruno', 10, '10', 12.5, 10),
     ('Chloé', 10, '10', 12.5, 10),
     ('Driss', 2, '2', 2.25, 2),
     ('Elsa', 8, '8', 8, 8),
     ('Farid', 9, '9', 9.75, 9),
     ('Gaëlle', 9, '9', 9.75, 9)`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS: a number axis counts up', () => {
  test(
    'APP-PAGES-CHART-077: a chart grouped by an integer field draws its categories counting up, while a text field holding numerals keeps the text order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: seven NPS answers scored 10, 10, 10, 2, 8, 9, 9, charted by
      // their integer score twice (`order: label`, and no order at all) and by
      // the same score stored as text
      await startServerWithSchema(NPS_APP)
      await executeQuery(NPS_ANSWERS)

      // WHEN: the NPS dashboard is read
      await page.goto('/nps')
      const byScore = chartNamedExactly(page, 'Answers by score')
      const byDefault = chartNamedExactly(page, 'Answers by score, default order')
      const byText = chartNamedExactly(page, 'Answers by score as text')
      for (const chart of [byScore, byDefault, byText]) {
        await expect(chart.locator('rect[data-bar-key]')).toHaveCount(4)
      }

      // THEN: the integer score reads 2, 8, 9, 10 under `order: label`.
      await expect.poll(() => barKeysLeftToRight(byScore)).toEqual(['2', '8', '9', '10'])

      // AND: the same with no order declared, `label` being the default for a
      // field without options
      await expect.poll(() => barKeysLeftToRight(byDefault)).toEqual(['2', '8', '9', '10'])

      // AND (control): a text field keeps the text order, numerals or not —
      // the field's type decides, not the look of its values
      await expect.poll(() => barKeysLeftToRight(byText)).toEqual(['10', '2', '8', '9'])
    }
  )

  test(
    'APP-PAGES-CHART-078: a chart grouped by a decimal or a rating field draws its categories counting up, and an answer with no value adds no category',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the seven answers, with their waits in hours (12.5, 2.25, 8,
      // 9.75) and their stars out of ten, plus one answer that left both empty
      await startServerWithSchema(NPS_APP)
      await executeQuery([
        ...NPS_ANSWERS,
        "INSERT INTO answers (respondent, score, score_text) VALUES ('Hugo', 7, '7')",
      ])

      // WHEN: the waits page is read
      await page.goto('/waits')
      const byWait = chartNamedExactly(page, 'Answers by wait')
      const byStars = chartNamedExactly(page, 'Answers by stars')
      await expect(byWait.locator('rect[data-bar-key]')).toHaveCount(4)
      await expect(byStars.locator('rect[data-bar-key]')).toHaveCount(4)

      // THEN: each axis counts up by the numbers the keys hold. A decimal key
      // is compared by its value, whatever digits the database writes it with.
      const waits = (await barKeysLeftToRight(byWait)).map(Number)
      expect(waits).toEqual([2.25, 8, 9.75, 12.5])
      await expect
        .poll(async () => (await barKeysLeftToRight(byStars)).map(Number))
        .toEqual([2, 8, 9, 10])
    }
  )
})
