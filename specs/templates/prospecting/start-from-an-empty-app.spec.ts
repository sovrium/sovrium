/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { expectRecord, newPerson, newSequence, openPage, putIn, useWorkshop } from './brindlecote'
import type { Workshop } from './brindlecote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the prospecting template: start from an empty app
 *
 * Source: docs/user-stories/template-apps/prospecting/stories.md (US-TEMPLATE-PROSPECTING-009),
 * the first day, without the demo.
 */

/** APP-TEMPLATE-PROSPECTING-040 */
async function expectFirstDayPages(workshop: Workshop, page: Page): Promise<void> {
  for (const [path, said] of [
    ['/', 'Nothing to send today.'],
    ['/people', 'Bring in a list, or add the first person'],
    ['/sequences', 'A new one starts with three messages'],
    ['/do-not-contact', 'Nobody asked you to stop.'],
    ['/people/to-review', 'Nobody has been here that long.'],
  ] as const) {
    await openPage(page, workshop, path)
    await expect(page.getByText(said).first(), path).toBeVisible()
  }
}

/** APP-TEMPLATE-PROSPECTING-041 */
async function expectFirstMessage(workshop: Workshop): Promise<void> {
  const sequence = await newSequence(workshop)
  const person = await newPerson(workshop)
  const message = await putIn(workshop, person.id, sequence.id)
  await expectRecord(workshop.nell, ['messages', message], { state: 'To do', ready: 'yes' })
}

test.describe('US-TEMPLATE-PROSPECTING-009: Start from an empty app', () => {
  const workshop = useWorkshop({ demo: false })

  test(
    'APP-TEMPLATE-PROSPECTING-040: each page with nothing in it yet says what to do next',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app without its demo
      // WHEN: Nell opens each page
      // THEN: each says in words what goes there and how to start
      await expectFirstDayPages(workshop(), page)
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-041: on the first day, from one person and one sequence, a first message is ready in the same sitting',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the app without its demo
      // WHEN: Nell writes a sequence, adds one person and puts her in it
      // THEN: the message is ready to read, with nothing to set up first
      await expectFirstMessage(workshop())
    }
  )

  test(
    'APP-TEMPLATE-PROSPECTING-START-FROM-AN-EMPTY-APP-REGRESSION: Start from an empty app',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROSPECTING-040: each page with nothing in it yet says what to do next', async () => {
        await expectFirstDayPages(workshop(), page)
      })

      await test.step('APP-TEMPLATE-PROSPECTING-041: on the first day, from one person and one sequence, a first message is ready in the same sitting', async () => {
        await expectFirstMessage(workshop())
      })
    }
  )
})
