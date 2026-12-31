/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  SAM,
  dataGrid,
  listRecords,
  recordBy,
  recordRows,
  scaffoldNotes,
  scaffoldTemplate,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: import, export and backup (area OPS)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-014)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, OPS-01 to OPS-07
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-104 — OPS-01 */
async function expectSpreadsheetImportedAsTable(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // A spreadsheet of stockists, exported from another tool, becomes a table of the app
    await writeFile(
      join(scaffold.dir, 'stockists.csv'),
      'name,city,monthly_kilos\nThe Tea Room,York,12\nLeaf and Cup,Bath,8\n'
    )
    const imported = await captureCliCommand(
      'import',
      ['stockists.csv', '--config', scaffold.configPath, '--write'],
      { cwd: scaffold.dir, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    const validated = await captureCliCommand('validate', [scaffold.configPath], {
      timeout: 60_000,
    })
    expect(validated.exitCode, validated.stderr).toBe(0)
    expect(`${imported.stdout}\n${await readFile(scaffold.configPath, 'utf8')}`).toContain(
      'stockists'
    )
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-INVENTORY-105 — OPS-02 */
async function expectCsvImportAddsProducts(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  await page
    .getByRole('group', { name: 'Product controls' })
    .getByRole('button', { name: 'Import CSV' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'new-teas.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'sku,name,category,unit_price\nTEA-OOL-100,Milk oolong 100 g,Green tea,12.5\nHRB-HIB-100,Hibiscus 100 g,Herbal,7.2\n'
    ),
  })
  // Three steps: the file, its columns, a check; then the import itself
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog
    .getByRole('button', { name: /^import/i })
    .last()
    .click()

  try {
    await expect
      .poll(async () => (await listRecords(page.request, url, 'products')).length, {
        timeout: 20_000,
      })
      .toBe(8)
    const imported = await recordBy(page.request, url, 'products', ['sku', 'HRB-HIB-100'])
    expect(imported.fields['category']).toBe('Herbal')
  } finally {
    for (const sku of ['TEA-OOL-100', 'HRB-HIB-100']) {
      const row = (await listRecords(page.request, url, 'products')).find(
        (r) => r.fields['sku'] === sku
      )
      if (row !== undefined) {
        await page.request.delete(`${url}/api/tables/products/records/${row.id}`)
      }
    }
  }
}

/** APP-TEMPLATE-INVENTORY-106 — OPS-03 */
async function expectProductsExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/products`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Product controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('products.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  // A header and one line per product
  const lines = csv.trim().split(/\r?\n/)
  expect(lines).toHaveLength(7)
  expect(csv).toContain('TEA-ASM-250')
}

/** APP-TEMPLATE-INVENTORY-107 — OPS-04 */
async function expectMoveToAnotherServerExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
  expect(notes).toMatch(/another server|another machine/i)
}

/** APP-TEMPLATE-INVENTORY-108 — OPS-05 */
async function expectOtherToolImportExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // The notes point at the import for another tool's data, without naming one
  expect(notes).toMatch(/other tools' exports\s+and APIs/)
  expect(notes).toContain('sovrium import --help')
  expect(notes).not.toContain('AIRTABLE_TOKEN')
}

/** APP-TEMPLATE-INVENTORY-109 — OPS-06 */
async function expectDeletedMovementRestored(page: Page, url: string): Promise<void> {
  const movement = (await listRecords(page.request, url, 'movements')).find(
    (r) => r.fields['kind'] === 'Dispatched'
  )
  if (movement === undefined) throw new Error('no dispatch on the ledger')
  await page.request.delete(`${url}/api/tables/movements/records/${movement.id}`)
  try {
    // The deleted movement waits in the trash, and Restore brings it back
    await page.goto(`${url}/movements/trash`)
    const row = page
      .getByRole('row')
      .filter({ hasText: String(movement.fields['note'] ?? 'Dispatched') })
    await row.first().getByRole('button', { name: 'Restore' }).click()
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'movements')).some((r) => r.id === movement.id)
      )
      .toBe(true)
  } finally {
    await page.request.post(`${url}/api/tables/movements/records/${movement.id}/restore`)
  }
  await page.goto(`${url}/movements`)
  await expect(recordRows(dataGrid(page))).toHaveCount(12)
}

/** APP-TEMPLATE-INVENTORY-110 — OPS-07 */
async function expectSnapshotExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/snapshot/i)
  expect(notes).toContain('sovrium restore')
}

test.describe('US-TEMPLATE-INVENTORY-014: Import, export and backup', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-104: OPS-01 · a spreadsheet exported from another tool is imported into the scaffold as a table of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded without its demo, and a CSV of stockists
      // WHEN: sovrium import stockists.csv --write runs in it
      // THEN: the config gains a stockists table and still validates
      await expectSpreadsheetImportedAsTable()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-105: OPS-02 · Import CSV above the products adds the records of a CSV file',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid, and a CSV of two new teas
      // WHEN: he imports it through Import CSV
      // THEN: eight products, the hibiscus a herbal tea
      await expectCsvImportAddsProducts(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-106: OPS-03 · Export CSV above the products downloads products.csv, a header and one line per product',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam on the products grid
      // WHEN: he presses Export CSV
      // THEN: products.csv holds a header and six lines
      await expectProductsExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-107: OPS-04 · the template tells, in the scaffold notes, how to move the whole app to another server with sovrium backup and sovrium restore',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the move note
      // WHEN: its notes are read
      // THEN: it names sovrium backup, sovrium restore and another server
      await expectMoveToAnotherServerExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-108: OPS-05 · the template tells, in the scaffold notes, that sovrium import also brings data in from other tools, and where to read which sources and tokens',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, its template.yaml writing a note on data from another tool
      // WHEN: its notes are read
      // THEN: it says sovrium import reads other tools' exports and APIs, and names sovrium import --help
      await expectOtherToolImportExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-109: OPS-06 · the template adds a Trash page for movements, where a deleted movement is restored',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /movements/trash lists the deleted movements
      // WHEN: Sam deletes a dispatch and restores it there
      // THEN: the dispatch is back on the ledger
      await expectDeletedMovementRestored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-110: OPS-07 · the template tells, in the scaffold notes, how to take a snapshot before a risky change and go back to it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the snapshot note
      // WHEN: its notes are read
      // THEN: it names a snapshot and sovrium restore
      await expectSnapshotExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-OPS-REGRESSION: records come in and go out as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-104: a spreadsheet becomes a table', async () => {
        await expectSpreadsheetImportedAsTable()
      })

      await test.step('APP-TEMPLATE-INVENTORY-105: Import CSV adds products', async () => {
        await expectCsvImportAddsProducts(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-106: Export CSV downloads them', async () => {
        await expectProductsExported(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-107: the move to another server', async () => {
        await expectMoveToAnotherServerExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-108: data from another tool', async () => {
        await expectOtherToolImportExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-110: the snapshot note', async () => {
        await expectSnapshotExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-109: a deleted movement restored', async () => {
        await expectDeletedMovementRestored(page, url)
      })
    }
  )
})
