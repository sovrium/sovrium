/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  choose,
  expectRecord,
  fieldsOf,
  lastMessage,
  messagesOf,
  openDraft,
  openPage,
  recordRows,
  useWorkshop,
  where,
  workingDay,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: the storyline
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-001),
 * the storyline, one walk through the demo from what is due today to an answer.
 */

/** The first message of the demo's first person, whatever its state. */
async function messageToMaren(workshop: Workshop): Promise<string> {
  const [maren] = await where(workshop.nell, 'contacts', ['email', 'maren@haldenprint.example'])
  return (await messagesOf(workshop, maren!.id))[0]!.id
}

/** APP-TEMPLATE-PROSPECTING-001 */
async function expectToday(workshop: Workshop, page: Page): Promise<void> {
  await openPage(page, workshop, '/')
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  const due = page.locator('table').first().locator('tbody tr:has(td[data-field])')
  await expect(due).toHaveCount(3)
  await expect(due.first()).toContainText('Fairley')
}

/** APP-TEMPLATE-PROSPECTING-002 */
async function expectReadyMessage(workshop: Workshop, page: Page): Promise<void> {
  await openPage(page, workshop, '/')
  await recordRows(page).filter({ hasText: 'Maren Holt' }).first().click()
  await expect(page).toHaveURL(/\/messages\/[^/]+$/)
  const text = page
    .getByRole('main')
    .getByText(/^Hello Maren,/)
    .first()
  await expect(text).toContainText('How many of you ride to Halden Print?')
  await expect(text).toContainText('Nell Ashdown, Brindlecote Cycle Care')
  await expect(text).toContainText("I found your address on your company's website.")
  await expect(text).toContainText('If you would rather not hear from me again')
  await expect(page.getByText('maren@haldenprint.example').first()).toBeVisible()
}

/** APP-TEMPLATE-PROSPECTING-003 */
async function expectDraftOpens(workshop: Workshop, page: Page): Promise<void> {
  const message = await messageToMaren(workshop)
  await openPage(page, workshop, `/messages/${message}`)
  const draft = await openDraft(page)
  const { text } = await fieldsOf(workshop.nell, 'messages', message)
  expect(draft.to).toBe('maren@haldenprint.example')
  expect(draft.subject).toBe('Bicycles at Halden Print')
  expect(draft.body).toBe(text)
  await expectRecord(workshop.nell, ['messages', message], { state: 'To do', done_on: null })
}

/** APP-TEMPLATE-PROSPECTING-004 */
async function expectNextPrepared(workshop: Workshop, page: Page): Promise<void> {
  const message = await messageToMaren(workshop)
  await openPage(page, workshop, `/messages/${message}`)
  await page.getByRole('button', { name: 'Sent', exact: true }).click()
  await expectRecord(workshop.nell, ['messages', message], { state: 'Done' })
  const { contact } = await fieldsOf(workshop.nell, 'messages', message)
  const next = await lastMessage(workshop, String(contact), 2)
  const { state, due_on, position } = await fieldsOf(workshop.nell, 'messages', next)
  expect(state).toBe('To do')
  expect(position).toBe(2)
  expect(String(due_on)).toContain(workingDay(3))
}

/** APP-TEMPLATE-PROSPECTING-005 */
async function expectAnswerStops(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const [joss] = await where(nell, 'contacts', ['email', 'joss@orrinfoods.example'])
  const waiting = (await messagesOf(workshop, joss!.id)).find(
    ({ fields }) => fields['state'] === 'To do'
  )
  await openPage(page, workshop, `/messages/${waiting!.id}`)
  await expect(page.getByText('Any answer from them?')).toBeVisible()
  await page.getByRole('button', { name: 'They answered' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel(/what they said/i).fill('Yes, a day in May would suit us.')
  await choose(page, /what comes next/i, 'Interested')
  await form.getByRole('button', { name: 'Save the answer' }).click()
  await expectRecord(nell, ['contacts', joss!.id], { state: 'Interested' })
  await expectRecord(nell, ['messages', waiting!.id], { state: 'Cancelled' })
}

test.describe('US-TEMPLATE-PROSPECTING-001: Prospecting', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-001: Today opens on what is due, the late ones first',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the demo, with three things to do today or before, one of them from yesterday
      // WHEN: Nell signs in
      // THEN: the three are listed, and the one from yesterday comes first
      await expectToday(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-002: a message of the day shows who it is for, what it says, who writes, and how to ask to stop',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the first message to Maren Holt, due today
      // WHEN: Nell opens it from the list
      // THEN: it is written to Maren, about her company, and carries the three lines under it
      await expectReadyMessage(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-003: the message opens in her own mail program with everything filled in, and nothing has left yet',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the first message to Maren Holt
      // WHEN: Nell presses Open in my mail
      // THEN: the draft has the address, the subject and the whole text, and the message is still to do
      await expectDraftOpens(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-004: once she says that it has left, it is kept as it was and the next one is prepared',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the first message to Maren Holt, sent from her mail program
      // WHEN: Nell presses Sent
      // THEN: the message is done today, and a second one waits three working days later
      await expectNextPrepared(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-005: when somebody answers, she says what comes next and the rest of the sequence stops',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Joss Vane, whose second message is due today, and who has written back
      // WHEN: Nell opens that message, says that he answered and that he is interested
      // THEN: he is interested, and nothing more is planned for him
      await expectAnswerStops(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-STORYLINE-REGRESSION: Prospecting',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-001: Today opens on what is due, the late ones first', async () => {
        await expectToday(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-002: a message of the day shows who it is for, what it says, who writes, and how to ask to stop', async () => {
        await expectReadyMessage(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-003: the message opens in her own mail program with everything filled in, and nothing has left yet', async () => {
        await expectDraftOpens(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-004: once she says that it has left, it is kept as it was and the next one is prepared', async () => {
        await expectNextPrepared(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-005: when somebody answers, she says what comes next and the rest of the sequence stops', async () => {
        await expectAnswerStops(workshop(), page)
      })
    }
  )
})
