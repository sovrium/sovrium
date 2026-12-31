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
 * E2E Tests for the `bytes` display format
 *
 * Source: src/domain/models/app/pages/components/component-types/data/table/columns.ts
 * User Story: US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES
 *
 * The size in these fixtures is 11742 bytes, chosen because the two candidate
 * formats disagree on it visibly: binary `bytes` prints `11 KB`, SI `compact`
 * prints `12K`. A test written against a size where they agree would pass
 * whichever format was wired up.
 */

/** The fixture size, and what each format is required to make of it. */
const FIXTURE_BYTES = 11_742
const BINARY_LABEL = '11 KB'
const SI_LABEL = '12K'

/** The size cell of the grid row carrying `title`. */
const sizeCellOf = (page: Page, title: string): Locator =>
  page.getByRole('row').filter({ hasText: title }).locator('td[data-field="size_bytes"]')

/** One documents grid, rendered on a French page and on an English page. */
const bilingualDocumentsGrid = {
  type: 'table' as const,
  dataSource: { table: 'documents' },
  columns: [{ field: 'title' }, { field: 'size_bytes', label: 'Size', format: 'bytes' as const }],
}

const bilingualDocumentsApp = {
  name: 'test-app',
  tables: [
    {
      name: 'documents',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'size_bytes', type: 'integer' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'documents-fr',
      path: '/documents-fr',
      meta: { lang: 'fr-FR', title: 'Documents', description: 'Documents stockés' },
      components: [bilingualDocumentsGrid],
    },
    {
      name: 'documents-en',
      path: '/documents-en',
      meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
      components: [bilingualDocumentsGrid],
    },
  ],
}

/** 1536 has a decimal in its unit, 11742 is past ten in it, 512 is under a kilobyte. */
const BILINGUAL_DOCUMENT_ROWS = `INSERT INTO documents (title, "size_bytes") VALUES
  ('Contrat de maintenance', 1536),
  ('Export du design system', ${String(FIXTURE_BYTES)}),
  ('Note de version', 512)`

/**
 * The components list stays `unknown[]` here, deliberately: these
 * configurations are the thing under test and must reach the DECODER, so
 * they cannot be typed against the schema that is about to reject them.
 * Every other test in this file is fully typed.
 */
const buildRefusedApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  tables: [
    {
      name: 'documents',
      fields: [{ name: 'size_bytes', type: 'integer' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'documents',
      path: '/documents',
      meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
      components,
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-COLUMN-FORMAT-BYTES: Byte-size display format', () => {
  test(
    'APP-PAGES-COLUMN-FORMAT-BYTES-001: a table column formatted as bytes prints a binary size, not the SI compact form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid over stored documents whose size column declares the
      // byte format.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'documents',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'size_bytes', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'documents',
            path: '/documents',
            meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'documents' },
                columns: [
                  { field: 'title' },
                  { field: 'size_bytes', label: 'Size', format: 'bytes' },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        `INSERT INTO documents (title, "size_bytes") VALUES ('Design system export', ${String(FIXTURE_BYTES)})`,
      ])

      // WHEN: an operator opens the grid
      await page.goto('/documents')

      // THEN: the size cell reads as a binary size with its unit
      const sizeCell = page.locator('[data-field="size_bytes"]').last()
      await expect(sizeCell).toBeVisible()
      await expect(sizeCell).toHaveText(BINARY_LABEL)

      // AND: the number it prints is the real byte count converted, not a literal someone typed
      // beside a download link.
      const printed = (await sizeCell.textContent()) ?? ''
      const kilobytes = Number(/([\d.]+)\s*KB/.exec(printed)?.[1])
      expect(kilobytes).toBeCloseTo(FIXTURE_BYTES / 1024, 0)

      // AND: it is NOT the SI decimal form. `compact` counts in a different unit base — a size
      // printed in the wrong base beside a real file is worse than no figure at all.
      await expect(sizeCell).not.toHaveText(SI_LABEL)
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-BYTES-002: a record-field formatted as bytes prints the same string as the column, for the same number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one page showing one stored size twice — once through a
      // table column, once through a `record-field` inside a list row.
      // These are two different renderers (a client island and the server
      // renderer), which is exactly why they are asserted against each other.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'documents',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'size_bytes', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'documents',
            path: '/documents',
            meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'documents' },
                columns: [{ field: 'size_bytes', format: 'bytes' }],
              },
              {
                type: 'list',
                props: { id: 'documents-list' },
                dataSource: { table: 'documents' },
                children: [
                  {
                    type: 'record-field',
                    format: 'bytes',
                    props: { field: 'size_bytes', 'data-testid': 'row-size' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        `INSERT INTO documents (title, "size_bytes") VALUES ('Design system export', ${String(FIXTURE_BYTES)})`,
      ])

      // WHEN: the page renders both surfaces
      await page.goto('/documents')

      // THEN: the row prints the size, not the raw `11742`.
      const rowSize = page.getByTestId('row-size')
      await expect(rowSize).toHaveText(BINARY_LABEL)

      // AND: the grid cell prints the same string, character for character.
      // One number, one answer, on one page.
      const gridCell = page.locator('[data-field="size_bytes"]').last()
      await expect(gridCell).toBeVisible()
      expect((await rowSize.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-BYTES-003: a format outside the vocabulary is refused at boot, on a column and on a record-field alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a column declaring a format that reads plausibly and does not
      // exist
      // WHEN: the server is asked to start on it
      // THEN: it refuses. A format is a closed vocabulary; the alternative to
      // refusing is a column that silently prints raw bytes where the author
      // asked for a size.
      await expect(
        startServerWithSchema(
          buildRefusedApp([
            {
              type: 'table',
              dataSource: { table: 'documents' },
              columns: [{ field: 'size_bytes', format: 'kilobytes' }],
            },
          ])
        )
      ).rejects.toThrow()

      // AND: the same refusal reaches a `record-field`, which shares the
      // vocabulary rather than carrying a second, looser one of its own.
      await expect(
        startServerWithSchema(
          buildRefusedApp([
            {
              type: 'list',
              dataSource: { table: 'documents' },
              children: [
                { type: 'record-field', format: 'kilobytes', props: { field: 'size_bytes' } },
              ],
            },
          ])
        )
      ).rejects.toThrow()

      // AND: the control — the SAME configuration with a real format boots.
      // Without this, both refusals above would also pass on a config that was
      // rejected for some unrelated reason.
      await startServerWithSchema(
        buildRefusedApp([
          {
            type: 'list',
            dataSource: { table: 'documents' },
            children: [{ type: 'record-field', format: 'bytes', props: { field: 'size_bytes' } }],
          },
        ])
      )
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-BYTES-004: on a French page a bytes column writes its decimal with a comma and its unit as an octet symbol',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same documents grid twice — once on a page declaring
      // French, once on a page declaring English as the control — over three
      // sizes: one with a decimal, one at or above ten in its unit, one under
      // a kilobyte.
      await startServerWithSchema(bilingualDocumentsApp)
      await executeQuery([BILINGUAL_DOCUMENT_ROWS])

      // WHEN: a French reader opens the French page
      await page.goto('/documents-fr')

      // THEN: the decimal separator is the page language's, and the unit is the
      // French octet symbol — `1,5 ko`, never `1.5 KB` on a French page
      await expect(sizeCellOf(page, 'Contrat de maintenance')).toHaveText('1,5 ko')

      // AND: at or above ten in the unit the figure is whole, in the same unit
      await expect(sizeCellOf(page, 'Export du design system')).toHaveText('11 ko')

      // AND: under a kilobyte the unit is the octet itself
      await expect(sizeCellOf(page, 'Note de version')).toHaveText('512 o')

      // AND: the English page prints the English symbols — they are not a translation of the French
      // ones, they are the vocabulary every English assertion holds to
      await page.goto('/documents-en')
      await expect(sizeCellOf(page, 'Contrat de maintenance')).toHaveText('1.5 KB')
      await expect(sizeCellOf(page, 'Export du design system')).toHaveText(BINARY_LABEL)
      await expect(sizeCellOf(page, 'Note de version')).toHaveText('512 B')
    }
  )

  test(
    'APP-PAGES-COLUMN-FORMAT-BYTES-005: on a French page a bytes record-field prints the same French size as the column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a French page showing one stored size twice — through a grid
      // column and through a `record-field` in a list row. The server renderer
      // and the client island each have to reach the page language on their
      // own, which is why they are asserted against each other.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'documents',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'size_bytes', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'documents',
            path: '/documents',
            meta: { lang: 'fr-FR', title: 'Documents', description: 'Documents stockés' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'documents' },
                columns: [{ field: 'title' }, { field: 'size_bytes', format: 'bytes' }],
              },
              {
                type: 'list',
                props: { id: 'documents-list' },
                dataSource: { table: 'documents' },
                children: [
                  {
                    type: 'record-field',
                    format: 'bytes',
                    props: { field: 'size_bytes', 'data-testid': 'row-size' },
                  },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        `INSERT INTO documents (title, "size_bytes") VALUES ('Contrat de maintenance', 1536)`,
      ])

      // WHEN: a French reader opens the page
      await page.goto('/documents')

      // THEN: the row prints the French size
      const rowSize = page.getByTestId('row-size')
      await expect(rowSize).toHaveText('1,5 ko')

      // AND: the grid cell prints the same string, character for character
      const gridCell = sizeCellOf(page, 'Contrat de maintenance')
      await expect(gridCell).toHaveText('1,5 ko')
      expect((await rowSize.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the byte format works end to end.
// Generated from 5 @spec tests — covers: grid cell, record-field parity,
// the page language (French octet symbols and decimal comma), boot-time
// refusal of a format outside the vocabulary.
// ============================================================================

test(
  'APP-PAGES-COLUMN-FORMAT-BYTES-REGRESSION: user can complete full byte-format workflow',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    await test.step('Setup: one page showing one stored size on both surfaces', async () => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'documents',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'size_bytes', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'documents',
            path: '/documents',
            meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'documents' },
                columns: [{ field: 'title' }, { field: 'size_bytes', format: 'bytes' }],
              },
              {
                type: 'list',
                props: { id: 'documents-list' },
                dataSource: { table: 'documents' },
                children: [
                  {
                    type: 'record-field',
                    format: 'bytes',
                    props: { field: 'size_bytes', 'data-testid': 'row-size' },
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        `INSERT INTO documents (title, "size_bytes") VALUES ('Design system export', ${String(FIXTURE_BYTES)})`,
      ])
      await page.goto('/documents')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-BYTES-001: Grid column prints a binary size', async () => {
      const sizeCell = page.locator('[data-field="size_bytes"]').last()
      await expect(sizeCell).toBeVisible()
      await expect(sizeCell).toHaveText(BINARY_LABEL)
      await expect(sizeCell).not.toHaveText(SI_LABEL)
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-BYTES-002: Record-field prints the same string', async () => {
      const rowSize = page.getByTestId('row-size')
      await expect(rowSize).toHaveText(BINARY_LABEL)
      const gridCell = page.locator('[data-field="size_bytes"]').last()
      expect((await rowSize.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    })

    await test.step('Setup: the same documents on a French page and on an English page', async () => {
      await startServerWithSchema(bilingualDocumentsApp)
      await executeQuery([BILINGUAL_DOCUMENT_ROWS])
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-BYTES-004: a French page prints ko with a decimal comma, an English page KB', async () => {
      await page.goto('/documents-fr')
      await expect(sizeCellOf(page, 'Contrat de maintenance')).toHaveText('1,5 ko')
      await expect(sizeCellOf(page, 'Export du design system')).toHaveText('11 ko')
      await expect(sizeCellOf(page, 'Note de version')).toHaveText('512 o')
      await page.goto('/documents-en')
      await expect(sizeCellOf(page, 'Contrat de maintenance')).toHaveText('1.5 KB')
      await expect(sizeCellOf(page, 'Note de version')).toHaveText('512 B')
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-BYTES-005: a French record-field prints the same size as the column', async () => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              name: 'documents',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'size_bytes', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'documents',
              path: '/documents',
              meta: { lang: 'fr-FR', title: 'Documents', description: 'Documents stockés' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'documents' },
                  columns: [{ field: 'title' }, { field: 'size_bytes', format: 'bytes' }],
                },
                {
                  type: 'list',
                  props: { id: 'documents-list' },
                  dataSource: { table: 'documents' },
                  children: [
                    {
                      type: 'record-field',
                      format: 'bytes',
                      props: { field: 'size_bytes', 'data-testid': 'row-size' },
                    },
                  ],
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await executeQuery([
        `INSERT INTO documents (title, "size_bytes") VALUES ('Contrat de maintenance', 1536)`,
      ])
      await page.goto('/documents')
      const rowSize = page.getByTestId('row-size')
      await expect(rowSize).toHaveText('1,5 ko')
      const gridCell = sizeCellOf(page, 'Contrat de maintenance')
      expect((await rowSize.textContent())?.trim()).toBe((await gridCell.textContent())?.trim())
    })

    await test.step('APP-PAGES-COLUMN-FORMAT-BYTES-003: Refuse a format outside the vocabulary', async () => {
      // Restarts the server on purpose — a boot refusal cannot be observed on a
      // server that already booted. Runs LAST so the rendering steps above keep
      // the configuration they were asserted against.
      // The components list stays `unknown[]`: this configuration is the thing
      // under test and must reach the DECODER, so it cannot be typed against
      // the schema that is about to reject it.
      const refusedComponents: readonly unknown[] = [
        {
          type: 'table',
          dataSource: { table: 'documents' },
          columns: [{ field: 'size_bytes', format: 'kilobytes' }],
        },
      ]
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            { name: 'documents', fields: [{ name: 'size_bytes', type: 'integer' as const }] },
          ],
          pages: [
            {
              name: 'documents',
              path: '/documents',
              meta: { lang: 'en-US', title: 'Documents', description: 'Stored documents' },
              components: refusedComponents,
            },
          ],
        })
      ).rejects.toThrow()
    })
  }
)
