/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  SAM,
  gridRows,
  listRecords,
  scaffoldNotes,
  scaffoldTemplate,
  sessionAs,
  signInPage,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: importing, exporting and backups (area OPS)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-013)
 * Rows: docs/user-stories/template-apps/backend/stories.md, OPS-01 to OPS-04
 *
 * The CSV import (OPS-01) boots the seeded template and folds into the
 * regression. The criteria of the two host rows, OPS-02 and OPS-03, read the
 * scaffold notes and stay `test.fixme`, out of the regression.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-080 — OPS-01 */
async function expectCsvLoadedIntoNotes(page: Page, url: string): Promise<void> {
  // The scaffold ships a CSV of field notes, headed with the notes' own fields
  const scaffold = await scaffoldTemplate({ demo: false })
  const csv = await (async () => {
    try {
      return await readFile(join(scaffold.dir, 'import', 'field-notes.csv'), 'utf8')
    } finally {
      await scaffold.cleanup()
    }
  })()
  const [header, ...lines] = csv.trim().split('\n')
  expect(header).toBe('title,body,tags')
  const records = lines.map((line) => {
    const [title, body, tags] = line.split(',')
    return {
      fields: { title, body, tags: tags === undefined || tags === '' ? [] : tags.split(';') },
    }
  })
  expect(records).toHaveLength(3)
  // Sam loads it into the notes through the import route, and the rows are his
  const sam = await sessionAs(url, SAM)
  const imported = await sam.post('/api/tables/notes/records/import', {
    data: { records, strategy: 'create' },
  })
  expect(imported.status()).toBe(200)
  expect(((await imported.json()) as { created: number }).created).toBe(3)
  const titles = records.map((r) => r.fields.title)
  const mine = (await listRecords(sam, 'notes')).filter((n) =>
    titles.includes(String(n.fields['title']))
  )
  try {
    expect(mine).toHaveLength(3)
    // and the Notes page offers the same import to a member
    await signInPage(page, url, SAM)
    await page.goto(`${url}/notes`)
    await expect(page.getByRole('button', { name: 'Import a file' })).toBeVisible()
    await expect(gridRows(page).filter({ hasText: String(titles[0]) })).toHaveCount(1)
  } finally {
    // The page's sign-in ended the API session (one per account): the cleanup opens it again
    const again = await sessionAs(url, SAM)
    for (const note of mine) await again.delete(`/api/tables/notes/records/${note.id}`)
  }
}

/** APP-TEMPLATE-BACKEND-081 — OPS-02 */
async function expectWholeExportExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
}

/** APP-TEMPLATE-BACKEND-082 — OPS-03 */
async function expectDailyBackupExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/backup[^.]*(daily|every day|cron)/i)
}

test.describe('US-TEMPLATE-BACKEND-013: Importing, exporting and backups', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-080: OPS-01 · the template ships a CSV of field notes, which a member loads into the notes as her own, and its Notes page offers the same import',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: import/field-notes.csv in the scaffold, headed title,body,tags, and the Import a file button on /notes
      // WHEN: Sam posts its three rows to the notes import route, then opens /notes
      // THEN: three notes are created as his, the grid shows them, and the button is there
      await expectCsvLoadedIntoNotes(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-081: OPS-02 · the template tells, in its own notes, how to take the whole backend away and restore it elsewhere',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the export note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium backup and sovrium restore
      await expectWholeExportExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-082: OPS-03 · the template tells, in its own notes, how to run a backup every day',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the daily backup note
      // WHEN: the template part of its notes are read
      // THEN: it schedules the backup daily
      await expectDailyBackupExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-OPS-REGRESSION: the data comes in and goes out, once the template says how',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-080: a CSV import', async () => {
        await expectCsvLoadedIntoNotes(page, app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-081, 082 (host rows)
    }
  )
})
