/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMA,
  LEO,
  apiAs,
  dataGrid,
  listRecords,
  recordBy,
  recordRows,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: import, export and the trash (area OPS)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-014)
 * Rows: docs/user-stories/template-apps/projects/stories.md, OPS-01 to OPS-04
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-104 — OPS-01 */
async function expectCsvImportAddsProjects(page: Page, url: string): Promise<void> {
  await signIn(page, url, AMA)
  await page.goto(`${url}/projects`)
  await page.getByRole('button', { name: 'Import CSV' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'projects.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'name,status,priority\nBrand refresh,Planning,High\nHelp centre,Planning,Low\n'
    ),
  })
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(dialog.getByRole('table', { name: 'Column mapping' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog
    .getByRole('button', { name: /^import/i })
    .last()
    .click()
  const ama = await apiAs(url, AMA)
  try {
    await expect
      .poll(async () => (await listRecords(ama, 'projects')).length, { timeout: 20_000 })
      .toBe(6)
    expect((await recordBy(ama, 'projects', ['name', 'Help centre'])).fields['priority']).toBe(
      'Low'
    )
  } finally {
    for (const row of await listRecords(ama, 'projects')) {
      if (['Brand refresh', 'Help centre'].includes(String(row.fields['name']))) {
        await ama.delete(`/api/tables/projects/records/${row.id}`)
      }
    }
  }
}

/** APP-TEMPLATE-PROJECTS-105 — OPS-02 */
async function expectProjectsExported(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects`)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('projects.csv')
  const csv = await readFile(String(await file.path()), 'utf8')
  // A header and one line per project
  expect(csv.trim().split(/\r?\n/)).toHaveLength(5)
  expect(csv).toContain('Website refresh')
}

/** APP-TEMPLATE-PROJECTS-106 — OPS-03 */
async function expectBackupExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
}

/** APP-TEMPLATE-PROJECTS-107 — OPS-04 */
async function expectDeletedProjectRestored(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Mobile app beta'])
  await ama.delete(`/api/tables/projects/records/${project.id}`)
  try {
    await signIn(page, url, AMA)
    const trash = await page.goto(`${url}/projects/trash`)
    expect(trash?.status()).toBe(200)
    const row = page.getByRole('row').filter({ hasText: 'Mobile app beta' })
    await row.getByRole('button', { name: 'Restore' }).click()
    await expect
      .poll(async () => (await listRecords(ama, 'projects')).some((r) => r.id === project.id))
      .toBe(true)
  } finally {
    await ama.post(`/api/tables/projects/records/${project.id}/restore`)
  }
  await page.goto(`${url}/projects`)
  await expect(recordRows(dataGrid(page))).toHaveCount(4)
}

test.describe('US-TEMPLATE-PROJECTS-014: Import, export and the trash', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-104: OPS-01 · Import CSV above the projects adds the rows of a CSV file',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ama on Projects
      // WHEN: she imports a CSV of two projects
      // THEN: six projects, Help centre at Low priority
      await expectCsvImportAddsProjects(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-105: OPS-02 · Export CSV above the projects downloads projects.csv, a header and one line per project',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he clicks Export CSV
      // THEN: projects.csv holds a header and the four projects
      await expectProjectsExported(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-PROJECTS-106: OPS-03 · the template tells, in its own notes, how to back up the workspace and restore it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the backup note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium backup and sovrium restore
      await expectBackupExplained()
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-107: OPS-04 · the template adds a Trash page for projects, where a deleted project is restored',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /projects/trash with a Restore action
      // WHEN: Ama deletes Mobile app beta, opens the trash and restores it
      // THEN: the project is back among the four
      await expectDeletedProjectRestored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-OPS-REGRESSION: the projects come in and go out as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-107: a deleted project restored', async () => {
        await expectDeletedProjectRestored(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-104: a CSV imported', async () => {
        await expectCsvImportAddsProjects(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-105: the projects as CSV', async () => {
        await expectProjectsExported(page, app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-PROJECTS-106
    }
  )
})
