/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  PRIYA,
  RESPONSES,
  SAM,
  apiAs,
  dataGrid,
  listRecords,
  recordBy,
  recordRows,
  removeRegistrations,
  sendRegistration,
  signIn,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: reading the responses (area VEW)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-002)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, VEW-01 to VEW-07
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

/** A figure card of the Summary. */
const kpiCard = (page: Page, label: string) =>
  page.locator('[data-component-type="kpi"]').filter({ hasText: label })

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-014 — VEW-01 */
async function expectSummaryAndOneResponse(page: Page, url: string): Promise<void> {
  // The Summary counts the responses as a whole
  await page.goto(`${url}/`)
  await expect(kpiCard(page, 'Registrations')).toContainText('7')
  await expect(kpiCard(page, 'On the waitlist')).toContainText('1')
  // One response opens in its drawer with every answer it holds
  const tomasz = await recordBy(page.request, url, RESPONSES, ['full_name', 'Tomasz Wrona'])
  await page.goto(`${url}/workshop_registration_responses?record=${tomasz.id}`)
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'Tomasz Wrona' })).toBeVisible()
  await expect(drawer.locator('[name="email"]')).toHaveValue(String(tomasz.fields['email']))
  await expect(drawer).toContainText('Hard of hearing')
}

/** APP-TEMPLATE-REGISTRATIONS-015 — VEW-02 */
async function expectChartsFollowTheResponses(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  for (const region of ['Registrations by track', 'Tool experience', 'Seats by session']) {
    await expect(page.getByRole('region', { name: region }), region).toBeVisible()
  }
  await expect(
    page.getByRole('region', { name: 'Registrations by track' }).locator('svg').first()
  ).toBeVisible()

  // A new response moves the figures on the next look
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const sent = await sendRegistration(url, {
    email: 'hana.okafor@mail.example',
    full_name: 'Hana Okafor',
    track: 'Electronics',
    session: session.id,
  })
  expect(sent.status).toBe(201)
  try {
    await page.reload()
    await expect(kpiCard(page, 'Registrations')).toContainText('8')
  } finally {
    await removeRegistrations(page.request, url, 'hana.okafor@mail.example')
  }
}

