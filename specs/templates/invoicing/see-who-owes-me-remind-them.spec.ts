/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AGATHE,
  NILS,
  add,
  broughtIn,
  change,
  day,
  expectRecord,
  fieldsOf,
  finalInvoice,
  linkedTo,
  newClient,
  openAs,
  paperDay,
  press,
  pressRaw,
  recordRows,
  remindButton,
  useOffice,
} from './fernoise'
import type { Office, Row } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: see who owes me, remind them
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-005),
 * the fourth core job: one list, and one message for each client.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-027 */
async function expectOneRowPerClient(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  await broughtIn(office, client)
  const partPaid = await broughtIn(office, client, { total: 600, before_tax: 500, tax: 100 })
  await add(owner, 'payments', { invoice: partPaid.id, paid_on: day(-2), amount: 100 })
  await finalInvoice(office, client.id)
  await expectRecord(owner, ['companies', client.id], { owed: 860, late: 740 })

  await openAs(page, office, AGATHE, '/who-owes-me')
  const row = recordRows(page).filter({ hasText: client.name })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('860')
  await expect(row).toContainText('740')
}

/** APP-TEMPLATE-INVOICING-028 */
async function expectOneReminderReady(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const client = await newClient(office, { email: 'office@aubepine.example' })
  const late = await broughtIn(office, client)
  const partPaid = await broughtIn(office, client, { total: 600, before_tax: 500, tax: 100 })
  await add(owner, 'payments', { invoice: partPaid.id, paid_on: day(-2), amount: 100 })
  const notDue = await finalInvoice(office, client.id)
  const { number: notDueNumber } = await fieldsOf(owner, 'invoices', notDue)

  await openAs(page, office, NILS, '/who-owes-me')
  const loads = { count: 0 }
  page.on('request', (request) => {
    if (request.isNavigationRequest()) loads.count += 1
  })
  await expect(remindButton(page, client.name)).toBeVisible()
  await expect(page.getByText(late.number)).toHaveCount(0)
  await remindButton(page, client.name).click()
  await expect(page.getByText(late.number)).toBeVisible({ timeout: 20_000 })
  expect(loads.count, 'the page was not loaded again').toBe(0)

  const reminders = await linkedTo(owner, 'reminders', ['client', client.id])
  expect(reminders).toHaveLength(1)
  expect(reminders[0]!.fields).toMatchObject({
    which: 1,
    sent_to: 'office@aubepine.example',
    sent_on: null,
  })
  const message = String(reminders[0]!.fields['message'])
  for (const said of [late.number, partPaid.number, '240', '500', '740', paperDay(-30)]) {
    expect(message).toContain(said)
  }
  expect(message, 'a day is written as on the invoice').not.toContain(day(-30))
  expect(message).not.toContain('600')
  expect(message).not.toContain(String(notDueNumber))
}

/** APP-TEMPLATE-INVOICING-029 */
async function expectNextReminderFirmer(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  await broughtIn(office, client)
  const last = async () => (await linkedTo(owner, 'reminders', ['client', client.id])).at(-1)!
  const opening = (row: Row) => String(row.fields['message']).split('\n')[0]

  await press(owner, ['companies', client.id], 'remind')
  await press(owner, ['companies', client.id], 'remind')
  const first = await last()
  expect(first.fields).toMatchObject({ which: 1, sent_on: null })
  await press(owner, ['reminders', first.id], 'mark_sent')
  expect(String((await fieldsOf(owner, 'reminders', first.id))['sent_on'])).toContain(day())

  await press(owner, ['companies', client.id], 'remind')
  const second = await last()
  expect(second.fields).toMatchObject({ which: 2, sent_on: null })
  expect(opening(second)).not.toBe(opening(first))
}

