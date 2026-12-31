/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TOMORROW,
  YESTERDAY,
  at,
  change,
  expectRecord,
  expectRefused,
  fieldsOf,
  named,
  newNetwork,
  newPicture,
  newPost,
  openPage,
  plannedPost,
  press,
  useNursery,
  versionsOf,
  where,
} from './marrowfern'
import type { Nursery, Post } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: use an old post again
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-007),
 * the sixth core job: find it, copy it, and answer again.
 */

/** A post that is out, and the draft made from it by Use again. */
async function usedAgain(
  nursery: Nursery,
  fields: Parameters<typeof newPost>[1] = {}
): Promise<{ readonly old: Post; readonly copy: string }> {
  const old = await plannedPost(nursery, at(YESTERDAY, '10:00'), fields)
  for (const version of old.versions) await press(nursery, ['versions', version], 'out')
  await expectRecord(nursery, ['posts', old.id], { state: 'Published' })
  await press(nursery, ['posts', old.id], 'use_again')
  const copies = () => where(nursery, 'posts', ['copied_from', old.id])
  await expect.poll(async () => (await copies()).length, { timeout: 20_000 }).toBe(1)
  return { old, copy: (await copies())[0]!.id }
}

/** APP-TEMPLATE-SOCIAL-MEDIA-033 */
async function expectFound(nursery: Nursery, page: Page): Promise<void> {
  const byTitle = await newPost(nursery, { title: named('Quincewort in the shade') })
  const byText = await newPost(nursery, { text: 'We are fond of tansybell.' })
  await openPage(page, nursery, '/posts')
  const search = page.getByRole('main').getByRole('searchbox')
  await search.fill('quincewort')
  await expect(page.getByRole('main').getByText(byTitle.title)).toBeVisible()
  await expect(page.getByRole('main').getByText(byText.title)).toHaveCount(0)
  await search.fill('tansybell')
  await expect(page.getByRole('main').getByText(byText.title)).toBeVisible()
  await expect(page.getByRole('main').getByText(byTitle.title)).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-034 */
async function expectUsedAgain(nursery: Nursery): Promise<void> {
  const networks = [await newNetwork(nursery), await newNetwork(nursery)]
  const { old, copy } = await usedAgain(nursery, {
    networks,
    text: 'One pot larger, never two.',
    pictures: [await newPicture(nursery)],
  })
  const fields = await fieldsOf(nursery, 'posts', copy)
  expect(fields).toMatchObject({
    state: 'Draft',
    text: 'One pot larger, never two.',
    planned_for: null,
    published_on: null,
  })
  expect(fields['pictures']).toHaveLength(1)
  const versions = () => versionsOf(nursery, copy)
  await expect.poll(async () => (await versions()).length, { timeout: 20_000 }).toBe(2)
  for (const version of await versions()) {
    expect(version.fields).toMatchObject({ state: 'To publish', likes: null })
  }
  await expectRecord(nursery, ['posts', old.id], { state: 'Published' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-035 */
async function expectAskedAgain(nursery: Nursery): Promise<void> {
  const { copy } = await usedAgain(nursery)
  expect(await fieldsOf(nursery, 'posts', copy)).toMatchObject({ answered: false })
  await change(nursery, ['posts', copy], { planned_for: at(TOMORROW, '10:00') })
  await expectRefused(nursery, copy, { state: 'Planned' }, /five questions first/i)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-036 */
async function expectPicturesOutlive(nursery: Nursery): Promise<void> {
  const { old, copy } = await usedAgain(nursery, { pictures: [await newPicture(nursery)] })
  const opens = async (): Promise<number> => {
    const { pictures } = await fieldsOf(nursery, 'posts', copy)
    const [kept] = pictures as readonly { readonly signedUrl: string }[]
    return (await nursery.ines.get(kept!.signedUrl)).status()
  }
  expect(await opens()).toBe(200)
  for (const query of ['', '?purge=true']) {
    const gone = await nursery.ines.delete(`/api/tables/posts/records/${old.id}${query}`)
    expect(gone.ok(), await gone.text()).toBe(true)
  }
  expect((await nursery.ines.get(`/api/tables/posts/records/${old.id}`)).status()).toBe(404)
  expect(await opens()).toBe(200)
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-007: Use an old post again', () => {
  const nursery = useNursery({ demo: false })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-033: an old post is found again by a word of its title or of its text',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: two posts, one with a rare word in its title and one with a rare word in its text
      // WHEN: Ines types each word on the page of the posts
      // THEN: the one that holds it is listed, and the other is not
      await expectFound(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-034: an old post used again is a new draft with its words, its pictures and its networks, and no day',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a published post with a picture, on two networks
      // WHEN: Ines presses Use again
      // THEN: a draft has the same words, picture and networks, no day and no figure, and the old one has not changed
      await expectUsedAgain(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-035: a post used again asks the five questions again',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a published post whose questions were answered, used again
      // WHEN: Ines gives the copy a day and plans it
      // THEN: she is asked to answer first
      await expectAskedAgain(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-036: the pictures of a post used again stay when the old one is deleted',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a post used again, with a picture
      // WHEN: Ines deletes the old post for good
      // THEN: the picture of the new one still opens
      await expectPicturesOutlive(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-USE-AN-OLD-POST-AGAIN-REGRESSION: Use an old post again',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-033: an old post is found again by a word of its title or of its text', async () => {
        await expectFound(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-034: an old post used again is a new draft with its words, its pictures and its networks, and no day', async () => {
        await expectUsedAgain(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-035: a post used again asks the five questions again', async () => {
        await expectAskedAgain(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-036: the pictures of a post used again stay when the old one is deleted', async () => {
        await expectPicturesOutlive(nursery())
      })
    }
  )
})
