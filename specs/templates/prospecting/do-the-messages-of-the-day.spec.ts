/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  change,
  day,
  draftControl,
  expectRecord,
  fieldsOf,
  lastMessage,
  newCompany,
  newPerson,
  newSequence,
  nextNumber,
  openDraft,
  openPage,
  press,
  pressRaw,
  putIn,
  recordRows,
  useWorkshop,
  where,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: do the messages of the day
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-005),
 * the fourth core job: read, open, send, say so, or skip.
 */

/** APP-TEMPLATE-PROSPECTING-023 */
async function expectLongDraftWhole(workshop: Workshop, page: Page): Promise<void> {
  const paragraph =
    'Chloé & Zoë at "Pédalier" told me that your shed is full: 40 % of the bicycles have no brakes.'
  const sequence = await newSequence(workshop, {
    steps: [
      {
        subject: 'À propos des vélos, {company} & you',
        text: `Hello {first name},\n\n${Array.from({ length: 7 }, () => paragraph).join('\n\n')}`,
      },
    ],
  })
  const company = await newCompany(workshop)
  const person = await newPerson(workshop, { company: company.id })
  const message = await putIn(workshop, person.id, sequence.id)
  const { text } = await fieldsOf(workshop.nell, 'messages', message)
  expect(String(text).length).toBeGreaterThan(850)
  await openPage(page, workshop, `/messages/${message}`)
  expect(await openDraft(page)).toEqual({
    to: person.email,
    subject: `À propos des vélos, ${company.name} & you`,
    body: text,
  })
}

/** APP-TEMPLATE-PROSPECTING-024 */
async function expectAskedForAnswer(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const first = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  await press(nell, ['messages', first], 'sent')
  const second = await lastMessage(workshop, person.id, 2)
  expect((await pressRaw(nell, ['messages', second], 'sent')).status()).toBe(404)

  await openPage(page, workshop, `/messages/${second}`)
  await expect(page.getByText('Any answer from them?')).toBeVisible()
  await expect(draftControl(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'No answer yet' }).click()
  await expect(draftControl(page)).toBeVisible()
  await expect(page.getByText('Any answer from them?')).toHaveCount(0)
}

/** APP-TEMPLATE-PROSPECTING-025 */
async function expectSentKept(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const message = await putIn(
    workshop,
    (await newPerson(workshop)).id,
    (await newSequence(workshop)).id
  )
  await press(nell, ['messages', message], 'sent')
  const { text } = await fieldsOf(nell, 'messages', message)
  const response = await change(nell, ['messages', message], { my_text: 'Something else.' })
  expect(response.status()).toBe(400)
  expect(await response.text()).toMatch(/stays as it was sent/i)
  const kept = await fieldsOf(nell, 'messages', message)
  expect(kept).toMatchObject({ text, state: 'Done' })
  expect(String(kept['done_on'])).toContain(day())
}

/** APP-TEMPLATE-PROSPECTING-026 */
async function expectSkipMovesOn(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const first = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  await press(nell, ['messages', first], 'skip')
  await expectRecord(nell, ['messages', first], { state: 'Skipped' })
  const second = await lastMessage(workshop, person.id, 2)
  await press(nell, ['messages', second], 'skip')
  await expect
    .poll(async () => (await where(nell, 'follow_ups', ['contact', person.id]))[0]?.fields)
    .toMatchObject({ state: 'Finished', outcome: 'No answer' })
}

/** APP-TEMPLATE-PROSPECTING-027 */
async function expectCallNoted(workshop: Workshop, page: Page): Promise<void> {
  const { tomas } = workshop
  const sequence = await newSequence(workshop, {
    steps: [{ kind: 'Call', what_to_do: 'Ask {first name} who looks after the bicycle shed.' }],
  })
  const person = await newPerson(workshop, { phone: '+44 1632 960250' })
  const call = await putIn(workshop, person.id, sequence.id)
  await openPage(page, workshop, `/messages/${call}`)
  await expect(page.getByText(/960250/).first()).toBeVisible()
  await expect(page.getByText('Ask Wren who looks after the bicycle shed.').first()).toBeVisible()
  await change(tomas, ['messages', call], { result: 'No answer' })
  await press(tomas, ['messages', call], 'sent')
  await expectRecord(tomas, ['messages', call], { state: 'Done', result: 'No answer' })
}

/** APP-TEMPLATE-PROSPECTING-028 */
async function expectPauseLeavesToday(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop)
  const person = await newPerson(workshop, { last_name: `Pause ${nextNumber()}` })
  const message = await putIn(workshop, person.id, sequence.id)
  await change(nell, ['messages', message], { due_on: day() })
  const row = recordRows(page).filter({ hasText: sequence.name })
  await openPage(page, workshop, '/')
  await expect(row).toHaveCount(1)
  await press(nell, ['sequences', sequence.id], 'pause')
  await openPage(page, workshop, '/')
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  await expect(row).toHaveCount(0)
  await press(nell, ['sequences', sequence.id], 'turn_on')
  await openPage(page, workshop, '/')
  await expect(row).toHaveCount(1)
}

test.describe('US-TEMPLATE-PROSPECTING-005: Do the messages of the day', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-023: a long message opens whole in her mail program, with its accents and its line breaks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a message of about nine hundred characters, with accents, quotes and an ampersand
      // WHEN: Nell presses Open in my mail
      // THEN: the draft says exactly what the page says
      await expectLongDraftWhole(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-024: from the second message on, she is asked whether they answered before the message can leave',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody whose first message has left
      // WHEN: Nell opens the second, then says that there is no answer yet
      // THEN: the draft is offered only then
      await expectAskedForAnswer(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-025: a message that has left can no longer be changed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a message Nell said she sent
      // WHEN: she changes its words
      // THEN: the app refuses and says why, and the message reads as it was sent
      await expectSentKept(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-026: a step she skips is noted as skipped, and the next one is prepared',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a sequence of one message
      // WHEN: Nell skips the message
      // THEN: nothing is noted as sent, and the sequence of that person is finished
      await expectSkipMovesOn(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-027: a call shows the number and what to say, and keeps how it went',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence that starts with a call
      // WHEN: Tomas opens it, notes that nobody picked up, and says it is done
      // THEN: the number and the words are on the page, and the call is kept with its result
      await expectCallNoted(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-028: a sequence she pauses leaves Today, and comes back when she turns it on again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody with a message due today
      // WHEN: Nell pauses the sequence, looks at Today, and turns the sequence on again
      // THEN: the message is away, then back
      await expectPauseLeavesToday(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-DO-THE-MESSAGES-OF-THE-DAY-REGRESSION: Do the messages of the day',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-023: a long message opens whole in her mail program, with its accents and its line breaks', async () => {
        await expectLongDraftWhole(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-024: from the second message on, she is asked whether they answered before the message can leave', async () => {
        await expectAskedForAnswer(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-025: a message that has left can no longer be changed', async () => {
        await expectSentKept(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-026: a step she skips is noted as skipped, and the next one is prepared', async () => {
        await expectSkipMovesOn(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-027: a call shows the number and what to say, and keeps how it went', async () => {
        await expectCallNoted(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-028: a sequence she pauses leaves Today, and comes back when she turns it on again', async () => {
        await expectPauseLeavesToday(workshop(), page)
      })
    }
  )
})
