/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  FIVE_QUESTIONS,
  TOMORROW,
  add,
  at,
  change,
  expectRecord,
  expectRefused,
  fieldsOf,
  named,
  newNetwork,
  newPost,
  noneOfThese,
  openPage,
  plannedPost,
  pressOnPage,
  useNursery,
  versionsOf,
  writeOnPost,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: plan the weeks ahead
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-004),
 * the third core job: the five questions, a day, and the week on one page.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-017 */
async function expectWhatIsMissing(nursery: Nursery, page: Page): Promise<void> {
  const { id } = await newPost(nursery, { networks: [] })
  const plan = { state: 'Planned' }
  await openPage(page, nursery, `/posts/${id}`)
  await expect(page.getByText('Give it a day and an hour first.')).toBeVisible()
  await expectRefused(nursery, id, plan, /day and a time first/i)
  await change(nursery, ['posts', id], { planned_for: at(TOMORROW, '10:00') })
  await expectRefused(nursery, id, plan, /at least one network first/i)
  await change(nursery, ['posts', id], { networks: [await newNetwork(nursery)] })
  await expect.poll(async () => (await versionsOf(nursery, id)).length).toBe(1)
  await expectRefused(nursery, id, plan, /five questions first/i)
  await noneOfThese(nursery, id)
  await openPage(page, nursery, `/posts/${id}`)
  await expect(page.getByText(/first\.$/)).toHaveCount(0)
  await pressOnPage(page, 'Plan it')
  await expectRecord(nursery, ['posts', id], plan)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-018 */
async function expectAskedOnce(nursery: Nursery, page: Page): Promise<void> {
  const { id } = await newPost(nursery, { planned_for: at(TOMORROW, '10:00') })
  await openPage(page, nursery, `/posts/${id}`)
  for (const question of FIVE_QUESTIONS) {
    await expect(page.getByLabel(question)).not.toBeChecked()
  }
  await pressOnPage(page, 'None of these')
  await expectRecord(nursery, ['posts', id], { answered: true })
  await openPage(page, nursery, `/posts/${id}`)
  await expect(page.getByRole('button', { name: 'None of these' })).toHaveCount(0)
  await pressOnPage(page, 'Plan it')
  await expectRecord(nursery, ['posts', id], { state: 'Planned' })
  const moved = await change(nursery, ['posts', id], { planned_for: at('2027-03-22', '10:00') })
  expect(moved.status()).toBe(200)
  await expectRecord(nursery, ['posts', id], { state: 'Planned', answered: true })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-019 */
async function expectWhoAgreed(nursery: Nursery): Promise<void> {
  const { id } = await newPost(nursery, { planned_for: at(TOMORROW, '10:00') })
  await change(nursery, ['posts', id], { shows_people: true })
  await expectRecord(nursery, ['posts', id], { answered: true })
  await expectRefused(nursery, id, { state: 'Planned' }, /who agreed/i)
  const agreement = await add(nursery, 'agreements', { who: named('Odile Farrant') })
  await change(nursery, ['posts', id], { agreement })
  expect((await change(nursery, ['posts', id], { state: 'Planned' })).status()).toBe(200)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-020 */
async function expectDayAndPlanTogether(nursery: Nursery): Promise<void> {
  const { id } = await newPost(nursery)
  await noneOfThese(nursery, id)
  const planned_for = at(TOMORROW, '10:00')
  const both = await change(nursery, ['posts', id], { state: 'Planned', planned_for })
  expect(both.status(), await both.text()).toBe(200)
  await expectRefused(nursery, id, { planned_for: null }, /day and a time first/i)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-021 */
async function expectWeek(nursery: Nursery, page: Page): Promise<void> {
  // An hour of its own: posts that share one are folded under a count
  const friday = await plannedPost(nursery, at(TOMORROW, '15:00'))
  const later = await plannedPost(nursery, at('2027-03-24', '10:00'))
  const dayOf = (date: string) => page.locator(`.fc-timegrid-col[data-date="${date}"]`)
  await openPage(page, nursery, '/calendar')
  await expect(dayOf(TOMORROW).getByText(friday.title)).toBeVisible()
  await expect(dayOf(TOMORROW).getByText(friday.title).locator('xpath=../..')).toContainText(
    '15:00'
  )
  await expect(dayOf('2027-03-20').locator('.fc-event')).toHaveCount(0)
  await expect(page.getByText(later.title)).toHaveCount(0)
  await page.getByRole('button', { name: /next/i }).first().click()
  await expect(dayOf('2027-03-24').getByText(later.title)).toBeVisible()
}

/** APP-TEMPLATE-SOCIAL-MEDIA-022 */
async function expectClocksChange(nursery: Nursery, page: Page): Promise<void> {
  const { id, title } = await newPost(nursery)
  await openPage(page, nursery, `/posts/${id}`)
  await writeOnPost(page, { 'Planned for': '2027-03-29T10:00' })
  await expect
    .poll(async () => {
      const { planned_for } = await fieldsOf(nursery, 'posts', id)
      return planned_for === null ? null : new Date(String(planned_for)).toISOString()
    })
    .toBe('2027-03-29T08:00:00.000Z')
  await page.clock.setFixedTime(new Date('2027-03-29T08:30:00+02:00'))
  await page.goto(`${nursery.url}/calendar`)
  const monday = page.locator('.fc-timegrid-col[data-date="2027-03-29"]')
  await expect(monday.getByText(title).locator('xpath=../..')).toContainText('10:00')
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-004: Plan the weeks ahead', (engine) => {
  const nursery = useNursery({ demo: false, engine })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-017: a post is not planned before it has a day, a network and its five answers, and the page says which is missing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a draft with no network, no day and no answer
      // WHEN: Ines tries to plan it, giving one more thing each time
      // THEN: she is told what is missing first, and it is planned once nothing is
      await expectWhatIsMissing(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-018: the five questions are asked once, and None of these is one press',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post with everything but its answers
      // WHEN: Ines presses None of these, plans it, then moves it to another day
      // THEN: she is not asked again
      await expectAskedOnce(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-019: a post where somebody can be recognised is planned once she notes who agreed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a post with everything, where somebody can be recognised
      // WHEN: Ines plans it, then notes who agreed and plans it again
      // THEN: it is refused the first time, and planned the second
      await expectWhoAgreed(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-020: a day given and the plan confirmed in one go are judged together, and a planned post cannot lose its day',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a post with everything but its day
      // WHEN: Ines plans it with a day in the same change, then empties the day
      // THEN: the first is accepted, and the second refused in words
      await expectDayAndPlanTogether(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-021: the calendar opens on this week, shows each post at its hour, and leaves an empty day empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post tomorrow at three, and one the week after
      // WHEN: Ines opens the calendar, then goes to the next week
      // THEN: the first is on Friday, nothing is on Saturday, and the second is a week further
      await expectWeek(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-022: the hour she gives is the hour on the clock of that day, after the clocks change too',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post with no day, and clocks that change on Sunday the 28th
      // WHEN: Ines gives it Monday the 29th at ten, on its page
      // THEN: it is planned for ten that Monday, and the calendar shows it at ten
      await expectClocksChange(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-PLAN-THE-WEEKS-AHEAD-REGRESSION: Plan the weeks ahead',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-017: a post is not planned before it has a day, a network and its five answers, and the page says which is missing', async () => {
        await expectWhatIsMissing(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-018: the five questions are asked once, and None of these is one press', async () => {
        await expectAskedOnce(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-019: a post where somebody can be recognised is planned once she notes who agreed', async () => {
        await expectWhoAgreed(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-020: a day given and the plan confirmed in one go are judged together, and a planned post cannot lose its day', async () => {
        await expectDayAndPlanTogether(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-021: the calendar opens on this week, shows each post at its hour, and leaves an empty day empty', async () => {
        await expectWeek(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-022: the hour she gives is the hour on the clock of that day, after the clocks change too', async () => {
        await expectClocksChange(nursery(), page)
      })
    }
  )
})
