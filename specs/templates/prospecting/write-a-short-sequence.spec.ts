/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TOMAS,
  add,
  change,
  expectRecord,
  fieldsOf,
  lastMessage,
  newPerson,
  newSequence,
  nextNumber,
  openPage,
  press,
  pressRaw,
  putIn,
  recordRows,
  useWorkshop,
  where,
  workingDay,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: write a short sequence
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-003),
 * the second core job, from three ready messages to a sequence turned on.
 */

/** APP-TEMPLATE-PROSPECTING-013 */
async function expectReadySteps(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const name = `Spring check ${nextNumber()}`
  await openPage(page, workshop, '/sequences/new')
  await page.getByLabel(/^name/i).fill(name)
  await page.getByRole('button', { name: 'Write the messages' }).click()
  await expect(page).toHaveURL(/\/sequences\/\d+$/)
  const [sequence] = await where(nell, 'sequences', ['name', name])
  expect(sequence!.fields['state']).toBe('Draft')
  await expect
    .poll(async () => (await where(nell, 'steps', ['sequence', sequence!.id])).length)
    .toBe(3)
  await page.reload()
  await expect(recordRows(page)).toHaveCount(3)
}

/** APP-TEMPLATE-PROSPECTING-014 */
async function expectTwoLinesKept(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const sequence = await add(nell, 'sequences', { name: `Nameless ${nextNumber()}` })
  const refused = async (fields: Readonly<Record<string, unknown>>, message: RegExp) => {
    const response = await change(nell, ['sequences', sequence], { state: 'On', ...fields })
    expect(response.status()).toBe(400)
    expect(((await response.json()) as { readonly message: string }).message).toMatch(message)
  }
  await refused({}, /say who writes/i)
  expect((await pressRaw(nell, ['sequences', sequence], 'turn_on')).status()).toBe(409)
  await refused({ sender_line: 'Nell Ashdown', refusal_line: '' }, /how to ask you to stop/i)
  await expectRecord(nell, ['sequences', sequence], { state: 'Draft' })

  await change(nell, ['sequences', sequence], { sender_line: 'Nell Ashdown' })
  await press(nell, ['sequences', sequence], 'turn_on')
  await expectRecord(nell, ['sequences', sequence], { state: 'On' })
}

/** APP-TEMPLATE-PROSPECTING-015 */
async function expectNewWordsWaiting(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop)
  const [left, waiting] = [
    await putIn(workshop, (await newPerson(workshop)).id, sequence.id),
    await putIn(workshop, (await newPerson(workshop, { first_name: 'Rhys' })).id, sequence.id),
  ]
  await press(nell, ['messages', left], 'sent')
  await change(nell, ['steps', sequence.steps[0]!], { text: 'Good day {first name}.' })
  await expectRecord(nell, ['messages', waiting], { words: 'Good day Rhys.' })
  expect(String((await fieldsOf(nell, 'messages', left))['words'])).toContain('how many of you')
}

/** APP-TEMPLATE-PROSPECTING-016 */
async function expectOwnWordsKept(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop)
  const message = await putIn(workshop, (await newPerson(workshop)).id, sequence.id)
  await change(nell, ['messages', message], { my_text: 'Wren, it was good to see you on Friday.' })
  await change(nell, ['steps', sequence.steps[0]!], { text: 'Good day {first name}.' })
  await expectRecord(nell, ['messages', message], { words: 'Good day Wren.' })
  const text = String((await fieldsOf(nell, 'messages', message))['text'])
  expect(text).toMatch(/^Wren, it was good to see you on Friday\./)
  expect(text).not.toContain('Good day')
  expect(text).toContain('Nell Ashdown, Brindlecote Cycle Care')
  expect(text).toContain('If you would rather not hear from me again')
}

