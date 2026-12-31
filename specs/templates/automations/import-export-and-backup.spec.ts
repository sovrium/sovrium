/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LOU,
  dataGrid,
  listRecords,
  recordBy,
  recordRows,
  removeOrders,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './birch'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the automations template: import, export and backup (area OPS)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-014)
 * Rows: docs/user-stories/template-apps/automations/stories.md, OPS-01 to OPS-05
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-085 — OPS-01 */
async function expectCsvImportAddsOrders(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/orders`)
  await page
    .getByRole('group', { name: 'Order controls' })
    .getByRole('button', { name: 'Import CSV' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'orders.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'order_ref,customer_email,total,items,channel,status\nBC-7601,ruth.adler@example.com,44,3,Wholesale,New\nBC-7602,sam.okafor@example.com,12.5,1,Web shop,Shipped\n'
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
      .poll(async () => (await listRecords(page.request, url, 'orders')).length, {
        timeout: 20_000,
      })
      .toBe(8)
    const imported = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-7601'])
    expect(imported.fields['channel']).toBe('Wholesale')
    expect(imported.fields['total']).toBe(44)
  } finally {
    await removeOrders(page.request, url, 'BC-7601')
    await removeOrders(page.request, url, 'BC-7602')
  }
}

/** APP-TEMPLATE-AUTOMATIONS-086 — OPS-02 */
async function expectOrdersExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/orders`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Order controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('orders.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  // A header and one line per order
  const lines = csv.trim().split(/\r?\n/)
  expect(lines).toHaveLength(7)
  expect(csv).toContain('BC-1034')
  expect(csv).toContain('orders@paperbarn.example')
}

/** APP-TEMPLATE-AUTOMATIONS-087 — OPS-03 */
async function expectDeletedOrderRestored(page: Page, url: string): Promise<void> {
  const order = await recordBy(page.request, url, 'orders', ['order_ref', 'BC-1040'])
  await page.request.delete(`${url}/api/tables/orders/records/${order.id}`)
  try {
    // The deleted order waits in the trash, and Restore brings it back
    await page.goto(`${url}/orders/trash`)
    const row = page.getByRole('row').filter({ hasText: 'BC-1040' })
    await row.getByRole('button', { name: 'Restore' }).click()
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'orders')).some((r) => r.id === order.id)
      )
      .toBe(true)
  } finally {
    await page.request.post(`${url}/api/tables/orders/records/${order.id}/restore`)
  }
  await page.goto(`${url}/orders`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
}

/** APP-TEMPLATE-AUTOMATIONS-088 — OPS-04 */
async function expectBackupExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
}

test.describe('US-TEMPLATE-AUTOMATIONS-014: Import, export and backup', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), LOU)
  })

  test(
    'APP-TEMPLATE-AUTOMATIONS-085: OPS-01 · Import CSV above the orders adds the orders of a CSV file',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lou on the Orders page
      // WHEN: she imports a CSV of two orders
      // THEN: the orders are eight, BC-7601 a wholesale order of 44 euros
      await expectCsvImportAddsOrders(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-086: OPS-02 · Export CSV above the orders downloads orders.csv, a header and one line per order',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six seeded orders
      // WHEN: Lou presses Export CSV
      // THEN: orders.csv holds a header and six lines
      await expectOrdersExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-087: OPS-03 · the template adds a Trash page for orders, where a deleted order is restored',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /orders/trash over the deleted orders
      // WHEN: Lou deletes BC-1040 and restores it from the trash
      // THEN: the order is back, and the grid holds six again
      await expectDeletedOrderRestored(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-088: OPS-04 · the template tells, in the scaffold notes, how to take and restore a snapshot of the whole app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the backup note
      // WHEN: its notes are read
      // THEN: it names sovrium backup and sovrium restore
      await expectBackupExplained()
    }
  )

  test(
    'APP-TEMPLATE-AUTOMATIONS-OPS-REGRESSION: the orders come in and go out as CSV',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-AUTOMATIONS-085: import a CSV', async () => {
        await expectCsvImportAddsOrders(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-086: the orders as CSV', async () => {
        await expectOrdersExported(page, url)
      })

      await test.step('APP-TEMPLATE-AUTOMATIONS-087: adds a Trash page for orders, where a deleted order is restored', async () => {
        await expectDeletedOrderRestored(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-AUTOMATIONS-088
    }
  )
})
