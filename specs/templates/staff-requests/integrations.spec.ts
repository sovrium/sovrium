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
  apiAs,
  listRecords,
  removeWhere,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: integrations (area INT)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-009)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, INT-01 to INT-05
 *
 * INT-01 and INT-05 are wired: their criteria assert what the template does, and
 * the regression folds them. INT-04 (047) stays `test.fixme` and out of the
 * regression: this template keeps ADM-02's switch, which refuses the open form
 * embedding needs (DEC-1591).
 *
 * The app boots with MERIDIAN_WORKBOOK_KEY, the key of the workbook's address, and
 * SOVRIUM_FORM_EMBED_ORIGINS naming the company intranet the time-off form may be
 * framed on.
 */

/** The key of the workbook's address, given to the boot as the template names it. */
const WORKBOOK_KEY = 'meridian-workbook-spec-key-0123456789abcdef'

/** The company intranet the time-off form is placed on. */
const INTRANET = 'https://intranet.meridian.example'

/** The account the workbook feed reads as, with a role that reads the time-off requests only. */
const WORKBOOK_ACCOUNT = 'workbook@meridian.example'

/** The workbook's address, without its key. */
const WORKBOOK_FEED = '/api/tables/time_off_responses/views/time_off_workbook/feed'

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-046 — INT-01 */
async function expectResponsesSentToTheWorkbook(page: Page, url: string): Promise<void> {
  // The scaffold names the key of the workbook's address
  expect(await scaffoldFile('.env.example')).toMatch(/^#?\s*MERIDIAN_WORKBOOK_KEY=/m)
  // Excel reads the responses as a workbook at the keyed address, with no session
  const workbook = await fetch(`${url}${WORKBOOK_FEED}.xlsx?key=${WORKBOOK_KEY}`)
  expect(workbook.status).toBe(200)
  expect(workbook.headers.get('content-type') ?? '').toContain(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )
  // A new response is in the next read of the same address
  const hugo = await apiAs(url, HUGO)
  try {
    await hugo.post('/api/forms/time-off/submissions', {
      data: {
        team: 'Engineering',
        leave_type: 'Training day',
        start_date: SEED_DAY,
        end_date: SEED_DAY,
        note: 'INT-01 response',
      },
    })
    const refreshed = await fetch(`${url}${WORKBOOK_FEED}.csv?key=${WORKBOOK_KEY}`)
    expect(refreshed.status).toBe(200)
    expect(await refreshed.text()).toContain('INT-01 response')
  } finally {
    await hugo.dispose()
    const ines = await apiAs(url, INES)
    await removeWhere(ines, url, 'time_off_responses', ['note', 'INT-01 response'])
    await ines.dispose()
  }
  // Without the key, or with another one, the address answers as nothing
  expect((await fetch(`${url}${WORKBOOK_FEED}.xlsx`)).status).toBe(404)
  expect((await fetch(`${url}${WORKBOOK_FEED}.xlsx?key=not-the-key`)).status).toBe(404)
  // The account the workbook reads as reads every time-off request, files none, and sees
  // nothing else of the desk
  const feed = await apiAs(url, WORKBOOK_ACCOUNT)
  try {
    expect(await listRecords(feed, url, 'time_off_responses')).toHaveLength(6)
    const filed = await feed.post(`${url}/api/tables/time_off_responses/records`, {
      data: { fields: { team: 'Sales', leave_type: 'Training day', note: 'INT-01 feed write' } },
    })
    expect([403, 404]).toContain(filed.status())
    expect((await feed.get(`${url}/api/tables/staff_survey_responses/records`)).status()).toBe(404)
    // Nor any page to ask from: the forms' desk pages answer it as nothing
    for (const path of ['/ask/time-off', '/ask/equipment', '/ask/onboarding-check']) {
      expect((await feed.get(`${url}${path}`)).status(), path).toBe(404)
    }
  } finally {
    await feed.dispose()
  }
  // Signed in, it lands on the Summary with no page to ask from
  await signIn(page, url, WORKBOOK_ACCOUNT)
  await page.goto(`${url}/`)
  const nav = page.getByRole('navigation').first()
  await expect(nav.getByRole('link', { name: /^Summary/ })).toBeVisible()
  await expect(nav.getByRole('link', { name: /^My requests/ })).toHaveCount(0)
  await expect(page.locator('a[href^="/ask/"]')).toHaveCount(0)
  await expect(
    page
      .getByRole('button', { name: 'Sign out' })
      .or(page.getByRole('link', { name: 'Sign out' }))
      .first()
  ).toBeAttached()
}

/** APP-TEMPLATE-STAFF-REQUESTS-047 — INT-04 */
async function expectEmbeddingExplained(page: Page, url: string): Promise<void> {
  // The scaffold names the intranet the form may be framed on, and gives the frame
  expect(await scaffoldFile('.env.example')).toMatch(
    /^#?\s*SOVRIUM_FORM_EMBED_ORIGINS=.*meridian\.example/m
  )
  const notes = await scaffoldNotes()
  expect(notes).toContain('<iframe')
  expect(notes).toContain('/forms/time-off?embed=true')
  // The time-off form opted in: the intranet may frame it, and only the intranet
  await signIn(page, url, HUGO)
  const framed = await page.request.get(`${url}/forms/time-off?embed=true`)
  expect(framed.status()).toBe(200)
  expect(framed.headers()['content-security-policy'] ?? '').toContain(
    `frame-ancestors 'self' ${INTRANET}`
  )
  // Another page of the desk is still never framed
  const summary = await page.request.get(`${url}/`)
  expect(summary.headers()['content-security-policy'] ?? '').toContain("frame-ancestors 'none'")
}

/** APP-TEMPLATE-STAFF-REQUESTS-057 — INT-05 */
async function expectLunchPollFromTheEmail(page: Page, url: string): Promise<void> {
  await signIn(page, url, HUGO)
  // A day's link from the email opens the poll with that day chosen
  await page.goto(`${url}/forms/team-lunch?first-answer=Friday`)
  await expect(page.getByRole('radio', { name: 'Friday', exact: true })).toBeChecked()
  await expect(
    page.getByRole('status').filter({ hasText: 'Check your answer, then send it.' })
  ).toBeVisible()
  // One button sends it
  await expect(page.getByRole('button', { name: 'Send my answer' })).toBeVisible()
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-009: Integrations', () => {
  const app = useSeededTemplate({
    MERIDIAN_WORKBOOK_KEY: WORKBOOK_KEY,
    SOVRIUM_FORM_EMBED_ORIGINS: INTRANET,
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-046: INT-01 · the template publishes the time-off responses as a workbook Excel refreshes from a keyed address, the key named MERIDIAN_WORKBOOK_KEY, a new response is in its next read, and the account it reads as reads the requests only',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the time_off_workbook view declares a feed read as its workbook account (role feed) and keyed by $env.MERIDIAN_WORKBOOK_KEY
      // WHEN: the workbook address is read, Hugo sends a time-off request, the address is read again, and the workbook account reads, writes and signs in
      // THEN: an Excel workbook, then the new response in it, nothing without the right key; the account reads the six requests, files none, reads no survey answer, and lands on a Summary with no page to ask from
      await expectResponsesSentToTheWorkbook(page, app.url())
    }
  )

  // Not wired in this template (DEC-1591): embedding needs a form everyone may answer,
  // and SOVRIUM_FORMS_AUDIENCE=signed-in, which ADM-02 (045) boots with, refuses any such
  // form at start. The criterion stays the right reading of INT-04 and stays fixme.
  test.fixme(
    'APP-TEMPLATE-STAFF-REQUESTS-047: INT-04 · the time-off form opts in to embedding and the scaffold names SOVRIUM_FORM_EMBED_ORIGINS, so the company intranet shows it in a frame and no other site does',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the time-off form declares embed.enabled and template.yaml names the intranet origin
      // WHEN: its .env.example and notes are read, and the form is asked for in a frame
      // THEN: the variable and the frame snippet, the form framable by intranet.meridian.example only
      await expectEmbeddingExplained(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-057: INT-05 · the template adds a one-question lunch poll at /forms/team-lunch whose emailed answer links open it with that day chosen and one Send my answer button',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a one-question poll opts in to being drawn inside an email
      // WHEN: Hugo follows the email's link for Friday
      // THEN: the poll opens with Friday chosen and one Send my answer button
      await expectLunchPollFromTheEmail(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-INT-REGRESSION: the responses reach the tools around the desk',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-046: the workbook', async () => {
        await expectResponsesSentToTheWorkbook(page, app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-057: a poll from an email', async () => {
        await expectLunchPollFromTheEmail(page, app.url())
      })
      // RED, kept out by DEC-1591: APP-TEMPLATE-STAFF-REQUESTS-047
    }
  )
})
