/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  HUGO,
  INES,
  SEED_DAY,
  TIME_OFF_FORM,
  apiAs,
  dataGrid,
  kpiCard,
  openedDrawer,
  recordRows,
  removeWhere,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/** The reviewer the template adds, who reads every response and decides none (COL-01). */
const SARA = 'sara.lindqvist@meridian.example'

/**
 * E2E Tests for the staff-requests template: reading the requests (area VEW)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-002)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, VEW-01 to VEW-05
 *
 * Every row in scope is wired: each criterion asserts what the template does,
 * and the regression folds them.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-012 — VEW-01 */
async function expectResponsesCounted(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'Summary' })).toBeVisible()
  // How many requests wait on each form, and how many were decided
  await expect(kpiCard(page, 'Time off waiting')).toContainText('2')
  await expect(kpiCard(page, 'Equipment waiting')).toContainText('3')
  await expect(kpiCard(page, 'Time off decided, 30 days')).toBeVisible()
}

/** APP-TEMPLATE-STAFF-REQUESTS-013 — VEW-02 */
async function expectAnswersCharted(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // A chart of the answers of each form, and the average check score
  for (const region of [
    'Time off by type',
    'Equipment by item',
    'Decisions on time off',
    'Onboarding check results',
  ]) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }
  await expect(kpiCard(page, 'Average check score')).toContainText(/\d/)
}

