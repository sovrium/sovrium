/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  choose,
  detail,
  fill,
  isoDay,
  LENA,
  logCall,
  longToday,
  opened,
  part,
  press,
  say,
  TOM,
  typedDay,
  unique,
  useTemplate,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: logging a call
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-004)
 */

// Two salespeople share the calls below: a form takes ten answers a minute from one
// account, which nobody reaches by hand and a spec does.
const app = useTemplate()

const HISTORY = say('activities.many')
const NEXT = say('section.next')

async function expectCallKeptOnTheContact(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId } = await tom.customer()
  const said = unique('Wants the panels on the south side')
  await tom.open(`/contacts/${contactId}`)
  await press(page, say('action.log-call'))
  await logCall(opened(page), { said })
  await tom.openUntil(`/contacts/${contactId}`, () =>
    expect(part(page, HISTORY)).toContainText(said, { timeout: 2000 })
  )
  await expect(part(page, HISTORY)).toContainText('Tom Marsh')
  await expect(part(page, HISTORY)).toContainText(say('outcome.spoke'))
  await expect(detail(page, say('field.last-contacted'))).toHaveText(longToday())
}

async function expectPersonIsEnough(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { companyId, person } = await tom.customer()
  const said = unique('Rang to say thank you')
  await tom.open('/calls/new')
  const form = page.getByRole('main').locator('form')
  await choose(form, say('field.with'), person)
  await fill(form, say('field.what-was-said'), said)
  await press(form, say('log.submit'))
  await expect(page).toHaveURL(/\/contacts\/\d+/)
  await tom.openUntil(`/companies/${companyId}`, () =>
    expect(part(page, HISTORY)).toContainText(said, { timeout: 2000 })
  )
}

async function expectNextStepBecomesATask(page: Page): Promise<void> {
  const lena = await app.as(page, LENA)
  const { contactId } = await lena.customer()
  const dated = unique('Send the drawings')
  const undated = unique('Ask about the meter')
  for (const next of [{ next: dated, nextDay: typedDay(3) }, { next: undated }]) {
    await lena.open(`/contacts/${contactId}`)
    await press(page, say('action.log-call'))
    await logCall(opened(page), { said: 'Went through the quote', ...next })
    await lena.openUntil(`/contacts/${contactId}`, () =>
      expect(part(page, NEXT)).toContainText(next.next, { timeout: 2000 })
    )
  }
  const step = (title: string) => part(page, NEXT).getByRole('listitem').filter({ hasText: title })
  await expect(step(dated)).toContainText('in 3 days')
  await expect(step(undated)).toContainText('tomorrow')
}

async function expectDoneAndLoggedFromToday(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, dealId, person, deal } = await tom.customer()
  const title = unique('Call back about the scaffold')
  const said = unique('The scaffold can go up on Monday')
  await tom.add('tasks', {
    title,
    due_date: isoDay(0),
    contact: Number(contactId),
    deal: Number(dealId),
  })
  await tom.open('/today')
  const task = part(page, say('today.due')).getByRole('listitem').filter({ hasText: title })
  await press(task, say('task.tick-log'))
  await expect(page).toHaveURL(/\/calls\/new\?/)
  const form = page.getByRole('main').locator('form')
  await expect(form.getByRole('combobox', { name: say('field.with') })).toContainText(person)
  await expect(form.getByRole('combobox', { name: say('deals.one') })).toContainText(deal)
  await logCall(form, { said })
  await tom.openUntil(`/deals/${dealId}`, () =>
    expect(part(page, HISTORY)).toContainText(said, { timeout: 2000 })
  )
  await expect(part(page, NEXT)).not.toContainText(title)
}

async function expectCallWithImportedPerson(page: Page): Promise<void> {
  const lena = await app.as(page, LENA)
  const person = unique('Cormac Reeve')
  const company = unique('Reeve Glasshouses')
  const said = unique('Has a second roof to cover')
  await lena.bringIn('contacts', [{ name: person, company }])
  await lena.open(`/contacts/${await lena.idOf('contacts', person)}`)
  await press(page, say('action.log-call'))
  await logCall(opened(page), { said })
  const companyId = await lena.idOf('companies', company)
  await lena.openUntil(`/companies/${companyId}`, () =>
    expect(part(page, HISTORY)).toContainText(said, { timeout: 2000 })
  )
  await expect(part(page, HISTORY)).toContainText(person)
}

test(
  'APP-TEMPLATE-CRM-164: a call logged from the page of a contact keeps who, when and what was said, and moves the day they were last contacted',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact nobody has called yet
    // WHEN: a salesperson logs a call from the page of the contact
    // THEN: the page shows who called, when and what was said, and was last contacted today
    await expectCallKeptOnTheContact(page)
  }
)

test(
  'APP-TEMPLATE-CRM-165: a call needs only the person, and takes the company of that person by itself',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: the call form, opened from the menu
    // WHEN: only the person and what was said are filled
    // THEN: the call is kept, and the company of the person shows it too
    await expectPersonIsEnough(page)
  }
)

test(
  'APP-TEMPLATE-CRM-166: a next step written with the call becomes a task on the day given, and is for tomorrow when no day is given',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: two calls, each with a next step
    // WHEN: the first step has a day and the second has none
    // THEN: both are planned, one on its day and the other for tomorrow
    await expectNextStepBecomesATask(page)
  }
)

test(
  'APP-TEMPLATE-CRM-167: done and logged from Today opens the call form on the person and the deal of the task, and ticks the task off',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a call due today, about a deal
    // WHEN: it is ticked off from Today with the button that also logs it
    // THEN: the form knows the person and the deal, and the step is no longer planned
    await expectDoneAndLoggedFromToday(page)
  }
)

test(
  'APP-TEMPLATE-CRM-168: a call with a person brought in from a file is logged the same way',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a person brought in from a file with her company
    // WHEN: a call with her is logged from her page
    // THEN: the page of the company shows it, with her name
    await expectCallWithImportedPerson(page)
  }
)

test(
  'APP-TEMPLATE-CRM-LOG-A-CALL-REGRESSION: a salesperson logs her calls as they happen',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-164: from the page of a contact', () =>
      expectCallKeptOnTheContact(page))

    await test.step('APP-TEMPLATE-CRM-165: with only the person filled', () =>
      expectPersonIsEnough(page))

    await test.step('APP-TEMPLATE-CRM-166: with a next step', () =>
      expectNextStepBecomesATask(page))

    await test.step('APP-TEMPLATE-CRM-167: from a task due today', () =>
      expectDoneAndLoggedFromToday(page))

    await test.step('APP-TEMPLATE-CRM-168: with someone from a file', () =>
      expectCallWithImportedPerson(page))
  }
)
