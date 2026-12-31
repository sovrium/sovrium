/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TOMAS,
  answered,
  choose,
  day,
  expectRecord,
  newCompany,
  newPerson,
  newSequence,
  nextNumber,
  openPage,
  press,
  putIn,
  recordRows,
  useWorkshop,
  where,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: note an answer
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-006),
 * the fifth core job, and what happens to the rest of the sequence.
 */

/** APP-TEMPLATE-PROSPECTING-029 */
async function expectAnswerKept(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  await openPage(page, workshop, `/people/${person.id}`)
  await page.getByRole('button', { name: 'They answered' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel(/what they said/i).fill('Let me ask my colleagues.')
  await choose(page, /what comes next/i, 'They answered')
  await form.getByRole('button', { name: 'Save the answer' }).click()
  await expectRecord(nell, ['contacts', person.id], { state: 'Answered' })
  await expectRecord(nell, ['messages', message], { state: 'Cancelled' })
  const [answer] = await where(nell, 'answers', ['contact', person.id])
  expect(answer!.fields['what_they_said']).toBe('Let me ask my colleagues.')
  expect(String(answer!.fields['received_on'])).toContain(day())
}

/** APP-TEMPLATE-PROSPECTING-030 */
async function expectLaterComesBack(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const now = await newPerson(workshop, { first_name: 'Noel', last_name: nextNumber() })
  const later = await newPerson(workshop, { first_name: 'Lior', last_name: nextNumber() })
  await answered(workshop, now.id, 'Write again later', { write_again_on: day() })
  await answered(workshop, later.id, 'Write again later', { write_again_on: day(30) })
  for (const { id } of [now, later]) await expectRecord(nell, ['contacts', id], { state: 'Later' })
  await openPage(page, workshop, '/')
  await expect(recordRows(page).filter({ hasText: 'Noel' })).toHaveCount(1)
  await expect(recordRows(page).filter({ hasText: 'Lior' })).toHaveCount(0)
}

/** APP-TEMPLATE-PROSPECTING-031 */
async function expectColleaguesWait(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const { id: company } = await newCompany(workshop)
  const sequence = await newSequence(workshop)
  const one = await newPerson(workshop, { company })
  const other = await newPerson(workshop, { company })
  await putIn(workshop, one.id, sequence.id)
  const message = await putIn(workshop, other.id, sequence.id)
  await answered(workshop, one.id, 'Interested')
  await expectRecord(nell, ['messages', message], { state: 'On hold' })
  const [followUp] = await where(nell, 'follow_ups', ['contact', other.id])
  await expectRecord(nell, ['follow_ups', followUp!.id], {
    state: 'Paused',
    why_stopped: 'A colleague answered',
  })
  await press(nell, ['follow_ups', followUp!.id], 'resume')
  await expectRecord(nell, ['messages', message], { state: 'To do' })
}

/** APP-TEMPLATE-PROSPECTING-032 */
async function expectAnswersToDecide(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop, { first_name: 'Ivo', last_name: nextNumber() })
  await answered(workshop, person.id, 'They answered')
  await expectRecord(nell, ['contacts', person.id], { state: 'Answered' })
  await openPage(page, workshop, '/')
  await expect(recordRows(page).filter({ hasText: 'Ivo' })).toHaveCount(1)
  await answered(workshop, person.id, 'Not interested')
  await expectRecord(nell, ['contacts', person.id], { state: 'Not interested', refused: false })
  await openPage(page, workshop, '/')
  await expect(page.getByText('They answered, decide what comes next')).toBeVisible()
  await expect(recordRows(page).filter({ hasText: 'Ivo' })).toHaveCount(0)
}

/** APP-TEMPLATE-PROSPECTING-053 */
async function expectCarriedOnFromThePersonsPage(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const { id: company } = await newCompany(workshop)
  const sequence = await newSequence(workshop)
  const one = await newPerson(workshop, { company })
  const other = await newPerson(workshop, { company })
  await putIn(workshop, one.id, sequence.id)
  const message = await putIn(workshop, other.id, sequence.id)
  await answered(workshop, one.id, 'Interested')
  await expectRecord(nell, ['messages', message], { state: 'On hold' })
  await openPage(page, workshop, `/people/${other.id}`, TOMAS)
  const line = recordRows(page).filter({ hasText: 'A colleague answered' })
  await line.getByRole('button', { name: 'Carry on', exact: true }).click()
  await expectRecord(nell, ['messages', message], { state: 'To do' })
  await expect(line).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Carry on', exact: true })).toHaveCount(0)
}

test.describe('US-TEMPLATE-PROSPECTING-006: Note an answer', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-029: an answer is kept with its day and its words, and stops the rest of the sequence',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody with a message waiting
      // WHEN: Nell notes on the page of that person what she wrote back
      // THEN: the answer is there, the message is cancelled, and the person has answered
      await expectAnswerKept(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-030: somebody who said later comes back on Today when the day comes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: two people who asked to be written to again, one today and one in a month
      // WHEN: Nell opens Today
      // THEN: only the first is there, under the people to write to again
      await expectLaterComesBack(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-031: when somebody answers, the messages planned for the colleagues wait until she says to carry on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two people of the same company in a sequence
      // WHEN: one of them answers, then Nell presses Carry on for the other
      // THEN: the message of the other is on hold, then to do again
      await expectColleaguesWait(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-032: somebody whose answer waits for a decision is on Today until she says what comes next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody who answered, with nothing decided
      // WHEN: Nell looks at Today, says that this person is not interested, and looks again
      // THEN: the person is there, then no more
      await expectAnswersToDecide(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-053: what was planned for somebody whose colleague answered carries on by pressing the button on her page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody whose messages wait because a colleague answered, and Tomas, an ordinary member, on her page
      // WHEN: he presses Carry on in the list of her sequences
      // THEN: her message is to do again, and the button is gone
      await expectCarriedOnFromThePersonsPage(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-NOTE-AN-ANSWER-REGRESSION: Note an answer',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-029: an answer is kept with its day and its words, and stops the rest of the sequence', async () => {
        await expectAnswerKept(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-030: somebody who said later comes back on Today when the day comes', async () => {
        await expectLaterComesBack(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-031: when somebody answers, the messages planned for the colleagues wait until she says to carry on', async () => {
        await expectColleaguesWait(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-032: somebody whose answer waits for a decision is on Today until she says what comes next', async () => {
        await expectAnswersToDecide(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-053: what was planned for somebody whose colleague answered carries on by pressing the button on her page', async () => {
        await expectCarriedOnFromThePersonsPage(workshop(), page)
      })
    }
  )
})
