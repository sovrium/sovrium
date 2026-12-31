/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  REFUSED_MESSAGE,
  add,
  answered,
  bringIn,
  change,
  day,
  expectRecord,
  messagesOf,
  newCompany,
  newPerson,
  newSequence,
  openPage,
  putIn,
  useWorkshop,
  where,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: never write to them again
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-007),
 * the sixth core job: a refusal that holds everywhere, and lasts.
 */

/** APP-TEMPLATE-PROSPECTING-033 */
async function expectOnePressRefusal(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, (await newSequence(workshop)).id)
  await openPage(page, workshop, `/people/${person.id}`)
  await page.getByRole('button', { name: 'Do not write again' }).click()
  await expectRecord(nell, ['messages', message], { state: 'Cancelled' })
  await expectRecord(nell, ['contacts', person.id], { refused: true })
  const [line] = await where(nell, 'do_not_contact', ['address', person.email])
  expect(line!.fields).toMatchObject({ who_asked: 'Wren Hallam' })
  expect(String(line!.fields['asked_on'])).toContain(day())
  await page.reload()
  await expect(page.getByText(REFUSED_MESSAGE).first()).toBeVisible()
}

/** APP-TEMPLATE-PROSPECTING-034 */
async function expectNeverAgain(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop)
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, sequence.id)
  await answered(workshop, person.id, 'Do not write to me again')
  await expectRecord(nell, ['messages', message], { state: 'Cancelled' })

  await change(nell, ['contacts', person.id], { put_in: sequence.id })
  await expectRecord(nell, ['contacts', person.id], {
    put_in: null,
    not_started: 'Asked not to be written to.',
  })
  const started = await nell.post('/api/tables/follow_ups/records', {
    data: { fields: { contact: person.id, sequence: sequence.id } },
  })
  const sent = await change(nell, ['messages', message], { state: 'Done' })
  for (const response of [started, sent]) {
    expect(response.status()).toBe(400)
    expect(await response.text()).toMatch(REFUSED_MESSAGE)
  }
  expect(await messagesOf(workshop, person.id)).toHaveLength(1)
}

/** APP-TEMPLATE-PROSPECTING-035 */
async function expectWholeCompany(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const { domain } = await newCompany(workshop)
  const here = [
    await newPerson(workshop, { email: `una@${domain}` }),
    await newPerson(workshop, { email: `vic@${domain}` }),
  ]
  const elsewhere = await newPerson(workshop, { email: `una@not-${domain}` })
  await add(nell, 'do_not_contact', { address: `@${domain}`, how: 'By phone' })
  const later = await newPerson(workshop, { email: `wes@${domain}` })
  for (const { id } of [...here, later]) {
    await expectRecord(nell, ['contacts', id], { refused: true })
  }
  await expectRecord(nell, ['contacts', elsewhere.id], { refused: false })
}

/** APP-TEMPLATE-PROSPECTING-036 */
async function expectRefusalOutlives(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  await answered(workshop, person.id, 'Do not write to me again')
  await expectRecord(nell, ['contacts', person.id], { refused: true })
  expect((await nell.delete(`/api/tables/contacts/records/${person.id}`)).ok()).toBe(true)
  expect(await where(nell, 'do_not_contact', ['address', person.email])).toHaveLength(1)
  await bringIn(workshop, 'contacts', [
    { first_name: 'Wren', last_name: 'Hallam', email: person.email },
  ])
  const [again] = await where(nell, 'contacts', ['email', person.email])
  await expectRecord(nell, ['contacts', again!.id], { refused: true })
}

/** APP-TEMPLATE-PROSPECTING-037 */
async function expectLiftedWithReason(workshop: Workshop): Promise<void> {
  const { nell } = workshop
  const person = await newPerson(workshop)
  const line = await add(nell, 'do_not_contact', { address: person.email, how: 'By phone' })
  await expectRecord(nell, ['contacts', person.id], { refused: true })
  const deleted = await nell.delete(`/api/tables/do_not_contact/records/${line}`)
  expect(deleted.status()).toBe(400)
  const lifted = await change(nell, ['do_not_contact', line], { lifted: true })
  expect(lifted.status()).toBe(400)
  expect(await lifted.text()).toMatch(/write why/i)

  await change(nell, ['do_not_contact', line], {
    lifted: true,
    why_lifted: 'She called back on Monday and asked for the leaflet.',
  })
  await expectRecord(nell, ['contacts', person.id], { refused: false })
}

test.describe('US-TEMPLATE-PROSPECTING-007: Never write to them again', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-033: in one press, somebody who asks to stop is written down, and what was planned is cancelled',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: somebody with a message waiting
      // WHEN: Nell presses Do not write again on the page of that person
      // THEN: the address is on the list with today's date, and the message can no longer leave
      await expectOnePressRefusal(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-034: somebody who asked to stop is never put in a sequence again, and no message to her can be noted as sent',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody who asked to stop, and a sequence turned on
      // WHEN: Nell puts her in it, starts it by hand, and marks an old message as sent
      // THEN: each is refused, and nothing is prepared
      await expectNeverAgain(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-035: a whole company that asks to stop covers the people already here and those to come, and nobody else',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: two people of the same company, and one of another whose address ends almost the same
      // WHEN: Nell writes down the part of the address after the sign for the whole company, then adds a third person there
      // THEN: the three are marked, and the one of the other company is not
      await expectWholeCompany(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-036: the address stays on the list when the person is deleted',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody who asked to stop
      // WHEN: Nell deletes her, and a file brings her in again
      // THEN: the line is still there, and she is marked from the start
      await expectRefusalOutlives(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-037: a line of that list is never deleted, and is lifted only with the reason written',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody who asked to stop, and calls back to say yes
      // WHEN: Nell deletes the line, lifts it without a word, then lifts it and writes why
      // THEN: the first two are refused, and after the third she can be written to again
      await expectLiftedWithReason(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-NEVER-WRITE-TO-THEM-AGAIN-REGRESSION: Never write to them again',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-033: in one press, somebody who asks to stop is written down, and what was planned is cancelled', async () => {
        await expectOnePressRefusal(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-034: somebody who asked to stop is never put in a sequence again, and no message to her can be noted as sent', async () => {
        await expectNeverAgain(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-035: a whole company that asks to stop covers the people already here and those to come, and nobody else', async () => {
        await expectWholeCompany(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-036: the address stays on the list when the person is deleted', async () => {
        await expectRefusalOutlives(workshop())
      })

      await test.step('APP-TEMPLATE-PROSPECTING-037: a line of that list is never deleted, and is lifted only with the reason written', async () => {
        await expectLiftedWithReason(workshop())
      })
    }
  )
})
