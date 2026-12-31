/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  SAM,
  gridRows,
  keyClientAs,
  listRecords,
  recordBy,
  sessionAs,
  signInPage,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: editing rows (area REC)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-004)
 * Rows: docs/user-stories/template-apps/backend/stories.md, REC-01 to REC-02
 *
 * Each criterion asserts what the template does today, and the regression
 * folds every one of them.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-026 — REC-01 */
async function expectRowsInsertedEditedDeleted(page: Page, url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // Sam inserts, edits and deletes a note of his own
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title: 'Stile needs a new step', tags: ['todo'] } },
    })
    expect(created.status()).toBe(201)
    const { id } = (await created.json()) as { id: string | number }
    const edited = await sam.patch(`/api/tables/notes/records/${id}`, {
      data: { fields: { body: 'The bottom step is rotten through.' } },
    })
    expect(edited.status()).toBe(200)
    expect((await recordBy(sam, 'notes', ['title', 'Stile needs a new step'])).fields['body']).toBe(
      'The bottom step is rotten through.'
    )
    // The admin sees it in the console before it goes
    const { cookies } = await (await sessionAs(url, INES)).storageState()
    await page.context().addCookies(cookies)
    await page.goto(`${url}/_admin/records/notes`)
    await expect(page.getByText('Stile needs a new step').first()).toBeVisible()
    expect((await sam.delete(`/api/tables/notes/records/${id}`)).ok()).toBe(true)
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-027 — REC-02 */
async function expectComputedColumns(url: string): Promise<void> {
  const sam = await sessionAs(url, SAM)
  // A word count computed from the body, and the team's name read through the note's link
  const tape = await recordBy(sam, 'notes', ['title', 'Order a second tape measure'])
  expect(Number(tape.fields['word_count'])).toBe(9)
  const culvert = await recordBy(sam, 'notes', [
    'title',
    'Culvert under the north track is half blocked',
  ])
  expect(Number(culvert.fields['word_count'])).toBe(16)
  expect(JSON.stringify(culvert.fields['team_name'])).toContain('River survey')
  // A new body is counted again as it is written
  const created = await sam.post('/api/tables/notes/records', {
    data: { fields: { title: 'Kissing gate', body: 'Hinge squeaks' } },
  })
  const { id } = (await created.json()) as { id: string | number }
  try {
    const edited = await sam.patch(`/api/tables/notes/records/${id}`, {
      data: { fields: { body: 'Hinge squeaks and the latch sticks' } },
    })
    expect(
      Number(((await edited.json()) as { fields: Record<string, unknown> }).fields['word_count'])
    ).toBe(6)
  } finally {
    await sam.delete(`/api/tables/notes/records/${id}`)
  }
}

/** APP-TEMPLATE-BACKEND-099 — REC-01 */
async function expectNotesEditedInTheGrid(page: Page, url: string): Promise<void> {
  await signInPage(page, url, SAM)
  // The admin reads what is stored: a second sign-in as Sam would end the page's session
  const stored = await sessionAs(url, INES)
  await page.goto(`${url}/notes`)
  // Sam adds a note from the page header
  await page.getByRole('button', { name: 'New note' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Title').fill('Stile needs a new step')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(gridRows(page).filter({ hasText: 'Stile needs a new step' })).toHaveCount(1)
  // He opens it, changes its body, and the change is stored
  await gridRows(page).filter({ hasText: 'Stile needs a new step' }).click()
  await sheet.getByLabel('Body').fill('The bottom step is rotten through.')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(
      async () =>
        (await recordBy(stored, 'notes', ['title', 'Stile needs a new step'])).fields['body']
    )
    .toBe('The bottom step is rotten through.')
  // A change to a team note of Priya's is refused in its sheet, and the note stays as she wrote it
  await page.keyboard.press('Escape')
  await gridRows(page).filter({ hasText: 'Purple loosestrife along the bank' }).click()
  await sheet.getByLabel('Title').fill('Edited by Sam')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(
    sheet.getByText(/You can.t change this record, or it no longer exists\./u)
  ).toBeVisible()
  expect(
    (await listRecords(stored, 'notes')).some((n) => n.fields['title'] === 'Edited by Sam')
  ).toBe(false)
  await expect(
    recordBy(stored, 'notes', ['title', 'Purple loosestrife along the bank'])
  ).resolves.toBeDefined()
  // The refused title is still typed in the sheet, so closing it asks first; he lets it go
  await page.keyboard.press('Escape')
  const question = page.getByRole('alertdialog', { name: 'Discard changes?' })
  await question.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(question).toHaveCount(0)
  await expect(sheet).toHaveCount(0)
  // He deletes his own from the sheet's More actions, and it leaves the grid
  await gridRows(page).filter({ hasText: 'Stile needs a new step' }).click()
  await sheet.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(gridRows(page).filter({ hasText: 'Stile needs a new step' })).toHaveCount(0)
  expect(
    (await listRecords(stored, 'notes')).some((n) => n.fields['title'] === 'Stile needs a new step')
  ).toBe(false)
}

test.describe('US-TEMPLATE-BACKEND-004: Editing rows', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-026: REC-01 · a member inserts, edits and deletes a note of their own, and the admin sees it in the console',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam with his key
      // WHEN: he adds a note, edits its body, and deletes it
      // THEN: each write is kept, and Ines finds the note in the console before it goes
      await expectRowsInsertedEditedDeleted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-027: REC-02 · the template computes a word count from each note body and reads the team name through the note link, both kept current as a note changes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: notes.word_count, a formula over body, and notes.team_name, a lookup of team.name
      // WHEN: Sam reads two notes, then writes and edits a third
      // THEN: 9 and 16 words, River survey for the team note, and 6 after the edit
      await expectComputedColumns(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-099: REC-01 · on the Notes page a member adds a note, edits and deletes her own in its sheet, and a change to a team note she did not write is refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the /notes page, its New note button and the note sheet
      // WHEN: Sam adds Stile needs a new step, edits its body, changes the title of Priya team note, then deletes his
      // THEN: each write of his is stored, the change to Priya note is refused in the sheet and not stored, and his note leaves the grid
      await expectNotesEditedInTheGrid(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-REC-REGRESSION: rows are written as the template allows',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-099: the note sheet', async () => {
        await expectNotesEditedInTheGrid(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-026: insert, edit, delete', async () => {
        await expectRowsInsertedEditedDeleted(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-027: computed columns', async () => {
        await expectComputedColumns(app.url())
      })
    }
  )
})
