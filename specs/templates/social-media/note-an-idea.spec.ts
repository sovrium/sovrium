/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TOMORROW,
  add,
  at,
  expectRecord,
  named,
  openPage,
  pressOnPage,
  useNursery,
  where,
  writeOnPost,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: note an idea
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-002),
 * the first core job: one line, before it is lost.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-006 */
async function expectIdeaKept(nursery: Nursery, page: Page): Promise<void> {
  const idea = named('Why the ferns turn brown')
  await openPage(page, nursery, '/ideas')
  await page.getByLabel('Your idea').fill(idea)
  await pressOnPage(page, 'Keep this idea')
  await expect(page.getByRole('main').getByText(idea)).toBeVisible()
  const [kept] = await where(nursery, 'posts', ['title', idea])
  expect(kept!.fields).toMatchObject({ state: 'Idea', planned_for: null })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-007 */
async function expectIdeaStaysAside(nursery: Nursery, page: Page): Promise<void> {
  const [idea, draft] = [named('Idea'), named('Draft')]
  const planned_for = at(TOMORROW, '11:00')
  await add(nursery, 'posts', { title: idea, state: 'Idea', planned_for })
  await add(nursery, 'posts', { title: draft, state: 'Draft', planned_for })
  await openPage(page, nursery, '/calendar')
  await expect(page.getByText(draft).first()).toBeVisible()
  await expect(page.getByText(idea)).toHaveCount(0)
  await openPage(page, nursery, '/')
  await expect(page.getByRole('heading', { name: 'Tomorrow' })).toBeVisible()
  await expect(page.getByText(draft)).toHaveCount(0)
  await expect(page.getByText(idea)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-008 */
async function expectIdeaBecomesPost(nursery: Nursery, page: Page): Promise<void> {
  const title = named('The robin in the greenhouse')
  const id = await add(nursery, 'posts', { title, notes: 'Ask Teo', state: 'Idea' })
  await openPage(page, nursery, '/ideas')
  await page.getByRole('main').getByText(title).click()
  await expect(page).toHaveURL(new RegExp(`/posts/${id}$`))
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title)
  await writeOnPost(page, { Text: 'He was here before us.' })
  await pressOnPage(page, 'Make it a draft')
  await expectRecord(nursery, ['posts', id], {
    title,
    notes: 'Ask Teo',
    text: 'He was here before us.',
    state: 'Draft',
  })
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-002: Note an idea', () => {
  const nursery = useNursery({ demo: false })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-006: one line is enough to keep an idea, with no day and no network',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the page of the ideas
      // WHEN: Ines types one line and keeps it
      // THEN: it is on the list, as an idea
      await expectIdeaKept(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-007: an idea stays off the calendar and off To publish',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an idea that already has a day, and a draft of the same day
      // WHEN: Ines opens the calendar and To publish
      // THEN: the calendar shows the draft only, and To publish neither
      await expectIdeaStaysAside(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-008: an idea becomes a post on its own page, and nothing is typed twice',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an idea with a note
      // WHEN: Ines opens it from the list, writes the text, and saves it as a draft
      // THEN: the same record is a draft, with its title and its note
      await expectIdeaBecomesPost(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-NOTE-AN-IDEA-REGRESSION: Note an idea',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-006: one line is enough to keep an idea, with no day and no network', async () => {
        await expectIdeaKept(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-007: an idea stays off the calendar and off To publish', async () => {
        await expectIdeaStaysAside(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-008: an idea becomes a post on its own page, and nothing is typed twice', async () => {
        await expectIdeaBecomesPost(nursery(), page)
      })
    }
  )
})
