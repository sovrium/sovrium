/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the `duration` display format
 *
 * Source: src/domain/models/app/pages/components/component-types/data/table/columns.ts
 * User Story: US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION
 *
 * One elapsed time, one compact figure, whatever surface prints it. The format
 * reads its input in ONE of two units, and which one is decided by where the
 * value comes from, never guessed from its size:
 *
 * - a plain NUMBER is MILLISECONDS — the unit every system timing arrives in
 *   (an automation run's `durationMs`, an integer column an app fills with a
 *   measured `Date.now()` difference);
 * - a value bound to a `duration` FIELD is SECONDS — the unit that field type
 *   stores (`INTERVAL` on PostgreSQL, `INTEGER` seconds on SQLite).
 *
 * The output ladder this file pins, value by value:
 *
 * | input            | printed      | rule                                    |
 * | ---------------- | ------------ | --------------------------------------- |
 * | 180 ms           | `180 ms`     | under one second                        |
 * | 1 400 ms         | `1.4 s`      | under ten seconds: one decimal          |
 * | 2 000 ms         | `2 s`        | a whole value drops its `.0`            |
 * | 42 000 ms        | `42 s`       | ten to 59 seconds: whole seconds        |
 * | 120 000 ms       | `2 min`      | under an hour, no seconds left          |
 * | 138 000 ms       | `2 min 18 s` | under an hour                           |
 * | 3 600 000 ms     | `1 h`        | an hour or more, no minutes left        |
 * | 3 900 000 ms     | `1 h 05 min` | an hour or more: minutes on two digits  |
 *
 * Single-dialect (the PostgreSQL default): rendering is a client-side concern,
 * and the one storage-sensitive input — a `duration` field, a number of seconds
 * — is seeded as numeric text (`'138'`), which every column shape a duration
 * has had reads as 138 seconds.
 */

/** A cell of the grid, addressed by the row's label and the column's field. */
const cell = (page: Page, rowText: string, field: string): Locator =>
  page.getByRole('row').filter({ hasText: rowText }).locator(`td[data-field="${field}"]`)

/** The computed `font-variant-numeric` of an element. */
const numericVariant = (locator: Locator): Promise<string> =>
  locator.evaluate((element) => window.getComputedStyle(element).fontVariantNumeric)

