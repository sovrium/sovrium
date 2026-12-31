/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  answered,
  change,
  expectRecord,
  newPerson,
  newSequence,
  openPage,
  putIn,
  recordRows,
  useWorkshop,
} from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: see which sequences get answers
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-008),
 * the seventh core job, in people, not in percentages too early.
 */

/** APP-TEMPLATE-PROSPECTING-038 */
async function expectCounts(workshop: Workshop, page: Page): Promise<void> {
  const { nell } = workshop
  const sequence = await newSequence(workshop)
  const said = ['Interested', 'Not interested', 'Do not write to me again', undefined]
  for (const what of said) {
    const person = await newPerson(workshop)
    await putIn(workshop, person.id, sequence.id)
    if (what !== undefined) await answered(workshop, person.id, what)
  }
  await expectRecord(nell, ['sequences', sequence.id], {
    started: 4,
    answered: 3,
    interested: 1,
    refused: 1,
  })
  await openPage(page, workshop, '/sequences')
  const row = recordRows(page).filter({ hasText: sequence.name })
  for (const [field, value] of [
    ['started', '4'],
    ['answered', '3'],
    ['interested', '1'],
    ['refused', '1'],
  ] as const) {
    await expect(row.locator(`td[data-field="${field}"]`)).toHaveText(value)
  }
}

/** APP-TEMPLATE-PROSPECTING-039 */
async function expectShareOnlyWhenKnown(workshop: Workshop, page: Page): Promise<void> {
  const { nell, tomas } = workshop
  const sequence = await newSequence(workshop)
  const people = await Promise.all(Array.from({ length: 20 }, () => newPerson(workshop)))
  const start = async (person: string) =>
    expect((await change(tomas, ['contacts', person], { put_in: sequence.id })).status()).toBe(200)
  const share = recordRows(page)
    .filter({ hasText: sequence.name })
    .locator('td[data-field="share_answered"]')

  await Promise.all(people.slice(0, 19).map(({ id }) => start(id)))
  await expectRecord(nell, ['sequences', sequence.id], { started: 19 })
  for (const { id } of people.slice(0, 5)) await answered(workshop, id, 'Interested')
  await expectRecord(nell, ['sequences', sequence.id], { answered: 5 })
  await openPage(page, workshop, '/sequences')
  await expect(share).toHaveText('Too few to say')

  await start(people[19]!.id)
  await expectRecord(nell, ['sequences', sequence.id], { started: 20, answered: 5 })
  await openPage(page, workshop, '/sequences')
  await expect(share).toHaveText('25%')
}

test.describe('US-TEMPLATE-PROSPECTING-008: See which sequences get answers', () => {
  const workshop = useWorkshop()

  test(
    'APP-TEMPLATE-PROSPECTING-038: each sequence says how many people it reached, and how many answered, were interested or asked to stop',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence with four people
      // WHEN: one is interested, one is not, one asks to stop, and one says nothing
      // THEN: the page counts four started, three answers, one interested and one who asked to stop
      await expectCounts(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-039: no share of answers is shown before twenty people were written to',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a sequence that reached nineteen people, five of whom answered
      // WHEN: Nell opens the page of the sequences, then puts in a twentieth person
      // THEN: it says that there are too few, then gives its share of answers
      await expectShareOnlyWhenKnown(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-SEE-WHICH-SEQUENCES-GET-ANSWERS-REGRESSION: See which sequences get answers',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-038: each sequence says how many people it reached, and how many answered, were interested or asked to stop', async () => {
        await expectCounts(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-039: no share of answers is shown before twenty people were written to', async () => {
        await expectShareOnlyWhenKnown(workshop(), page)
      })
    }
  )
})
