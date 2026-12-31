/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  TEO,
  TODAY,
  YESTERDAY,
  add,
  deleteFromItsPage,
  expectRecord,
  listUnder,
  named,
  newPost,
  openPage,
  pressOnPage,
  useNursery,
  welcomeTeo,
  where,
} from './marrowfern'
import type { Nursery } from './marrowfern'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the social-media template: keep who agreed to be seen
 *
 * Source: docs/user-stories/template-apps/social-media/stories.md (US-TEMPLATE-SOCIAL-MEDIA-010),
 * the people in the pictures, what they agreed to, and until when.
 */

/** APP-TEMPLATE-SOCIAL-MEDIA-045 */
async function expectPostsOfSomebody(nursery: Nursery, page: Page): Promise<void> {
  const who = named('Rosalind Quist')
  const agreement = await add(nursery, 'agreements', {
    who,
    for_what: 'Her garden, before and after',
    ends_on: '2027-12-31',
  })
  const posts = [
    await newPost(nursery, { shows_people: true, agreement }),
    await newPost(nursery, { shows_people: true, agreement }),
  ]
  await openPage(page, nursery, '/agreements')
  await page.getByRole('main').getByText(who).first().click()
  await expect(page).toHaveURL(new RegExp(`/agreements/${agreement}$`))
  await expect(page.getByText(/31 Dec|Dec(ember)? 31|2027-12-31/).first()).toBeVisible()
  for (const { title } of posts) await expect(page.getByText(title).first()).toBeVisible()
}

/** APP-TEMPLATE-SOCIAL-MEDIA-046 */
async function expectParentNamed(nursery: Nursery): Promise<void> {
  const fields = { who: named('Alba, from the school'), under_18: true }
  const refused = await nursery.ines.post('/api/tables/agreements/records', { data: { fields } })
  expect(refused.status()).toBe(400)
  expect(await refused.text()).toMatch(/which parent agreed/i)
  await add(nursery, 'agreements', { ...fields, parent: 'Joren Vail' })
}

/** APP-TEMPLATE-SOCIAL-MEDIA-047 */
async function expectEndedApart(nursery: Nursery, page: Page): Promise<void> {
  const [ended, running] = [named('Milo Sterne'), named('Hesper Lowe')]
  await add(nursery, 'agreements', { who: ended, ends_on: YESTERDAY })
  await add(nursery, 'agreements', { who: running, ends_on: TODAY })
  await openPage(page, nursery, '/agreements')
  await expect(listUnder(page, 'Ended').filter({ hasText: ended })).toHaveCount(1)
  await expect(listUnder(page, 'Ended').filter({ hasText: running })).toHaveCount(0)
}

/** APP-TEMPLATE-SOCIAL-MEDIA-062 */
async function expectAddedChangedDeleted(nursery: Nursery, page: Page): Promise<void> {
  const [who, other] = [named('Ottilie Brand'), named('Piers Holloway')]
  await welcomeTeo(nursery)
  await add(nursery, 'agreements', { who: other })
  await openPage(page, nursery, '/agreements', TEO)
  await page.getByRole('button', { name: 'Add someone', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Who' }).first().fill(who)
  await dialog.getByLabel('For what').fill('The repotting morning')
  await dialog.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/agreements\/\d+$/)
  const [kept] = await where(nursery, 'agreements', ['who', who])
  const agreement = kept!.id
  const post = await newPost(nursery, { shows_people: true, agreement })

  // What she agreed to changes, on her own page
  await openPage(page, nursery, `/agreements/${agreement}`, TEO)
  await expect(page.getByText(post.title).first()).toBeVisible()
  await page.getByLabel('For what', { exact: true }).fill('Every morning at the nursery')
  await pressOnPage(page, 'Save')
  await expectRecord(nursery, ['agreements', agreement], {
    who,
    for_what: 'Every morning at the nursery',
  })

  // She asks for it to go: it does, and the post is still there
  await openPage(page, nursery, `/agreements/${agreement}`, TEO)
  await deleteFromItsPage(page, {
    title: 'Delete this agreement?',
    warns: 'The posts stay, and no longer say who agreed.',
    list: '/agreements',
  })
  const main = page.getByRole('main')
  await expect(main.getByText(other).first()).toBeVisible()
  await expect(main.getByText(who)).toHaveCount(0)
  expect(await where(nursery, 'agreements', ['who', who])).toEqual([])
  await expectRecord(nursery, ['posts', post.id], { shows_people: true, agreement: null })
  await openPage(page, nursery, '/posts', TEO)
  await expect(main.getByText(post.title).first()).toBeVisible()
}

test.describe('US-TEMPLATE-SOCIAL-MEDIA-010: Keep who agreed to be seen', () => {
  const nursery = useNursery({ demo: false })

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-045: what somebody agreed to is kept with their name, what for and until when, and leads to the posts where they are seen',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an agreement, and two posts where that person can be recognised
      // WHEN: Ines opens it from the list
      // THEN: she reads until when, and finds both posts
      await expectPostsOfSomebody(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-046: for somebody under eighteen, a parent who agreed is named',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: somebody under eighteen
      // WHEN: Ines notes the agreement without a parent, then with one
      // THEN: the first is refused in words, and the second kept
      await expectParentNamed(nursery())
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-047: an agreement that has ended is listed apart',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: one agreement that ended yesterday, and one that ends today
      // WHEN: Ines opens the agreements
      // THEN: the first only is under Ended
      await expectEndedApart(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-062: somebody is added, what they agreed to is changed, and it is deleted once the app has asked, while the posts stay',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Teo, a member, adds somebody on the page, and a post shows them
      // WHEN: he changes what they agreed to, then deletes it, first saying no, then yes
      // THEN: they are off the list, and the post stays without saying who agreed
      await expectAddedChangedDeleted(nursery(), page)
    }
  )

  test(
    'APP-TEMPLATE-SOCIAL-MEDIA-KEEP-WHO-AGREED-TO-BE-SEEN-REGRESSION: Keep who agreed to be seen',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-045: what somebody agreed to is kept with their name, what for and until when, and leads to the posts where they are seen', async () => {
        await expectPostsOfSomebody(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-046: for somebody under eighteen, a parent who agreed is named', async () => {
        await expectParentNamed(nursery())
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-047: an agreement that has ended is listed apart', async () => {
        await expectEndedApart(nursery(), page)
      })

      await test.step('APP-TEMPLATE-SOCIAL-MEDIA-062: somebody is added, what they agreed to is changed, and it is deleted once the app has asked, while the posts stay', async () => {
        await expectAddedChangedDeleted(nursery(), page)
      })
    }
  )
})
