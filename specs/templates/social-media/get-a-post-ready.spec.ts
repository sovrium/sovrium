/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  change,
  expectRecord,
  fieldsOf,
  named,
  newNetwork,
  newPicture,
  newPost,
  openPage,
  picture,
  pressOnPage,
  useNursery,
  versionsOf,
  where,
  writeOnPost,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: get a post ready
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-003),
 * the second core job: the words, the pictures, and a version for each network.
 */

const textOf = async (nursery: Nursery, version: string): Promise<unknown> =>
  (await fieldsOf(nursery, 'versions', version))['text']

/** APP-TEMPLATE-SOCIAL-MEDIA-009 */
async function expectNewPost(nursery: Nursery, page: Page): Promise<void> {
  const title = named('Three ferns for a shelf')
  await openPage(page, nursery, '/posts/new')
  await page.getByLabel('Title').first().fill(title)
  await page.getByLabel('Text', { exact: true }).fill('Small, slow and patient.')
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles([picture('shelf.png'), picture('pot.png')])
  await page.getByRole('button', { name: 'Save the draft' }).click()
  await expect(page).toHaveURL(/\/posts\/\d+$/)
  const [post] = await where(nursery, 'posts', ['title', title])
  expect(post!.fields).toMatchObject({ state: 'Draft', text: 'Small, slow and patient.' })
  expect(post!.fields['pictures']).toHaveLength(2)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-010 */
async function expectNetworksWhileWriting(nursery: Nursery, page: Page): Promise<void> {
  const [first, second, title] = [named('Photo wall'), named('Work wall'), named('Moss')]
  const networks = [
    await newNetwork(nursery, { name: first }),
    await newNetwork(nursery, { name: second }),
  ]
  await openPage(page, nursery, '/posts/new')
  await page.getByLabel('Title').first().fill(title)
  for (const name of [first, second]) {
    const option = page.getByRole('option', { name, exact: true })
    await expect(async () => {
      if (!(await option.isVisible())) await page.getByLabel('Networks').first().click()
      await option.click({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
  }
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Save the draft' }).click()
  await expect(page).toHaveURL(/\/posts\/\d+$/)
  const [post] = await where(nursery, 'posts', ['title', title])
  await expect
    .poll(async () => (await versionsOf(nursery, post!.id)).length, { timeout: 20_000 })
    .toBe(networks.length)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-011 */
async function expectVersionPerNetwork(nursery: Nursery, page: Page): Promise<void> {
  const networks = [await newNetwork(nursery), await newNetwork(nursery)]
  const post = await newPost(nursery, { networks })
  for (const version of post.versions) {
    expect(await textOf(nursery, version)).toBe('The first ferns are on the tables.')
  }
  await openPage(page, nursery, `/posts/${post.id}`)
  await writeOnPost(page, { Text: 'The ferns are here until Sunday.' })
  for (const version of post.versions) {
    await expectRecord(nursery, ['versions', version], { text: 'The ferns are here until Sunday.' })
  }
}

/** APP-TEMPLATE-SOCIAL-MEDIA-012 */
async function expectOwnWordsKept(nursery: Nursery, page: Page): Promise<void> {
  const networks = [await newNetwork(nursery), await newNetwork(nursery)]
  const { id, versions } = await newPost(nursery, { networks })
  const [own, other] = versions
  await openPage(page, nursery, `/publish/${own}`)
  await page.getByLabel('Words for this network').fill('Ferns. Here. Now.')
  await pressOnPage(page, 'Save the words')
  await expectRecord(nursery, ['versions', own!], { text: 'Ferns. Here. Now.' })
  await change(nursery, ['posts', id], { text: 'Only four are left.' })
  await expectRecord(nursery, ['versions', other!], { text: 'Only four are left.' })
  expect(await textOf(nursery, own!)).toBe('Ferns. Here. Now.')
}

/** APP-TEMPLATE-SOCIAL-MEDIA-013 */
async function expectNetworkTakenOff(nursery: Nursery, page: Page): Promise<void> {
  const off = named('Village wall')
  const networks = [await newNetwork(nursery), await newNetwork(nursery, { name: off })]
  const { id, versions } = await newPost(nursery, { networks })
  const version = versions[1]!
  await change(nursery, ['versions', version], { own_text: 'Dear neighbours.' })
  await openPage(page, nursery, `/posts/${id}`)
  await page.getByRole('button', { name: `Remove ${off}` }).click()
  await pressOnPage(page, 'Save the post')
  await expectRecord(nursery, ['versions', version], { state: 'Not used' })
  expect(await versionsOf(nursery, id)).toHaveLength(2)
  await change(nursery, ['posts', id], { networks })
  await expectRecord(nursery, ['versions', version], {
    state: 'To publish',
    text: 'Dear neighbours.',
  })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-014 */
async function expectTooLongSaid(nursery: Nursery, page: Page): Promise<void> {
  const text = 'Forty characters are soon written when one likes ferns.'
  const network = await newNetwork(nursery, { longest_text: 40 })
  const { versions } = await newPost(nursery, { text, networks: [network] })
  await openPage(page, nursery, `/publish/${versions[0]}`)
  await expect(page.getByText(`${text.length} characters, 40 at most`)).toBeVisible()
  expect(await textOf(nursery, versions[0]!)).toBe(text)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-015 */
async function expectPictureAdded(nursery: Nursery, page: Page): Promise<void> {
  const first = await newPicture(nursery, 'morning.png')
  const { id } = await newPost(nursery, { pictures: [first] })
  await openPage(page, nursery, `/posts/${id}`)
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles([picture('evening.png')])
  // It goes up as soon as it is chosen: she saves once she sees it beside the first
  await expect(page.getByText('evening.png', { exact: true })).toBeVisible()
  const saved = await pressOnPage(page, 'Save the pictures')
  expect(saved.status(), await saved.text()).toBe(200)
  const names = async () => {
    const { pictures } = await fieldsOf(nursery, 'posts', id)
    return (pictures as readonly { readonly key: string }[]).map(({ key }) => key)
  }
  await expect.poll(names, { timeout: 20_000 }).toHaveLength(2)
  expect((await names())[0]).toBe(first)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-016 */
async function expectWordsAddedForHer(nursery: Nursery): Promise<void> {
  const networks = [await newNetwork(nursery), await newNetwork(nursery)]
  const { id, versions } = await newPost(nursery, { networks })
  await change(nursery, ['versions', versions[1]!], { own_text: 'Come on Saturday.' })
  await change(nursery, ['posts', id], {
    is_paid: true,
    offered_by: 'Tallowmere Pots',
    made_by_others: true,
    made_by: 'Teo Lindahl',
    made_with_ai: true,
  })
  for (const version of versions) {
    await expect
      .poll(() => textOf(nursery, version), { timeout: 20_000 })
      .toMatch(/^Paid partnership with Tallowmere Pots\.[\s\S]+Teo Lindahl\.\s+Made with an AI\.$/)
  }
  expect(await textOf(nursery, versions[1]!)).toContain('Come on Saturday.')
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-003: Get a post ready', () => {
  const nursery = useNursery({ demo: false })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-009: a new post is written on one page, with its text and its pictures, and is a draft',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the page of a new post
      // WHEN: Ines writes a title and a text, drops two pictures and saves
      // THEN: the post opens on its own page, as a draft, with both pictures
      await expectNewPost(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-010: several networks are ticked while the post is written',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: two networks, and the page of a new post
      // WHEN: Ines ticks both and saves
      // THEN: the post has a version for each
      await expectNetworksWhileWriting(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-011: each network ticked has a version of its own, and the words changed in the post reach them all',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post on two networks
      // WHEN: Ines changes its text on its page
      // THEN: both versions read the new words
      await expectVersionPerNetwork(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-012: words written for one network stay as they are when the post changes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post on two networks, one of them with words of its own
      // WHEN: Ines changes the text of the post
      // THEN: the first keeps its own words, and the other follows
      await expectOwnWordsKept(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-013: a network taken off is set aside with its words, and comes back with them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post on two networks, one with words of its own
      // WHEN: Ines takes that network off, then ticks it again
      // THEN: its version is not used, then is to publish again, in her words
      await expectNetworkTakenOff(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-014: a text longer than a network takes is said so, with both figures, and is kept whole',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a network that takes forty characters, and a post of more
      // WHEN: Ines opens that version
      // THEN: she reads how long it is and how long it may be, and no word is cut
      await expectTooLongSaid(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-015: a picture is added to a post that already has some, and the first ones stay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a post with one picture
      // WHEN: Ines adds a second on its page, sees it there and saves
      // THEN: the post has both, the first one first
      await expectPictureAdded(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-016: somebody who paid is named at the top of every version, and who made the pictures at the end',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a post on two networks
      // WHEN: Ines says who offered something, and who made the pictures
      // THEN: each version opens on the first and closes on the second, one with words of its own included
      await expectWordsAddedForHer(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-GET-A-POST-READY-REGRESSION: Get a post ready',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-009: a new post is written on one page, with its text and its pictures, and is a draft', async () => {
        await expectNewPost(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-010: several networks are ticked while the post is written', async () => {
        await expectNetworksWhileWriting(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-011: each network ticked has a version of its own, and the words changed in the post reach them all', async () => {
        await expectVersionPerNetwork(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-012: words written for one network stay as they are when the post changes', async () => {
        await expectOwnWordsKept(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-013: a network taken off is set aside with its words, and comes back with them', async () => {
        await expectNetworkTakenOff(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-014: a text longer than a network takes is said so, with both figures, and is kept whole', async () => {
        await expectTooLongSaid(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-015: a picture is added to a post that already has some, and the first ones stay', async () => {
        await expectPictureAdded(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-016: somebody who paid is named at the top of every version, and who made the pictures at the end', async () => {
        await expectWordsAddedForHer(nursery())
      })
    }
  )
})