/** APP-TEMPLATE-PROSPECTING-017 */
async function expectWorkingDays(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const closed = workingDay(9)
  await add(nell, 'closed_days', { day: closed, name: 'The workshop is closed' })
  const sequence = await newSequence(workshop, {
    steps: [
      { subject: 'One', text: 'Hello {first name}.' },
      { subject: 'Two', text: 'Hello again {first name}.', wait_days: 10 },
    ],
  })
  const person = await newPerson(workshop)
  const first = await putIn(workshop, person.id, sequence.id)
  await press(nell, ['messages', first], 'sent')
  const second = await fieldsOf(nell, 'messages', await lastMessage(workshop, person.id, 2))
  expect(String(second['due_on'])).toContain(workingDay(10, [closed]))
}

/** APP-TEMPLATE-PROSPECTING-052 */
async function expectTurnedOnAndPausedFromItsPage(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const { id } = await newSequence(workshop, { on: false })
  await openPage(page, workshop, `/sequences/${id}`, TOMAS)
  await page.getByRole('button', { name: 'Turn on', exact: true }).click()
  await expect(page.getByText('It is on. You can choose people.')).toBeVisible()
  await expectRecord(nell, ['sequences', id], { state: 'On' })
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.getByText(/^Paused\. Its messages leave Today/)).toBeVisible()
  await expectRecord(nell, ['sequences', id], { state: 'Paused' })
}

test.describe('US-TEMPLATE-PROSPECTING-003: Write a short sequence', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-013: a new sequence starts as a draft with three messages to rewrite',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nell on the page of a new sequence
      // WHEN: she gives it a name and presses Write the messages
      // THEN: she is on its page, it is a draft, and three messages wait to be rewritten
      await expectReadySteps(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-014: a sequence is not turned on while it does not say who writes, nor without a line that says how to ask to stop',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a draft with nobody named as the one who writes
      // WHEN: Nell turns it on, names herself, then takes the other line out and turns it on again
      // THEN: each time the app says which line is missing, and the sequence stays a draft
      await expectTwoLinesKept(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-015: words changed in a sequence reach every message still waiting, and none that has left',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two people in the same sequence, one whose first message has left
      // WHEN: Nell rewrites the first message
      // THEN: the one still waiting says the new words, and the other keeps what was sent
      await expectNewWordsWaiting(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-016: a message she rewrote for one person keeps her words, and still says who writes and how to ask to stop',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a message waiting for one person
      // WHEN: Nell writes it her own way, then changes the sequence
      // THEN: her words stay, with the lines of the sequence under them
      await expectOwnWordsKept(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-017: the days between two steps are working days, and a day the workshop is closed is not one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a sequence whose second step comes ten working days after the first, and one of those days closed
      // WHEN: the first message is sent
      // THEN: the second is due on the eleventh working day
      await expectWorkingDays(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-052: anybody of the team turns a sequence on, and pauses it, by pressing the button on its page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence that says who writes, not turned on, and Tomas, an ordinary member, on its page
      // WHEN: he presses Turn on, then Pause
      // THEN: each time the page says it is done, and the sequence is on, then paused
      await expectTurnedOnAndPausedFromItsPage(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-WRITE-A-SHORT-SEQUENCE-REGRESSION: Write a short sequence',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-013: a new sequence starts as a draft with three messages to rewrite', async () => {
        await expectReadySteps(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-014: a sequence is not turned on while it does not say who writes, nor without a line that says how to ask to stop', async () => {
        await expectTwoLinesKept(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-015: words changed in a sequence reach every message still waiting, and none that has left', async () => {
        await expectNewWordsWaiting(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-016: a message she rewrote for one person keeps her words, and still says who writes and how to ask to stop', async () => {
        await expectOwnWordsKept(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-017: the days between two steps are working days, and a day the workshop is closed is not one', async () => {
        await expectWorkingDays(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-052: anybody of the team turns a sequence on, and pauses it, by pressing the button on its page', async () => {
        await expectTurnedOnAndPausedFromItsPage(workshop(), page)
      })
    }
  )
})