/** APP-TEMPLATE-REGISTRATIONS-016 — VEW-03 */
async function expectSheetOfResponses(page: Page, url: string): Promise<void> {
  // The responses land in a sheet of their own, one row per response
  await page.goto(`${url}/workshop_registration_responses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(7)
  // A member checks a person in on the sheet
  const priya = await apiAs(url, PRIYA)
  const row = await recordBy(priya, url, RESPONSES, ['full_name', 'Tomasz Wrona'])
  try {
    const checked = await priya.patch(`/api/tables/${RESPONSES}/records/${row.id}`, {
      data: { fields: { checked_in: true } },
    })
    expect(checked.status()).toBe(200)
  } finally {
    await priya.patch(`/api/tables/${RESPONSES}/records/${row.id}`, {
      data: { fields: { checked_in: row.fields['checked_in'] ?? false } },
    })
    await priya.dispose()
  }
}

/** APP-TEMPLATE-REGISTRATIONS-017 — VEW-04 */
async function expectResponsesExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/workshop_registration_responses`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Registration controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const csv = await readFile(String(await (await download).path()), 'utf8')
  for (const row of await listRecords(page.request, url, RESPONSES)) {
    expect(csv).toContain(String(row.fields['email']))
  }
}

/** APP-TEMPLATE-REGISTRATIONS-018 — VEW-06 */
async function expectAdminDeletesAResponse(page: Page, url: string): Promise<void> {
  const session = await workshopNamed(page.request, url, 'Woodworking basics · 21 Nov')
  await sendRegistration(url, {
    email: 'leif.berg@mail.example',
    full_name: 'Leif Berg',
    track: 'Woodworking',
    saw_experience: 'Some',
    chisel_experience: 'Some',
    router_experience: 'Some',
    session: session.id,
  })
  const row = await recordBy(page.request, url, RESPONSES, ['email', 'leif.berg@mail.example'])
  // A member is answered 404, the admin deletes it
  const priya = await apiAs(url, PRIYA)
  try {
    expect((await priya.delete(`/api/tables/${RESPONSES}/records/${row.id}`)).status()).toBe(404)
  } finally {
    await priya.dispose()
  }
  expect((await page.request.delete(`${url}/api/tables/${RESPONSES}/records/${row.id}`)).ok()).toBe(
    true
  )
  expect(await listRecords(page.request, url, RESPONSES)).toHaveLength(7)
}

/** APP-TEMPLATE-REGISTRATIONS-019 — VEW-05 */
async function expectPrintAll(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/workshop_registration_responses`)
  // An openPrint button is drawn as a link that opens the print document in a new tab
  const print = page
    .getByRole('group', { name: 'Registration actions' })
    .getByRole('link', { name: 'Print all (opens in a new tab)' })
  await expect(print).toHaveAttribute('target', '_blank')
  const [printTab] = await Promise.all([page.context().waitForEvent('page'), print.click()])
  await printTab.waitForLoadState()
  try {
    // The document of every registration, laid out for paper under its title
    expect(new URL(printTab.url()).pathname).toBe(`/api/tables/${RESPONSES}/print`)
    await expect(
      printTab.getByRole('heading', { level: 1, name: 'Workshop registrations' })
    ).toBeVisible()
    for (const name of ['Tomasz Wrona', 'Kwame Boateng', 'Marcus Hale']) {
      await expect(printTab.getByText(name).first(), name).toBeVisible()
    }
  } finally {
    await printTab.close()
  }
}

/** Five registrations, the fewest the public summary waits for before it shows figures. */
const RESULTS_RESPONDENTS = [
  { email: 'ana.reyes@mail.example', full_name: 'Ana Reyes', track: 'Electronics' },
  { email: 'ben.okafor@mail.example', full_name: 'Ben Okafor', track: 'Electronics' },
  { email: 'cleo.marsh@mail.example', full_name: 'Cleo Marsh', track: 'Electronics' },
  { email: 'dan.frey@mail.example', full_name: 'Dan Frey', track: 'Woodworking' },
  { email: 'edda.sol@mail.example', full_name: 'Edda Sol', track: 'Woodworking' },
] as const

/** APP-TEMPLATE-REGISTRATIONS-020 — VEW-07 */
async function expectPublicResults(page: Page, browser: Browser, url: string): Promise<void> {
  // The summary counts the answers sent through the form, never the seeded rows
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const woodworking = await workshopNamed(page.request, url, 'Woodworking basics · 21 Nov')
  for (const person of RESULTS_RESPONDENTS) {
    const tools =
      person.track === 'Woodworking'
        ? { saw_experience: 'Some', chisel_experience: 'Some', router_experience: 'Some' }
        : {}
    const sent = await sendRegistration(url, {
      ...person,
      ...tools,
      session: (person.track === 'Woodworking' ? woodworking : soldering).id,
    })
    expect(sent.status, person.email).toBe(201)
  }
  const visitor = await (await browser.newContext()).newPage()
  try {
    // A visitor with no account follows /results to the form's summary
    const opened = await visitor.goto(`${url}/results`)
    expect(opened?.status()).toBe(200)
    await expect(visitor).toHaveURL(/\/forms\/workshop-registration\/results$/)
    // Which counts the answers to the track question, one row per track
    const tracks = visitor.getByRole('region', { name: 'Which workshop would you like to join?' })
    await expect(tracks.getByRole('row', { name: /Electronics/ })).toBeVisible()
    await expect(tracks.getByRole('row', { name: /Woodworking/ })).toBeVisible()
  } finally {
    await visitor.context().close()
    for (const person of RESULTS_RESPONDENTS) {
      await removeRegistrations(page.request, url, person.email)
    }
  }
}

/** The key the spreadsheet's address carries, set in the environment of the booted copy. */
const FEED_KEY = 'riverside-spreadsheet-feed-key-2026-0123456789'

/** The keyed CSV address of the view kept for the spreadsheet. */
const feedPath = (key: string): string =>
  `/api/tables/${RESPONSES}/views/spreadsheet/feed.csv?key=${key}`

/** APP-TEMPLATE-REGISTRATIONS-064 — VEW-03 */
async function expectSpreadsheetFeed(url: string): Promise<void> {
  // The view chosen for the spreadsheet is published at a keyed address IMPORTDATA reads
  const feed = await fetch(`${url}${feedPath(FEED_KEY)}`)
  expect(feed.status).toBe(200)
  const csv = await feed.text()
  expect(csv).toContain('Tomasz Wrona')
  // It holds the columns that view chose, and leaves the accessibility notes out
  expect(csv).not.toContain('Hard of hearing')
  // A key the address no longer carries, as once the key is moved to unlink it, reads nothing
  expect((await fetch(`${url}${feedPath('x'.repeat(40))}`)).status).toBe(404)
}

/** APP-TEMPLATE-REGISTRATIONS-065 — VEW-06 */
async function expectAllResponsesDeletedAtOnce(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  const before = await listRecords(page.request, url, RESPONSES)
  const selection = (on: Page) => on.locator('[data-slot="data-table-bulk-actions"]')
  // Priya, a member, who checks every row is offered no Delete
  const priya = await (await browser.newContext()).newPage()
  try {
    await signIn(priya, url, PRIYA)
    await priya.goto(`${url}/workshop_registration_responses`)
    await priya.getByRole('checkbox', { name: 'Select all rows' }).click()
    await expect(selection(priya).getByRole('button', { name: 'Export selected' })).toBeVisible()
    await expect(selection(priya).getByRole('button', { name: 'Delete', exact: true })).toHaveCount(
      0
    )
  } finally {
    await priya.context().close()
  }
  // Sam checks every row and deletes them at once
  await page.goto(`${url}/workshop_registration_responses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(before.length)
  await page.getByRole('checkbox', { name: 'Select all rows' }).click()
  await expect(selection(page)).toContainText(`${before.length} selected`)
  await selection(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(selection(page)).toContainText(`Delete ${before.length} records?`)
  try {
    await selection(page).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => (await listRecords(page.request, url, RESPONSES)).length).toBe(0)
  } finally {
    // The registrations go back, so the other criteria read the seed
    await page.request.post(`${url}/api/tables/${RESPONSES}/records/batch/restore`, {
      data: { ids: before.map((row) => row.id) },
    })
  }
  expect(await listRecords(page.request, url, RESPONSES)).toHaveLength(before.length)
}

test.describe('US-TEMPLATE-REGISTRATIONS-002: Reading the responses', () => {
  const app = useSeededTemplate({ REGISTRATIONS_FEED_KEY: FEED_KEY })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-REGISTRATIONS-014: VEW-01 · the Summary counts the responses, and one response opens in its drawer with its answers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seven seeded registrations
      // WHEN: Sam opens the Summary, then the registration of Tomasz Wrona
      // THEN: the Summary counts seven, one waiting, and the drawer shows Tomasz with his email
      await expectSummaryAndOneResponse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-015: VEW-02 · the Summary charts the tracks, the tool experience and the seats, and a new response moves its figures',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Summary of the seeded registrations
      // WHEN: Sam reads it, then a stranger registers for the soldering session
      // THEN: the three regions are drawn, and the registrations read eight
      await expectChartsFollowTheResponses(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-016: VEW-03 · the responses land in a sheet of their own, where a member checks a person in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the registrations sheet
      // WHEN: Sam opens it, and Priya, a member, checks Tomasz in
      // THEN: the sheet holds seven rows, and the check-in is written
      await expectSheetOfResponses(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-017: VEW-04 · Export CSV above the sheet downloads every response',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seven registrations
      // WHEN: Sam presses Export CSV
      // THEN: the file carries the email of every registration
      await expectResponsesExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-018: VEW-06 · the admin deletes a response, which a member is answered 404 for',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a new registration from Leif Berg
      // WHEN: Priya asks to delete it, then Sam does
      // THEN: Priya is answered 404, and Sam's delete leaves seven
      await expectAdminDeletesAResponse(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-019: VEW-05 · the template adds a Print all button above the sheet that opens every registration in a print document',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the page header carries Print all over the All registrations view
      // WHEN: Sam presses it
      // THEN: a new tab opens the print document, titled, holding the seeded registrations
      await expectPrintAll(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-020: VEW-07 · the template publishes a summary of the answers at /results that a visitor with no account reads, the tracks counted',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the form declares its results and /results leads to them, and five registrations sent
      // WHEN: a visitor with no account follows /results
      // THEN: the form summary counts the answers to the track question, a row per track
      await expectPublicResults(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-064: VEW-03 · the template publishes a view of the registrations at a keyed address a spreadsheet links to, which a moved key unlinks',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a spreadsheet view carries a feed keyed by REGISTRATIONS_FEED_KEY
      // WHEN: the address is read with the key, then with another one
      // THEN: the CSV holds the registrations without the accessibility notes, and the other key reads 404
      await expectSpreadsheetFeed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-065: VEW-06 · the admin checks every response on the sheet and deletes them at once, which a member is not offered',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where the registrations grid lets its rows be checked
      // WHEN: Priya, then Sam, check every row, and Sam deletes them
      // THEN: Priya has no Delete, and Sam empties the sheet in one go (put back afterwards)
      await expectAllResponsesDeletedAtOnce(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-VEW-REGRESSION: the responses are read as a summary, a sheet and a file',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-REGISTRATIONS-019: the template adds a Print all button above the sheet', async () => {
        await expectPrintAll(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-064: the template publishes a view of the registrations at a', async () => {
        await expectSpreadsheetFeed(url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-065: the admin checks every response on the sheet and deletes', async () => {
        await expectAllResponsesDeletedAtOnce(page, browser, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-014: summary and one response', async () => {
        await expectSummaryAndOneResponse(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-015: charts that follow', async () => {
        await expectChartsFollowTheResponses(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-016: the sheet', async () => {
        await expectSheetOfResponses(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-017: Export CSV', async () => {
        await expectResponsesExported(page, url)
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-018: an admin deletes', async () => {
        await expectAdminDeletesAResponse(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-REGISTRATIONS-020 (a public summary needs the
      // registrations readable by everyone, which would open every row to strangers)
    }
  )
})