/** A pipeline-steps table: a label and the step's measured time in milliseconds. */
const PIPELINE_TABLE = {
  name: 'pipeline_steps',
  fields: [
    { name: 'step', type: 'single-line-text' as const },
    { name: 'elapsed_ms', type: 'integer' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** A grid over the pipeline steps whose elapsed column declares the duration format. */
const pipelineGrid = {
  type: 'table' as const,
  dataSource: { table: 'pipeline_steps' },
  columns: [
    { field: 'step', label: 'Step' },
    { field: 'elapsed_ms', label: 'Elapsed', format: 'duration' as const },
  ],
}

/**
 * The components list stays `unknown[]` here, deliberately: these
 * configurations are the thing under test and must reach the DECODER, so they
 * cannot be typed against the schema that is about to reject them.
 */
const buildBootApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  tables: [PIPELINE_TABLE],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
      components,
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-DURATION: Elapsed-time display format', () => {
  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-001: a column formatted as duration prints a number of milliseconds as one compact elapsed time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a build pipeline whose steps record how long they took, in
      // milliseconds, in an ordinary integer field — and a grid whose elapsed
      // column declares the duration format.
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [pipelineGrid],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES
           ('Cache restore', 180), ('Lint', 1400), ('Docker image', 138000)`,
      ])

      // WHEN: an operator opens the pipeline page
      await page.goto('/pipeline')

      // THEN: a sub-second step reads in milliseconds
      await expect(cell(page, 'Cache restore', 'elapsed_ms')).toHaveText('180 ms')

      // AND: a step under ten seconds reads in seconds with one decimal — the
      // value is read as MILLISECONDS, so 1400 is 1.4 s and never 23 min 20 s
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1.4 s')

      // AND: a step over a minute reads in minutes and seconds, never as the raw `138000`
      await expect(cell(page, 'Docker image', 'elapsed_ms')).toHaveText('2 min 18 s')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-002: the duration ladder drops a trailing .0, rounds 10 to 59 seconds to whole seconds, and pads the minutes of an hour to two digits',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same pipeline grid, holding one step at each boundary of the
      // ladder — a whole number of seconds, a value between ten and 59
      // seconds, a whole number of minutes, and two values past an hour.
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [pipelineGrid],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES
           ('Typecheck', 2000), ('Unit tests', 42400), ('Integration suite', 120000),
           ('Nightly archive', 3600000), ('End-to-end suite', 3900000)`,
      ])

      // WHEN: an operator opens the pipeline page
      await page.goto('/pipeline')

      // THEN: a whole number of seconds under ten prints without a `.0`
      await expect(cell(page, 'Typecheck', 'elapsed_ms')).toHaveText('2 s')

      // AND: between ten and 59 seconds the figure is whole seconds — a decimal
      // past ten seconds is precision nobody reads
      await expect(cell(page, 'Unit tests', 'elapsed_ms')).toHaveText('42 s')

      // AND: a whole number of minutes prints no `0 s` tail
      await expect(cell(page, 'Integration suite', 'elapsed_ms')).toHaveText('2 min')

      // AND: a whole hour prints no `00 min` tail
      await expect(cell(page, 'Nightly archive', 'elapsed_ms')).toHaveText('1 h')

      // AND: past an hour the minutes sit on two digits, so a column of hours
      // lines up — `1 h 05 min`, never `1 h 5 min`
      await expect(cell(page, 'End-to-end suite', 'elapsed_ms')).toHaveText('1 h 05 min')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-003: a column bound to a duration field reads the stored value as seconds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a support desk logging how long each call lasted in a
      // `duration` FIELD — which stores seconds — and a grid declaring the
      // duration format on that column.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'support_calls',
            fields: [
              { name: 'caller', type: 'single-line-text' },
              { name: 'call_length', type: 'duration' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'calls',
            path: '/calls',
            meta: { lang: 'en-US', title: 'Calls', description: 'Support calls' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'support_calls' },
                columns: [
                  { field: 'caller', label: 'Caller' },
                  { field: 'call_length', label: 'Length', format: 'duration' },
                ],
              },
            ],
          },
        ],
      })
      // A duration field holds seconds; the seed is numeric text so the column
      // reads it as 138 seconds whichever shape it has.
      await executeQuery([
        `INSERT INTO support_calls (caller, call_length) VALUES ('Atelier Morel', '138')`,
      ])

      // WHEN: an agent opens the calls page
      await page.goto('/calls')

      // THEN: the call reads two minutes eighteen seconds. Read as milliseconds
      // it would print `138 ms`; read as minutes it would print `2 h 18 min` —
      // the field type decides the unit, not the magnitude.
      const lengthCell = cell(page, 'Atelier Morel', 'call_length')
      await expect(lengthCell).toHaveText('2 min 18 s')
      await expect(lengthCell).not.toHaveText('138 ms')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-004: a record-field formatted as duration prints the same string as the column, for the same number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one page showing one step's elapsed time twice — once through a
      // grid column, once through a `record-field` in a list row. Two
      // renderers (a client island and the server renderer), which is exactly
      // why they are asserted against each other.
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [
              pipelineGrid,
              {
                type: 'list',
                props: { id: 'pipeline-list' },
                dataSource: { table: 'pipeline_steps' },
                children: [
                  {
                    type: 'record-field',
                    format: 'duration',
                    props: { field: 'elapsed_ms', 'data-testid': 'row-elapsed' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES ('Docker image', 138000)`,
      ])

      // WHEN: the page renders both surfaces
      await page.goto('/pipeline')

      // THEN: the row prints the elapsed time, not `138000`
      const rowElapsed = page.getByTestId('row-elapsed')
      await expect(rowElapsed).toHaveText('2 min 18 s')

      // AND: the grid cell prints the same string, character for character
      const gridCell = cell(page, 'Docker image', 'elapsed_ms')
      await expect(gridCell).toHaveText('2 min 18 s')
      expect((await rowElapsed.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-005: on a French page a duration writes its decimal with a comma',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline grid on a page declaring French, and the same step
      // seeded on a page declaring English as the control
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline-fr',
            path: '/pipeline-fr',
            meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Durées du pipeline' },
            components: [pipelineGrid],
          },
          {
            name: 'pipeline-en',
            path: '/pipeline-en',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [pipelineGrid],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES ('Lint', 1400), ('Docker image', 138000)`,
      ])

      // WHEN: a French reader opens the French page
      await page.goto('/pipeline-fr')

      // THEN: the decimal separator is the page language's — `1,4 s`
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1,4 s')

      // AND: a figure with no decimal reads the same in both languages
      await expect(cell(page, 'Docker image', 'elapsed_ms')).toHaveText('2 min 18 s')

      // AND: the English page keeps the point — the comma follows the page,
      // not the platform or the reader's browser
      await page.goto('/pipeline-en')
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1.4 s')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-006: a duration cell uses tabular figures, like every numeric and date format',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline grid with two steps of different magnitudes
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [pipelineGrid],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES ('Lint', 1400), ('Unit tests', 42000)`,
      ])

      // WHEN: an operator opens the pipeline page
      await page.goto('/pipeline')
      const lintCell = cell(page, 'Lint', 'elapsed_ms')
      await expect(lintCell).toHaveText('1.4 s')

      // THEN: the duration cell's figures are tabular, so a column of timings
      // lines up digit under digit. Read off the COMPUTED style — a class name
      // passes against a stylesheet that never applies.
      expect(await numericVariant(lintCell)).toContain('tabular-nums')

      // AND: the control — the text column beside it keeps the face's own
      // figures, so the assertion above cannot pass on a grid that sets
      // tabular figures on every cell
      expect(await numericVariant(cell(page, 'Lint', 'step'))).not.toContain('tabular-nums')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-007: an empty duration reads as the muted dash and a negative one prints its raw value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one step still running (no elapsed time yet) and one whose clock
      // went backwards — a negative difference a misbehaving runner wrote
      await startServerWithSchema({
        name: 'test-app',
        tables: [PIPELINE_TABLE],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [pipelineGrid],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES
           ('Deploy preview', NULL), ('Clock skew probe', -500), ('Lint', 1400)`,
      ])

      // WHEN: an operator opens the pipeline page
      await page.goto('/pipeline')
      // (the formatted row first, so the grid is known to have rendered)
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1.4 s')

      // THEN: the running step's cell reads as the muted dash every empty cell
      // reads as — never `0 ms`, which would claim a step finished instantly
      await expect(cell(page, 'Deploy preview', 'elapsed_ms')).toHaveText('—')

      // AND: a negative value prints as stored rather than as an invented
      // elapsed time — the reader sees the bad data instead of a plausible lie
      await expect(cell(page, 'Clock skew probe', 'elapsed_ms')).toHaveText('-500')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-DURATION-008: duration is accepted at boot on a column and a record-field, and a misspelling of it is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a column and a record-field both declaring `duration`
      // WHEN: the server is asked to start on it
      // THEN: it boots — `duration` is part of the one vocabulary both share
      await startServerWithSchema(
        buildBootApp([
          {
            type: 'table',
            dataSource: { table: 'pipeline_steps' },
            columns: [{ field: 'elapsed_ms', format: 'duration' }],
          },
          {
            type: 'list',
            dataSource: { table: 'pipeline_steps' },
            children: [
              { type: 'record-field', format: 'duration', props: { field: 'elapsed_ms' } },
            ],
          },
        ])
      )

      // AND: a plausible misspelling is refused on a column…
      await expect(
        startServerWithSchema(
          buildBootApp([
            {
              type: 'table',
              dataSource: { table: 'pipeline_steps' },
              columns: [{ field: 'elapsed_ms', format: 'elapsed' }],
            },
          ])
        )
      ).rejects.toThrow()

      // AND: …and on a record-field, which shares the closed vocabulary rather
      // than carrying a looser one of its own
      await expect(
        startServerWithSchema(
          buildBootApp([
            {
              type: 'list',
              dataSource: { table: 'pipeline_steps' },
              children: [
                { type: 'record-field', format: 'durations', props: { field: 'elapsed_ms' } },
              ],
            },
          ])
        )
      ).rejects.toThrow()
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the duration format works end to end.
// Generated from 8 @spec tests — covers: milliseconds on a number, the
// rounding ladder, seconds on a duration field, record-field parity, the
// French decimal comma, tabular figures, empty and negative values, and the
// boot-time vocabulary.
// ============================================================================

test(
  'APP-PAGES-COLUMN-FORMAT-DURATION-REGRESSION: user can complete full duration-format workflow',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    await test.step('Setup: pipeline timings and support calls on English and French pages', async () => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          PIPELINE_TABLE,
          {
            name: 'support_calls',
            fields: [
              { name: 'caller', type: 'single-line-text' },
              { name: 'call_length', type: 'duration' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'pipeline',
            path: '/pipeline',
            meta: { lang: 'en-US', title: 'Pipeline', description: 'Build pipeline timings' },
            components: [
              pipelineGrid,
              {
                type: 'list',
                props: { id: 'pipeline-list' },
                dataSource: {
                  table: 'pipeline_steps',
                  filter: [{ field: 'step', operator: 'eq', value: 'Docker image' }],
                },
                children: [
                  {
                    type: 'record-field',
                    format: 'duration',
                    props: { field: 'elapsed_ms', 'data-testid': 'row-elapsed' },
                  },
                ],
              },
            ],
          },
          {
            name: 'pipeline-fr',
            path: '/pipeline-fr',
            meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Durées du pipeline' },
            components: [pipelineGrid],
          },
          {
            name: 'calls',
            path: '/calls',
            meta: { lang: 'en-US', title: 'Calls', description: 'Support calls' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'support_calls' },
                columns: [
                  { field: 'caller', label: 'Caller' },
                  { field: 'call_length', label: 'Length', format: 'duration' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO pipeline_steps (step, elapsed_ms) VALUES
           ('Cache restore', 180), ('Lint', 1400), ('Docker image', 138000),
           ('Typecheck', 2000), ('Unit tests', 42400), ('Integration suite', 120000),
           ('Nightly archive', 3600000), ('End-to-end suite', 3900000),
           ('Deploy preview', NULL), ('Clock skew probe', -500)`,
        `INSERT INTO support_calls (caller, call_length) VALUES ('Atelier Morel', '138')`,
      ])
      await page.goto('/pipeline')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-001: a number of milliseconds prints as one compact elapsed time', async () => {
      await expect(cell(page, 'Cache restore', 'elapsed_ms')).toHaveText('180 ms')
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1.4 s')
      await expect(cell(page, 'Docker image', 'elapsed_ms')).toHaveText('2 min 18 s')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-002: the ladder drops .0, rounds to whole seconds and pads minutes', async () => {
      await expect(cell(page, 'Typecheck', 'elapsed_ms')).toHaveText('2 s')
      await expect(cell(page, 'Unit tests', 'elapsed_ms')).toHaveText('42 s')
      await expect(cell(page, 'Integration suite', 'elapsed_ms')).toHaveText('2 min')
      await expect(cell(page, 'Nightly archive', 'elapsed_ms')).toHaveText('1 h')
      await expect(cell(page, 'End-to-end suite', 'elapsed_ms')).toHaveText('1 h 05 min')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-004: a record-field prints the same string as the column', async () => {
      const rowElapsed = page.getByTestId('row-elapsed')
      await expect(rowElapsed).toHaveText('2 min 18 s')
      const gridCell = cell(page, 'Docker image', 'elapsed_ms')
      expect((await rowElapsed.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-006: a duration cell uses tabular figures', async () => {
      expect(await numericVariant(cell(page, 'Lint', 'elapsed_ms'))).toContain('tabular-nums')
      expect(await numericVariant(cell(page, 'Lint', 'step'))).not.toContain('tabular-nums')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-007: an empty duration reads as the muted dash, a negative one its raw value', async () => {
      await expect(cell(page, 'Deploy preview', 'elapsed_ms')).toHaveText('—')
      await expect(cell(page, 'Clock skew probe', 'elapsed_ms')).toHaveText('-500')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-003: a duration field is read as seconds', async () => {
      await page.goto('/calls')
      await expect(cell(page, 'Atelier Morel', 'call_length')).toHaveText('2 min 18 s')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-005: a French page writes the decimal with a comma', async () => {
      await page.goto('/pipeline-fr')
      await expect(cell(page, 'Lint', 'elapsed_ms')).toHaveText('1,4 s')
      await expect(cell(page, 'Docker image', 'elapsed_ms')).toHaveText('2 min 18 s')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-DURATION-008: duration boots and a misspelling is refused', async () => {
      // Restarts the server on purpose — a boot refusal cannot be observed on a
      // server that already booted. Runs LAST so the rendering steps above keep
      // the configuration they were asserted against.
      await expect(
        startServerWithSchema(
          buildBootApp([
            {
              type: 'table',
              dataSource: { table: 'pipeline_steps' },
              columns: [{ field: 'elapsed_ms', format: 'elapsed' }],
            },
          ]),
          { freshDatabase: true }
        )
      ).rejects.toThrow()
      await startServerWithSchema(
        buildBootApp([
          {
            type: 'table',
            dataSource: { table: 'pipeline_steps' },
            columns: [{ field: 'elapsed_ms', format: 'duration' }],
          },
          {
            type: 'list',
            dataSource: { table: 'pipeline_steps' },
            children: [
              { type: 'record-field', format: 'duration', props: { field: 'elapsed_ms' } },
            ],
          },
        ]),
        { freshDatabase: true }
      )
    })
  }
)