/** APP-TEMPLATE-STAFF-REQUESTS-014 — VEW-03 */
async function expectOneResponseAtATime(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/time_off_responses`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)
  // One opens on its own, every answer shown
  await recordRows(grid)
    .filter({ hasText: 'Declined' })
    .first()
    .locator('td[data-field="requester"]')
    .click()
  const drawer = openedDrawer(page)
  await expect(drawer).toContainText('The audit runs that week.')
  // Its link reopens that one request
  await expect(page).toHaveURL(/[?&]record=/)
  await page.reload()
  await expect(openedDrawer(page)).toContainText('The audit runs that week.')
}

/**
 * Five time-off requests sent through the form, oldest first. The summary counts only
 * answers the form accepted (the seeded rows were never sent through it) and shows no
 * figure before five, so a criterion that reads it sends them first. Two of the notes
 * share the word Lisbon, which the summary then lists among the words used.
 */
const SENT_NOTES = [
  'Client workshop in Lisbon on the Monday.',
  'Flying back from Lisbon that morning.',
  'Training on the new expense tool.',
  'Moving flat, the boxes arrive early.',
  'School play in the afternoon, back by four.',
] as const

async function sendFiveRequests(url: string): Promise<void> {
  const hugo = await apiAs(url, HUGO)
  try {
    for (const note of SENT_NOTES) {
      const sent = await hugo.post('/api/forms/time-off/submissions', {
        data: {
          team: 'Engineering',
          leave_type: 'Training day',
          start_date: SEED_DAY,
          end_date: SEED_DAY,
          note,
        },
      })
      expect(sent.status(), note).toBe(201)
    }
  } finally {
    await hugo.dispose()
  }
}

async function removeFiveRequests(url: string): Promise<void> {
  const ines = await apiAs(url, INES)
  try {
    for (const note of SENT_NOTES) {
      await removeWhere(ines, url, 'time_off_responses', ['note', note])
    }
  } finally {
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-015 — VEW-04 */
async function expectSummaryShared(url: string): Promise<void> {
  // Sara, a reviewer, opens the shared summary of the time-off answers by its link, once
  // enough answers were sent for it to show its figures
  await sendFiveRequests(url)
  const sara = await apiAs(url, SARA)
  try {
    const shared = await sara.get(`${TIME_OFF_FORM}/results`)
    expect(shared.status()).toBe(200)
    const html = await shared.text()
    expect(html).toContain('What kind of leave?')
    expect(html).toContain('Training day')
    // A summary counts answers: it names nobody who asked
    expect(html).not.toContain('Hugo Brandt')
    expect(html).not.toContain('Kofi Mensah')
  } finally {
    await sara.dispose()
    await removeFiveRequests(url)
  }
  // A member the summary is not shared with finds no summary there, as for an unknown form
  const hugo = await apiAs(url, HUGO)
  try {
    const refused = await hugo.get(`${TIME_OFF_FORM}/results`)
    const unknown = await hugo.get('/forms/no-such-form/results')
    expect(refused.status()).toBe(404)
    expect(refused.status()).toBe(unknown.status())
  } finally {
    await hugo.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-016 — VEW-05 */
async function expectRequestPrinted(page: Page, url: string): Promise<void> {
  // Ines prints every time-off response from the responses page. An openPrint action is
  // drawn as a link that opens the print document in a new tab, in the page header's
  // actions (the library toolbar keeps its own buttons)
  await page.goto(`${url}/time_off_responses`)
  const print = page
    .getByRole('group', { name: 'Time-off actions' })
    .getByRole('link', { name: 'Print the responses (opens in a new tab)' })
  await expect(print).toHaveAttribute('target', '_blank')
  const [printed] = await Promise.all([page.context().waitForEvent('page'), print.click()])
  await printed.waitForLoadState()
  // A print document of the answers, one response per page
  const address = new URL(printed.url())
  expect(address.pathname).toMatch(/^\/api\/tables\/[^/]+\/print$/)
  expect(address.searchParams.get('layout')).toBe('records')
  expect(address.searchParams.get('onePerPage')).toBe('true')
  const records = printed.locator('[data-print-record]')
  await expect(records).toHaveCount(6)
  // Each response its questions and answers, the declined one with its reason
  await expect(records.filter({ hasText: 'The audit runs that week.' })).toHaveCount(1)
  await expect(printed.getByRole('button', { name: 'Print', exact: true })).toBeVisible()
  await printed.close()
}

/**
 * Three refreshers, oldest first, each with a comment on what to explain better. The
 * refresher's summary waits for three answers, counts only those the form accepted, and
 * lists the newest comments as written (its table names nobody).
 */
const REFRESHER_COMMENTS = [
  'The laptop hand-back steps, please.',
  'Where the client drive lives on a Mac.',
  'Who approves leave when the manager is away.',
] as const

/**
 * Hugo sends the refresher three times from its page. It is timed: its submission must
 * carry the signed start the page's script sends, so it is answered in the browser.
 */
async function sendThreeRefreshers(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  for (const comment of REFRESHER_COMMENTS) {
    await page.goto(`${url}/forms/security-refresher`)
    // Its lockdown start screen keeps the questions behind Start the quiz
    await page.getByRole('button', { name: 'Start the quiz' }).click()
    for (const [label, answer] of [
      ['Who approves your time off?', 'Your manager'],
      ['Where do you ask for a new laptop?', 'The equipment request form'],
      ['What do you do with a laptop you no longer use?', 'Keep it as a spare'],
      ['Where may client files be stored?', 'The company drive'],
    ] as const) {
      await page
        .getByRole('radiogroup', { name: label })
        .getByRole('radio', { name: answer })
        .check()
    }
    await page
      .getByRole('textbox', { name: 'Anything you would like explained better?' })
      .fill(comment)
    await page.getByRole('button', { name: 'Send my answers' }).click()
    await expect(page.getByRole('heading', { name: 'Your answers are in' })).toBeVisible()
  }
}

async function removeThreeRefreshers(url: string): Promise<void> {
  const ines = await apiAs(url, INES)
  try {
    for (const comment of REFRESHER_COMMENTS) {
      await removeWhere(ines, url, 'security_refresher_responses', ['unclear', comment])
    }
  } finally {
    await ines.dispose()
  }
}

/** APP-TEMPLATE-STAFF-REQUESTS-062 — VEW-02 */
async function expectTextAnswersSummarised(page: Page, url: string): Promise<void> {
  await sendFiveRequests(url)
  try {
    // Sara, a reviewer, reads the time-off summary: the words the notes use. The notes
    // themselves are not listed, since a member reads only her own requests
    await signIn(page, url, SARA)
    await page.goto(`${url}${TIME_OFF_FORM}/results`)
    const note = page.getByRole('region', { name: 'Anything your manager should know?' })
    // The words used in at least two answers: Lisbon, written in two of them (which words
    // qualify is the platform's rule, proven by its own results specs)
    const words = note.getByRole('list', { name: 'Words used in at least two answers' })
    await expect(words.locator('[data-word="lisbon"]')).toHaveCount(1)
    await expect(note.getByRole('list', { name: 'Latest answers' })).toHaveCount(0)
  } finally {
    await removeFiveRequests(url)
  }
  try {
    await sendThreeRefreshers(page, url)
    // On the refresher's summary, whose answers name nobody, she reads the newest comments
    // as written, newest first, and the share of right answers to each question
    await signIn(page, url, SARA)
    await page.goto(`${url}/forms/security-refresher/results`)
    const comments = page.getByRole('region', { name: 'Anything you would like explained better?' })
    await expect(
      comments.getByRole('list', { name: 'Latest answers' }).getByRole('listitem').first()
    ).toHaveText(REFRESHER_COMMENTS[2])
    await expect(
      page.getByRole('region', { name: 'What do you do with a laptop you no longer use?' })
    ).toContainText('Answered correctly')
  } finally {
    await removeThreeRefreshers(url)
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-002: Reading the requests', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-012: VEW-01 · the Summary counts the requests waiting on each form and those decided',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines, the manager, on the Summary
      // WHEN: it loads
      // THEN: 2 time-off and 3 equipment requests waiting, and the decided ones counted
      await expectResponsesCounted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-013: VEW-02 · the Summary charts the answers of each form and averages the check score',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines on the Summary
      // WHEN: it loads
      // THEN: four charts and the average score
      await expectAnswersCharted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-014: VEW-03 · the manager opens one request on its own from the responses grid, every answer shown, and its link reopens it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines on the time-off responses
      // WHEN: she opens the declined request, then reloads its link
      // THEN: the request with its reason, both times
      await expectOneResponseAtATime(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-015: VEW-04 · the template shares the summary of the time-off answers with the reviewers, who read it by its link at /forms/time-off/results, naming nobody, while a member finds none',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the time-off form declares results with the reviewer role as audience, and five requests sent through it
      // WHEN: Sara, a reviewer, then Hugo, a member, open /forms/time-off/results
      // THEN: Sara reads the summary of the kinds of leave with no name in it, Hugo gets the 404 of an unknown form
      await expectSummaryShared(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-016: VEW-05 · the template adds Print the responses to the time-off actions, opening a print document of every response in a new tab, one per page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the Time-off actions group carries an openPrint action with layout records and onePerPage
      // WHEN: Ines follows Print the responses
      // THEN: a print document opens in a new tab with the six responses, one per page, each its questions and answers
      await expectRequestPrinted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-062: VEW-02 · the results the reviewers read list the words the time-off notes share, and the newest comments of the security refresher as written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the time-off results summarise the note and the refresher results list its comment question's latest answers; five requests and three refreshers sent through the forms
      // WHEN: Sara, a reviewer, opens /forms/time-off/results, then /forms/security-refresher/results
      // THEN: Lisbon, in two notes, is among the words used and no note is listed; the newest refresher comment heads the latest answers, and each question shows its share answered correctly
      await expectTextAnswersSummarised(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-VEW-REGRESSION: the responses are counted, charted and read one at a time',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(420_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-012: responses counted', async () => {
        await expectResponsesCounted(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-013: answers charted', async () => {
        await expectAnswersCharted(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-014: one response at a time', async () => {
        await expectOneResponseAtATime(page, url)
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-016: the responses printed', async () => {
        await expectRequestPrinted(page, url)
      })

      // The two steps below send requests through the forms and remove them after
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-015: the summary shared with the reviewers', async () => {
        await expectSummaryShared(url)
      })

      // Last: it signs Hugo, then Sara, in on this page
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-062: the text answers summarised', async () => {
        await expectTextAnswersSummarised(page, url)
      })
    }
  )
})
