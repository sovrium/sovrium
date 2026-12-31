/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TEO,
  TODAY,
  TOMORROW,
  add,
  at,
  change,
  deleteFromItsPage,
  expectRecord,
  expectRefused,
  fieldsOf,
  listUnder,
  named,
  openPage,
  plannedPost,
  press,
  pressOnPage,
  useNursery,
  versionsOf,
  welcomeTeo,
  where,
  writeOnPost,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: move, hold or cancel a post
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-006),
 * the fifth core job, when the week does not go as planned.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-029 */
async function expectMoved(nursery: Nursery, page: Page): Promise<void> {
  const { id, title } = await plannedPost(nursery, at(TOMORROW, '14:00'))
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Tomorrow').filter({ hasText: title })).toHaveCount(1)
  await openPage(page, nursery, `/posts/${id}`)
  await writeOnPost(page, { 'Planned for': '2027-03-22T14:00' })
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { name: 'Tomorrow' })).toBeVisible()
  await expect(page.getByText(title)).toHaveCount(0)
  await openPage(page, nursery, '/calendar')
  await page.getByRole('button', { name: /next/i }).first().click()
  const monday = page.locator('.fc-timegrid-col[data-date="2027-03-22"]')
  await expect(monday.getByText(title)).toBeVisible()
}

/** APP-TEMPLATE-SOCIAL-MEDIA-030 */
async function expectOnHold(nursery: Nursery, page: Page): Promise<void> {
  const planned_for = at(TODAY, '18:00')
  const { id, title, versions } = await plannedPost(nursery, planned_for)
  await change(nursery, ['versions', versions[0]!], { own_text: 'After the rain.' })
  await openPage(page, nursery, `/posts/${id}`)
  await pressOnPage(page, 'Put on hold')
  await expectRecord(nursery, ['posts', id], { state: 'On hold' })
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(page.getByText(title)).toHaveCount(0)
  await openPage(page, nursery, `/posts/${id}`)
  await pressOnPage(page, 'Plan it')
  await expectRecord(nursery, ['posts', id], { state: 'Planned' })
  const { planned_for: kept } = await fieldsOf(nursery, 'posts', id)
  expect(new Date(String(kept)).getTime()).toBe(new Date(planned_for).getTime())
  await expectRecord(nursery, ['versions', versions[0]!], { text: 'After the rain.' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-031 */
async function expectCancelled(nursery: Nursery, page: Page): Promise<void> {
  const { id, title } = await plannedPost(nursery, at(TODAY, '18:30'))
  await openPage(page, nursery, `/posts/${id}`)
  await pressOnPage(page, 'Cancel this post')
  await expectRecord(nursery, ['posts', id], { state: 'Cancelled' })
  await openPage(page, nursery, '/')
  await expect(listUnder(page, 'Today').filter({ hasText: title })).toHaveCount(0)
  await openPage(page, nursery, `/posts/${id}`)
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible()
  await pressOnPage(page, 'Plan it')
  await expectRecord(nursery, ['posts', id], { state: 'Planned' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-032 */
async function expectOutStays(nursery: Nursery): Promise<void> {
  const { id, versions } = await plannedPost(nursery, at(TODAY, '08:00'))
  await press(nursery, ['versions', versions[0]!], 'out')
  await expectRecord(nursery, ['posts', id], { state: 'Published' })
  await expectRefused(nursery, id, { text: 'Something else.' }, /use it again/i)
  await expectRefused(nursery, id, { planned_for: at(TOMORROW, '08:00') }, /use it again/i)
}

const POST_QUESTION = {
  title: 'Delete this post?',
  warns: 'To keep it without publishing it, cancel it instead.',
  list: '/posts',
}

/** APP-TEMPLATE-SOCIAL-MEDIA-063 */
async function expectDeleted(nursery: Nursery, page: Page): Promise<void> {
  await welcomeTeo(nursery)
  const main = page.getByRole('main')
  const gone = await plannedPost(nursery, at(TODAY, '19:00'))
  const stays = await plannedPost(nursery, at(TODAY, '19:15'))
  await openPage(page, nursery, `/posts/${gone.id}`, TEO)
  await deleteFromItsPage(page, POST_QUESTION)
  expect(await where(nursery, 'posts', ['title', gone.title])).toEqual([])
  expect(await versionsOf(nursery, gone.id)).toEqual([])
  await openPage(page, nursery, '/', TEO)
  await expect(listUnder(page, 'Today').filter({ hasText: stays.title })).toHaveCount(1)
  await expect(main.getByText(gone.title)).toHaveCount(0)

  // An idea has the same page, and goes the same way
  const [idea, other] = [named('A song for the moss'), named('Ferns in a jar')]
  await add(nursery, 'posts', { title: other, state: 'Idea' })
  await add(nursery, 'posts', { title: idea, state: 'Idea' })
  await openPage(page, nursery, '/ideas', TEO)
  await main.getByText(idea).click()
  await expect(page).toHaveURL(/\/posts\/\d+$/)
  await deleteFromItsPage(page, POST_QUESTION)
  await openPage(page, nursery, '/ideas', TEO)
  await expect(main.getByText(other)).toBeVisible()
  await expect(main.getByText(idea)).toHaveCount(0)
  expect(await where(nursery, 'posts', ['title', idea])).toEqual([])
}

eachDialect('US-TEMPLATE-SOCIAL-MEDIA-006: Move, hold or cancel a post', (engine) => {
  const nursery = useNursery({ engine })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-029: a post moved to another day leaves the first one everywhere',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post planned for tomorrow
      // WHEN: Ines gives it Monday on its page
      // THEN: it is no longer under Tomorrow, and the calendar shows it on Monday
      await expectMoved(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-030: a post put on hold keeps everything, waits for nobody, and is planned again in one press',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post planned for today, with words for one network
      // WHEN: Ines puts it on hold, then plans it again
      // THEN: it leaves To publish and comes back with the same day and the same words
      await expectOnHold(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-031: a cancelled post is kept, and can be taken up again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post planned for today
      // WHEN: Ines cancels it, finds it among the posts, and plans it again
      // THEN: it leaves To publish, is still found, and comes back
      await expectCancelled(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-032: a post that is out keeps its words and its day',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a published post
      // WHEN: Ines changes its text, then its day
      // THEN: both are refused, and she is told to use it again
      await expectOutStays(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-063: a post or an idea is deleted from its own page once the app has asked, and the others stay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: two posts planned for today, two ideas, and Teo, a member
      // WHEN: he deletes one of each from its own page, first saying no, then yes
      // THEN: the post is gone from To publish with its versions, the idea from the ideas, and the others stay
      await expectDeleted(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-MOVE-HOLD-OR-CANCEL-A-POST-REGRESSION: Move, hold or cancel a post',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-029: a post moved to another day leaves the first one everywhere', async () => {
        await expectMoved(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-030: a post put on hold keeps everything, waits for nobody, and is planned again in one press', async () => {
        await expectOnHold(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-031: a cancelled post is kept, and can be taken up again', async () => {
        await expectCancelled(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-032: a post that is out keeps its words and its day', async () => {
        await expectOutStays(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-063: a post or an idea is deleted from its own page once the app has asked, and the others stay', async () => {
        await expectDeleted(nursery(), page)
      })
    }
  )
})
