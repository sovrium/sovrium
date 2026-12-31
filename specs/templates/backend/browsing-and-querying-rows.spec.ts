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
  sessionAs,
  signInPage,
  useSeededTemplate,
} from './wrenfield'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the backend template: browsing and querying rows (area VEW)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-003)
 * Rows: docs/user-stories/template-apps/backend/stories.md, VEW-01 to VEW-03
 *
 * A criterion asserts what the template does today and folds into the
 * regression; one the template does not pass yet stays `test.fixme`.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-023 — VEW-01 */
async function expectRowsInTheConsole(page: Page, url: string): Promise<void> {
  const { cookies } = await (await sessionAs(url, INES)).storageState()
  await page.context().addCookies(cookies)
  await page.goto(`${url}/_admin/records/notes`)
  await expect(
    page.getByText('Culvert under the north track is half blocked').first()
  ).toBeVisible()
  await page.goto(`${url}/_admin/records`)
  const nav = page.getByRole('navigation').first()
  for (const table of ['Notes', 'Profiles', 'Teams']) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${table}`) }).first()).toBeVisible()
  }
}

/** APP-TEMPLATE-BACKEND-024 — VEW-02 */
async function expectQueryThroughTheApi(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    // Ordered by title, two at a time
    const page1 = await sam.get('/api/tables/notes/records?limit=2&sort=title:asc')
    const body = (await page1.json()) as {
      records: readonly { fields: { title: string } }[]
      pagination?: { total?: number }
    }
    expect(body.records.map((r) => r.fields.title)).toEqual([
      'Culvert under the north track is half blocked',
      'Drainage ditch levels, east field',
    ])
    expect(body.pagination?.total).toBe(4)
    // Filtered on a tag
    const todo = await listRecords(
      sam,
      'notes',
      `&filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'tags', operator: 'contains', value: 'todo' }] }))}`
    )
    expect(todo.length).toBeGreaterThan(0)
    expect(todo.every((r) => JSON.stringify(r.fields['tags']).includes('todo'))).toBe(true)
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-025 — VEW-03 */
async function expectFullTextSearch(page: Page, url: string): Promise<void> {
  // The call the landing tells a stranger to try: Sam's key, q=silt, the culvert note
  const sam = await keyClientAs(url, SAM)
  try {
    const response = await sam.get('/api/tables/notes/records?q=silt')
    expect(response.status()).toBe(200)
    const { records } = (await response.json()) as {
      records: readonly { fields: Readonly<Record<string, unknown>> }[]
    }
    expect(records.map((r) => r.fields['title'])).toEqual([
      'Culvert under the north track is half blocked',
    ])
  } finally {
    await sam.dispose()
  }
  await page.goto(`${url}/`)
  await expect(page.locator('main')).toContainText('q=silt')

  const titlesFor = async (email: string, q: string): Promise<readonly unknown[]> =>
    (await listRecords(await sessionAs(url, email), 'notes', `&q=${encodeURIComponent(q)}`)).map(
      (n) => n.fields['title']
    )
  // A word of the body finds its note, and so does the start of a word
  expect(await titlesFor(SAM, 'branches')).toEqual([
    'Culvert under the north track is half blocked',
  ])
  expect(await titlesFor(SAM, 'bran')).toEqual(['Culvert under the north track is half blocked'])
  // The middle of a word finds nothing: the search reads words, not fragments
  expect(await titlesFor(SAM, 'ranches')).toEqual([])
  // Two words in quotes are a phrase
  expect(await titlesFor(SAM, '"hour of rain"')).toEqual([
    'Culvert under the north track is half blocked',
  ])
  // The row rules still hold: Ines's note on working offline is hers, found by her and not by Sam
  expect(await titlesFor(SAM, 'attachments')).toEqual([])
  expect(await titlesFor(INES, 'attachments')).toEqual(['Offline mode: what to store'])
}

/** APP-TEMPLATE-BACKEND-097 — VEW-01 */
async function expectNotesGrid(page: Page, url: string): Promise<void> {
  await signInPage(page, url, SAM)
  await page.goto(`${url}/notes`)
  await expect(page.getByRole('heading', { level: 1, name: 'Notes' })).toBeVisible()
  // The grid holds the four notes Sam may read, with the team named, not its key
  await expect(gridRows(page)).toHaveCount(4)
  const culvert = gridRows(page).filter({ hasText: 'Culvert under the north track' })
  await expect(culvert.locator('td[data-field="team"]')).toHaveText('River survey')
  // A filter on a column narrows the rows, and a sort reorders them
  // The toolbar's Tags facet keeps the todo notes
  await page.getByRole('combobox', { name: 'Tags' }).click()
  await page.getByRole('option', { name: 'todo' }).click()
  await page.keyboard.press('Escape')
  await expect(gridRows(page)).toHaveCount(2)
  await page.getByRole('columnheader', { name: 'Title' }).click()
  await expect(gridRows(page).first()).toContainText('Culvert under the north track')
  // Picked again, the tag lets go: the four notes are back
  await page.getByRole('combobox', { name: 'Tags' }).click()
  await page.getByRole('option', { name: 'todo' }).click()
  await page.keyboard.press('Escape')
  await expect(gridRows(page)).toHaveCount(4)
  // Search over the body, from the box above the grid
  await page.getByRole('searchbox', { name: 'Search notes' }).fill('footbridge')
  await expect(gridRows(page)).toHaveCount(1)
  await expect(gridRows(page).first()).toContainText('Purple loosestrife along the bank')
}

/** APP-TEMPLATE-BACKEND-098 — VEW-02 */
async function expectTeamNestedInRead(page: Page, url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  try {
    const response = await sam.get('/api/tables/notes/records?limit=100&expand=team')
    expect(response.status()).toBe(200)
    const { records } = (await response.json()) as {
      records: readonly {
        fields: Readonly<Record<string, unknown>>
        _expanded?: { team?: { fields?: Readonly<Record<string, unknown>> } | null }
      }[]
    }
    const byTitle = (title: string) => records.find((r) => r.fields['title'] === title)
    // A team note carries its team, nested in the same read
    expect(
      byTitle('Culvert under the north track is half blocked')?._expanded?.team?.fields?.['name']
    ).toBe('River survey')
    // A note filed under no team carries none
    expect(byTitle('Order a second tape measure')?._expanded?.team ?? null).toBeNull()
  } finally {
    await sam.dispose()
  }
  // And the landing gives the call to paste
  await page.goto(`${url}/`)
  await expect(page.locator('main')).toContainText('expand=team')
}

test.describe('US-TEMPLATE-BACKEND-003: Browsing and querying rows', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-023: VEW-01 · the admin browses the rows of each table in the console',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines signed in
      // WHEN: she opens the console records
      // THEN: notes, profiles and teams are listed, and the notes show their rows
      await expectRowsInTheConsole(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-024: VEW-02 · a client orders, pages and filters the notes it may read through the API',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam with his key
      // WHEN: he asks for two notes by title, then the notes tagged todo
      // THEN: the first two of his four, and only todo ones
      await expectQueryThroughTheApi(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-025: VEW-03 · the template indexes the body of the notes for full-text search, so the q=silt call the landing shows finds the culvert note, a word or the start of one finds the note, a fragment does not, and the row rules still hold',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: notes.body declared with fullTextSearch, and the landing's search call
      // WHEN: Sam's key asks for q=silt as the landing shows, then Sam and Ines list the notes with q set to branches, bran, ranches, a quoted phrase and attachments
      // THEN: the culvert note for silt and the landing shows q=silt, the culvert note for the words, nothing for the fragment, and the offline note for Ines alone
      await expectFullTextSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-097: VEW-01 · the template adds a Notes page where a member browses the notes she may read in a grid, narrows them by tag, sorts and searches them, and reads each team by its name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the /notes page, signed-in members, reviewer and admin only
      // WHEN: Sam opens it, picks todo in the Tags facet, sorts on Title, drops the tag and searches footbridge
      // THEN: four rows with River survey named, two todo rows, the culvert first, and the team note whose body names the footbridge
      await expectNotesGrid(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-098: VEW-02 · a client reads the notes with their team nested in the same answer, and the landing gives that call',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam with his key, and the landing
      // WHEN: he lists the notes with expand=team, and the landing is read
      // THEN: a team note carries River survey under _expanded, a note with no team carries none, and the landing shows expand=team
      await expectTeamNestedInRead(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-VEW-REGRESSION: rows are browsed and queried as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-BACKEND-023: rows in the console', async () => {
        await expectRowsInTheConsole(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-098: the team nested in a read', async () => {
        await expectTeamNestedInRead(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-024: queries through the API', async () => {
        await expectQueryThroughTheApi(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-025: full-text search', async () => {
        await expectFullTextSearch(page, app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-097: the notes grid', async () => {
        await expectNotesGrid(page, app.url())
      })
    }
  )
})
