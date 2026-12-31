/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  activeStep,
  choiceTrigger,
  linkedId,
  listRecords,
  nextTo,
  openApplicationForm,
  pickAvailability,
  pickChoice,
  pressSend,
  recordBy,
  removeApplication,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: repeated rows of answers (area FRM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-014)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, FRM-18
 *
 * This file holds the rows asked several times in one application. Each criterion asserts what the
 * template does, and the regression replays them all. Every stranger answers in a fresh browser
 * context: no session, no draft.
 */

const APPLICANT = 'ines.marques@mailbox.example'

/** Run `run` in a fresh browser context, as a stranger with no session. */
async function asStranger(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

/** Answer the application's first two steps, up to the experience step. */
async function reachExperienceStep(page: Page, url: string): Promise<void> {
  await openApplicationForm(page, url, '?role=Barista')
  const step = activeStep(page)
  await expect(page.locator('[data-step="you"][data-step-active="true"]')).toBeVisible()
  await step.locator('[name="full_name"]').fill('Ines Marques')
  await step.locator('[name="email"]').fill(APPLICANT)
  await step.locator('input[type="file"][name="cv"]').setInputFiles({
    name: 'cv.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
  })
  await nextTo(page, 'role')
  if ((await choiceTrigger(page, 'role').innerText()).trim() === '') {
    await pickChoice(page, 'role', 'Barista')
  }
  await pickAvailability(page, ['Weekends'])
  await nextTo(page, 'experience')
}

/** Delete the past jobs linked to the applicant's application, then the application itself. */
async function removePastJobsAndApplication(admin: Page, url: string): Promise<void> {
  const application = (await listRecords(admin.request, url, 'application_responses')).find(
    (row) => row.fields['email'] === APPLICANT
  )
  if (application !== undefined) {
    for (const job of await listRecords(admin.request, url, 'past_jobs')) {
      if (linkedId(job.fields['application']) === String(application.id))
        await admin.request.delete(`${url}/api/tables/past_jobs/records/${job.id}`)
    }
  }
  await removeApplication(admin.request, url, APPLICANT)
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-108 — FRM-18 */
async function expectPastJobsAsRows(admin: Page, browser: Browser, url: string): Promise<void> {
  try {
    await asStranger(browser, async (page) => {
      await reachExperienceStep(page, url)
      // The experience step asks for past jobs as rows, the first one drawn
      const first = activeStep(page).getByRole('group', { name: 'Past job 1' })
      await first.getByRole('textbox', { name: 'Employer' }).fill('Bar do Norte')
      await first.getByRole('textbox', { name: 'Role' }).fill('Barista')
      await first.getByRole('spinbutton', { name: 'Years' }).fill('2')
      // A second row is added, and the focus moves into it
      await activeStep(page).getByRole('button', { name: 'Add a past job' }).click()
      const second = activeStep(page).getByRole('group', { name: 'Past job 2' })
      await expect(second.getByRole('textbox', { name: 'Employer' })).toBeFocused()
      await second.getByRole('textbox', { name: 'Employer' }).fill('Padaria Lisboa')
      await second.getByRole('textbox', { name: 'Role' }).fill('Counter assistant')
      await second.getByRole('spinbutton', { name: 'Years' }).fill('1')
      await nextTo(page, 'reference')
      await activeStep(page).locator('[name="referee_name"]').fill('Paulo Reis')
      await activeStep(page).locator('[name="referee_email"]').fill('paulo.reis@barnorte.example')
      await pressSend(page, 'Send my application')
      await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    })
    // Each row is a past job of its own, linked to the application
    const application = await recordBy(admin.request, url, 'application_responses', [
      'email',
      APPLICANT,
    ])
    const jobs = (await listRecords(admin.request, url, 'past_jobs')).filter(
      (job) => linkedId(job.fields['application']) === String(application.id)
    )
    expect(jobs.map((job) => job.fields['employer']).toSorted()).toEqual([
      'Bar do Norte',
      'Padaria Lisboa',
    ])
  } finally {
    await removePastJobsAndApplication(admin, url)
  }
}

test.describe('US-TEMPLATE-HIRING-014: Repeated rows of answers', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-108: FRM-18 · the template asks for past jobs on the experience step as rows of an employer, a role and the years, a row added with Add a past job, and keeps each row as a past job linked to the application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, its past_jobs table linked to the applications and asked on the experience step as a repeating group
      // WHEN: a stranger fills one past job, adds a second, and sends the application
      // THEN: two past jobs are stored, each linked to her application
      await expectPastJobsAsRows(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-ROWS-REGRESSION: the application keeps every row of answers it asks for',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-HIRING-108: past jobs as rows', async () => {
        await expectPastJobsAsRows(page, browser, app.url())
      })
    }
  )
})
