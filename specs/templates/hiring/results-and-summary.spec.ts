/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  QUIZ_SEND,
  MARC,
  SOFIA,
  apiAs,
  dataGrid,
  expectDrawerToShow,
  kpiCard,
  openedDrawer,
  recordRows,
  removeApplication,
  removeQuizAnswers,
  rowOpener,
  sendApplication,
  signIn,
  takeBaristaQuiz,
  useSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: results and summary (area VEW)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-002)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, VEW-01 to VEW-06, and
 * FRM-57 for the quiz scores the team reads
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-012 — VEW-01 */
async function expectApplicationsBrowsedAndOpened(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/application_responses`)
  await expect(page.getByRole('heading', { level: 1, name: 'Applications' })).toBeVisible()
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(8)

  // The Role filter of the toolbar keeps the applications for the role picked
  const toolbar = page.getByRole('group', { name: 'Application controls' })
  await toolbar.getByRole('combobox', { name: 'Role' }).click()
  await page.getByRole('option', { name: 'Kitchen porter', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(grid).not.toContainText('Noor Haddad')

  // A row opens the whole application in a drawer
  await rowOpener(grid, 'full_name', 'Amara Diallo').click()
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'Amara Diallo')
  await expectDrawerToShow(drawer, 'Referee email')
  await expect(page).toHaveURL(/[?&]record=/)
}

/** APP-TEMPLATE-HIRING-013 — VEW-02 */
async function expectSummaryCountsAndCharts(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()
  await expect(kpiCard(page, 'Applications')).toContainText('8')

  // The applications by role: a bar per role the seed holds, named on its axis
  const byRole = page.getByRole('region', { name: 'Applications by role' })
  await expect(byRole.locator('[data-component-type="chart"]')).toHaveCount(1)
  for (const role of ['Barista', 'Kitchen porter', 'Shift lead', 'Weekend server']) {
    await expect(byRole, role).toContainText(role)
  }

  // And what the referees said, Yes and Not sure
  const rehire = page.getByRole('region', { name: 'Would referees rehire' })
  await expect(rehire).toContainText('Yes')
  await expect(rehire).toContainText('Not sure')
}

/** APP-TEMPLATE-HIRING-014 — VEW-03 */
async function expectFormAnalyticsSection(page: Page, browser: Browser, url: string) {
  const applicant = { name: 'Eva Novak', email: 'eva.novak@mailbox.example' }
  try {
    // One application sent through the form
    const stranger = await browser.newContext()
    try {
      await sendApplication(await stranger.newPage(), url, applicant)
    } finally {
      await stranger.close()
    }
    await page.goto(`${url}/`)
    // The Summary reads the form's own analytics: what the form received, and how many completed
    const analytics = page.getByRole('region', { name: 'Form analytics' })
    await expect(analytics).toBeVisible()
    await expect(kpiCard(page, 'Applications received')).toContainText(/[1-9]/)
    await expect(kpiCard(page, 'Completion rate')).toBeVisible()
  } finally {
    await removeApplication(page.request, url, applicant.email)
  }
}

/** APP-TEMPLATE-HIRING-015 — VEW-04 */
async function expectDropOffByStep(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // How many applicants stop at each of the four steps of the application
  const dropOff = page.getByRole('region', { name: 'Drop-off by step' })
  await expect(dropOff.locator('[data-component-type="chart"]')).toHaveCount(1)
  for (const step of ['About you', 'The role', 'Your experience', 'A reference']) {
    await expect(dropOff, step).toContainText(step)
  }
}

/** APP-TEMPLATE-HIRING-016 — VEW-06 */
async function expectHiringResultsShared(browser: Browser, url: string): Promise<void> {
  const applicant = { name: 'Léa Fontaine', email: 'lea.fontaine@mailbox.example' }
  const results = `${url}/forms/application/results`
  const elise = await apiAs(url, ELISE)
  try {
    // One application sent through the form, as a Barista
    const stranger = await browser.newContext()
    try {
      await sendApplication(await stranger.newPage(), url, applicant)
    } finally {
      await stranger.close()
    }
    // Sofia, a café manager with the viewer role, reads the summary at the form's results address
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await signIn(page, url, SOFIA)
      const response = await page.goto(results)
      expect(response?.status()).toBe(200)
      // The applications counted by role, and no applicant's name or address
      await expect(page.locator('body')).toContainText('Barista')
      await expect(page.locator('body')).not.toContainText('Léa Fontaine')
      await expect(page.locator('body')).not.toContainText('mailbox.example')
    } finally {
      await context.close()
    }
    // The hiring team reads it too, and a visitor with no account is answered 404
    const marc = await apiAs(url, MARC)
    try {
      expect((await marc.get(results)).status()).toBe(200)
    } finally {
      await marc.dispose()
    }
    expect((await fetch(results)).status).toBe(404)
  } finally {
    await removeApplication(elise, url, applicant.email)
    await elise.dispose()
  }
}

/** APP-TEMPLATE-HIRING-122 — FRM-57 */
async function expectQuizScoresForTheTeam(page: Page, browser: Browser, url: string) {
  const asStranger = async (run: (stranger: Page) => Promise<void>) => {
    const context = await browser.newContext()
    try {
      await run(await context.newPage())
    } finally {
      await context.close()
    }
  }
  try {
    await asStranger(async (stranger) => {
      await takeBaristaQuiz(stranger, url, 'Quiz Taker')
      await expect(stranger.getByRole('button', { name: QUIZ_SEND })).toBeHidden()
    })
    // The hiring team reads each taker's score on a page of its own, beside her name
    await page.goto(`${url}/quiz-answers`)
    await expect(page.getByRole('heading', { level: 1, name: 'Quiz answers' })).toBeVisible()
    const row = page.getByRole('row').filter({ hasText: 'Quiz Taker' })
    await expect(row).toHaveCount(1)
    await expect(row.getByRole('cell', { name: '2', exact: true })).toBeVisible()
    // A café owner reads no quiz answer
    const sofia = await apiAs(url, SOFIA)
    try {
      const owner = await sofia.get(`${url}/quiz-answers`, { maxRedirects: 0 })
      expect(owner.status()).toBe(404)
    } finally {
      await sofia.dispose()
    }
  } finally {
    await removeQuizAnswers(page, url, 'Quiz Taker')
  }
}

test.describe('US-TEMPLATE-HIRING-002: Results and summary', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-012: VEW-01 · the Applications grid lists the eight applications, keeps those of the role picked and opens one in a drawer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Elise signed in
      // WHEN: she opens the Applications, picks Kitchen porter, then opens Amara Diallo
      // THEN: eight rows, then one, then the whole application in a drawer
      await expectApplicationsBrowsedAndOpened(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-013: VEW-02 · the Summary counts the applications and charts the answers worth counting, by role and by what the referees said',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Elise signed in
      // WHEN: she opens the Summary
      // THEN: 12 applications, a bar per role, and the referees' answers
      await expectSummaryCountsAndCharts(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-HIRING-014: VEW-03 · the template adds a Form analytics section to the Summary with the applications the form received and their completion rate, read from the form analytics',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, whose Summary declares a Form analytics section over the form analytics
      // WHEN: Eva Novak applies, and Elise opens the Summary
      // THEN: the applications received, counted, and the completion rate
      await expectFormAnalyticsSection(page, browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-HIRING-015: VEW-04 · the template adds a Drop-off by step chart to the Summary, how many applicants stop at each of the four steps',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose Summary declares a drop-off chart
      // WHEN: Elise opens the Summary
      // THEN: a chart naming the four steps of the application
      await expectDropOffByStep(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-016: VEW-06 · the template shares a summary of the applications by role at /forms/application/results with the café managers, accounts with the viewer role, and the hiring team, and with no visitor',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose results block names the viewer, member and admin roles, and Sofia Lind seeded as a viewer
      // WHEN: Léa Fontaine applies as a Barista, then Sofia, Marc and a visitor ask for the results
      // THEN: Sofia reads the applications by role with no name or address; Marc reads it too; the visitor gets 404
      await expectHiringResultsShared(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-122: FRM-57 · the template shows the hiring team each quiz taker with her score on a Quiz answers page, which a café owner cannot open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, where a /quiz-answers page for admins and members lists the quiz answers with their scores
      // WHEN: a stranger takes the quiz with two right answers out of three, then Elise opens Quiz answers and Sofia asks for it
      // THEN: one row for the taker reading 2 for Elise; 404 for Sofia
      await expectQuizScoresForTheTeam(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-VEW-REGRESSION: the results and the summary the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-122: quiz scores for the team', async () => {
        await expectQuizScoresForTheTeam(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-016: the results shared with the café managers', async () => {
        await expectHiringResultsShared(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-012: the Applications grid', async () => {
        await expectApplicationsBrowsedAndOpened(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-013: the Summary charts', async () => {
        await expectSummaryCountsAndCharts(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-HIRING-014 and 015
    }
  )
})
