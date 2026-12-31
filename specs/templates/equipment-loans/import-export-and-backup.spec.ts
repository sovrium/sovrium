/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ANA,
  MARCO,
  SEED_DAY,
  scaffoldNotes,
  scaffoldTemplate,
  serverEnv,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: import, export and backup (area OPS)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-013)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, OPS-01 to OPS-05
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-077 — OPS-01 */
async function expectSpreadsheetImportedAsTable(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // A spreadsheet of hire houses, exported from another tool, becomes a table of the app
    await writeFile(
      join(scaffold.dir, 'hire-houses.csv'),
      'name,city,phone\nNorthlight Rentals,Leeds,0113 496 0000\nCine Kit Hire,Bristol,0117 496 0000\n'
    )
    const imported = await captureCliCommand(
      'import',
      ['hire-houses.csv', '--config', scaffold.configPath, '--write'],
      { cwd: scaffold.dir, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    const validated = await captureCliCommand('validate', [scaffold.configPath], {
      timeout: 60_000,
    })
    expect(validated.exitCode, validated.stderr).toBe(0)
    expect(`${imported.stdout}\n${await readFile(scaffold.configPath, 'utf8')}`).toMatch(
      /hire[_-]houses/
    )
  } finally {
    await scaffold.cleanup()
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-078 — OPS-02 */
async function expectEquipmentExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/equipment`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Equipment controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toBe('equipment.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  expect(csv.trim().split(/\r?\n/)).toHaveLength(7)
  expect(csv).toContain('FN-CAM-021')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-079 — OPS-03 */
async function expectMoveExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
  expect(notes).toMatch(/another server|another machine/i)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-080 — OPS-04 */
async function expectSnapshotExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/snapshot|nightly backup/i)
  expect(notes).toContain('sovrium restore')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-081 — OPS-05 */
async function expectOtherToolsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  for (const source of ['airtable:', 'notion:', 'google-sheets:']) expect(notes).toContain(source)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-096 — OPS-01 */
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
      join(scaffold.dir, 'site-visits.csv'),
      'site,city,visited_on\nHarbour Lights Pier,Whitby,2026-11-03\nOld Mill Yard,Halifax,2026-11-05\n'
    )
    const imported = await captureCliCommand(
      'import',
      ['site-visits.csv', '--config', scaffold.configPath, '--write', '--apply', '--pages'],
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
      await signIn(page, server.url, ANA)
      await page.goto(`${server.url}/overview`)
      const sidebar = page.getByRole('navigation', { name: 'Tables' })
      await expect(sidebar.getByRole('heading', { level: 2, name: 'All tables' })).toBeVisible()

      // One press on the table's name opens its records
      await sidebar.getByRole('link', { name: 'site_visits', exact: true }).click()
      await expect(page).toHaveURL(`${server.url}/site_visits`)
      for (const name of ['Harbour Lights Pier', 'Old Mill Yard']) {
        await expect(page.getByRole('main').getByText(name, { exact: true })).toBeVisible()
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await scaffold.cleanup()
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-013: Import, export and backup', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-077: OPS-01 · a spreadsheet exported from another tool is imported into the scaffold as a table of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded without its demo, and a CSV of hire houses
      // WHEN: sovrium import hire-houses.csv --write runs in it
      // THEN: the config gains the table and still validates
      await expectSpreadsheetImportedAsTable()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-078: OPS-02 · Export CSV above the equipment downloads equipment.csv, a header and one line per item',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the equipment grid
      // WHEN: he presses Export CSV
      // THEN: equipment.csv holds a header and six lines
      await expectEquipmentExported(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-079: OPS-03 · the template tells, in the scaffold notes, how to move the whole app to another server with sovrium backup and sovrium restore',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the move note
      // WHEN: its notes are read
      // THEN: it names sovrium backup, sovrium restore and another server
      await expectMoveExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-080: OPS-04 · the template tells, in the scaffold notes, how to keep a nightly backup and go back to it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the backup note
      // WHEN: its notes are read
      // THEN: it names a nightly backup and sovrium restore
      await expectSnapshotExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-081: OPS-05 · the template tells, in the scaffold notes, how to bring tables in from Airtable, Notion and Google Sheets',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the migration note
      // WHEN: its notes are read
      // THEN: it names the three import sources
      await expectOtherToolsExplained()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-096: OPS-01 · a file brought in with sovrium import and its page is listed under All tables in the sidebar, and one press opens its records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, and a CSV of site visits imported with --write --apply --pages
      // WHEN: Ana, a member, presses site_visits under All tables in the sidebar
      // THEN: the page of the new table shows the two visits of the file
      await expectImportedTableOnePressAway(page)
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-OPS-REGRESSION: records come in and go out as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-077: a spreadsheet becomes a table', async () => {
        await expectSpreadsheetImportedAsTable()
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-078: Export CSV downloads the kit', async () => {
        await expectEquipmentExported(page, app.url())
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-096: an imported table is one press away in the sidebar', async () => {
        await expectImportedTableOnePressAway(page)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EQUIPMENT-LOANS-079 to 081
    }
  )
})
