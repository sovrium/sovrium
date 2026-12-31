/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { projectNotes } from '@/specs/helpers/project-notes'
import {
  NADIA,
  SEED_DAY,
  TOM,
  dataGrid,
  listRecords,
  recordBy,
  recordRows,
  scaffoldNotes,
  scaffoldTemplate,
  serverEnv,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: import, export and backup (area OPS)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-014)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, OPS-01 to OPS-04
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-072 — OPS-01 */
async function expectCsvImportAddsBudgetLines(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/budgets`)
  await page
    .getByRole('group', { name: 'Budget controls' })
    .getByRole('button', { name: 'Import CSV' })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'budgets-2027.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('category,monthly_budget\nTraining,150\nEvents,200\n'),
  })
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog
    .getByRole('button', { name: /^import/i })
    .last()
    .click()
  try {
    await expect
      .poll(async () => (await listRecords(page.request, url, 'budgets')).length, {
        timeout: 20_000,
      })
      .toBe(7)
    expect(
      (await recordBy(page.request, url, 'budgets', ['category', 'Events'])).fields[
        'monthly_budget'
      ]
    ).toBe(200)
  } finally {
    for (const row of (await listRecords(page.request, url, 'budgets')).filter((r) =>
      ['Training', 'Events'].includes(String(r.fields['category']))
    )) {
      await page.request.delete(`${url}/api/tables/budgets/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EXPENSES-073 — OPS-02 */
async function expectExpensesDownloaded(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/expenses`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Expense controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('expenses.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  expect(csv.trim().split(/\r?\n/)).toHaveLength(7)
  expect(csv).toContain('Skylane Air')
}

/** APP-TEMPLATE-EXPENSES-074 — OPS-03 */
async function expectExcelImportExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('.xlsx')
  expect(notes).toContain('sovrium import')
}

/** APP-TEMPLATE-EXPENSES-075 — OPS-04 */
async function expectDeletedExpenseRestored(page: Page, url: string): Promise<void> {
  const casa = await recordBy(page.request, url, 'expenses', ['merchant', 'Casa do Rio'])
  await page.request.delete(`${url}/api/tables/expenses/records/${casa.id}`)
  try {
    // The Trash page of the sidebar lists the deleted dinner, and Restore brings it back
    await page.goto(`${url}/`)
    await page
      .getByRole('navigation')
      .first()
      .getByRole('link', { name: /^Trash/ })
      .click()
    await expect(page).toHaveURL(`${url}/trash`)
    await page
      .getByRole('row')
      .filter({ hasText: 'Casa do Rio' })
      .getByRole('button', { name: 'Restore' })
      .click()
    await expect
      .poll(async () =>
        (await listRecords(page.request, url, 'expenses')).some((r) => r.id === casa.id)
      )
      .toBe(true)
    await expect(page.getByRole('row').filter({ hasText: 'Casa do Rio' })).toHaveCount(0)
  } finally {
    await page.request.post(`${url}/api/tables/expenses/records/${casa.id}/restore`)
  }
  await page.goto(`${url}/expenses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
}

/** APP-TEMPLATE-EXPENSES-093 — OPS-01 */
async function expectExcelBudgetLinesImported(): Promise<void> {
  // The scaffold ships next year's budget lines as an Excel workbook, and says how to bring it in
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    const notes = await projectNotes(scaffold.dir)
    expect(notes).toContain('sovrium import import/budget-lines-2027.xlsx')
    expect(notes).toMatch(/\.xls\b/)
    expect(notes).toMatch(/\.ods\b/)
    // Imported with --write, the workbook's two lines become seed records of the app
    const imported = await captureCliCommand(
      'import',
      ['import/budget-lines-2027.xlsx', '--config', 'app.yaml', '--write'],
      { cwd: scaffold.dir, timeout: 60_000 }
    )
    expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)
    const seeded = await readdir(join(scaffold.dir, 'seed', 'import'))
    const contents = await Promise.all(
      seeded.map((file) => readFile(join(scaffold.dir, 'seed', 'import', file), 'utf8'))
    )
    expect(contents.join('\n')).toContain('Training')
    expect(contents.join('\n')).toContain('Events')
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-EXPENSES-094 — OPS-01 */
async function expectImportedTableOnePressAway(page: Page): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: true })
  try {
    const env = serverEnv(scaffold.dataDir)
    const seeded = await captureCliCommand('seed', [scaffold.configPath, '--today', SEED_DAY], {
      cwd: scaffold.dir,
      env,
      timeout: 90_000,
    })
    expect(seeded.exitCode, `${seeded.stderr}\n${seeded.stdout}`).toBe(0)

    // Her own file, imported with its records and a page
    await writeFile(
      join(scaffold.dir, 'client-visits.csv'),
      'client,city,visited_on\nAtelier Morin,Nantes,2026-11-03\nGarage Lelong,Rennes,2026-11-05\n'
    )
    const imported = await captureCliCommand(
      'import',
      ['client-visits.csv', '--config', scaffold.configPath, '--write', '--apply', '--pages'],
      { cwd: scaffold.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)

    const server = await startCliWithConfigFile(scaffold.configPath, {
      port: 0,
      dataDir: scaffold.dataDir,
      env,
    })
    try {
      await page.context().clearCookies()
      await signIn(page, server.url, TOM)
      await page.goto(`${server.url}/`)
      const sidebar = page.getByRole('navigation', { name: 'Pages' })
      await expect(sidebar.getByRole('heading', { level: 2, name: 'All tables' })).toBeVisible()

      // One press on the table's name opens its records
      await sidebar.getByRole('link', { name: 'client_visits', exact: true }).click()
      await expect(page).toHaveURL(`${server.url}/client_visits`)
      for (const name of ['Atelier Morin', 'Garage Lelong']) {
        await expect(page.getByRole('main').getByText(name, { exact: true })).toBeVisible()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await scaffold.cleanup()
  }
}

test.describe('US-TEMPLATE-EXPENSES-014: Import, export and backup', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-072: OPS-01 · Import CSV above the budgets adds the lines of a CSV file',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the budget sheet, and a CSV of next year's two new lines
      // WHEN: she imports it through Import CSV
      // THEN: seven budget lines, Events at 200
      await expectCsvImportAddsBudgetLines(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-073: OPS-02 · Export CSV above the expenses downloads expenses.csv, a header and one line per row',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia on the expense sheet
      // WHEN: she presses Export CSV
      // THEN: expenses.csv holds a header and six lines
      await expectExpensesDownloaded(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EXPENSES-074: OPS-03 · the template tells, in the scaffold notes, how to bring an Excel workbook in with sovrium import',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the Excel note
      // WHEN: its notes are read
      // THEN: it names a .xlsx file and sovrium import
      await expectExcelImportExplained()
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-075: OPS-04 · the Trash page of the sidebar lists a deleted expense, and Restore puts it back on the sheet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose Trash page of the sidebar lists the deleted expenses with a Restore button
      // WHEN: Nadia deletes the Casa do Rio dinner, opens Trash and restores it
      // THEN: it leaves the trash and is back on the sheet
      await expectDeletedExpenseRestored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-093: OPS-01 · the scaffold ships next year budget lines as an Excel workbook and names the sovrium import that brings them in',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, shipping import/budget-lines-2027.xlsx, its notes naming the command and the Excel and OpenDocument formats
      // WHEN: the notes are read and the workbook is imported with --write
      // THEN: the command is named, and the Training and Events lines become seed records
      await expectExcelBudgetLinesImported()
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-094: OPS-01 · a file brought in with sovrium import and its page is listed under All tables in the sidebar, and one press opens its records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, and a CSV of client visits imported with --write --apply --pages
      // WHEN: Tom, a member, presses client_visits under All tables in the sidebar
      // THEN: the page of the new table shows the two visits of the file
      await expectImportedTableOnePressAway(page)
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-OPS-REGRESSION: rows come in and go out as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-EXPENSES-075: a deleted expense restored from the Trash', async () => {
        await expectDeletedExpenseRestored(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-072: Import CSV adds lines', async () => {
        await expectCsvImportAddsBudgetLines(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-073: Export CSV downloads the rows', async () => {
        await expectExpensesDownloaded(page, app.url())
      })

      await test.step('APP-TEMPLATE-EXPENSES-093: an Excel workbook of budget lines imported', async () => {
        await expectExcelBudgetLinesImported()
      })

      await test.step('APP-TEMPLATE-EXPENSES-094: an imported table is one press away in the sidebar', async () => {
        await expectImportedTableOnePressAway(page)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EXPENSES-074
    }
  )
})
