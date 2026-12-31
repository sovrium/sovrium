/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  choose,
  fill,
  isoDay,
  LENA,
  opened,
  part,
  press,
  rows,
  saveSheet,
  say,
  search,
  TOM,
  typedDay,
  unique,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: planning the next step
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-005)
 */

const app = useTemplate()

/** Plan a step from the page that is open, for today. */
async function plan({ page }: Visit, what: string, who?: string): Promise<void> {
  await press(page, say('action.plan'))
  const form = opened(page)
  await fill(form, say('field.what'), what)
  await fill(form, say('field.when'), typedDay(0))
  if (who !== undefined) await choose(form, say('field.who'), who)
  await press(form, say('plan.submit'))
  await expect(page.getByText(say('plan.done'))).toBeVisible()
}

async function expectStepShownEverywhere(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId } = await tom.customer()
  const what = unique('Measure the shed')
  await tom.open(`/contacts/${contactId}`)
  await plan(tom, what)
  await tom.open(`/contacts/${contactId}`)
  await expect(part(page, say('section.next'))).toContainText(what)
  await tom.open('/tasks')
  await search(page, 'tasks.search', what)
  await expect(rows(page).filter({ hasText: what })).toHaveCount(1)
  await tom.open('/today')
  await expect(part(page, say('today.due'))).toContainText(what)
}

async function expectStepOnAClosedDeal(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { dealId, deal } = await tom.customer({ stage: 'Won' })
  const what = unique('Book the yearly check')
  await tom.open('/tasks')
  await press(page, say('action.add-task'))
  const form = opened(page)
  await fill(form, say('field.what'), what)
  await choose(form, say('deals.one'), deal, deal)
  await saveSheet(page)
  await tom.open(`/deals/${dealId}`)
  await expect(part(page, say('section.next'))).toContainText(what)
}

async function expectStepGivenToAColleague(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId } = await tom.customer()
  const what = unique('Check the invoice address')
  const nobodys = unique('Order the brackets')
  await tom.add('tasks', { title: nobodys, due_date: isoDay(0) })
  await tom.open(`/contacts/${contactId}`)
  await plan(tom, what, 'Lena Duval')
  await tom.open('/today')
  await expect(part(page, say('today.due'))).toContainText(nobodys)
  await expect(part(page, say('today.due'))).not.toContainText(what)

  const lena = await app.as(page, LENA)
  await lena.open('/today')
  await expect(part(page, say('today.due'))).toContainText(what)
  await page.getByRole('button', { name: /notifications/i }).click()
  await expect(opened(page)).toContainText(what)
}

test(
  'APP-TEMPLATE-CRM-169: a step planned from the page of a contact shows there, among the tasks, and on Today when its day comes',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact with nothing planned
    // WHEN: a salesperson plans a step for today from the page of the contact
    // THEN: the step is on that page, among the tasks and on Today
    await expectStepShownEverywhere(page)
  }
)

test(
  'APP-TEMPLATE-CRM-170: a task may name any deal, even one that is closed',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a deal that is won
    // WHEN: a task is added and names that deal
    // THEN: the task is kept, and the page of the deal shows it
    await expectStepOnAClosedDeal(page)
  }
)

test(
  'APP-TEMPLATE-CRM-171: a task given to a colleague is on the list of that colleague, who is told about it',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: two salespeople
    // WHEN: one plans a step and gives it to the other
    // THEN: it is on the list of the other alone, who finds a notice about it
    await expectStepGivenToAColleague(page)
  }
)

test(
  'APP-TEMPLATE-CRM-PLAN-THE-NEXT-STEP-REGRESSION: a salesperson plans what comes next, for her and for a colleague',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-169: from the page of a contact', () =>
      expectStepShownEverywhere(page))

    await test.step('APP-TEMPLATE-CRM-170: on a deal that is closed', () =>
      expectStepOnAClosedDeal(page))

    await test.step('APP-TEMPLATE-CRM-171: for a colleague', () =>
      expectStepGivenToAColleague(page))
  }
)
