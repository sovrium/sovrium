/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { devices } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  INTAKE,
  SEED_CLOCK,
  TOMAS,
  activeStep,
  answerAboutYou,
  closeOptionList,
  dataGrid,
  islandReady,
  kpiCard,
  nextTo,
  pickChoice,
  recordRows,
  removeIntakesOf,
  signIn,
  useSeededTemplate,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: views, reports and finding intakes (area VEW)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-003)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, VEW-01 to VEW-07
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. The calendar criterion pins the browser clock to the
 * seed day.
 */

const toolbar = (page: Page) => page.getByRole('group', { name: 'Intake controls' })

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-017 — VEW-01 */
async function expectTablesAndCalendar(page: Page, url: string): Promise<void> {
  // The intakes as a table
  await page.goto(`${url}/patient_intake_responses`)
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
  // The visits as a table
  await page.goto(`${url}/appointments`)
  await expect(recordRows(dataGrid(page))).toHaveCount(4)
  // And as a weekly calendar, opened on the seed week
  await page.clock.setFixedTime(SEED_CLOCK)
  await page.goto(`${url}/appointments/calendar`)
  const calendar = page.locator('[data-component-type="event-calendar"]')
  // The seed week's range, in the app's English (British: 9 – 15 Nov 2026; American: Nov 9 – 15, 2026)
  await expect(calendar).toContainText(/9 – 15 Nov 2026|Nov 9 – 15, 2026/)
  await expect(calendar).toContainText('Lucas Moreau')
}

/** APP-TEMPLATE-CLIENT-INTAKE-018 — VEW-02 */
async function expectFilterAndSearch(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/patient_intake_responses`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)
  // The Status filter keeps the intakes of the status picked
  const status = toolbar(page).getByRole('combobox', { name: 'Status' })
  // Opened again only if the first press landed before the toolbar could answer it
  await expect(async () => {
    if ((await page.getByRole('option', { name: 'Approved', exact: true }).count()) === 0) {
      await status.click()
    }
    await expect(page.getByRole('option', { name: 'Approved', exact: true })).toBeVisible({
      timeout: 3000,
    })
  }).toPass({ timeout: 30_000 })
  await page.getByRole('option', { name: 'Approved', exact: true }).click()
  await closeOptionList(page, status)
  await expect(recordRows(grid)).toHaveCount(2)
  // Searching finds an intake by name
  await page.goto(`${url}/patient_intake_responses`)
  await toolbar(page).getByRole('searchbox', { name: 'Search intakes' }).fill('Okonkwo')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).toContainText('Ruth Okonkwo')
}

/** APP-TEMPLATE-CLIENT-INTAKE-019 — VEW-03 */
async function expectGroupedTabs(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/patient_intake_responses`)
  const views = page.getByRole('group', { name: 'Views' })
  const grid = dataGrid(page)
  // By status: a group per status, each with its count
  await expect(async () => {
    await views.getByRole('button', { name: 'By status', exact: true }).click()
    await expect(grid).toContainText('Approved (2)', { timeout: 3000 })
  }).toPass({ timeout: 30_000 })
  await expect(grid).toContainText('Waiting for review (3)')
  // By practitioner groups them under the practitioner assigned
  await views.getByRole('button', { name: 'By practitioner', exact: true }).click()
  await expect(grid).toContainText('Amara Osei')
}

/** APP-TEMPLATE-CLIENT-INTAKE-020 — VEW-04 */
async function expectSummaryReport(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
  await expect(kpiCard(page, 'Intakes')).toHaveText(/^\s*Intakes\s*6\s*$/)
  // A chart by reason and a chart by status
  for (const region of ['Intakes by reason', 'Intakes by status']) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }
  await expect(page.getByRole('region', { name: 'Intakes by reason' })).toContainText(
    'Physiotherapy'
  )
}