/** APP-TEMPLATE-INVOICING-030 */
async function expectDisputeLeftOut(office: Office): Promise<void> {
  const { owner } = office
  const client = await newClient(office)
  const disputed = await broughtIn(office, client)
  const late = await broughtIn(office, client)
  expect((await change(owner, ['invoices', disputed.id], { disputed: true })).ok()).toBe(true)
  await expectRecord(owner, ['invoices', disputed.id], { standing: 'in dispute', still_due: 240 })
  await expectRecord(owner, ['companies', client.id], { owed: 480, late: 240 })

  await press(owner, ['companies', client.id], 'remind')
  const [reminder] = await linkedTo(owner, 'reminders', ['client', client.id])
  expect(String(reminder!.fields['message'])).toContain(late.number)
  expect(String(reminder!.fields['message'])).not.toContain(disputed.number)
}

/** APP-TEMPLATE-INVOICING-031 */
async function expectNobodyRemindedForNothing(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const paid = await newClient(office)
  const invoice = await broughtIn(office, paid)
  await add(owner, 'payments', { invoice: invoice.id, paid_on: day(), amount: 240 })
  const spared = await newClient(office, { no_reminders: true })
  await broughtIn(office, spared)

  for (const client of [paid, spared]) {
    expect((await pressRaw(owner, ['companies', client.id], 'remind')).status()).toBe(404)
    expect(await linkedTo(owner, 'reminders', ['client', client.id])).toEqual([])
  }

  const reminded = await newClient(office)
  await broughtIn(office, reminded)
  await openAs(page, office, NILS, '/who-owes-me')
  await expect(remindButton(page, reminded.name)).toBeVisible()
  await expect(recordRows(page).filter({ hasText: spared.name })).toContainText('240')
  await expect(remindButton(page, spared.name)).toHaveCount(0)
}

test.describe('US-TEMPLATE-INVOICING-005: See who owes me, remind them', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-027: who owes me lists each client once, with everything owed and the part that is late',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a client with two late invoices, one of them part paid, and one invoice not due yet
      // WHEN: Agathe opens the page
      // THEN: the client has one row, with the sum of the three and the sum of the two that are late
      await expectOneRowPerClient(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-028: one reminder is written for each client, ready to read, naming every late invoice with what is left of it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a client with two late invoices, one part paid, and one not due yet
      // WHEN: Nils presses Remind in the client's row
      // THEN: one message joins the page he is on, names the two late ones, their dates and what is left, and nothing has left the app
      await expectOneReminderReady(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-029: a reminder is noted as sent only when the person says so, and the next one is worded more firmly',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a client with a late invoice
      // WHEN: Agathe writes a reminder, leaves it, writes it again, says it is sent, then writes another
      // THEN: the first two are both the first reminder, and the one after the sending is the second, in other words
      await expectNextReminderFirmer(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-030: an invoice in dispute stays in view, and is neither late nor named in a reminder',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a client with two late invoices
      // WHEN: Agathe marks one in dispute, then reminds the client
      // THEN: that invoice says so and is still owed, and the message names the other alone
      await expectDisputeLeftOut(office())
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-031: no reminder is offered for a client who has paid, or whom the owner chose not to remind',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a client whose late invoice is now paid, and another marked as not to be reminded
      // WHEN: Agathe presses Remind on each, and Nils opens the page
      // THEN: neither has the button, and nothing is written
      await expectNobodyRemindedForNothing(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-SEE-WHO-OWES-ME-REMIND-THEM-REGRESSION: See who owes me, remind them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-027: who owes me lists each client once, with everything owed and the part that is late', async () => {
        await expectOneRowPerClient(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-028: one reminder is written for each client, ready to read, naming every late invoice with what is left of it', async () => {
        await expectOneReminderReady(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-029: a reminder is noted as sent only when the person says so, and the next one is worded more firmly', async () => {
        await expectNextReminderFirmer(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-030: an invoice in dispute stays in view, and is neither late nor named in a reminder', async () => {
        await expectDisputeLeftOut(office())
      })

      await test.step('APP-TEMPLATE-INVOICING-031: no reminder is offered for a client who has paid, or whom the owner chose not to remind', async () => {
        await expectNobodyRemindedForNothing(office(), page)
      })
    }
  )
})
