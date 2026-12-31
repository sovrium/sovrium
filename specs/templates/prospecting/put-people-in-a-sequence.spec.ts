/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  change,
  draftControl,
  expectRecord,
  fieldsOf,
  lastMessage,
  messagesOf,
  newCompany,
  newPerson,
  newSequence,
  openPage,
  pressRaw,
  putIn,
  recordRows,
  useWorkshop,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: put people in a sequence
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-004),
 * the third core job, several at once, and what each first message must say.
 */

/** APP-TEMPLATE-PROSPECTING-018 */
async function expectSeveralPutIn(workshop: Workshop, page: Page): Promise<void> {
  const sequence = await newSequence(workshop)
  const company = await newCompany(workshop)
  const people = await Promise.all(
    ['Ash', 'Bay', 'Cob'].map((first_name) =>
      newPerson(workshop, { first_name, company: company.id })
    )
  )
  await openPage(page, workshop, `/sequences/${sequence.id}`)
  await page.getByRole('link', { name: 'Choose people' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Choose people' })).toBeVisible()
  const rows = recordRows(page).filter({ hasText: company.name })
  await expect(rows).toHaveCount(3)
  for (const index of [0, 1, 2]) await rows.nth(index).getByRole('checkbox').first().click()
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Put them in this sequence' }).click()
  await expect(page.getByText(/^Put them in\?/)).toBeVisible()
  await page.getByRole('button', { name: 'Yes, put them in' }).click()
  for (const { id } of people) {
    const message = await fieldsOf(workshop.nell, 'messages', await lastMessage(workshop, id, 1))
    expect(message).toMatchObject({ sequence: sequence.id, position: 1, state: 'To do' })
  }
}

/** APP-TEMPLATE-PROSPECTING-019 */
async function expectSourceSaid(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const { id: sequence } = await newSequence(workshop)
  const known = await newPerson(workshop, { found_in: 'Referral' })
  const unknown = await newPerson(workshop, { found_in: 'Previous tool' })
  const told = await fieldsOf(nell, 'messages', await putIn(workshop, known.id, sequence))
  expect(String(told['text'])).toContain('Someone we both know gave me your address.')
  expect(told).toMatchObject({ missing: '', ready: 'yes' })

  const waiting = await putIn(workshop, unknown.id, sequence)
  await expectRecord(nell, ['messages', waiting], {
    missing: 'where you got their address',
    ready: 'no',
  })
  expect((await pressRaw(nell, ['messages', waiting], 'sent')).status()).toBe(404)
  await change(nell, ['contacts', unknown.id], {
    found_in_words: 'You gave me your card at the mobility fair.',
  })
  await expectRecord(nell, ['messages', waiting], { missing: '', ready: 'yes' })
  expect(String((await fieldsOf(nell, 'messages', waiting))['text'])).toContain('your card')
}

/** APP-TEMPLATE-PROSPECTING-020 */
async function expectMissingWords(workshop: Workshop, page: Page): Promise<void> {
  const sequence = await newSequence(workshop, {
    steps: [{ subject: 'Hello', text: 'Hello {first name}, {{icebreaker}}' }],
  })
  const person = await newPerson(workshop, { first_name: '' })
  const message = await putIn(workshop, person.id, sequence.id)
  await openPage(page, workshop, `/messages/${message}`)
  await expect(page.getByText('Still missing: first name, icebreaker')).toBeVisible()
  await expect(draftControl(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sent', exact: true })).toHaveCount(0)
}

/** APP-TEMPLATE-PROSPECTING-021 */
async function expectOneAtATime(workshop: Workshop, page: Page): Promise<void> {
  const first = await newSequence(workshop)
  const second = await newSequence(workshop)
  const person = await newPerson(workshop)
  await putIn(workshop, person.id, first.id)
  await change(workshop.nell, ['contacts', person.id], { put_in: second.id })
  await expectRecord(workshop.nell, ['contacts', person.id], {
    put_in: null,
    not_started: `Already in ${first.name}.`,
  })
  expect(await messagesOf(workshop, person.id)).toHaveLength(1)
  await openPage(page, workshop, `/people/${person.id}`)
  await expect(page.getByText(`Already in ${first.name}.`).first()).toBeVisible()
}

/** APP-TEMPLATE-PROSPECTING-022 */
async function expectDraftHoldsNobody(workshop: Workshop): Promise<void> {
  const sequence = await newSequence(workshop, { on: false })
  const person = await newPerson(workshop)
  await change(workshop.nell, ['contacts', person.id], { put_in: sequence.id })
  await expectRecord(workshop.nell, ['contacts', person.id], {
    state: 'To contact',
    not_started: `${sequence.name} is not turned on.`,
  })
  expect(await messagesOf(workshop, person.id)).toEqual([])
}

test.describe('US-TEMPLATE-PROSPECTING-004: Put people in a sequence', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-018: several people are put in a sequence in one gesture, after being told how many',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence turned on, and three people of one company to contact
      // WHEN: Nell ticks the three on the page of the sequence and presses Put them in this sequence
      // THEN: she is asked to confirm for three people, and one first message is prepared for each
      await expectSeveralPutIn(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-019: a first message says where the address comes from, and waits when nobody said',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two people, one found through a friend, one brought in with nothing said about it
      // WHEN: both are put in a sequence
      // THEN: the first message says so to the one, and the other cannot leave until it is known
      await expectSourceSaid(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-020: a message with a word left to fill says which one, and cannot leave',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence with a word from the tool used before, and somebody whose first name nobody knows
      // WHEN: the person is put in it
      // THEN: the page names the two missing words, and offers neither the draft nor Sent
      await expectMissingWords(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-021: somebody already in a sequence is not put in a second one, and the app says which one she is in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a person in a sequence, and a second sequence turned on
      // WHEN: Nell puts her in the second
      // THEN: nothing more is prepared, and her page names the first
      await expectOneAtATime(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-022: nobody is put in a sequence that is not turned on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a sequence still a draft
      // WHEN: Nell puts somebody in it
      // THEN: no message is prepared, and the app says why
      await expectDraftHoldsNobody(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-PUT-PEOPLE-IN-A-SEQUENCE-REGRESSION: Put people in a sequence',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-018: several people are put in a sequence in one gesture, after being told how many', async () => {
        await expectSeveralPutIn(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-019: a first message says where the address comes from, and waits when nobody said', async () => {
        await expectSourceSaid(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-020: a message with a word left to fill says which one, and cannot leave', async () => {
        await expectMissingWords(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-021: somebody already in a sequence is not put in a second one, and the app says which one she is in', async () => {
        await expectOneAtATime(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-022: nobody is put in a sequence that is not turned on', async () => {
        await expectDraftHoldsNobody(workshop())
      })
    }
  )
})
