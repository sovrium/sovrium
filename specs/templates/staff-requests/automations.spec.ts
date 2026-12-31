/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  HUGO,
  INES,
  KOFI,
  apiAs,
  listRecords,
  recordBy,
  removeWhere,
  signIn,
  useSeededTemplate,
} from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: automations (area AUT)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-005)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, AUT-01 and AUT-02
 *
 * Both rows in scope are wired: each criterion asserts what the template does,
 * and the regression folds them.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-040 — AUT-01 */
async function expectDaysWorkedOut(url: string): Promise<void> {
  // A new time-off request gets the number of days it asks, written by an automation
  const hugo = await apiAs(url, HUGO)
  try {
    const sent = await hugo.post('/api/forms/time-off/submissions', {
      data: {
        team: 'Engineering',
        leave_type: 'Annual leave',
        start_date: '2026-12-14',
        end_date: '2026-12-18',
        cover: 'Kofi Mensah',
        note: 'AUT-01 a week off',
      },
    })
    expect(sent.status()).toBe(201)
    await expect
      .poll(async () =>
        Number(
          (await listRecords(hugo, url, 'time_off_responses')).find(
            (r) => r.fields['note'] === 'AUT-01 a week off'
          )?.fields['days']
        )
      )
      .toBe(5)
  } finally {
    await hugo.dispose()
    const ines = await apiAs(url, INES)
    await removeWhere(ines, url, 'time_off_responses', ['note', 'AUT-01 a week off'])
    await ines.dispose()
  }
}

/** A date as the desk writes it: "17 Dec 2026". */
const deskDate = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })

/**
 * Days in 2032 drawn for one run. Every worker that boots this template mails the same
 * seeded address in the shared mail catcher, so a run asks for leave on days of its own
 * and counts only the decline mails that name them.
 */
function runDays(): { readonly start: string; readonly end: string } {
  const first = new Date(Date.UTC(2032, 0, 1 + Math.floor(Math.random() * 360)))
  const last = new Date(first.getTime() + 2 * 24 * 60 * 60 * 1000)
  return { start: first.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) }
}

/** The decline mails to Kofi (his seeded address, not one scoped to this test) since `since` whose body names `days` (as the desk writes them). */
async function declineMailsNaming(since: number, days: string): Promise<readonly string[]> {
  const candidates = (await mailpit.getAllEmails()).filter(
    (e) =>
      e.To.some((t) => t.Address === KOFI) &&
      e.Subject.includes('declined') &&
      new Date(e.Created).getTime() >= since
  )
  const bodies: string[] = []
  for (const candidate of candidates) {
    const full = await mailpit.getEmailById(candidate.ID)
    const body = `${full.Text}\n${full.HTML}`
    if (body.includes(days)) bodies.push(body)
  }
  return bodies
}

/** Long enough for an automation the change would start to have mailed. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 8000))

/** APP-TEMPLATE-STAFF-REQUESTS-041 — AUT-02 */
async function expectDeclineEmailed(page: Page, url: string): Promise<void> {
  // Kofi asks for unpaid leave on days of this run's own
  const { start, end } = runDays()
  const note = `AUT-02 unpaid leave ${start}`
  const kofi = await apiAs(url, KOFI)
  try {
    const asked = await kofi.post('/api/forms/time-off/submissions', {
      data: {
        team: 'Engineering',
        leave_type: 'Unpaid leave',
        start_date: start,
        end_date: end,
        cover: 'Hugo Brandt',
        note,
      },
    })
    expect(asked.status()).toBe(201)
  } finally {
    await kofi.dispose()
  }
  const request = await recordBy(page.request, url, 'time_off_responses', ['note', note])
  const record = `${url}/api/tables/time_off_responses/records/${request.id}`
  const days = `from ${deskDate(start)} to ${deskDate(end)}`
  try {
    const declinedAt = Date.now() - 1000
    // Ines declines from Approvals: the status first, with no reason yet, so no mail
    await page.request.patch(record, { data: { fields: { status: 'Declined' } } })
    await settle()
    expect(await declineMailsNaming(declinedAt, days)).toHaveLength(0)
    // Then she writes the reason: Kofi is mailed once, with the reason and the dates in words
    await page.request.patch(record, {
      data: { fields: { decision_note: 'The quarter closes that week.' } },
    })
    await expect
      .poll(async () => (await declineMailsNaming(declinedAt, days)).length, { timeout: 30_000 })
      .toBe(1)
    const [body] = await declineMailsNaming(declinedAt, days)
    expect(body).toContain('The reason: The quarter closes that week.')
    expect(body).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    // A later edit of the reason sends nothing more
    await page.request.patch(record, {
      data: { fields: { decision_note: 'The quarter closes that week; try the week after.' } },
    })
    await settle()
    expect(await declineMailsNaming(declinedAt, days)).toHaveLength(1)
  } finally {
    await removeWhere(page.request, url, 'time_off_responses', ['note', note])
  }
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-005: Automations', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('desk@meridian.example', { fromName: 'Meridian Desk' })
  )

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-040: AUT-01 · the template starts an automation on each new time-off request that writes the number of days asked',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where time-off requests carry days and an automation on new responses fills it
      // WHEN: Hugo asks for Monday to Friday
      // THEN: the request reads five days
      await expectDaysWorkedOut(app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-041: AUT-02 · the template emails the person whose request is declined, with the reason the manager gave',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation on declined requests mails the requester once the reason is written, and Kofi's unpaid leave on days of this run
      // WHEN: Ines declines it, then writes the reason, then edits it
      // THEN: no mail on the decline alone, one mail with the reason and the dates in words once it is written, none on the edit
      await expectDeclineEmailed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-AUT-REGRESSION: the automations that follow each request',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-040: the days asked', async () => {
        await expectDaysWorkedOut(app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-041: a decline emailed', async () => {
        await expectDeclineEmailed(page, app.url())
      })
    }
  )
})
