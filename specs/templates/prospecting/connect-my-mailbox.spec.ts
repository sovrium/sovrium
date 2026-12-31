/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  change,
  day,
  draftControl,
  expectRecord,
  fieldsOf,
  newPerson,
  newSequence,
  openPage,
  press,
  pressRaw,
  putIn,
  useWorkshop,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: connect my mailbox
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-010),
 * what changes with a mailbox connected, and what works without one.
 */

const mailpit = new MailpitHelper()

/** A first message ready for one person, and its record. */
async function readyMessage(workshop: Workshop, email?: string): Promise<string> {
  const person = await newPerson(workshop, email === undefined ? {} : { email })
  return putIn(workshop, person.id, (await newSequence(workshop)).id)
}

/** APP-TEMPLATE-PROSPECTING-042 */
async function expectWorksUnconnected(workshop: Workshop, page: Page): Promise<void> {
  await openPage(page, workshop, '/')
  await expect(page.getByText(/open in your own mail program/i)).toBeVisible()
  await page.getByRole('link', { name: 'Connect my mailbox' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'My mailbox' })).toBeVisible()
  await expect(page.getByText(/address of your mail server/i)).toBeVisible()
  await openPage(page, workshop, `/messages/${await readyMessage(workshop)}`)
  await expect(draftControl(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send from here' })).toHaveCount(0)
}

/** APP-TEMPLATE-PROSPECTING-043 */
async function expectSentFromHere(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const email = mailpit.email('hallam')
  const message = await readyMessage(workshop, email)
  await openPage(page, workshop, `/messages/${message}`)
  await expect(page.getByText(/connect my mailbox/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Send from here' }).click()
  const mail = await mailpit.waitForEmail(({ To }) => To[0]?.Address === email)
  expect(mail.Subject).toBe('Your bicycles')
  const { Text, HTML } = await mailpit.getEmailById(mail.ID)
  for (const line of ['Hello Wren', 'Nell Ashdown', "your company's website", 'rather not hear']) {
    expect(Text).toContain(line)
  }
  // Laid out as it was read on the page: each of these is alone on its own line.
  const heads = ['Hello Wren', 'Nell Ashdown', 'I found your address', 'rather not hear']
  const alone = HTML.split(/<br\s*\/?>/i).flatMap((line) => {
    const held = heads.filter((head) => line.includes(head))
    return held.length === 1 ? held : []
  })
  expect(alone, HTML).toEqual(heads)
  await expectRecord(nell, ['messages', message], { state: 'Done' })
  expect(String((await fieldsOf(nell, 'messages', message))['done_on'])).toContain(day())
}

/** APP-TEMPLATE-PROSPECTING-044 */
async function expectNothingLeavesAlone(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const [left, sent] = [mailpit.email('left'), mailpit.email('sent')]
  const waiting = await readyMessage(workshop, left)
  const pressed = await readyMessage(workshop, sent)
  for (const id of [waiting, pressed]) await change(nell, ['messages', id], { due_on: day() })
  await press(nell, ['messages', pressed], 'send')
  await mailpit.waitForEmail(({ To }) => To[0]?.Address === sent)
  await expectRecord(nell, ['messages', waiting], { state: 'To do' })
  const mails = await mailpit.getEmails()
  expect(mails.filter(({ To }) => To[0]?.Address === left)).toEqual([])
}

/** APP-TEMPLATE-PROSPECTING-045 */
async function expectFailedSendKept(workshop: Workshop): Promise<void> {
  const message = await readyMessage(workshop)
  const response = await pressRaw(workshop.nell, ['messages', message], 'send')
  expect(((await response.json()) as { readonly status: string }).status).toBe('failed')
  await expectRecord(workshop.nell, ['messages', message], { state: 'To do', done_on: null })
}

test.describe('US-TEMPLATE-PROSPECTING-010: Connect my mailbox', () => {
  const plain = useWorkshop({ demo: false })
  const connected = useWorkshop({
    demo: false,
    env: mailpit.getSmtpEnv('nell@brindlecote.example', { fromName: 'Nell Ashdown' }),
  })
  const unreachable = useWorkshop({
    demo: false,
    env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_FROM: 'nell@brindlecote.example' },
  })

  test(
    'APP-TEMPLATE-PROSPECTING-042: without a mailbox, everything works, and one step leads to connecting it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app with no mailbox connected, and a message ready
      // WHEN: Nell opens Today, follows Connect my mailbox, then opens the message
      // THEN: she is told how messages leave and what to give, and the message offers the draft but not Send from here
      await expectWorksUnconnected(plain(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-043: with a mailbox connected, Send from here sends that one message, whole, and notes the day',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a mailbox, and a message ready for one person
      // WHEN: Nell opens it and presses Send from here
      // THEN: that person has one message from the workshop, with the lines under it each on its own line, and it is noted as sent today
      await expectSentFromHere(connected(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-044: with a mailbox connected, a message due today still leaves only when she presses',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a mailbox, and two messages due today
      // WHEN: Nell presses Send from here on the second only
      // THEN: the second arrives, and the first is still to do with nothing sent to that person
      await expectNothingLeavesAlone(connected())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-045: a message the mail server refuses stays to do',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a mailbox whose server does not answer
      // WHEN: Nell presses Send from here
      // THEN: she is told that it failed, and the message is still to do
      await expectFailedSendKept(unreachable())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-CONNECT-MY-MAILBOX-REGRESSION: Connect my mailbox',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-042: without a mailbox, everything works, and one step leads to connecting it', async () => {
        await expectWorksUnconnected(plain(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-043: with a mailbox connected, Send from here sends that one message, whole, and notes the day', async () => {
        await expectSentFromHere(connected(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-044: with a mailbox connected, a message due today still leaves only when she presses', async () => {
        await expectNothingLeavesAlone(connected())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-045: a message the mail server refuses stays to do', async () => {
        await expectFailedSendKept(unreachable())
      })
    }
  )
})
