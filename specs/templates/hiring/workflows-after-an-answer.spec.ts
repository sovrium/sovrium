/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ELISE,
  applicationFields,
  createRecord,
  linkKeyAs,
  linkedId,
  listRecords,
  recordBy,
  removeApplication,
  setStage,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: workflows after an answer (area AUT)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-005)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, AUT-01 to AUT-04
 *
 * Each criterion asserts what the template's automations do, and the regression
 * folds each one.
 * No mail server is set: the reference request is read from the server log.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-063 — AUT-01 */
async function expectApplicationAddsCandidate(page: Page, url: string): Promise<void> {
  const email = 'leon.martins@mailbox.example'
  try {
    // An application that arrives through the API, not the form
    const application = await createRecord(
      page.request,
      url,
      'application_responses',
      applicationFields(email, { full_name: 'Léon Martins', role: 'Weekend server' })
    )
    // Becomes a New candidate, linked to it
    await expect
      .poll(
        async () => {
          const added = (await listRecords(page.request, url, 'candidates')).find(
            (r) => r.fields['email'] === email
          )
          return added === undefined
            ? null
            : {
                stage: added.fields['stage'],
                role: added.fields['role'],
                application: linkedId(added.fields['application']),
              }
        },
        { timeout: 30_000 }
      )
      .toEqual({ stage: 'New', role: 'Weekend server', application: String(application.id) })
  } finally {
    await removeApplication(page.request, url, email)
  }
}

/** APP-TEMPLATE-HIRING-064 — AUT-02 */
async function expectReferenceOnlyAtReferenceCheck(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const hugo = await recordBy(page.request, url, 'candidates', ['full_name', 'Hugo Lambert'])
  try {
    // Hugo moves from Interview to Offer: the filter stops the run, no email is written
    await setStage(page.request, url, hugo.id, 'Offer')
    await page.waitForTimeout(3000)
    expect(output()).not.toContain('A reference for Hugo Lambert')

    // Moved back to Reference check, the email to his referee is written
    await setStage(page.request, url, hugo.id, 'Reference check')
    await expect
      .poll(() => output().includes('A reference for Hugo Lambert'), { timeout: 30_000 })
      .toBe(true)
  } finally {
    await setStage(page.request, url, hugo.id, 'Interview')
  }
}

/** APP-TEMPLATE-HIRING-065 — AUT-03 */
async function expectWelcomeAwaitsApproval(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const tomas = await recordBy(page.request, url, 'candidates', ['full_name', 'Tomás Ferreira'])
  const welcome = 'Welcome to Harbor & Co, Tomás Ferreira'
  const answer = await createRecord(page.request, url, 'offer_acceptance_responses', {
    candidate: tomas.id,
    link_token: await linkKeyAs(page.request, url, 'Tomás Ferreira', 'offer-acceptance'),
    decision: 'Accept',
    start_date: '2026-12-01',
    uniform_size: 'M',
    signed_name: 'Tomás Ferreira',
  })
  try {
    // The welcome to the new hire waits for an admin: a request is open, and no email has gone
    const pending = async () => {
      const response = await page.request.get(`${url}/api/automations/approvals?status=pending`)
      const body = (await response.json()) as {
        approvals?: readonly { approvalId: string; runId: string; message: string }[]
      }
      return (body.approvals ?? []).find((a) => a.message.includes('Tomás Ferreira'))
    }
    await expect.poll(async () => (await pending()) !== undefined, { timeout: 30_000 }).toBe(true)
    expect(output()).not.toContain(welcome)
    // Elise approves it, and the welcome goes
    const request = await pending()
    const approved = await page.request.post(
      `${url}/api/automations/runs/${request?.runId}/approvals/${request?.approvalId}/approve`
    )
    expect(approved.ok()).toBe(true)
    await expect.poll(() => output().includes(welcome), { timeout: 30_000 }).toBe(true)
  } finally {
    await page.request.delete(`${url}/api/tables/offer_acceptance_responses/records/${answer.id}`)
    await setStage(page.request, url, tomas.id, 'Offer')
  }
}

/** APP-TEMPLATE-HIRING-066 — AUT-04 */
async function expectInterviewTask(page: Page, url: string): Promise<void> {
  const lena = await recordBy(page.request, url, 'candidates', ['full_name', 'Lena Vogt'])
  try {
    // Lena reaches Interview: her interviewer gets a task to prepare it
    await setStage(page.request, url, lena.id, 'Interview')
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'tasks')).some((t) =>
            String(t.fields['title']).includes('Prepare the interview with Lena Vogt')
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await setStage(page.request, url, lena.id, 'Screening')
  }
}

test.describe('US-TEMPLATE-HIRING-005: Workflows after an answer', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-063: AUT-01 · an application, however it arrives, adds its candidate to the pipeline as New, linked to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template
      // WHEN: an application arrives through the API
      // THEN: a New candidate for the same role, linked to the application
      await expectApplicationAddsCandidate(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-064: AUT-02 · the reference request goes only when a candidate reaches Reference check, a move to Offer sends nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Hugo Lambert at Interview, no mail server
      // WHEN: he moves to Offer, then to Reference check
      // THEN: nothing is written for Offer, the reference email is for Reference check
      await expectReferenceOnlyAtReferenceCheck(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-065: AUT-03 · the template waits for an admin to approve each accepted offer before the welcome email goes to the new hire',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a workflow asks an admin to approve the welcome of each accepted offer
      // WHEN: Tomás Ferreira accepts his offer, then Elise approves the request
      // THEN: a pending request naming him and no welcome email, then the welcome email written
      await expectWelcomeAwaitsApproval(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-066: AUT-04 · the template adds a Tasks table and gives the interviewer a Prepare the interview task when a candidate reaches Interview',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares tasks and an automation that adds them
      // WHEN: Lena Vogt reaches Interview
      // THEN: a task to prepare the interview with her
      await expectInterviewTask(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-AUT-REGRESSION: the workflows that follow an answer, as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-065: the welcome awaits approval', async () => {
        await expectWelcomeAwaitsApproval(page, app.url(), app.output)
      })

      await test.step('APP-TEMPLATE-HIRING-066: the interview task', async () => {
        await expectInterviewTask(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-063: an application adds its candidate', async () => {
        await expectApplicationAddsCandidate(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-064: the reference request filter', async () => {
        await expectReferenceOnlyAtReferenceCheck(page, url, app.output)
      })
    }
  )
})
