/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import {
  ROSA,
  SEED_PASSWORD,
  THEO,
  apiAs,
  listRecords,
  recordBy,
  scaffoldNotes,
  scaffoldTemplate,
  serverEnv,
  signIn,
  useSeededTemplate,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: import, export and moving (area OPS)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-014)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, OPS-01 to OPS-05
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-106 — OPS-01 */
async function expectCustomersExported(page: Page, url: string): Promise<void> {
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  // Import CSV is offered beside the export
  await expect(page.getByRole('button', { name: 'Import CSV' })).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('customers.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  // A header and one line per customer
  expect(csv.trim().split(/\r?\n/)).toHaveLength(7)
  expect(csv).toContain('Birchline Interiors')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-107 — OPS-02 */
async function expectAppCopyExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/copy the app|another instance/i)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-108 — OPS-03 */
async function expectMoveExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
}

/** A synthetic spreadsheet the Google double serves, read with the operator's token. */
const SHEET = 'sheets:1SyntheticSpreadsheetId0000000000000000000000'

/** OPS-04's direct road, end to end on a scaffold: fetch, import under sheets_, boot, read. */
async function expectSheetImportedWhole(): Promise<void> {
  const vendor = await startImportVendorServer()
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    await mkdir(scaffold.dataDir, { recursive: true })
    const env = {
      ...serverEnv(scaffold.dataDir),
      ...vendor.env,
      GOOGLE_TOKEN: 'ya29.EXAMPLE-not-a-real-token',
    }
    const snapshot = join(scaffold.dir, '.sovrium-imports', 'sheet')
    const fetched = await captureCliCommand('import', ['fetch', SHEET, '--out', snapshot], {
      cwd: scaffold.dir,
      env,
      timeout: 90_000,
    })
    expect(fetched.exitCode, `${fetched.stderr}\n${fetched.stdout}`).toBe(0)
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', scaffold.configPath, '--prefix', 'sheets_', '--write', '--apply'],
      { cwd: scaffold.dir, env, timeout: 120_000 }
    )
    expect(imported.exitCode, `${imported.stderr}\n${imported.stdout}`).toBe(0)
    // The sheet's tables join the app under their prefix, beside the template's own
    const config = await readFile(scaffold.configPath, 'utf8')
    const tables = await readdir(join(scaffold.dir, 'config', 'tables')).catch(() => [] as string[])
    expect(`${config} ${tables.join(' ')}`).toMatch(/sheets_/)
    // and, once the app starts, the prefixed table holds the sheet's rows
    const server = await startCliWithConfigFile(scaffold.configPath, {
      port: 0,
      dataDir: scaffold.dataDir,
      env,
    })
    const admin = await request.newContext({ baseURL: server.url })
    try {
      const signedIn = await admin.post('/api/auth/sign-in/email', {
        data: { email: ROSA, password: SEED_PASSWORD },
      })
      expect(signedIn.ok(), await signedIn.text()).toBe(true)
      const contacts = await listRecords(admin, 'sheets_contacts')
      expect(contacts.length).toBeGreaterThan(0)
    } finally {
      await admin.dispose()
      await server.cleanup()
    }
  } finally {
    await scaffold.cleanup()
    await vendor.close()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-109 — OPS-04 */
async function expectGoogleSheetBroughtIn(page: Page, url: string): Promise<void> {
  // The notes name both roads exactly: a CSV download imported on Customers, or the sheet read whole
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('File > Download > Comma-separated values')
  expect(notes).toContain('Import CSV')
  expect(notes).toContain('sovrium import fetch sheets:<spreadsheetId>')
  expect(notes).toContain('--config app.yaml --prefix sheets_')
  // The CSV road: a sheet downloaded as CSV lands in the customers table
  await signIn(page, url, THEO)
  await page.goto(`${url}/customers`)
  await page.getByRole('button', { name: 'Import CSV' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'Trade accounts - Sheet1.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'name,email,plan\r\nHarbour Lane Cafe,accounts@harbourlane.example,Studio\r\nNorrland Lodges,finance@norrland.example,Trade\r\n'
    ),
  })
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog
    .getByRole('button', { name: /^import/i })
    .last()
    .click()
  const rosa = await apiAs(url, ROSA)
  try {
    await expect
      .poll(async () => (await listRecords(rosa, 'customers')).length, { timeout: 20_000 })
      .toBe(8)
    const imported = await recordBy(rosa, 'customers', ['name', 'Norrland Lodges'])
    expect(imported.fields['email']).toBe('finance@norrland.example')
  } finally {
    for (const row of (await listRecords(rosa, 'customers')).filter((r) =>
      ['Harbour Lane Cafe', 'Norrland Lodges'].includes(String(r.fields['name']))
    )) {
      await rosa.delete(`/api/tables/customers/records/${row.id}`)
    }
  }
  // The direct road, run: the sheet is fetched with the operator's Google token (a vendor
  // double stands in for Google), then imported into a scaffold of the template under sheets_
  await expectSheetImportedWhole()
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-014: Import, export and moving', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-106: OPS-01 · Export CSV above the customers downloads customers.csv, a header and one line per customer, beside Import CSV',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Customers
      // WHEN: he clicks Export CSV
      // THEN: customers.csv holds a header and the six customers
      await expectCustomersExported(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-107: OPS-02 · the template tells, in its own notes, how to copy the app and its workflows into another instance',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the copy note
      // WHEN: the template part of its notes are read
      // THEN: it says how to copy the app into another instance
      await expectAppCopyExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-108: OPS-03 · the template tells, in its own notes, how to move the app and its data from one server to another',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the move note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium backup and sovrium restore
      await expectMoveExplained()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-109: OPS-04 · the notes name both roads for a Google Sheet, the CSV road adds the customers on Customers, and the direct road fetches the sheet and imports it under sheets_, its rows read once the app starts',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000) // a scaffold is fetched into, imported and booted
      // GIVEN: the scaffold notes, Theo on Customers, and a Google double serving a spreadsheet
      // WHEN: a sheet downloaded as CSV is imported on Customers, then the sheet is fetched with the operator's token and imported into a scaffold under sheets_
      // THEN: both roads are named, the two customers are added, and sheets_contacts holds the sheet's rows
      await expectGoogleSheetBroughtIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-OPS-REGRESSION: the customers go out as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000) // a scaffold is fetched into, imported and booted

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-106: the customers as CSV', async () => {
        await expectCustomersExported(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-109: the notes name both roads for a Google Sheet, the CSV road adds the customers on Customers, and the direct road fetches the sheet and imports it under sheets_, its rows read once the app starts', async () => {
        await expectGoogleSheetBroughtIn(page, app.url())
      })
      // Not folded: APP-TEMPLATE-ORDER-MANAGEMENT-107, 108, host rows that stay test.fixme
    }
  )
})