/** APP-TEMPLATE-CLIENT-INTAKE-021 — VEW-06 */
async function expectIntakesExported(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/patient_intake_responses`)
  await islandReady(page, 'table')
  const download = page.waitForEvent('download')
  await toolbar(page).getByRole('button', { name: 'Export CSV' }).click()
  const file = await download
  const csv = await readFile((await file.path()) ?? '', 'utf8')
  // A row per intake under a header of the questions
  const lines = csv.trim().split(/\r?\n/)
  expect(lines[0]).toContain('full_name')
  expect(lines).toHaveLength(7)
  expect(csv).toContain('Leila Haddad')
}

/** The line printed at the top of the Summary on paper, and never shown on screen. */
const PRINTED_HEADING = 'Brightwell Clinic · Summary of the intakes'

/** Every call the page's stubbed `window.print` saw: how many charts had drawn when it ran. */
const printCalls = (page: Page): Promise<readonly number[]> =>
  page.evaluate(() => (window as unknown as { __printCalls?: number[] }).__printCalls ?? [])

/** APP-TEMPLATE-CLIENT-INTAKE-022 — VEW-05 */
async function expectSummaryPrintedAndShared(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  // No printer in a test: window.print is replaced, before the page runs, by a stub
  // that records each call and how many charts had drawn at that moment
  await page.addInitScript(() => {
    const calls: number[] = []
    Object.assign(window, { __printCalls: calls })
    window.print = () => {
      calls.push(document.querySelectorAll('[data-component-type="chart"] svg').length)
    }
  })
  await page.goto(`${url}/`)
  const regions = ['Intakes by reason', 'Intakes by status']
  for (const region of regions) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"] svg')
    ).toBeVisible()
  }

  // Download PDF prints the page through the browser's print, whose Save as PDF is the PDF
  const download = page.getByRole('button', { name: 'Download PDF', exact: true })
  // Pressed again only if a press landed before the page could answer it
  await expect(async () => {
    if ((await printCalls(page)).length === 0) await download.click()
    expect((await printCalls(page)).length).toBeGreaterThan(0)
  }).toPass({ timeout: 30_000 })
  // It starts once both charts have drawn, so both are on the paper
  expect((await printCalls(page))[0]).toBeGreaterThanOrEqual(2)

  // On paper: the printed heading, the figures and the two charts; no sidebar, no buttons
  await expect(page.getByText(PRINTED_HEADING)).toBeHidden()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText(PRINTED_HEADING)).toBeVisible()
  await expect(kpiCard(page, 'Intakes')).toHaveText(/^\s*Intakes\s*6\s*$/)
  for (const region of regions) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]')
    ).toBeVisible()
  }
  await expect(download).toBeHidden()
  await expect(page.getByRole('navigation').first()).toBeHidden()
  await page.emulateMedia({ media: 'screen' })

  // Shared by link: Copy link puts the Summary's own address on the clipboard
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await expect(async () => {
    await page.getByRole('button', { name: 'Copy link', exact: true }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).not.toBe('')
  }).toPass({ timeout: 30_000 })
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(new URL(copied).pathname).toBe('/')
  // And that address opens the same report for a teammate who signs in
  const teammate = await browser.newContext()
  try {
    const tomas = await teammate.newPage()
    await signIn(tomas, url, TOMAS)
    await tomas.goto(`${url}${new URL(copied).pathname}`)
    await expect(kpiCard(tomas, 'Intakes')).toHaveText(/^\s*Intakes\s*6\s*$/)
  } finally {
    await teammate.close()
  }
}

/** A day either side of now, the range every analytics read below asks for. */
const analyticsRange = (): string => {
  const day = 86_400_000
  const from = new Date(Date.now() - day).toISOString()
  const to = new Date(Date.now() + day).toISOString()
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
}

/** APP-TEMPLATE-CLIENT-INTAKE-023 — VEW-07 */
async function expectIntakeAnalytics(page: Page, browser: Browser, url: string): Promise<void> {
  const email = 'hana.sato@mailbox.example'
  // A patient opens the intake on her phone and sends it
  const phone = await browser.newContext({ ...devices['iPhone 13'] })
  try {
    await sendCheckUpIntake(await phone.newPage(), url, { name: 'Hana Sato', email })
  } finally {
    await phone.close()
  }
  try {
    // The app's own analytics count the views of the intake's page
    await expect
      .poll(
        async () => {
          const read = await page.request.get(`${url}/api/analytics/pages?${analyticsRange()}`)
          const body = (await read.json()) as {
            readonly pages?: readonly { readonly path: string; readonly pageViews: number }[]
          }
          return body.pages?.find((p) => p.path === INTAKE)?.pageViews ?? 0
        },
        { timeout: 20_000 }
      )
      .toBeGreaterThan(0)
    // The intake's own submissions, the other half of its conversion
    const sent = await page.request.get(
      `${url}/api/analytics/overview?${analyticsRange()}&event_type=form_submission&event_name=patient-intake`
    )
    expect(sent.status()).toBe(200)
    const overview = (await sent.json()) as { readonly summary: { readonly pageViews: number } }
    expect(overview.summary.pageViews).toBeGreaterThan(0)
    // And the devices it was opened on, the phone among them
    const read = await page.request.get(`${url}/api/analytics/devices?${analyticsRange()}`)
    const devicesSeen = (await read.json()) as {
      readonly deviceTypes: readonly { readonly name: string; readonly count: number }[]
    }
    expect(devicesSeen.deviceTypes.some((d) => /mobile/i.test(d.name) && d.count > 0)).toBe(true)
  } finally {
    await removeIntakesOf(page.request, url, email)
  }
}

/** A patient on a check-up: the shortest walk through the intake, sent. */
async function sendCheckUpIntake(
  page: Page,
  url: string,
  patient: { readonly name: string; readonly email: string }
): Promise<void> {
  await answerAboutYou(page, url, patient)
  await pickChoice(page, 'reason', 'General check-up')
  await activeStep(page)
    .getByRole('checkbox', { name: /treated at Brightwell before/ })
    .check()
  await nextTo(page, 'before-visit')
  await activeStep(page).getByRole('button', { name: 'Send my intake' }).click()
  await expect(page.getByRole('heading', { name: 'Thank you, your intake is in' })).toBeVisible()
}

/** APP-TEMPLATE-CLIENT-INTAKE-101 — VEW-03 */
async function expectColouredTags(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/patient_intake_responses`)
  const grid = dataGrid(page)
  // Each intake carries its tags, each tag a badge of its own colour
  const callBack = grid.getByText('Call back', { exact: true }).first()
  const xray = grid.getByText('X-ray needed', { exact: true }).first()
  await expect(callBack).toBeVisible()
  await expect(xray).toBeVisible()
  const paint = (badge: typeof callBack) =>
    badge.evaluate((element) => getComputedStyle(element).backgroundColor)
  expect(await paint(callBack)).not.toBe(await paint(xray))
  // The Call back tab keeps the intakes tagged so, and only those
  await page
    .getByRole('group', { name: 'Views' })
    .getByRole('button', { name: 'Call back', exact: true })
    .click()
  await expect(recordRows(grid)).toHaveCount(3)
  for (const row of await recordRows(grid).all()) {
    await expect(row).toContainText('Call back')
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-003: Views, reports and finding intakes', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-017: VEW-01 · the intakes read as a table, and the visits as a table and as a weekly calendar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Ines signed in, the clock on the seed day
      // WHEN: she opens All intakes, Appointments and the Calendar
      // THEN: six intakes, four visits, and the seed week on the calendar
      await expectTablesAndCalendar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-018: VEW-02 · the Status filter above the intakes keeps those of the status picked, and the search finds an intake by name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes
      // WHEN: Ines picks Approved, then searches Okonkwo
      // THEN: two intakes, then Ruth Okonkwo alone
      await expectFilterAndSearch(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-019: VEW-03 · the intakes group by status and by practitioner, each group with its count',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes
      // WHEN: Ines switches to By status, then By practitioner
      // THEN: Approved (2), Waiting for review (3), and a group per practitioner
      await expectGroupedTabs(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-020: VEW-04 · the Summary reports four figures, a chart by reason and a chart by status',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template
      // WHEN: Ines opens the Summary
      // THEN: four figures, 6 intakes, and the two charts
      await expectSummaryReport(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-021: VEW-06 · Export CSV above the intakes downloads every intake, a row each',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes
      // WHEN: Ines presses Export CSV
      // THEN: a CSV of six rows under a header
      await expectIntakesExported(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-022: VEW-05 · the template prints the Summary from a Download PDF button, its figures and charts on paper without the sidebar, and shares it by a Copy link button whose address opens the same report for a teammate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the Summary, which declares a Download PDF button printing the page, a print-only heading and a Copy link button
      // WHEN: Ines presses Download PDF, the page is read in print media, then she copies the link and Tomas opens it
      // THEN: one print once both charts have drawn; on paper the heading, the figures and the charts, no sidebar and no button; the Summary's address, opening for Tomas
      await expectSummaryPrintedAndShared(page, browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-CLIENT-INTAKE-023: VEW-07 · the template turns on the app own analytics, so the intake page views, its submissions and the devices it was opened on are counted for the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares analytics; Ines signed in as the admin
      // WHEN: a patient opens the intake on a phone and sends it
      // THEN: the intake's page counted among the page views, its submission counted, and a mobile device in the breakdown
      await expectIntakeAnalytics(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-101: VEW-03 · the template tags the intakes, each tag a badge of its own colour, and a Call back tab keeps the intakes tagged Call back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six intakes, where the template declares a tags field with coloured options and seeds three intakes tagged Call back
      // WHEN: Ines reads All intakes, then switches to the Call back tab
      // THEN: two tags in two colours, then three intakes, each tagged Call back
      await expectColouredTags(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-VEW-REGRESSION: the views, the report and the ways of finding intakes the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-018: filter and search', async () => {
        await expectFilterAndSearch(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-019: grouped views', async () => {
        await expectGroupedTabs(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-020: the Summary report', async () => {
        await expectSummaryReport(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-021: the CSV export', async () => {
        await expectIntakesExported(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-101: coloured tags', async () => {
        await expectColouredTags(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-022: the Summary printed and shared', async () => {
        await expectSummaryPrintedAndShared(page, browser, url)
      })

      // Last: it pins the page clock
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-017: tables and the calendar', async () => {
        await expectTablesAndCalendar(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-CLIENT-INTAKE-023
    }
  )
})
