/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  WITHOUT_FIGURES,
  WITH_FIGURES,
  YESTERDAY,
  at,
  change,
  expectRecord,
  fieldsOf,
  listUnder,
  openPage,
  plannedPost,
  press,
  useNursery,
} from './marrowfern'
import type { Nursery, Post } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: see what worked
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-008),
 * the seventh core job, on the few figures she typed.
 */

/** A published post, with the figures typed for it. */
async function publishedWith(
  nursery: Nursery,
  figures: Readonly<Record<string, unknown>>
): Promise<Post> {
  const post = await plannedPost(nursery, at(YESTERDAY, '10:00'))
  await press(nursery, ['versions', post.versions[0]!], 'out')
  await expectRecord(nursery, ['versions', post.versions[0]!], { state: 'Published' })
  if (Object.keys(figures).length > 0) {
    const typed = await change(nursery, ['versions', post.versions[0]!], figures)
    expect(typed.status(), await typed.text()).toBe(200)
  }
  return post
}

/** APP-TEMPLATE-SOCIAL-MEDIA-037 */
async function expectBestFirst(nursery: Nursery, page: Page): Promise<void> {
  const few = await publishedWith(nursery, { likes: 910_004 })
  const most = await publishedWith(nursery, { likes: 910_171 })
  const some = await publishedWith(nursery, { likes: 910_096 })
  await openPage(page, nursery, '/results')
  const rows = listUnder(page, WITH_FIGURES)
  await expect(rows.nth(0)).toContainText(most.title)
  await expect(rows.nth(1)).toContainText(some.title)
  await expect(rows.nth(2)).toContainText(few.title)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-038 */
async function expectUnknownIsNotZero(nursery: Nursery, page: Page): Promise<void> {
  const typed = await publishedWith(nursery, { likes: 12 })
  const none = await publishedWith(nursery, {})
  expect(await fieldsOf(nursery, 'versions', typed.versions[0]!)).toMatchObject({
    likes: 12,
    comments: null,
    views: null,
  })
  await openPage(page, nursery, '/results')
  const row = listUnder(page, WITH_FIGURES).filter({ hasText: typed.title })
  await expect(row.getByRole('cell', { name: '12', exact: true })).toHaveCount(1)
  await expect(row.getByRole('cell', { name: '0', exact: true })).toHaveCount(0)
  await expect(listUnder(page, WITH_FIGURES).filter({ hasText: none.title })).toHaveCount(0)
  await expect(listUnder(page, WITHOUT_FIGURES).filter({ hasText: none.title })).toHaveCount(1)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-039 */
async function expectWhereFiguresComeFrom(nursery: Nursery, page: Page): Promise<void> {
  await openPage(page, nursery, '/results')
  await expect(page.getByText(/only the figures you typed/i)).toBeVisible()
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-008: See what worked', () => {
  const nursery = useNursery()

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-037: three posts with one figure each are enough to see which worked best',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an app with three published posts, and the likes typed for each
      // WHEN: Ines opens What worked
      // THEN: the three are listed, the most liked first
      await expectBestFirst(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-038: a figure she did not type is unknown, never zero, and a post with none is listed apart',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a published post with its likes only, and one with no figure
      // WHEN: Ines opens What worked
      // THEN: the first shows its likes and no zero, and the second waits for its figures
      await expectUnknownIsNotZero(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-039: the page says that it counts only the figures she typed',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the demo
      // WHEN: Ines opens What worked
      // THEN: it says where the figures come from
      await expectWhereFiguresComeFrom(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-SEE-WHAT-WORKED-REGRESSION: See what worked',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-037: three posts with one figure each are enough to see which worked best', async () => {
        await expectBestFirst(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-038: a figure she did not type is unknown, never zero, and a post with none is listed apart', async () => {
        await expectUnknownIsNotZero(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-039: the page says that it counts only the figures she typed', async () => {
        await expectWhereFiguresComeFrom(nursery(), page)
      })
    }
  )
})
