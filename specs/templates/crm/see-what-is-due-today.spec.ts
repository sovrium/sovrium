/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  fill,
  isoDay,
  LENA,
  opened,
  part,
  press,
  rows,
  say,
  TOM,
  typedDay,
  unique,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: the Today page
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-006)
 */

const app = useTemplate()

async function expectTasksUnderTheirHeadings(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const late = unique('Return the ladder')
  const due = unique('Confirm the delivery')
  const coming = unique('Collect the signed quote')
  await tom.add('tasks', { title: late, due_date: isoDay(-40) })
  await tom.add('tasks', { title: due, due_date: isoDay(0) })
  await tom.add('tasks', { title: coming, due_date: isoDay(1) })
  await tom.open('/today')
  await expect(part(page, say('today.late'))).toContainText(late)
  await expect(part(page, say('today.late'))).not.toContainText(due)
  await expect(part(page, say('today.due'))).toContainText(due)
  await expect(part(page, say('today.due'))).not.toContainText(coming)
  await expect(part(page, say('today.coming'))).toContainText(coming)
}

/** Add a task due today, held by the person whose session it is. */
async function addMyTask(visit: Visit, title: string): Promise<void> {
  const session = JSON.parse(await visit.read('/api/auth/get-session')) as {
    readonly user: { readonly id: string }
  }
  await visit.add('tasks', { title, due_date: isoDay(0), owner: session.user.id })
}

async function expectMineThenEveryones(page: Page): Promise<void> {
  const hers = unique('Send the drawings')
  const mine = unique('Thank them for the recommendation')
  const nobodys = unique('Call the grid company')
  await addMyTask(await app.as(page, LENA), hers)
  const tom = await app.as(page, TOM)
  await addMyTask(tom, mine)
  await tom.add('tasks', { title: nobodys, due_date: isoDay(0) })
  await tom.open('/today')
  const due = part(page, say('today.due'))
  await expect(due).toContainText(mine)
  await expect(due).toContainText(nobodys)
  await expect(due).not.toContainText(hers)
  await page.getByRole('tab', { name: say('who.everyone') }).click()
  for (const title of [hers, mine, nobodys]) {
    await expect(due).toContainText(title)
  }
}

async function expectDoneThenTakenUpAgain(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const title = unique('Post the brochure')
  await tom.add('tasks', { title, due_date: isoDay(0) })
  await tom.open('/today')
  const due = part(page, say('today.due'))
  await press(due.getByRole('listitem').filter({ hasText: title }), say('task.tick'))
  await expect(due).not.toContainText(title)
  await tom.open('/tasks?tab=done')
  await press(rows(page).filter({ hasText: title }), say('task.untick'))
  await expect(rows(page).filter({ hasText: title })).toHaveCount(0)
  await tom.open('/today')
  await expect(due).toContainText(title)
}

async function expectDealWithNothingPlanned(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const deal = unique('Priory Mill, wheelhouse roof')
  await tom.bringIn('deals', [{ name: deal, stage: 'Quote sent', close_date: isoDay(-40) }])
  const unplanned = part(page, say('today.unplanned'))
  await tom.open('/today?who=everyone')
  await expect(unplanned).toContainText(deal)
  await tom.open(`/deals/${await tom.idOf('deals', deal)}`)
  await press(page, say('action.plan'))
  await fill(opened(page), say('field.what'), 'Ask for their answer')
  await fill(opened(page), say('field.when'), typedDay(2))
  await press(opened(page), say('plan.submit'))
  await expect(page.getByText(say('plan.done'))).toBeVisible()
  await tom.open('/today?who=everyone')
  await expect(unplanned).toBeVisible()
  await expect(unplanned).not.toContainText(deal)
}

test(
  'APP-TEMPLATE-CRM-172: Today puts each task under late, due today or coming next, by its day',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a task from last month, one for today and one for tomorrow
    // WHEN: a salesperson opens Today
    // THEN: each is under its own heading
    await expectTasksUnderTheirHeadings(page)
  }
)

test(
  'APP-TEMPLATE-CRM-173: my own list holds my tasks and those nobody has taken, and the list of everyone holds the whole team',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a task due today for each of two salespeople, and one nobody holds
    // WHEN: one of them reads her own list, then the list of everyone
    // THEN: the first leaves out her colleague, the second does not
    await expectMineThenEveryones(page)
  }
)

test(
  'APP-TEMPLATE-CRM-174: a task marked done leaves Today, and can be taken up again from the tasks already done',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a task due today
    // WHEN: it is marked done by mistake, then taken up again
    // THEN: it leaves Today, waits among the done, and comes back
    await expectDoneThenTakenUpAgain(page)
  }
)

test(
  'APP-TEMPLATE-CRM-175: an open deal with nothing planned is listed, one brought in from a file included, until a step is planned for it',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal brought in from a file, with nothing planned
    // WHEN: a step is planned from the page of the deal
    // THEN: Today listed the deal before, and does not after
    await expectDealWithNothingPlanned(page)
  }
)

test(
  'APP-TEMPLATE-CRM-SEE-WHAT-IS-DUE-TODAY-REGRESSION: a salesperson starts her day on Today',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-172: late, due today, coming next', () =>
      expectTasksUnderTheirHeadings(page))

    await test.step('APP-TEMPLATE-CRM-173: mine, then everyone', () =>
      expectMineThenEveryones(page))

    await test.step('APP-TEMPLATE-CRM-174: done, then taken up again', () =>
      expectDoneThenTakenUpAgain(page))

    await test.step('APP-TEMPLATE-CRM-175: a deal with nothing planned', () =>
      expectDealWithNothingPlanned(page))
  }
)
